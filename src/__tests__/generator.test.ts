import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { GameData } from '../lib/types.ts';
import {
  TARGET_STAT_DEFS,
  evaluateBuildTargets,
  generateBuild,
  recomputeBuildWithCalcConfig,
  replayBuildRerolls,
  rerollBuildItem,
  rerollBuildSupportGem,
  rerollBuildTree,
  serializeTargetsKey,
} from '../lib/generator.ts';
import { canSupportSkill, isMandatoryTotemSupport, reconcileSkillsWithGear } from '../lib/skills.ts';
import {
  ABYSSAL_CAPABLE_SLOTS,
  deriveEquippedGearContext,
  getBaseSocketCap,
  getItemSocketSpec,
  getUniqueActiveVariantLines,
  rerollGearItem,
  type GeneratedItem,
} from '../lib/items.ts';
import { extractKeystonesFromLines, isKeystoneNameAllowed } from '../lib/tree.ts';
import {
  DEFAULT_CALC_CONFIG,
  FULL_BURST_CALC_CONFIG,
  UNBUFFED_CALC_CONFIG,
  computeProjectedDefenses,
  computeProjectedOffense,
} from '../lib/stats.ts';
import { getPoeWikiGemUrl, getPoeWikiItemUrl } from '../lib/pob-export.ts';
import { pickArchetype, type BuildOptions } from '../lib/archetype.ts';
import { Rng } from '../lib/rng.ts';
import { parseGameVersionsLua } from '../../scripts/pob-version.mjs';
import {
  buildOptionsSignature,
  clearSavedBuilds,
  deleteSavedBuild,
  loadSavedBuilds,
  renameSavedBuild,
  SAVED_BUILDS_STORAGE_KEY,
  saveBuildToStorage,
  type StorageLike,
} from '../lib/storage.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const loadJson = <T>(name: string): T =>
  JSON.parse(readFileSync(join(root, 'src/data', name), 'utf8')) as T;

const data: GameData = {
  tree: loadJson('tree.json'),
  gems: loadJson('gems.json'),
  bases: loadJson('bases.json'),
  mods: loadJson('mods.json'),
  uniques: loadJson('uniques.json'),
  pantheons: loadJson('pantheons.json'),
  minions: loadJson('minions.json'),
  clusters: loadJson('clusters.json'),
};

function baseOptions(overrides: Partial<BuildOptions> = {}): BuildOptions {
  return {
    seed: 'wraeclast-test',
    leagueMode: 'softcore',
    economy: 'trade',
    classId: 'random',
    ascendancyIndex: 'random',
    level: 92,
    damageStyle: 'random',
    defenseStyle: 'random',
    ...overrides,
  };
}

function isTreeConnected(buildTree: Awaited<ReturnType<typeof generateBuild>>['tree'], classId: number, ascIdx: number): boolean {
  const cls = data.tree.classes.find((c) => c.id === classId)!;
  const asc = cls.ascendancies[ascIdx - 1]!;
  const allocSet = new Set(buildTree.nodes);

  // Check ascendancy connectivity from asc.start
  const ascAlloc = buildTree.nodes.filter((id) => data.tree.nodes[id]?.a);
  if (asc.start && ascAlloc.length > 0) {
    const visited = new Set<number>([asc.start]);
    const q = [asc.start];
    while (q.length > 0) {
      const cur = q.shift()!;
      for (const nxt of data.tree.nodes[cur]?.adj ?? []) {
        if (allocSet.has(nxt) && !visited.has(nxt)) {
          visited.add(nxt);
          q.push(nxt);
        }
      }
    }
    for (const id of ascAlloc) {
      if (!visited.has(id)) return false;
    }
  }

  // Check main tree connectivity from cls.start (plus any allocated Path of the ... bridge nodes)
  const mainAlloc = buildTree.nodes.filter((id) => !data.tree.nodes[id]?.a);
  const visitedMain = new Set<number>([cls.start]);
  const qMain = [cls.start];
  for (const id of ascAlloc) {
    const n = data.tree.nodes[id];
    if (n?.n.startsWith('Path of the ')) {
      for (const adj of n.adj) {
        if (allocSet.has(adj) && !data.tree.nodes[adj]?.a) {
          visitedMain.add(adj);
          qMain.push(adj);
        }
      }
    }
  }
  const adjFor = (id: number): number[] => {
    const res = new Set<number>(data.tree.nodes[id]?.adj ?? []);
    for (const nid of buildTree.clusterNodes?.[id]?.adj ?? []) res.add(nid);
    for (const [cidStr, cn] of Object.entries(buildTree.clusterNodes ?? {})) {
      if (cn.adj.includes(id)) res.add(Number(cidStr));
    }
    return [...res];
  };
  while (qMain.length > 0) {
    const cur = qMain.shift()!;
    for (const nxt of adjFor(cur)) {
      const nNode = buildTree.clusterNodes?.[nxt] ?? data.tree.nodes[nxt];
      if (allocSet.has(nxt) && !nNode?.a && !visitedMain.has(nxt)) {
        visitedMain.add(nxt);
        qMain.push(nxt);
      }
    }
  }
  for (const id of mainAlloc) {
    if (!visitedMain.has(id)) return false;
  }
  return true;
}

test('determinism: identical seed and options yield identical PoB code', async () => {
  const opts = baseOptions({ seed: 'deterministic-42', leagueMode: 'hardcore', economy: 'ssf' });
  const a = await generateBuild(data, opts);
  const b = await generateBuild(data, opts);
  assert.equal(a.pobCode, b.pobCode);
  assert.equal(a.xml, b.xml);
});

test('all 21 ascendancies generate connected passive trees and valid PoB codes', async () => {
  for (const cls of data.tree.classes) {
    for (let ascIdx = 1; ascIdx <= cls.ascendancies.length; ascIdx++) {
      const build = await generateBuild(
        data,
        baseOptions({
          seed: `cls-${cls.id}-asc-${ascIdx}`,
          classId: cls.id,
          ascendancyIndex: ascIdx,
          leagueMode: ascIdx % 2 === 0 ? 'hardcore' : 'softcore',
          economy: cls.id % 2 === 0 ? 'ssf' : 'trade',
        }),
      );

      assert.equal(
        isTreeConnected(build.tree, cls.id, ascIdx),
        true,
        `Disconnected tree for ${cls.name} / ${build.archetype.ascendancy.name}`,
      );
      assert.ok(build.tree.ascPointsUsed <= 8);
      assert.equal(build.tree.pointsUsed, build.tree.pointsBudget);

      // Verify mastery effect IDs belong to the allocated mastery node
      for (const [mIdStr, effId] of Object.entries(build.tree.masteryEffects)) {
        const node = data.tree.nodes[mIdStr];
        assert.ok(node && node.t === 'mastery');
        assert.ok(node.me?.some((e) => e.e === effId));
      }

      // Verify PoB import code inflates cleanly back to XML
      const b64 = build.pobCode.replace(/-/g, '+').replace(/_/g, '/');
      const inflated = inflateSync(Buffer.from(b64, 'base64')).toString('utf8');
      assert.equal(inflated, build.xml);
      assert.ok(inflated.includes('<PathOfBuilding>'));
      assert.ok(inflated.includes('</PathOfBuilding>'));
      assert.ok(inflated.includes(`ascendClassName="${build.archetype.ascendancy.internal}"`));

      // Every jewel socket itemId exists in items
      const itemIds = new Set(build.gear.items.map((i) => i.id));
      for (const itemId of Object.values(build.gear.jewelMap)) {
        assert.ok(itemIds.has(itemId));
      }
      for (const itemId of Object.values(build.gear.slotMap)) {
        assert.ok(itemIds.has(itemId));
      }
    }
  }
});

test('knobs: SSF excludes awakened supports & chase uniques; Hardcore ensures strong resists & guard', async () => {
  for (let i = 0; i < 12; i++) {
    const ssfHc = await generateBuild(
      data,
      baseOptions({ seed: `hc-ssf-${i}`, leagueMode: 'hardcore', economy: 'ssf' }),
    );
    for (const grp of ssfHc.skills.groups) {
      for (const gi of grp.gems) {
        assert.ok(!gi.gem.tags.includes('awakened'), `SSF should not include awakened gem: ${gi.gem.name}`);
      }
    }
    for (const item of ssfHc.gear.items) {
      if (item.rarity === 'UNIQUE') {
        assert.ok(!/Mageblood|Headhunter|Ashes of the Stars|Abyssus/i.test(item.name));
      }
    }
    assert.ok(ssfHc.skills.groups.some((g) => g.label.includes('Guard')), 'HC build should have a Guard skill group');
  }
});

test('support matching: Spell Echo supports Fireball, not Cleave', () => {
  const fireball = data.gems.find((g) => g.name === 'Fireball')!;
  const cleave = data.gems.find((g) => g.name === 'Cleave')!;
  const spellEcho = data.gems.find((g) => g.name === 'Spell Echo')!;
  const multistrike = data.gems.find((g) => g.name === 'Multistrike')!;
  assert.equal(canSupportSkill(spellEcho, fireball), true);
  assert.equal(canSupportSkill(spellEcho, cleave), false);
  assert.equal(canSupportSkill(multistrike, cleave), true);
  assert.equal(canSupportSkill(multistrike, fireball), false);
});

test('synergy: no duplicate mastery effects, no conflicting weapon masteries unless Varunastra, no mixed trap/mine', async () => {
  const weaponMasteryMap: Record<string, string> = {
    'Axe Mastery': 'axe',
    'Sword Mastery': 'sword',
    'Mace Mastery': 'mace',
    'Claw Mastery': 'claw',
    'Dagger Mastery': 'dagger',
    'Wand Mastery': 'wand',
    'Staff Mastery': 'staff',
    'Bow Mastery': 'bow',
  };

  for (let i = 0; i < 20; i++) {
    const build = await generateBuild(
      data,
      baseOptions({
        seed: `synergy-${i}`,
        leagueMode: i % 2 === 0 ? 'hardcore' : 'softcore',
        economy: i % 3 === 0 ? 'ssf' : 'trade',
      }),
    );

    // 1. No duplicate mastery effects across the tree
    const effIds = Object.values(build.tree.masteryEffects);
    assert.equal(new Set(effIds).size, effIds.length, `Duplicate mastery effects on seed synergy-${i}`);

    // 2. Weapon masteries match weaponClass (or 1H melee set when Varunastra is equipped)
    const hasVarunastra = build.gear.items.some((item) => item.name === 'Varunastra');
    assert.equal(hasVarunastra, build.archetype.countsAsAllOneHandMelee);
    for (const m of build.tree.summary.masteries) {
      const reqWc = weaponMasteryMap[m.name];
      if (reqWc) {
        if (hasVarunastra) {
          assert.ok(['sword', 'axe', 'mace', 'claw', 'dagger'].includes(reqWc));
        } else {
          assert.equal(reqWc, build.archetype.weaponClass, `Unexpected ${m.name} for ${build.archetype.weaponClass}`);
        }
      }
    }

    // 3. Never mix Trap Mastery and Mine Mastery
    const mNames = new Set(build.tree.summary.masteries.map((m) => m.name));
    assert.ok(!(mNames.has('Trap Mastery') && mNames.has('Mine Mastery')));

    // 4. Main skill must have real damage/minion calculation (or be a Link skill on a link_support build)
    const main = build.archetype.mainSkill;
    const isMercLink = build.archetype.damageStyle === 'link_support' && main.tags.includes('link');
    assert.ok(
      isMercLink || main.types.includes('Attack') || main.types.includes('Damage') || main.types.includes('DamageOverTime') || main.types.includes('CreatesMinion'),
      `Main skill ${main.name} lacks damage/minion/link type`,
    );
    const supNames = new Set(build.skills.groups[0].gems.slice(1).map((g) => g.gem.name));
    assert.ok(!(supNames.has('Fire Penetration') && supNames.has('Physical to Lightning')));
    assert.ok(!(supNames.has('Cold Penetration') && supNames.has('Physical to Lightning')));
    assert.ok(!(supNames.has('Elemental Focus') && (supNames.has('Combustion') || supNames.has('Hypothermia') || supNames.has('Innervate'))));
  }
});

