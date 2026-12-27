import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePoe2GameVersionsLua } from '../../scripts/pob-version.mjs';
import { generatePoe2Build, rerollPoe2Tree } from '../lib/poe2/generator.ts';
import type { Poe2BuildOptions, Poe2GameData, Poe2TreeNode } from '../lib/poe2/types.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const readPoe2 = (name: string) => JSON.parse(readFileSync(join(root, 'src/data/poe2', name), 'utf8'));

const poe2Data: Poe2GameData = {
  tree: readPoe2('tree.json'),
  gems: readPoe2('gems.json'),
  bases: readPoe2('bases.json'),
  mods: readPoe2('mods.json'),
  uniques: readPoe2('uniques.json'),
};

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

test('PoE 2 data files are all populated', () => {
  assert.ok(Object.keys(poe2Data.tree.nodes).length > 3000);
  assert.ok(poe2Data.gems.length > 500);
  assert.ok(Object.keys(poe2Data.bases).length > 500);
  assert.ok(poe2Data.mods.item.length > 500);
  assert.ok(poe2Data.mods.flask.length > 10);
  assert.ok(poe2Data.mods.charm.length > 10);
  assert.ok(poe2Data.mods.jewel.length > 50);
  assert.ok(poe2Data.mods.runes.length > 50);
  assert.ok(poe2Data.uniques.length > 100);
});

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
  assert.equal(a.skills.spiritUsed, b.skills.spiritUsed);
});

