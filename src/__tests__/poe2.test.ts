import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePoe2GameVersionsLua } from '../../scripts/pob-version.mjs';
import {
  evaluatePoe2BuildTargets,
  generatePoe2Build,
  recomputePoe2BuildWithCalcConfig,
  replayPoe2BuildRerolls,
  rerollPoe2BuildItem,
  rerollPoe2BuildSupportGem,
  rerollPoe2Tree,
} from '../lib/poe2/generator.ts';
import {
  FULL_BURST_POE2_CALC_CONFIG,
  UNBUFFED_POE2_CALC_CONFIG,
} from '../lib/poe2/stats.ts';
import {
  loadSavedBuilds,
  savePoe2BuildToStorage,
  type StorageLike,
} from '../lib/storage.ts';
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

function makeMemStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
  };
}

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

function assertUniqueSupports(build: Awaited<ReturnType<typeof generatePoe2Build>>, label: string) {
  const seenSupports = new Set<string>();
  const seenFamilies = new Set<string>();
  for (const grp of build.skills.groups) {
    for (const gi of grp.gems) {
      if (!gi.gem.support) continue;
      assert.ok(!seenSupports.has(gi.gem.key), `${label} duplicate support ${gi.gem.name}`);
      seenSupports.add(gi.gem.key);
      for (const fam of gi.gem.gemFamily ?? []) {
        assert.ok(!seenFamilies.has(fam), `${label} duplicate support family ${fam} (${gi.gem.name})`);
        seenFamilies.add(fam);
      }
    }
  }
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
  assert.deepEqual(a.defenses, b.defenses);
  assert.deepEqual(a.offense, b.offense);
});