test('chaos inoculation builds skip chaos resistance on tree and gear', async () => {
  let ciCount = 0;
  for (let i = 0; i < 12; i++) {
    const build = await generateBuild(
      data,
      baseOptions({
        seed: `ci-check-${i}`,
        classId: 3, // Witch
        defenseStyle: 'es',
        leagueMode: i % 2 === 0 ? 'hardcore' : 'softcore',
      }),
    );
    if (!build.tree.summary.keystones.includes('Chaos Inoculation')) continue;
    ciCount++;

    for (const id of build.tree.nodes) {
      const node = data.tree.nodes[id];
      const txt = (node?.s ?? []).join(' ').toLowerCase();
      assert.ok(!/chaos resistance/.test(txt), `CI tree should not allocate chaos res node: ${node?.n}`);
      if (node?.n !== 'Chaos Inoculation' && !/\bminions?\b/.test(txt)) {
        assert.ok(!/\bmaximum life\b|life leech|life regeneration|regenerate .* life/.test(txt), `CI tree should not allocate life node: ${node?.n}`);
      }
    }
    for (const item of build.gear.items) {
      assert.notEqual(item.baseName, 'Amethyst Flask');
      if (item.rarity !== 'UNIQUE') {
        const modTxt = item.explicits.join(' ').toLowerCase();
        assert.ok(!/chaos resistance/.test(modTxt), `CI rare/magic item ${item.name} should not roll chaos res`);
        assert.ok(!/\bmaximum life\b|life regeneration|regenerate .* life|life leech/.test(modTxt), `CI rare/magic item ${item.name} should not roll life mods`);
      }
    }
    assert.equal(build.defenses.maxLife, 1);
    assert.equal(build.defenses.chaosMaxHit, null);
    assert.ok(build.defenses.maxEs > 0);
    assert.ok(build.defenses.physMaxHit > 0);
    assert.ok(build.defenses.eleMaxHit > 0);
  }
  assert.ok(ciCount > 0, 'Expected at least one ES Witch build to allocate Chaos Inoculation');
});

test('projected defenses produce valid life, ES, and max hit figures', async () => {
  const build = await generateBuild(data, baseOptions({ seed: 'def-proj-1', classId: 1, defenseStyle: 'life' }));
  assert.ok(build.defenses.maxLife > 1000, `Expected maxLife > 1000, got ${build.defenses.maxLife}`);
  assert.ok(build.defenses.maxMana >= 0, `Expected non-negative maxMana, got ${build.defenses.maxMana}`);
  assert.ok(build.defenses.physMaxHit >= build.defenses.maxLife, 'Phys max hit should be >= maxLife');
  assert.ok(build.defenses.eleMaxHit > build.defenses.maxLife, 'Ele max hit should exceed maxLife with positive ele res');
  assert.ok(build.defenses.chaosMaxHit !== null && build.defenses.chaosMaxHit > 0);
});

test('keystones are only allocated when directly beneficial to the build', async () => {
  for (let i = 0; i < 20; i++) {
    const build = await generateBuild(data, baseOptions({ seed: `ks-synergy-${i}`, classId: (i % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6 }));
    const ks = new Set(build.tree.summary.keystones);
    assert.ok(!ks.has('Eternal Youth'), 'Should not pick Eternal Youth without dedicated ES recharge scaling');
    if (build.skills.manaReservedPct > 45) {
      assert.ok(!ks.has('The Agnostic'), 'Should not pick The Agnostic on mana-reserving aura builds');
    }
    if (ks.has('Chaos Inoculation')) {
      assert.ok(!ks.has('Pain Attunement'), 'CI builds are always Full Life and cannot use Pain Attunement');
    }
    if (ks.has('Ghost Reaver')) {
      assert.ok(!ks.has('Wicked Ward'), 'Ghost Reaver and Wicked Ward should be mutually exclusive');
    }
    if (ks.has('Iron Will')) {
      assert.ok(
        build.archetype.damageStyle === 'spell' ||
        (build.archetype.damageStyle === 'totem' && build.archetype.mainSkill.types.includes('Spell')),
        'Iron Will should only be picked on spell builds',
      );
    }
  }
});

test('hardcore prioritizes max-hit conversion/max-res while softcore prioritizes DPS and reports offense', async () => {
  let hcCiChaosConv = 0;
  let hcTotalPhysConvOrMaxRes = 0;
  for (let i = 0; i < 8; i++) {
    const hcCi = await generateBuild(data, baseOptions({
      seed: `hc-ci-${i}`,
      classId: 3, // Witch
      defenseStyle: 'es',
      leagueMode: 'hardcore',
      economy: 'trade',
    }));
    const gearText = hcCi.gear.items.flatMap((it) => [...it.implicits, ...it.explicits]).join('\n');
    if (/taken as chaos/i.test(gearText)) hcCiChaosConv++;
    if (/taken as (fire|cold|lightning|chaos)/i.test(gearText) || /maximum .* resistance/i.test(gearText)) {
      hcTotalPhysConvOrMaxRes++;
    }
    assert.ok(hcCi.offense.totalDps > 0 || hcCi.offense.dpsMode === 'Support');
  }
  assert.ok(hcCiChaosConv >= 2, `Expected Trade HC CI builds to prioritize damage taken as Chaos, got ${hcCiChaosConv}/8`);
  assert.ok(hcTotalPhysConvOrMaxRes >= 6, `Expected HC builds to include max-res or damage-taken conversion, got ${hcTotalPhysConvOrMaxRes}/8`);

  const sc = await generateBuild(data, baseOptions({
    seed: 'sc-dps-1',
    classId: 4, // Duelist
    leagueMode: 'softcore',
    economy: 'trade',
    damageStyle: 'attack',
  }));
  assert.ok(sc.offense.totalDps >= 1_000_000, `Expected SC DPS >= 1,000,000, got ${sc.offense.totalDps}`);

  for (let i = 0; i < 10; i++) {
    const hc = await generateBuild(data, baseOptions({
      seed: `dps-hc-floor-${i}`,
      classId: (i % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
      leagueMode: 'hardcore',
      economy: i % 2 === 0 ? 'ssf' : 'trade',
    }));
    if (hc.offense.dpsMode !== 'Support') {
      assert.ok(hc.offense.totalDps >= 500_000, `Expected HC DPS >= 500,000 for ${hc.archetype.title}, got ${hc.offense.totalDps}`);
    }
    const scSample = await generateBuild(data, baseOptions({
      seed: `dps-sc-floor-${i}`,
      classId: (i % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
      leagueMode: 'softcore',
      economy: i % 2 === 0 ? 'ssf' : 'trade',
    }));
    if (scSample.offense.dpsMode !== 'Support') {
      assert.ok(scSample.offense.totalDps >= 1_000_000, `Expected SC DPS >= 1,000,000 for ${scSample.archetype.title}, got ${scSample.offense.totalDps}`);
    }
  }
});

test('minion calculations read from extracted PoB minion and monster tables', async () => {
  assert.equal(data.minions.allyDamageTable.length, 100);
  assert.ok(data.minions.gemMinions.SummonRagingSpirit);
  assert.equal(data.minions.gemMinions.RaiseZombieAltY.limit, 1);
  assert.ok(data.minions.minions.SummonedRagingSpirit.moreSpeed > 1.3);

  for (let i = 0; i < 6; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `minion-table-${i}`,
      classId: 3, // Witch
      damageStyle: 'minion',
      leagueMode: i % 2 === 0 ? 'hardcore' : 'softcore',
    }));
    assert.ok(b.offense.totalDps > 200_000, `Expected realistic minion DPS, got ${b.offense.totalDps}`);
    assert.ok(!/^200 ×/.test(b.offense.rateLabel), 'Raise Zombie of Falling must not scale by dummy cap 200');
  }
});

test('support gems strictly align with skill element and damage style', async () => {
  for (let i = 0; i < 35; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `sup-align-${i}`,
      classId: (i % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
      leagueMode: i % 2 === 0 ? 'softcore' : 'hardcore',
      economy: i % 3 === 0 ? 'ssf' : 'trade',
    }));
    const els = new Set(b.archetype.elements);
    const sups = b.skills.groups[0].gems.slice(1).map((g) => g.gem.name);
    for (const s of sups) {
      if (/Ignite Proliferation|Burning Damage|Combustion|Immolate|Controlled Blaze/.test(s)) {
        assert.ok(els.has('fire'), `${s} rolled on non-fire ${b.archetype.title} (${[...els]})`);
      }
      if (/Hypothermia|Ice Bite|Bonechill/.test(s)) {
        assert.ok(els.has('cold'), `${s} rolled on non-cold ${b.archetype.title} (${[...els]})`);
      }
      if (/Innervate|Overcharge/.test(s)) {
        assert.ok(els.has('lightning'), `${s} rolled on non-lightning ${b.archetype.title} (${[...els]})`);
      }
      if (/Chance to Poison|Vile Toxins/.test(s)) {
        assert.ok(els.has('chaos') || (els.has('physical') && b.archetype.damageStyle === 'dot'), `${s} rolled on incompatible ${b.archetype.title}`);
      }
      if (/Chance to Bleed|Bloodlust|Rupture/.test(s)) {
        assert.ok(els.has('physical') && b.archetype.damageStyle === 'dot', `${s} rolled on non-phys-dot ${b.archetype.title}`);
      }
      if (b.archetype.damageStyle === 'minion') {
        assert.ok(!/Rage|Unleash|Coursing Current|Controlled Destruction/.test(s), `${s} should not support minion skill ${b.archetype.title}`);
      }
    }
  }
});

test('both hardcore and softcore builds always cap elemental resistances', async () => {
  for (let i = 0; i < 60; i++) {
    const mode = i % 2 === 0 ? 'hardcore' : 'softcore';
    const b = await generateBuild(data, baseOptions({
      seed: `ele-res-cap-${i}`,
      classId: (i % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
      leagueMode: mode,
      economy: i % 3 === 0 ? 'ssf' : 'trade',
      level: i % 4 === 0 ? 75 : 92,
    }));
    const r = b.gear.resists;
    assert.ok(r.fire >= 75, `${mode} Fire res uncapped (${r.fire}%) on ${b.archetype.title}`);
    assert.ok(r.cold >= 75, `${mode} Cold res uncapped (${r.cold}%) on ${b.archetype.title}`);
    assert.ok(r.lightning >= 75, `${mode} Lightning res uncapped (${r.lightning}%) on ${b.archetype.title}`);
    assert.ok(
      b.defenses.effEleRes >= b.defenses.maxEleRes,
      `${mode} effEleRes (${b.defenses.effEleRes}%) below maxEleRes (${b.defenses.maxEleRes}%) on ${b.archetype.title}`,
    );
    if (mode === 'hardcore') {
      const hasCI = b.tree.summary.keystones.includes('Chaos Inoculation');
      assert.ok(
        hasCI || b.gear.resists.chaos >= 75,
        `HC Chaos res uncapped (${b.gear.resists.chaos}%) on ${b.archetype.title}`,
      );
      assert.ok(
        b.defenses.effChaosRes >= 75,
        `HC effChaosRes (${b.defenses.effChaosRes}%) below 75% on ${b.archetype.title}`,
      );
    }
  }
});

test('attribute requirements (gems + gear) are satisfied globally across classes and modes', async () => {
  assert.match(data.tree.version, /^\d+_\d+$/);
  assert.match(data.tree.urlVersion, /^\d+\.\d+\.\d+$/);
  for (let i = 0; i < 30; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `attr-req-${i}`,
      classId: (i % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
      leagueMode: i % 2 === 0 ? 'hardcore' : 'softcore',
      economy: i % 3 === 0 ? 'ssf' : 'trade',
      level: i % 4 === 0 ? 75 : 92,
    }));
    const req = b.gear.requiredAttributes;
    const at = b.gear.attributes;
    assert.ok(req.str >= b.skills.maxReq.str && req.dex >= b.skills.maxReq.dex && req.int >= b.skills.maxReq.int);
    for (const it of b.gear.items) {
      assert.ok(req.str >= (it.base.req.str ?? 0), `requiredAttributes missed ${it.baseName} str`);
      assert.ok(req.dex >= (it.base.req.dex ?? 0), `requiredAttributes missed ${it.baseName} dex`);
      assert.ok(req.int >= (it.base.req.int ?? 0), `requiredAttributes missed ${it.baseName} int`);
    }
    assert.ok(at.str >= req.str, `Str deficit ${at.str}/${req.str} on ${b.archetype.title}`);
    assert.ok(at.dex >= req.dex, `Dex deficit ${at.dex}/${req.dex} on ${b.archetype.title}`);
    assert.ok(at.int >= req.int, `Int deficit ${at.int}/${req.int} on ${b.archetype.title}`);
  }
});

