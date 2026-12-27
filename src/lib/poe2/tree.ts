import type { Rng } from '../rng.ts';
import type {
  Poe2AscendancyData,
  Poe2AttrChoice,
  Poe2BuildOptions,
  Poe2ClassData,
  Poe2DamageStyle,
  Poe2DefenseStyle,
  Poe2GeneratedTree,
  Poe2TreeData,
  Poe2TreeNode,
} from './types.ts';

const DAMAGE_PATTERNS: Record<Poe2DamageStyle, RegExp[]> = {
  attack: [
    /\battack\b/i,
    /\bmelee\b/i,
    /\bprojectile/i,
    /\bbow\b/i,
    /\bspear\b/i,
    /\bcrossbow\b/i,
    /\bquarterstaff\b/i,
    /\bmace\b/i,
    /\baxe\b/i,
    /\bsword\b/i,
    /\bweapon\b/i,
    /\baccuracy\b/i,
    /\bphysical damage\b/i,
    /\bcritical hit/i,
  ],
  spell: [
    /\bspell\b/i,
    /\bcast speed\b/i,
    /\belemental damage\b/i,
    /\bfire damage\b/i,
    /\bcold damage\b/i,
    /\blightning damage\b/i,
    /\bchaos damage\b/i,
    /\bcritical hit/i,
    /\bmana\b/i,
    /\bexposure\b/i,
  ],
  minion: [
    /\bminion/i,
    /\ballies\b/i,
    /\bcompanion/i,
    /\bspirit\b/i,
    /\boffering\b/i,
    /\bpresence\b/i,
  ],
  totem: [
    /\btotem/i,
    /\bplacement speed\b/i,
    /\battack speed\b/i,
    /\bcast speed\b/i,
    /\bskill duration\b/i,
    /\bphysical damage\b/i,
    /\bfire damage\b/i,
  ],
  dot: [
    /\bignite/i,
    /\bpoison/i,
    /\bbleed/i,
    /\bdamage over time/i,
    /\bailment/i,
    /\bchaos damage\b/i,
    /\bchaos\b/i,
    /\bdecay\b/i,
    /\bmagnitude\b/i,
    /\bduration\b/i,
  ],
};

const DEFENSE_PATTERNS: Record<Poe2DefenseStyle, RegExp[]> = {
  armour: [
    /\barmour\b/i,
    /\bblock\b/i,
    /\bshield\b/i,
    /\bmaximum life\b/i,
    /\blife regeneration\b/i,
    /\bstun threshold\b/i,
    /\bmaximum fire resistance\b/i,
    /\belemental resistances?\b/i,
  ],
  evasion: [
    /\bevasion\b/i,
    /\bdeflect/i,
    /\bmovement speed\b/i,
    /\bmaximum life\b/i,
    /\bflask/i,
    /\bcharm/i,
    /\belemental resistances?\b/i,
  ],
  es: [
    /\benergy shield\b/i,
    /\brecharge\b/i,
    /\bmana\b/i,
    /\brecovery\b/i,
    /\bmaximum .* resistance\b/i,
    /\belemental resistances?\b/i,
  ],
  hybrid: [
    /\barmour\b/i,
    /\bevasion\b/i,
    /\benergy shield\b/i,
    /\bdefences\b/i,
    /\bblock\b/i,
    /\bmaximum life\b/i,
    /\belemental resistances?\b/i,
  ],
};

// Avoid keystones that conflict sharply with generic builds unless directly aligned.
const SAFE_KEYSTONE_BY_STYLE: Record<string, { dmg?: Poe2DamageStyle[]; def?: Poe2DefenseStyle[] }> = {
  'Chaos Inoculation': { def: ['es'] },
  'Eldritch Battery': { def: ['es', 'hybrid'], dmg: ['spell', 'minion'] },
  'Mind Over Matter': { def: ['es', 'hybrid'], dmg: ['spell'] },
  'Ancestral Bond': { dmg: ['totem'] },
  'Resolute Technique': { dmg: ['attack', 'totem'] },
  'Giant\'s Blood': { dmg: ['attack'], def: ['armour'] },
  'Iron Reflexes': { def: ['armour'] },
  'Acrobatics': { def: ['evasion'] },
  'Eternal Youth': { def: ['es'] },
  'Zealot\'s Oath': { def: ['es'] },
  'Ghost Dance': { def: ['es', 'hybrid', 'evasion'] },
  'Crimson Power': { def: ['es', 'hybrid'] },
  'Vaal Pact': { dmg: ['attack'] },
};

