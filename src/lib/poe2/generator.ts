import { Rng } from '../rng.ts';
import { computePoe2RequiredAttributes, generatePoe2Gear, rerollPoe2GearItem, syncPoe2GearWithNewTree } from './items.ts';
import { buildPoe2PobXml, encodePobCode } from './pob-export.ts';
import { generatePoe2Skills, pickPoe2MainSkillAndWeapon, rerollPoe2SupportGem } from './skills.ts';
import {
  DEFAULT_POE2_CALC_CONFIG,
  computePoe2ProjectedDefenses,
  computePoe2ProjectedOffense,
} from './stats.ts';
import { generatePoe2PassiveTree, pickPoe2Archetype } from './tree.ts';
import type {
  Poe2BuildOptions,
  Poe2BuildTargets,
  Poe2CalcConfig,
  Poe2GameData,
  Poe2GeneratedBuild,
  Poe2RerollOp,
  Poe2TargetStatKey,
} from './types.ts';

export interface Poe2TargetStatDef {
  key: Poe2TargetStatKey;
  label: string;
  shortLabel: string;
  unit: '' | '%';
  min: number;
  max?: number;
  step: number;
  defaultValue: number;
  placeholder: string;
  getActual: (build: Pick<Poe2GeneratedBuild, 'defenseStyle' | 'defenses' | 'offense' | 'skills'>) => number;
}

export const POE2_TARGET_STAT_DEFS: readonly Poe2TargetStatDef[] = [
  {
    key: 'minHp',
    label: 'HP / ES Pool',
    shortLabel: 'Pool',
    unit: '',
    min: 100,
    step: 500,
    defaultValue: 4000,
    placeholder: '4000',
    getActual: (b) =>
      b.defenseStyle === 'es'
        ? b.defenses.maxEs
        : b.defenseStyle === 'hybrid'
          ? b.defenses.maxLife + b.defenses.maxEs
          : b.defenses.maxLife,
  },
  {
    key: 'minDps',
    label: 'Projected DPS',
    shortLabel: 'DPS',
    unit: '',
    min: 1000,
    step: 25000,
    defaultValue: 100000,
    placeholder: '100000',
    getActual: (b) => b.offense.totalDps,
  },
  {
    key: 'minPhysMaxHit',
    label: 'Phys Max Hit',
    shortLabel: 'Phys Hit',
    unit: '',
    min: 500,
    step: 2000,
    defaultValue: 10000,
    placeholder: '10000',
    getActual: (b) => b.defenses.physMaxHit,
  },
  {
    key: 'minEleMaxHit',
    label: 'Ele Max Hit',
    shortLabel: 'Ele Hit',
    unit: '',
    min: 1000,
    step: 4000,
    defaultValue: 20000,
    placeholder: '20000',
    getActual: (b) => b.defenses.eleMaxHit,
  },
  {
    key: 'minChaosMaxHit',
    label: 'Chaos Max Hit',
    shortLabel: 'Chaos Hit',
    unit: '',
    min: 500,
    step: 2000,
    defaultValue: 5000,
    placeholder: '5000',
    getActual: (b) => (b.defenses.chaosMaxHit === null ? Infinity : b.defenses.chaosMaxHit),
  },
  {
    key: 'minSpirit',
    label: 'Total Spirit',
    shortLabel: 'Spirit',
    unit: '',
    min: 100,
    step: 20,
    defaultValue: 140,
    placeholder: '140',
    getActual: (b) => b.skills.spiritBudget,
  },
  {
    key: 'minEvasion',
    label: 'Evasion Rating',
    shortLabel: 'Evasion',
    unit: '',
    min: 500,
    step: 1000,
    defaultValue: 5000,
    placeholder: '5000',
    getActual: (b) => b.defenses.evasion,
  },
  {
    key: 'minBlock',
    label: 'Block Chance',
    shortLabel: 'Block',
    unit: '%',
    min: 5,
    max: 75,
    step: 5,
    defaultValue: 35,
    placeholder: '35',
    getActual: (b) => b.defenses.blockChancePct,
  },
];