test('defenses report evasion, dodge, spell suppression and prioritize suppress on HC evasion builds', async () => {
  let hcSuppSum = 0;
  let hcCappedCount = 0;
  const hcN = 14;
  for (let i = 0; i < hcN; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `hc-evasion-supp-${i}`,
      classId: i % 2 === 0 ? 2 : 6, // Ranger / Shadow
      leagueMode: 'hardcore',
      economy: i % 2 === 0 ? 'trade' : 'ssf',
      defenseStyle: 'life',
      level: 92,
    }));
    const d = b.defenses;
    assert.ok(d.evasion > 0, `Expected positive evasion on HC dex build ${b.archetype.title}`);
    assert.ok(d.evadeChancePct >= 5 && d.evadeChancePct <= 95);
    assert.ok(d.spellSuppressPct >= 0 && d.spellSuppressPct <= 100);
    assert.ok(d.spellSuppressPreventPct >= 50 && d.spellSuppressPreventPct <= 75);
    assert.ok(d.attackDodgePct >= 0 && d.attackDodgePct <= 75);
    assert.ok(d.spellDodgePct >= 0 && d.spellDodgePct <= 75);
    if (d.spellSuppressPct >= 100) {
      hcCappedCount++;
      assert.ok(d.spellEleMaxHit > d.eleMaxHit, 'Capped spell suppression should increase spellEleMaxHit');
    } else {
      assert.equal(d.spellEleMaxHit, d.eleMaxHit);
    }
    hcSuppSum += d.spellSuppressPct;
  }
  assert.ok(hcSuppSum / hcN >= 60, `Expected HC evasion avg suppression >= 60%, got ${(hcSuppSum / hcN).toFixed(1)}%`);
  assert.ok(hcCappedCount >= 4, `Expected multiple HC evasion builds at 100% suppress, got ${hcCappedCount}/${hcN}`);
});

test('parseGameVersionsLua detects future PoE/PoB versions dynamically', () => {
  const sample = `
    latestTreeVersion = "3_31"
    treeVersions = {
      ["3_30"] = { display = "3.30", num = 3.30, url = "https://www.pathofexile.com/passive-skill-tree/3.30.0/" },
      ["3_31_ruthless"] = { display = "3.31 (ruthless)", num = 3.31, url = "https://www.pathofexile.com/passive-skill-tree/ruthless/" },
      ["3_31"] = { display = "3.31", num = 3.31, url = "https://www.pathofexile.com/passive-skill-tree/3.31.0/" },
    }
  `;
  const parsed = parseGameVersionsLua(sample);
  assert.deepEqual(parsed, { version: '3_31', display: '3.31', urlVersion: '3.31.0' });
});

test('localStorage build persistence saves, renames, reloads identically, and deletes cleanly', async () => {
  const mem = new Map<string, string>();
  const mockStorage: StorageLike = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => { mem.set(k, v); },
  };

  mem.set(SAVED_BUILDS_STORAGE_KEY, '{corrupt-json');
  assert.deepEqual(loadSavedBuilds(mockStorage), []);

  const orig = await generateBuild(data, baseOptions({ seed: 'saved-build-1', classId: 2, leagueMode: 'hardcore' }));
  const savedRes = saveBuildToStorage(orig, data.tree.version, undefined, mockStorage);
  assert.equal(savedRes.entries.length, 1);
  assert.equal(savedRes.updated, false);

  const renamed = renameSavedBuild(savedRes.saved.id, 'HC League Starter', mockStorage);
  assert.equal(renamed[0].name, 'HC League Starter');

  // Re-saving same options deduplicates and preserves custom name unless overridden
  const resaved = saveBuildToStorage(orig, data.tree.version, undefined, mockStorage);
  assert.equal(resaved.entries.length, 1);
  assert.equal(resaved.updated, true);
  assert.equal(resaved.entries[0].name, 'HC League Starter');

  // Loading saved options regenerates the exact same build and PoB code
  const [loadedEntry] = loadSavedBuilds(mockStorage);
  const reloaded = await generateBuild(data, loadedEntry.options);
  assert.equal(reloaded.pobCode, orig.pobCode);

  const afterDel = deleteSavedBuild(loadedEntry.id, mockStorage);
  assert.equal(afterDel.length, 0);
  saveBuildToStorage(orig, data.tree.version, 'Temp', mockStorage);
  assert.equal(clearSavedBuilds(mockStorage).length, 0);
});

test('raised max resistances from tree, auras, and gear are tracked per element and capped accurately', async () => {
  let sawRaisedMaxRes = false;
  for (let i = 0; i < 25; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `max-res-${i}`,
      classId: i % 2 === 0 ? 1 : 5, // Marauder (Chieftain Valako / Prismatic Skin) or Templar
      leagueMode: 'hardcore',
      economy: 'trade',
    }));
    const d = b.defenses;
    const r = b.gear.resists;
    assert.ok(d.maxFireRes >= 75 && d.maxFireRes <= 90);
    assert.ok(d.maxColdRes >= 75 && d.maxColdRes <= 90);
    assert.ok(d.maxLightRes >= 75 && d.maxLightRes <= 90);
    assert.ok(d.maxChaosRes >= 75 && d.maxChaosRes <= 90);
    assert.ok(r.fire >= d.maxFireRes, `Fire ${r.fire} below raised cap ${d.maxFireRes}`);
    assert.ok(r.cold >= d.maxColdRes, `Cold ${r.cold} below raised cap ${d.maxColdRes}`);
    assert.ok(r.lightning >= d.maxLightRes, `Light ${r.lightning} below raised cap ${d.maxLightRes}`);
    assert.ok(
      b.tree.summary.keystones.includes('Chaos Inoculation') || r.chaos >= d.maxChaosRes,
      `Chaos ${r.chaos} below raised cap ${d.maxChaosRes}`,
    );
    if (d.maxFireRes > 75 || d.maxColdRes > 75 || d.maxLightRes > 75 || d.maxChaosRes > 75) {
      sawRaisedMaxRes = true;
    }
  }
  assert.ok(sawRaisedMaxRes, 'Expected Marauder/Templar HC sample to roll raised max resistances > 75%');
});

test('armour and shield bases share one consistent defensive profile aligned with the build', async () => {
  const styles = ['life', 'es', 'hybrid'] as const;
  for (let i = 0; i < 42; i++) {
    const def = styles[i % styles.length];
    const b = await generateBuild(data, baseOptions({
      seed: `armour-align-${i}`,
      classId: (i % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
      defenseStyle: def,
      leagueMode: i % 2 === 0 ? 'hardcore' : 'softcore',
      economy: i % 3 === 0 ? 'ssf' : 'trade',
    }));
    const armourPieces = b.gear.items.filter(
      (it) => ['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(it.slot) || (it.slot === 'Weapon 2' && it.base.type === 'Shield'),
    );
    const subTypes = new Set(armourPieces.map((it) => it.base.subType));
    assert.equal(
      subTypes.size,
      1,
      `Mixed armour subTypes on ${b.archetype.title} (${def}): ${[...subTypes].join(', ')}`,
    );
    const [subType] = [...subTypes];
    if (def === 'hybrid') {
      assert.ok(
        subType === 'Armour/Energy Shield' || subType === 'Evasion/Energy Shield',
        `Hybrid build should use Armour/ES or Evasion/ES, got ${subType} on ${b.archetype.title}`,
      );
    }
  }
});

test('build targets (HP, Phys/Ele Max Hit, Projected DPS) steer randomization deterministically', async () => {
  const targets = {
    minHp: 5000,
    minPhysMaxHit: 14000,
    minEleMaxHit: 35000,
    minDps: 1_200_000,
  };
  const b1 = await generateBuild(data, baseOptions({
    seed: 'target-steer-1',
    leagueMode: 'hardcore',
    economy: 'trade',
    classId: 1, // Marauder
    targets,
  }));
  const b2 = await generateBuild(data, baseOptions({
    seed: 'target-steer-1',
    leagueMode: 'hardcore',
    economy: 'trade',
    classId: 1,
    targets,
  }));
  assert.equal(b1.pobCode, b2.pobCode, 'Targeted builds must remain deterministic');
  const ev = evaluateBuildTargets(b1);
  assert.equal(ev.active, true);
  assert.equal(ev.metAll, true, `Expected targets met, got ${JSON.stringify(ev)}`);
});

test('dynamic targets catalog is unique and steers suppression, evasion, chaos hit, dodge, and storage', async () => {
  const keys = TARGET_STAT_DEFS.map((d) => d.key);
  assert.equal(new Set(keys).size, keys.length, 'Target stat definitions must not contain duplicate keys');

  // Evasion / Suppression / Chaos Hit targets in Softcore
  const evaSuppressBuild = await generateBuild(data, baseOptions({
    seed: 'target-eva-supp-1',
    leagueMode: 'softcore',
    economy: 'trade',
    targets: {
      minEvasion: 15000,
      minEvadePct: 60,
      minSuppressPct: 100,
      minChaosMaxHit: 12000,
    },
  }));
  const ev1 = evaluateBuildTargets(evaSuppressBuild);
  assert.equal(ev1.totalCount, 4);
  assert.equal(ev1.metAll, true, `Expected evasion/suppress/chaos targets met, got ${JSON.stringify(ev1.items)}`);

  // Dodge target pushes Acrobatics / evasion & meets Dodge %
  const dodgeBuild = await generateBuild(data, baseOptions({
    seed: 'target-dodge-1',
    leagueMode: 'softcore',
    economy: 'trade',
    targets: {
      minDodgePct: 45,
    },
  }));
  const evDodge = evaluateBuildTargets(dodgeBuild);
  assert.equal(evDodge.metAll, true, `Expected dodge target met, got ${JSON.stringify(evDodge.items)}`);

  // Storage & signature serialization preserves custom target keys in canonical order
  const optsA = baseOptions({
    seed: 'sig-test',
    targets: { minSuppressPct: 100, minChaosMaxHit: 12000 },
  });
  const optsB = baseOptions({
    seed: 'sig-test',
    targets: { minChaosMaxHit: 12000, minSuppressPct: 100 },
  });
  const optsC = baseOptions({
    seed: 'sig-test',
    targets: { minSuppressPct: 90, minChaosMaxHit: 12000 },
  });
  assert.equal(serializeTargetsKey(optsA.targets), serializeTargetsKey(optsB.targets));
  assert.equal(buildOptionsSignature(optsA), buildOptionsSignature(optsB));
  assert.notEqual(buildOptionsSignature(optsA), buildOptionsSignature(optsC));

  const mem = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => { mem.set(k, v); },
  };
  saveBuildToStorage(evaSuppressBuild, data.tree.version, undefined, storage);
  const loaded = loadSavedBuilds(storage);
  assert.equal(loaded.length, 1);
  assert.deepEqual(loaded[0].options.targets, evaSuppressBuild.archetype.options.targets);
});

test('block chances (attack & spell) calculate accurately and respond to block targets', async () => {
  const blockBuild = await generateBuild(data, baseOptions({
    seed: 'block-target-1',
    leagueMode: 'hardcore',
    economy: 'trade',
    classId: 5, // Templar
    targets: {
      minAttackBlockPct: 50,
      minSpellBlockPct: 45,
    },
  }));
  const d = blockBuild.defenses;
  assert.ok(d.attackBlockPct >= 50 && d.attackBlockPct <= d.maxAttackBlockPct);
  assert.ok(d.spellBlockPct >= 45 && d.spellBlockPct <= d.maxSpellBlockPct);
  const ev = evaluateBuildTargets(blockBuild);
  assert.equal(ev.metAll, true, `Expected block targets met, got ${JSON.stringify(ev.items)}`);
});

test('cluster jewels allocate valid subgraphs, PoB XML sockets, and stats within point budget', async () => {
  let sawCluster = false;
  for (let i = 0; i < 12; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `cluster-test-${i}`,
      economy: 'trade',
      level: 94,
    }));
    assert.ok(b.tree.pointsUsed <= b.tree.pointsBudget, `Over point budget: ${b.tree.pointsUsed}/${b.tree.pointsBudget}`);
    if (b.tree.clusterJewels && b.tree.clusterJewels.length > 0) {
      sawCluster = true;
      for (const cj of b.tree.clusterJewels) {
        assert.ok(cj.allocatedNodeIds.length >= 2, `Cluster jewel ${cj.name} allocated too few nodes`);
        for (const nid of cj.allocatedNodeIds) {
          assert.ok(b.tree.nodes.includes(nid), `Missing cluster node ${nid} in tree.nodes`);
          assert.ok(b.tree.clusterNodes?.[nid], `Missing synthetic cluster node ${nid}`);
        }
        const gearItem = b.gear.items.find((it) => it.jewelNodeId === cj.socketNodeId);
        assert.ok(gearItem, `Missing Cluster Jewel item for socket #${cj.socketNodeId}`);
        assert.equal(gearItem.base.subType, 'Cluster');
        assert.ok(gearItem.rawText.includes(`Cluster Jewel Skill: ${cj.skillId}`));
        assert.ok(gearItem.rawText.includes(`Cluster Jewel Node Count: ${cj.nodeCount}`));
        assert.ok(b.xml.includes(`<Socket nodeId="${cj.socketNodeId}" itemId="${gearItem.id}"/>`));
      }
    }
  }
  assert.ok(sawCluster, 'Expected Trade builds at level 94 to allocate at least one Cluster Jewel');
});

