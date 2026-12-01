import type { GameData, GemData } from './types.ts';
import type { BuildArchetype } from './archetype.ts';
import {
  applySocketsToItem,
  formatItemSockets,
  getGearSocketSpecs,
  type GeneratedGear,
  type ItemSocketSpec,
} from './items.ts';
import type { Rng } from './rng.ts';

export interface GemInstance {
  gem: GemData;
  level: number;
  quality: number;
  enabled: boolean;
}

export interface SocketGroup {
  label: string;
  slot: string;
  enabled: boolean;
  includeInFullDps: boolean;
  gems: GemInstance[];
}

export interface GeneratedSkills {
  groups: SocketGroup[];
  mainSocketGroupIndex: number;
  slotSockets: Record<string, string>; // e.g. { "Body Armour": "R-R-G-B-B-G" }
  manaReservedPct: number;
  maxReq: { str: number; dex: number; int: number };
}

function evalSkillExpr(expr: string[] | undefined, activeTypes: Set<string>): boolean {
  if (!expr || expr.length === 0) return true;
  const stack: boolean[] = [];
  for (const tok of expr) {
    if (tok === 'OR') {
      const b = stack.pop() ?? false;
      const a = stack.pop() ?? false;
      stack.push(a || b);
    } else if (tok === 'AND') {
      const b = stack.pop() ?? false;
      const a = stack.pop() ?? false;
      stack.push(a && b);
    } else if (tok === 'NOT') {
      const a = stack.pop() ?? false;
      stack.push(!a);
    } else {
      stack.push(activeTypes.has(tok));
    }
  }
  return stack.some(Boolean);
}

export function canSupportSkill(
  support: GemData,
  active: GemData,
  extraAddedTypes: string[] = [],
): boolean {
  if (!support.support) return false;
  const types = new Set([...active.types, ...extraAddedTypes]);
  // Minion skills also expose minionSkillTypes when relevant unless ignoreMinionTypes
  if (!active.ignoreMinionTypes && active.minionTypes) {
    for (const mt of active.minionTypes) types.add(mt);
  }
  const reqOk = !support.require || support.require.length === 0 || evalSkillExpr(support.require, types);
  if (!reqOk) return false;
  if (support.exclude && support.exclude.length > 0 && evalSkillExpr(support.exclude, types)) {
    return false;
  }
  return true;
}

function colorChar(color: number): 'R' | 'G' | 'B' | 'W' {
  if (color === 1) return 'R';
  if (color === 2) return 'G';
  if (color === 3) return 'B';
  return 'W';
}