export function hasActivePoe2Targets(targets?: Poe2BuildTargets): boolean {
  if (!targets) return false;
  return POE2_TARGET_STAT_DEFS.some((d) => {
    const v = targets[d.key];
    return typeof v === 'number' && Number.isFinite(v) && v > 0;
  });
}

export function serializePoe2TargetsKey(targets?: Poe2BuildTargets): string {
  if (!targets) return '';
  const parts = POE2_TARGET_STAT_DEFS
    .filter((d) => typeof targets[d.key] === 'number' && Number.isFinite(targets[d.key]!) && targets[d.key]! > 0)
    .map((d) => `${d.key}=${Math.round(targets[d.key]!)}`);
  return parts.length ? `|t:${parts.join('&')}` : '';
}

export interface Poe2TargetEvalResult {
  active: boolean;
  metAll: boolean;
  metCount: number;
  totalCount: number;
  score: number;
  items: {
    key: Poe2TargetStatKey;
    label: string;
    shortLabel: string;
    unit: '' | '%';
    target: number;
    actual: number;
    met: boolean;
  }[];
}

export function evaluatePoe2BuildTargets(
  build: Pick<Poe2GeneratedBuild, 'options' | 'defenseStyle' | 'defenses' | 'offense' | 'skills'>,
): Poe2TargetEvalResult {
  const targets = build.options.targets;
  const items: Poe2TargetEvalResult['items'] = [];
  let score = 0;
  let metCount = 0;

  for (const def of POE2_TARGET_STAT_DEFS) {
    const tgt = targets?.[def.key];
    if (typeof tgt !== 'number' || !Number.isFinite(tgt) || tgt <= 0) continue;
    const actual = def.getActual(build);
    const met = actual >= tgt;
    if (met) metCount += 1;
    const ratio = Number.isFinite(actual) ? Math.min(1.05, actual / tgt) : 1.05;
    score += ratio;
    items.push({
      key: def.key,
      label: def.label,
      shortLabel: def.shortLabel,
      unit: def.unit,
      target: tgt,
      actual,
      met,
    });
  }

  return {
    active: items.length > 0,
    metAll: items.length > 0 && metCount === items.length,
    metCount,
    totalCount: items.length,
    score: items.length > 0 ? score / items.length : 1,
    items,
  };
}

function makeTitle(mainSkillName: string, ascName: string): string {
  return `${mainSkillName} ${ascName}`;
}

async function finalizePoe2Build(
  data: Poe2GameData,
  partial: Omit<Poe2GeneratedBuild, 'defenses' | 'offense' | 'xml' | 'pobCode'>,
  calcConfig: Poe2CalcConfig,
): Promise<Poe2GeneratedBuild> {
  const defenses = computePoe2ProjectedDefenses(data, partial.tree, partial.gear, partial.skills, partial.options, calcConfig);
  const offense = computePoe2ProjectedOffense(data, partial.tree, partial.gear, partial.skills, partial.options, calcConfig);
  const withStats = { ...partial, defenses, offense };
  const xml = buildPoe2PobXml(withStats, data.tree, calcConfig);
  const pobCode = await encodePobCode(xml);
  return { ...withStats, xml, pobCode };
}

