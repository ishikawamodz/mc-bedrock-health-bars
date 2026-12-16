# GEMINI.md — Authoritative Architecture & Engineering Rules

This document is the single source of truth for the `ishikawamodz/minecraft-bedrock-mod` monorepo. Every milestone, code change, and review must adhere to the constraints below.

---

## 1. Target Environment & Runtime Baseline

- **Repository Owner / Git Author:** `ishikawamodz`
- **Target Game & Server:** Minecraft: Bedrock Edition `26.70` / Bedrock Dedicated Server (BDS) `1.26.70.3` + Android mobile clients.
- **Graphics Compatibility:** Vibrant Visuals compatible — all first-party Resource Packs MUST declare top-level `"capabilities": ["pbr"]` in `manifest.json`.
- **Script API Baseline:** `@minecraft/server` `"2.0.0"` (stable release only).
  - **NO beta APIs** (e.g., never `-beta` suffixes).
  - **NO experimental toggles** required on BDS or client worlds.
- **First-Party Manifest Standard:**
  - `format_version: 2`
  - Array versions (`[major, minor, patch]`, starting at `[0, 1, 0]`) for `header.version`, `modules[].version`, and UUID-based `dependencies[].version`.
  - `"min_engine_version": [1, 21, 120]`
  - SemVer string `"version": "2.0.0"` on `module_name`-based script dependencies (`@minecraft/server`).
  - Do NOT include `pack_scope` in `rp/manifest.json`.
  - Note: `tools/checks/manifests.mjs` validates BOTH `format_version: 2` and `format_version: 3` manifests so future audited third-party packs under `packs/optimized/` pass cleanly.

---

## 2. Script API `2.0.0` Mandatory Gotchas

1. **`entity.isValid` is a boolean property — NEVER a method.**
   - Always check `if (!entity.isValid)` or `if (entity.isValid)`.
   - NEVER call `entity.isValid()` (removed in `2.0.0`; throws `TypeError`).
2. **World load lifecycle event is `world.afterEvents.worldLoad`.**
   - NEVER use the deprecated `world.afterEvents.worldInitialize`.
3. **Startup registration uses `system.beforeEvents.startup`.**
   - Use `system.beforeEvents.startup` for custom commands, component registration, and early initialization hooks.
4. **Effect IDs MUST be namespaced (`"minecraft:invisibility"`).**
   - Always query `entity.getEffect("minecraft:invisibility")` and compare `event.effect?.typeId === "minecraft:invisibility"`.

---

## 3. Monorepo Layout

- `packs/heartbar/` — First-party, multiplayer-safe, zero-ghost Floating Health Bar add-on (`bp/` + `rp/`).
- `packs/optimized/` — Future directory for audited and optimized third-party Resource Packs and Behavior Packs (currently holds `.gitkeep` only; verifiers and packagers treat empty container directories as non-packs).
- `tools/` — Zero-dependency pure Node.js (`>=20`, ESM) verification and packaging toolchain (no `npm` dependencies, no external CLIs such as `python3`, `zip`, or `unzip`).
- `tests/` — Built-in `node:test` unit and fixture regression tests.
- `dist/` — Gitignored build output directory for `.mcpack` and `.mcaddon` archives.
- Root `package.json` ONLY — NEVER place a `package.json` inside `packs/`.

---

## 4. Locked HeartBar Behavioral Specification

### 4.1 Display Format
- Custom RP heart icon + numeric HP: `❤ 20/20`, `❤ 17/17`, `❤ 85/100`.
- Shared pure formatting rules (`packs/heartbar/bp/scripts/core/healthFormat.js`):
  - `VANILLA_NAMETAG_MAX_DISTANCE = 64`.
  - `maxDisplay = Math.max(1, Math.ceil(max))` (invalid or `max <= 0` safely returns `{ current: 0, max: 0, isFull: true }` and empty label `""`).
  - `isFull = Number.isFinite(current) && current >= max - 1e-4`.
  - Alive & damaged mobs (`0 < current < max - 1e-4`) clamp `currentDisplay` to `[1, Math.max(1, maxDisplay - 1)]` using `Math.ceil(current)`, so a living mob at `0.2 HP` displays `1/20` (never `0/20`) and a damaged mob at `19.6 HP` displays `19/20` (never `20/20`).

