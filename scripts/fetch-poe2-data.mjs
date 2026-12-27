#!/usr/bin/env node
// Downloads Path of Building PoE2 tree metadata and JSON (without heavy art assets)
// into .cache/pob2. Run `npm run build-poe2-data` afterwards to generate src/data/poe2/tree.json.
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

const pob2 = join(cache, 'pob2');
if (!existsSync(pob2)) {
  git([
    'clone', '--depth', '1', '--filter=blob:none', '--sparse',
    'https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git', 'pob2',
  ]);
  git(['sparse-checkout', 'set', '--no-cone', '/src/GameVersions.lua', '/src/TreeData/*/tree.json'], pob2);
} else {
  git(['sparse-checkout', 'set', '--no-cone', '/src/GameVersions.lua', '/src/TreeData/*/tree.json'], pob2);
  git(['pull', '--ff-only'], pob2);
}

console.log('\nPoE 2 data fetched into .cache/pob2/. Now run: npm run build-poe2-data');
