// Shared helpers for PoB game version parsing and local data snapshots.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Parses Path of Building's `src/GameVersions.lua` to determine the latest
 * mainline PoE 1 tree version (e.g. `3_30`), display label (`3.30`), and
 * passive-tree URL version segment (`3.30.0`).
 */
export function parseGameVersionsLua(src) {
  const latestMatch = src.match(/latestTreeVersion\s*=\s*"(\d+_\d+)"/);
  const entries = [
    ...src.matchAll(
      /\["(\d+_\d+)"\]\s*=\s*\{[^}]*display\s*=\s*"([^"]+)"[^}]*url\s*=\s*"https:\/\/www\.pathofexile\.com\/passive-skill-tree\/([^"/]+)\/"/gs,
    ),
  ];
  const fallbackEntries = entries.length > 0
    ? entries
    : [
        ...src.matchAll(
          /\["(\d+_\d+)"\]\s*=\s*\{[^}]*url\s*=\s*"https:\/\/www\.pathofexile\.com\/passive-skill-tree\/([^"/]+)\/"/gs,
        ),
      ].map((m) => [m[0], m[1], m[1].replace(/_/g, '.'), m[2]]);

  const version = latestMatch?.[1] ?? fallbackEntries.at(-1)?.[1] ?? '3_30';
  const matched = fallbackEntries.find((e) => e[1] === version);
  const display = matched?.[2] ?? version.replace(/_/g, '.');
  const urlVersion = matched?.[3] ?? `${version.replace(/_/g, '.')}.0`;
  return { version, display, urlVersion };
}

export function readLocalDataSnapshot(root) {
  const dataDir = join(root, 'src/data');
  const readJson = (name) => {
    const p = join(dataDir, name);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf8'));
  };

  const tree = readJson('tree.json');
  const gems = readJson('gems.json');
  const bases = readJson('bases.json');
  const mods = readJson('mods.json');
  const uniques = readJson('uniques.json');
  const minions = readJson('minions.json');
  const pantheons = readJson('pantheons.json');
  const version = tree?.version ?? 'unknown';

  return {
    version,
    display: version === 'unknown' ? 'unknown' : version.replace(/_/g, '.'),
    urlVersion: tree?.urlVersion ?? 'unknown',
    nodes: tree?.nodes ? Object.keys(tree.nodes).length : 0,
    gems: Array.isArray(gems) ? gems.length : 0,
    bases: bases ? Object.keys(bases).length : 0,
    mods: mods ? (mods.item?.length ?? 0) + (mods.flask?.length ?? 0) + (mods.jewel?.length ?? 0) : 0,
    uniques: Array.isArray(uniques) ? uniques.length : 0,
    minions: minions?.minions ? Object.keys(minions.minions).length : 0,
    pantheons: pantheons ? (pantheons.major?.length ?? 0) + (pantheons.minor?.length ?? 0) : 0,
  };
}

export async function getLocalPobCommit(root) {
  const pobDir = join(root, '.cache/pob');
  if (!existsSync(pobDir)) return null;
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: pobDir, timeout: 3000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Parses Path of Building PoE2's `src/GameVersions.lua` to determine the latest
 * tree version (e.g. `1_0`), display label (`1.0`), and live target version (`0_1`).
 */
export function parsePoe2GameVersionsLua(src) {
  const listMatch = src.match(/treeVersionList\s*=\s*\{([^}]*)\}/s);
  const versionList = listMatch ? [...listMatch[1].matchAll(/"(\d+_\d+)"/g)].map((m) => m[1]) : [];

  const literalLatestMatch = src.match(/latestTreeVersion\s*=\s*"(\d+_\d+)"/);
  const refsLastListEntry = /latestTreeVersion\s*=\s*treeVersionList\[#treeVersionList\]/.test(src);

  let version = null;
  if (refsLastListEntry && versionList.length > 0) {
    version = versionList.at(-1);
  } else if (literalLatestMatch) {
    version = literalLatestMatch[1];
  } else if (versionList.length > 0) {
    version = versionList.at(-1);
  } else {
    const tableKeys = [...src.matchAll(/\["(\d+_\d+)"\]\s*=\s*\{/g)].map((m) => m[1]);
    version = tableKeys.at(-1) ?? '1_0';
  }

  const targetMatch = src.match(/liveTargetVersion\s*=\s*"([^"]+)"/);
  const targetVersion = targetMatch?.[1] ?? '0_1';

  return {
    version,
    display: version.replace(/_/g, '.'),
    targetVersion,
  };
}

export function readLocalPoe2DataSnapshot(root) {
  const dataDir = join(root, 'src/data/poe2');
  const readJson = (name) => {
    const p = join(dataDir, name);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf8'));
  };

  const tree = readJson('tree.json');
  const gems = readJson('gems.json');
  const bases = readJson('bases.json');
  const mods = readJson('mods.json');
  const uniques = readJson('uniques.json');
  const version = tree?.version ?? 'unknown';

  return {
    version,
    display: tree?.display ?? (version === 'unknown' ? 'unknown' : version.replace(/_/g, '.')),
    targetVersion: tree?.targetVersion ?? 'unknown',
    nodes: tree?.nodes ? Object.keys(tree.nodes).length : 0,
    classes: Array.isArray(tree?.classes) ? tree.classes.length : 0,
    gems: Array.isArray(gems) ? gems.length : 0,
    bases: bases ? Object.keys(bases).length : 0,
    mods: mods
      ? (mods.item?.length ?? 0) + (mods.flask?.length ?? 0) + (mods.charm?.length ?? 0) + (mods.jewel?.length ?? 0)
      : 0,
    runes: mods?.runes?.length ?? 0,
    uniques: Array.isArray(uniques) ? uniques.length : 0,
  };
}