test('all PoE 2 classes and ascendancies produce valid trees, unique supports, Spirit budget, flasks/charms, runes, and PoB2 XML', async () => {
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

      // Tree budget & connectivity
      assert.ok(t.pointsUsed > 0 && t.pointsUsed <= t.pointsBudget, `${cls.name}/${asc.name} pointsUsed=${t.pointsUsed}`);
      assert.ok(t.ascPointsUsed <= poe2Data.tree.points.ascendancyPoints, `${cls.name}/${asc.name} ascPointsUsed=${t.ascPointsUsed}`);

      const mainOnly = t.nodes.filter((id) => !t.ascendancyNodes.includes(id));
      assert.ok(
        isConnectedFrom(nodes, cls.start, mainOnly),
        `${cls.name}/${asc.name} main tree is disconnected from start ${cls.start}`,
      );

      if (asc.start !== null) {
        assert.ok(t.ascPointsUsed > 0, `${cls.name}/${asc.name} should allocate ascendancy points`);
        assert.ok(
          isConnectedFrom(nodes, asc.start, t.ascendancyNodes),
          `${cls.name}/${asc.name} ascendancy tree is disconnected from ascStart ${asc.start}`,
        );
      } else {
        assert.equal(t.ascendancyNodes.length, 0);
      }

      // Attribute overrides match allocated attr nodes
      const expectedAttrIds = mainOnly.filter((id) => nodes[String(id)]?.attr === 1).sort((a, b) => a - b);
      const overrideIds = [...t.strNodes, ...t.dexNodes, ...t.intNodes].sort((a, b) => a - b);
      assert.deepEqual(overrideIds, expectedAttrIds, `${cls.name}/${asc.name} attribute override mismatch`);

      // Skills: Spirit budget & unique support gem / gemFamily enforcement
      assert.ok(build.skills.groups.length >= 2, `${cls.name}/${asc.name} should have at least 2 skill groups`);
      assert.ok(
        build.skills.spiritUsed <= build.skills.spiritBudget,
        `${cls.name}/${asc.name} spiritUsed=${build.skills.spiritUsed} > budget=${build.skills.spiritBudget}`,
      );
      const seenSupports = new Set<string>();
      const seenFamilies = new Set<string>();
      for (const grp of build.skills.groups) {
        for (const gi of grp.gems) {
          if (!gi.gem.support) continue;
          assert.ok(!seenSupports.has(gi.gem.key), `${cls.name}/${asc.name} duplicate support ${gi.gem.name}`);
          seenSupports.add(gi.gem.key);
          for (const fam of gi.gem.gemFamily ?? []) {
            assert.ok(!seenFamilies.has(fam), `${cls.name}/${asc.name} duplicate support family ${fam} (${gi.gem.name})`);
            seenFamilies.add(fam);
          }
        }
      }

      // Gear: 2 Flasks (Life + Mana), 1-3 Belt Charms, socketed Runes, and jewels matching tree.jewelSockets
      const flask1 = build.gear.items.find((it) => it.id === build.gear.slotMap['Flask 1']);
      const flask2 = build.gear.items.find((it) => it.id === build.gear.slotMap['Flask 2']);
      assert.ok(flask1 && flask1.base.type === 'Flask' && flask1.base.tags.includes('life_flask'), 'Flask 1 must be a Life Flask');
      assert.ok(flask2 && flask2.base.type === 'Flask' && flask2.base.tags.includes('mana_flask'), 'Flask 2 must be a Mana Flask');
      assert.equal(build.gear.slotMap['Flask 3'], undefined, 'PoE 2 builds must only have 2 flasks');

      const charmSlots = Object.keys(build.gear.slotMap).filter((s) => s.startsWith('Charm '));
      assert.ok(charmSlots.length >= 1 && charmSlots.length <= 3, `expected 1-3 charms, got ${charmSlots.length}`);

      const itemsWithRunes = build.gear.items.filter((it) => it.runes.length > 0);
      assert.ok(itemsWithRunes.length >= 1, `${cls.name}/${asc.name} should socket at least 1 rune`);
      for (const rItem of itemsWithRunes) {
        assert.ok(rItem.rawText.includes('Sockets: '), 'rune item rawText missing Sockets line');
        assert.ok(rItem.rawText.includes('Rune: '), 'rune item rawText missing Rune line');
        assert.ok(rItem.rawText.includes('{rune}'), 'rune item rawText missing {rune} mod tag');
      }

      const jewelNodes = Object.keys(build.gear.jewelMap).map(Number).sort((a, b) => a - b);
      assert.deepEqual(jewelNodes, [...t.jewelSockets].sort((a, b) => a - b));

      // Full <PathOfBuilding2> XML structure
      assert.ok(build.xml.includes('<PathOfBuilding2>'));
      assert.ok(build.xml.includes('</PathOfBuilding2>'));
      assert.ok(build.xml.includes(`treeVersion="${poe2Data.tree.version}"`));
      assert.ok(build.xml.includes(`classInternalId="${cls.integerId}"`));
      assert.ok(build.xml.includes(`ascendancyInternalId="${asc.internalId}"`));
      assert.ok(build.xml.includes(`<AttributeOverride strNodes="${t.strNodes.join(',')}" dexNodes="${t.dexNodes.join(',')}" intNodes="${t.intNodes.join(',')}"/>`));
      assert.ok(build.xml.includes('<Skill '));
      assert.ok(build.xml.includes('<Gem '));
      assert.ok(build.xml.includes('<Item id='));
      assert.ok(build.xml.includes('name="Flask 1"'));
      assert.ok(build.xml.includes('name="Flask 2"'));
      assert.ok(build.xml.includes('name="Charm 1"'));
      if (t.jewelSockets.length > 0) {
        assert.ok(build.xml.includes(`<Socket nodeId="${t.jewelSockets[0]}"`));
      }
      assert.ok(build.pobCode.length > 100);
    }
  }

  assert.ok(testedAscCount >= 20, `expected at least 20 PoE 2 ascendancies, got ${testedAscCount}`);
});

test('rerollPoe2Tree preserves class, ascendancy, skills, and gear while syncing tree jewels', async () => {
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
  assert.equal(rerolled.skills.mainSkill.key, base.skills.mainSkill.key);
  assert.deepEqual(rerolled.options, base.options);
  assert.ok(rerolled.tree.pointsUsed > 0 && rerolled.tree.pointsUsed <= rerolled.tree.pointsBudget);

  const mainOnly = rerolled.tree.nodes.filter((id) => !rerolled.tree.ascendancyNodes.includes(id));
  assert.ok(isConnectedFrom(poe2Data.tree.nodes, rerolled.classData.start, mainOnly));
  assert.deepEqual(
    Object.keys(rerolled.gear.jewelMap).map(Number).sort((a, b) => a - b),
    [...rerolled.tree.jewelSockets].sort((a, b) => a - b),
  );
  assert.ok(rerolled.xml.includes('<PathOfBuilding2>'));
});
