import type { Poe2GameData } from './types.ts';

let cache: Promise<Poe2GameData> | null = null;

/** Lazily loads all PoE 2 data JSON files into separate Vite chunks. */
export function loadPoe2Data(): Promise<Poe2GameData> {
  if (!cache) {
    cache = Promise.all([
      import('../../data/poe2/tree.json'),
      import('../../data/poe2/gems.json'),
      import('../../data/poe2/bases.json'),
      import('../../data/poe2/mods.json'),
      import('../../data/poe2/uniques.json'),
    ]).then(([tree, gems, bases, mods, uniques]) => ({
      tree: tree.default,
      gems: gems.default,
      bases: bases.default,
      mods: mods.default,
      uniques: uniques.default,
    }) as unknown as Poe2GameData);
  }
  return cache;
}
