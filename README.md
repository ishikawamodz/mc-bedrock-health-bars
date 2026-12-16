# minecraft-bedrock-mod

Bedrock `26.70` / BDS `1.26.70.3` add-on monorepo by `ishikawamodz` — built for Android mobile clients, Vibrant Visuals compatibility (`"capabilities": ["pbr"]`), and stable `@minecraft/server` `2.0.0` Script APIs with zero beta flags and zero npm dependencies.

## Directory Layout

- `packs/heartbar/` — First-party Floating Health Bar add-on (`bp/` Behavior Pack + `rp/` Resource Pack).
- `packs/optimized/` — Future home for audited and optimized third-party Resource Packs and Behavior Packs.
- `tools/` — Pure Node.js (`>=20`) verification gate (`verify.mjs`), JSONC parser, manifest/script/cross-reference checkers, and deterministic ZIP packager (`package.mjs`).
- `tests/` — Unit and fixture regression tests run with `node --test`.
- `dist/` — Generated `.mcpack` and `.mcaddon` archives (gitignored).

## Local Commands

Requires Node.js `>=20` (no `npm install` needed).

```bash
npm run verify   # Run all 6 verification stages (JSONC, manifests, scripts, xref, tests, packaging)
npm test         # Run node:test unit & verifier fixture suite
npm run package  # Build dist/*.mcpack and dist/*.mcaddon and verify ZIP integrity
```

## Installing on BDS `1.26.70.3`

1. Run `npm run verify` (or `npm run package`) to generate `dist/heartbar-bp.mcpack`, `dist/heartbar-rp.mcpack`, and `dist/heartbar.mcaddon`.
2. Copy the unzipped contents of `packs/heartbar/bp/` into `<BDS_ROOT>/behavior_packs/heartbar_bp/` and `packs/heartbar/rp/` into `<BDS_ROOT>/resource_packs/heartbar_rp/` (or import `dist/heartbar.mcaddon` on Bedrock client/Realm).
3. Add the pack UUIDs and versions from `PROGRESS.md` to your world's `world_behavior_packs.json` and `world_resource_packs.json`:
   - BP Header UUID: `983ebe03-b935-4911-ad9d-ca1b8222ea68`, version `[0, 6, 1]`
   - RP Header UUID: `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6`, version `[0, 6, 1]`
4. Ensure no experimental toggles are needed — HeartBar uses `@minecraft/server` `2.0.0` stable APIs only.

See `GEMINI.md` for full architecture rules and `PROGRESS.md` for milestone tracking.