test('totem builds and Ancestral Bond always use a native totem skill or link Spell/Ballista Totem', async () => {
  for (let i = 0; i < 30; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `totem-link-${i}`,
      damageStyle: 'totem',
      economy: i % 2 === 0 ? 'trade' : 'ssf',
    }));
    const mainGroup = b.skills.groups[0];
    const hasNativeTotem = b.archetype.mainSkill.tags.includes('totem');
    const hasTotemSupport = mainGroup.gems.some(
      (g) => g.gem.name === 'Spell Totem' || g.gem.name === 'Ballista Totem',
    );
    assert.ok(
      hasNativeTotem || hasTotemSupport,
      `Totem build ${b.archetype.title} (${b.archetype.mainSkill.name}) missing totem support: ${mainGroup.gems.map((g) => g.gem.name).join(', ')}`,
    );
    if (b.tree.summary.keystones.includes('Ancestral Bond')) {
      assert.ok(hasNativeTotem || hasTotemSupport, 'Ancestral Bond allocated without any totem skill or support');
    }
  }
});

test('rerollBuildItem rerolls individual equipment, flask, base jewel, and cluster jewel items for the current build', async () => {
  const b = await generateBuild(data, baseOptions({
    seed: 'cluster-test-0',
    level: 94,
    economy: 'trade',
  }));

  // 1. Reroll an equipment slot (Ring 1 and Body Armour if present)
  const ring = b.gear.items.find((it) => it.slot === 'Ring 1');
  assert.ok(ring, 'Expected Ring 1 item');
  const afterRing = await rerollBuildItem(data, b, ring.id, 'reroll-ring-1');
  const rerolledRing = afterRing.gear.items.find((it) => it.id === ring.id);
  assert.ok(rerolledRing);
  assert.equal(rerolledRing.slot, 'Ring 1');
  assert.notEqual(rerolledRing.rawText, ring.rawText);
  assert.notEqual(afterRing.pobCode, b.pobCode);
  assert.ok(afterRing.gear.resists.fire >= 75 && afterRing.gear.resists.cold >= 75 && afterRing.gear.resists.lightning >= 75);

  const body = afterRing.gear.items.find((it) => it.slot === 'Body Armour');
  if (body) {
    const armourTypesBefore = new Set(
      afterRing.gear.items
        .filter((it) => ['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(it.slot) && it.rarity !== 'UNIQUE')
        .map((it) => it.base.subType),
    );
    const afterBody = await rerollBuildItem(data, afterRing, body.id, 'reroll-body-1');
    const rerolledBody = afterBody.gear.items.find((it) => it.id === body.id);
    assert.ok(rerolledBody);
    assert.equal(rerolledBody.slot, 'Body Armour');
    if (rerolledBody.rarity !== 'UNIQUE' && armourTypesBefore.size === 1) {
      assert.equal(rerolledBody.base.subType, [...armourTypesBefore][0]);
    }
  }

  // 2. Reroll a utility Flask
  const flask = afterRing.gear.items.find((it) => it.slot === 'Flask 3');
  assert.ok(flask, 'Expected Flask 3 item');
  const afterFlask = await rerollBuildItem(data, afterRing, flask.id, 'reroll-flask-1');
  const rerolledFlask = afterFlask.gear.items.find((it) => it.id === flask.id);
  assert.ok(rerolledFlask);
  assert.equal(rerolledFlask.slot, 'Flask 3');
  assert.equal(rerolledFlask.base.type, 'Flask');

  // 3. Reroll a Base Jewel if present
  const baseJewel = afterFlask.gear.items.find((it) => it.base.type === 'Jewel' && it.base.subType !== 'Cluster');
  if (baseJewel) {
    const afterJewel = await rerollBuildItem(data, afterFlask, baseJewel.id, 'reroll-jewel-1');
    const rerolledJewel = afterJewel.gear.items.find((it) => it.id === baseJewel.id);
    assert.ok(rerolledJewel);
    assert.equal(rerolledJewel.base.type, 'Jewel');
    assert.equal(rerolledJewel.jewelNodeId, baseJewel.jewelNodeId);
  }

  // 4. Reroll a Cluster Jewel if present
  const clusterItem = afterFlask.gear.items.find((it) => it.base.subType === 'Cluster');
  assert.ok(clusterItem, 'Expected cluster-test-0 at level 94 Trade to include a Cluster Jewel');
  const afterCluster = await rerollBuildItem(data, afterFlask, clusterItem.id, 'reroll-cluster-1');
  assert.ok(afterCluster.tree.pointsUsed <= afterCluster.tree.pointsBudget);
  assert.ok(afterCluster.tree.clusterJewels && afterCluster.tree.clusterJewels.length > 0);
  const matchingCluster = afterCluster.tree.clusterJewels.find((cj) => cj.socketNodeId === clusterItem.jewelNodeId);
  assert.ok(matchingCluster, 'Cluster socket remains allocated after reroll');
  const rerolledClusterItem = afterCluster.gear.items.find((it) => it.jewelNodeId === matchingCluster.socketNodeId);
  assert.ok(rerolledClusterItem);
  assert.ok(rerolledClusterItem.rawText.includes(`Cluster Jewel Skill: ${matchingCluster.skillId}`));
  assert.ok(afterCluster.xml.includes(`<Socket nodeId="${matchingCluster.socketNodeId}" itemId="${rerolledClusterItem.id}"/>`));
});

test('minion caster skills prioritize Convoking Wands and minion gear without Daggers or Added Damage to Spells', async () => {
  let sawConvokingWand = false;
  let sawMinionModOnWand = false;
  let sawMinionArmorOrRingBase = false;
  for (let i = 0; i < 20; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `minion-gear-${i}`,
      level: 92,
      damageStyle: 'minion',
      economy: i % 2 === 0 ? 'trade' : 'ssf',
    }));
    const w1 = b.gear.items.find((it) => it.slot === 'Weapon 1');
    assert.ok(w1, 'Expected Weapon 1 on minion build');
    const isAttackMinion = b.archetype.mainSkill.types.includes('Attack');
    if (!isAttackMinion) {
      assert.notEqual(b.archetype.weaponClass, 'dagger', `Spell-summoner ${b.archetype.title} should not pick dagger`);
      assert.notEqual(w1.base.type, 'Dagger');
      if (w1.base.type === 'Wand' && w1.rarity === 'RARE') {
        assert.ok(
          ['Convoking Wand', 'Convening Wand', 'Calling Wand'].includes(w1.baseName),
          `Expected minion wand base, got ${w1.baseName}`,
        );
        if (w1.baseName === 'Convoking Wand') sawConvokingWand = true;
        const weaponLines = [...w1.implicits, ...w1.explicits].join(' | ');
        assert.ok(
          !/Adds \d+ to \d+ (?:Fire|Cold|Lightning|Chaos) Damage to Spells/i.test(weaponLines),
          `Minion wand should not roll Added Damage to Spells: ${weaponLines}`,
        );
        if (/minion/i.test(weaponLines)) sawMinionModOnWand = true;
      }
    }
    if (
      b.gear.items.some((it) =>
        ['Bone Helmet', 'Bone Ring', 'Fossilised Spirit Shield', 'Ivory Spirit Shield', 'Bone Spirit Shield'].includes(it.baseName),
      )
    ) {
      sawMinionArmorOrRingBase = true;
    }
  }
  assert.ok(sawConvokingWand, 'Expected minion builds at level 92 to pick Convoking Wand');
  assert.ok(sawMinionModOnWand, 'Expected minion wands to roll minion stats');
  assert.ok(sawMinionArmorOrRingBase, 'Expected minion builds to prioritize Bone Helmet / Bone Ring / Minion Spirit Shields');
});

test('rerollBuildSupportGem rerolls main and utility support gems cleanly and updates sockets and PoB code', async () => {
  const b = await generateBuild(data, baseOptions({
    seed: 'support-reroll-0',
    level: 92,
    economy: 'trade',
    damageStyle: 'spell',
  }));
  const mainGroup = b.skills.groups[0];
  assert.ok(mainGroup.gems.length >= 2);
  const oldSup = mainGroup.gems[1];
  assert.equal(oldSup.gem.support, true);

  const afterMain = await rerollBuildSupportGem(data, b, 0, 1, 'sup-main-1');
  const nextSup = afterMain.skills.groups[0].gems[1];
  assert.equal(nextSup.gem.support, true);
  assert.notEqual(nextSup.gem.name, oldSup.gem.name);
  assert.notEqual(afterMain.pobCode, b.pobCode);
  const baseNames = afterMain.skills.groups[0].gems.map((g) => g.gem.name.replace(/^Awakened /, ''));
  assert.equal(new Set(baseNames).size, baseNames.length, 'Should not introduce duplicate support gems');

  const body = afterMain.gear.items.find((it) => it.slot === 'Body Armour');
  assert.ok(body);
  assert.equal(body.sockets, afterMain.skills.slotSockets['Body Armour']);

  // Also test rerolling a utility group support gem (Guard or Movement)
  const utilGrpIdx = afterMain.skills.groups.findIndex((g, idx) => idx > 0 && g.gems.some((gi) => gi.gem.support));
  assert.ok(utilGrpIdx > 0);
  const utilGemIdx = afterMain.skills.groups[utilGrpIdx].gems.findIndex((gi) => gi.gem.support);
  const afterUtil = await rerollBuildSupportGem(data, afterMain, utilGrpIdx, utilGemIdx, 'sup-util-1');
  assert.equal(afterUtil.skills.groups[utilGrpIdx].gems[utilGemIdx].gem.support, true);

  // Mandatory totem support stays protected
  const totemBuild = await generateBuild(data, baseOptions({
    seed: 'totem-link-0',
    damageStyle: 'totem',
    economy: 'trade',
  }));
  const mandatoryIdx = totemBuild.skills.groups[0].gems.findIndex((gi) =>
    isMandatoryTotemSupport(totemBuild.archetype, gi.gem.name),
  );
  if (mandatoryIdx >= 0) {
    const untouched = await rerollBuildSupportGem(data, totemBuild, 0, mandatoryIdx, 'sup-totem-lock');
    assert.equal(untouched.skills.groups[0].gems[mandatoryIdx].gem.name, totemBuild.skills.groups[0].gems[mandatoryIdx].gem.name);
  }
});

