#!/usr/bin/env node
// End-to-end Path of Building PoE2 tree sync:
//   1. Pulls upstream PathOfBuilding-PoE2 metadata & tree.json (skipped with --offline)
//   2. Rebuilds src/data/poe2/tree.json with dynamic version detection from GameVersions.lua
//   3. Runs unit tests and production build to verify compatibility
//   4. Prints a before/after summary
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLocalPoe2DataSnapshot } from './pob-version.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const offline = process.argv.includes('--offline');

const nodeBinDir = dirname(process.execPath);
const env = {
  ...process.env,
  PATH: `${nodeBinDir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`,
};

function run(cmd, args, label) {
  console.log(`\n=== ${label} ===`);
  execFileSync(cmd, args, { cwd: root, env, stdio: 'inherit' });
}

function formatDelta(before, after) {
  const diff = after - before;
  if (diff === 0) return `${after} (unchanged)`;
  return `${before} -> ${after} (${diff > 0 ? '+' : ''}${diff})`;
}

const before = readLocalPoe2DataSnapshot(root);

if (offline) {
  console.log('=== Skipping fetch-poe2-data (--offline mode, using existing .cache/pob2/) ===');
} else {
  run(process.execPath, [join(root, 'scripts/fetch-poe2-data.mjs')], '1/4 Fetch upstream PoB2 tree data');
}

run(process.execPath, [join(root, 'scripts/build-poe2-data.mjs')], `${offline ? '1/3' : '2/4'} Rebuild src/data/poe2/tree.json`);
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
run(npmCmd, ['test'], `${offline ? '2/3' : '3/4'} Run test suite`);
run(npmCmd, ['run', 'build'], `${offline ? '3/3' : '4/4'} Type-check & build`);

const after = readLocalPoe2DataSnapshot(root);
console.log('\n=== PoB2 Sync Summary ===');
console.log(`Tree version : ${before.version} (${before.display}) -> ${after.version} (${after.display})`);
console.log(`Target ver   : ${before.targetVersion} -> ${after.targetVersion}`);
console.log(`Passive nodes: ${formatDelta(before.nodes, after.nodes)}`);
console.log(`Classes      : ${formatDelta(before.classes, after.classes)}`);
console.log(`Gems         : ${formatDelta(before.gems, after.gems)}`);
console.log(`Item bases   : ${formatDelta(before.bases, after.bases)}`);
console.log(`Mod entries  : ${formatDelta(before.mods, after.mods)}`);
console.log(`Runes/Cores  : ${formatDelta(before.runes, after.runes)}`);
console.log(`Uniques      : ${formatDelta(before.uniques, after.uniques)}`);
