import type {
  Poe2BuildOptions,
  Poe2CalcConfig,
  Poe2GameData,
  Poe2GeneratedGear,
  Poe2GeneratedSkills,
  Poe2GeneratedTree,
  Poe2ProjectedDefenses,
  Poe2ProjectedOffense,
} from './types.ts';

export const UNBUFFED_POE2_CALC_CONFIG: Poe2CalcConfig = {
  combatBuffs: false,
  charmsActive: false,
  enduranceCharges: false,
  frenzyCharges: false,
  powerCharges: false,
  cursesActive: false,
  killedRecently: false,
  hitRecently: false,
  onslaught: false,
  enemyShocked: false,
};

export const DEFAULT_POE2_CALC_CONFIG: Poe2CalcConfig = {
  combatBuffs: true,
  charmsActive: true,
  enduranceCharges: false,
  frenzyCharges: false,
  powerCharges: false,
  cursesActive: true,
  killedRecently: false,
  hitRecently: false,
  onslaught: false,
  enemyShocked: false,
};

export const FULL_BURST_POE2_CALC_CONFIG: Poe2CalcConfig = {
  combatBuffs: true,
  charmsActive: true,
  enduranceCharges: true,
  frenzyCharges: true,
  powerCharges: true,
  cursesActive: true,
  killedRecently: true,
  hitRecently: true,
  onslaught: true,
  enemyShocked: true,
};

export function samePoe2CalcConfig(a: Poe2CalcConfig, b: Poe2CalcConfig): boolean {
  return (Object.keys(DEFAULT_POE2_CALC_CONFIG) as (keyof Poe2CalcConfig)[]).every((k) => a[k] === b[k]);
}

export function describePoe2CalcMode(cfg: Poe2CalcConfig): string {
  if (samePoe2CalcConfig(cfg, UNBUFFED_POE2_CALC_CONFIG)) return 'Unbuffed';
  if (samePoe2CalcConfig(cfg, DEFAULT_POE2_CALC_CONFIG)) return 'Standard';
  if (samePoe2CalcConfig(cfg, FULL_BURST_POE2_CALC_CONFIG)) return 'Full Burst';
  return 'Custom';
}

function collectAllocatedTreeLines(data: Poe2GameData, tree: Poe2GeneratedTree): string[] {
  const out: string[] = [];
  for (const id of tree.nodes) {
    const n = data.tree.nodes[String(id)];
    if (n?.s) out.push(...n.s);
  }
  return out;
}

function parseAvgNumber(line: string, re: RegExp): number {
  const m = re.exec(line);
  return m ? Number(m[1]) : 0;
}

function parseFlatAddedAvg(line: string, re: RegExp): number {
  const m = re.exec(line);
  if (!m) return 0;
  return (Number(m[1]) + Number(m[2])) / 2;
}