test('item-granted keystones are validated against build archetype and accounted for in stats', async () => {
  const activeLinesForUnique = (name: string) => {
    const u = data.uniques.find((x) => x.name === name);
    assert.ok(u, `Missing unique ${name}`);
    let variantNum: number | undefined;
    if (u.variants && u.variants.length > 0) {
      const curIdx = u.variants.findIndex((v) => v === 'Current');
      variantNum = curIdx >= 0 ? curIdx + 1 : u.variants.length;
    }
    return [...u.implicits, ...u.explicits].filter((l) => {
      const vm = /^\{variant:([\d,]+)\}/.exec(l);
      if (!vm || !variantNum) return true;
      return vm[1].split(',').map(Number).includes(variantNum);
    });
  };

  assert.deepEqual(extractKeystonesFromLines(activeLinesForUnique('Dawnstrider')), ['Ancestral Bond']);
  assert.deepEqual(extractKeystonesFromLines(activeLinesForUnique("Wilma's Requital")), ['Ancestral Bond']);
  assert.deepEqual(extractKeystonesFromLines(activeLinesForUnique("Xoph's Blood")), ['Avatar of Fire']);
  assert.ok(!extractKeystonesFromLines(activeLinesForUnique("Hyrri's Ire")).includes('Acrobatics'));
  assert.ok(!extractKeystonesFromLines(activeLinesForUnique('The Covenant')).includes('Blood Magic'));

  const styles = ['attack', 'spell', 'minion', 'dot', 'totem'] as const;
  for (let i = 0; i < 30; i++) {
    const style = styles[i % styles.length];
    const b = await generateBuild(data, baseOptions({
      seed: `item-ks-${i}`,
      damageStyle: style,
      classId: (i % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
      economy: 'trade',
    }));
    const treeKs = new Set(b.tree.summary.keystones);
    for (const it of b.gear.items) {
      const granted = extractKeystonesFromLines([...it.implicits, ...it.explicits]);
      if (b.archetype.damageStyle !== 'totem') {
        assert.ok(
          it.name !== 'Dawnstrider' && it.name !== "Wilma's Requital",
          `Non-totem build ${b.archetype.title} must not equip Ancestral Bond unique ${it.name}`,
        );
      }
      for (const ks of granted) {
        assert.ok(
          isKeystoneNameAllowed(ks, b.archetype, b.skills.manaReservedPct, treeKs, { fromItem: true }),
          `Unique ${it.name} granted disallowed keystone ${ks} for ${b.archetype.title} (${b.archetype.damageStyle})`,
        );
      }
    }
  }

  // Verify item-granted Ancestral Bond increases projected Totem DPS when not allocated on tree
  let testedTotemStatBoost = false;
  for (let i = 0; i < 20; i++) {
    const tb = await generateBuild(data, baseOptions({
      seed: `totem-item-stat-${i}`,
      damageStyle: 'totem',
      economy: 'trade',
    }));
    const boots = tb.gear.items.find((it) => it.slot === 'Boots');
    if (boots && !tb.tree.summary.keystones.includes('Ancestral Bond') && !boots.explicits.includes('Ancestral Bond')) {
      const withAncestralBoots = {
        ...tb.gear,
        items: tb.gear.items.map((it) =>
          it.id === boots.id ? { ...it, explicits: [...it.explicits, 'Ancestral Bond'] } : it,
        ),
      };
      const baseOff = computeProjectedOffense(data, tb.archetype, tb.tree, tb.skills, tb.gear);
      const itemKsOff = computeProjectedOffense(data, tb.archetype, tb.tree, tb.skills, withAncestralBoots);
      assert.ok(
        itemKsOff.totalDps > baseOff.totalDps,
        `Expected item-granted Ancestral Bond to increase totem DPS (${baseOff.totalDps} -> ${itemKsOff.totalDps})`,
      );
      testedTotemStatBoost = true;
      break;
    }
  }
  assert.ok(testedTotemStatBoost, 'Expected to find a totem build without tree Ancestral Bond to verify item keystone DPS scaling');
});

test('getPoeWikiGemUrl and getPoeWikiItemUrl format PoE Wiki URLs for skills and items', () => {
  assert.equal(
    getPoeWikiGemUrl({ name: 'Lightning Tendrils', support: false }),
    'https://www.poewiki.net/wiki/Lightning_Tendrils',
  );
  assert.equal(
    getPoeWikiGemUrl({ name: 'Summon Raging Spirit of Enormity', support: false }),
    'https://www.poewiki.net/wiki/Summon_Raging_Spirit_of_Enormity',
  );
  assert.equal(
    getPoeWikiGemUrl({ name: 'Spell Echo', support: true }),
    'https://www.poewiki.net/wiki/Spell_Echo_Support',
  );
  assert.equal(
    getPoeWikiGemUrl({ name: 'Barrage Support', support: true }),
    'https://www.poewiki.net/wiki/Barrage_Support',
  );
  assert.equal(
    getPoeWikiGemUrl({ name: 'Multiple Projectiles', support: true }),
    'https://www.poewiki.net/wiki/Lesser_Multiple_Projectiles_Support',
  );
  assert.equal(
    getPoeWikiItemUrl({ rarity: 'UNIQUE', name: 'Dawnstrider', baseName: 'Vaal Greaves' }),
    'https://www.poewiki.net/wiki/Dawnstrider',
  );
  assert.equal(
    getPoeWikiItemUrl({ rarity: 'RARE', name: 'Havoc Pact', baseName: 'Convoking Wand' }),
    'https://www.poewiki.net/wiki/Convoking_Wand',
  );
  assert.equal(
    getPoeWikiItemUrl({ rarity: 'RARE', name: 'Pain Spiral', baseName: 'Two-Stone Ring (Fire/Cold)' }),
    'https://www.poewiki.net/wiki/Two-Stone_Ring',
  );
  assert.equal(
    getPoeWikiItemUrl({ rarity: 'MAGIC', name: 'Ample Jade Flask of the Curlew', baseName: 'Jade Flask' }),
    'https://www.poewiki.net/wiki/Jade_Flask',
  );
});

test('CalcConfig toggles (unbuffed, flasks, guard skills, charges, conditions) scale projected DPS, Max Hits, and PoB XML', async () => {
  const b = await generateBuild(data, baseOptions({
    seed: 'calcs-test-1',
    economy: 'trade',
  }));

  const std = await recomputeBuildWithCalcConfig(data, b, DEFAULT_CALC_CONFIG);
  assert.equal(std.offense.totalDps, b.offense.totalDps);
  assert.equal(std.defenses.physMaxHit, b.defenses.physMaxHit);
  assert.equal(std.defenses.eleMaxHit, b.defenses.eleMaxHit);

  const unbuffed = await recomputeBuildWithCalcConfig(data, b, UNBUFFED_CALC_CONFIG);
  assert.ok(unbuffed.offense.totalDps < std.offense.totalDps, 'Unbuffed DPS should be lower than Standard Combat DPS');

  const burst = await recomputeBuildWithCalcConfig(data, b, FULL_BURST_CALC_CONFIG);
  assert.ok(burst.offense.totalDps > std.offense.totalDps, 'Full Burst DPS should exceed Standard Combat DPS');
  assert.ok(burst.defenses.physMaxHit > unbuffed.defenses.physMaxHit, 'Full Burst physMaxHit should exceed Unbuffed');
  assert.ok(burst.defenses.eleMaxHit > unbuffed.defenses.eleMaxHit, 'Full Burst eleMaxHit should exceed Unbuffed');
  assert.ok(burst.xml.includes('<Input name="useEnduranceCharges" boolean="true"/>'));
  assert.ok(burst.xml.includes('<Input name="useFrenzyCharges" boolean="true"/>'));
  assert.ok(burst.xml.includes('<Input name="conditionKilledRecently" boolean="true"/>'));

  const withEnd = await recomputeBuildWithCalcConfig(data, unbuffed, { ...UNBUFFED_CALC_CONFIG, enduranceCharges: true });
  assert.ok(withEnd.defenses.physMaxHit > unbuffed.defenses.physMaxHit, 'Endurance charges should increase physMaxHit');
  assert.ok(withEnd.defenses.eleMaxHit > unbuffed.defenses.eleMaxHit, 'Endurance charges should increase eleMaxHit');

  const withGuard = await recomputeBuildWithCalcConfig(data, unbuffed, { ...UNBUFFED_CALC_CONFIG, guardSkillActive: true });
  assert.ok(withGuard.defenses.physMaxHit > unbuffed.defenses.physMaxHit, 'Guard skill active should increase physMaxHit');

  const withDefFlasks = await recomputeBuildWithCalcConfig(data, unbuffed, { ...UNBUFFED_CALC_CONFIG, defensiveFlasksActive: true });
  assert.ok(
    withDefFlasks.defenses.physMaxHit >= unbuffed.defenses.physMaxHit
      && withDefFlasks.defenses.eleMaxHit >= unbuffed.defenses.eleMaxHit,
  );
  assert.ok(
    withDefFlasks.defenses.armour > unbuffed.defenses.armour
      || withDefFlasks.defenses.evasion > unbuffed.defenses.evasion
      || withDefFlasks.defenses.spellSuppressPct > unbuffed.defenses.spellSuppressPct
      || withDefFlasks.defenses.physMaxHit > unbuffed.defenses.physMaxHit
      || withDefFlasks.defenses.eleMaxHit > unbuffed.defenses.eleMaxHit
      || (withDefFlasks.defenses.chaosMaxHit ?? 0) > (unbuffed.defenses.chaosMaxHit ?? 0),
    'Defensive flasks should increase at least one defensive stat',
  );

  // Explicit defensive flask check (Granite + Ruby/Sapphire/Topaz) verifies armour, physMaxHit, and eleMaxHit scaling
  const templateFlask = b.gear.items.find((it) => it.base.type === 'Flask');
  assert.ok(templateFlask, 'Build should have at least one flask');
  const synthItems = b.gear.items.filter((it) => it.base.type !== 'Flask');
  const makeFlask = (slot: string, baseName: string) => ({
    ...templateFlask,
    slot,
    baseName,
    name: baseName,
    explicits: baseName === 'Granite Flask' ? ['55% increased Armour during Effect'] : [],
  });
  const synthBuild = {
    ...b,
    gear: {
      ...b.gear,
      items: [
        ...synthItems,
        makeFlask('Flask 1', 'Granite Flask'),
        makeFlask('Flask 2', 'Ruby Flask'),
        makeFlask('Flask 3', 'Sapphire Flask'),
        makeFlask('Flask 4', 'Topaz Flask'),
      ],
    },
  };
  const synthUnbuffed = await recomputeBuildWithCalcConfig(data, synthBuild, UNBUFFED_CALC_CONFIG);
  const synthFlasks = await recomputeBuildWithCalcConfig(data, synthBuild, { ...UNBUFFED_CALC_CONFIG, defensiveFlasksActive: true });
  assert.ok(synthFlasks.defenses.armour > synthUnbuffed.defenses.armour, 'Granite Flask should increase armour');
  assert.ok(synthFlasks.defenses.physMaxHit > synthUnbuffed.defenses.physMaxHit, 'Granite Flask should increase physMaxHit');
  assert.ok(synthFlasks.defenses.eleMaxHit > synthUnbuffed.defenses.eleMaxHit, 'Ruby/Sapphire/Topaz Flasks should increase eleMaxHit');

  const withFrenzy = await recomputeBuildWithCalcConfig(data, unbuffed, { ...UNBUFFED_CALC_CONFIG, frenzyCharges: true });
  assert.ok(withFrenzy.offense.totalDps > unbuffed.offense.totalDps, 'Frenzy charges should increase DPS');
});

test('rare gear and jewel mods strictly match equipped weapon, handedness, shield, element, and body armour', async () => {
  let bowBuild: Awaited<ReturnType<typeof generateBuild>> | undefined;
  let twoHandMeleeBuild: Awaited<ReturnType<typeof generateBuild>> | undefined;
  let shieldBuild: Awaited<ReturnType<typeof generateBuild>> | undefined;

  for (let i = 0; i < 36; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `gear-relevance-${i}`,
      economy: i % 2 === 0 ? 'trade' : 'ssf',
      damageStyle: i < 12 ? 'attack' : 'random',
    }));
    const gearCtx = deriveEquippedGearContext(b.archetype, b.gear.items);
    if (gearCtx.hasBow && !bowBuild) bowBuild = b;
    if (gearCtx.isTwoHandedMelee && !twoHandMeleeBuild) twoHandMeleeBuild = b;
    if (gearCtx.hasShield && b.archetype.damageStyle === 'attack' && !shieldBuild) shieldBuild = b;

    for (const it of b.gear.items) {
      if (it.rarity !== 'RARE' || it.base.weapon || it.base.type === 'Flask' || it.base.subType === 'Cluster') continue;
      for (const line of [...it.implicits, ...it.explicits]) {
        const tl = line.toLowerCase();
        if (gearCtx.isTwoHanded) {
          assert.ok(!/\bwith one handed\b/.test(tl), `Two-handed build ${b.archetype.title} rolled 1H mod "${line}" on ${it.name}`);
        }
        if (!gearCtx.isTwoHandedMelee) {
          assert.ok(!/\bwith two handed melee\b/.test(tl), `Non-2H-melee build ${b.archetype.title} rolled 2H melee mod "${line}" on ${it.name}`);
        }
        if (!gearCtx.isTwoHanded) {
          assert.ok(!/\bwith two handed weapons\b/.test(tl), `One-handed build ${b.archetype.title} rolled 2H mod "${line}" on ${it.name}`);
        }
        if (!gearCtx.isDualWield) {
          assert.ok(!/\bwhile dual wielding\b/.test(tl), `Non-DW build ${b.archetype.title} rolled DW mod "${line}" on ${it.name}`);
        }
        if (!gearCtx.hasShield) {
          assert.ok(!/\bwhile holding a shield|from equipped shield\b/.test(tl), `Non-shield build ${b.archetype.title} rolled shield mod "${line}" on ${it.name}`);
        }
        if (!gearCtx.hasBow) {
          assert.ok(!/\bwith bows?\b|\bwith bow skills\b/.test(tl), `Non-bow build ${b.archetype.title} rolled bow mod "${line}" on ${it.name}`);
        }
        if (!gearCtx.hasStaff) {
          assert.ok(!/\bwith staves\b|\bwhile wielding a staff\b/.test(tl), `Non-staff build ${b.archetype.title} rolled staff mod "${line}" on ${it.name}`);
        }
        if (/energy shield from equipped body armour/.test(tl)) {
          assert.ok(
            gearCtx.bodyHasEs && b.archetype.defenseStyle !== 'life',
            `Build ${b.archetype.title} (${b.archetype.defenseStyle}) rolled Body ES jewel mod without ES Body Armour`,
          );
        }
        if (it.jewelNodeId) {
          const mEle = /\bwith (fire|cold|lightning|chaos|physical) skills\b/.exec(tl);
          if (mEle && b.archetype.damageStyle !== 'minion') {
            assert.ok(
              b.archetype.elements.includes(mEle[1] as typeof b.archetype.elements[number]),
              `Jewel rolled mismatched element mod "${line}" for ${b.archetype.title} (${b.archetype.elements.join(',')})`,
            );
          }
        }
      }
    }
  }

  assert.ok(bowBuild, 'Expected to generate a Bow build');
  assert.ok(twoHandMeleeBuild, 'Expected to generate a Two-Handed Melee build');
  assert.ok(shieldBuild, 'Expected to generate a 1H+Shield attack build');

  // Verify stats.ts credits generic Two Handed damage mods for Bows while ignoring 1H and 2H Melee mods
  const bowJewel = bowBuild.gear.items.find((it) => it.jewelNodeId);
  assert.ok(bowJewel, 'Bow build should have at least one socketed jewel');
  const withMod = (modLine: string) => ({
    ...bowBuild!.gear,
    items: bowBuild!.gear.items.map((it) =>
      it.id === bowJewel!.id ? { ...it, explicits: [...it.explicits, modLine] } : it,
    ),
  });
  const baseBowOff = computeProjectedOffense(data, bowBuild.archetype, bowBuild.tree, bowBuild.skills, bowBuild.gear);
  const twoHandBowOff = computeProjectedOffense(data, bowBuild.archetype, bowBuild.tree, bowBuild.skills, withMod('14% increased Damage with Two Handed Weapons'));
  const oneHandBowOff = computeProjectedOffense(data, bowBuild.archetype, bowBuild.tree, bowBuild.skills, withMod('14% increased Damage with One Handed Weapons'));
  const twoHandMeleeBowOff = computeProjectedOffense(data, bowBuild.archetype, bowBuild.tree, bowBuild.skills, withMod('14% increased Damage with Two Handed Melee Weapons'));

  assert.equal(twoHandBowOff.incDamagePct, baseBowOff.incDamagePct + 14);
  assert.equal(oneHandBowOff.incDamagePct, baseBowOff.incDamagePct);
  assert.equal(twoHandMeleeBowOff.incDamagePct, baseBowOff.incDamagePct);
});