function resolveDamageStyle(
  cls: Poe2ClassData,
  opts: Poe2BuildOptions,
  rng: Rng,
): Poe2DamageStyle {
  if (opts.damageStyle !== 'random') return opts.damageStyle;
  const weights: Record<Poe2DamageStyle, number> = {
    attack: 1,
    spell: 1,
    minion: 0.45,
    totem: 0.4,
    dot: 0.7,
  };
  if (cls.str >= 13) {
    weights.attack += 1.6;
    weights.totem += 0.9;
  }
  if (cls.dex >= 13) {
    weights.attack += 1.5;
    weights.dot += 0.9;
  }
  if (cls.int >= 13) {
    weights.spell += 1.8;
    weights.minion += 1.2;
    weights.dot += 0.8;
  }
  if (/witch/i.test(cls.name)) weights.minion += 1.4;
  if (/sorceress/i.test(cls.name)) weights.spell += 1.5;
  if (/druid/i.test(cls.name)) {
    weights.spell += 1;
    weights.minion += 0.7;
    weights.totem += 0.7;
  }
  if (/ranger|huntress|mercenary|duelist/i.test(cls.name)) weights.attack += 1.2;
  if (/monk/i.test(cls.name)) {
    weights.attack += 1.2;
    weights.spell += 0.8;
  }
  const styles: Poe2DamageStyle[] = ['attack', 'spell', 'minion', 'totem', 'dot'];
  return rng.weighted(styles, (s) => weights[s]) ?? 'attack';
}

function resolveDefenseStyle(
  cls: Poe2ClassData,
  opts: Poe2BuildOptions,
  rng: Rng,
): Poe2DefenseStyle {
  if (opts.defenseStyle !== 'random') return opts.defenseStyle;
  const weights: Record<Poe2DefenseStyle, number> = {
    armour: cls.str >= 12 ? 2.4 : 0.6,
    evasion: cls.dex >= 12 ? 2.4 : 0.6,
    es: cls.int >= 12 ? 2.4 : 0.5,
    hybrid: 1.4,
  };
  const styles: Poe2DefenseStyle[] = ['armour', 'evasion', 'es', 'hybrid'];
  return rng.weighted(styles, (s) => weights[s]) ?? 'hybrid';
}

function scoreNode(
  node: Poe2TreeNode,
  damageStyle: Poe2DamageStyle,
  defenseStyle: Poe2DefenseStyle,
  leagueMode: 'softcore' | 'hardcore',
  rngNoise: number,
): number {
  const statsText = (node.s ?? []).join(' ');
  const isHC = leagueMode === 'hardcore';
  let score = 0;

  if (node.t === 'jewel') {
    return 9.5 + rngNoise * 1.5;
  }

  for (const re of DAMAGE_PATTERNS[damageStyle]) {
    if (re.test(statsText)) score += isHC ? 2.4 : 3.4;
  }
  for (const re of DEFENSE_PATTERNS[defenseStyle]) {
    if (re.test(statsText)) score += isHC ? 3.5 : 1.9;
  }

  if (/maximum .* resistance/i.test(statsText)) score += isHC ? 6.0 : 2.5;
  else if (/all elemental resistances|elemental resistance/i.test(statsText)) score += isHC ? 4.2 : 2.2;
  if (/maximum life/i.test(statsText)) score += isHC ? 4.0 : 1.6;
  if (/movement speed/i.test(statsText)) score += 2.2;
  if (/\bspirit\b/i.test(statsText)) score += damageStyle === 'minion' ? 4.5 : 1.6;
  if (/\bincreased damage\b/i.test(statsText)) score += 1.4;
  if (/\battack and cast speed\b/i.test(statsText)) score += 1.8;

  if (node.t === 'notable') score += 3.5;
  if (node.t === 'keystone') {
    const rule = SAFE_KEYSTONE_BY_STYLE[node.n];
    if (!rule) {
      // Unknown/niche keystones often carry steep build-defining downsides.
      return -10;
    }
    const dmgOk = !rule.dmg || rule.dmg.includes(damageStyle);
    const defOk = !rule.def || rule.def.includes(defenseStyle);
    if (!dmgOk && !defOk) return -10;
    score += (dmgOk && defOk) ? 10 : 5.5;
  }

  return score + rngNoise * 1.8;
}

