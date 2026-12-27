export interface ParsedTreeVersion {
  version: string;
  display: string;
  urlVersion: string;
}

export interface LocalDataSnapshot {
  version: string;
  display: string;
  urlVersion: string;
  nodes: number;
  gems: number;
  bases: number;
  mods: number;
  uniques: number;
  minions: number;
  pantheons: number;
}

export interface ParsedPoe2TreeVersion {
  version: string;
  display: string;
  targetVersion: string;
}

export interface LocalPoe2DataSnapshot {
  version: string;
  display: string;
  targetVersion: string;
  nodes: number;
  classes: number;
  gems: number;
  bases: number;
  mods: number;
  runes: number;
  uniques: number;
}

export function parseGameVersionsLua(src: string): ParsedTreeVersion;
export function readLocalDataSnapshot(root: string): LocalDataSnapshot;
export function getLocalPobCommit(root: string): Promise<string | null>;
export function parsePoe2GameVersionsLua(src: string): ParsedPoe2TreeVersion;
export function readLocalPoe2DataSnapshot(root: string): LocalPoe2DataSnapshot;