test('late-game 2H weapons have 6 sockets and unique socket oddities reconcile skill groups and items', async () => {
  assert.equal(getBaseSocketCap('Bow', 92), 6);
  assert.equal(getBaseSocketCap('Staff', 92), 6);
  assert.equal(getBaseSocketCap('Two Handed Sword', 92), 6);
  assert.equal(getBaseSocketCap('Bow', 35), 4);
  assert.equal(getBaseSocketCap('Shield', 92), 3);
  assert.equal(getBaseSocketCap('Quiver', 92), 0);

  let twoHandBuild: Awaited<ReturnType<typeof generateBuild>> | undefined;
  let bowBuild: Awaited<ReturnType<typeof generateBuild>> | undefined;
  for (let i = 0; i < 36 && (!twoHandBuild || !bowBuild); i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `sock-2h-${i}`,
      economy: 'trade',
      damageStyle: 'attack',
    }));
    const w1 = b.gear.items.find((it) => it.slot === 'Weapon 1');
    if (!w1) continue;
    const spec = getItemSocketSpec(w1.base, [...w1.implicits, ...w1.explicits], b.archetype.options.level, w1.rarity === 'UNIQUE' ? w1.name : undefined);
    if (b.archetype.weaponSetup === 'bow_quiver' && !bowBuild) bowBuild = b;
    if ((b.archetype.weaponSetup === 'two_hand' || b.archetype.weaponSetup === 'bow_quiver' || b.archetype.weaponSetup === 'staff') && spec.maxGemSockets === 6) {
      assert.ok(w1.sockets, `Late-game 2H weapon ${w1.name} should have sockets`);
      const gemSocketCount = w1.sockets.split(/[\s-]+/).filter((t) => t !== 'A').length;
      assert.equal(gemSocketCount, 6, `Late-game 2H weapon ${w1.name} should have 6 gem sockets, got "${w1.sockets}"`);
      if (!twoHandBuild) twoHandBuild = b;
    }
  }
  assert.ok(twoHandBuild && bowBuild, 'Expected 2H and Bow builds at level 92');

  const makeUniqueSlotItem = (uniqueName: string, slot: string, id: number): GeneratedItem => {
    const u = data.uniques.find((x) => x.name === uniqueName);
    assert.ok(u, `Unique "${uniqueName}" should exist in uniques.json`);
    const base = data.bases[u!.base]
      ?? Object.values(data.bases).find((b) => b.type === u!.type)!;
    const baseName = data.bases[u!.base] ? u!.base : (Object.entries(data.bases).find(([, b]) => b === base)?.[0] ?? u!.base);
    const { implicits: rawImp, explicits: rawExp } = getUniqueActiveVariantLines(u!);
    const cleanMod = (l: string) => l.replace(/\{[^}]+\}/g, '').replace(/\((-?\d+)-(-?\d+)\)/g, '$1').trim();
    const implicits = rawImp.map(cleanMod);
    const explicits = rawExp.map(cleanMod);
    return {
      id,
      slot,
      rarity: 'UNIQUE',
      name: u!.name,
      baseName,
      base,
      itemLevel: 85,
      quality: 20,
      implicits,
      prefixes: [],
      suffixes: [],
      explicits,
      rawText: `Rarity: UNIQUE\n${u!.name}\n${baseName}\nImplicits: ${implicits.length}\n${[...implicits, ...explicits].join('\n')}`,
    };
  };

  // 1) Kaom's Heart (0S Chest) + Kaom's Roots (0S Boots) + Crest of Desire (1S Helmet) on a 6S-bow build
  const swapGearItems = twoHandBuild.gear.items.map((it) => {
    if (it.slot === 'Body Armour') return makeUniqueSlotItem("Kaom's Heart", 'Body Armour', it.id);
    if (it.slot === 'Boots') return makeUniqueSlotItem("Kaom's Roots", 'Boots', it.id);
    if (it.slot === 'Helmet') return makeUniqueSlotItem('Crest of Desire', 'Helmet', it.id);
    return it;
  });
  const kaomRes = reconcileSkillsWithGear(data, twoHandBuild.archetype, twoHandBuild.skills, {
    ...twoHandBuild.gear,
    items: swapGearItems,
  });
  const kaomBody = kaomRes.gear.items.find((it) => it.slot === 'Body Armour')!;
  const kaomBoots = kaomRes.gear.items.find((it) => it.slot === 'Boots')!;
  const crestHelm = kaomRes.gear.items.find((it) => it.slot === 'Helmet')!;
  const kaomW1 = kaomRes.gear.items.find((it) => it.slot === 'Weapon 1')!;
  const mainGrpAfterKaom = kaomRes.skills.groups.find((g) => g.includeInFullDps)!;

  assert.equal(kaomBody.sockets, undefined);
  assert.equal(kaomRes.skills.slotSockets['Body Armour'], undefined);
  assert.equal(kaomBoots.sockets, undefined);
  assert.equal(kaomRes.skills.slotSockets['Boots'], undefined);
  assert.equal(mainGrpAfterKaom.slot, 'Weapon 1', "Kaom's Heart should relocate 6L main skill to 6S 2H Weapon 1");
  assert.equal(kaomW1.sockets, kaomRes.skills.slotSockets['Weapon 1']);
  assert.equal(crestHelm.sockets, kaomRes.skills.slotSockets['Helmet']);
  const helmGroupGems = kaomRes.skills.groups.filter((g) => g.slot === 'Helmet').reduce((s, g) => s + g.gems.length, 0);
  assert.ok(helmGroupGems <= 1, `Crest of Desire (1S) must hold at most 1 gem, got ${helmGroupGems}`);

  // 2) Maloney's Mechanism (3S Quiver) & Ornate Quiver (1S Quiver)
  const maloneyGearItems = bowBuild.gear.items.map((it) =>
    it.slot === 'Weapon 2' ? makeUniqueSlotItem("Maloney's Mechanism", 'Weapon 2', it.id) : it,
  );
  const maloneyRes = reconcileSkillsWithGear(data, bowBuild.archetype, bowBuild.skills, {
    ...bowBuild.gear,
    items: maloneyGearItems,
  });
  const maloneyW2 = maloneyRes.gear.items.find((it) => it.slot === 'Weapon 2')!;
  assert.equal(maloneyW2.sockets, maloneyRes.skills.slotSockets['Weapon 2']);
  assert.equal(maloneyW2.sockets?.split(/[\s-]+/).length, 3, "Maloney's Mechanism should have 3 gem sockets");
  assert.ok(maloneyRes.skills.groups.some((g) => g.slot === 'Weapon 2'), "Maloney's Mechanism should be populated with a skill group");

  const ornateBase = data.bases['Ornate Quiver'];
  assert.ok(ornateBase && ornateBase.type === 'Quiver', 'Ornate Quiver base should exist');
  const ornateGearItems = bowBuild.gear.items.map((it) =>
    it.slot === 'Weapon 2'
      ? {
          ...it,
          rarity: 'RARE' as const,
          name: 'Test Ornate Quiver',
          baseName: 'Ornate Quiver',
          base: ornateBase!,
          implicits: ornateBase!.implicit ? ornateBase!.implicit.split('\n').filter(Boolean) : [],
          explicits: ['+60 to maximum Life'],
        }
      : it,
  );
  const ornateRes = reconcileSkillsWithGear(data, bowBuild.archetype, bowBuild.skills, {
    ...bowBuild.gear,
    items: ornateGearItems,
  });
  const ornateW2 = ornateRes.gear.items.find((it) => it.slot === 'Weapon 2')!;
  assert.equal(ornateW2.sockets, ornateRes.skills.slotSockets['Weapon 2']);
  assert.equal(ornateW2.sockets?.split(/[\s-]+/).length, 1, 'Ornate Quiver should have 1 gem socket');
  assert.ok(ornateRes.skills.groups.some((g) => g.slot === 'Weapon 2'), 'Ornate Quiver 1S should receive a utility gem');

  // 3) Abyssal-socket items (Shroud of the Lightless & Wraithlord)
  const abyssGearItems = twoHandBuild.gear.items.map((it) => {
    if (it.slot === 'Body Armour') return makeUniqueSlotItem('Shroud of the Lightless', 'Body Armour', it.id);
    if (it.slot === 'Helmet') return makeUniqueSlotItem('Wraithlord', 'Helmet', it.id);
    return it;
  });
  const abyssRes = reconcileSkillsWithGear(data, twoHandBuild.archetype, twoHandBuild.skills, {
    ...twoHandBuild.gear,
    items: abyssGearItems,
  });
  const shroud = abyssRes.gear.items.find((it) => it.slot === 'Body Armour')!;
  const wraith = abyssRes.gear.items.find((it) => it.slot === 'Helmet')!;
  assert.equal(shroud.sockets, abyssRes.skills.slotSockets['Body Armour']);
  assert.ok(shroud.sockets?.includes('A'), `Shroud of the Lightless should preserve Abyssal socket token, got "${shroud.sockets}"`);
  assert.equal(wraith.sockets, 'A A A A');
  assert.equal(abyssRes.skills.slotSockets['Helmet'], 'A A A A');
  assert.ok(abyssRes.skills.groups.every((g) => g.slot !== 'Helmet'), '0 gem socket Wraithlord must not hold skill gems');
});