function scoreSupportForMain(sup: GemData, arch: BuildArchetype): number {
  const name = sup.name;
  // Filter out pure utility/trigger/meme/non-DPS supports
  if (/Cast on|Cast when|Cast While|Spellslinger|Hextouch|Mark On Hit|Generosity|Guardian's Blessing|Meat Shield|Elemental Army|Item Rarity|Mana Leech|Life Leech|Life Gain on Hit|Stun$|Endurance Charge on Melee Stun|Knockback|Blind|Chance to Flee|Block Chance Reduction|Additional Accuracy|Second Wind|Swiftbrand|Arcane Surge|Urgent Orders|Corrupting Cry|Autoexertion|Summon Phantasm|Pacifism|Invert the Rules|Cull the Weak|Hallow|Foulgrasp|Hextoad|Hexpass|Hex Bloom|Blessed Call|Devour|Greater Devour|Crystalfall|Excommunicate|Exemplar|Machinations|Invention|Transfusion|Communion|Companionship|Congregation|Scornful Herald|Manaforged Arrows|Frigid Bond|Flamewood|Overloaded Intensity|Living Lightning|Voidstorm|Void Shockwave|Bonespire|Eclipse|Fissure|Windburst|Kinetic Instability|Greater Kinetic Instability|Prismatic Burst|Coursing Current|Eldritch Blasphemy|Gluttony|Overheat|Sacred Wisps|Arrogance|Divine Blessing|Eternal Blessing|Cursed Ground|Archmage/.test(name)) {
    return 0;
  }
  if (/Lifetap|Culling Strike/.test(name)) {
    if (name === 'Lifetap' && arch.defenseStyle === 'es') return 0;
    return name === 'Lifetap' && arch.options.leagueMode === 'hardcore' ? 14 : 6;
  }
  if (name === 'Bloodthirst' && arch.defenseStyle === 'es') return 0;
  if (/Trap$|Cluster Traps|Multiple Traps|Trap and Mine|Charged Traps|Advanced Traps/.test(name) && arch.damageStyle !== 'trap_mine') return 0;
  if (/Mine$|High-Impact Mine|Blastchain Mine|Locus Mine|Minefield|Swift Assembly|Charged Mines/.test(name) && arch.damageStyle !== 'trap_mine') return 0;
  if (/Spell Totem|Ballista Totem|Multiple Totems|Focused Ballista|Earthbreaker/.test(name) && arch.damageStyle !== 'totem') return 0;

  // Summoner-only / player-only supports do not buff minion attacks/spells
  if (arch.damageStyle === 'minion' && /Rage|Behead|Controlled Destruction|Spell Echo|Greater Spell Echo|Unleash|Greater Unleash|Intensify|Pinpoint|Spellblade|Energy Leech|Focused Channelling|Infused Channelling|Spell Cascade|Greater Spell Cascade|Shockwave|Momentum|Close Combat|Overexertion/.test(name)) {
    return 0;
  }

  let score = 10;
  const isTrade = arch.options.economy === 'trade';
  const isAwakened = sup.tags.includes('awakened');
  const isExceptional = sup.tags.includes('exceptional');

  if (isAwakened && !isTrade) return 0; // No awakened gems in SSF
  if (isExceptional && !isTrade) score *= 0.1;
  if (isAwakened && isTrade) score *= 1.45;

  // Anti-synergies & element/ailment/conversion-specific guards
  const hasFire = arch.elements.includes('fire');
  const hasCold = arch.elements.includes('cold');
  const hasLight = arch.elements.includes('lightning');
  const hasPhys = arch.elements.includes('physical');
  const hasChaos = arch.elements.includes('chaos');
  const hasEle = hasFire || hasCold || hasLight;
  const isPurePhys = arch.elements.length === 1 && hasPhys;

  if (name.includes('Brutality') && !isPurePhys) return 0;
  if (name.includes('Void Manipulation') && !hasChaos) return 0;
  if (name.includes('Added Chaos Damage') && !hasChaos) return 0;
  if (name.includes('Added Fire Damage') && !hasFire) return 0;
  if (name.includes('Added Cold Damage') && !hasCold) return 0;
  if (name.includes('Added Lightning Damage') && !hasLight) return 0;
  if (name === 'Physical to Lightning' && !(hasPhys && hasLight)) return 0;
  if (name === 'Cold to Fire' && !(hasCold && hasFire)) return 0;
  if (name === 'Fire Penetration' && (!hasFire || arch.damageStyle === 'dot')) return 0;
  if (name === 'Cold Penetration' && (!hasCold || arch.damageStyle === 'dot')) return 0;
  if (name === 'Lightning Penetration' && (!hasLight || arch.damageStyle === 'dot')) return 0;
  if (name === 'Elemental Penetration' && (!hasEle || arch.damageStyle === 'dot')) return 0;
  if (/Combustion|Immolate|Controlled Blaze|Ignite Proliferation|Burning Damage|Infernal Legion/.test(name) && !hasFire) return 0;
  if (/Hypothermia|Ice Bite|Bonechill|Frostmage/.test(name) && !hasCold) return 0;
  if (/Innervate|Overcharge/.test(name) && !hasLight) return 0;
  if (/Chance to Poison|Vile Toxins|Lethal Dose/.test(name) && !(hasChaos || (hasPhys && arch.damageStyle === 'dot'))) return 0;
  if (name.includes('Withering Touch') && !hasChaos) return 0;
  if (name === 'Decay' && (!hasChaos || arch.damageStyle !== 'dot')) return 0;
  if (name === 'Sacrifice' && (!hasChaos || arch.defenseStyle === 'es' || !arch.mainSkill.tags.includes('spell'))) return 0;
  if (/Melee Physical Damage|Maim|Close Combat|Bloodthirst|Trauma/.test(name) && !hasPhys) return 0;
  if (name === 'Impale' && (!hasPhys || arch.damageStyle !== 'attack')) return 0;
  if (/Chance to Bleed|Bloodlust|Rupture/.test(name) && !(hasPhys && arch.damageStyle === 'dot' && arch.mainSkill.tags.includes('attack'))) return 0;
  if (name === 'Vicious Projectiles' && !hasPhys && !hasChaos) return 0;
  if (name === 'Elemental Damage with Attacks' && !hasEle) return 0;
  if (/Elemental Proliferation|Elemental Focus/.test(name) && !hasEle) return 0;
  if (name === 'Controlled Destruction' && !arch.mainSkill.tags.includes('spell')) return 0;
  if (name === 'Iron Grip' && arch.primaryAttr !== 'str') return 0;
  if (name === 'Iron Will' && arch.primaryAttr !== 'str') return 0;
  if ((name.includes('Trinity') || name.includes('Unholy Trinity')) && arch.elements.length < 2) return 0;
  if ((name.includes('Overexertion') || name.includes('Fist of War')) && !arch.mainSkill.tags.includes('slam')) return 0;
  const isNonAilmentFireDot = /^(Righteous Fire|Scorching Ray)/.test(arch.mainSkill.name);
  if (name.includes('Energy Leech') && arch.defenseStyle === 'life') return 0;
  if (name.includes('Elemental Focus') && arch.damageStyle === 'dot' && !isNonAilmentFireDot) return 0;
  if (isNonAilmentFireDot && name.includes('Elemental Focus')) score += 40;
  if (/Deadly Ailments|Sadism|Rupture|Ignite Proliferation|Burning Damage|Chance to Bleed|Bloodlust|Decay|Vile Toxins|Critical Strike Affliction|Unbound Ailments|Swift Affliction/.test(name) && arch.damageStyle !== 'dot') return 0;
  if (name.includes('Efficacy') && arch.damageStyle !== 'dot' && !arch.mainSkill.tags.includes('spell')) return 0;
  if (/Elemental Proliferation/.test(name) && arch.damageStyle !== 'dot') return 0;
  if (name.includes('Cruelty') && arch.damageStyle !== 'dot' && !hasPhys) return 2;
  if (name.includes('Concentrated Effect') && arch.options.leagueMode === 'hardcore') score *= 0.85;
  if (name.includes('Greater Multiple Projectiles') && arch.damageStyle === 'dot') score *= 0.4;
  if (arch.trapOrMine === 'trap' && /Mine|Minefield/.test(name)) return 0;
  if (arch.trapOrMine === 'mine' && /Trap/.test(name)) return 0;

  // Crit vs non-crit
  if (arch.critMode === 'crit') {
    if (/Increased Critical Strikes|Increased Critical Damage|Power Charge On Critical|Nightblade/.test(name)) score += 45;
  } else {
    if (/Critical/.test(name)) return 0;
    if (name.includes('Controlled Destruction') || name.includes('Elemental Overload')) score += 35;
  }

  // Element matches
  for (const el of arch.elements) {
    if (el === 'fire' && /Fire Penetration|Added Fire|Burning Damage|Combustion|Immolate/.test(name)) score += 38;
    if (el === 'cold' && /Cold Penetration|Added Cold|Hypothermia|Ice Bite/.test(name)) score += 38;
    if (el === 'lightning' && /Lightning Penetration|Added Lightning|Innervate/.test(name)) score += 38;
    if (el === 'chaos' && /Void Manipulation|Added Chaos|Unbound Ailments|Withering Touch/.test(name)) score += 40;
    if (el === 'physical' && /Brutality|Impale|Maim|Melee Physical Damage|Ruthless|Rage|Pulverise|Fist of War/.test(name)) score += 38;
  }
  if (arch.elements.some((e) => e === 'fire' || e === 'cold' || e === 'lightning')) {
    if (/Elemental Damage with Attacks|Trinity|Elemental Penetration/.test(name)) score += 42;
  }

  // Style matches
  if (arch.damageStyle === 'minion' && /Minion Damage|Feeding Frenzy|Predator|Multistrike|Melee Physical Damage/.test(name)) score += 48;
  if (arch.damageStyle === 'dot' && /Efficacy|Swift Affliction|Unbound Ailments|Deadly Ailments|Burning Damage|Void Manipulation|Ignite Proliferation|Chance to Bleed/.test(name)) score += 45;
  if (arch.damageStyle === 'attack' && /Multistrike|Melee Physical Damage|Close Combat|Fortify|Mirage Archer|Vicious Projectiles|Faster Attacks|Inspiration|Damage on Full Life|Volatility|Returning Projectiles|Barrage/.test(name)) {
    score += 36;
    if (name === 'Fortify' && (arch.options.leagueMode === 'hardcore' || (arch.options.targets?.minPhysMaxHit ?? 0) > 0 || (arch.options.targets?.minEleMaxHit ?? 0) > 0)) {
      score += 28;
    }
  }
  if (arch.damageStyle === 'spell' && /Spell Echo|Unleash|Controlled Destruction|Inspiration|Concentrated Effect|Intensify|Faster Casting|Energy Leech|Spellblade/.test(name)) score += 36;
  if (arch.damageStyle === 'totem' && /Multiple Totems|Spell Totem|Ballista Totem|Focused Ballista/.test(name)) score += 45;
  if (arch.damageStyle === 'trap_mine' && /Trap and Mine Damage|Cluster Traps|Charged Traps|Minefield|High-Impact Mine|Blastchain Mine|Swift Assembly|Charged Mines/.test(name)) score += 45;

  if (arch.damageStyle === 'link_support') {
    if (/Less Duration|Swift Affliction|Pinpoint|Spell Totem/.test(name)) return 0;
    if (/Frigid Bond|More Duration|Empower|Enhance|Inspiration|Faster Casting|Lifetap|Efficacy|Cooldown Recovery/.test(name)) return 55;
    return 4;
  }
  if (name === 'Empower' || name === 'Awakened Empower') {
    score += arch.damageStyle === 'spell' || arch.damageStyle === 'minion' ? 35 : 5;
  }

  return score;
}

