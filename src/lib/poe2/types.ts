// Data and build types for the Path of Exile 2 engine.
import type { AscendancyData, ClassData, TreeData, TreeNode } from '../types.ts';

export type Poe2AttrChoice = 'str' | 'dex' | 'int';

export type Poe2DamageStyle = 'attack' | 'spell' | 'minion' | 'totem' | 'dot';
export type Poe2DefenseStyle = 'armour' | 'evasion' | 'es' | 'hybrid';
export type Poe2LeagueMode = 'softcore' | 'hardcore';
export type Poe2EconomyMode = 'ssf' | 'trade';

export type Poe2TargetStatKey =
  | 'minHp'
  | 'minDps'
  | 'minPhysMaxHit'
  | 'minEleMaxHit'
  | 'minChaosMaxHit'
  | 'minSpirit'
  | 'minEvasion'
  | 'minBlock';

export type Poe2BuildTargets = Partial<Record<Poe2TargetStatKey, number>>;

export type Poe2RerollOp =
  | { kind: 'item'; itemId: number; seed: string }
  | { kind: 'support'; groupIdx: number; gemIdx: number; seed: string }
  | { kind: 'tree'; seed: string };

export interface Poe2CalcConfig {
  combatBuffs: boolean;
  charmsActive: boolean;
  enduranceCharges: boolean;
  frenzyCharges: boolean;
  powerCharges: boolean;
  cursesActive: boolean;
  killedRecently: boolean;
  hitRecently: boolean;
  onslaught: boolean;
  enemyShocked: boolean;
}

export interface Poe2ProjectedDefenses {
  maxLife: number;
  lifePct: number;
  maxEs: number;
  esPct: number;
  maxMana: number;
  manaPct: number;
  armour: number;
  evasion: number;
  evadeChancePct: number;
  blockChancePct: number;
  maxFireRes: number;
  maxColdRes: number;
  maxLightRes: number;
  maxChaosRes: number;
  effEleRes: number;
  effChaosRes: number;
  physMaxHit: number;
  eleMaxHit: number;
  chaosMaxHit: number | null;
}

export interface Poe2ProjectedOffense {
  dpsMode: 'Hit DPS' | 'DoT DPS' | 'Minion DPS' | 'Totem DPS';
  skillLevel: number;
  hitDmg: number;
  rateLabel: string;
  incDamagePct: number;
  critChancePct: number;
  critMultiPct: number;
  totalDps: number;
}

export type Poe2WeaponSetup =
  | 'bow_quiver'
  | 'crossbow'
  | 'quarterstaff'
  | 'staff'
  | 'wand_focus'
  | 'wand_sceptre'
  | 'sceptre_shield'
  | 'mace_shield'
  | 'two_hand_mace'
  | 'spear_buckler'
  | 'sword_shield'
  | 'two_hand_sword'
  | 'axe_shield'
  | 'two_hand_axe'
  | 'claw_shield'
  | 'dagger_focus'
  | 'flail_shield'
  | 'talisman';

export interface Poe2TreeNode extends TreeNode {
  attr?: 1;
}

export interface Poe2AscendancyData extends AscendancyData {
  internalId: string;
}

export interface Poe2ClassData extends ClassData {
  integerId: number;
  ascendancies: Poe2AscendancyData[];
}

export interface Poe2TreeData extends TreeData {
  display: string;
  targetVersion: string;
  classes: Poe2ClassData[];
  nodes: Record<string, Poe2TreeNode>;
}

export interface Poe2GemData {
  key: string;
  gameId: string;
  variantId: string;
  skillId: string;
  name: string;
  gemType?: string;
  tags: string[];
  tagString?: string;
  weaponReqs?: string[];
  str: number;
  dex: number;
  int: number;
  maxLevel: number;
  tier?: number;
  support: boolean;
  color: number;
  types: string[];
  minionTypes?: string[];
  require?: string[];
  exclude?: string[];
  add?: string[];
  gemFamily?: string[];
  spiritCost?: number;
  levelReq?: number;
  description?: string;
}

