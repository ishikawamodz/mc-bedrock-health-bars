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
- Hidden; `entity.nameTag` remains untouched.
- Original anvil / custom mob names are persisted in Dynamic Property `ishihb:orig_name` so restoring or combining names never loses or duplicates suffixes.

### 4.5 Mobs — Full HP + Crosshair Pointed (Direct Line of Sight Only)
- Shown via native `entity.nameTag` (`always_show: false`), **NEVER through walls**.
- Direct line of sight is enforced by block-occluded `getEntitiesFromViewDirection` raycast combined with vanilla client occlusion.
- Uses reference-counted viewer sets per target mob + ~300ms hysteresis to eliminate flicker, preserving `ishihb:orig_name` above the heart line when present.

### 4.6 Mobs — Damaged (`hp < max`, Passive — No Aim Needed)
- Rendered via a damaged-only custom RP billboard entity (`entity_alphatest` material, `LessEqual` hardware Z-test — **NEVER passes through walls**).
- Full-bright visual clarity: `"ignore_lighting": true` on all 10 render controllers + `[0, 180, 255]` PBR emissive texture sets; classic Minecraft slashed `0`; uniform `[6.4, 6.4, 0]` quads with tight `3.2` kerning, `visible_bounds_width: 4.5`, `v.center_x = 3.6 + v.len * 1.6`, and negative `center.position: ["-v.center_x", 0, 0]` centering.
- Anchored dynamically according to mob bounding height (`BASE_CLEARANCE = 0.50`, `MIN_ANCHOR_HEIGHT = 0.85`, `+0.25` for custom names, clamped to `maxY - 0.1` inside dimension build height).
- Zero-ghost guarantee: built-in `minecraft:timer` (~2.5s) self-destruct TTL refreshed while alive + immediate cleanup on `entityDie`, `entityRemove`, and server boot sweep so mid-air ghosts are impossible; NEVER include `minecraft:breathable` (prevents underwater bubbles above aquatic mobs).

### 4.7 Damaged Mob Distance & Visibility Parity
- **`VANILLA_NAMETAG_MAX_DISTANCE = 64`:** Must match the exact distance at which vanilla player usernames disappear (`64` blocks).
- Enforced **BOTH**:
  1. **Per-client** via RP render controller Molang (`query.distance_from_camera <= 64.0`), so distant players in multiplayer never see another player's active billboard.
  2. **Server-side**, spawning and maintaining damaged billboards only while at least one eligible player is within `64` blocks (with safe native `RANGE_SCAN_EXCLUDE_TYPES` and `shouldEvictBillboard` transient-scan protection).
- Hide/despawn the damaged billboard whenever the mob has the `minecraft:invisibility` status effect.
- Exclude non-living entities (Armor Stands, Boats, Minecarts, Item Frames, projectiles, etc.).
- Suppress the HP suffix on `mob.nameTag` while a mob is damaged so aiming at a damaged mob never creates double health bars.

### 4.8 Floating `-health` / `+health` Particle Popups (`ishihb:health_delta`)
- Zero-entity Bedrock particle (`packs/heartbar/rp/particles/ishihb/health_delta.particle.json`) driven by `MolangVariableMap` with strictly lowercase `variable.ishihb_*` variable names and `128x384` RGBA atlas `delta_popups.png` (`[0, 180, 255]` PBR emissive).
- Uses `particles_alpha` (hardware depth-tested — NEVER renders through walls), `rotate_xyz` camera facing (coplanar, zero multiplayer mirroring), and omits `minecraft:particle_appearance_lighting` for full-bright legibility.
- Red `-X` damage popups and green `+X` heal popups (clamped `1..9999`, filtering `< 0.5` fractional jitter and `oldValue <= 0` respawn resets), capped at `MAX_POPUPS_PER_TICK = 12` within `POPUP_MAX_DISTANCE = 32` blocks.
- **Strict Stealth Rule:** Popups MUST NEVER spawn for **crouching players**, **invisible players**, **spectator players**, **invisible mobs**, or excluded non-living entities.

---

## 5. Engineering & Verification Gate Rules

- **Branching & Commits:** Branch per milestone off `main` (e.g., `chore/m0-repo-foundation`), commit locally as `ishikawamodz`.
- **Zero Technical Debt:** Zero placeholders, zero `TODO` stubs in executed code, zero skipped tests, zero third-party `npm` dependencies, zero external CLI dependencies (`python3`, `zip`, `unzip`) inside `tools/`.
- **Zero Vanilla Overrides in `packs/heartbar/`:** Never override vanilla entity definitions (`entities/player.json`, `entity/player.entity.json`), vanilla `ui/` files, or vanilla `textures/entity/` assets inside `packs/heartbar/`.
- **Mandatory Gate:** `npm run verify` MUST pass 100% across all 6 stages before finalizing any milestone or emitting `<!-- GOAL_COMPLETE -->`.
