#!/usr/bin/env node
// Converts Path of Building PoE2's tree.json + GameVersions.lua into compact JSON
// consumed by the lazy-loaded PoE 2 engine (src/data/poe2/tree.json).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePoe2GameVersionsLua } from './pob-version.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pob2Dir = join(root, '.cache/pob2');
const outDir = join(root, 'src/data/poe2');
mkdirSync(outDir, { recursive: true });

const read = (p) => readFileSync(p, 'utf8');
const write = (name, obj) => {
  const json = JSON.stringify(obj);
  writeFileSync(join(outDir, name), json);
  console.log(`wrote src/data/poe2/${name} (${(json.length / 1024).toFixed(0)} KB)`);
};

function detectPoe2TreeVersion() {
  return parsePoe2GameVersionsLua(read(join(pob2Dir, 'src/GameVersions.lua')));
}

function buildPoe2Tree() {
  const { version, display, targetVersion } = detectPoe2TreeVersion();
  const treeFile = join(pob2Dir, 'src/TreeData', version, 'tree.json');
  const raw = JSON.parse(read(treeFile));

  const orbitRadii = raw.constants?.orbitRadii ?? [];
  const orbitAnglesByOrbit = raw.constants?.orbitAnglesByOrbit ?? [];

  const excluded = new Set();
  for (const [id, n] of Object.entries(raw.nodes)) {
    if (
      !n ||
      id === 'root' ||
      n.isOnlyImage ||
      n.isProxy ||
      n.isBlighted ||
      n.group === undefined ||
      !raw.groups[n.group - 1]
    ) {
      excluded.add(id);
    }
  }

  const nodes = {};
  for (const [id, n] of Object.entries(raw.nodes)) {
    if (excluded.has(id)) continue;
    // CRITICAL: PoB2 tree.json uses 1-based group indices into the 0-based JSON array raw.groups.
    const g = raw.groups[n.group - 1];
    const orbit = n.orbit ?? 0;
    const orbitIndex = n.orbitIndex ?? 0;
    const angle = orbitAnglesByOrbit[orbit]?.[orbitIndex] ?? 0;
    const r = orbitRadii[orbit] ?? 0;

    let type = 'normal';
    if (Array.isArray(n.classesStart) && n.classesStart.length > 0) type = 'start';
    else if (n.isAscendancyStart) type = 'ascStart';
    else if (n.isKeystone) type = 'keystone';
    else if (n.isJewelSocket) type = 'jewel';
    else if (n.isNotable) type = 'notable';

    const adj = new Set();
    for (const conn of n.connections ?? []) {
      const targetId = typeof conn === 'number' ? conn : conn?.id;
      if (targetId === undefined) continue;
      const targetKey = String(targetId);
      if (!excluded.has(targetKey) && raw.nodes[targetKey]) {
        adj.add(Number(targetId));
      }
    }

    const node = {
      n: n.name ?? '',
      t: type,
      x: Math.round(g.x + Math.sin(angle) * r),
      y: Math.round(g.y - Math.cos(angle) * r),
      adj: [...adj],
    };
    if (Array.isArray(n.stats) && n.stats.length > 0) node.s = n.stats;
    if (n.ascendancyName) node.a = n.ascendancyName;
    if (n.isAttribute) node.attr = 1;
    if (n.grantedPassivePoints) node.gp = n.grantedPassivePoints;
    if (n.grantedStrength) node.gs = n.grantedStrength;
    if (n.grantedDexterity) node.gd = n.grantedDexterity;
    if (n.grantedIntelligence) node.gi = n.grantedIntelligence;

    nodes[id] = node;
  }

  // Filter adjacency lists to included nodes and make graph symmetric.
  for (const [id, node] of Object.entries(nodes)) {
    node.adj = node.adj.filter((otherId) => Boolean(nodes[String(otherId)]));
  }
  for (const [id, node] of Object.entries(nodes)) {
    const numId = Number(id);
    for (const otherId of node.adj) {
      const other = nodes[String(otherId)];
      if (other && !other.adj.includes(numId)) other.adj.push(numId);
    }
  }

  // Find class start nodes directly from raw.nodes classesStart arrays.
  const rawNodeEntries = Object.entries(raw.nodes);
  const includedNodeEntries = Object.entries(nodes);

  const classes = raw.classes.map((c, i) => {
    const startMatch = rawNodeEntries.find(
      ([id, n]) => !excluded.has(id) && Array.isArray(n.classesStart) && n.classesStart.includes(c.name),
    );
    if (!startMatch) {
      throw new Error(`Could not locate PoE 2 start node for class "${c.name}"`);
    }

    const ascendancies = (c.ascendancies ?? []).map((a, j) => {
      const ascStart = includedNodeEntries.find(
        ([, n]) => n.t === 'ascStart' && (n.a === a.id || n.a === a.name),
      );
      return {
        id: j + 1,
        internal: a.id,
        internalId: a.internalId ?? a.id,
        name: a.name,
        start: ascStart ? Number(ascStart[0]) : null,
      };
    });

    return {
      id: i,
      integerId: c.integerId ?? i,
      name: c.name,
      str: c.base_str,
      dex: c.base_dex,
      int: c.base_int,
      start: Number(startMatch[0]),
      ascendancies,
    };
  });

  return {
    version,
    display,
    targetVersion,
    urlVersion: display,
    points: { totalPoints: 123, ascendancyPoints: 8 },
    bounds: { minX: raw.min_x, minY: raw.min_y, maxX: raw.max_x, maxY: raw.max_y },
    classes,
    nodes,
  };
}

const tree = buildPoe2Tree();
write('tree.json', tree);
console.log(
  `PoE 2 tree ${tree.display} (version=${tree.version}, target=${tree.targetVersion}): ${Object.keys(tree.nodes).length} nodes, ${tree.classes.length} classes`,
);
