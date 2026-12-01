import type { GameData } from './types.ts';
import { Rng } from './rng.ts';
import {
  pickArchetype,
  type BuildArchetype,
  type BuildOptions,
  type BuildTargets,
  type TargetStatKey,
} from './archetype.ts';
import {
  encodeTreeUrl,
  generatePassiveTree,
  patchTreeAttributes,
  scoreStatsText,
  type GeneratedTree,
} from './tree.ts';
import { generateSkills, reconcileSkillsWithGear, rerollSupportGem, type GeneratedSkills } from './skills.ts';
import { generateGear, getGearSocketSpecs, rerollGearItem, syncGearWithNewTree, applySocketsToItem, type GeneratedGear, type GeneratedItem } from './items.ts';
import { rerollClusterJewelSocket } from './cluster.ts';
import {
  DEFAULT_CALC_CONFIG,
  computeProjectedDefenses,
  computeProjectedOffense,
  type CalcConfig,
  type ProjectedDefenses,
  type ProjectedOffense,
} from './stats.ts';
import { buildPobXml, encodePobCode } from './pob-export.ts';

export interface GeneratedBuild {
  archetype: BuildArchetype;
  tree: GeneratedTree;
  skills: GeneratedSkills;
  gear: GeneratedGear;
  defenses: ProjectedDefenses;
  offense: ProjectedOffense;
  xml: string;
  pobCode: string;
}

export interface TargetStatDef {
  key: TargetStatKey;
  label: string;
  shortLabel: string;
  unit: '' | '%';
  min: number;
  max?: number;
  step: number;
  defaultValue: number;
  placeholder: string;
  getActual: (build: Pick<GeneratedBuild, 'archetype' | 'defenses' | 'offense'>) => number;
  isMet?: (build: Pick<GeneratedBuild, 'archetype' | 'defenses' | 'offense'>, target: number) => boolean;
}