function filterMainSupportPool(
  compatibleSupports: GemData[],
  chosenSupports: GemData[],
  arch: BuildArchetype,
): GemData[] {
  const chosenBaseNames = new Set(chosenSupports.map((s) => s.name.replace(/^Awakened /, '')));
  const hasBrutality = chosenSupports.some((s) => s.name === 'Brutality');
  const hasEleSup = chosenSupports.some((s) => /Added (Fire|Cold|Lightning)|Elemental|Penetration|Immolate|Combustion|Hypothermia|Ice Bite|Innervate|Cold to Fire|Physical to Lightning|Trinity/.test(s.name));
  const hasMineOverride = chosenSupports.some((s) => /^(High-Impact Mine|Blastchain Mine|Locus Mine)$/.test(s.name));
  const hasEleFocus = chosenSupports.some((s) => s.name === 'Elemental Focus');
  const hasAilmentSup = chosenSupports.some((s) => /Hypothermia|Ice Bite|Innervate|Combustion|Immolate|Ignite Proliferation|Elemental Proliferation|Unbound Ailments|Bonechill|Overcharge/.test(s.name));
  const hasSinglePen = chosenSupports.find((s) => /^(Fire|Cold|Lightning) Penetration$/.test(s.name))?.name;
  const hasPhysToLight = chosenSupports.some((s) => s.name === 'Physical to Lightning');
  const hasColdToFire = chosenSupports.some((s) => s.name === 'Cold to Fire');
  const hasProjSpread = chosenSupports.some((s) => /^(Greater Multiple Projectiles|Multiple Projectiles|Volley|Greater Volley|Barrage Support)$/.test(s.name));
  const hasRepeat = chosenSupports.some((s) => /^(Spell Echo|Greater Spell Echo|Unleash|Greater Unleash)$/.test(s.name));

  return compatibleSupports.filter((s) => {
    const baseName = s.name.replace(/^Awakened /, '');
    if (chosenBaseNames.has(baseName)) return false;
    if (hasMineOverride && /^(High-Impact Mine|Blastchain Mine|Locus Mine)$/.test(s.name)) return false;
    if (hasProjSpread && /^(Greater Multiple Projectiles|Multiple Projectiles|Volley|Greater Volley|Barrage Support)$/.test(s.name)) return false;
    if (hasRepeat && /^(Spell Echo|Greater Spell Echo|Unleash|Greater Unleash)$/.test(s.name)) return false;
    if (hasBrutality && (/Added (Fire|Cold|Lightning|Chaos)|Elemental|Penetration|Immolate|Combustion|Hypothermia|Ice Bite|Innervate|Cold to Fire|Physical to Lightning|Trinity|Void Manipulation/.test(s.name))) return false;
    if (hasEleSup && s.name === 'Brutality') return false;
    if (hasEleFocus && /Hypothermia|Ice Bite|Innervate|Combustion|Immolate|Ignite Proliferation|Elemental Proliferation|Unbound Ailments|Bonechill|Overcharge/.test(s.name)) return false;
    if (hasAilmentSup && s.name === 'Elemental Focus') return false;
    // Never mix single-element penetration with a different single-element pen or mismatched conversion
    if (hasSinglePen && /^(Fire|Cold|Lightning) Penetration$/.test(s.name) && s.name !== hasSinglePen) return false;
    if (hasSinglePen && hasSinglePen !== 'Lightning Penetration' && s.name === 'Physical to Lightning') return false;
    if (hasSinglePen && hasSinglePen !== 'Fire Penetration' && s.name === 'Cold to Fire') return false;
    if (hasPhysToLight && /^(Fire|Cold) Penetration$/.test(s.name)) return false;
    if (hasColdToFire && /^(Cold|Lightning) Penetration$/.test(s.name)) return false;
    return scoreSupportForMain(s, arch) > 0;
  });
}

function computeSkillsMeta(
  groups: SocketGroup[],
  mainSkill: GemData,
  mainLinks: number,
  slotSpecs?: Record<string, ItemSocketSpec>,
): { slotSockets: Record<string, string>; maxReq: { str: number; dex: number; int: number } } {
  const slotSockets: Record<string, string> = {};
  const maxReq = { str: 0, dex: 0, int: 0 };

  const groupsBySlot = new Map<string, SocketGroup[]>();
  for (const grp of groups) {
    const arr = groupsBySlot.get(grp.slot) ?? [];
    arr.push(grp);
    groupsBySlot.set(grp.slot, arr);

    for (const gi of grp.gems) {
      // Scale attribute requirement with level (approx linear for lvl < 20, 100% at lvl 20)
      const factor = Math.min(1, gi.level / 20);
      const reqScale = 1.55; // PoB / PoE lvl 20 gems peak around ~155 when reqStr=100
      maxReq.str = Math.max(maxReq.str, Math.round((gi.gem.str || 0) * reqScale * factor));
      maxReq.dex = Math.max(maxReq.dex, Math.round((gi.gem.dex || 0) * reqScale * factor));
      maxReq.int = Math.max(maxReq.int, Math.round((gi.gem.int || 0) * reqScale * factor));
    }
  }

  const allSlots = new Set<string>([
    ...groupsBySlot.keys(),
    ...(slotSpecs ? Object.keys(slotSpecs) : []),
  ]);

  for (const slot of allSlots) {
    const slotGroups = groupsBySlot.get(slot) ?? [];
    const spec = slotSpecs?.[slot];
    if (spec) {
      if (slotGroups.length === 0) {
        const formatted = formatItemSockets(spec, [], 0, colorChar(mainSkill.color));
        if (formatted) slotSockets[slot] = formatted;
        continue;
      }
      const parts: string[] = [];
      let usedGemSockets = 0;
      for (const grp of slotGroups) {
        const avail = Math.max(0, spec.maxGemSockets - usedGemSockets);
        if (avail <= 0) break;
        const colors = grp.gems
          .slice(0, avail)
          .map((gi) => spec.fixedColor ?? colorChar(gi.gem.color));
        if (grp.includeInFullDps) {
          const fallback = spec.fixedColor ?? colorChar(mainSkill.color);
          while (colors.length < spec.maxGemSockets) colors.push(fallback);
          const linkLen = spec.linkedByDefault
            ? colors.length
            : Math.min(colors.length, Math.max(1, mainLinks));
          if (linkLen >= 2) {
            parts.push(colors.slice(0, linkLen).join('-'));
            for (let i = linkLen; i < colors.length; i++) parts.push(colors[i]);
          } else {
            parts.push(...colors);
          }
          usedGemSockets += colors.length;
        } else if (colors.length > 0) {
          parts.push(colors.length >= 2 ? colors.join('-') : colors[0]);
          usedGemSockets += colors.length;
        }
      }
      const padColor = spec.fixedColor
        ?? (slotGroups[0]?.gems[0] ? colorChar(slotGroups[0].gems[0].gem.color) : 'R');
      for (let i = usedGemSockets; i < spec.maxGemSockets; i++) {
        parts.push(padColor);
      }
      for (let i = 0; i < spec.abyssalSockets; i++) {
        parts.push('A');
      }
      if (parts.length > 0) slotSockets[slot] = parts.join(' ');
    } else {
      const parts: string[] = [];
      for (const grp of slotGroups) {
        const colors = grp.gems.map((gi) => colorChar(gi.gem.color));
        if (grp.includeInFullDps || grp.slot === 'Body Armour') {
          // Always give Body Armour 6 sockets (with mainLinks linked)
          while (colors.length < 6) colors.push(colorChar(mainSkill.color));
          const linked = colors.slice(0, mainLinks).join('-');
          const unlinked = colors.slice(mainLinks).join(' ');
          parts.push(unlinked ? `${linked} ${unlinked}` : linked);
        } else if (colors.length > 0) {
          parts.push(colors.join('-'));
        }
      }
      if (parts.length > 0) slotSockets[slot] = parts.join(' ');
    }
  }
  return { slotSockets, maxReq };
}