test('dual-role skills (Righteous Fire, Smite, Flame Wall) act as main skills or synergy buffs without self-buffing', async () => {
  // 1) Righteous Fire is selectable as a main skill and never pairs with ES/CI
  let rfArch: ReturnType<typeof pickArchetype> | undefined;
  for (let i = 0; i < 400; i++) {
    const seed = `rf-main-${i}`;
    const candidate = pickArchetype(data, baseOptions({
      seed,
      classId: 5, // Templar
      damageStyle: 'dot',
      defenseStyle: 'random',
    }), new Rng(seed));
    if (candidate.mainSkill.name.startsWith('Righteous Fire')) {
      rfArch = candidate;
      break;
    }
  }
  assert.ok(rfArch, 'Expected Righteous Fire to be selectable as a main skill');
  assert.notEqual(rfArch.defenseStyle, 'es', 'Righteous Fire main build must never roll ES defense style');
  assert.equal(isKeystoneNameAllowed('Chaos Inoculation', rfArch, 60), false, 'Righteous Fire main build must forbid Chaos Inoculation');

  const rfBuild = await generateBuild(data, rfArch.options);
  const rfOnlySkills = { ...rfBuild.skills, groups: [rfBuild.skills.groups[0]] };
  const rfNoTemp = computeProjectedOffense(data, rfBuild.archetype, rfBuild.tree, rfOnlySkills, rfBuild.gear, { ...DEFAULT_CALC_CONFIG, useTemporaryBuffs: false });
  const rfWithTemp = computeProjectedOffense(data, rfBuild.archetype, rfBuild.tree, rfOnlySkills, rfBuild.gear, { ...DEFAULT_CALC_CONFIG, useTemporaryBuffs: true });
  assert.equal(rfWithTemp.totalDps, rfNoTemp.totalDps, 'Righteous Fire must not self-buff when it is the main skill');

  // 2) Righteous Fire boosts a non-ES spell main skill when socketed as a buff
  let spellBuild: Awaited<ReturnType<typeof generateBuild>> | undefined;
  for (let i = 0; i < 20; i++) {
    const b = await generateBuild(data, baseOptions({ seed: `rf-buff-${i}`, damageStyle: 'spell', defenseStyle: 'life' }));
    if (!b.archetype.mainSkill.name.startsWith('Righteous Fire')) {
      spellBuild = b;
      break;
    }
  }
  assert.ok(spellBuild);
  const rfGem = data.gems.find((g) => g.name === 'Righteous Fire' && !g.support)!;
  const spellWithRfBuff = {
    ...spellBuild.skills,
    groups: [
      spellBuild.skills.groups[0],
      { label: 'Synergy Buff', slot: 'Weapon 2', enabled: true, includeInFullDps: false, gems: [{ gem: rfGem, level: 20, quality: 20, enabled: true }] },
    ],
  };
  const spellOffOff = computeProjectedOffense(data, spellBuild.archetype, spellBuild.tree, spellWithRfBuff, spellBuild.gear, { ...DEFAULT_CALC_CONFIG, useTemporaryBuffs: false });
  const spellOffOn = computeProjectedOffense(data, spellBuild.archetype, spellBuild.tree, spellWithRfBuff, spellBuild.gear, { ...DEFAULT_CALC_CONFIG, useTemporaryBuffs: true });
  assert.ok(spellOffOn.totalDps > spellOffOff.totalDps, 'Righteous Fire buff should increase non-ES spell DPS when temporary buffs are active');

  // 3) Smite boosts an attack build & Flame Wall boosts a bow/projectile build as synergy buffs
  const atkBuild = await generateBuild(data, baseOptions({ seed: 'smite-buff-1', damageStyle: 'attack', defenseStyle: 'life' }));
  const smiteGem = data.gems.find((g) => g.name === 'Smite' && !g.support)!;
  const atkWithSmite = {
    ...atkBuild.skills,
    groups: [
      atkBuild.skills.groups[0],
      { label: 'Synergy Buff', slot: 'Weapon 2', enabled: true, includeInFullDps: false, gems: [{ gem: smiteGem, level: 20, quality: 20, enabled: true }] },
    ],
  };
  const atkOffOff = computeProjectedOffense(data, atkBuild.archetype, atkBuild.tree, atkWithSmite, atkBuild.gear, { ...DEFAULT_CALC_CONFIG, useTemporaryBuffs: false });
  const atkOffOn = computeProjectedOffense(data, atkBuild.archetype, atkBuild.tree, atkWithSmite, atkBuild.gear, { ...DEFAULT_CALC_CONFIG, useTemporaryBuffs: true });
  assert.ok(atkOffOn.totalDps > atkOffOff.totalDps, 'Smite buff should increase attack DPS when temporary buffs are active');

  let projBuild: Awaited<ReturnType<typeof generateBuild>> | undefined;
  for (let i = 0; i < 20; i++) {
    const b = await generateBuild(data, baseOptions({ seed: `fw-proj-${i}`, classId: 2, damageStyle: 'attack', defenseStyle: 'life' }));
    if (deriveEquippedGearContext(b.archetype, b.gear.items).isProjectileSkill) {
      projBuild = b;
      break;
    }
  }
  assert.ok(projBuild, 'Expected a projectile attack build');
  const fwGem = data.gems.find((g) => g.name === 'Flame Wall' && !g.support)!;
  const projWithFw = {
    ...projBuild.skills,
    groups: [
      projBuild.skills.groups[0],
      { label: 'Synergy Buff', slot: 'Weapon 1', enabled: true, includeInFullDps: false, gems: [{ gem: fwGem, level: 20, quality: 20, enabled: true }] },
    ],
  };
  const projOffOff = computeProjectedOffense(data, projBuild.archetype, projBuild.tree, projWithFw, projBuild.gear, { ...DEFAULT_CALC_CONFIG, useTemporaryBuffs: false });
  const projOffOn = computeProjectedOffense(data, projBuild.archetype, projBuild.tree, projWithFw, projBuild.gear, { ...DEFAULT_CALC_CONFIG, useTemporaryBuffs: true });
  assert.ok(projOffOn.totalDps > projOffOff.totalDps, 'Flame Wall buff should increase projectile DPS when temporary buffs are active');
});