export const TARGET_STAT_DEFS: readonly TargetStatDef[] = [
  {
    key: 'minHp',
    label: 'HP / ES Pool',
    shortLabel: 'Pool',
    unit: '',
    min: 100,
    step: 500,
    defaultValue: 5000,
    placeholder: '5000',
    getActual: (b) =>
      b.archetype.defenseStyle === 'es'
        ? b.defenses.maxEs
        : b.archetype.defenseStyle === 'hybrid'
          ? b.defenses.maxLife + b.defenses.maxEs
          : b.defenses.maxLife,
  },
  {
    key: 'minDps',
    label: 'Projected DPS',
    shortLabel: 'DPS',
    unit: '',
    min: 1000,
    step: 50000,
    defaultValue: 500000,
    placeholder: '500000',
    getActual: (b) => (b.offense.dpsMode === 'Support' ? 0 : b.offense.totalDps),
    isMet: (b, tgt) => b.offense.dpsMode !== 'Support' && b.offense.totalDps >= tgt,
  },
  {
    key: 'minPhysMaxHit',
    label: 'Phys Max Hit',
    shortLabel: 'Phys Hit',
    unit: '',
    min: 500,
    step: 2500,
    defaultValue: 15000,
    placeholder: '15000',
    getActual: (b) => b.defenses.physMaxHit,
  },
  {
    key: 'minEleMaxHit',
    label: 'Ele Max Hit',
    shortLabel: 'Ele Hit',
    unit: '',
    min: 1000,
    step: 5000,
    defaultValue: 40000,
    placeholder: '40000',
    getActual: (b) => b.defenses.eleMaxHit,
  },
  {
    key: 'minChaosMaxHit',
    label: 'Chaos Max Hit',
    shortLabel: 'Chaos Hit',
    unit: '',
    min: 500,
    step: 2500,
    defaultValue: 15000,
    placeholder: '15000',
    getActual: (b) => (b.defenses.chaosMaxHit === null ? Infinity : b.defenses.chaosMaxHit),
  },
  {
    key: 'minArmour',
    label: 'Armour',
    shortLabel: 'Armour',
    unit: '',
    min: 100,
    step: 2000,
    defaultValue: 15000,
    placeholder: '15000',
    getActual: (b) => b.defenses.armour,
  },
  {
    key: 'minEvasion',
    label: 'Evasion Rating',
    shortLabel: 'Evasion',
    unit: '',
    min: 100,
    step: 2000,
    defaultValue: 15000,
    placeholder: '15000',
    getActual: (b) => b.defenses.evasion,
  },
  {
    key: 'minEvadePct',
    label: 'Evade Chance %',
    shortLabel: 'Evade %',
    unit: '%',
    min: 5,
    max: 95,
    step: 5,
    defaultValue: 65,
    placeholder: '65',
    getActual: (b) => b.defenses.evadeChancePct,
  },
  {
    key: 'minSuppressPct',
    label: 'Spell Suppression %',
    shortLabel: 'Suppress %',
    unit: '%',
    min: 1,
    max: 100,
    step: 10,
    defaultValue: 100,
    placeholder: '100',
    getActual: (b) => b.defenses.spellSuppressPct,
  },
  {
    key: 'minDodgePct',
    label: 'Spell Dodge %',
    shortLabel: 'Dodge %',
    unit: '%',
    min: 1,
    max: 75,
    step: 5,
    defaultValue: 50,
    placeholder: '50',
    getActual: (b) => Math.max(b.defenses.spellDodgePct, b.defenses.attackDodgePct),
  },
  {
    key: 'minMaxFireRes',
    label: 'Max Ele Res %',
    shortLabel: 'Max Res %',
    unit: '%',
    min: 76,
    max: 90,
    step: 1,
    defaultValue: 78,
    placeholder: '78',
    getActual: (b) => b.defenses.maxEleRes,
  },
  {
    key: 'minCritChancePct',
    label: 'Crit Chance %',
    shortLabel: 'Crit %',
    unit: '%',
    min: 5,
    max: 100,
    step: 5,
    defaultValue: 50,
    placeholder: '50',
    getActual: (b) => b.offense.critChancePct,
  },
  {
    key: 'minAttackBlockPct',
    label: 'Attack Block %',
    shortLabel: 'Atk Block %',
    unit: '%',
    min: 5,
    max: 90,
    step: 5,
    defaultValue: 50,
    placeholder: '50',
    getActual: (b) => b.defenses.attackBlockPct,
  },
  {
    key: 'minSpellBlockPct',
    label: 'Spell Block %',
    shortLabel: 'Spell Block %',
    unit: '%',
    min: 5,
    max: 90,
    step: 5,
    defaultValue: 50,
    placeholder: '50',
    getActual: (b) => b.defenses.spellBlockPct,
  },
];

export interface TargetEvalItem {
  key: TargetStatKey;
  label: string;
  shortLabel: string;
  unit: '' | '%';
  target: number;
  actual: number;
  met: boolean;
}

export interface TargetEvaluation {
  active: boolean;
  metAll: boolean;
  metCount: number;
  totalCount: number;
  totalDeficit: number;
  items: TargetEvalItem[];
}

export function serializeTargetsKey(t?: BuildTargets): string {
  if (!t) return '';
  const parts: string[] = [];
  for (const def of TARGET_STAT_DEFS) {
    const v = t[def.key];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      parts.push(`${def.key}=${v}`);
    }
  }
  return parts.length > 0 ? `|${parts.join('|')}` : '';
}

export function hasActiveTargets(t?: BuildTargets): boolean {
  if (!t) return false;
  return TARGET_STAT_DEFS.some((def) => {
    const v = t[def.key];
    return typeof v === 'number' && Number.isFinite(v) && v > 0;
  });
}