export function computePoe2ProjectedDefenses(
  data: Poe2GameData,
  tree: Poe2GeneratedTree,
  gear: Poe2GeneratedGear,
  skills: Poe2GeneratedSkills,
  options: Poe2BuildOptions,
  calcConfig: Poe2CalcConfig = DEFAULT_POE2_CALC_CONFIG,
): Poe2ProjectedDefenses {
  const treeLines = collectAllocatedTreeLines(data, tree);
  const hasCI = tree.summary.keystones.includes('Chaos Inoculation');

  let flatLife = 0;
  let incLifePct = 0;
  let flatEsGlobal = 0;
  let incEsPct = 0;
  let flatMana = 0;
  let incManaPct = 0;
  let baseArmour = 0;
  let incArmourPct = 0;
  let baseEvasion = 0;
  let incEvasionPct = 0;
  let flatBlock = 0;
  let incBlockPct = 0;
  let flatPdr = 0;
  let armourToElePct = 0;
  let maxFireBonus = 0;
  let maxColdBonus = 0;
  let maxLightBonus = 0;
  let maxChaosBonus = 0;

  const parseGlobalDefLines = (lines: string[]) => {
    for (const raw of lines) {
      const l = raw.replace(/^\{rune\}/, '');
      flatLife += parseAvgNumber(l, /\+(\d+)\s+to maximum Life\b/i);
      incLifePct += parseAvgNumber(l, /(\d+)%\s+increased maximum Life\b/i);
      flatEsGlobal += parseAvgNumber(l, /\+(\d+)\s+to maximum Energy Shield\b/i);
      incEsPct += parseAvgNumber(l, /(\d+)%\s+increased (?:maximum )?Energy Shield\b/i);
      flatMana += parseAvgNumber(l, /\+(\d+)\s+to maximum Mana\b/i);
      incManaPct += parseAvgNumber(l, /(\d+)%\s+increased maximum Mana\b/i);
      incArmourPct += parseAvgNumber(l, /(\d+)%\s+increased (?:Armour|Global Armour|Defences)\b/i);
      incEvasionPct += parseAvgNumber(l, /(\d+)%\s+increased (?:Evasion|Evasion Rating|Defences)\b/i);
      incEsPct += parseAvgNumber(l, /(\d+)%\s+increased Defences\b/i);
      flatBlock += parseAvgNumber(l, /\+(\d+)%\s+(?:to )?(?:Block chance|chance to Block)/i);
      incBlockPct += parseAvgNumber(l, /(\d+)%\s+increased Block chance/i);
      flatPdr += parseAvgNumber(l, /(\d+)%\s+additional Physical Damage Reduction/i);
      armourToElePct += parseAvgNumber(l, /\+(\d+)%\s+of Armour also applies to (?:Cold|Fire|Lightning|Elemental) Damage/i) * (/(?:Cold|Fire|Lightning)/i.test(l) ? 0.33 : 1);

      const maxAll = parseAvgNumber(l, /\+(\d+)%\s+to all maximum Elemental Resistances/i);
      if (maxAll > 0) {
        maxFireBonus += maxAll;
        maxColdBonus += maxAll;
        maxLightBonus += maxAll;
      } else {
        maxFireBonus += parseAvgNumber(l, /\+(\d+)%\s+to maximum Fire Resistance/i);
        maxColdBonus += parseAvgNumber(l, /\+(\d+)%\s+to maximum Cold Resistance/i);
        maxLightBonus += parseAvgNumber(l, /\+(\d+)%\s+to maximum Lightning Resistance/i);
      }
      maxChaosBonus += parseAvgNumber(l, /\+(\d+)%\s+to maximum Chaos Resistance/i);
    }
  };

  parseGlobalDefLines(treeLines);

  let baseEs = 0;
  let shieldBlock = 0;

  for (const item of gear.items) {
    const isArmourPiece = ['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Weapon 2'].includes(item.slot);
    const allLines = [
      ...item.implicits,
      ...item.explicits,
      ...item.runes.flatMap((r) => r.lines),
    ];

    if (isArmourPiece && item.base.armour) {
      const a = item.base.armour;
      let ar = ((a.ArmourBaseMin ?? a.Armour ?? 0) + (a.ArmourBaseMax ?? a.Armour ?? 0)) / 2;
      let ev = ((a.EvasionBaseMin ?? a.Evasion ?? 0) + (a.EvasionBaseMax ?? a.Evasion ?? 0)) / 2;
      let es = ((a.EnergyShieldBaseMin ?? a.EnergyShield ?? 0) + (a.EnergyShieldBaseMax ?? a.EnergyShield ?? 0)) / 2;
      let localArInc = item.quality;
      let localEvInc = item.quality;
      let localEsInc = item.quality;

      for (const raw of allLines) {
        const l = raw.replace(/^\{rune\}/, '');
        ar += parseAvgNumber(l, /\+(\d+)\s+to Armour\b/i);
        ev += parseAvgNumber(l, /\+(\d+)\s+to Evasion(?: Rating)?\b/i);
        es += parseAvgNumber(l, /\+(\d+)\s+to maximum Energy Shield\b/i);
        localArInc += parseAvgNumber(l, /(\d+)%\s+increased Armour\b/i);
        localEvInc += parseAvgNumber(l, /(\d+)%\s+increased Evasion(?: Rating)?\b/i);
        localEsInc += parseAvgNumber(l, /(\d+)%\s+increased Energy Shield\b/i);
        const aeInc = parseAvgNumber(l, /(\d+)%\s+increased Armour and Evasion/i);
        localArInc += aeInc; localEvInc += aeInc;
        const asInc = parseAvgNumber(l, /(\d+)%\s+increased Armour and Energy Shield/i);
        localArInc += asInc; localEsInc += asInc;
        const esEvInc = parseAvgNumber(l, /(\d+)%\s+increased Evasion and Energy Shield/i);
        localEvInc += esEvInc; localEsInc += esEvInc;
        const allDefInc = parseAvgNumber(l, /(\d+)%\s+increased Armour, Evasion and Energy Shield/i);
        localArInc += allDefInc; localEvInc += allDefInc; localEsInc += allDefInc;
      }

      baseArmour += ar * (1 + localArInc / 100);
      baseEvasion += ev * (1 + localEvInc / 100);
      baseEs += es * (1 + localEsInc / 100);
      if (a.BlockChance) {
        shieldBlock = Math.max(shieldBlock, a.BlockChance);
      }

      // Only parse non-local global lines on armour pieces (life/res/max-res/block/pdr).
      const globalLines = allLines.filter((raw) => !/\+(\d+)\s+to (?:Armour|Evasion|maximum Energy Shield)\b|increased (?:Armour|Evasion|Energy Shield)/i.test(raw));
      parseGlobalDefLines(globalLines);
    } else {
      parseGlobalDefLines(allLines);
    }
  }

  // Spirit buff defensive bonuses when combatBuffs is enabled.
  const buffNames = skills.groups
    .filter((g) => g.spiritCost > 0)
    .map((g) => g.gems[0]?.gem.name ?? '')
    .join(' | ');
  if (calcConfig.combatBuffs) {
    if (/Arctic Armour/i.test(buffNames)) flatPdr += 10;
    if (/Wind Dancer/i.test(buffNames)) incEvasionPct += 35;
    if (/Ghost Dance|Grim Feast/i.test(buffNames)) incEsPct += 20;
    if (/Scavenged Plating/i.test(buffNames)) incArmourPct += 30;
  }

  // Level-based base life & mana in PoE 2.
  const baseLife = 28 + 12 * (options.level - 1) + 2 * gear.attributes.str + flatLife;
  const maxLife = hasCI ? 1 : Math.max(1, Math.round(baseLife * (1 + incLifePct / 100)));
  const maxEs = Math.max(0, Math.round((baseEs + flatEsGlobal) * (1 + incEsPct / 100)));
  const baseMana = 34 + 4 * (options.level - 1) + 2 * gear.attributes.int + flatMana;
  const maxMana = Math.max(0, Math.round(baseMana * (1 + incManaPct / 100)));

  const armour = Math.max(0, Math.round(baseArmour * (1 + incArmourPct / 100)));
  const evasion = Math.max(0, Math.round(baseEvasion * (1 + incEvasionPct / 100)));
  const evadeChancePct = evasion <= 0
    ? 5
    : Math.max(5, Math.min(95, Math.round((evasion / (evasion + 1200 + options.level * 28)) * 100)));

  const blockChancePct = shieldBlock > 0
    ? Math.max(0, Math.min(75, Math.round((shieldBlock + flatBlock) * (1 + incBlockPct / 100))))
    : 0;

  const maxFireRes = Math.min(90, 75 + maxFireBonus);
  const maxColdRes = Math.min(90, 75 + maxColdBonus);
  const maxLightRes = Math.min(90, 75 + maxLightBonus);
  const maxChaosRes = Math.min(90, 75 + maxChaosBonus);

  const effFire = Math.min(maxFireRes, gear.resists.fire);
  const effCold = Math.min(maxColdRes, gear.resists.cold);
  const effLight = Math.min(maxLightRes, gear.resists.lightning);
  const effEleRes = Math.min(effFire, effCold, effLight);
  const effChaosRes = hasCI ? 100 : Math.min(maxChaosRes, gear.resists.chaos);

  const charmEhpMult = calcConfig.charmsActive ? 1.06 : 1.0;
  const ehp = (maxLife + maxEs) * charmEhpMult;

  const endurancePdr = calcConfig.enduranceCharges ? 12 : 0; // 3 charges * 4%
  const refHit = Math.max(1500, ehp * 1.1);
  const armourPdrPct = armour > 0 ? (armour / (armour + 10 * refHit)) * 100 : 0;
  const totalPhysDr = Math.min(90, Math.max(0, armourPdrPct + flatPdr + endurancePdr));
  const physMaxHit = Math.round(ehp / (1 - totalPhysDr / 100));

  const eleArmourDr = armour > 0 && armourToElePct > 0
    ? Math.min(35, (armour * (Math.min(100, armourToElePct) / 100)) / (armour + 10 * refHit) * 100)
    : 0;
  const eleTakenMult = Math.max(0.05, (1 - effEleRes / 100) * (1 - eleArmourDr / 100));
  const eleMaxHit = Math.round(ehp / eleTakenMult);

  const chaosMaxHit = hasCI ? null : Math.round(ehp / Math.max(0.05, 1 - effChaosRes / 100));

  return {
    maxLife,
    lifePct: Math.round(incLifePct),
    maxEs,
    esPct: Math.round(incEsPct),
    maxMana,
    manaPct: Math.round(incManaPct),
    armour,
    evasion,
    evadeChancePct,
    blockChancePct,
    maxFireRes,
    maxColdRes,
    maxLightRes,
    maxChaosRes,
    effEleRes,
    effChaosRes,
    physMaxHit,
    eleMaxHit,
    chaosMaxHit,
  };
}

