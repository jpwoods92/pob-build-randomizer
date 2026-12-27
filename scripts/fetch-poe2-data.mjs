#!/usr/bin/env node
// Downloads Path of Building PoE2 tree & Lua data files (without heavy art assets)
// into .cache/pob2. Run `npm run build-poe2-data` afterwards to generate src/data/poe2/*.json.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cache = join(root, '.cache');
mkdirSync(cache, { recursive: true });

function git(args, cwd = cache) {
  console.log(`$ git ${args.join(' ')}`);
  execFileSync('git', args, { cwd, stdio: 'inherit' });
}

const SPARSE_PATTERNS = [
  '/src/GameVersions.lua',
  '/src/TreeData/*/tree.json',
  '/src/Data/Gems.lua',
  '/src/Data/Skills/*.lua',
  '/src/Data/Bases/*.lua',
  '/src/Data/ModItem.lua',
  '/src/Data/ModFlask.lua',
  '/src/Data/ModCharm.lua',
  '/src/Data/ModJewel.lua',
  '/src/Data/ModRunes.lua',
  '/src/Data/Uniques/*.lua',
];

const pob2 = join(cache, 'pob2');
if (!existsSync(pob2)) {
  git([
    'clone', '--depth', '1', '--filter=blob:none', '--sparse',
    'https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git', 'pob2',
  ]);
  git(['sparse-checkout', 'set', '--no-cone', ...SPARSE_PATTERNS], pob2);
} else {
  git(['sparse-checkout', 'set', '--no-cone', ...SPARSE_PATTERNS], pob2);
  git(['pull', '--ff-only'], pob2);
}

console.log('\nPoE 2 data fetched into .cache/pob2/. Now run: npm run build-poe2-data');