class MinHeap {
  private data: { id: number; d: number }[] = [];

  get size(): number {
    return this.data.length;
  }

  push(id: number, d: number): void {
    this.data.push({ id, d });
    this.bubbleUp(this.data.length - 1);
  }

  pop(): { id: number; d: number } | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].d <= this.data[i].d) break;
      [this.data[p], this.data[i]] = [this.data[i], this.data[p]];
      i = p;
    }
  }

  private sinkDown(i: number): void {
    const n = this.data.length;
    while (true) {
      let s = i;
      const l = i * 2 + 1;
      const r = l + 1;
      if (l < n && this.data[l].d < this.data[s].d) s = l;
      if (r < n && this.data[r].d < this.data[s].d) s = r;
      if (s === i) break;
      [this.data[s], this.data[i]] = [this.data[i], this.data[s]];
      i = s;
    }
  }
}

interface DijkstraResult {
  dist: Map<number, number>;
  prev: Map<number, number>;
}

function runDijkstraFromSet(
  nodes: Record<string, Poe2TreeNode>,
  allocated: Set<number>,
  canTraverse: (id: number, node: Poe2TreeNode) => boolean,
  maxDist: number,
): DijkstraResult {
  const dist = new Map<number, number>();
  const prev = new Map<number, number>();
  const heap = new MinHeap();

  for (const id of allocated) {
    dist.set(id, 0);
    heap.push(id, 0);
  }

  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (cur.d !== dist.get(cur.id)) continue;
    if (cur.d >= maxDist) continue;
    const node = nodes[String(cur.id)];
    if (!node) continue;

    for (const nb of node.adj) {
      if (allocated.has(nb)) continue;
      const nbNode = nodes[String(nb)];
      if (!nbNode || !canTraverse(nb, nbNode)) continue;
      const nd = cur.d + 1;
      if (nd <= maxDist && nd < (dist.get(nb) ?? Infinity)) {
        dist.set(nb, nd);
        prev.set(nb, cur.id);
        heap.push(nb, nd);
      }
    }
  }

  return { dist, prev };
}

function reconstructPath(target: number, allocated: Set<number>, prev: Map<number, number>): number[] {
  const path: number[] = [];
  let cur: number | undefined = target;
  while (cur !== undefined && !allocated.has(cur)) {
    path.push(cur);
    cur = prev.get(cur);
  }
  path.reverse();
  return path;
}