export function computePoe2ProjectedOffense(
  data: Poe2GameData,
  tree: Poe2GeneratedTree,
  gear: Poe2GeneratedGear,
  skills: Poe2GeneratedSkills,
  options: Poe2BuildOptions,
  calcConfig: Poe2CalcConfig = DEFAULT_POE2_CALC_CONFIG,
): Poe2ProjectedOffense {
  const mainGroup = skills.groups[0];
  const mainGem = mainGroup?.gems[0]?.gem ?? skills.mainSkill;
  const baseGemLevel = mainGroup?.gems[0]?.level ?? Math.min(20, Math.round(options.level / 4.6));
  const tags = new Set(mainGem.tags);
  const gt = (mainGem.gemType ?? '').toLowerCase();

  const isMinion = gt === 'minion' || tags.has('minion');
  const isTotem = gt === 'totem' || tags.has('totem') || /\btotem\b/i.test(mainGem.name);
  const isDot = !isMinion && (tags.has('poison') || tags.has('ignite') || tags.has('bleed') || /damage over time/i.test(mainGem.description ?? ''));
  const isSpell = !isMinion && (gt === 'spell' || tags.has('spell'));
  const dpsMode: Poe2ProjectedOffense['dpsMode'] = isMinion
    ? 'Minion DPS'
    : isTotem
      ? 'Totem DPS'
      : isDot
        ? 'DoT DPS'
        : 'Hit DPS';

  let extraSkillLevels = 0;
  let incDamagePct = 0;
  let incSpeedPct = 0;
  let incCritChancePct = 0;
  let incCritDmgBonusPct = 0;
  let flatAddedToAttack = 0;

  const weapon1 = gear.items.find((it) => it.id === gear.slotMap['Weapon 1']);
  let weaponBasePhys = 0;
  let weaponCrit = 6;
  let weaponAps = 1.3;
  if (weapon1?.base.weapon) {
    const w = weapon1.base.weapon;
    weaponBasePhys = ((w.PhysicalMin ?? 0) + (w.PhysicalMax ?? 0)) / 2;
    weaponCrit = w.CritChanceBase ?? 6;
    weaponAps = w.AttackRateBase ?? 1.3;
  }

  let localPhysInc = weapon1 ? weapon1.quality : 0;
  let localPhysFlat = 0;
  let localSpeedInc = 0;
  let localCritInc = 0;

  const parseOffenseLines = (lines: string[], isWeapon1: boolean) => {
    for (const raw of lines) {
      const l = raw.replace(/^\{rune\}/, '');
      extraSkillLevels += parseAvgNumber(l, /\+(\d+)\s+to Level of all (?:Skill|Spell|Attack|Minion|Melee|Projectile|Chaos|Fire|Cold|Lightning)?\s*Gems?/i);
      extraSkillLevels += parseAvgNumber(l, /\+(\d+)\s+to Level of all (?:Spell|Attack|Minion|Melee|Projectile|Chaos|Fire|Cold|Lightning)?\s*Skills?/i);

      if (isWeapon1) {
        localPhysInc += parseAvgNumber(l, /(\d+)%\s+increased Physical Damage/i);
        localPhysFlat += parseFlatAddedAvg(l, /Adds (\d+) to (\d+) Physical Damage/i);
        localSpeedInc += parseAvgNumber(l, /(\d+)%\s+increased Attack Speed/i);
        localCritInc += parseAvgNumber(l, /(\d+)%\s+increased Critical Hit Chance/i);
      } else {
        if (!isMinion) {
          if (isSpell) incDamagePct += parseAvgNumber(l, /(\d+)%\s+increased Spell Damage/i);
          else incDamagePct += parseAvgNumber(l, /(\d+)%\s+increased Attack Damage/i);
          incDamagePct += parseAvgNumber(l, /(\d+)%\s+increased (?:Elemental|Fire|Cold|Lightning|Chaos|Physical|Projectile|Melee|Area)?\s*Damage/i);
          flatAddedToAttack += parseFlatAddedAvg(l, /Adds (\d+) to (\d+) (?:Physical|Fire|Cold|Lightning|Chaos) Damage to Attacks/i);
        } else {
          incDamagePct += parseAvgNumber(l, /Minions deal (\d+)%\s+increased Damage/i);
          incSpeedPct += parseAvgNumber(l, /Minions have (\d+)%\s+increased Attack and Cast Speed/i);
        }
        incSpeedPct += parseAvgNumber(l, /(\d+)%\s+increased (?:Attack|Cast|Attack and Cast) Speed/i);
        incCritChancePct += parseAvgNumber(l, /(\d+)%\s+increased Critical Hit Chance/i);
      }
      incCritDmgBonusPct += parseAvgNumber(l, /(\d+)%\s+increased Critical Damage Bonus/i);
      incCritDmgBonusPct += parseAvgNumber(l, /\+(\d+)%\s+to Critical Damage Bonus/i);
    }
  };

  parseOffenseLines(collectAllocatedTreeLines(data, tree), false);
  for (const item of gear.items) {
    const allLines = [
      ...item.implicits,
      ...item.explicits,
      ...item.runes.flatMap((r) => r.lines),
    ];
    parseOffenseLines(allLines, item.slot === 'Weapon 1');
  }

  const skillLevel = Math.min(35, baseGemLevel + Math.round(extraSkillLevels));
  const lvlScale = Math.pow(1.135, Math.max(0, skillLevel - 1));

  // Base hit damage
  let baseDmg: number;
  if (isMinion) {
    baseDmg = 95 * lvlScale * 3.5; // approximate active squad output
  } else if (isSpell || isTotem || isDot) {
    baseDmg = (isDot ? 110 : 88) * lvlScale;
  } else {
    const effWep = (weaponBasePhys + localPhysFlat) * (1 + localPhysInc / 100);
    baseDmg = Math.max(120, effWep * 1.65 + flatAddedToAttack * 1.4) * (1 + (skillLevel - 1) * 0.045);
  }

  // Support gem multipliers from main skill group
  let moreMult = 1;
  let supportSpeedMult = 1;
  for (const gi of (mainGroup?.gems ?? []).slice(1)) {
    const desc = gi.gem.description ?? '';
    if (/more .*damage|extra .*damage/i.test(desc)) moreMult *= 1.24;
    else if (/critical/i.test(desc)) moreMult *= 1.16;
    else if (/speed/i.test(desc)) supportSpeedMult *= 1.16;
    else moreMult *= 1.12;
  }

  // Spirit buffs & combat conditions from CalcConfig
  const buffNames = skills.groups.filter((g) => g.spiritCost > 0).map((g) => g.gems[0]?.gem.name ?? '').join(' | ');
  if (calcConfig.combatBuffs) {
    if (/Herald|Archmage|Berserk/i.test(buffNames)) moreMult *= 1.18;
    if (isMinion && /Skeletal|Offering/i.test(buffNames)) moreMult *= 1.2;
    moreMult *= 1.08;
  }
  if (calcConfig.cursesActive && skills.groups.some((g) => g.label.startsWith('Debuff'))) {
    moreMult *= 1.18;
  }
  if (calcConfig.frenzyCharges) {
    moreMult *= 1.12; // 3 charges
    incSpeedPct += 12;
  }
  if (calcConfig.powerCharges) {
    incCritChancePct += 150;
  }
  if (calcConfig.onslaught) {
    incSpeedPct += 20;
  }
  if (calcConfig.killedRecently) {
    incDamagePct += 20;
  }
  if (calcConfig.hitRecently) {
    incSpeedPct += 8;
  }
  if (calcConfig.enemyShocked) {
    moreMult *= 1.2;
  }

  const baseRate = isSpell || isDot ? 1.35 : isMinion ? 1.25 : weaponAps * (1 + localSpeedInc / 100);
  const effRate = Math.max(0.5, baseRate * (1 + incSpeedPct / 100) * supportSpeedMult);

  // PoE 2 base crit damage bonus is +100% (200% total crit multiplier).
  const baseCrit = isSpell || isMinion ? 7 : weaponCrit * (1 + localCritInc / 100);
  const critChancePct = isDot ? 0 : Math.max(0, Math.min(100, Math.round(baseCrit * (1 + incCritChancePct / 100) * 10) / 10));
  const critMultiPct = isDot ? 0 : Math.round(200 + incCritDmgBonusPct);
  const critAvgMult = isDot ? 1 : (1 - critChancePct / 100) + (critChancePct / 100) * (critMultiPct / 100);

  const hitDmg = Math.max(1, Math.round(baseDmg * (1 + incDamagePct / 100) * moreMult));
  const totalDps = Math.max(
    1,
    Math.round(isDot ? hitDmg * 1.45 * (1 + incSpeedPct / 250) : hitDmg * effRate * critAvgMult),
  );

  return {
    dpsMode,
    skillLevel,
    hitDmg,
    rateLabel: isDot ? 'DoT' : `${effRate.toFixed(2)}/s`,
    incDamagePct: Math.round(incDamagePct),
    critChancePct,
    critMultiPct,
    totalDps,
  };
}
