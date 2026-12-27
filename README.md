# PoE Path of Building Randomizer

A seeded **Path of Exile 1 & Path of Exile 2** build randomizer that generates a complete, cohesive build—connected passive skill tree, ascendancy, skills, gear, flasks/charms, and jewels—and exports a **Path of Building** import code and `.xml` build file.

## Features

- **PoE 1 & PoE 2 Toggle**: Switch cleanly between separate, lazy-loaded PoE 1 (`src/lib/`, `src/data/`) and PoE 2 (`src/lib/poe2/`, `src/data/poe2/`) engines and datasets—so each game only downloads its own chunks.
- **Knobs & Targets**
  - **Softcore vs Hardcore**: Hardcore biases toward defenses, resistances, max-hit mitigation, shields/auras, guard skills, and safe uniques. Softcore leans further into DPS, crit, and riskier uniques.
  - **SSF vs Trade**: SSF restricts chase uniques and endgame trade-only setups; Trade unlocks the full pool and endgame rare tiers.
  - **Filters**: Class, Ascendancy, Damage Style, Defense Style, Target Level (`80–100`), deterministic **Build Seed**, and optional **Targets** (e.g., HP/ES Pool, DPS, Max Hits, Spirit, Evasion, Block) that steer generation deterministically.
- **Connected Passive Tree Generator**: Allocates a valid connected passive tree from class start with an interactive zoom/pan canvas and `Reroll Tree` support.
  - **PoE 1**: Ascendancies, Masteries, Jewel Sockets, Cluster Jewels, and official tree URL encoding.
  - **PoE 2**: Ascendancies, Jewel Sockets, selectable `+5 Str/Dex/Int` attribute travel nodes (`<AttributeOverride>`), PoB2 v6 URL encoding, and PoE2DB tree links.
- **Skills & Support Compatibility**
  - **PoE 1**: PoB-verified `SkillType` compatibility rules across linked body, aura, guard, movement, and curse/mark socket groups.
  - **PoE 2**: Weapon-matched active skills, **Spirit** reservation budget management, and strict unique support gem / `gemFamily` enforcement across all skill groups.
- **Gear, Flasks, Charms, Runes & Jewels**
  - **PoE 1**: 10 equipment slots, 5 flasks, bench crafts, cluster/base/Abyssal jewels, and uniques.
  - **PoE 2**: 10 equipment slots, socketed **Runes / Soul Cores**, **2 flasks** (Life + Mana), **1–3 belt Charms**, tree jewels, and uniques.
- **Projected Stats, Calcs, Rerolls & Saved Builds**: Live DPS/Max-Hit projections with `Calcs:` presets and buff/charge toggles, per-item/per-support/per-tree rerolls, and localStorage **Saved Builds** across both PoE 1 and PoE 2 with exact reroll replay.
- **Path of Building Export**: Generates `<PathOfBuilding>` (PoE 1) or `<PathOfBuilding2>` (PoE 2) XML compressed with RFC 1950 zlib + URL-safe Base64 for one-click paste into Path of Building.

## Development

```bash
npm install
npm run dev
```

Run tests and production build:

```bash
npm test
npm run build
```

## Syncing Upstream Data

Sync PoE 1 (Path of Building Community + GGG `skilltree-export`) or PoE 2 (`PathOfBuilding-PoE2`), auto-detecting the latest tree versions, rebuilding `src/data/`, and verifying tests and build:

```bash
npm run sync-pob
npm run sync-poe2
```

Add `-- --offline` to rebuild from an existing `.cache/` without network access. Individual steps are available as `npm run fetch-data` / `npm run build-data` and `npm run fetch-poe2-data` / `npm run build-poe2-data`.

A scheduled GitHub Actions workflow (`.github/workflows/sync-pob.yml`) runs both syncs monthly on the 1st at 06:00 UTC (and can also be triggered manually via `workflow_dispatch`).