export function isMandatoryTotemSupport(arch: BuildArchetype, gemName: string): boolean {
  return (
    arch.damageStyle === 'totem'
    && !arch.mainSkill.tags.includes('totem')
    && (gemName === 'Spell Totem' || gemName === 'Ballista Totem')
  );
}

export function generateSkills(data: GameData, arch: BuildArchetype, rng: Rng): GeneratedSkills {
  const byName = new Map<string, GemData>();
  for (const g of data.gems) {
    if (!byName.has(g.name)) byName.set(g.name, g);
  }
  const getGem = (name: string): GemData | undefined => byName.get(name);
  const isTrade = arch.options.economy === 'trade';
  const isHC = arch.options.leagueMode === 'hardcore';
  const baseGemLevel = Math.min(20, Math.max(18, arch.options.level - 70));
  const mainLevel = isTrade && rng.chance(0.45) ? 21 : baseGemLevel;
  const gemQual = isTrade ? 20 : rng.pick([0, 14, 20]);

  const groups: SocketGroup[] = [];

  // 1. Main Skill Setup (Body Armour)
  const mainLinks = isTrade ? 6 : (rng.chance(0.65) ? 6 : 5);
  const addedTypes: string[] = [];
  const forcedSupports: GemData[] = [];

  if (arch.damageStyle === 'totem' && !arch.mainSkill.tags.includes('totem')) {
    const totemSup = arch.mainSkill.types.includes('RangedAttack')
      ? getGem('Ballista Totem')
      : getGem('Spell Totem');
    if (totemSup && canSupportSkill(totemSup, arch.mainSkill)) {
      forcedSupports.push(totemSup);
      if (totemSup.add) addedTypes.push(...totemSup.add);
    }
  } else if (arch.damageStyle === 'trap_mine' && !arch.mainSkill.tags.includes('trap') && !arch.mainSkill.tags.includes('mine')) {
    const tmSup = arch.trapOrMine === 'mine' ? getGem('High-Impact Mine') : getGem('Trap');
    if (tmSup && canSupportSkill(tmSup, arch.mainSkill)) {
      forcedSupports.push(tmSup);
      if (tmSup.add) addedTypes.push(...tmSup.add);
    }
  }

  const allSupports = data.gems.filter((g) => g.support);
  const compatibleSupports = allSupports.filter(
    (s) => !forcedSupports.some((f) => f.name === s.name) && canSupportSkill(s, arch.mainSkill, addedTypes),
  );

  const chosenSupports: GemData[] = [...forcedSupports];

  while (chosenSupports.length < mainLinks - 1) {
    const pool = filterMainSupportPool(compatibleSupports, chosenSupports, arch);
    if (pool.length === 0) break;
    const picked = rng.weighted(pool, (s) => scoreSupportForMain(s, arch));
    if (!picked) break;
    chosenSupports.push(picked);
  }

  groups.push({
    label: `Main Skill (${arch.mainSkill.name})`,
    slot: 'Body Armour',
    enabled: true,
    includeInFullDps: true,
    gems: [
      { gem: arch.mainSkill, level: mainLevel, quality: gemQual, enabled: true },
      ...chosenSupports.map((g) => ({
        gem: g,
        level: g.tags.includes('awakened') ? 5 : (g.tags.includes('exceptional') ? 3 : 20),
        quality: gemQual,
        enabled: true,
      })),
    ],
  });

  // 2. Auras & Reservation (Helmet)
  const targets = arch.options.targets;
  const wantPhysHit = (targets?.minPhysMaxHit ?? 0) > 0 || (targets?.minArmour ?? 0) > 0;
  const wantEleHit = (targets?.minEleMaxHit ?? 0) > 0 || (targets?.minMaxFireRes ?? 0) > 75;
  const wantEvaTarget = (targets?.minEvasion ?? 0) > 0 || (targets?.minEvadePct ?? 0) > 0;
  const wantDpsTarget = (targets?.minDps ?? 0) > 0;
  const wantCritTarget = (targets?.minCritChancePct ?? 0) > 0;
  const wantSpellBlockTarget = (targets?.minSpellBlockPct ?? 0) > 0;
  const isDexEvasion = arch.primaryAttr === 'dex' && arch.defenseStyle !== 'es';
  const isRFMain = arch.mainSkill.name.startsWith('Righteous Fire');
  const auraCandidates: { name: string; w: number }[] = [
    { name: 'Determination', w: (isHC ? (isDexEvasion ? 14 : 38) : (isDexEvasion ? 4 : 8)) * (wantPhysHit ? 2.8 : 1) },
    { name: 'Grace', w: (isHC ? (isDexEvasion ? 48 : 30) : (isDexEvasion ? 14 : 8)) * (wantEvaTarget ? 3.5 : 1) },
    { name: 'Purity of Elements', w: isHC ? 24 : (arch.options.economy === 'ssf' ? 14 : 4) },
    { name: 'Purity of Fire', w: (isHC ? (arch.ascendancy.internal === 'Chieftain' || arch.elements.includes('fire') ? 26 : 10) : 0) + (wantEleHit ? 26 : 0) + (isRFMain ? 65 : 0) },
    { name: 'Purity of Ice', w: (isHC ? (arch.defenseStyle === 'es' || arch.elements.includes('cold') ? 14 : 6) : 0) + (wantEleHit ? 20 : 0) },
    { name: 'Purity of Lightning', w: (isHC ? (arch.elements.includes('lightning') ? 16 : 6) : 0) + (wantEleHit ? 20 : 0) },
    { name: 'Discipline', w: (arch.defenseStyle === 'es' || arch.defenseStyle === 'hybrid' ? 28 : 1) * ((targets?.minHp ?? 0) > 0 && arch.defenseStyle !== 'life' ? 2.0 : 1) },
    { name: 'Tempest Shield', w: (arch.weaponSetup.includes('shield') ? (isHC ? 26 : 16) : 2) * (wantSpellBlockTarget ? 8.0 : 1) },
    { name: 'Arctic Armour', w: (isHC ? 18 : 3) * (wantPhysHit ? 2.4 : 1) },
    { name: 'Defiance Banner', w: (isHC ? 20 : 4) * (wantPhysHit || wantEvaTarget ? 1.8 : 1) },
    { name: 'Vitality', w: arch.defenseStyle === 'es' ? 0 : (isHC ? 12 : 2) + (isRFMain ? 55 : 0) },
    { name: 'Precision', w: (arch.critMode === 'crit' || arch.damageStyle === 'attack' ? (isHC ? 14 : 24) : 2) * (wantCritTarget ? 3.0 : 1) },
    { name: 'Clarity', w: arch.damageStyle === 'spell' ? 8 : 2 },
  ];

  const offMult = (isHC ? 1 : 1.7) * (wantDpsTarget ? 1.8 : 1);
  if (arch.elements.includes('fire')) auraCandidates.push({ name: 'Anger', w: 18 * offMult }, { name: 'Herald of Ash', w: 15 * offMult });
  if (arch.elements.includes('cold')) auraCandidates.push({ name: 'Hatred', w: 22 * offMult }, { name: 'Herald of Ice', w: 16 * offMult });
  if (arch.elements.includes('lightning')) auraCandidates.push({ name: 'Wrath', w: 20 * offMult }, { name: 'Herald of Thunder', w: 15 * offMult });
  if (arch.elements.includes('physical')) auraCandidates.push({ name: 'Pride', w: 20 * offMult }, { name: 'Herald of Purity', w: 14 * offMult }, { name: 'War Banner', w: 12 * offMult });
  if (arch.elements.includes('chaos')) auraCandidates.push({ name: 'Malevolence', w: 24 * offMult }, { name: 'Herald of Agony', w: 10 * offMult });
  if (arch.damageStyle === 'spell') auraCandidates.push({ name: 'Zealotry', w: 20 * offMult });
  if (arch.damageStyle === 'dot') auraCandidates.push({ name: 'Malevolence', w: 24 * offMult });
  if (arch.damageStyle === 'minion') auraCandidates.push({ name: 'Haste', w: 18 * offMult }, { name: 'Hatred', w: 16 * offMult });
  if (arch.damageStyle === 'trap_mine') auraCandidates.push({ name: 'Summon Skitterbots', w: 24 * offMult });

  const chosenAuras: GemData[] = [];
  const usedAuraNames = new Set<string>();
  let reservedPct = 0;
  const maxReserve = 85; // Leave comfortable unreserved mana

  // Guarantee at least one strong defensive aura in Hardcore
  if (isHC) {
    const defAuraName = arch.defenseStyle === 'es'
      ? 'Discipline'
      : (arch.primaryAttr === 'dex' ? 'Grace' : 'Determination');
    const defAura = getGem(defAuraName);
    if (defAura) {
      chosenAuras.push(defAura);
      usedAuraNames.add(defAura.name);
      reservedPct += defAura.reservePct ?? 35;
    }
  }

  for (let tries = 0; tries < 8 && chosenAuras.length < 3; tries++) {
    const pick = rng.weighted(
      auraCandidates.filter((a) => !usedAuraNames.has(a.name)),
      (a) => a.w,
    );
    if (!pick) break;
    const g = getGem(pick.name);
    if (!g) { usedAuraNames.add(pick.name); continue; }
    const cost = g.reservePct ?? (g.reserveFlat ? 10 : 25);
    if (reservedPct + cost <= maxReserve) {
      chosenAuras.push(g);
      usedAuraNames.add(g.name);
      reservedPct += cost;
    } else {
      usedAuraNames.add(pick.name);
    }
  }

  const auraGems: GemInstance[] = chosenAuras.map((g) => ({ gem: g, level: 20, quality: gemQual, enabled: true }));
  if (isTrade && auraGems.length >= 2 && rng.chance(0.55)) {
    const enl = getGem('Enlighten');
    if (enl) {
      auraGems.push({ gem: enl, level: 3, quality: 0, enabled: true });
      reservedPct = Math.round(reservedPct * 0.92);
    }
  }
  groups.push({
    label: 'Auras & Reservation',
    slot: 'Helmet',
    enabled: true,
    includeInFullDps: false,
    gems: auraGems,
  });

  // 3. Guard & Defenses (Gloves)
  const guardName = arch.primaryAttr === 'str'
    ? 'Molten Shell'
    : (arch.defenseStyle === 'es' && arch.primaryAttr === 'int' ? 'Arcane Cloak' : (isHC ? 'Immortal Call' : 'Steelskin'));
  const guardGem = getGem(guardName) ?? getGem('Steelskin');
  const guardTrigger = getGem(rng.chance(0.6) ? 'Cast when Damage Taken' : 'Automation');
  const moreDur = getGem('More Duration');
  const guardGems: GemInstance[] = [];
  if (guardGem) {
    const isCwdt = guardTrigger?.name === 'Cast when Damage Taken';
    guardGems.push({ gem: guardGem, level: isCwdt ? 10 : 20, quality: 20, enabled: true });
    if (guardTrigger) guardGems.push({ gem: guardTrigger, level: isCwdt ? 1 : 20, quality: 0, enabled: true });
    if (moreDur) guardGems.push({ gem: moreDur, level: 20, quality: 20, enabled: true });
  }
  if (arch.damageStyle === 'attack' && !isHC && getGem('Blood Rage')) {
    guardGems.push({ gem: getGem('Blood Rage')!, level: 20, quality: 20, enabled: true });
  }
  if (guardGems.length > 0) {
    groups.push({
      label: 'Guard & Utility',
      slot: 'Gloves',
      enabled: true,
      includeInFullDps: false,
      gems: guardGems,
    });
  }

  // 4. Mobility (Boots)
  const moveGems: GemInstance[] = [];
  let moveName = 'Flame Dash';
  if (arch.weaponSetup === 'bow_quiver') moveName = 'Blink Arrow';
  else if (arch.weaponSetup === 'one_hand_shield' || arch.weaponSetup === 'wand_shield') moveName = 'Shield Charge';
  else if (arch.damageStyle === 'attack' && arch.allowedWeaponTypes.some((w) => w.includes('Axe') || w.includes('Mace') || w.includes('Sword'))) moveName = 'Leap Slam';
  else if (arch.primaryAttr === 'dex') moveName = 'Dash';
  else if (rng.chance(0.4)) moveName = 'Frostblink';

  const moveGem = getGem(moveName) ?? getGem('Flame Dash');
  if (moveGem) {
    moveGems.push({ gem: moveGem, level: 20, quality: 20, enabled: true });
    if (moveGem.tags.includes('attack')) {
      const fa = getGem('Faster Attacks');
      const mom = getGem('Momentum');
      if (fa) moveGems.push({ gem: fa, level: 20, quality: 20, enabled: true });
      if (mom) moveGems.push({ gem: mom, level: 20, quality: 20, enabled: true });
    } else {
      const as = getGem('Arcane Surge');
      if (as) moveGems.push({ gem: as, level: 7, quality: 0, enabled: true });
    }
    groups.push({
      label: 'Movement',
      slot: 'Boots',
      enabled: true,
      includeInFullDps: false,
      gems: moveGems,
    });
  }

  // 5. Curse / Mark / Buff (Weapon 1 or Weapon 2)
  const curseGems: GemInstance[] = [];
  let curseName = 'Elemental Weakness';
  if (arch.elements.includes('chaos')) curseName = 'Despair';
  else if (arch.elements.includes('physical') && arch.elements.length === 1) curseName = 'Vulnerability';
  else if (arch.elements.includes('fire') && arch.elements.length === 1) curseName = 'Flammability';
  else if (arch.elements.includes('cold') && arch.elements.length === 1) curseName = 'Frostbite';
  else if (arch.elements.includes('lightning') && arch.elements.length === 1) curseName = 'Conductivity';

  if (arch.damageStyle === 'attack' && arch.critMode === 'crit' && rng.chance(0.65)) {
    curseName = arch.statKeywords.includes('projectile') ? "Sniper's Mark" : "Assassin's Mark";
  } else if (isHC && rng.chance(0.35)) {
    curseName = rng.chance(0.5) ? 'Enfeeble' : 'Temporal Chains';
  }

  const curseGem = getGem(curseName);
  if (curseGem) {
    curseGems.push({ gem: curseGem, level: 20, quality: 20, enabled: true });
    if (curseGem.tags.includes('mark') && arch.damageStyle === 'attack') {
      const moh = getGem('Mark On Hit');
      if (moh) curseGems.push({ gem: moh, level: 20, quality: 20, enabled: true });
    } else if (arch.damageStyle === 'spell' || arch.damageStyle === 'minion' || arch.damageStyle === 'dot') {
      const ab = getGem('Arcanist Brand');
      if (ab) curseGems.push({ gem: ab, level: 20, quality: 0, enabled: true });
    }
  }
  if (arch.damageStyle === 'minion') {
    const desc = getGem('Desecrate');
    const off = getGem(isHC ? 'Bone Offering' : 'Flesh Offering');
    if (desc) curseGems.push({ gem: desc, level: 20, quality: 0, enabled: true });
    if (off && curseGems.length < 3) curseGems.push({ gem: off, level: 20, quality: 20, enabled: true });
  }
  if (curseGems.length > 0) {
    groups.push({
      label: 'Curse & Utility',
      slot: 'Weapon 1',
      enabled: true,
      includeInFullDps: false,
      gems: curseGems.slice(0, 3),
    });
  }

  // 6. Dual-role Main / Buff Synergy Skills (e.g. Righteous Fire, Smite, Flame Wall, Wave of Conviction)
  const usedGemNames = new Set<string>(groups.flatMap((g) => g.gems.map((gi) => gi.gem.name)));
  const isPurePhys = arch.elements.length === 1 && arch.elements[0] === 'physical';
  const isPureChaos = arch.elements.length === 1 && arch.elements[0] === 'chaos';
  const hasAnyEle = arch.elements.some((e) => e === 'fire' || e === 'cold' || e === 'lightning');
  const isSpellOrSpellDot =
    arch.damageStyle === 'spell'
    || arch.mainSkill.tags.includes('spell')
    || (arch.damageStyle === 'totem' && !arch.mainSkill.types.includes('RangedAttack'));
  const isProjectileSetup = arch.statKeywords.includes('projectile') || arch.weaponSetup === 'bow_quiver';
  const canUseSmiteWeapon = arch.allowedWeaponTypes.some((w) => /Sword|Axe|Mace|Sceptre|Staff|Warstaff/.test(w));

  const buffCandidates: { name: string; w: number; supportNames: string[] }[] = [];
  if (arch.defenseStyle !== 'es' && isSpellOrSpellDot && !usedGemNames.has('Righteous Fire')) {
    buffCandidates.push({
      name: 'Righteous Fire',
      w: (isHC && !arch.elements.includes('fire') ? 10 : 30) + (arch.elements.includes('fire') ? 20 : 0) + (arch.damageStyle === 'dot' ? 14 : 0),
      supportNames: ['Increased Area of Effect', 'More Duration', 'Lifetap'],
    });
    if (isTrade && arch.damageStyle === 'spell') {
      buffCandidates.push({
        name: 'Righteous Fire of Arcane Devotion',
        w: arch.critMode === 'crit' ? 22 : 12,
        supportNames: ['Increased Area of Effect', 'More Duration', 'Lifetap'],
      });
    }
  }
  if (canUseSmiteWeapon && !isPurePhys && (arch.damageStyle === 'attack' || arch.damageStyle === 'minion')) {
    buffCandidates.push({
      name: 'Smite',
      w: arch.elements.includes('lightning') ? 42 : 24,
      supportNames: ['Increased Area of Effect', 'More Duration', 'Faster Attacks'],
    });
  }
  if (isProjectileSetup && !isPurePhys && !isPureChaos && arch.damageStyle !== 'minion') {
    buffCandidates.push({
      name: 'Flame Wall',
      w: arch.elements.includes('fire') ? 40 : 22,
      supportNames: ['More Duration', 'Increased Area of Effect', 'Faster Casting'],
    });
  }
  if (hasAnyEle && arch.damageStyle !== 'minion') {
    buffCandidates.push({
      name: 'Wave of Conviction',
      w: 24,
      supportNames: ['More Duration', 'Increased Area of Effect', 'Faster Casting'],
    });
  }
  if ((arch.elements.includes('cold') || arch.elements.includes('lightning')) && arch.damageStyle !== 'minion') {
    buffCandidates.push({
      name: 'Hydrosphere',
      w: 20,
      supportNames: ['More Duration', 'Increased Area of Effect', 'Faster Casting'],
    });
  }
  if (arch.damageStyle === 'spell' && arch.defenseStyle !== 'life') {
    buffCandidates.push({
      name: 'Sigil of Power',
      w: arch.elements.includes('lightning') ? 28 : 18,
      supportNames: ['Increased Area of Effect', 'More Duration'],
    });
  }
  if (arch.defenseStyle !== 'life') {
    buffCandidates.push({
      name: 'Frost Shield',
      w: arch.elements.includes('cold') ? 24 : 15,
      supportNames: ['More Duration', 'Increased Area of Effect'],
    });
  }
  if (arch.damageStyle === 'dot' || arch.damageStyle === 'trap_mine') {
    buffCandidates.push({
      name: 'Bear Trap',
      w: 22,
      supportNames: ['More Duration', 'Increased Area of Effect'],
    });
  }
  if (arch.elements.includes('chaos')) {
    buffCandidates.push({
      name: 'Withering Step',
      w: 75,
      supportNames: ['More Duration', 'Increased Area of Effect'],
    });
  }
  if (arch.damageStyle === 'minion') {
    buffCandidates.push({
      name: 'Summon Carrion Golem',
      w: 44,
      supportNames: ['Feeding Frenzy', 'Minion Life'],
    });
  } else {
    const golemName = isHC
      ? 'Summon Chaos Golem'
      : (arch.critMode === 'crit' && arch.damageStyle === 'attack'
        ? 'Summon Ice Golem'
        : (arch.damageStyle === 'spell' ? 'Summon Lightning Golem' : 'Summon Flame Golem'));
    buffCandidates.push({
      name: golemName,
      w: 14,
      supportNames: ['Minion Life', 'Elemental Army'],
    });
  }

  const validBuffs = buffCandidates.filter((b) => !usedGemNames.has(b.name) && Boolean(getGem(b.name)));
  const pickedBuff = rng.weighted(validBuffs, (b) => b.w);
  if (pickedBuff) {
    const buffGem = getGem(pickedBuff.name)!;
    const buffGems: GemInstance[] = [{ gem: buffGem, level: 20, quality: gemQual, enabled: true }];
    for (const sName of pickedBuff.supportNames) {
      if (buffGems.length >= 3) break;
      const sg = getGem(sName);
      if (sg && !(sg.name === 'Lifetap' && arch.defenseStyle === 'es') && canSupportSkill(sg, buffGem)) {
        buffGems.push({ gem: sg, level: 20, quality: 0, enabled: true });
      }
    }
    const hasOffhandSlot =
      arch.weaponSetup === 'one_hand_shield'
      || arch.weaponSetup === 'wand_shield'
      || arch.weaponSetup === 'dual_wield';
    groups.push({
      label: 'Synergy Buff',
      slot: hasOffhandSlot ? 'Weapon 2' : 'Weapon 1',
      enabled: true,
      includeInFullDps: false,
      gems: buffGems,
    });
  }

  const { slotSockets, maxReq } = computeSkillsMeta(groups, arch.mainSkill, mainLinks);

  return {
    groups,
    mainSocketGroupIndex: 1,
    slotSockets,
    manaReservedPct: reservedPct,
    maxReq,
  };
}