function chooseAttributeAllocations(
  nodes: Record<string, Poe2TreeNode>,
  allocatedMain: number[],
  cls: Poe2ClassData,
  damageStyle: Poe2DamageStyle,
  defenseStyle: Poe2DefenseStyle,
  rng: Rng,
): {
  attributeChoices: Record<number, Poe2AttrChoice>;
  strNodes: number[];
  dexNodes: number[];
  intNodes: number[];
} {
  const weights: Record<Poe2AttrChoice, number> = {
    str: Math.max(0.6, cls.str / 8),
    dex: Math.max(0.6, cls.dex / 8),
    int: Math.max(0.6, cls.int / 8),
  };
  if (defenseStyle === 'armour') weights.str += 2.2;
  if (defenseStyle === 'evasion') weights.dex += 2.2;
  if (defenseStyle === 'es') weights.int += 2.4;
  if (defenseStyle === 'hybrid') {
    weights.str += 0.6;
    weights.dex += 0.6;
    weights.int += 0.6;
  }
  if (damageStyle === 'spell' || damageStyle === 'minion') weights.int += 1.6;
  if (damageStyle === 'totem') weights.str += 1.0;

  const attributeChoices: Record<number, Poe2AttrChoice> = {};
  const strNodes: number[] = [];
  const dexNodes: number[] = [];
  const intNodes: number[] = [];
  const choices: Poe2AttrChoice[] = ['str', 'dex', 'int'];

  const attrIds = allocatedMain
    .filter((id) => nodes[String(id)]?.attr === 1)
    .sort((a, b) => a - b);

  for (const id of attrIds) {
    const pick = rng.weighted(choices, (c) => weights[c]) ?? 'str';
    attributeChoices[id] = pick;
    if (pick === 'str') strNodes.push(id);
    else if (pick === 'dex') dexNodes.push(id);
    else intNodes.push(id);
  }

  return { attributeChoices, strNodes, dexNodes, intNodes };
}

function tallyAttributes(
  cls: Poe2ClassData,
  nodes: Record<string, Poe2TreeNode>,
  allocatedAll: number[],
  attributeChoices: Record<number, Poe2AttrChoice>,
): { str: number; dex: number; int: number } {
  let str = cls.str;
  let dex = cls.dex;
  let int = cls.int;

  for (const id of allocatedAll) {
    const node = nodes[String(id)];
    if (!node) continue;
    if (node.gs) str += node.gs;
    if (node.gd) dex += node.gd;
    if (node.gi) int += node.gi;

    const choice = attributeChoices[id];
    if (choice === 'str') str += 5;
    else if (choice === 'dex') dex += 5;
    else if (choice === 'int') int += 5;

    for (const line of node.s ?? []) {
      const allM = /\+(\d+)\s+to all Attributes/i.exec(line);
      if (allM) {
        const v = Number(allM[1]);
        str += v;
        dex += v;
        int += v;
        continue;
      }
      const strM = /\+(\d+)\s+to Strength\b/i.exec(line);
      if (strM) str += Number(strM[1]);
      const dexM = /\+(\d+)\s+to Dexterity\b/i.exec(line);
      if (dexM) dex += Number(dexM[1]);
      const intM = /\+(\d+)\s+to Intelligence\b/i.exec(line);
      if (intM) int += Number(intM[1]);
    }
  }

  return { str, dex, int };
}

export interface Poe2TreeSelection {
  classData: Poe2ClassData;
  ascendancy: Poe2AscendancyData;
  damageStyle: Poe2DamageStyle;
  defenseStyle: Poe2DefenseStyle;
}

export function pickPoe2Archetype(
  treeData: Poe2TreeData,
  opts: Poe2BuildOptions,
  rng: Rng,
): Poe2TreeSelection {
  const classData = opts.classId === 'random'
    ? rng.pick(treeData.classes)
    : (treeData.classes.find((c) => c.id === opts.classId) ?? rng.pick(treeData.classes));

  let ascendancy: Poe2AscendancyData;
  if (opts.ascendancyIndex === 'random') {
    const valid = classData.ascendancies.filter((a) => a.start !== null);
    ascendancy = rng.pick(valid.length > 0 ? valid : classData.ascendancies);
  } else {
    ascendancy = classData.ascendancies.find((a) => a.id === opts.ascendancyIndex)
      ?? classData.ascendancies.find((a) => a.start !== null)
      ?? classData.ascendancies[0];
  }

  const damageStyle = resolveDamageStyle(classData, opts, rng);
  const defenseStyle = resolveDefenseStyle(classData, opts, rng);

  return { classData, ascendancy, damageStyle, defenseStyle };
}

