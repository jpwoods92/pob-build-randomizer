// Data and build types for the Path of Exile 2 engine (Milestone 1).
import type { AscendancyData, ClassData, TreeData, TreeNode } from '../types.ts';

export type Poe2AttrChoice = 'str' | 'dex' | 'int';

export type Poe2DamageStyle = 'attack' | 'spell' | 'minion' | 'totem' | 'dot';
export type Poe2DefenseStyle = 'armour' | 'evasion' | 'es' | 'hybrid';
export type Poe2LeagueMode = 'softcore' | 'hardcore';
export type Poe2EconomyMode = 'ssf' | 'trade';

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

export interface Poe2GameData {
  tree: Poe2TreeData;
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

export interface Poe2GeneratedBuild {
  options: Poe2BuildOptions;
  classData: Poe2ClassData;
  ascendancy: Poe2AscendancyData;
  damageStyle: Poe2DamageStyle;
  defenseStyle: Poe2DefenseStyle;
  title: string;
  tree: Poe2GeneratedTree;
  xml: string;
  pobCode: string;
}