async function generateSingleCandidate(
  data: Poe2GameData,
  options: Poe2BuildOptions,
  candidateSeed: string,
  calcConfig: Poe2CalcConfig,
): Promise<Poe2GeneratedBuild> {
  const rng = new Rng(candidateSeed);
  const selection = pickPoe2Archetype(data.tree, options, rng.fork('archetype'));
  const { mainSkill, weaponSetup } = pickPoe2MainSkillAndWeapon(data, selection, rng.fork('mainSkill'));
  const tree = generatePoe2PassiveTree(data.tree, options, selection, rng.fork('tree'));

  // Gear is generated before skills so Spirit budget reflects Sceptre / Amulet / Body Armour Spirit.
  const gear = generatePoe2Gear(data, options, selection, tree, weaponSetup, rng.fork('gear'));
  const spiritBudget = 100 + gear.spiritFromGear;
  const skills = generatePoe2Skills(
    data,
    selection,
    mainSkill,
    weaponSetup,
    spiritBudget,
    options.level,
    rng.fork('skills'),
  );

  // Reconcile required attributes with final skill gem requirements.
  const allGems = skills.groups.flatMap((g) => g.gems.map((gi) => gi.gem));
  gear.requiredAttributes = computePoe2RequiredAttributes(gear.items, allGems);

  const title = makeTitle(mainSkill.name, selection.ascendancy.name);
  return finalizePoe2Build(
    data,
    {
      options,
      classData: selection.classData,
      ascendancy: selection.ascendancy,
      damageStyle: selection.damageStyle,
      defenseStyle: selection.defenseStyle,
      title,
      tree,
      skills,
      gear,
    },
    calcConfig,
  );
}

export async function generatePoe2Build(
  data: Poe2GameData,
  opts: Poe2BuildOptions,
  calcConfig: Poe2CalcConfig = DEFAULT_POE2_CALC_CONFIG,
): Promise<Poe2GeneratedBuild> {
  const options: Poe2BuildOptions = {
    ...opts,
    targets: opts.targets ? { ...opts.targets } : undefined,
  };

  if (!hasActivePoe2Targets(options.targets)) {
    return generateSingleCandidate(data, options, options.seed, calcConfig);
  }

  // Deterministic multi-candidate steering when targets are set.
  const maxAttempts = 8;
  let best: Poe2GeneratedBuild | null = null;
  let bestScore = -1;

  for (let i = 0; i < maxAttempts; i++) {
    const seed = i === 0 ? options.seed : `${options.seed}|target-try-${i}`;
    const candidate = await generateSingleCandidate(data, options, seed, calcConfig);
    const ev = evaluatePoe2BuildTargets(candidate);
    if (ev.metAll) return candidate;
    if (ev.score > bestScore) {
      bestScore = ev.score;
      best = candidate;
    }
  }

  return best!;
}

export async function recomputePoe2BuildWithCalcConfig(
  data: Poe2GameData,
  build: Poe2GeneratedBuild,
  calcConfig: Poe2CalcConfig,
): Promise<Poe2GeneratedBuild> {
  return finalizePoe2Build(
    data,
    {
      options: build.options,
      classData: build.classData,
      ascendancy: build.ascendancy,
      damageStyle: build.damageStyle,
      defenseStyle: build.defenseStyle,
      title: build.title,
      tree: build.tree,
      skills: build.skills,
      gear: build.gear,
      ...(build.rerolls ? { rerolls: build.rerolls } : {}),
    },
    calcConfig,
  );
}

export async function rerollPoe2Tree(
  data: Poe2GameData,
  build: Poe2GeneratedBuild,
  rerollSeed: string,
  calcConfig: Poe2CalcConfig = DEFAULT_POE2_CALC_CONFIG,
): Promise<Poe2GeneratedBuild> {
  const rng = new Rng(rerollSeed);
  const selection = {
    classData: build.classData,
    ascendancy: build.ascendancy,
    damageStyle: build.damageStyle,
    defenseStyle: build.defenseStyle,
  };
  const tree = generatePoe2PassiveTree(data.tree, build.options, selection, rng.fork('tree'));
  const allGems = build.skills.groups.flatMap((g) => g.gems.map((gi) => gi.gem));
  const gear = syncPoe2GearWithNewTree(data, build.gear, selection, tree, build.options.level, rng.fork('jewels'), allGems);
  const nextRerolls: Poe2RerollOp[] = [...(build.rerolls ?? []), { kind: 'tree', seed: rerollSeed }];

  return finalizePoe2Build(
    data,
    {
      options: { ...build.options, targets: build.options.targets ? { ...build.options.targets } : undefined },
      classData: build.classData,
      ascendancy: build.ascendancy,
      damageStyle: build.damageStyle,
      defenseStyle: build.defenseStyle,
      title: build.title,
      tree,
      skills: build.skills,
      gear,
      rerolls: nextRerolls,
    },
    calcConfig,
  );
}