test('all PoE 2 classes and ascendancies produce valid trees, skills, Spirit, gear, stats, and PoB2 XML', async () => {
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
      const label = `${cls.name}/${asc.name}`;

      // Tree budget & connectivity
      assert.ok(t.pointsUsed > 0 && t.pointsUsed <= t.pointsBudget, `${label} pointsUsed=${t.pointsUsed}`);
      assert.ok(t.ascPointsUsed <= poe2Data.tree.points.ascendancyPoints, `${label} ascPointsUsed=${t.ascPointsUsed}`);

      const mainOnly = t.nodes.filter((id) => !t.ascendancyNodes.includes(id));
      assert.ok(isConnectedFrom(nodes, cls.start, mainOnly), `${label} main tree disconnected`);

      if (asc.start !== null) {
        assert.ok(t.ascPointsUsed > 0, `${label} should allocate ascendancy points`);
        assert.ok(isConnectedFrom(nodes, asc.start, t.ascendancyNodes), `${label} ascendancy tree disconnected`);
      } else {
        assert.equal(t.ascendancyNodes.length, 0);
      }

      // Attribute overrides match allocated attr nodes
      const expectedAttrIds = mainOnly.filter((id) => nodes[String(id)]?.attr === 1).sort((a, b) => a - b);
      const overrideIds = [...t.strNodes, ...t.dexNodes, ...t.intNodes].sort((a, b) => a - b);
      assert.deepEqual(overrideIds, expectedAttrIds, `${label} attribute override mismatch`);

      // Skills: Spirit budget & unique support gem / gemFamily enforcement
      assert.ok(build.skills.groups.length >= 2, `${label} should have at least 2 skill groups`);
      assert.ok(build.skills.spiritUsed <= build.skills.spiritBudget, `${label} Spirit overflow`);
      assertUniqueSupports(build, label);

      // Gear: 2 Flasks (Life + Mana), 1-3 Belt Charms, socketed Runes, and jewels matching tree.jewelSockets
      const flask1 = build.gear.items.find((it) => it.id === build.gear.slotMap['Flask 1']);
      const flask2 = build.gear.items.find((it) => it.id === build.gear.slotMap['Flask 2']);
      assert.ok(flask1 && flask1.base.type === 'Flask' && flask1.base.tags.includes('life_flask'));
      assert.ok(flask2 && flask2.base.type === 'Flask' && flask2.base.tags.includes('mana_flask'));
      assert.equal(build.gear.slotMap['Flask 3'], undefined);

      const charmSlots = Object.keys(build.gear.slotMap).filter((s) => s.startsWith('Charm '));
      assert.ok(charmSlots.length >= 1 && charmSlots.length <= 3);

      const itemsWithRunes = build.gear.items.filter((it) => it.runes.length > 0);
      assert.ok(itemsWithRunes.length >= 1);
      for (const rItem of itemsWithRunes) {
        assert.ok(rItem.rawText.includes('Sockets: '));
        assert.ok(rItem.rawText.includes('Rune: '));
        assert.ok(rItem.rawText.includes('{rune}'));
      }

      const jewelNodes = Object.keys(build.gear.jewelMap).map(Number).sort((a, b) => a - b);
      assert.deepEqual(jewelNodes, [...t.jewelSockets].sort((a, b) => a - b));

      // Projected Defenses & Offense sanity checks (no NaN / Infinity / 0 DPS)
      const d = build.defenses;
      const o = build.offense;
      assert.ok(Number.isFinite(d.maxLife) && d.maxLife >= 1, `${label} maxLife=${d.maxLife}`);
      assert.ok(Number.isFinite(d.maxEs) && d.maxEs >= 0, `${label} maxEs=${d.maxEs}`);
      assert.ok(Number.isFinite(d.maxMana) && d.maxMana >= 0, `${label} maxMana=${d.maxMana}`);
      assert.ok(Number.isFinite(d.physMaxHit) && d.physMaxHit > 0, `${label} physMaxHit=${d.physMaxHit}`);
      assert.ok(Number.isFinite(d.eleMaxHit) && d.eleMaxHit > 0, `${label} eleMaxHit=${d.eleMaxHit}`);
      assert.ok(d.chaosMaxHit === null || (Number.isFinite(d.chaosMaxHit) && d.chaosMaxHit > 0));
      assert.ok(d.evadeChancePct >= 5 && d.evadeChancePct <= 95);
      assert.ok(d.blockChancePct >= 0 && d.blockChancePct <= 75);
      assert.ok(Number.isFinite(o.totalDps) && o.totalDps > 0, `${label} totalDps=${o.totalDps}`);
      assert.ok(o.skillLevel >= 1 && o.skillLevel <= 35);

      // Full <PathOfBuilding2> XML structure
      assert.ok(build.xml.includes('<PathOfBuilding2>'));
      assert.ok(build.xml.includes('</PathOfBuilding2>'));
      assert.ok(build.xml.includes(`treeVersion="${poe2Data.tree.version}"`));
      assert.ok(build.xml.includes(`classInternalId="${cls.integerId}"`));
      assert.ok(build.xml.includes(`ascendancyInternalId="${asc.internalId}"`));
      assert.ok(build.xml.includes('<Skill '));
      assert.ok(build.xml.includes('<Gem '));
      assert.ok(build.xml.includes('<Item id='));
      assert.ok(build.xml.includes('name="Flask 1"'));
      assert.ok(build.xml.includes('name="Flask 2"'));
      assert.ok(build.xml.includes('name="Charm 1"'));
      assert.ok(build.pobCode.length > 100);
    }
  }

  assert.ok(testedAscCount >= 20);
});

test('Poe2CalcConfig scales projected DPS and Max Hits and emits Config inputs in XML', async () => {
  const base = await generatePoe2Build(poe2Data, {
    seed: 'poe2-calcs-test',
    leagueMode: 'softcore',
    economy: 'trade',
    classId: poe2Data.tree.classes[0].id,
    ascendancyIndex: poe2Data.tree.classes[0].ascendancies[0].id,
    level: 92,
    damageStyle: 'attack',
    defenseStyle: 'evasion',
  }, UNBUFFED_POE2_CALC_CONFIG);

  const burst = await recomputePoe2BuildWithCalcConfig(poe2Data, base, FULL_BURST_POE2_CALC_CONFIG);
  assert.ok(burst.offense.totalDps > base.offense.totalDps, `expected burst DPS (${burst.offense.totalDps}) > unbuffed (${base.offense.totalDps})`);
  assert.ok(burst.defenses.physMaxHit > base.defenses.physMaxHit, `expected burst physMaxHit > unbuffed`);
  assert.ok(burst.xml.includes('name="useEnduranceCharges" boolean="true"'));
  assert.ok(burst.xml.includes('name="useFrenzyCharges" boolean="true"'));
  assert.ok(burst.xml.includes('name="usePowerCharges" boolean="true"'));
  assert.ok(burst.xml.includes('name="buffOnslaught" boolean="true"'));
  assert.ok(burst.xml.includes('name="conditionEnemyShocked" boolean="true"'));
  assert.ok(!base.xml.includes('name="useEnduranceCharges"'));
});