function calcManaReservedFromGroups(groups: SocketGroup[]): number {
  const auraGrp = groups.find((g) => g.label.includes('Aura'));
  if (!auraGrp) return 0;
  const rawRes = auraGrp.gems
    .filter((gi) => !gi.gem.support)
    .reduce((acc, gi) => acc + (gi.gem.reservePct ?? (gi.gem.reserveFlat ? 10 : 25)), 0);
  const enlight = auraGrp.gems.find((gi) => gi.gem.name.includes('Enlighten'));
  const mult = enlight ? (enlight.level >= 4 ? 0.88 : enlight.level >= 3 ? 0.92 : 0.96) : 1;
  return Math.round(rawRes * mult);
}

/** Trim a non-main socket group down to maxSockets, keeping active skill gems first. */
function trimGroupToCapacity(grp: SocketGroup, maxSockets: number): GemInstance[] {
  if (grp.gems.length <= maxSockets) return grp.gems;
  const actives = grp.gems.filter((gi) => !gi.gem.support);
  const supports = grp.gems.filter((gi) => gi.gem.support);
  return [...actives, ...supports].slice(0, maxSockets);
}

/**
 * Reconcile generated socket groups against actual item socket specs (handling 0-socket uniques
 * like Kaom's Heart/Roots, 1-3 socket Quivers/Unset items, Abyssal-socket gear, and 6-socket 2H weapons),
 * and synchronize gear item socket strings with `skills.slotSockets`.
 */
