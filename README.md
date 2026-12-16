# minecraft-bedrock-mod

5-pack first-party Minecraft: Bedrock Edition `26.70` / BDS `1.26.70.3` add-on monorepo by `ishikawamodz` — built for Android mobile clients, Vibrant Visuals compatibility (`"capabilities": ["pbr"]`), and stable `@minecraft/server` `2.0.0`/`2.1.0` & `@minecraft/server-ui` `2.0.0`–`2.2.0` Script APIs with zero beta flags, zero `script_eval`, and zero npm dependencies.

## First-Party Packs

| Pack | Modules | Status | Description |
| --- | --- | --- | --- |
| `packs/heartbar/` | `bp/` + `rp/` | Ready (`0.6.1`) | Floating Health Bar with wall-occluded 32-block mob billboards and floating `-health`/`+health` particle popups |
| `packs/no-grief-creeper/` | `bp/` | Ready (`1.1.0`) | Event-driven No Grief Creeper behavior pack (preserves damage and knockback with zero block grief) |
| `packs/java-saturation/` | `bp/` + `rp/` | Ready (`1.1.0`) | Java-style Saturation HUD and 2-tick regeneration state machine with Vibrant Visuals PBR support |
| `packs/torch-offhand/` | `bp/` | Ready (`1.1.0`) | Multiplayer-safe Torch Offhand + Dynamic Light behavior pack (39 light items, native block API, crash-proof persistence) |
| `packs/reduced-visuals/` | `bp/` + `rp/` | Upcoming (M4B) | Reduced Visuals FPS and combat visibility add-on |

## Directory Layout

- `packs/` — All 5 first-party add-on packages (`heartbar`, `no-grief-creeper`, `java-saturation`, `torch-offhand`, `reduced-visuals`).
- `tools/` — Pure Node.js (`>=20`) verification gate (`verify.mjs`), JSONC parser, manifest/script/cross-reference checkers, and deterministic ZIP packager (`package.mjs`).
- `tests/` — Recursive `node:test` suites organized per pack (`tests/heartbar/`, `tests/no-grief-creeper/`, `tests/java-saturation/`, `tests/torch-offhand/`, `tests/tools/`).
- `dist/` — Generated `.mcpack` and `.mcaddon` archives (gitignored; cleaned automatically on rebuild).

## Local Commands

Requires Node.js `>=20` (no `npm install` needed).

```bash
npm run verify   # Run all 6 verification stages (JSONC, manifests, scripts, xref, tests, packaging)
npm test         # Run recursive node:test unit & verifier fixture suite (verify.mjs --tests-only)
npm run package  # Build dist/*.mcpack and dist/*.mcaddon and verify ZIP integrity
```

## Installing HeartBar (`0.6.1`) on BDS `1.26.70.3`

1. Run `npm run verify` (or `npm run package`) to generate `dist/heartbar-bp.mcpack`, `dist/heartbar-rp.mcpack`, and `dist/heartbar.mcaddon`.
2. Copy the unzipped contents of `packs/heartbar/bp/` into `<BDS_ROOT>/behavior_packs/heartbar_bp/` and `packs/heartbar/rp/` into `<BDS_ROOT>/resource_packs/heartbar_rp/` (or import `dist/heartbar.mcaddon` on Bedrock client/Realm).
3. Add the pack UUIDs and versions from `PROGRESS.md` to your world's `world_behavior_packs.json` and `world_resource_packs.json`:
   - BP Header UUID: `983ebe03-b935-4911-ad9d-ca1b8222ea68`, version `[0, 6, 1]`
   - RP Header UUID: `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6`, version `[0, 6, 1]`
4. Ensure no experimental toggles are needed — all first-party packs use stable Script APIs only.

See `GEMINI.md` for full architecture rules and `PROGRESS.md` for milestone tracking.
