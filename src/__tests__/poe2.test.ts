import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePoe2GameVersionsLua } from '../../scripts/pob-version.mjs';
import { generatePoe2Build, rerollPoe2Tree } from '../lib/poe2/generator.ts';
import type { Poe2BuildOptions, Poe2GameData, Poe2TreeNode } from '../lib/poe2/types.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const poe2Tree = JSON.parse(readFileSync(join(root, 'src/data/poe2/tree.json'), 'utf8'));
const poe2Data: Poe2GameData = { tree: poe2Tree };

function isConnectedFrom(
  nodes: Record<string, Poe2TreeNode>,
  startId: number,
  allocated: number[],
): boolean {
  const target = new Set<number>(allocated);
  if (target.size === 0) return true;
  const visited = new Set<number>([startId]);
  const queue: number[] = [startId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const node = nodes[String(cur)];
    if (!node) continue;
    for (const nb of node.adj) {
      if (target.has(nb) && !visited.has(nb)) {
        visited.add(nb);
        queue.push(nb);
      }
    }
  }
  for (const id of target) {
    if (!visited.has(id)) return false;
  }
  return true;
}

test('parsePoe2GameVersionsLua detects latest list version, targetVersion, and future bumps', () => {
  const sample = `
    legacyTargetVersion = "0_0"
    liveTargetVersion = "0_2"
    treeVersionList = { "0_1", "0_2", "1_0", "1_1" }
    latestTreeVersion = treeVersionList[#treeVersionList]
  `;
  const parsed = parsePoe2GameVersionsLua(sample);
  assert.equal(parsed.version, '1_1');
  assert.equal(parsed.display, '1.1');
  assert.equal(parsed.targetVersion, '0_2');
});

test('generatePoe2Build is deterministic for identical seed and options', async () => {
  const opts: Poe2BuildOptions = {
    seed: 'poe2-det-check',
    leagueMode: 'hardcore',
    economy: 'ssf',
    classId: 'random',
    ascendancyIndex: 'random',
    level: 92,
    damageStyle: 'random',
    defenseStyle: 'random',
  };
  const a = await generatePoe2Build(poe2Data, opts);
  const b = await generatePoe2Build(poe2Data, opts);
  assert.equal(a.pobCode, b.pobCode);
  assert.equal(a.xml, b.xml);
  assert.deepEqual(a.tree.nodes, b.tree.nodes);
  assert.deepEqual(a.tree.attributeChoices, b.tree.attributeChoices);
});

test('all PoE 2 classes and ascendancies produce connected trees, valid attribute overrides, and valid PoB2 XML', async () => {
  const { nodes } = poe2Data.tree;
  let testedAscCount = 0;

  for (const cls of poe2Data.tree.classes) {
    for (const asc of cls.ascendancies) {
      testedAscCount += 1;
      const opts: Poe2BuildOptions = {
        seed: `poe2-${cls.id}-${asc.id}`,
        leagueMode: 'softcore',
        economy: 'trade',
        classId: cls.id,
        ascendancyIndex: asc.id,
        level: 92,
        damageStyle: 'random',
        defenseStyle: 'random',
      };
      const build = await generatePoe2Build(poe2Data, opts);
      const t = build.tree;

      // Points within budget
      assert.ok(t.pointsUsed > 0 && t.pointsUsed <= t.pointsBudget, `${cls.name}/${asc.name} pointsUsed=${t.pointsUsed}`);
      assert.ok(t.ascPointsUsed <= poe2Data.tree.points.ascendancyPoints, `${cls.name}/${asc.name} ascPointsUsed=${t.ascPointsUsed}`);

      // Main tree strictly connected from class start
      const mainOnly = t.nodes.filter((id) => !t.ascendancyNodes.includes(id));
      assert.ok(
        isConnectedFrom(nodes, cls.start, mainOnly),
        `${cls.name}/${asc.name} main tree is disconnected from start ${cls.start}`,
      );

      // Ascendancy tree strictly connected when ascendancy start exists
      if (asc.start !== null) {
        assert.ok(t.ascPointsUsed > 0, `${cls.name}/${asc.name} should allocate ascendancy points`);
        assert.ok(
          isConnectedFrom(nodes, asc.start, t.ascendancyNodes),
          `${cls.name}/${asc.name} ascendancy tree is disconnected from ascStart ${asc.start}`,
        );
      } else {
        assert.equal(t.ascendancyNodes.length, 0);
      }

      // Every allocated selectable attribute node has a unique str/dex/int override
      const expectedAttrIds = mainOnly.filter((id) => nodes[String(id)]?.attr === 1).sort((a, b) => a - b);
      const overrideIds = [...t.strNodes, ...t.dexNodes, ...t.intNodes].sort((a, b) => a - b);
      assert.deepEqual(overrideIds, expectedAttrIds, `${cls.name}/${asc.name} attribute override mismatch`);
      assert.equal(new Set(overrideIds).size, overrideIds.length);

      // Valid <PathOfBuilding2> XML fields
      assert.ok(build.xml.includes('<PathOfBuilding2>'));
      assert.ok(build.xml.includes('</PathOfBuilding2>'));
      assert.ok(build.xml.includes(`treeVersion="${poe2Data.tree.version}"`));
      assert.ok(build.xml.includes(`classInternalId="${cls.integerId}"`));
      assert.ok(build.xml.includes(`ascendancyInternalId="${asc.internalId}"`));
      assert.ok(build.xml.includes(`nodes="${t.nodes.join(',')}"`));
      assert.ok(build.xml.includes(`<AttributeOverride strNodes="${t.strNodes.join(',')}" dexNodes="${t.dexNodes.join(',')}" intNodes="${t.intNodes.join(',')}"/>`));
      assert.ok(build.pobCode.length > 20);
    }
  }

  assert.ok(testedAscCount >= 20, `expected at least 20 PoE 2 ascendancies, got ${testedAscCount}`);
});

test('rerollPoe2Tree preserves class, ascendancy, and options while producing a valid connected tree', async () => {
  const base = await generatePoe2Build(poe2Data, {
    seed: 'poe2-reroll-base',
    leagueMode: 'softcore',
    economy: 'trade',
    classId: poe2Data.tree.classes[0].id,
    ascendancyIndex: poe2Data.tree.classes[0].ascendancies[0].id,
    level: 92,
    damageStyle: 'attack',
    defenseStyle: 'evasion',
  });

  const rerolled = await rerollPoe2Tree(poe2Data, base, 'poe2-reroll-alt-1');
  assert.equal(rerolled.classData.id, base.classData.id);
  assert.equal(rerolled.ascendancy.id, base.ascendancy.id);
  assert.equal(rerolled.damageStyle, base.damageStyle);
  assert.equal(rerolled.defenseStyle, base.defenseStyle);
  assert.deepEqual(rerolled.options, base.options);
  assert.ok(rerolled.tree.pointsUsed > 0 && rerolled.tree.pointsUsed <= rerolled.tree.pointsBudget);

  const mainOnly = rerolled.tree.nodes.filter((id) => !rerolled.tree.ascendancyNodes.includes(id));
  assert.ok(isConnectedFrom(poe2Data.tree.nodes, rerolled.classData.start, mainOnly));
  assert.ok(rerolled.xml.includes('<PathOfBuilding2>'));
});