export function generatePoe2PassiveTree(
  treeData: Poe2TreeData,
  opts: Poe2BuildOptions,
  selection: Poe2TreeSelection,
  rng: Rng,
): Poe2GeneratedTree {
  const { classData, ascendancy, damageStyle, defenseStyle } = selection;
  const { nodes } = treeData;
  const pointsBudget = Math.min(treeData.points.totalPoints, Math.max(1, opts.level + 23));

  // Precompute static node scores with small seeded jitter for variety.
  const baseScores = new Map<number, number>();
  for (const [idStr, node] of Object.entries(nodes)) {
    if (node.a || node.t === 'start' || node.t === 'ascStart') continue;
    baseScores.set(Number(idStr), scoreNode(node, damageStyle, defenseStyle, opts.leagueMode, rng.next()));
  }

  const allocated = new Set<number>([classData.start]);
  let pointsUsed = 0;
  let jewelCount = 0;
  let keystoneCount = 0;

  const canTraverseMain = (_id: number, node: Poe2TreeNode) =>
    !node.a && node.t !== 'start' && node.t !== 'ascStart';

  while (pointsUsed < pointsBudget) {
    const remaining = pointsBudget - pointsUsed;
    const maxStep = Math.min(remaining, 12);
    const { dist, prev } = runDijkstraFromSet(nodes, allocated, canTraverseMain, maxStep);

    const candidates: { id: number; ratio: number }[] = [];
    for (const [id, d] of dist) {
      if (d <= 0 || d > remaining) continue;
      const node = nodes[String(id)];
      if (!node) continue;
      if (node.t !== 'notable' && node.t !== 'keystone' && node.t !== 'jewel') continue;
      if (node.t === 'keystone' && keystoneCount >= 2) continue;
      if (node.t === 'jewel' && jewelCount >= 4) continue;

      const s = baseScores.get(id) ?? 0;
      if (s <= 0) continue;
      const jewelBonus = node.t === 'jewel' && jewelCount < 2 ? 3.5 : 0;
      const ratio = (s + jewelBonus) / (d + 0.35);
      candidates.push({ id, ratio });
    }

    if (candidates.length === 0) break;
    candidates.sort((a, b) => b.ratio - a.ratio);
    const topPool = candidates.slice(0, Math.min(6, candidates.length));
    const chosen = rng.weighted(topPool, (c) => Math.max(0.1, c.ratio ** 2)) ?? topPool[0];
    const path = reconstructPath(chosen.id, allocated, prev);
    if (path.length === 0 || path.length > remaining) break;

    for (const pid of path) {
      if (!allocated.has(pid)) {
        allocated.add(pid);
        pointsUsed += 1;
        const pn = nodes[String(pid)];
        if (pn?.t === 'jewel') jewelCount += 1;
        if (pn?.t === 'keystone') keystoneCount += 1;
      }
    }
  }

  // If budget remains after notable/jewel/keystone targets, spend it on highest-scoring adjacent nodes.
  while (pointsUsed < pointsBudget) {
    const frontier: { id: number; score: number }[] = [];
    const seen = new Set<number>();
    for (const id of allocated) {
      const node = nodes[String(id)];
      if (!node) continue;
      for (const nb of node.adj) {
        if (allocated.has(nb) || seen.has(nb)) continue;
        const nbNode = nodes[String(nb)];
        if (!nbNode || !canTraverseMain(nb, nbNode)) continue;
        seen.add(nb);
        frontier.push({ id: nb, score: (baseScores.get(nb) ?? 0) + 1.5 });
      }
    }
    if (frontier.length === 0) break;
    frontier.sort((a, b) => b.score - a.score);
    const pick = frontier[0];
    allocated.add(pick.id);
    pointsUsed += 1;
  }

  // Allocate up to 8 ascendancy points starting from ascendancy.start.
  const ascAllocated = new Set<number>();
  const ascNodesOut: number[] = [];
  let ascPointsUsed = 0;
  const ascBudget = treeData.points.ascendancyPoints;

  if (ascendancy.start !== null && nodes[String(ascendancy.start)]) {
    ascAllocated.add(ascendancy.start);
    const belongsToAsc = (_id: number, node: Poe2TreeNode) =>
      node.a === ascendancy.internal || node.a === ascendancy.name;

    while (ascPointsUsed < ascBudget) {
      const remaining = ascBudget - ascPointsUsed;
      const { dist, prev } = runDijkstraFromSet(nodes, ascAllocated, belongsToAsc, remaining);

      const notableTargets: { id: number; score: number }[] = [];
      for (const [id, d] of dist) {
        if (d <= 0 || d > remaining) continue;
        const node = nodes[String(id)];
        if (!node || node.t !== 'notable') continue;
        const s = Math.max(0.5, scoreNode(node, damageStyle, defenseStyle, opts.leagueMode, rng.next()) + 4);
        notableTargets.push({ id, score: s / d });
      }

      if (notableTargets.length > 0) {
        notableTargets.sort((a, b) => b.score - a.score);
        const target = rng.weighted(
          notableTargets.slice(0, Math.min(4, notableTargets.length)),
          (c) => Math.max(0.1, c.score),
        ) ?? notableTargets[0];
        const path = reconstructPath(target.id, ascAllocated, prev);
        if (path.length === 0 || path.length > remaining) break;
        for (const pid of path) {
          if (!ascAllocated.has(pid)) {
            ascAllocated.add(pid);
            ascNodesOut.push(pid);
            ascPointsUsed += 1;
          }
        }
        continue;
      }

      // Fill any leftover ascendancy points with adjacent small nodes.
      const fallback: { id: number; score: number }[] = [];
      for (const [id, d] of dist) {
        if (d !== 1) continue;
        const node = nodes[String(id)];
        if (!node) continue;
        fallback.push({ id, score: scoreNode(node, damageStyle, defenseStyle, opts.leagueMode, rng.next()) + 2 });
      }
      if (fallback.length === 0) break;
      fallback.sort((a, b) => b.score - a.score);
      ascAllocated.add(fallback[0].id);
      ascNodesOut.push(fallback[0].id);
      ascPointsUsed += 1;
    }
  }

  // Build final node list (excluding class start and ascStart).
  const mainNodeIds = [...allocated]
    .filter((id) => id !== classData.start)
    .sort((a, b) => a - b);
  ascNodesOut.sort((a, b) => a - b);
  const allAllocated = [...mainNodeIds, ...ascNodesOut].sort((a, b) => a - b);

  const { attributeChoices, strNodes, dexNodes, intNodes } = chooseAttributeAllocations(
    nodes,
    mainNodeIds,
    classData,
    damageStyle,
    defenseStyle,
    rng.fork('attrs'),
  );

  const attributes = tallyAttributes(classData, nodes, allAllocated, attributeChoices);
  const jewelSockets = mainNodeIds.filter((id) => nodes[String(id)]?.t === 'jewel');
  const keystones = mainNodeIds
    .filter((id) => nodes[String(id)]?.t === 'keystone')
    .map((id) => nodes[String(id)].n);
  const notables = mainNodeIds
    .filter((id) => nodes[String(id)]?.t === 'notable')
    .map((id) => nodes[String(id)].n);
  const ascendancyNotables = ascNodesOut
    .filter((id) => nodes[String(id)]?.t === 'notable')
    .map((id) => nodes[String(id)].n);

  return {
    classId: classData.id,
    classInternalId: classData.integerId,
    ascendClassId: ascendancy.id,
    ascendancyInternalId: ascendancy.internalId,
    nodes: allAllocated,
    ascendancyNodes: ascNodesOut,
    pointsUsed,
    pointsBudget,
    ascPointsUsed,
    attributeChoices,
    strNodes,
    dexNodes,
    intNodes,
    jewelSockets,
    attributes,
    summary: {
      keystones,
      notables,
      ascendancyNotables,
    },
  };
}