export async function rerollPoe2BuildItem(
  data: Poe2GameData,
  build: Poe2GeneratedBuild,
  itemId: number,
  rerollSeed: string,
  calcConfig: Poe2CalcConfig = DEFAULT_POE2_CALC_CONFIG,
): Promise<Poe2GeneratedBuild> {
  const rng = new Rng(rerollSeed);
  const selection = {
    classData: build.classData,
    ascendancy: build.ascendancy,
    damageStyle: build.damageStyle,
    defenseStyle: build.defenseStyle,
  };
  const allGems = build.skills.groups.flatMap((g) => g.gems.map((gi) => gi.gem));
  const gear = rerollPoe2GearItem(data, build.options, selection, build.tree, build.gear, itemId, rng, allGems);
  const nextSpiritBudget = 100 + gear.spiritFromGear;
  const skills = {
    ...build.skills,
    spiritBudget: Math.max(build.skills.spiritUsed, nextSpiritBudget),
  };
  const nextRerolls: Poe2RerollOp[] = [...(build.rerolls ?? []), { kind: 'item', itemId, seed: rerollSeed }];

  return finalizePoe2Build(
    data,
    {
      options: { ...build.options, targets: build.options.targets ? { ...build.options.targets } : undefined },
      classData: build.classData,
      ascendancy: build.ascendancy,
      damageStyle: build.damageStyle,
      defenseStyle: build.defenseStyle,
      title: build.title,
      tree: build.tree,
      skills,
      gear,
      rerolls: nextRerolls,
    },
    calcConfig,
  );
}

export async function rerollPoe2BuildSupportGem(
  data: Poe2GameData,
  build: Poe2GeneratedBuild,
  groupIdx: number,
  gemIdx: number,
  rerollSeed: string,
  calcConfig: Poe2CalcConfig = DEFAULT_POE2_CALC_CONFIG,
): Promise<Poe2GeneratedBuild> {
  const rng = new Rng(rerollSeed);
  const skills = rerollPoe2SupportGem(data, build.skills, groupIdx, gemIdx, rng);
  if (skills === build.skills) return build;

  const allGems = skills.groups.flatMap((g) => g.gems.map((gi) => gi.gem));
  const gear = {
    ...build.gear,
    requiredAttributes: computePoe2RequiredAttributes(build.gear.items, allGems),
  };
  const nextRerolls: Poe2RerollOp[] = [...(build.rerolls ?? []), { kind: 'support', groupIdx, gemIdx, seed: rerollSeed }];

  return finalizePoe2Build(
    data,
    {
      options: { ...build.options, targets: build.options.targets ? { ...build.options.targets } : undefined },
      classData: build.classData,
      ascendancy: build.ascendancy,
      damageStyle: build.damageStyle,
      defenseStyle: build.defenseStyle,
      title: build.title,
      tree: build.tree,
      skills,
      gear,
      rerolls: nextRerolls,
    },
    calcConfig,
  );
}

export async function replayPoe2BuildRerolls(
  data: Poe2GameData,
  options: Poe2BuildOptions,
  rerolls?: Poe2RerollOp[],
  calcConfig: Poe2CalcConfig = DEFAULT_POE2_CALC_CONFIG,
): Promise<Poe2GeneratedBuild> {
  let build = await generatePoe2Build(data, options, calcConfig);
  for (const op of rerolls ?? []) {
    if (op.kind === 'tree') {
      build = await rerollPoe2Tree(data, build, op.seed, calcConfig);
    } else if (op.kind === 'item') {
      build = await rerollPoe2BuildItem(data, build, op.itemId, op.seed, calcConfig);
    } else if (op.kind === 'support') {
      build = await rerollPoe2BuildSupportGem(data, build, op.groupIdx, op.gemIdx, op.seed, calcConfig);
    }
  }
  return build;
}
