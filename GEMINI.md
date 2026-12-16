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

### 4.4 Mobs — Always-Active 32-Block Wall-Occluded Billboards (Full HP AND Damaged)
- Every eligible living non-invisible mob (Full HP AND Damaged) within `32` blocks (`MOB_BILLBOARD_MAX_DISTANCE = 32`) renders via `ishihb:health_billboard` (`entity_alphatest` hardware Z-tested — strictly occluded by walls, **NEVER through walls**) with zero `mob.nameTag` mutations and zero crosshair-hover/aim raycasts.
- BP entity defines ONLY `ishihb:hp` (`default: 0`, `range: [0, 9999]`, `client_sync: true`) and `ishihb:max_hp` (`default: 20`, `range: [1, 9999]`, `client_sync: true`). RP `pre_animation` derives `v.visible = v.hp > 0 && v.max > 0;` (default `hp = 0` keeps frame 0 invisible until synced) and `v.in_range = q.distance_from_camera <= 32.0;`.
- Full-bright visual clarity: `"ignore_lighting": true` on all 10 render controllers + `[0, 180, 255]` PBR emissive texture sets; authentic **5×7 Mojangles** pixel font (slashed `0`, serifed `1`, `2`–`9`, `/`, opaque strictly in `x=4..10, y=3..11`, >=3px margin); uniform `[6.4, 6.4, 0]` quads with tight `2.8` kerning (`4.4 + (i - 1) * 2.8`), `visible_bounds_width: 4.5`, `v.center_x = 3.4 + v.len * 1.4`, and negative `center.position: ["-v.center_x", 0, 0]` centering.
- Anchored dynamically via `resolveMobHeightOffset` with dedicated boss anchors (`minecraft:ender_dragon` `4.5`, `minecraft:ghast` `4.1`, `minecraft:wither` `max(3.1, raw + 0.35)`, `minecraft:warden` `max(2.8, raw + 0.15)`), uniform `BASE_CLEARANCE = 0.50`, `MIN_ANCHOR_HEIGHT = 0.85` (zero extra vertical lift on named mobs so billboards sit cleanly beneath vanilla `Name`), clamped to `maxY - 0.1`.
- Zero-ghost guarantee: built-in alternating 2.5s `minecraft:timer` (`ishihb:ttl_a`/`ishihb:ttl_b`) self-destruct TTL refreshed while alive + immediate cleanup on `entityDie`, `entityRemove`, `effectAdd` (`minecraft:invisibility`), `entityLoad`, and server boot sweep; NEVER include `minecraft:breathable` or `minecraft:persistent`.

### 4.5 Mob Distance, Visibility Parity & BDS/Android Runtime Optimizations
- **`MOB_BILLBOARD_MAX_DISTANCE = 32`:** Enforced **BOTH** per-client (`q.distance_from_camera <= 32.0`) and server-side via spatial C++ range queries (`dimension.getEntities({ location, maxDistance: 32, excludeTypes })`, deduplicated per dimension, with safe fallback and `shouldEvictBillboard` transient-scan protection), capped at `MAX_ACTIVE_BILLBOARDS = 32` nearest mobs.
- Hide/despawn any billboard immediately whenever the mob has `minecraft:invisibility`, dies, or is an excluded non-living entity.
- **Hot-Path Performance Optimizations:**
  1. Spatial C++ `maxDistance: 32` range scan every `10` ticks (`0.5s`) with **nearest-32 pre-sorting** (`sortBillboardCandidates`) that breaks after selecting `32` living non-invisible mobs (skipping effect/component reads on mobs #33..#100 in crowded farms).
  2. Cached 20-tick mob metadata (`cachedHeightOffset`, `cachedMaxY`, `isClose`) + **stationary-mob dimension-check skip** in 1-tick `tickSync()` (reads `mob.location` first and skips `mob.dimension.id` when `!moved && !heartbeatDue`).
  3. Distance-throttled tracking (`shouldSyncBillboardOnTick`: 20 Hz within `16` blocks; 10 Hz on even ticks at `16–32` blocks).
  4. **O(1) damage fast path** in `entityHealthChanged` (updates `ishihb:hp`/`ishihb:max_hp` diff-only directly on already-tracked mobs with zero `world.getAllPlayers()` scan) + fast-reject `entitySpawn` (checks `isEligibleMobType` then `<= 32` blocks before effect/health reads) + immediate `tickRangeScan()` on `start()`, `playerSpawn`, and `playerDimensionChange` (instant bars on join, respawn, and Nether/End portal travel).
  5. Zero-allocation early-exit `hasAnyPlayerWithinPopupRange` for mob delta popups + fresh per-slot `MolangVariableMap` allocation.
  6. State-diffed `playerController.js` polling (2-tick `isSneaking`-only check, 10-tick invisibility-expiry check only for `wasInvisible` players, 40-tick idle reconcile) and zero `mob.nameTag` LevelDB writes.

### 4.6 Floating `-health` / `+health` Particle Popups (`ishihb:health_delta`)
- Zero-entity Bedrock particle (`packs/heartbar/rp/particles/ishihb/health_delta.particle.json`) driven by `MolangVariableMap` with strictly lowercase `variable.ishihb_*` variable names, `max_lifetime: 0.78`, `linear_drag_coefficient: 2.1`, and `128x384` RGBA 5×7 Mojangles atlas `delta_popups.png` (opaque strictly in `x=60..66, y=3..11`, `[0, 180, 255]` PBR emissive).
- Uses `particles_alpha` (hardware depth-tested — NEVER renders through walls), `rotate_xyz` camera facing (coplanar, zero multiplayer mirroring), exact integer UV `u ∈ [16, 48]`, and omits `minecraft:particle_appearance_lighting` for full-bright legibility.
- Hover/float non-sinking physics (`damage`: `vy = 1.45, ay = -0.8`; `heal`: `vy = 1.15, ay = 0.0`) spawning cleanly above mob/boss heads (`+0.25`) or player head/shoulder (`+0.10`), clamped to actual effective HP gained/lost within `[0, maxHealth]` (`1..9999`) so overheal (`18/20 + 3 -> +2`, `17.4/20 -> 20/20 -> +2`, `20/20 + 4 -> none`) and overkill (`8 HP - 11 -> -8`) never inflate, lethal blows on `< 0.5` HP living mobs preserve `-1`, and `< 0.5` jitter, respawn resets (`clampedOld <= 0`), and Health Boost expiry (`24 -> 20` at `maxHealth = 20`) emit nothing; capped at `MAX_POPUPS_PER_TICK = 12` within `POPUP_MAX_DISTANCE = 32` blocks.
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