export function evaluateBuildTargets(
  build: Pick<GeneratedBuild, 'archetype' | 'defenses' | 'offense'>,
): TargetEvaluation {
  const t = build.archetype.options.targets;
  const items: TargetEvalItem[] = [];
  let totalDeficit = 0;

  for (const def of TARGET_STAT_DEFS) {
    const target = t?.[def.key];
    if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) continue;
    const actual = def.getActual(build);
    const met = def.isMet ? def.isMet(build, target) : actual >= target;
    if (!met) {
      totalDeficit += def.key === 'minDps' && build.offense.dpsMode === 'Support'
        ? 1
        : (target - actual) / target;
    }
    items.push({
      key: def.key,
      label: def.label,
      shortLabel: def.shortLabel,
      unit: def.unit,
      target,
      actual,
      met,
    });
  }

  const metCount = items.filter((item) => item.met).length;
  return {
    active: items.length > 0,
    metAll: items.every((item) => item.met),
    metCount,
    totalCount: items.length,
    totalDeficit,
    items,
  };
}

function buildCoreCandidate(data: GameData, options: BuildOptions, rng: Rng) {
  const archetype = pickArchetype(data, options, rng.fork('arch'));
  const skills = generateSkills(data, archetype, rng.fork('skills'));
  const tree = generatePassiveTree(data, archetype, rng.fork('tree'), skills.maxReq, skills.manaReservedPct);
  const rawGear = generateGear(data, archetype, tree, skills, rng.fork('gear'));
  const { skills: finalSkills, gear } = reconcileSkillsWithGear(data, archetype, skills, rawGear);
  gear.requiredAttributes = {
    str: Math.max(gear.requiredAttributes.str, finalSkills.maxReq.str),
    dex: Math.max(gear.requiredAttributes.dex, finalSkills.maxReq.dex),
    int: Math.max(gear.requiredAttributes.int, finalSkills.maxReq.int),
  };
  const addedTreeAttrs = patchTreeAttributes(data, archetype, tree, gear.requiredAttributes, gear.attributes);
  gear.attributes.str += addedTreeAttrs.str;
  gear.attributes.dex += addedTreeAttrs.dex;
  gear.attributes.int += addedTreeAttrs.int;
  const defenses = computeProjectedDefenses(data, archetype, tree, finalSkills, gear);
  const offense = computeProjectedOffense(data, archetype, tree, finalSkills, gear);
  return { archetype, tree, skills: finalSkills, gear, defenses, offense };
}

export async function generateBuild(data: GameData, options: BuildOptions): Promise<GeneratedBuild> {
  const t = options.targets;
  const targetKey = serializeTargetsKey(t);
  const baseSeedKey =
    `${options.seed}|${options.leagueMode}|${options.economy}|${options.classId}|${options.ascendancyIndex}|${options.level}|${options.damageStyle}|${options.defenseStyle}${targetKey}`;

  const maxAttempts = hasActiveTargets(t) ? 16 : 1;
  let bestCandidate = buildCoreCandidate(data, options, new Rng(baseSeedKey));
  let bestEval = evaluateBuildTargets(bestCandidate);

  for (let attempt = 1; attempt < maxAttempts && !bestEval.metAll; attempt++) {
    const candidate = buildCoreCandidate(data, options, new Rng(`${baseSeedKey}|try-${attempt}`));
    const ev = evaluateBuildTargets(candidate);
    if (ev.totalDeficit < bestEval.totalDeficit) {
      bestCandidate = candidate;
      bestEval = ev;
    }
  }

  return finalizeGeneratedBuild(data, bestCandidate);
}

async function finalizeGeneratedBuild(
  data: GameData,
  core: {
    archetype: BuildArchetype;
    tree: GeneratedTree;
    skills: GeneratedSkills;
    gear: GeneratedGear;
    defenses?: ProjectedDefenses;
    offense?: ProjectedOffense;
  },
  calcConfig?: CalcConfig,
): Promise<GeneratedBuild> {
  const cfg = calcConfig ?? DEFAULT_CALC_CONFIG;
  const defenses = core.defenses ?? computeProjectedDefenses(data, core.archetype, core.tree, core.skills, core.gear, cfg);
  const offense = core.offense ?? computeProjectedOffense(data, core.archetype, core.tree, core.skills, core.gear, cfg);
  const fullCore = { ...core, defenses, offense };
  const xml = buildPobXml({ ...fullCore, data, calcConfig });
  const pobCode = await encodePobCode(xml);
  return { ...fullCore, xml, pobCode };
}

