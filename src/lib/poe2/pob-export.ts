import { encodePobCode } from '../pob-export.ts';
import type { Poe2GeneratedBuild, Poe2TreeData } from './types.ts';

export { encodePobCode };

function escAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildPoe2PobXml(build: Omit<Poe2GeneratedBuild, 'xml' | 'pobCode'>, treeData: Poe2TreeData): string {
  const { options, classData, ascendancy, damageStyle, defenseStyle, title, tree } = build;
  const lines: string[] = [];

  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<PathOfBuilding2>');

  lines.push(
    `\t<Build level="${options.level}" targetVersion="${escAttr(treeData.targetVersion)}" viewMode="TREE" className="${escAttr(classData.name)}" ascendClassName="${escAttr(ascendancy.name)}" mainSocketGroup="1" characterLevelAutoMode="false"/>`,
  );

  lines.push('\t<Tree activeSpec="1">');
  lines.push(
    `\t\t<Spec title="Randomized PoE2 (${escAttr(options.leagueMode.toUpperCase())} ${escAttr(options.economy.toUpperCase())})" treeVersion="${escAttr(treeData.version)}" classId="${tree.classId}" ascendClassId="${tree.ascendClassId}" classInternalId="${tree.classInternalId}" ascendancyInternalId="${escAttr(tree.ascendancyInternalId)}" secondaryAscendClassId="0" nodes="${tree.nodes.join(',')}" masteryEffects="">`,
  );
  lines.push('\t\t\t<Sockets/>');
  lines.push('\t\t\t<Overrides>');
  lines.push(
    `\t\t\t\t<AttributeOverride strNodes="${tree.strNodes.join(',')}" dexNodes="${tree.dexNodes.join(',')}" intNodes="${tree.intNodes.join(',')}"/>`,
  );
  lines.push('\t\t\t</Overrides>');
  lines.push('\t\t</Spec>');
  lines.push('\t</Tree>');

  lines.push('\t<Skills activeSkillSet="1">');
  lines.push('\t\t<SkillSet id="1" title="Default"/>');
  lines.push('\t</Skills>');

  lines.push('\t<Items activeItemSet="1">');
  lines.push('\t\t<ItemSet id="1" title="Default"/>');
  lines.push('\t</Items>');

  lines.push('\t<Config activeConfigSet="1">');
  lines.push('\t\t<ConfigSet id="1" title="Default"/>');
  lines.push('\t</Config>');

  const notes = [
    title,
    `Seed: ${options.seed}`,
    `Mode: ${options.leagueMode.toUpperCase()} / ${options.economy.toUpperCase()} | Level ${options.level}`,
    `Class: ${classData.name} (${ascendancy.name})`,
    `Style: ${damageStyle.toUpperCase()} | Defense: ${defenseStyle.toUpperCase()}`,
    `Passive Points: ${tree.pointsUsed}/${tree.pointsBudget} | Ascendancy: ${tree.ascPointsUsed}/${treeData.points.ascendancyPoints}`,
    `Attributes (base + tree): ${tree.attributes.str} Str / ${tree.attributes.dex} Dex / ${tree.attributes.int} Int`,
    `Attribute Nodes: ${tree.strNodes.length} Str / ${tree.dexNodes.length} Dex / ${tree.intNodes.length} Int`,
    `Keystones: ${tree.summary.keystones.length ? tree.summary.keystones.join(', ') : 'None'}`,
    `Note: Milestone 1 exports the passive tree, ascendancy, and attribute node choices.`,
  ].join('\n');
  lines.push(`\t<Notes>${escText(notes)}</Notes>`);

  lines.push('</PathOfBuilding2>');
  return lines.join('\n');
}