export function reconcileSkillsWithGear(
  data: GameData,
  arch: BuildArchetype,
  skills: GeneratedSkills,
  gear: GeneratedGear,
): { skills: GeneratedSkills; gear: GeneratedGear } {
  const specs = getGearSocketSpecs(gear, arch.options.level);
  const remaining: Record<string, number> = {};
  for (const [slot, spec] of Object.entries(specs)) {
    remaining[slot] = spec.maxGemSockets;
  }

  const mainGroupOrig = skills.groups.find((g) => g.includeInFullDps);
  const mainLinks = mainGroupOrig?.gems.length ?? 6;

  // Put the Main Skill group first, then secondary groups
  const orderedOrig: SocketGroup[] = [];
  if (mainGroupOrig) orderedOrig.push(mainGroupOrig);
  for (const g of skills.groups) {
    if (g !== mainGroupOrig) orderedOrig.push(g);
  }

  const slotSearchOrder = [
    'Helmet',
    'Gloves',
    'Boots',
    'Weapon 2',
    'Weapon 1',
    'Body Armour',
    'Ring 1',
    'Ring 2',
    'Amulet',
    'Belt',
  ];

  const placedGroups: SocketGroup[] = [];
  const mainSlotSpec = mainGroupOrig ? specs[mainGroupOrig.slot] : undefined;

  for (const orig of orderedOrig) {
    const grp: SocketGroup = { ...orig, gems: [...orig.gems] };
    if (grp.includeInFullDps) {
      let targetSlot = grp.slot;
      if ((specs[targetSlot]?.maxGemSockets ?? 0) < 5) {
        // Relocate main setup (e.g., Kaom's Heart / Replica Shroud -> 6S 2H Weapon 1)
        const ranked = ['Weapon 1', ...slotSearchOrder]
          .filter((s) => specs[s] !== undefined)
          .sort((a, b) => (specs[b]?.maxGemSockets ?? 0) - (specs[a]?.maxGemSockets ?? 0));
        if (ranked[0] && (specs[ranked[0]]?.maxGemSockets ?? 0) > (mainSlotSpec?.maxGemSockets ?? 0)) {
          targetSlot = ranked[0];
        }
      }
      const cap = specs[targetSlot]?.maxGemSockets ?? 6;
      if (cap > 0) {
        if (grp.gems.length > cap) {
          const actives = grp.gems.filter((gi) => !gi.gem.support);
          const mandatory = grp.gems.filter((gi) => gi.gem.support && isMandatoryTotemSupport(arch, gi.gem.name));
          const rest = grp.gems.filter((gi) => !actives.includes(gi) && !mandatory.includes(gi));
          grp.gems = [...actives, ...mandatory, ...rest].slice(0, cap);
        }
        grp.slot = targetSlot;
        remaining[targetSlot] = 0; // Reserve full main-link item for the main skill
        placedGroups.push(grp);
      }
      continue;
    }

    // Non-main group placement
    let chosenSlot = grp.slot;
    const currentRem = remaining[chosenSlot] ?? 0;

    // Special case: socketed Quivers (e.g., Maloney's Mechanism 3S / Ornate Quiver 1S) are unused by default on bow_quiver;
    // prefer shifting Synergy Buff or Curse & Utility onto an empty Weapon 2 if it fits cleanly.
    const weapon2IsSocketedQuiver =
      arch.weaponSetup === 'bow_quiver'
      && (remaining['Weapon 2'] ?? 0) > 0
      && placedGroups.every((p) => p.slot !== 'Weapon 2');

    if (weapon2IsSocketedQuiver && grp.slot === 'Weapon 1' && grp.gems.length <= (remaining['Weapon 2'] ?? 0)) {
      chosenSlot = 'Weapon 2';
    } else if (currentRem < grp.gems.length) {
      // Look for an unused slot first that holds the whole group cleanly
      const fullFitUnused = slotSearchOrder.find(
        (s) => (remaining[s] ?? 0) >= grp.gems.length && placedGroups.every((p) => p.slot !== s),
      );
      const fullFitAny = slotSearchOrder.find((s) => (remaining[s] ?? 0) >= grp.gems.length);
      if (fullFitUnused) {
        chosenSlot = fullFitUnused;
      } else if (fullFitAny) {
        chosenSlot = fullFitAny;
      } else if (currentRem <= 0) {
        // Pick whichever remaining slot has the highest capacity
        const bestPartial = [...slotSearchOrder]
          .filter((s) => (remaining[s] ?? 0) > 0)
          .sort((a, b) => (remaining[b] ?? 0) - (remaining[a] ?? 0))[0];
        if (!bestPartial) continue;
        chosenSlot = bestPartial;
      }
    }

    const cap = remaining[chosenSlot] ?? 0;
    if (cap <= 0) continue;
    grp.slot = chosenSlot;
    grp.gems = trimGroupToCapacity(grp, cap);
    if (grp.gems.length === 0) continue;
    remaining[chosenSlot] = Math.max(0, cap - grp.gems.length);
    placedGroups.push(grp);
  }

  // If Weapon 2 is a socketed Quiver (e.g. Ornate Quiver 1S or Maloney's Mechanism 3S) and still empty,
  // populate it with an unused standalone utility gem so its socket isn't wasted.
  const weapon2Item = gear.items.find((i) => i.slot === 'Weapon 2');
  if (
    weapon2Item?.base.type === 'Quiver'
    && (remaining['Weapon 2'] ?? 0) > 0
    && placedGroups.every((p) => p.slot !== 'Weapon 2')
  ) {
    const usedNames = new Set(placedGroups.flatMap((g) => g.gems.map((gi) => gi.gem.name)));
    const utilCandidates: string[] = [];
    if (arch.damageStyle === 'attack' && arch.defenseStyle !== 'es') utilCandidates.push('Blood Rage');
    if (arch.weaponSetup === 'bow_quiver' && arch.damageStyle === 'attack') utilCandidates.push('Frenzy');
    utilCandidates.push(arch.critMode === 'crit' ? 'Summon Ice Golem' : 'Summon Stone Golem', 'Enduring Cry');
    const qGem = utilCandidates
      .filter((name) => !usedNames.has(name))
      .map((name) => data.gems.find((g) => g.name === name && !g.support))
      .find((g): g is GemData => Boolean(g));
    if (qGem) {
      placedGroups.push({
        label: 'Quiver Utility',
        slot: 'Weapon 2',
        enabled: true,
        includeInFullDps: false,
        gems: [{ gem: qGem, level: 20, quality: 20, enabled: true }],
      });
      remaining['Weapon 2'] -= 1;
    }
  }

  // Restore standard display order (Main Skill first, matching original relative order)
  const indexOrder = new Map(skills.groups.map((g, i) => [g.label, i]));
  placedGroups.sort((a, b) => (indexOrder.get(a.label) ?? 99) - (indexOrder.get(b.label) ?? 99));

  const mainIdx = Math.max(1, placedGroups.findIndex((g) => g.includeInFullDps) + 1);
  const { slotSockets, maxReq } = computeSkillsMeta(placedGroups, arch.mainSkill, mainLinks, specs);
  const nextSkills: GeneratedSkills = {
    groups: placedGroups,
    mainSocketGroupIndex: mainIdx,
    slotSockets,
    manaReservedPct: calcManaReservedFromGroups(placedGroups),
    maxReq,
  };

  const nextItems = gear.items.map((it) => {
    if (it.jewelNodeId || it.abyssalParentSlot || it.base.type === 'Flask') return it;
    return applySocketsToItem(it, slotSockets[it.slot]);
  });

  return {
    skills: nextSkills,
    gear: { ...gear, items: nextItems },
  };
}