### 4.2 Players — Standing (Full HP OR Damaged)
- Always show `Name\n❤ <hp>/<max>` via native `player.nameTag`.
- Passes through walls automatically and disappears automatically whenever vanilla hides the username (distance fade at 64 blocks, `invisibility` effect, `Spectator` game mode).
- Explicitly strip the health line (`player.nameTag = player.name`) when the player is in `Spectator` game mode or has the `invisibility` status effect.

### 4.3 Players — Crouching (Full HP OR Damaged)
- Strip the health line immediately (`player.nameTag = player.name`) whenever `player.isSneaking === true`, so the health bar hides completely alongside vanilla crouch nameplate hiding (both through walls and in direct line of sight).

### 4.4 Mobs — Full HP, Not Aimed
- Hidden; `entity.nameTag` is NEVER mutated during normal gameplay (a lightweight boot/load legacy sanitizer strips `\uE800` only if present from pre-0.5.0 worlds and performs zero writes on clean worlds).

### 4.5 Mobs — Full HP + Crosshair Pointed (Unified Billboard, Direct Line of Sight Only)
- Rendered via the **exact same** `ishihb:health_billboard` entity (`entity_alphatest` hardware Z-tested — **NEVER through walls**) with global `ishihb:visible = false` and per-viewer `@minecraft/server` `2.0.0` `player.setPropertyOverrideForEntity(billboard, "ishihb:visible", true)` / `removePropertyOverrideForEntity` — 100% private in multiplayer, zero font switch on hit, zero `mob.nameTag` writes, and bypasses the 32-mob passive farm cap.
- Direct line of sight is enforced by block-occluded `getEntitiesFromViewDirection` (`<=16` blocks; visible non-spectator players stop the ray).
- Uses reference-counted multi-viewer `AimTracker` (`recordAimDetailed`, `pruneExpiredDetailed`, `removeViewerDetailed`) + ~300ms hysteresis so individual viewers' overrides revoke immediately without breaking shared targets.

### 4.6 Mobs — Damaged (`hp < max`, Passive — No Aim Needed)
- Rendered via the unified `ishihb:health_billboard` entity (`ishihb:visible = true` globally, clearing any per-viewer overrides on transition from hover to damaged; seamlessly demoting back to private hover overrides if healed to full while aimed).
- Full-bright visual clarity: `"ignore_lighting": true` on all 10 render controllers + `[0, 180, 255]` PBR emissive texture sets; authentic **5×7 Mojangles** pixel font (slashed `0`, serifed `1`, `2`–`9`, `/`, opaque strictly in `x=4..10, y=3..11`, >=3px margin); uniform `[6.4, 6.4, 0]` quads with tight `2.8` kerning (`4.4 + (i - 1) * 2.8`), `visible_bounds_width: 4.5`, `v.center_x = 3.4 + v.len * 1.4`, and negative `center.position: ["-v.center_x", 0, 0]` centering.
- Anchored dynamically via `resolveMobHeightOffset` with dedicated boss anchors (`minecraft:ender_dragon` `4.5`, `minecraft:ghast` `4.1`, `minecraft:wither` `max(3.1, raw + 0.35)`, `minecraft:warden` `max(2.8, raw + 0.15)`), `BASE_CLEARANCE = 0.50`, `MIN_ANCHOR_HEIGHT = 0.85`, `+0.25` for custom names (`Boolean(mob.nameTag)`), clamped to `maxY - 0.1`.
- Zero-ghost guarantee: built-in `minecraft:timer` (~2.5s) self-destruct TTL refreshed while alive + immediate cleanup on `entityDie`, `entityRemove`, and server boot sweep so mid-air ghosts are impossible; NEVER include `minecraft:breathable` (prevents underwater bubbles above aquatic mobs).