test('Abyssal sockets on belts and gear generate matched Abyss Jewels, export to PoB XML, and sync on rerolls', async () => {
  assert.ok(Array.isArray(data.mods.abyssJewel) && data.mods.abyssJewel.length > 500, 'Expected ModJewelAbyss.lua mods extracted into data.mods.abyssJewel');
  assert.ok(ABYSSAL_CAPABLE_SLOTS.has('Belt') && ABYSSAL_CAPABLE_SLOTS.has('Body Armour'));

  // 1) Find generated builds that rolled Stygian Vise or another Abyssal-socketed item
  let stygianBuild: Awaited<ReturnType<typeof generateBuild>> | undefined;
  let allTestedAbyssCount = 0;
  for (let i = 0; i < 40; i++) {
    const b = await generateBuild(data, baseOptions({
      seed: `abyss-gear-${i}`,
      economy: 'trade',
    }));
    const belt = b.gear.items.find((it) => it.slot === 'Belt');
    const abyssJewels = b.gear.items.filter((it) => it.abyssalParentSlot !== undefined);
    allTestedAbyssCount += abyssJewels.length;
    if (belt && (belt.baseName === 'Stygian Vise' || (belt.sockets?.includes('A') ?? false)) && !stygianBuild) {
      stygianBuild = b;
    }

    const gearCtx = deriveEquippedGearContext(b.archetype, b.gear.items);
    for (const aj of abyssJewels) {
      assert.equal(aj.base.subType, 'Abyss');
      assert.equal(b.gear.slotMap[aj.slot], aj.id);
      assert.equal(aj.slot, `${aj.abyssalParentSlot} Abyssal Socket ${aj.abyssalSocketIndex}`);
      assert.ok(b.xml.includes(`<Slot name="${aj.slot}" itemId="${aj.id}"/>`), `XML should map ${aj.slot}`);
      for (const line of aj.explicits) {
        const tl = line.toLowerCase();
        if (!gearCtx.hasBow) assert.ok(!/\bto bow attacks\b|\bwith bows?\b/.test(tl), `Non-bow build rolled bow abyss mod "${line}"`);
        if (!gearCtx.isTwoHandedMelee) assert.ok(!/\btwo handed melee\b/.test(tl), `Non-2H-melee build rolled 2H melee abyss mod "${line}"`);
        if (gearCtx.isTwoHanded) assert.ok(!/\bone handed\b/.test(tl), `2H build rolled 1H abyss mod "${line}"`);
      }
    }
  }
  assert.ok(allTestedAbyssCount > 0, 'Expected trade builds across seeds to roll Abyssal-socketed gear');
  assert.ok(stygianBuild, 'Expected to find a Stygian Vise / Abyssal Belt build');

  const beltAbyss = stygianBuild.gear.items.find((it) => it.abyssalParentSlot === 'Belt');
  assert.ok(beltAbyss, 'Stygian/Darkness belt should have an Abyssal jewel in Belt Abyssal Socket 1');

  // 2) Rerolling the Abyss Jewel itself preserves parent slot, slotMap key, and changes its mods
  const rerolledAbyss = await rerollBuildItem(data, stygianBuild, beltAbyss.id, 'abyss-jewel-reroll-1');
  const nextBeltAbyss = rerolledAbyss.gear.items.find((it) => it.id === beltAbyss.id);
  assert.ok(nextBeltAbyss);
  assert.equal(nextBeltAbyss.abyssalParentSlot, 'Belt');
  assert.equal(nextBeltAbyss.slot, beltAbyss.slot);
  assert.equal(rerolledAbyss.gear.slotMap[beltAbyss.slot], beltAbyss.id);

  // 3) Switching parent Belt between Darkness Enthroned (2A) and Leather Belt (0A) dynamically adds/removes Abyss jewels
  const belt = stygianBuild.gear.items.find((it) => it.slot === 'Belt')!;
  const darknessU = data.uniques.find((u) => u.name === 'Darkness Enthroned')!;
  const stygianBase = data.bases['Stygian Vise'];
  const leatherBase = data.bases['Leather Belt'];
  const { implicits: deImp, explicits: deExp } = getUniqueActiveVariantLines(darknessU);
  const cleanDeImp = deImp.map((l) => l.replace(/\{[^}]+\}/g, '').replace(/\((-?\d+)-(-?\d+)\)/g, '$1'));
  const cleanDeExp = deExp.map((l) => l.replace(/\{[^}]+\}/g, '').replace(/\((-?\d+)-(-?\d+)\)/g, '$1'));

  const darknessBelt: GeneratedItem = {
    id: belt.id,
    slot: 'Belt',
    rarity: 'UNIQUE',
    name: 'Darkness Enthroned',
    baseName: 'Stygian Vise',
    base: stygianBase,
    itemLevel: 85,
    sockets: 'A A',
    implicits: cleanDeImp,
    explicits: cleanDeExp,
    prefixes: [],
    suffixes: [],
    rawText: `Rarity: UNIQUE\nDarkness Enthroned\nStygian Vise\nSockets: A A\nImplicits: ${cleanDeImp.length}\n${[...cleanDeImp, ...cleanDeExp].join('\n')}`,
  };
  const added2Gear = rerollGearItem(
    data,
    stygianBuild.archetype,
    stygianBuild.tree,
    stygianBuild.skills,
    stygianBuild.gear,
    belt.id,
    new Rng('darkness-swap-1'),
    darknessBelt,
  );
  const beltSockets2 = added2Gear.items.filter((it) => it.abyssalParentSlot === 'Belt');
  assert.equal(beltSockets2.length, 2, 'Darkness Enthroned should synchronize 2 Belt Abyssal jewels');
  assert.equal(added2Gear.slotMap['Belt Abyssal Socket 1'], beltSockets2[0].id);
  assert.equal(added2Gear.slotMap['Belt Abyssal Socket 2'], beltSockets2[1].id);

  // Verify Darkness Enthroned (100% increased Effect) scales Life & Attack Flat Damage from socketed Abyss jewels
  const ghastlyBase = data.bases['Murderous Eye Jewel'];
  const scaledTestItems = added2Gear.items.map((it) => {
    if (it.id === beltSockets2[0].id) {
      return { ...it, baseName: 'Murderous Eye Jewel', base: ghastlyBase, explicits: ['+40 to maximum Life', '+40 to maximum Energy Shield'] };
    }
    if (it.id === beltSockets2[1].id) {
      return { ...it, explicits: [] };
    }
    return it;
  });
  const unscaledBeltGear = {
    ...added2Gear,
    items: scaledTestItems.map((it) => (it.id === belt.id ? { ...it, explicits: ['Has 1 Abyssal Socket'] } : it)),
  };
  const defNoScale = computeProjectedDefenses(data, stygianBuild.archetype, stygianBuild.tree, stygianBuild.skills, unscaledBeltGear);
  const defScaled = computeProjectedDefenses(data, stygianBuild.archetype, stygianBuild.tree, stygianBuild.skills, {
    ...added2Gear,
    items: scaledTestItems,
  });
  const poolNoScale = defNoScale.maxLife + defNoScale.maxEs;
  const poolScaled = defScaled.maxLife + defScaled.maxEs;
  assert.ok(poolScaled > poolNoScale, `Darkness Enthroned should boost socketed Abyss jewel pool (${poolNoScale} -> ${poolScaled})`);

  const leatherBelt: GeneratedItem = {
    id: belt.id,
    slot: 'Belt',
    rarity: 'RARE',
    name: 'Test Leather Belt',
    baseName: 'Leather Belt',
    base: leatherBase,
    itemLevel: 85,
    implicits: ['+35 to maximum Life'],
    explicits: ['+80 to maximum Life'],
    prefixes: [],
    suffixes: [],
    rawText: 'Rarity: RARE\nTest Leather Belt\nLeather Belt\nImplicits: 1\n+35 to maximum Life\n+80 to maximum Life',
  };
  const removedGear = rerollGearItem(
    data,
    stygianBuild.archetype,
    stygianBuild.tree,
    stygianBuild.skills,
    added2Gear,
    belt.id,
    new Rng('leather-swap-1'),
    leatherBelt,
  );
  assert.equal(removedGear.items.filter((it) => it.abyssalParentSlot === 'Belt').length, 0, 'Switching to Leather Belt should remove Belt Abyssal jewels');
  assert.equal(removedGear.slotMap['Belt Abyssal Socket 1'], undefined);
  assert.equal(removedGear.slotMap['Belt Abyssal Socket 2'], undefined);
});

test('rerollBuildTree rerolls only the passive tree while preserving archetype, skills, equipment, flasks, and Abyss jewels', async () => {
  const orig = await generateBuild(data, baseOptions({
    seed: 'tree-reroll-test-1',
    economy: 'trade',
    leagueMode: 'softcore',
  }));
  const next = await rerollBuildTree(data, orig, 'tree-reroll-test-1|tree|reroll-1');

  assert.notEqual(next.tree.nodes.join(','), orig.tree.nodes.join(','), 'rerollBuildTree should yield a different passive tree');
  assert.ok(
    isTreeConnected(next.tree, orig.archetype.classData.id, orig.archetype.ascendancy.id),
    'Rerolled passive tree must remain connected',
  );
  assert.ok(next.tree.pointsUsed <= next.tree.pointsBudget, 'Rerolled tree must stay within passive point budget');

  // Archetype, skills, and non-tree items (equipment, flasks, Abyss jewels) remain identical
  assert.equal(next.archetype.title, orig.archetype.title);
  assert.deepEqual(next.skills, orig.skills);
  assert.deepEqual(next.gear.slotMap, orig.gear.slotMap);

  const nonTreeOrig = orig.gear.items.filter((it) => it.jewelNodeId === undefined);
  const nonTreeNext = next.gear.items.filter((it) => it.jewelNodeId === undefined);
  assert.equal(nonTreeNext.length, nonTreeOrig.length);
  for (let i = 0; i < nonTreeOrig.length; i++) {
    assert.deepEqual(nonTreeNext[i], nonTreeOrig[i]);
  }

  // Jewel map aligns 1:1 with new tree jewel sockets
  for (const sockId of next.tree.jewelSockets) {
    const itemId = next.gear.jewelMap[sockId];
    assert.ok(itemId !== undefined, `Expected jewelMap entry for rerolled socket ${sockId}`);
    const jItem = next.gear.items.find((it) => it.id === itemId);
    assert.ok(jItem && jItem.jewelNodeId === sockId);
  }
  assert.equal(Object.keys(next.gear.jewelMap).length, next.tree.jewelSockets.length);

  // Attribute requirements satisfied & PoB export updated
  assert.ok(next.gear.attributes.str >= next.gear.requiredAttributes.str);
  assert.ok(next.gear.attributes.dex >= next.gear.requiredAttributes.dex);
  assert.ok(next.gear.attributes.int >= next.gear.requiredAttributes.int);
  assert.notEqual(next.pobCode, orig.pobCode);
  assert.ok(next.xml.includes(`nodes="${next.tree.nodes.join(',')}"`));
});

test('saved builds persist item, support gem, and passive tree rerolls and replay identically on load', async () => {
  const mem = new Map<string, string>();
  const mockStorage: StorageLike = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => { mem.set(k, v); },
  };

  const orig = await generateBuild(data, baseOptions({
    seed: 'save-reroll-replay-1',
    economy: 'trade',
    leagueMode: 'softcore',
  }));
  const helmet = orig.gear.items.find((it) => it.slot === 'Helmet')!;
  const afterItem = await rerollBuildItem(data, orig, helmet.id, `${orig.archetype.options.seed}|item-${helmet.id}|reroll-1`);
  const supIdx = afterItem.skills.groups[0].gems.findIndex((g) => g.gem.support);
  assert.ok(supIdx >= 1);
  const afterSupport = await rerollBuildSupportGem(
    data,
    afterItem,
    0,
    supIdx,
    `${orig.archetype.options.seed}|sup-0-${supIdx}|reroll-1`,
  );
  const afterTree = await rerollBuildTree(data, afterSupport, `${orig.archetype.options.seed}|tree|reroll-1`);

  assert.equal(afterTree.rerolls?.length, 3);
  assert.notEqual(afterTree.pobCode, orig.pobCode);

  // Save the customized build and give it a custom name
  const saved = saveBuildToStorage(afterTree, data.tree.version, 'Customized Starter', mockStorage);
  assert.equal(saved.saved.rerolls?.length, 3);

  // Simulate generating another build, then loading from storage and replaying rerolls
  const [loadedEntry] = loadSavedBuilds(mockStorage);
  assert.equal(loadedEntry.rerolls?.length, 3);
  const replayed = await replayBuildRerolls(data, loadedEntry.options, loadedEntry.rerolls);

  assert.equal(replayed.pobCode, afterTree.pobCode);
  assert.equal(replayed.xml, afterTree.xml);
  assert.deepEqual(replayed.tree.nodes, afterTree.tree.nodes);
  assert.deepEqual(replayed.skills.groups, afterTree.skills.groups);
  assert.deepEqual(replayed.gear.items, afterTree.gear.items);
  assert.equal(replayed.offense.totalDps, afterTree.offense.totalDps);
  assert.equal(replayed.defenses.maxLife, afterTree.defenses.maxLife);

  // Legacy entries without rerolls still replay the base build cleanly
  const baseOnly = await replayBuildRerolls(data, loadedEntry.options, undefined);
  assert.equal(baseOnly.pobCode, orig.pobCode);

  // Updating the same saved build after another reroll preserves custom name and updates rerolls/summary
  const belt = afterTree.gear.items.find((it) => it.slot === 'Belt')!;
  const afterMoreReroll = await rerollBuildItem(data, afterTree, belt.id, `${orig.archetype.options.seed}|item-${belt.id}|reroll-1`);
  const updatedSave = saveBuildToStorage(afterMoreReroll, data.tree.version, undefined, mockStorage);
  assert.equal(updatedSave.updated, true);
  assert.equal(updatedSave.entries[0].name, 'Customized Starter');
  assert.equal(updatedSave.entries[0].rerolls?.length, 4);
  const [reloadedUpdated] = loadSavedBuilds(mockStorage);
  const replayedUpdated = await replayBuildRerolls(data, reloadedUpdated.options, reloadedUpdated.rerolls);
  assert.equal(replayedUpdated.pobCode, afterMoreReroll.pobCode);
});