/**
 * Reroll a single support gem inside a socket group for the active build,
 * keeping gem compatibility, socket colors, attribute requirements, and reservation synced.
 */
export function rerollSupportGem(
  data: GameData,
  arch: BuildArchetype,
  skills: GeneratedSkills,
  groupIdx: number,
  gemIdx: number,
  rng: Rng,
  slotSpecs?: Record<string, ItemSocketSpec>,
): GeneratedSkills {
  const grp = skills.groups[groupIdx];
  const oldGi = grp?.gems[gemIdx];
  if (!grp || !oldGi || !oldGi.gem.support) return skills;

  const isTrade = arch.options.economy === 'trade';
  const otherGems = grp.gems.filter((_, i) => i !== gemIdx);
  const otherBaseNames = new Set(otherGems.map((g) => g.gem.name.replace(/^Awakened /, '')));
  const allSupports = data.gems.filter((g) => g.support);

  let picked: GemData | undefined;

  if (grp.includeInFullDps) {
    if (isMandatoryTotemSupport(arch, oldGi.gem.name)) {
      return skills;
    }
    const isMandatoryTrapMine =
      arch.damageStyle === 'trap_mine'
      && !arch.mainSkill.tags.includes('trap')
      && !arch.mainSkill.tags.includes('mine')
      && /^(High-Impact Mine|Blastchain Mine|Locus Mine|Trap|Cluster Traps|Multiple Traps)$/.test(oldGi.gem.name);

    const addedTypes = otherGems.flatMap((g) => (g.gem.support && g.gem.add ? g.gem.add : []));
    const compatible = allSupports.filter(
      (s) => s.name !== oldGi.gem.name && !otherBaseNames.has(s.name.replace(/^Awakened /, '')) && canSupportSkill(s, arch.mainSkill, addedTypes),
    );
    const otherSupports = otherGems.filter((g) => g.gem.support).map((g) => g.gem);
    let pool = filterMainSupportPool(compatible, otherSupports, arch);
    if (isMandatoryTrapMine) {
      const tmPattern = arch.trapOrMine === 'mine'
        ? /^(High-Impact Mine|Blastchain Mine|Locus Mine)$/
        : /^(Trap|Cluster Traps|Multiple Traps)$/;
      const tmPool = pool.filter((s) => tmPattern.test(s.name));
      if (tmPool.length > 0) pool = tmPool;
    }
    if (pool.length > 0) {
      picked = rng.weighted(pool, (s) => scoreSupportForMain(s, arch));
    }
  } else {
    const actives = otherGems.filter((g) => !g.gem.support);
    const allowList = grp.label.includes('Aura')
      ? ['Enlighten', 'Awakened Enlighten', 'Empower', 'Awakened Empower', 'Enhance', 'Awakened Enhance', 'Generosity', 'Awakened Generosity', 'Inspiration']
      : grp.label.includes('Guard')
        ? ['Automation', 'Cast when Damage Taken', 'More Duration', 'Less Duration', 'Lifetap', 'Inspiration', 'Second Wind', 'Empower', 'Enhance']
        : grp.label.includes('Movement')
          ? ['Faster Attacks', 'Faster Casting', 'Momentum', 'Arcane Surge', 'Second Wind', 'Lifetap', 'Inspiration', 'More Duration', 'Culling Strike', 'Fortify', 'Blind']
          : grp.label.includes('Synergy')
            ? ['More Duration', 'Increased Area of Effect', 'Faster Attacks', 'Faster Casting', 'Lifetap', 'Inspiration', 'Culling Strike', 'Feeding Frenzy', 'Minion Life', 'Elemental Army', 'Combustion']
            : ['Mark On Hit', 'Hextouch', 'More Duration', 'Increased Area of Effect', 'Culling Strike', 'Lifetap', 'Inspiration', 'Enhance', 'Faster Casting', 'Second Wind'];

    const candidates = allSupports.filter((s) => {
      if (s.name === oldGi.gem.name) return false;
      if (otherBaseNames.has(s.name.replace(/^Awakened /, ''))) return false;
      if (s.tags.includes('awakened') && !isTrade) return false;
      if (s.name === 'Lifetap' && arch.defenseStyle === 'es') return false;
      if (!allowList.includes(s.name)) return false;
      return actives.length === 0 || actives.some((a) => canSupportSkill(s, a.gem));
    });

    if (candidates.length > 0) {
      picked = rng.pick(candidates);
    }
  }

  if (!picked) return skills;

  const nextLevel = picked.tags.includes('awakened')
    ? 5
    : picked.tags.includes('exceptional')
      ? 3
      : picked.name === 'Cast when Damage Taken'
        ? 1
        : picked.name === 'Arcane Surge'
          ? 7
          : 20;

  const nextGroups = skills.groups.map((g, gIdx) => {
    if (gIdx !== groupIdx) return g;
    return {
      ...g,
      gems: g.gems.map((gi, i) =>
        i === gemIdx
          ? { gem: picked!, level: nextLevel, quality: gi.quality, enabled: true }
          : gi,
      ),
    };
  });

  const mainLinks = nextGroups.find((g) => g.includeInFullDps)?.gems.length ?? 6;
  const { slotSockets, maxReq } = computeSkillsMeta(nextGroups, arch.mainSkill, mainLinks, slotSpecs);

  // Sync mana reservation if Aura group Enlighten support changed
  let nextReserved = skills.manaReservedPct;
  const auraGrp = nextGroups.find((g) => g.label.includes('Aura'));
  if (auraGrp) {
    const rawRes = auraGrp.gems
      .filter((gi) => !gi.gem.support)
      .reduce((acc, gi) => acc + (gi.gem.reservePct ?? (gi.gem.reserveFlat ? 10 : 25)), 0);
    const hasEnlighten = auraGrp.gems.some((gi) => gi.gem.name.includes('Enlighten'));
    nextReserved = Math.round(rawRes * (hasEnlighten ? 0.92 : 1));
  }

  return {
    ...skills,
    groups: nextGroups,
    slotSockets,
    manaReservedPct: nextReserved,
    maxReq,
  };
}