export async function recomputeBuildWithCalcConfig(
  data: GameData,
  build: GeneratedBuild,
  calcConfig: CalcConfig,
): Promise<GeneratedBuild> {
  return finalizeGeneratedBuild(
    data,
    {
      archetype: build.archetype,
      tree: build.tree,
      skills: build.skills,
      gear: build.gear,
    },
    calcConfig,
  );
}

export async function rerollBuildItem(
  data: GameData,
  build: GeneratedBuild,
  itemId: number,
  rerollSeed: string,
  calcConfig?: CalcConfig,
): Promise<GeneratedBuild> {
  const rng = new Rng(rerollSeed);
  const oldItem = build.gear.items.find((it) => it.id === itemId);
  if (!oldItem) return build;

  let nextTree = build.tree;
  let clusterReplacement: GeneratedItem | undefined;

  if (oldItem.base.subType === 'Cluster' && oldItem.jewelNodeId !== undefined && build.tree.clusterJewels) {
    const cjRes = rerollClusterJewelSocket(
      data,
      build.archetype,
      rng.fork('cluster'),
      build.tree.clusterNodes ?? {},
      build.tree.clusterJewels,
      build.tree.nodes,
      oldItem.jewelNodeId,
      build.tree.pointsBudget,
      build.tree.pointsUsed,
      (s) => scoreStatsText(s, build.archetype),
    );
    if (cjRes) {
      const nextNotables = cjRes.nodes
        .map((id) => data.tree.nodes[id] ?? cjRes.clusterNodes[id])
        .filter((n) => n && n.t === 'notable' && !n.a)
        .map((n) => n.n);
      nextTree = {
        ...build.tree,
        nodes: cjRes.nodes,
        clusterNodes: cjRes.clusterNodes,
        clusterJewels: cjRes.clusterJewels,
        pointsUsed: cjRes.pointsUsed,
        summary: {
          ...build.tree.summary,
          notables: nextNotables,
        },
        url: encodeTreeUrl(
          data.tree.urlVersion,
          build.tree.classId,
          build.tree.ascendClassId,
          cjRes.nodes,
          build.tree.masteryEffects,
          data.tree,
        ),
      };
      clusterReplacement = {
        ...oldItem,
        name: cjRes.updatedJewel.name,
        itemLevel: cjRes.updatedJewel.itemLevel,
        implicits: cjRes.updatedJewel.implicits,
        explicits: cjRes.updatedJewel.explicits,
        prefixes: cjRes.updatedJewel.prefixes,
        suffixes: cjRes.updatedJewel.suffixes,
        rawText: cjRes.updatedJewel.rawText,
      };
    }
  }

  const nextGear = rerollGearItem(
    data,
    build.archetype,
    nextTree,
    build.skills,
    build.gear,
    itemId,
    rng.fork('gear'),
    clusterReplacement,
  );
  const reconciled = reconcileSkillsWithGear(data, build.archetype, build.skills, nextGear);
  return finalizeGeneratedBuild(
    data,
    {
      archetype: build.archetype,
      tree: nextTree,
      skills: reconciled.skills,
      gear: reconciled.gear,
    },
    calcConfig,
  );
}

