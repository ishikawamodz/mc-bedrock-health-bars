# PROGRESS.md — Milestone Tracker & Registry

## Milestones

- [x] **M0 — Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [x] **M1 — HeartBar Core Logic, Custom RP Heart Glyph, Player NameTag Runtime, and Crosshair-Hover Mob NameTag Engine** (`feat/m1-heartbar-core-nametags`)
- [ ] **M2 — Damaged Mob Custom RP Billboard Entity** (custom billboard BP+RP entity, `entity_alphatest` / `LessEqual` Z-test, `query.distance_from_camera <= 64.0`, dynamic height anchor, ~2s `minecraft:timer` TTL + zero-ghost lifecycle sweeps)
- [ ] **M3 — Visual Polish, Edge-Case Hardening & Android/Vibrant Visuals QA** (in-game BDS `1.26.70.3` + Android validation, performance profiling, edge-case hardening)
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
│   │   │   ├── scripts/
│   │   │   │   ├── main.js
│   │   │   │   ├── core/
│   │   │   │   │   ├── aimTracker.js
│   │   │   │   │   ├── entityFilter.js
│   │   │   │   │   ├── healthFormat.js
│   │   │   │   │   └── nameTagCodec.js
│   │   │   │   └── runtime/
│   │   │   │       ├── healthReader.js
│   │   │   │       ├── mobHoverController.js
│   │   │   │       └── playerController.js
│   │   │   └── texts/
│   │   │       ├── languages.json
│   │   │       └── en_US.lang
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── font/
│   │       │   └── glyph_E8.png
│   │       └── texts/
│   │           ├── languages.json
│   │           └── en_US.lang
│   └── optimized/
│       └── .gitkeep
├── tests/
│   ├── aimTracker.test.mjs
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
| `packs/heartbar/bp` | BP Header | `0.2.0` (`[0, 2, 0]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.2.0` (`[0, 2, 0]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.2.0` (`[0, 2, 0]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.2.0` (`[0, 2, 0]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.2.0` (`[0, 2, 0]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |

---

## Verification & Test Summary (M1)

- **Stage 1 — JSON / JSONC Syntax:** PASS (4 files checked, 0 errors)
- **Stage 2 — Manifests & Localization:** PASS (2 manifests checked, 0 errors)
- **Stage 3 — Script ESM & Imports:** PASS (8 scripts checked, 0 errors)
- **Stage 4 — XRef, PNG & Molang:** PASS (3 PNGs, 0 asset files checked, 0 errors)
- **Stage 5 — Unit Test Suite:** PASS (54/54 tests passed across 10 suites, 0 failed, 0 skipped)
- **Stage 6 — Packaging & ZIP Readback:** PASS (3 artifacts verified: `dist/heartbar-bp.mcpack` [12 entries, 11093 bytes], `dist/heartbar-rp.mcpack` [5 entries, 1309 bytes], `dist/heartbar.mcaddon` [17 entries, 12788 bytes])

---

## M2 Handoff Notes

1. Branch `feat/m2-damaged-mob-billboard` off `main` after merging M1, and bump BP + RP manifest versions in sync to `0.3.0` (`[0, 3, 0]`) while keeping all 5 UUIDs unchanged.
2. Plug the M2 damaged-mob billboard manager directly into `createMobHoverController({ isExternallyRendered: (entityId) => billboardManager.isRendered(entityId) })` inside `packs/heartbar/bp/scripts/main.js`. Whenever M2 starts rendering a damaged mob externally, call `mobHoverController.suppressTarget(entityId)` so aiming at a damaged mob never creates double health bars.
3. Enforce `VANILLA_NAMETAG_MAX_DISTANCE = 64` (exported from `packs/heartbar/bp/scripts/core/healthFormat.js`) on BOTH the client RP render controller (`query.distance_from_camera <= 64.0`) and server-side spawn/maintenance loops.
4. Use `entity_alphatest` (`LessEqual` hardware Z-test — never passes through walls), `ishihb:` custom entity namespace (automatically excluded by `isEligibleMobType`), ~2s `minecraft:timer` TTL self-destruct, and `entityDie` / `entityRemove` / `worldLoad` boot sweeps for zero-ghost guarantees.
5. Reuse `formatHealthValue`, `isEligibleMobType`, `isEntityInvisible`, `isPlayerSpectator`, and `readEntityHealth` without duplicating logic.