test('PoE 2 target steering is deterministic and evaluates active targets cleanly', async () => {
  const opts: Poe2BuildOptions = {
    seed: 'poe2-targets-test',
    leagueMode: 'softcore',
    economy: 'trade',
    classId: 'random',
    ascendancyIndex: 'random',
    level: 92,
    damageStyle: 'random',
    defenseStyle: 'random',
    targets: {
      minHp: 2000,
      minDps: 25000,
      minSpirit: 100,
    },
  };
  const a = await generatePoe2Build(poe2Data, opts);
  const b = await generatePoe2Build(poe2Data, opts);
  assert.equal(a.pobCode, b.pobCode);
  const ev = evaluatePoe2BuildTargets(a);
  assert.equal(ev.active, true);
  assert.equal(ev.totalCount, 3);
  assert.ok(ev.metCount >= 1);
});

test('rerollPoe2BuildItem, rerollPoe2BuildSupportGem, and rerollPoe2Tree persist and replay cleanly in storage', async () => {
  const storage = makeMemStorage();
  const opts: Poe2BuildOptions = {
    seed: 'poe2-reroll-full',
    leagueMode: 'softcore',
    economy: 'trade',
    classId: poe2Data.tree.classes[0].id,
    ascendancyIndex: poe2Data.tree.classes[0].ascendancies[0].id,
    level: 92,
    damageStyle: 'attack',
    defenseStyle: 'evasion',
  };

  let build = await generatePoe2Build(poe2Data, opts);
  const helmet = build.gear.items.find((it) => it.slot === 'Helmet')!;
  build = await rerollPoe2BuildItem(poe2Data, build, helmet.id, 'poe2-item-r1');
  const flask1 = build.gear.items.find((it) => it.slot === 'Flask 1')!;
  build = await rerollPoe2BuildItem(poe2Data, build, flask1.id, 'poe2-item-r2');
  const charm1 = build.gear.items.find((it) => it.slot === 'Charm 1')!;
  build = await rerollPoe2BuildItem(poe2Data, build, charm1.id, 'poe2-item-r3');

  const supIdx = build.skills.groups[0].gems.findIndex((g) => g.gem.support);
  assert.ok(supIdx >= 1);
  build = await rerollPoe2BuildSupportGem(poe2Data, build, 0, supIdx, 'poe2-sup-r1');
  assertUniqueSupports(build, 'after support reroll');

  build = await rerollPoe2Tree(poe2Data, build, 'poe2-tree-r1');
  const mainOnly = build.tree.nodes.filter((id) => !build.tree.ascendancyNodes.includes(id));
  assert.ok(isConnectedFrom(poe2Data.tree.nodes, build.classData.start, mainOnly));
  assert.deepEqual(
    Object.keys(build.gear.jewelMap).map(Number).sort((a, b) => a - b),
    [...build.tree.jewelSockets].sort((a, b) => a - b),
  );

  // Save & replay
  savePoe2BuildToStorage(build, poe2Data.tree.version, 'My PoE2 Build', storage);
  const loaded = loadSavedBuilds(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].game, 'poe2');
  assert.equal(loaded[0].name, 'My PoE2 Build');
  assert.equal(loaded[0].poe2Rerolls?.length, 5);

  const replayed = await replayPoe2BuildRerolls(poe2Data, loaded[0].poe2Options!, loaded[0].poe2Rerolls);
  assert.equal(replayed.pobCode, build.pobCode);
  assert.equal(replayed.xml, build.xml);
});
