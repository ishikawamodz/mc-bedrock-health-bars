# PROGRESS.md — Milestone Tracker & Registry

## Milestones

- [x] **M0 — Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [x] **M1 — HeartBar Core Logic, Custom RP Heart Glyph, Player NameTag Runtime, and Crosshair-Hover Mob NameTag Engine** (`feat/m1-heartbar-core-nametags`)
- [x] **M2 — Damaged Mob Custom RP Billboard Entity, M1 Audit Fixes & Hardened XRef Verifier** (`feat/m2-damaged-mob-billboard`)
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
│   │   │   ├── entities/
│   │   │   │   └── ishihb/
│   │   │   │       └── health_billboard.json
│   │   │   ├── scripts/
│   │   │   │   ├── main.js
│   │   │   │   ├── core/
│   │   │   │   │   ├── aimTracker.js
│   │   │   │   │   ├── billboardLogic.js
│   │   │   │   │   ├── entityFilter.js
│   │   │   │   │   ├── healthFormat.js
│   │   │   │   │   └── nameTagCodec.js
│   │   │   │   └── runtime/
│   │   │   │       ├── billboardController.js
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
│   │       ├── render_controllers/
│   │       │   └── ishihb/
│   │       │       └── health_billboard.render_controllers.json
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       └── textures/
│   │           ├── textures_list.json
│   │           └── ishihb/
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
| `packs/heartbar/bp` | BP Header | `0.3.0` (`[0, 3, 0]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.3.0` (`[0, 3, 0]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.3.0` (`[0, 3, 0]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.3.0` (`[0, 3, 0]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.3.0` (`[0, 3, 0]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |

---

## Verification & Test Summary (M2)

- **Stage 1 — JSON / JSONC Syntax:** PASS (22 files checked, 0 errors)
- **Stage 2 — Manifests & Localization:** PASS (2 manifests checked, 0 errors)
- **Stage 3 — Script ESM & Imports:** PASS (10 scripts checked, 0 errors)
- **Stage 4 — XRef, PNG & Molang:** PASS (15 PNGs, 18 asset files checked, 0 errors)
- **Stage 5 — Unit Test Suite:** PASS (72/72 tests passed across 12 suites, 0 failed, 0 skipped)
- **Stage 6 — Packaging & ZIP Readback:** PASS (3 artifacts verified: `dist/heartbar-bp.mcpack` [15 entries, 19740 bytes], `dist/heartbar-rp.mcpack` [34 entries, 10493 bytes], `dist/heartbar.mcaddon` [49 entries, 31387 bytes])

---

## M3 In-Game QA Checklist (`BDS 1.26.70.3` + Android Vibrant Visuals)

1. **Zero-Experimental Boot:** Deploy `packs/heartbar/bp` + `packs/heartbar/rp` (`0.3.0`) on BDS `1.26.70.3` with zero experimental toggles; verify zero content-log errors on server startup and Android client join.
2. **Player Standing vs. Crouching & Visibility:** Confirm standing players show `Name\n❤ <hp>/<max>` through walls (both full HP and damaged), crouching strips the HP line immediately, and `invisibility` / `Spectator` mode hide the HP line completely.
3. **Full-HP Mob Crosshair Hover & Ray Occlusion:** Aim at full-HP mobs (including anvil-named mobs) — verify `❤ <hp>/<max>` appears only in direct line of sight (never through walls), stays hidden behind visible players and damaged mobs, and restores clean anvil names cleanly after look-away (~300ms hold).
4. **Damaged-Mob Passive Billboard & Wall Occlusion:** Damage a pig, baby pig, zombie, enderman, and anvil-named cow — verify crisp `❤ <hp>/<max>` floats at appropriate head height without needing aim, never renders through solid blocks (`entity_alphatest`), never shows double bars when aimed at, and centers cleanly for 1–4 digit HP values (e.g., `9/100`, `14/20`, `499/500`).
5. **64-Block Distance Parity & Multiplayer Isolation:** Test with 2 clients (one near a damaged mob, one at 63–65 blocks) — verify the distant client's billboard cuts off at `64.0` blocks (`q.distance_from_camera <= 64.0`) and despawns server-side when all players move beyond 64 blocks.
6. **Zero-Ghost Lifecycle & Farm Cap:** Kill damaged mobs, splash `invisibility`, heal to full HP, push through a Nether portal, crash/restart BDS mid-combat, and spawn >32 damaged mobs — verify zero lingering mid-air billboards and strict 32-billboard nearest cap.
7. **Android Vibrant Visuals & Dark-Cave Legibility:** Verify PBR emissive (`[0, 120, 255]`) keeps glyph numbers and heart crisp in pitch-black caves and bright daylight/snow without HDR bloom washout or mipmap edge artifacts.
