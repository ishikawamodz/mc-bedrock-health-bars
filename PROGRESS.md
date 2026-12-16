# PROGRESS.md — Milestone Tracker & Registry

## Milestones

- [x] **M0 — Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [ ] **M1 — Player & Full-HP Aimed Mob Health Bars** (player standing/crouching/invisibility/spectator `nameTag`, dynamic property `ishihb:orig_name`, occluded raycast + ref-counted viewer sets + 300ms hysteresis)
- [ ] **M2 — Damaged Mob Custom RP Billboard Entity** (custom billboard BP+RP entity, `entity_alphatest` / `LessEqual` Z-test, `query.distance_from_camera <= 64.0`, dynamic height anchor, ~2s `minecraft:timer` TTL + zero-ghost lifecycle sweeps)
- [ ] **M3 — Custom RP Heart Glyph, Visual Polish & Android/Vibrant Visuals QA** (custom font/glyph textures, edge-case hardening, BDS `1.26.70.3` runtime validation)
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
│   │   │   │   └── core/healthFormat.js
│   │   │   └── texts/
│   │   │       ├── languages.json
│   │   │       └── en_US.lang
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       └── texts/
│   │           ├── languages.json
│   │           └── en_US.lang
│   └── optimized/
│       └── .gitkeep
├── tests/
│   ├── healthFormat.test.mjs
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
| `packs/heartbar/bp` | BP Header | `0.1.0` (`[0, 1, 0]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.1.0` (`[0, 1, 0]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.1.0` (`[0, 1, 0]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.1.0` (`[0, 1, 0]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.1.0` (`[0, 1, 0]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |

---

## Verification & Test Summary (M0)

- **Stage 1 — JSON / JSONC Syntax:** PASS (4 files checked, 0 errors)
- **Stage 2 — Manifests & Localization:** PASS (2 manifests checked, 0 errors)
- **Stage 3 — Script ESM & Imports:** PASS (2 scripts checked, 0 errors)
- **Stage 4 — XRef, PNG & Molang:** PASS (2 PNGs checked, 0 errors)
- **Stage 5 — Unit Test Suite:** PASS (32/32 tests passed across 6 suites, 0 failed, 0 skipped)
- **Stage 6 — Packaging & ZIP Readback:** PASS (3 artifacts verified: `dist/heartbar-bp.mcpack` [6 entries, 2115 bytes], `dist/heartbar-rp.mcpack` [4 entries, 1022 bytes], `dist/heartbar.mcaddon` [10 entries, 3355 bytes])

---

## M1 Handoff Notes

1. Branch `feat/m1-player-and-aim-healthbar` off `main` (after merging M0).
2. Reuse `formatHealthValue`, `formatHealthLabel`, and `VANILLA_NAMETAG_MAX_DISTANCE` from `packs/heartbar/bp/scripts/core/healthFormat.js`.
3. Implement player standing/crouching/Spectator/invisibility `nameTag` management and full-HP mob aim raycast (`getEntitiesFromViewDirection`) with ref-counted viewer sets, ~300ms hysteresis, and `ishihb:orig_name` Dynamic Property persistence.
4. Keep `entity.isValid` as a boolean property and subscribe via `world.afterEvents.worldLoad` (Script API `2.0.0` stable).
5. Preserve BP `data` module UUID (`693bba72-1c45-4270-9cb8-15308ddd48c1`) so M2 can add custom billboard entity files without changing `manifest.json` structure.
