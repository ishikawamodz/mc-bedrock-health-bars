# PROGRESS.md — Milestone Tracker & Registry

## Milestones

- [x] **M0 — Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [x] **M1 — HeartBar Core Logic, Custom RP Heart Glyph, Player NameTag Runtime, and Crosshair-Hover Mob NameTag Engine** (`feat/m1-heartbar-core-nametags`)
- [x] **M2 — Damaged Mob Custom RP Billboard Entity, M1 Audit Fixes & Hardened XRef Verifier** (`feat/m2-damaged-mob-billboard`)
- [x] **M2.1 — Audit Hardening (`min_engine_version: [1, 21, 120]`, `minecraft:invisibility`, safe `excludeTypes` + `shouldEvictBillboard` + `maxY` clamping, zero `minecraft:breathable`, clean UTF-8 docs)**
- [x] **M3 — Damaged-Mob Billboard Polish (Centering, Full-Bright Lighting, `[6.4, 6.4, 0]` Sizing/Kerning, Slashed `0`) & Zero-Entity Crouch/Invis-Safe `-health` / `+health` Particle Popups** (`feat/m3-billboard-polish-and-delta-popups`)
- [x] **M3.1 — Unified Mob Billboards, Authentic 5×7 Mojangles Font, Boss Anchors, Non-Sinking Popup Physics, Self-Hidden Player Popups & BDS/Android Performance Optimizations** (`feat/m3-1-unified-billboard-and-optimizations`)
- [x] **M3.2 — Always-Active 32-Block Wall-Occluded Mob Billboards, Hit-Vanish & Named-Mob Jump Fixes, Dead Hover Code Removal & Hot-Path Runtime Optimizations** (`feat/m3-2-always-on-32b-and-optimizations`)
- [x] **M3.3 — Effective HP Delta Clamping (Overheal & Overkill Fix), Instant Join/Portal Billboard Scans & `tickRangeScan` Micro-Cleanup** (`fix/m3-3-effective-delta-clamp-and-portal-scan`)
- [x] **M4.0 — Upgrade Monorepo Foundation & Verification Toolchain for All 5 First-Party Packs** (`chore/m4-0-five-pack-monorepo-setup`)
- [ ] **M4A — First-Party Packs Migration & Hardening: `no-grief-creeper`, `java-saturation`, `torch-offhand`**
- [ ] **M4B — First-Party Pack Migration & Hardening: `reduced-visuals`**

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
│   ├── java-saturation/
│   │   └── .gitkeep
│   ├── no-grief-creeper/
│   │   └── .gitkeep
│   ├── reduced-visuals/
│   │   └── .gitkeep
│   └── torch-offhand/
│       └── .gitkeep
├── tests/
│   ├── heartbar/
│   │   ├── billboardAssets.test.mjs
│   │   ├── billboardLogic.test.mjs
│   │   ├── deltaPopup.test.mjs
│   │   ├── entityFilter.test.mjs
│   │   ├── glyphAtlas.test.mjs
│   │   ├── healthFormat.test.mjs
│   │   └── nameTagCodec.test.mjs
│   └── tools/
│       └── verifier.test.mjs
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
| `packs/heartbar/bp` | BP Header | `0.6.1` (`[0, 6, 1]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.6.1` (`[0, 6, 1]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.6.1` (`[0, 6, 1]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.6.1` (`[0, 6, 1]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.6.1` (`[0, 6, 1]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |

---

## Verification & Test Summary (M4.0)

- **Stage 1 — JSON / JSONC Syntax:** PASS (24 files checked, 0 errors)
- **Stage 2 — Manifests & Localization:** PASS (2 manifests checked, 0 errors)
- **Stage 3 — Script ESM & Imports:** PASS (10 scripts checked, 0 errors)
- **Stage 4 — XRef, PNG & Molang:** PASS (16 PNGs, 20 asset files checked, 0 errors)
- **Stage 5 — Unit Test Suite:** PASS (90/90 tests passed across 13 suites, 0 failed, 0 skipped)
- **Stage 6 — Packaging & ZIP Readback:** PASS (3 artifacts verified: `dist/heartbar-bp.mcpack` [15 entries, 22693 bytes], `dist/heartbar-rp.mcpack` [37 entries, 12607 bytes], `dist/heartbar.mcaddon` [52 entries, 36526 bytes])

---

## M3.3 Live Android / BDS `1.26.70.3` QA Checklist

1. **Effective HP Delta Clamping (`0.6.1`):**
   - Heal an `18/20` (or `17.4/20` displayed as `18/20`) mob/player with Instant Health or Regeneration — confirm popup shows **`+2`**, and healing at full `20/20` emits nothing.
   - Overkill an `8` HP mob with a `11`+ damage hit — confirm popup shows **`-8`**, never `-11`.
   - Finish off a living `< 0.5` HP mob (displayed as `1/max`) — confirm popup shows **`-1`**.
   - Let Health Boost expire (`24 -> 20` as `maxHealth` returns to `20`) — confirm zero bogus `-4` popup.
2. **Instant Mob Bars on Join / Respawn / Portal Travel:** Join BDS, respawn, or step through a Nether/End portal — confirm nearby mob health bars appear on tick 0 with no 0.5s scan delay.
3. **Always-Active 32-Block Wall-Occluded Billboards & Stealth Parity:** Confirm bars stay wall-occluded within 32 blocks, named mobs align cleanly below vanilla `Name`, and crouch/invisibility/spectator stealth rules remain 100% enforced.