export async function rerollBuildSupportGem(
  data: GameData,
  build: GeneratedBuild,
  groupIdx: number,
  gemIdx: number,
  rerollSeed: string,
  calcConfig?: CalcConfig,
): Promise<GeneratedBuild> {
  const rng = new Rng(rerollSeed);
  const slotSpecs = getGearSocketSpecs(build.gear, build.archetype.options.level);
  const nextSkills = rerollSupportGem(data, build.archetype, build.skills, groupIdx, gemIdx, rng.fork('skills'), slotSpecs);
  if (nextSkills === build.skills) return build;

  const reqAttrs = { ...nextSkills.maxReq };
  const nextItems = build.gear.items.map((it) => {
    if (it.base.type !== 'Flask' && it.base.subType !== 'Cluster') {
      if (it.base.req.str) reqAttrs.str = Math.max(reqAttrs.str, it.base.req.str);
      if (it.base.req.dex) reqAttrs.dex = Math.max(reqAttrs.dex, it.base.req.dex);
      if (it.base.req.int) reqAttrs.int = Math.max(reqAttrs.int, it.base.req.int);
    }
    if (it.jewelNodeId || it.abyssalParentSlot || it.base.type === 'Flask') return it;
    return applySocketsToItem(it, nextSkills.slotSockets[it.slot]);
  });

  const nextGear: GeneratedGear = {
    ...build.gear,
    items: nextItems,
    requiredAttributes: reqAttrs,
  };

  return finalizeGeneratedBuild(
    data,
    {
      archetype: build.archetype,
      tree: build.tree,
      skills: nextSkills,
      gear: nextGear,
    },
    calcConfig,
  );
}

/**
 * Reroll only the passive tree (and any newly opened/relocated tree jewel sockets)
 * of an existing GeneratedBuild, leaving archetype, skills, equipment, flasks, and Abyss jewels intact.
 */
export async function rerollBuildTree(
  data: GameData,
  build: GeneratedBuild,
  rerollSeed: string,
  calcConfig?: CalcConfig,
): Promise<GeneratedBuild> {
  const rng = new Rng(rerollSeed);
  const cfg = calcConfig ?? DEFAULT_CALC_CONFIG;
  const origKey = build.tree.nodes.join(',');
  const hasTargets = hasActiveTargets(build.archetype.options.targets);
  const isHC = build.archetype.options.leagueMode === 'hardcore';

  const scoreTreeCand = (cand: {
    archetype: BuildArchetype;
    defenses: ProjectedDefenses;
    offense: ProjectedOffense;
  }) => {
    if (hasTargets) {
      return -evaluateBuildTargets(cand).totalDeficit * 1_000_000;
    }
    return isHC
      ? (cand.defenses.physMaxHit + cand.defenses.eleMaxHit + cand.offense.totalDps * 0.02)
      : (cand.offense.totalDps + (cand.defenses.maxLife + cand.defenses.maxEs) * 120);
  };

  let bestAny: { tree: GeneratedTree; gear: GeneratedGear; score: number } | undefined;
  let bestDistinct: { tree: GeneratedTree; gear: GeneratedGear; score: number } | undefined;

  for (let i = 0; i < 4; i++) {
    const tryRng = rng.fork(`tree-${i}`);
    const candTree = generatePassiveTree(
      data,
      build.archetype,
      tryRng,
      build.skills.maxReq,
      build.skills.manaReservedPct,
    );
    const candGear = syncGearWithNewTree(
      data,
      build.archetype,
      candTree,
      build.skills,
      build.gear,
      tryRng.fork('jewels'),
    );
    const addedTreeAttrs = patchTreeAttributes(
      data,
      build.archetype,
      candTree,
      candGear.requiredAttributes,
      candGear.attributes,
    );
    candGear.attributes.str += addedTreeAttrs.str;
    candGear.attributes.dex += addedTreeAttrs.dex;
    candGear.attributes.int += addedTreeAttrs.int;

    const defenses = computeProjectedDefenses(data, build.archetype, candTree, build.skills, candGear, cfg);
    const offense = computeProjectedOffense(data, build.archetype, candTree, build.skills, candGear, cfg);
    const score = scoreTreeCand({ archetype: build.archetype, defenses, offense });

    if (!bestAny || score > bestAny.score) {
      bestAny = { tree: candTree, gear: candGear, score };
    }
    if (candTree.nodes.join(',') !== origKey && (!bestDistinct || score > bestDistinct.score)) {
      bestDistinct = { tree: candTree, gear: candGear, score };
      if (!hasTargets) break;
    }
  }

  const chosen = bestDistinct ?? bestAny!;
  return finalizeGeneratedBuild(
    data,
    {
      archetype: build.archetype,
      tree: chosen.tree,
      skills: build.skills,
      gear: chosen.gear,
    },
    calcConfig,
  );
}
