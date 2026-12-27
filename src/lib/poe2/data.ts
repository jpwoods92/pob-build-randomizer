import type { Poe2GameData } from './types.ts';

let cache: Promise<Poe2GameData> | null = null;

/** Lazily loads the PoE 2 passive tree JSON into its own Vite chunk. */
export function loadPoe2Data(): Promise<Poe2GameData> {
  if (!cache) {
    cache = import('../../data/poe2/tree.json').then((tree) => ({
      tree: tree.default,
    }) as unknown as Poe2GameData);
  }
  return cache;
}
