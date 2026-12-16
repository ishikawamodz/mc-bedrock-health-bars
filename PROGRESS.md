# PROGRESS.md — Milestone Tracker & Registry

## Milestones

- [x] **M0 — Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [x] **M1 — HeartBar Core Logic, Custom RP Heart Glyph, Player NameTag Runtime, and Crosshair-Hover Mob NameTag Engine** (`feat/m1-heartbar-core-nametags`)
- [x] **M2 — Damaged Mob Custom RP Billboard Entity, M1 Audit Fixes & Hardened XRef Verifier** (`feat/m2-damaged-mob-billboard`)
- [x] **M2.1 — Audit Hardening (`min_engine_version: [1, 21, 120]`, `minecraft:invisibility`, safe `excludeTypes` + `shouldEvictBillboard` + `maxY` clamping, zero `minecraft:breathable`, clean UTF-8 docs)**
- [x] **M3 — Damaged-Mob Billboard Polish (Centering, Full-Bright Lighting, `[6.4, 6.4, 0]` Sizing/Kerning, Slashed `0`) & Zero-Entity Crouch/Invis-Safe `-health` / `+health` Particle Popups** (`feat/m3-billboard-polish-and-delta-popups`)
- [x] **M3.1 — Unified Mob Billboards (`ishihb:visible` + Per-Player Property Overrides), Authentic 5×7 Mojangles Font, Boss Anchors, Non-Sinking Popup Physics, Self-Hidden Player Popups & 6 BDS/Android Performance Optimizations** (`feat/m3-1-unified-billboard-and-optimizations`)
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
│   │               ├── glyph_0.png .. glyph_9.png (5x7 Mojangles)
│   │               ├── glyph_slash.png (5x7 Mojangles)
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
| `packs/heartbar/bp` | BP Header | `0.5.0` (`[0, 5, 0]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.5.0` (`[0, 5, 0]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.5.0` (`[0, 5, 0]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.5.0` (`[0, 5, 0]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.5.0` (`[0, 5, 0]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |

---

## Verification & Test Summary (M3.1)

- **Stage 1 — JSON / JSONC Syntax:** PASS (24 files checked, 0 errors)
- **Stage 2 — Manifests & Localization:** PASS (2 manifests checked, 0 errors)
- **Stage 3 — Script ESM & Imports:** PASS (12 scripts checked, 0 errors)
- **Stage 4 — XRef, PNG & Molang:** PASS (16 PNGs, 20 asset files checked, 0 errors)
- **Stage 5 — Unit Test Suite:** PASS (86/86 tests passed across 14 suites, 0 failed, 0 skipped)
- **Stage 6 — Packaging & ZIP Readback:** PASS (3 artifacts verified: `dist/heartbar-bp.mcpack` [17 entries, 27995 bytes], `dist/heartbar-rp.mcpack` [37 entries, 12614 bytes], `dist/heartbar.mcaddon` [54 entries, 41883 bytes])

---

## M3.1 Live Android / BDS `1.26.70.3` QA Checklist

1. **Zero Font Switch & Private Multiplayer Hover (`0.5.0`):** Aim at a full-HP mob with Player A while Player B stands nearby — confirm ONLY Player A sees the crisp 5×7 Mojangles billboard (`ishihb:visible` override), then hit the mob and confirm zero font switch, zero jump, and instant global visibility for both players. Heal the mob back to full while aimed and confirm seamless return to private hover.
2. **Boss Anchors & 5×7 Mojangles Clarity:** Test Ender Dragon (`4.5`), Ghast (`4.1`), Wither (`3.1+`), and Warden (`2.8+`) — confirm billboards and popups sit cleanly above boss silhouettes with crisp 5×7 Mojangles numerals and `2.8` kerning.
3. **Non-Sinking `-X` / `+X` Popups & Self-Hidden Player Popups:** Damage/heal mobs and players — confirm popups rise above mob heads and hover without sinking into the ground, players NEVER see their own damage/heal popups in 1st person while nearby other players within 32 blocks do, and crouch/invisibility/spectator suppression remains 100% enforced.
4. **BDS/Android Performance Under Load:** Verify smooth tick times in mob farms (>32 mobs, hover still bypasses cap) with spatial `maxDistance: 64` queries, 20-tick metadata caching, 10 Hz distant sync throttling, and state-diffed player crouch polling.
