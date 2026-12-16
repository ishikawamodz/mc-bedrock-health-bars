# PROGRESS.md — Milestone Tracker & Registry

## Milestones

- [x] **M0 — Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [x] **M1 — HeartBar Core Logic, Custom RP Heart Glyph, Player NameTag Runtime, and Crosshair-Hover Mob NameTag Engine** (`feat/m1-heartbar-core-nametags`)
- [x] **M2 — Damaged Mob Custom RP Billboard Entity, M1 Audit Fixes & Hardened XRef Verifier** (`feat/m2-damaged-mob-billboard`)
- [x] **M2.1 — Audit Hardening (`min_engine_version: [1, 21, 120]`, `minecraft:invisibility`, safe `excludeTypes` + `shouldEvictBillboard` + `maxY` clamping, zero `minecraft:breathable`, clean UTF-8 docs)**
- [x] **M3 — Damaged-Mob Billboard Polish (Centering, Full-Bright Lighting, `[6.4, 6.4, 0]` Sizing/Kerning, Slashed `0`) & Zero-Entity Crouch/Invis-Safe `-health` / `+health` Particle Popups** (`feat/m3-billboard-polish-and-delta-popups`)
- [x] **M3.1 — Unified Mob Billboards, Authentic 5×7 Mojangles Font, Boss Anchors, Non-Sinking Popup Physics, Self-Hidden Player Popups & BDS/Android Performance Optimizations** (`feat/m3-1-unified-billboard-and-optimizations`)
- [x] **M3.2 — Always-Active 32-Block Wall-Occluded Mob Billboards, Hit-Vanish & Named-Mob Jump Fixes, Dead Hover Code Removal & Hot-Path Runtime Optimizations** (`feat/m3-2-always-on-32b-and-optimizations`)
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
│   │   │   │   │   ├── billboardLogic.js
│   │   │   │   │   ├── deltaPopupLogic.js
│   │   │   │   │   ├── entityFilter.js
│   │   │   │   │   ├── healthFormat.js
│   │   │   │   │   └── nameTagCodec.js
│   │   │   │   └── runtime/
│   │   │   │       ├── billboardController.js
│   │   │   │       ├── deltaPopupController.js
│   │   │   │       ├── healthReader.js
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
│   │               ├── glyph_0.png .. glyph_9.png (5x7 Mojangles)
│   │               ├── glyph_slash.png (5x7 Mojangles)
│   │               ├── glyph_heart.png
│   │               └── glyph_*.texture_set.json (12 PBR emissive sets)
│   └── optimized/
│       └── .gitkeep
├── tests/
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
| `packs/heartbar/bp` | BP Header | `0.6.0` (`[0, 6, 0]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.6.0` (`[0, 6, 0]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.6.0` (`[0, 6, 0]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.6.0` (`[0, 6, 0]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.6.0` (`[0, 6, 0]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |

---

## Verification & Test Summary (M3.2)

- **Stage 1 — JSON / JSONC Syntax:** PASS (24 files checked, 0 errors)
- **Stage 2 — Manifests & Localization:** PASS (2 manifests checked, 0 errors)
- **Stage 3 — Script ESM & Imports:** PASS (10 scripts checked, 0 errors)
- **Stage 4 — XRef, PNG & Molang:** PASS (16 PNGs, 20 asset files checked, 0 errors)
- **Stage 5 — Unit Test Suite:** PASS (77/77 tests passed across 13 suites, 0 failed, 0 skipped)
- **Stage 6 — Packaging & ZIP Readback:** PASS (3 artifacts verified: `dist/heartbar-bp.mcpack` [15 entries, 22173 bytes], `dist/heartbar-rp.mcpack` [37 entries, 12607 bytes], `dist/heartbar.mcaddon` [52 entries, 36006 bytes])

---

## M3.2 Live Android / BDS `1.26.70.3` QA Checklist

1. **Always-Active 32-Block Wall-Occluded Billboards (`0.6.0`):** Approach full-HP and damaged mobs within 32 blocks — confirm bars appear immediately on load/spawn with zero crosshair hover required, disappear cleanly past 32 blocks, hide immediately behind solid walls (`entity_alphatest`), and never vanish or flicker on first hit.
2. **Named-Mob Alignment & Boss Anchors:** Rename a mob with a Name Tag and confirm the health bar sits cleanly below vanilla `Name` with zero upward jump; verify Ender Dragon (`4.5`), Ghast (`4.1`), Wither (`3.1+`), and Warden (`2.8+`) stay cleanly above silhouettes.
3. **Invisibility, Death & Stealth Parity:** Apply `minecraft:invisibility` to mobs/players and kill mobs — confirm instant billboard despawn and zero ghost bars; confirm players hide nameTag bars while crouching, invisible, or in Spectator mode, and never see their own delta popups in 1st person.
4. **BDS/Android Performance Under Load:** Verify smooth tick times in dense mob farms (>32 mobs) with nearest-32 pre-sorted 10-tick range scans, stationary-mob dimension-check skipping, 10 Hz `16–32` block tracking, O(1) damage HP sync, zero-allocation mob delta proximity checks, and 40-tick idle player reconcile.
