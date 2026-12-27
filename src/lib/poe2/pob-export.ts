import { encodePobCode } from '../pob-export.ts';
import type { Poe2CalcConfig, Poe2GeneratedBuild, Poe2GeneratedTree, Poe2TreeData } from './types.ts';

export { encodePobCode };

function bytesToUrlBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Encodes a PoE 2 passive tree in PoB2's v6 URL format (matching PassiveSpecClass:EncodeURL).
 */
export function encodePoe2TreeUrl(tree: Poe2GeneratedTree): string {
  const validNodes = [...tree.nodes]
    .filter((id) => id >= 0 && id < 65536)
    .sort((a, b) => a - b)
    .slice(0, 255);
  const bytes: number[] = [
    0, 0, 0, 6,
    tree.classId & 0xff,
    tree.ascendClassId & 0xff,
    validNodes.length & 0xff,
  ];
  for (const id of validNodes) {
    bytes.push((id >> 8) & 0xff, id & 0xff);
  }
  // 0 cluster nodes, 0 masteries
  bytes.push(0, 0);
  return `https://www.pathofexile.com/passive-skill-tree/${bytesToUrlBase64(new Uint8Array(bytes))}`;
}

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

export function getPoe2WikiUrl(title: string): string {
  const slug = title.trim().replace(/\s+/g, '_');
  return `https://www.poe2wiki.net/wiki/${encodeURI(slug)}`;
}

