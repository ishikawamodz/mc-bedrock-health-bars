# Changelog

All notable changes to the `ishikawamodz/minecraft-bedrock-mod` monorepo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), targeting Minecraft: Bedrock Edition `26.70` / Bedrock Dedicated Server (BDS) `1.26.70.3` and Android clients.

## [Unreleased]

## [v1.1.0]

### Added
- **Versioned archive filenames (`-vX.Y.Z`)**: Every release archive now embeds its SemVer version (`heartbar-v0.6.2.mcaddon`, `java-saturation-v1.1.2.mcaddon`, `no-grief-creeper-v1.1.1.mcpack`, `reduced-visuals-v1.3.1.mcaddon`, `torch-offhand-v1.1.1.mcpack`), while standalone `.mcpack` files keep `manifest.json` strictly at ZIP root.
- **Versioned inner `.mcaddon` folders**: Paired `.mcaddon` archives store `<pack>_bp-vX.Y.Z/` and `<pack>_rp-vX.Y.Z/` folders so installed versions are immediately visible when extracted on BDS.
- **Permanent `CHANGELOG.md` & automated release notes injection**: `tools/release-notes.mjs` automatically extracts the matching release section into `dist/RELEASE_NOTES.md` (`## What's Changed`).

### Changed
- **`reduced-visuals` (BP `1.3.1` + RP `10.5.0`) — 100% Pure-Vanilla Plug-and-Play:**
  - Removed all subpacks, `/scriptevent` commands, Control Panel clock, `@minecraft/server-ui` dependency, mob capping/deletion, early item/arrow deletion, and `randomTickSpeed` throttling.
  - Rebuilt RP (`10.5.0`) with **190** official vanilla `1.26.70.3` particle overrides scaled to **30% count (70% fewer particles)** while preserving 100% authentic vanilla visuals on surviving particles, **83** official `1.26.70.3` flipbook animations slowed `2.5x`, and **14** opaque fast leaf textures.
  - Rebuilt BP (`1.3.1`) around **dupe-proof lossless item stack-packing** (`clearVelocity()`, strict entity-count reduction, partial-spawn rollback) and **zero-loss native XP orb clumping** (centroid-nearest anchor teleports, zero `.remove()`), plus automatic one-time legacy `1.2.x` `randomTickSpeed` restore on `worldLoad`.

### Fixed
- **`reduced-visuals/bp` (`1.3.1`)**: Re-checks live player positions after generator yields before packing items or clumping XP orbs, guards against cross-dimension portal teleports in `xpClumper.js`, and skips `system.runJob` allocation completely when no players are online.
- Completed convergent all-5-pack and toolchain bug & optimization audit.

## [v1.0.1]

### Changed
- **`reduced-visuals/rp` (`10.4.0`)**: Rebuilt vanilla particle overrides directly from official `1.26.70.3` Bedrock definitions (65% fewer particles with full vanilla visuals preserved).
- **Single unified archive per pack**: Switched packaging from separate BP/RP `.mcpack` files to 1 unified `.mcaddon` for paired packs and 1 `.mcpack` for standalone packs.

### Fixed
- **`no-grief-creeper` (`1.1.1`)**: Safely reads `source?.typeId` inside `world.beforeEvents.explosion` without requiring `source.isValid`, preventing block grief from both normal and charged creepers on Bedrock `26.70`.
- **`reduced-visuals/bp` (`1.2.3`)**: Enforced pure 7-bit ASCII UTF-8 LF hygiene across `controller.js` and added strict fatal UTF-8 & control-byte checks (`tools/lib/textHygiene.mjs`) across all pack text assets.
- Completed 5-pack bug and performance audit across runtime controllers, assets, and verifier rules.

## [v1.0.0]

### Added
- Initial 5-pack Bedrock `26.70` / BDS `1.26.70.3` monorepo release (`heartbar`, `java-saturation`, `no-grief-creeper`, `reduced-visuals`, `torch-offhand`) with Vibrant Visuals PBR support and stable `@minecraft/server` `2.0.0`/`2.1.0` Script APIs.
- Zero-dependency pure-Node (`>=20`, ESM) 6-stage verification gate and ZIP packager (`tools/verify.mjs`, `tools/package.mjs`).
- Automated GitHub Releases workflow (`.github/workflows/release.yml`) with deterministic `SHA256SUMS.txt` checksums and BDS `world_behavior_packs.json` / `world_resource_packs.json` snippets (`tools/release-notes.mjs`).
