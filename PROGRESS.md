# PROGRESS.md — Milestone Tracker & Registry

## Milestones

- [x] **M0 — Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [x] **M1 — HeartBar Core Logic, Custom RP Heart Glyph, Player NameTag Runtime, and Crosshair-Hover Mob NameTag Engine** (`feat/m1-heartbar-core-nametags`)
- [x] **M2 — Damaged Mob Custom RP Billboard Entity, M1 Audit Fixes & Hardened XRef Verifier** (`feat/m2-damaged-mob-billboard`)
- [x] **M2.1 — Audit Hardening (`min_engine_version: [1, 21, 120]`, `minecraft:invisibility`, safe `excludeTypes` + `shouldEvictBillboard` + `maxY` clamping, zero `minecraft:breathable`, clean UTF-8 docs)**
- [x] **M3 — Damaged-Mob Billboard Polish (Centering, Full-Bright Lighting, `[6.4, 6.4, 0]` Sizing/Kerning, Slashed `0`) & Zero-Entity Crouch/Invis-Safe `-health` / `+health` Particle Popups** (`feat/m3-billboard-polish-and-delta-popups`)
- [ ] **M4 — Third-Party Pack Optimization Pipeline (`packs/optimized/`)** (auditing, format v2/v3 compatibility, performance profiling)

---

## Directory Map

```text
.
├── .github/workflows/validate-and-package.yml
├── .gitattributes
├── .gitignore
├── CLAUDE.md
├── GEMINI.md
├── PROGRESS.md
├── README.md
├── package.json
├── packs/
│   ├── heartbar/
│   │   ├── bp/
│   │   │   ├── manifest.json
│   │   │   ├── pack_icon.png
│   │   │   ├── entities/
│   │   │   │   └── ishihb/
│   │   │   │       └── health_billboard.json
│   │   │   ├── scripts/
│   │   │   │   ├── main.js
│   │   │   │   ├── core/
│   │   │   │   │   ├── aimTracker.js
│   │   │   │   │   ├── billboardLogic.js
│   │   │   │   │   ├── deltaPopupLogic.js
│   │   │   │   │   ├── entityFilter.js
│   │   │   │   │   ├── healthFormat.js
│   │   │   │   │   └── nameTagCodec.js
│   │   │   │   └── runtime/
│   │   │   │       ├── billboardController.js
│   │   │   │       ├── deltaPopupController.js
│   │   │   │       ├── healthReader.js
│   │   │   │       ├── mobHoverController.js
│   │   │   │       └── playerController.js
│   │   │   └── texts/
│   │   │       ├── languages.json
│   │   │       └── en_US.lang
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── animations/
│   │       │   └── ishihb/
│   │       │       └── health_billboard.animation.json
│   │       ├── entity/
│   │       │   └── ishihb/
│   │       │       └── health_billboard.entity.json
│   │       ├── font/
│   │       │   └── glyph_E8.png
│   │       ├── models/
│   │       │   └── entity/
│   │       │       └── ishihb/
│   │       │           └── health_billboard.geo.json
│   │       ├── particles/
│   │       │   └── ishihb/
│   │       │       └── health_delta.particle.json
│   │       ├── render_controllers/
│   │       │   └── ishihb/
│   │       │       └── health_billboard.render_controllers.json
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       └── textures/
│   │           ├── textures_list.json
│   │           └── ishihb/
│   │               ├── delta_popups.png
│   │               ├── delta_popups.texture_set.json
│   │               ├── glyph_0.png .. glyph_9.png
│   │               ├── glyph_slash.png
│   │               ├── glyph_heart.png
│   │               └── glyph_*.texture_set.json (12 PBR emissive sets)
│   └── optimized/
│       └── .gitkeep
├── tests/
│   ├── aimTracker.test.mjs
│   ├── billboardAssets.test.mjs
│   ├── billboardLogic.test.mjs
│   ├── deltaPopup.test.mjs
│   ├── entityFilter.test.mjs
│   ├── glyphAtlas.test.mjs
│   ├── healthFormat.test.mjs
│   ├── nameTagCodec.test.mjs
│   └── verifier.test.mjs
└── tools/
    ├── verify.mjs
    ├── package.mjs
    ├── checks/
    │   ├── manifests.mjs
    │   ├── scripts.mjs
    │   └── xref.mjs
    └── lib/
        ├── jsonc.mjs
        └── zip.mjs
```

---

## Pack UUID & Version Registry

| Pack | Role | Version | UUID |
| --- | --- | --- | --- |
| `packs/heartbar/bp` | BP Header | `0.4.0` (`[0, 4, 0]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.4.0` (`[0, 4, 0]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.4.0` (`[0, 4, 0]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.4.0` (`[0, 4, 0]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.4.0` (`[0, 4, 0]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |

---

## Verification & Test Summary (M3)

- **Stage 1 — JSON / JSONC Syntax:** PASS (24 files checked, 0 errors)
- **Stage 2 — Manifests & Localization:** PASS (2 manifests checked, 0 errors)
- **Stage 3 — Script ESM & Imports:** PASS (12 scripts checked, 0 errors)
- **Stage 4 — XRef, PNG & Molang:** PASS (16 PNGs, 20 asset files checked, 0 errors)
- **Stage 5 — Unit Test Suite:** PASS (83/83 tests passed across 14 suites, 0 failed, 0 skipped)
- **Stage 6 — Packaging & ZIP Readback:** PASS (3 artifacts verified: `dist/heartbar-bp.mcpack` [17 entries, 24437 bytes], `dist/heartbar-rp.mcpack` [37 entries, 12608 bytes], `dist/heartbar.mcaddon` [54 entries, 38319 bytes])

---

## M3 Live Android / BDS `1.26.70.3` Verification Checklist

1. **Zero-Experimental Boot (`0.4.0` / `min_engine_version: [1, 21, 120]`):** Deploy `dist/heartbar-bp.mcpack` + `dist/heartbar-rp.mcpack` (or `dist/heartbar.mcaddon`) on BDS `1.26.70.3` with zero experimental toggles; confirm zero content-log errors on server startup and Android client join.
2. **Damaged-Mob Billboard Polish:** Damage pigs, cows, zombies, and aquatic mobs (e.g., drowned/cod) — verify the `❤ <hp>/<max>` bar centers symmetrically over the mob (`-v.center_x`), renders bright/unshaded at every sun angle (`"ignore_lighting": true` + `[0, 180, 255]` PBR emissive), shows crisp `[6.4, 6.4, 0]` glyphs with `3.2` kerning and slashed `0`, and produces zero underwater bubbles (no `minecraft:breathable`).
3. **Floating `-health` / `+health` Particle Popups:** Hit and heal mobs and standing players within 32 blocks — verify crisp red `-X` and green `+X` popups float up without wall bleed (`particles_alpha`), mirror-free across multiplayer views (`rotate_xyz`), and filter respawn/sub-0.5 regen noise.
4. **Strict Stealth & Visibility Parity:** Verify zero `-health` / `+health` popups emit for **crouching players**, **invisible players**, **spectator players**, or **invisible mobs**, and verify `minecraft:invisibility` immediately hides player health lines, mob hover tags, billboards, and popups.