export function buildPoe2PobXml(
  build: Omit<Poe2GeneratedBuild, 'xml' | 'pobCode'>,
  treeData: Poe2TreeData,
  calcConfig?: Poe2CalcConfig,
): string {
  const { options, classData, ascendancy, damageStyle, defenseStyle, title, tree, skills, gear, defenses, offense } = build;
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
  lines.push(`\t\t\t<URL>${escText(encodePoe2TreeUrl(tree))}</URL>`);
  const jewelEntries = Object.entries(gear.jewelMap).sort(([a], [b]) => Number(a) - Number(b));
  if (jewelEntries.length > 0) {
    lines.push('\t\t\t<Sockets>');
    for (const [nodeIdStr, itemId] of jewelEntries) {
      lines.push(`\t\t\t\t<Socket nodeId="${nodeIdStr}" itemId="${itemId}"/>`);
    }
    lines.push('\t\t\t</Sockets>');
  } else {
    lines.push('\t\t\t<Sockets/>');
  }
  lines.push('\t\t\t<Overrides>');
  lines.push(
    `\t\t\t\t<AttributeOverride strNodes="${tree.strNodes.join(',')}" dexNodes="${tree.dexNodes.join(',')}" intNodes="${tree.intNodes.join(',')}"/>`,
  );
  lines.push('\t\t\t</Overrides>');
  lines.push('\t\t</Spec>');
  lines.push('\t</Tree>');

  lines.push('\t<Skills activeSkillSet="1" defaultGemLevel="normalMaximum" defaultGemQuality="20" sortGemsByDPS="true" showSupportGemTypes="ALL">');
  lines.push('\t\t<SkillSet id="1" title="Default">');
  for (const grp of skills.groups) {
    lines.push(
      `\t\t\t<Skill enabled="${grp.enabled}" includeInFullDPS="${grp.includeInFullDps}" label="${escAttr(grp.label)}" set1="true" set2="true" mainActiveSkill="1" mainActiveSkillCalcs="1">`,
    );
    for (const gi of grp.gems) {
      lines.push(
        `\t\t\t\t<Gem nameSpec="${escAttr(gi.gem.name)}" skillId="${escAttr(gi.gem.skillId)}" gemId="${escAttr(gi.gem.gameId)}" variantId="${escAttr(gi.gem.variantId)}" level="${gi.level}" quality="${gi.quality}" enabled="${gi.enabled}" enableGlobal1="true" enableGlobal2="false" count="1"/>`,
      );
    }
    lines.push('\t\t\t</Skill>');
  }
  lines.push('\t\t</SkillSet>');
  lines.push('\t</Skills>');

  lines.push('\t<Items activeItemSet="1" useSecondWeaponSet="false" showStatDifferences="true">');
  for (const item of gear.items) {
    lines.push(`\t\t<Item id="${item.id}">`);
    lines.push(escText(item.rawText));
    lines.push('\t\t</Item>');
  }
  lines.push('\t\t<ItemSet id="1" title="Default" useSecondWeaponSet="false">');
  for (const [slotName, itemId] of Object.entries(gear.slotMap)) {
    lines.push(`\t\t\t<Slot name="${escAttr(slotName)}" itemId="${itemId}"/>`);
  }
  lines.push('\t\t</ItemSet>');
  lines.push('\t</Items>');

  lines.push('\t<Config activeConfigSet="1">');
  lines.push('\t\t<ConfigSet id="1" title="Default">');
  if (options.leagueMode === 'hardcore') {
    lines.push('\t\t\t<Input name="conditionEnemyRareOrUnique" boolean="true"/>');
  }
  if (calcConfig) {
    if (calcConfig.enduranceCharges) lines.push('\t\t\t<Input name="useEnduranceCharges" boolean="true"/>');
    if (calcConfig.frenzyCharges) lines.push('\t\t\t<Input name="useFrenzyCharges" boolean="true"/>');
    if (calcConfig.powerCharges) lines.push('\t\t\t<Input name="usePowerCharges" boolean="true"/>');
    if (calcConfig.killedRecently) lines.push('\t\t\t<Input name="conditionKilledRecently" boolean="true"/>');
    if (calcConfig.hitRecently) lines.push('\t\t\t<Input name="conditionHitRecently" boolean="true"/>');
    if (calcConfig.onslaught) lines.push('\t\t\t<Input name="buffOnslaught" boolean="true"/>');
    if (calcConfig.enemyShocked) lines.push('\t\t\t<Input name="conditionEnemyShocked" boolean="true"/>');
  }
  lines.push('\t\t</ConfigSet>');
  lines.push('\t</Config>');

  const mainGems = skills.groups[0]?.gems.map((g) => g.gem.name).join(' - ') ?? skills.mainSkill.name;
  const notes = [
    title,
    `Seed: ${options.seed}`,
    `Mode: ${options.leagueMode.toUpperCase()} / ${options.economy.toUpperCase()} | Level ${options.level}`,
    `Class: ${classData.name} (${ascendancy.name})`,
    `Style: ${damageStyle.toUpperCase()} | Defense: ${defenseStyle.toUpperCase()} | Weapon: ${skills.weaponSetup}`,
    `Main Setup: ${mainGems}`,
    `Projected ${offense.dpsMode}: ${offense.totalDps.toLocaleString()} DPS`,
    `Pool: ${defenses.maxLife.toLocaleString()} HP / ${defenses.maxEs.toLocaleString()} ES | Max Hits: ${defenses.physMaxHit.toLocaleString()} Phys / ${defenses.eleMaxHit.toLocaleString()} Ele / ${defenses.chaosMaxHit === null ? 'Immune' : defenses.chaosMaxHit.toLocaleString()} Chaos`,
    `Spirit: ${skills.spiritUsed}/${skills.spiritBudget}`,
    `Passive Points: ${tree.pointsUsed}/${tree.pointsBudget} | Ascendancy: ${tree.ascPointsUsed}/${treeData.points.ascendancyPoints}`,
    `Attributes (base + tree + gear): ${gear.attributes.str} Str / ${gear.attributes.dex} Dex / ${gear.attributes.int} Int`,
    `Est. Resists (after -60% campaign): ${gear.resists.fire}% Fire / ${gear.resists.cold}% Cold / ${gear.resists.lightning}% Lightning / ${gear.resists.chaos}% Chaos`,
    `Keystones: ${tree.summary.keystones.length ? tree.summary.keystones.join(', ') : 'None'}`,
  ].join('\n');
  lines.push(`\t<Notes>${escText(notes)}</Notes>`);

  lines.push('</PathOfBuilding2>');
  return lines.join('\n');
}