export interface Poe2BaseData {
  name: string;
  type: string;
  subType?: string;
  tags: string[];
  req: { level?: number; str?: number; dex?: number; int?: number } | unknown[];
  implicit?: string;
  sockets?: number;
  weapon?: {
    PhysicalMin?: number;
    PhysicalMax?: number;
    CritChanceBase?: number;
    AttackRateBase?: number;
    Range?: number;
  };
  armour?: Record<string, number>;
  flask?: Record<string, unknown>;
  charm?: Record<string, unknown>;
  spirit?: number;
}

export interface Poe2ModData {
  id: string;
  t: 'P' | 'S';
  affix: string;
  lines: string[];
  lvl: number;
  group: string;
  wk: string[];
  wv: number[];
  tags?: string[];
}

export interface Poe2RuneData {
  name: string;
  slot: string;
  type: 'Rune' | 'SoulCore';
  lines: string[];
  levelReq: number;
}

export interface Poe2UniqueData {
  name: string;
  base: string;
  type: string;
  implicits: string[];
  explicits: string[];
  variants?: string[];
  levelReq?: number;
  source?: string;
  league?: string;
}

export interface Poe2GameData {
  tree: Poe2TreeData;
  gems: Poe2GemData[];
  bases: Record<string, Poe2BaseData>;
  mods: {
    item: Poe2ModData[];
    flask: Poe2ModData[];
    charm: Poe2ModData[];
    jewel: Poe2ModData[];
    runes: Poe2RuneData[];
  };
  uniques: Poe2UniqueData[];
}

export interface Poe2BuildOptions {
  seed: string;
  leagueMode: Poe2LeagueMode;
  economy: Poe2EconomyMode;
  classId: number | 'random';
  ascendancyIndex: number | 'random';
  level: number;
  damageStyle: Poe2DamageStyle | 'random';
  defenseStyle: Poe2DefenseStyle | 'random';
  targets?: Poe2BuildTargets;
}

export interface Poe2GeneratedTree {
  classId: number;
  classInternalId: number;
  ascendClassId: number;
  ascendancyInternalId: string;
  nodes: number[];
  ascendancyNodes: number[];
  pointsUsed: number;
  pointsBudget: number;
  ascPointsUsed: number;
  attributeChoices: Record<number, Poe2AttrChoice>;
  strNodes: number[];
  dexNodes: number[];
  intNodes: number[];
  jewelSockets: number[];
  attributes: { str: number; dex: number; int: number };
  summary: {
    keystones: string[];
    notables: string[];
    ascendancyNotables: string[];
  };
}

export interface Poe2SkillGemInstance {
  gem: Poe2GemData;
  level: number;
  quality: number;
  enabled: boolean;
}

export interface Poe2SkillGroup {
  label: string;
  enabled: boolean;
  includeInFullDps: boolean;
  spiritCost: number;
  gems: Poe2SkillGemInstance[];
}

export interface Poe2GeneratedSkills {
  mainSkill: Poe2GemData;
  weaponSetup: Poe2WeaponSetup;
  groups: Poe2SkillGroup[];
  spiritUsed: number;
  spiritBudget: number;
}

export interface Poe2GeneratedItem {
  id: number;
  slot: string;
  rarity: 'UNIQUE' | 'RARE' | 'MAGIC';
  name: string;
  baseName: string;
  base: Poe2BaseData;
  itemLevel: number;
  quality: number;
  sockets: string;
  charmSlots?: number;
  runes: { name: string; lines: string[] }[];
  implicits: string[];
  explicits: string[];
  rawText: string;
  jewelNodeId?: number;
}

export interface Poe2GeneratedGear {
  items: Poe2GeneratedItem[];
  slotMap: Record<string, number>;
  jewelMap: Record<string, number>;
  spiritFromGear: number;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  attributes: { str: number; dex: number; int: number };
  requiredAttributes: { str: number; dex: number; int: number };
}

export interface Poe2GeneratedBuild {
  options: Poe2BuildOptions;
  classData: Poe2ClassData;
  ascendancy: Poe2AscendancyData;
  damageStyle: Poe2DamageStyle;
  defenseStyle: Poe2DefenseStyle;
  title: string;
  tree: Poe2GeneratedTree;
  skills: Poe2GeneratedSkills;
  gear: Poe2GeneratedGear;
  defenses: Poe2ProjectedDefenses;
  offense: Poe2ProjectedOffense;
  rerolls?: Poe2RerollOp[];
  xml: string;
  pobCode: string;
}