### 4.7 Damaged Mob Distance, Visibility Parity & BDS/Android Performance Optimizations
- **`VANILLA_NAMETAG_MAX_DISTANCE = 64`:** Enforced **BOTH** per-client (`query.distance_from_camera <= 64.0`) and server-side via spatial C++ range queries (`dimension.getEntities({ location, maxDistance: 64, excludeTypes })`, deduplicated per dimension, with safe fallback and `shouldEvictBillboard` hover/transient-scan protection).
- Hide/despawn any billboard immediately whenever the mob has `minecraft:invisibility`, and exclude non-living entities.
- **6 Zero-Compromise Performance Optimizations:**
  1. Spatial C++ `maxDistance: 64` range scan queries (deduplicated per dimension).
  2. Cached 20-tick mob metadata (`cachedHeightOffset`, `cachedHasCustomName`, `cachedMaxY`, `isClose`) so 1-tick `tickSync()` reads ONLY `mob.location` (zero per-tick `getEffect`, `getComponent`, `getHeadLocation`, or `getDynamicProperty`).
  3. Distance-throttled tracking (`shouldSyncBillboardOnTick`: 20 Hz within `24` blocks or hovered; 10 Hz on even ticks at `24–64` blocks).
  4. State-diffed `playerController.js` polling (2-tick `isSneaking`-only check, 10-tick invisibility-expiry check only for `wasInvisible` players, 20-tick reconcile).
  5. Fast-reject guards in `deltaPopupController.js` before calling `world.getAllPlayers()` + fresh per-slot `MolangVariableMap` allocation (matching official Microsoft Learn particle usage).
  6. Zero `mob.nameTag` / `ishihb:orig_name` LevelDB writes during gameplay.

### 4.8 Floating `-health` / `+health` Particle Popups (`ishihb:health_delta`)
- Zero-entity Bedrock particle (`packs/heartbar/rp/particles/ishihb/health_delta.particle.json`) driven by `MolangVariableMap` with strictly lowercase `variable.ishihb_*` variable names, `max_lifetime: 0.78`, `linear_drag_coefficient: 2.1`, and `128x384` RGBA 5×7 Mojangles atlas `delta_popups.png` (opaque strictly in `x=60..66, y=3..11`, `[0, 180, 255]` PBR emissive).
- Uses `particles_alpha` (hardware depth-tested — NEVER renders through walls), `rotate_xyz` camera facing (coplanar, zero multiplayer mirroring), exact integer UV `u ∈ [16, 48]`, and omits `minecraft:particle_appearance_lighting` for full-bright legibility.
- Hover/float non-sinking physics (`damage`: `vy = 1.45, ay = -0.8`; `heal`: `vy = 1.15, ay = 0.0`) spawning cleanly above mob/boss heads (`+0.25`) or player head/shoulder (`+0.10`), clamped `1..9999`, filtering `< 0.5` jitter and `oldValue <= 0` respawn resets, capped at `MAX_POPUPS_PER_TICK = 12` within `POPUP_MAX_DISTANCE = 32` blocks.
- **Self-Hidden Player Popups:** Player health popups emit ONLY to *other* nearby players within 32 blocks via `viewer.spawnParticle(...)`, keeping 1st-person combat uncluttered (zero spawns when solo).
- **Strict Stealth Rule:** Popups MUST NEVER spawn for **crouching players**, **invisible players**, **spectator players**, **invisible mobs**, or excluded non-living entities.

---

## 5. Engineering & Verification Gate Rules

- **Sync Off `origin/main`:** Always run `git fetch origin main:refs/remotes/origin/main`, reset/create local `main` via `git checkout -B main origin/main`, and branch off `main` so GitHub Squash-and-Merge never causes branch conflicts.
- **Verified Git Identity (No `web-flow`):** Always confirm `git config user.name` is `ishikawamodz` AND `git config user.email` is NOT `noreply@github.com` (copy verified email dynamically from `git log --format="%ae" origin/main` before committing).
- **Branching & Commits:** Branch per milestone off `main` (e.g., `chore/m0-repo-foundation`), commit locally as `ishikawamodz`.
- **Zero Technical Debt:** Zero placeholders, zero `TODO` stubs in executed code, zero skipped tests, zero third-party `npm` dependencies, zero external CLI dependencies (`python3`, `zip`, `unzip`) inside `tools/`.
- **Zero Vanilla Overrides in `packs/heartbar/`:** Never override vanilla entity definitions (`entities/player.json`, `entity/player.entity.json`), vanilla `ui/` files, or vanilla `textures/entity/` assets inside `packs/heartbar/`.
- **Mandatory Gate:** `npm run verify` MUST pass 100% across all 6 stages before finalizing any milestone or emitting `<!-- GOAL_COMPLETE -->`.
