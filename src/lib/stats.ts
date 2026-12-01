import type { GameData } from './types.ts';
import type { BuildArchetype } from './archetype.ts';
import { collectAllocatedTreeLines, extractKeystonesFromLines, type GeneratedTree } from './tree.ts';
import type { GeneratedSkills } from './skills.ts';
import { deriveEquippedGearContext, type EquippedGearContext, type GeneratedGear } from './items.ts';

export interface CalcConfig {
  useTemporaryBuffs: boolean;     // Fortify, Arctic Armour, Blood Rage, Arcane Surge, Flesh Offering
  flasksActive: boolean;          // Offensive utility flasks (Diamond, Silver, Sulphur)
  defensiveFlasksActive: boolean; // Defensive utility flasks on Max Hits/Defenses (Granite, Jade, Basalt, Stibnite, Quartz, Ruby/Sapphire/Topaz, Bismuth, Amethyst + flask suffixes)
  guardSkillActive: boolean;      // Molten Shell, Steelskin, Immortal Call, Arcane Cloak
  enduranceCharges: boolean;      // Endurance Charges (+4% PDR & +4% Ele DR per charge)
  frenzyCharges: boolean;         // Frenzy Charges (4% more Damage & +4% Atk/Cast Speed per charge)
  powerCharges: boolean;          // Power Charges (+50% Crit Chance per charge)
  killedRecently: boolean;        // "Killed Recently" conditional buffs
  hitRecently: boolean;           // "Attacked/Cast/Hit Recently" conditional buffs
  onslaught: boolean;             // Onslaught (+20% Attack & Cast Speed)
  cursesActive: boolean;          // Socketed Curse / Mark active on enemy
  enemyIntimidated: boolean;      // Enemy Intimidated (+10% Attack Damage taken)
  enemyUnnerved: boolean;         // Enemy Unnerved (+10% Spell Damage taken)
}

export const DEFAULT_CALC_CONFIG: CalcConfig = {
  useTemporaryBuffs: true,
  flasksActive: true,
  defensiveFlasksActive: false,
  guardSkillActive: false,
  enduranceCharges: false,
  frenzyCharges: false,
  powerCharges: false,
  killedRecently: false,
  hitRecently: true,
  onslaught: false,
  cursesActive: true,
  enemyIntimidated: false,
  enemyUnnerved: false,
};

export const UNBUFFED_CALC_CONFIG: CalcConfig = {
  useTemporaryBuffs: false,
  flasksActive: false,
  defensiveFlasksActive: false,
  guardSkillActive: false,
  enduranceCharges: false,
  frenzyCharges: false,
  powerCharges: false,
  killedRecently: false,
  hitRecently: false,
  onslaught: false,
  cursesActive: false,
  enemyIntimidated: false,
  enemyUnnerved: false,
};

export const FULL_BURST_CALC_CONFIG: CalcConfig = {
  useTemporaryBuffs: true,
  flasksActive: true,
  defensiveFlasksActive: true,
  guardSkillActive: true,
  enduranceCharges: true,
  frenzyCharges: true,
  powerCharges: true,
  killedRecently: true,
  hitRecently: true,
  onslaught: true,
  cursesActive: true,
  enemyIntimidated: true,
  enemyUnnerved: true,
};

export interface ProjectedDefenses {
  lifePct: number;
  esPct: number;
  manaPct: number;
  maxLife: number;
  maxEs: number;
  maxMana: number;
  armour: number;
  evasion: number;
  evadeChancePct: number;
  spellSuppressPct: number;
  spellSuppressPreventPct: number;
  isSuppressLucky: boolean;
  attackDodgePct: number;
  spellDodgePct: number;
  attackBlockPct: number;
  spellBlockPct: number;
  maxAttackBlockPct: number;
  maxSpellBlockPct: number;
  maxFireRes: number;
  maxColdRes: number;
  maxLightRes: number;
  maxChaosRes: number;
  maxEleRes: number;
  effEleRes: number;
  effChaosRes: number;
  physMaxHit: number;
  eleMaxHit: number;
  spellEleMaxHit: number;
  chaosMaxHit: number | null; // null = Immune (Chaos Inoculation)
}

export interface ProjectedOffense {
  totalDps: number;
  hitDmg: number;
  rateLabel: string;
  incDamagePct: number;
  critChancePct: number;
  critMultiPct: number;
  skillLevel: number;
  dpsMode: 'Hit DPS' | 'DoT DPS' | 'Totem DPS' | 'Minion DPS' | 'Trap/Mine DPS' | 'Support';
}

function collectEffectiveKeystones(
  data: GameData,
  tree: GeneratedTree,
  gear: GeneratedGear,
): { keystones: Set<string>; extraKeystoneLines: string[] } {
  const keystones = new Set<string>(tree.summary.keystones);
  const extraKeystoneLines: string[] = [];
  const keystoneNodes = Object.values(data.tree.nodes).filter((n) => n.t === 'keystone');
  for (const it of gear.items) {
    if (it.base.subType === 'Cluster') continue;
    for (const ks of extractKeystonesFromLines([...it.implicits, ...it.explicits])) {
      if (!keystones.has(ks)) {
        keystones.add(ks);
        const ksNode = keystoneNodes.find((n) => n.n === ks);
        if (ksNode?.s) extraKeystoneLines.push(...ksNode.s);
      }
    }
  }
  return { keystones, extraKeystoneLines };
}

function getBeltAbyssEffectMult(gear: GeneratedGear): number {
  const belt = gear.items.find((i) => i.slot === 'Belt');
  if (!belt) return 1;
  let bonus = 0;
  for (const raw of [...belt.implicits, ...belt.explicits]) {
    const l = raw.replace(/\{[^}]+\}/g, '');
    const m = /(\d+)% increased Effect of Socketed Abyss Jewels/i.exec(l);
    if (m) bonus += Number(m[1]);
  }
  return 1 + bonus / 100;
}

function scaleLineNumbers(line: string, mult: number): string {
  if (mult <= 1) return line;
  return line.replace(/(\d+(?:\.\d+)?)(?!\s*(?:seconds?|metres?|secs?))/gi, (m) => {
    const n = Number(m);
    if (!Number.isFinite(n)) return m;
    return Number.isInteger(n) ? String(Math.round(n * mult)) : (n * mult).toFixed(1);
  });
}

export function computeProjectedDefenses(
  data: GameData,
  arch: BuildArchetype,
  tree: GeneratedTree,
  skills: GeneratedSkills,
  gear: GeneratedGear,
  calcConfig: CalcConfig = DEFAULT_CALC_CONFIG,
): ProjectedDefenses {
  const { keystones, extraKeystoneLines } = collectEffectiveKeystones(data, tree, gear);
  const treeLines = [...collectAllocatedTreeLines(data, tree), ...extraKeystoneLines];
  const hasCI = keystones.has('Chaos Inoculation');
  const hasEB = keystones.has('Eldritch Battery');
  const hasIR = keystones.has('Iron Reflexes');
  const hasBM = keystones.has('Blood Magic');
  const hasUW = keystones.has('Unwavering Stance');
  const hasAcro = keystones.has('Acrobatics');
  const hasMagebane = keystones.has('Magebane');

  // 1. Gather passive tree modifiers
  let flatLife = arch.bandit === 'Oak' ? 40 : 0;
  let incLife = 0;
  let moreLifeMult = 1;
  let flatEs = 0;
  let incEs = 0;
  let flatMana = 0;
  let incMana = 0;
  let incArmour = 0;
  let incEvasion = 0;
  let rawSuppress = hasMagebane ? Math.floor(gear.attributes.dex / 15) : 0;
  let preventBonus = 0;
  let isSuppressLucky = false;
  let rawAttackDodge = 0;
  let rawSpellDodge = 0;
  let rawAtkBlock = 0;
  let rawSpellBlock = 0;
  let maxAtkBlockBonus = 0;
  let maxSpellBlockBonus = 0;
  let doubleAtkBlock = false;
  let doubleSpellBlock = false;
  let noInherentDualBlock = false;
  let doubleInherentDual = false;
  let shieldFixed50 = false;
  let versatileOvercapSpellBlock = false;
  let spellPer5AtkBlock = 0;
  let atkPer5ShieldBlock = 0;

  const weapon1Item = gear.slotMap['Weapon 1']
    ? gear.items.find((x) => x.id === gear.slotMap['Weapon 1'])
    : undefined;
  const weapon2Item = gear.slotMap['Weapon 2']
    ? gear.items.find((x) => x.id === gear.slotMap['Weapon 2'])
    : undefined;
  const shieldItem = weapon2Item?.base.type === 'Shield' ? weapon2Item : undefined;
  const hasShield = Boolean(shieldItem);
  const isDualWield = arch.weaponSetup === 'dual_wield';
  const hasStaff = weapon1Item?.base.type === 'Staff' || weapon1Item?.base.type === 'Warstaff';
  let maxAllEleBonus = 0;
  let maxAllResBonus = 0;
  let maxFireBonus = 0;
  let maxColdBonus = 0;
  let maxLightBonus = 0;
  let maxChaosBonus = 0;
  let hasValako = false;
  let hasMelding = false;
  let lockedMaxRes: number | null = null;
  let flatPdr = arch.pantheonMajor === 'Solaris' ? 6 : 0;
  let bonusEndCharges = 0;
  let noStrLife = false;
  let physToFire = 0;
  let physToCold = 0;
  let physToLight = 0;
  let physToChaos = 0;
  let fireToCold = 0;
  let fireToLight = 0;
  let fireToChaos = 0;
  let coldToFire = 0;
  let coldToLight = 0;
  let coldToChaos = 0;
  let lightToFire = 0;
  let lightToCold = 0;
  let lightToChaos = 0;

  const beltAbyssMult = getBeltAbyssEffectMult(gear);
  const abyssJewelCount = gear.items.filter((i) => i.base.subType === 'Abyss').length;

  const parseGlobalLines = (lines: string[], isTree: boolean) => {
    for (const raw of lines) {
      const l = raw.replace(/\{[^}]+\}/g, '');
      if (/Strength provides no bonus to Maximum Life/i.test(l)) noStrLife = true;

      const mFlatLife = /^\+(\d+) to maximum Life$/i.exec(l);
      if (mFlatLife) flatLife += Number(mFlatLife[1]);

      const mAbyssLife = /(\d+)% increased maximum Life per Abyss Jewel affecting you/i.exec(l);
      if (mAbyssLife) incLife += Number(mAbyssLife[1]) * abyssJewelCount;

      const mIncLife = /(\d+)% increased maximum Life/i.exec(l);
      if (mIncLife && !/minions|per abyss jewel/i.test(l)) incLife += Number(mIncLife[1]);

      const mMoreLife = /(\d+)% more Maximum Life if you have at least 6 Life Masteries/i.exec(l);
      if (mMoreLife) {
        const lifeMasteries = tree.summary.masteries.filter((m) => m.name === 'Life Mastery').length;
        if (lifeMasteries >= 6) moreLifeMult *= 1 + Number(mMoreLife[1]) / 100;
      }

      if (isTree || !/^(?:Armour|Evasion|Energy Shield)/i.test(l)) {
        const mFlatEs = /^\+(\d+) to maximum Energy Shield$/i.exec(l);
        if (mFlatEs) flatEs += Number(mFlatEs[1]);
      }

      const mIncEs = /(\d+)% increased (?:maximum |Global )?Energy Shield$/i.exec(l);
      if (mIncEs && (isTree || /Global/i.test(l) || /maximum/i.test(l))) {
        incEs += Number(mIncEs[1]);
      }

      const mFlatMana = /^\+(\d+) to maximum Mana$/i.exec(l);
      if (mFlatMana) flatMana += Number(mFlatMana[1]);

      const mIncMana = /(\d+)% increased maximum Mana\b/i.exec(l);
      if (mIncMana && !/minions/i.test(l)) incMana += Number(mIncMana[1]);

      if (isTree || /Global|Armour and Evasion/i.test(l)) {
        const mArm = /(\d+)% increased (?:Global )?Armour\b/i.exec(l);
        if (mArm && !/Armour and Evasion/i.test(l)) incArmour += Number(mArm[1]);
        const mEva = /(\d+)% increased (?:Global )?Evasion Rating/i.exec(l);
        if (mEva && !/Armour and Evasion/i.test(l)) incEvasion += Number(mEva[1]);
        const mAe = /(\d+)% increased Armour and Evasion/i.exec(l);
        if (mAe) {
          incArmour += Number(mAe[1]);
          incEvasion += Number(mAe[1]);
        }
      }

      if (/Modifiers to Maximum Fire Resistance also apply to Maximum Cold and Lightning Resistances/i.test(l)) {
        hasValako = true;
      }
      if (/Elemental Resistances are capped by your highest Maximum Elemental Resistance instead/i.test(l)) {
        hasMelding = true;
      }
      const mLockMax = /Your Maximum Resistances are (\d+)%/i.exec(l);
      if (mLockMax) lockedMaxRes = Number(mLockMax[1]);

      if (!/minions|during effect/i.test(l)) {
        if (/if Equipped Helmet, Body Armour, Gloves, and Boots all have Armour/i.test(l)) {
          const allArmour = ['Helmet', 'Body Armour', 'Gloves', 'Boots'].every((slot) => {
            const id = gear.slotMap[slot];
            const it = id ? gear.items.find((x) => x.id === id) : undefined;
            return (it?.base.armour?.ArmourBaseMax ?? 0) > 0;
          });
          const mArmMastery = /([+-]\d+)% to all maximum Elemental Resistances/i.exec(l);
          if (allArmour && mArmMastery) maxAllEleBonus += Number(mArmMastery[1]);
        } else if (!/if you have Reserved Life and Mana/i.test(l)) {
          const mAllEleMax = /([+-]\d+)% to all maximum Elemental Resistances/i.exec(l);
          if (mAllEleMax) maxAllEleBonus += Number(mAllEleMax[1]);
          const mAllMax = /([+-]\d+)% to all maximum Resistances/i.exec(l);
          if (mAllMax) maxAllResBonus += Number(mAllMax[1]);
          const mMaxFire = /([+-]\d+)% to maximum Fire Resistance/i.exec(l);
          if (mMaxFire) maxFireBonus += Number(mMaxFire[1]);
          const mMaxCold = /([+-]\d+)% to maximum Cold Resistance/i.exec(l);
          if (mMaxCold) maxColdBonus += Number(mMaxCold[1]);
          const mMaxLight = /([+-]\d+)% to maximum Lightning Resistance/i.exec(l);
          if (mMaxLight) maxLightBonus += Number(mMaxLight[1]);
          const mMaxChaos = /([+-]\d+)% to maximum Chaos Resistance/i.exec(l);
          if (mMaxChaos) maxChaosBonus += Number(mMaxChaos[1]);
        }
      }

      const mEndChg = /([+-]\d+) to Maximum Endurance Charges/i.exec(l);
      if (mEndChg) bonusEndCharges += Number(mEndChg[1]);

      const mPdr = /(\d+)% additional Physical Damage Reduction/i.exec(l);
      if (mPdr) flatPdr += Number(mPdr[1]);

      if (/Chance to Suppress Spell Damage is Lucky/i.test(l)) isSuppressLucky = true;
      const mPrev = /Prevent \+(\d+)% of Suppressed Spell Damage\b(?! (?:while|per))/i.exec(l);
      if (mPrev) preventBonus += Number(mPrev[1]);

      const mSup = /^\+(\d+)% chance to Suppress Spell Damage\b(?! (?:while|if|for))/i.exec(l);
      if (mSup) rawSuppress += Number(mSup[1]);
      if (/if Equipped Helmet, Body Armour, Gloves, and Boots all have Evasion Rating/i.test(l)) {
        const armourSlots = ['Helmet', 'Body Armour', 'Gloves', 'Boots'];
        const allHaveEvasion = armourSlots.every((slot) => {
          const id = gear.slotMap[slot];
          const it = id ? gear.items.find((x) => x.id === id) : undefined;
          return (it?.base.armour?.EvasionBaseMax ?? 0) > 0;
        });
        const mEvaMastery = /\+(\d+)% chance to Suppress Spell Damage/i.exec(l);
        if (allHaveEvasion && mEvaMastery) rawSuppress += Number(mEvaMastery[1]);
      } else if (/for each Dagger you're Wielding/i.test(l)) {
        const daggerCount = [gear.slotMap['Weapon 1'], gear.slotMap['Weapon 2']]
          .map((id) => (id ? gear.items.find((x) => x.id === id) : undefined))
          .filter((it) => it && (it.base.type === 'Dagger' || it.base.type === 'Rune Dagger')).length;
        const mDag = /\+(\d+)% chance to Suppress Spell Damage/i.exec(l);
        if (mDag) rawSuppress += Number(mDag[1]) * daggerCount;
      } else if (calcConfig.hitRecently && /if you've Hit an Enemy Recently/i.test(l) && (arch.damageStyle === 'attack' || arch.damageStyle === 'spell')) {
        const mHit = /\+(\d+)% chance to Suppress Spell Damage/i.exec(l);
        if (mHit) rawSuppress += Number(mHit[1]);
      } else if (/while on Full Life/i.test(l) && hasCI) {
        const mFl = /\+(\d+)% chance to Suppress Spell Damage/i.exec(l);
        if (mFl) rawSuppress += Number(mFl[1]);
      }

      const mAtkDodge = /\+(\d+)% Chance to Dodge Attack Hits/i.exec(l);
      if (mAtkDodge) rawAttackDodge += Number(mAtkDodge[1]);
      const mSplDodge = /\+(\d+)% Chance to Dodge Spell Hits/i.exec(l);
      if (mSplDodge) rawSpellDodge += Number(mSplDodge[1]);

      if (!/minions|Enemy|Stun and Block Recovery/i.test(l)) {
        if (/Chance to Block Attack Damage is doubled/i.test(l)) doubleAtkBlock = true;
        if (/Chance to Block Spell Damage is doubled/i.test(l)) doubleSpellBlock = true;
        if (/Dual Wielding does not inherently grant chance to Block Attack Damage/i.test(l)) noInherentDualBlock = true;
        if (/Inherent Bonuses from Dual Wielding are doubled/i.test(l)) doubleInherentDual = true;
        if (/Gain 50% Chance to Block from Equipped Shield instead/i.test(l)) shieldFixed50 = true;
        if (/\+2% Chance to Block Spell Damage for each 1% Overcapped Chance to Block Attack Damage/i.test(l)) {
          versatileOvercapSpellBlock = true;
        }
        if (/\+1% Chance to Block Spell Damage per 5% Chance to Block Attack Damage/i.test(l)) spellPer5AtkBlock += 1;
        if (/\+1% Chance to Block Attack Damage per 5% Chance to Block on Equipped Shield/i.test(l)) atkPer5ShieldBlock += 1;

        const mMaxAtkBlk = /([+-]\d+)% to maximum Chance to Block Attack Damage/i.exec(l);
        if (mMaxAtkBlk) maxAtkBlockBonus += Number(mMaxAtkBlk[1]);
        const mMaxSplBlk = /([+-]\d+)% to maximum Chance to Block Spell Damage/i.exec(l);
        if (mMaxSplBlk) maxSpellBlockBonus += Number(mMaxSplBlk[1]);

        const mBlk = /^\+?(\d+)% Chance to Block (Attack|Spell) Damage(.*)$/i.exec(l);
        if (mBlk) {
          const val = Number(mBlk[1]);
          const kind = mBlk[2].toLowerCase();
          const cond = mBlk[3].trim().toLowerCase();
          let applies = false;
          if (!cond) {
            applies = true;
          } else if (cond === 'while dual wielding or holding a shield') {
            applies = isDualWield || hasShield;
          } else if (cond === 'while holding a shield') {
            applies = hasShield;
          } else if (cond === 'while dual wielding') {
            applies = isDualWield;
          } else if (cond === 'while holding a staff or shield') {
            applies = hasStaff || hasShield;
          } else if (cond === 'while wielding a staff') {
            applies = hasStaff;
          }
          if (applies) {
            if (kind === 'attack') rawAtkBlock += val;
            else rawSpellBlock += val;
          }
        } else if (calcConfig.hitRecently) {
          const mGuardBlk = /If you've (Attacked|Cast a Spell) Recently, you and Allies within 6 metres have \+(\d+)% Chance to Block (Attack|Spell) Damage/i.exec(l);
          if (mGuardBlk) {
            const trigger = mGuardBlk[1].toLowerCase();
            const val = Number(mGuardBlk[2]);
            const kind = mGuardBlk[3].toLowerCase();
            const matchesStyle = trigger === 'attacked' ? arch.damageStyle === 'attack' : arch.damageStyle === 'spell';
            if (matchesStyle) {
              if (kind === 'attack') rawAtkBlock += val;
              else rawSpellBlock += val;
            }
          }
        }
      }

      const mTaken = /(\d+)% of (.+?) Damage(?: from Hits)? taken as (Fire|Cold|Lightning|Chaos) Damage/i.exec(l);
      if (mTaken) {
        const pct = Number(mTaken[1]) / 100;
        const src = mTaken[2].toLowerCase();
        const dst = mTaken[3].toLowerCase();
        if (src.includes('physical')) {
          if (dst === 'fire') physToFire += pct;
          else if (dst === 'cold') physToCold += pct;
          else if (dst === 'lightning') physToLight += pct;
          else if (dst === 'chaos') physToChaos += pct;
        }
        if (src.includes('elemental')) {
          if (dst === 'chaos') { fireToChaos += pct; coldToChaos += pct; lightToChaos += pct; }
          else if (dst === 'fire') { coldToFire += pct; lightToFire += pct; }
          else if (dst === 'cold') { fireToCold += pct; lightToCold += pct; }
          else if (dst === 'lightning') { fireToLight += pct; coldToLight += pct; }
        } else {
          if (src.includes('fire')) {
            if (dst === 'cold') fireToCold += pct;
            else if (dst === 'lightning') fireToLight += pct;
            else if (dst === 'chaos') fireToChaos += pct;
          }
          if (src.includes('cold')) {
            if (dst === 'fire') coldToFire += pct;
            else if (dst === 'lightning') coldToLight += pct;
            else if (dst === 'chaos') coldToChaos += pct;
          }
          if (src.includes('lightning')) {
            if (dst === 'fire') lightToFire += pct;
            else if (dst === 'cold') lightToCold += pct;
            else if (dst === 'chaos') lightToChaos += pct;
          }
        }
      }
    }
  };

  parseGlobalLines(treeLines, true);

  // 2. Equipped gear local + global defenses
  let gearArmour = 0;
  let gearEvasion = 0;
  let gearEs = 0;

  for (const item of gear.items) {
    if (item.base.type === 'Flask') continue;
    const rawLines = [...item.implicits, ...item.explicits];
    const lines = item.abyssalParentSlot === 'Belt' && beltAbyssMult > 1
      ? rawLines.map((ln) => scaleLineNumbers(ln, beltAbyssMult))
      : rawLines;
    const isArmourSlot = Boolean(item.base.armour);

    if (isArmourSlot && item.base.armour) {
      const a = item.base.armour;
      const qual = (item.quality ?? 0) / 100;
      let baseArm = a.ArmourBaseMax ? (a.ArmourBaseMin + a.ArmourBaseMax) / 2 : 0;
      let baseEva = a.EvasionBaseMax ? (a.EvasionBaseMin + a.EvasionBaseMax) / 2 : 0;
      let baseEs = a.EnergyShieldBaseMax ? (a.EnergyShieldBaseMin + a.EnergyShieldBaseMax) / 2 : 0;

      let locFlatArm = 0, locIncArm = 0;
      let locFlatEva = 0, locIncEva = 0;
      let locFlatEs = 0, locIncEs = 0;

      for (const raw of lines) {
        const l = raw.replace(/\{[^}]+\}/g, '');
        const mArm = /^\+(\d+) to Armour$/i.exec(l);
        if (mArm) locFlatArm += Number(mArm[1]);
        const mEva = /^\+(\d+) to Evasion Rating$/i.exec(l);
        if (mEva) locFlatEva += Number(mEva[1]);
        const mEs = /^\+(\d+) to maximum Energy Shield$/i.exec(l);
        if (mEs) locFlatEs += Number(mEs[1]);

        const mIncA = /^(\d+)% increased Armour$/i.exec(l);
        if (mIncA) locIncArm += Number(mIncA[1]);
        const mIncE = /^(\d+)% increased Evasion Rating$/i.exec(l);
        if (mIncE) locIncEva += Number(mIncE[1]);
        const mIncS = /^(\d+)% increased Energy Shield$/i.exec(l);
        if (mIncS) locIncEs += Number(mIncS[1]);

        const mIncAE = /^(\d+)% increased Armour and Evasion$/i.exec(l);
        if (mIncAE) { locIncArm += Number(mIncAE[1]); locIncEva += Number(mIncAE[1]); }
        const mIncAS = /^(\d+)% increased Armour and Energy Shield$/i.exec(l);
        if (mIncAS) { locIncArm += Number(mIncAS[1]); locIncEs += Number(mIncAS[1]); }
        const mIncES = /^(\d+)% increased Evasion and Energy Shield$/i.exec(l);
        if (mIncES) { locIncEva += Number(mIncES[1]); locIncEs += Number(mIncES[1]); }
      }

      if (baseArm > 0 || locFlatArm > 0) {
        gearArmour += Math.round((baseArm + locFlatArm) * (1 + qual + locIncArm / 100));
      }
      if (baseEva > 0 || locFlatEva > 0) {
        gearEvasion += Math.round((baseEva + locFlatEva) * (1 + qual + locIncEva / 100));
      }
      if (baseEs > 0 || locFlatEs > 0) {
        gearEs += Math.round((baseEs + locFlatEs) * (1 + qual + locIncEs / 100));
      }

      // Parse non-local life/max-res/pdr/global mods on armour slot
      parseGlobalLines(
        lines.filter((x) => !/^\+\d+ to (?:Armour|Evasion Rating|maximum Energy Shield)$/i.test(x)),
        false,
      );
    } else {
      parseGlobalLines(lines, false);
    }
  }

  // 3. Active Auras & Supports
  const activeGemNames = new Set<string>();
  for (const grp of skills.groups) {
    for (const gi of grp.gems) activeGemNames.add(gi.gem.name);
  }
  const hasDetermination = activeGemNames.has('Determination');
  const hasGrace = activeGemNames.has('Grace');
  const hasDiscipline = activeGemNames.has('Discipline');
  const hasArcticArmour = calcConfig.useTemporaryBuffs && activeGemNames.has('Arctic Armour');
  const hasFortify = calcConfig.useTemporaryBuffs && activeGemNames.has('Fortify');

  let flaskMoreArmour = 1;
  let flaskMoreEvasion = 1;
  const flaskRes = { fire: 0, cold: 0, lightning: 0, chaos: 0 };
  if (calcConfig.defensiveFlasksActive) {
    for (const item of gear.items) {
      if (item.base.type !== 'Flask') continue;
      if (item.baseName === 'Granite Flask') gearArmour += 1500;
      else if (item.baseName === 'Jade Flask') gearEvasion += 1500;
      else if (item.baseName === 'Basalt Flask') flaskMoreArmour *= 1.20;
      else if (item.baseName === 'Stibnite Flask') flaskMoreEvasion *= 1.20;
      else if (item.baseName === 'Quartz Flask') rawSuppress += 10;
      else if (item.baseName === 'Ruby Flask') { maxFireBonus += 5; flaskRes.fire += 40; }
      else if (item.baseName === 'Sapphire Flask') { maxColdBonus += 5; flaskRes.cold += 40; }
      else if (item.baseName === 'Topaz Flask') { maxLightBonus += 5; flaskRes.lightning += 40; }
      else if (item.baseName === 'Bismuth Flask') { flaskRes.fire += 35; flaskRes.cold += 35; flaskRes.lightning += 35; }
      else if (item.baseName === 'Amethyst Flask') flaskRes.chaos += 35;
      for (const raw of item.explicits) {
        const clean = raw.replace(/\{[^}]+\}/g, '');
        const mArmFx = /(\d+)% increased Armour during Effect/i.exec(clean);
        if (mArmFx) incArmour += Number(mArmFx[1]);
        const mEvaFx = /(\d+)% increased Evasion Rating during Effect/i.exec(clean);
        if (mEvaFx) incEvasion += Number(mEvaFx[1]);
      }
    }
  }

  if (activeGemNames.has('Tempest Shield')) rawSpellBlock += 25;

  let shieldLocalIncBlock = 0;
  if (shieldItem) {
    for (const raw of [...shieldItem.implicits, ...shieldItem.explicits]) {
      const mIncBlk = /^(\d+)% increased Chance to Block$/i.exec(raw.replace(/\{[^}]+\}/g, ''));
      if (mIncBlk) shieldLocalIncBlock += Number(mIncBlk[1]);
    }
  }
  const shieldLocalTotal = shieldItem
    ? Math.round((shieldItem.base.armour?.BlockChance ?? 0) * (1 + shieldLocalIncBlock / 100))
    : 0;
  const effectiveShieldBlock = shieldItem ? (shieldFixed50 ? 50 : shieldLocalTotal) : 0;
  const baseDualBlock = isDualWield && !noInherentDualBlock ? (doubleInherentDual ? 40 : 20) : 0;
  let totalRawAtkBlock =
    effectiveShieldBlock +
    baseDualBlock +
    rawAtkBlock +
    (hasShield ? Math.floor(effectiveShieldBlock / 5) * atkPer5ShieldBlock : 0);
  if (doubleAtkBlock) totalRawAtkBlock *= 2;
  const maxAttackBlockPct = Math.max(0, Math.min(90, 75 + maxAtkBlockBonus));
  const attackBlockPct = Math.min(maxAttackBlockPct, Math.max(0, totalRawAtkBlock));
  const overcappedAtkBlock = Math.max(0, totalRawAtkBlock - maxAttackBlockPct);

  let totalRawSpellBlock =
    rawSpellBlock +
    Math.floor(attackBlockPct / 5) * spellPer5AtkBlock +
    (versatileOvercapSpellBlock ? overcappedAtkBlock * 2 : 0);
  if (doubleSpellBlock) totalRawSpellBlock *= 2;
  const maxSpellBlockPct = Math.max(0, Math.min(90, 75 + maxSpellBlockBonus));
  const spellBlockPct = Math.min(maxSpellBlockPct, Math.max(0, totalRawSpellBlock));

  if (hasDetermination) gearArmour += 2042;
  if (hasGrace) gearEvasion += 2575;
  if (hasDiscipline) flatEs += 217;
  if (activeGemNames.has('Purity of Fire')) maxFireBonus += 4;
  if (activeGemNames.has('Purity of Ice')) maxColdBonus += 4;
  if (activeGemNames.has('Purity of Lightning')) maxLightBonus += 4;

  // 4. Final Life & ES pools
  const baseLife = 38 + 12 * arch.options.level;
  const strLife = noStrLife ? 0 : Math.floor(gear.attributes.str / 2);
  const rawMaxLife = Math.round((baseLife + strLife + flatLife) * (1 + incLife / 100) * moreLifeMult);
  const maxLife = hasCI ? 1 : rawMaxLife;

  const intEsBonus = Math.floor(gear.attributes.int / 5);
  const totalFlatEs = gearEs + flatEs;
  const maxEs = Math.round(totalFlatEs * (1 + (incEs + intEsBonus) / 100));

  const baseMana = 34 + 6 * arch.options.level;
  const intMana = Math.floor(gear.attributes.int / 2);
  const maxMana = hasBM ? 0 : Math.round((baseMana + intMana + flatMana) * (1 + incMana / 100));

  // 5. Final Armour, Evasion, Evade Chance, Spell Suppression & Dodge
  const dexEvaBonus = hasMagebane ? 0 : Math.floor(gear.attributes.dex / 5);
  let totalEvasion = Math.round(gearEvasion * (1 + (incEvasion + dexEvaBonus) / 100) * (hasGrace ? 1.29 : 1) * flaskMoreEvasion);
  let totalArmour = Math.round(gearArmour * (1 + incArmour / 100) * (hasDetermination ? 1.49 : 1) * flaskMoreArmour);
  if (hasIR) {
    totalArmour += totalEvasion;
    totalEvasion = 0;
  }

  // PoE Lv84 enemy accuracy (Misc.lua monsterAccuracyTable[84] = 538)
  let evadeChancePct = 0;
  if (!hasUW && totalEvasion > 0) {
    const enemyAcc = 538;
    const hitChance = (1.25 * enemyAcc) / (enemyAcc + Math.pow(0.2 * totalEvasion, 0.9));
    evadeChancePct = Math.max(5, Math.min(95, Math.round((1 - hitChance) * 100)));
  }

  const attackDodgePct = Math.min(75, Math.max(0, rawAttackDodge));
  let spellDodgePct = Math.min(75, Math.max(0, rawSpellDodge));
  let spellSuppressPct = 0;
  if (hasAcro) {
    spellDodgePct = Math.min(75, spellDodgePct + Math.floor(rawSuppress * 0.5));
    isSuppressLucky = false;
  } else {
    const baseSup = Math.min(100, Math.max(0, rawSuppress));
    spellSuppressPct = isSuppressLucky && baseSup < 100
      ? Math.round((1 - Math.pow(1 - baseSup / 100, 2)) * 100)
      : baseSup;
  }
  const spellSuppressPreventPct = Math.min(75, 50 + preventBonus);

  // 6. Effective Resistances & Max Hits
  const sharedEleBonus = maxAllEleBonus + maxAllResBonus;
  let capFire = lockedMaxRes ?? Math.min(90, 75 + sharedEleBonus + maxFireBonus);
  let capCold = lockedMaxRes ?? Math.min(90, 75 + sharedEleBonus + maxColdBonus + (hasValako ? maxFireBonus : 0));
  let capLight = lockedMaxRes ?? Math.min(90, 75 + sharedEleBonus + maxLightBonus + (hasValako ? maxFireBonus : 0));
  const capChaos = lockedMaxRes ?? Math.min(90, 75 + maxAllResBonus + maxChaosBonus);
  if (hasMelding && lockedMaxRes === null) {
    const highest = Math.max(capFire, capCold, capLight);
    capFire = highest;
    capCold = highest;
    capLight = highest;
  }

  const effFire = Math.min(capFire, gear.resists.fire + flaskRes.fire);
  const effCold = Math.min(capCold, gear.resists.cold + flaskRes.cold);
  const effLight = Math.min(capLight, gear.resists.lightning + flaskRes.lightning);
  const effEleRes = Math.min(effFire, effCold, effLight);
  const effChaosRes = hasCI ? 100 : Math.min(capChaos, gear.resists.chaos + flaskRes.chaos);
  const maxEleRes = Math.min(capFire, capCold, capLight);

  let guardBuffer = 0;
  if (calcConfig.guardSkillActive) {
    if (activeGemNames.has('Molten Shell')) guardBuffer += Math.min(10000, Math.round(totalArmour * 0.20));
    if (activeGemNames.has('Steelskin')) guardBuffer += 2200;
    if (activeGemNames.has('Arcane Cloak')) guardBuffer += Math.round(maxMana * 0.40);
  }
  const hitPool = (hasCI ? maxEs : (hasEB ? maxLife : maxLife + maxEs)) + guardBuffer;

  const endCharges = calcConfig.enduranceCharges ? Math.max(0, 3 + bonusEndCharges) : 0;
  flatPdr += endCharges * 4;
  const endChargeEleMult = Math.max(0.4, 1 - endCharges * 0.04);

  let fortifyMult = hasFortify ? 0.8 : 1.0;
  if (calcConfig.guardSkillActive && activeGemNames.has('Immortal Call')) {
    fortifyMult *= 0.75;
  }
  const physMult = fortifyMult * (hasArcticArmour ? 0.8 : 1.0);
  const pdrFrac = Math.min(0.75, flatPdr / 100);

  // Normalize damage-taken conversions (PoE caps each incoming damage type's conversion at 100%)
  const normTaken = (parts: number[]): [number, number, number, number] => {
    const sum = parts.reduce((a, b) => a + b, 0);
    if (sum <= 1) return [parts[0], parts[1], parts[2], parts[3]];
    return [parts[0] / sum, parts[1] / sum, parts[2] / sum, parts[3] / sum];
  };
  const [p2f, p2c, p2l, p2ch] = normTaken([physToFire, physToCold, physToLight, physToChaos]);
  const pRem = Math.max(0, 1 - (p2f + p2c + p2l + p2ch));

  // Solve converted Phys + remaining Armour-mitigated Phys = hitPool
  let lo = 0;
  let hi = 1000000;
  for (let i = 0; i < 36; i++) {
    const mid = (lo + hi) / 2;
    const rawPhys = mid * pRem;
    const armMit = totalArmour > 0 && rawPhys > 0 ? totalArmour / (totalArmour + 5 * rawPhys) : 0;
    const totalMit = Math.min(0.9, pdrFrac + armMit);
    const physDmgTaken = rawPhys * (1 - totalMit) * physMult;
    const convDmgTaken = mid * fortifyMult * (
      p2f * (1 - effFire / 100) * endChargeEleMult +
      p2c * (1 - effCold / 100) * endChargeEleMult +
      p2l * (1 - effLight / 100) * endChargeEleMult +
      p2ch * (1 - effChaosRes / 100)
    );
    if (physDmgTaken + convDmgTaken <= hitPool) lo = mid;
    else hi = mid;
  }
  const physMaxHit = Math.round(lo);

  const calcEleTakenFrac = (selfEff: number, toF: number, toC: number, toL: number, toCh: number, isSelf: 'f' | 'c' | 'l') => {
    const sum = toF + toC + toL + toCh;
    const scale = sum > 1 ? 1 / sum : 1;
    const f = toF * scale, c = toC * scale, l = toL * scale, ch = toCh * scale;
    const rem = Math.max(0, 1 - (f + c + l + ch));
    const taken = (
      rem * (1 - selfEff / 100)
      + (isSelf === 'f' ? 0 : f * (1 - effFire / 100))
      + (isSelf === 'c' ? 0 : c * (1 - effCold / 100))
      + (isSelf === 'l' ? 0 : l * (1 - effLight / 100))
    ) * endChargeEleMult + ch * (1 - effChaosRes / 100);
    return Math.max(0.05, taken * fortifyMult);
  };
  const fireMaxHit = hitPool / calcEleTakenFrac(effFire, 0, fireToCold, fireToLight, fireToChaos, 'f');
  const coldMaxHit = hitPool / calcEleTakenFrac(effCold, coldToFire, 0, coldToLight, coldToChaos, 'c');
  const lightMaxHit = hitPool / calcEleTakenFrac(effLight, lightToFire, lightToCold, 0, lightToChaos, 'l');
  const eleMaxHit = Math.round(Math.min(fireMaxHit, coldMaxHit, lightMaxHit));
  const spellEleMaxHit = spellSuppressPct >= 100
    ? Math.round(eleMaxHit / Math.max(0.1, 1 - spellSuppressPreventPct / 100))
    : eleMaxHit;

  let chaosMaxHit: number | null = null;
  if (!hasCI) {
    const chaosTakenFrac = Math.max(0.05, (1 - effChaosRes / 100) * fortifyMult);
    chaosMaxHit = Math.round(hitPool / chaosTakenFrac);
  }

  return {
    lifePct: incLife,
    esPct: incEs,
    manaPct: hasBM ? 0 : incMana,
    maxLife,
    maxEs,
    maxMana,
    armour: totalArmour,
    evasion: totalEvasion,
    evadeChancePct,
    spellSuppressPct,
    spellSuppressPreventPct,
    isSuppressLucky,
    attackDodgePct,
    spellDodgePct,
    attackBlockPct,
    spellBlockPct,
    maxAttackBlockPct,
    maxSpellBlockPct,
    maxFireRes: capFire,
    maxColdRes: capCold,
    maxLightRes: capLight,
    maxChaosRes: capChaos,
    maxEleRes,
    effEleRes,
    effChaosRes,
    physMaxHit,
    eleMaxHit,
    spellEleMaxHit,
    chaosMaxHit,
  };
}

function isWeaponOrOffhandModCompatible(tl: string, gearCtx: EquippedGearContext): boolean {
  if (/(\btwo handed melee\b|to two handed melee weapon attacks)/.test(tl) && !gearCtx.isTwoHandedMelee) return false;
  if (/(\btwo handed\b|wielding a two handed)/.test(tl) && !/two handed melee/.test(tl) && !gearCtx.isTwoHanded) return false;
  if (/(\bone handed melee\b|to one handed melee weapon attacks)/.test(tl) && !gearCtx.isOneHandedMelee) return false;
  if (/(\bone handed\b|wielding a one handed)/.test(tl) && !/one handed melee/.test(tl) && !gearCtx.isOneHanded) return false;
  if (/\bdual wield/.test(tl) && !gearCtx.isDualWield) return false;
  if (/holding a shield|with shields/.test(tl) && !gearCtx.hasShield) return false;
  if (/wielding a staff|\bstaves\b|\bto staff attacks\b/.test(tl) && !gearCtx.hasStaff) return false;
  if (/with bows?\b|with bow skills|\bto bow attacks\b/.test(tl) && !gearCtx.hasBow) return false;
  if (/with wands?\b|\bto wand attacks\b/.test(tl) && gearCtx.weaponClass !== 'wand') return false;
  if (/with claws?\b|\bto claw attacks\b/.test(tl) && gearCtx.weaponClass !== 'claw') return false;
  if (/with daggers?\b|\bto dagger attacks\b/.test(tl) && gearCtx.weaponClass !== 'dagger') return false;
  if (/with swords?\b|\bto sword attacks\b/.test(tl) && gearCtx.weaponClass !== 'sword') return false;
  if (/with axes?\b|\bto axe attacks\b/.test(tl) && gearCtx.weaponClass !== 'axe') return false;
  if (/with maces?\b|\bto mace attacks\b/.test(tl) && gearCtx.weaponClass !== 'mace') return false;
  return true;
}

export function computeProjectedOffense(
  data: GameData,
  arch: BuildArchetype,
  tree: GeneratedTree,
  skills: GeneratedSkills,
  gear: GeneratedGear,
  calcConfig: CalcConfig = DEFAULT_CALC_CONFIG,
): ProjectedOffense {
  if (arch.damageStyle === 'link_support') {
    return {
      totalDps: 0,
      hitDmg: 0,
      rateLabel: 'Link Buff',
      incDamagePct: 0,
      critChancePct: 0,
      critMultiPct: 150,
      skillLevel: skills.groups[0]?.gems[0]?.level ?? 20,
      dpsMode: 'Support',
    };
  }

  const mainGroup = skills.groups.find((g) => g.includeInFullDps) ?? skills.groups[0];
  const mainGem = mainGroup?.gems[0];
  const mainSkillName = mainGem?.gem.name ?? arch.mainSkill.name;
  const gearCtx = deriveEquippedGearContext(arch, gear.items);
  const supports = mainGroup ? mainGroup.gems.slice(1) : [];
  let skillLevel = mainGem?.level ?? 20;

  const { keystones, extraKeystoneLines } = collectEffectiveKeystones(data, tree, gear);
  const treeLines = [...collectAllocatedTreeLines(data, tree), ...extraKeystoneLines];
  const beltAbyssMult = getBeltAbyssEffectMult(gear);
  const abyssJewelCount = gear.items.filter((i) => i.base.subType === 'Abyss').length;
  const helmGhastlyCount = gear.items.filter((i) => i.abyssalParentSlot === 'Helmet' && i.baseName === 'Ghastly Eye Jewel').length;
  const gearLines: string[] = [];
  for (const item of gear.items) {
    if (item.base.type === 'Flask') continue;
    const rawLines = [...item.implicits, ...item.explicits];
    const lines = item.abyssalParentSlot === 'Belt' && beltAbyssMult > 1
      ? rawLines.map((ln) => scaleLineNumbers(ln, beltAbyssMult))
      : rawLines;
    gearLines.push(...lines);
  }
  const allLines = [...treeLines, ...gearLines];

  const activeGemNames = new Set<string>();
  for (const grp of skills.groups) {
    for (const gi of grp.gems) activeGemNames.add(gi.gem.name);
  }

  const isHC = arch.options.leagueMode === 'hardcore';
  const isTrade = arch.options.economy === 'trade';
  const isAttackMain = arch.damageStyle === 'attack' || arch.mainSkill.types.includes('Attack') || arch.mainSkill.tags.includes('attack');
  const isSpellMain = arch.damageStyle === 'spell' || arch.mainSkill.types.includes('Spell') || arch.mainSkill.tags.includes('spell');

  let incDamage = 0;
  let moreTreeGearMult = 1;
  let incAtkSpeed = 0;
  let incCastSpeed = 0;
  let minionIncSpeed = 0;
  let minionCritInc = 0;
  let minionCritMulti = 0;
  let addedFlatMinion = 0;
  let extraZombies = 0;
  let extraSkeletons = 0;
  let extraSpectres = 0;
  let extraGolems = 0;
  let hasUnholyMightMinions = false;
  let incCrit = 0;
  let critMultiBonus = 0;
  let dotMultiBonus = 0;
  let addedFlatSpell = 0;
  let addedFlatAttack = 0;
  let globalWeaponCritBase = 0;
  let bonusFrenzyCharges = 0;
  let bonusPowerCharges = 0;
  const maxTotems = arch.damageStyle === 'totem' ? (keystones.has('Ancestral Bond') ? 3 : 2) + (supports.some((s) => s.gem.name.includes('Multiple Totems')) ? 2 : 0) : 1;

  for (const raw of allLines) {
    const l = raw.replace(/\{[^}]+\}/g, '');
    const tl = l.toLowerCase();

    const mFrenzyChg = /([+-]\d+) to Maximum Frenzy Charges/i.exec(l);
    if (mFrenzyChg) bonusFrenzyCharges += Number(mFrenzyChg[1]);
    const mPowerChg = /([+-]\d+) to Maximum Power Charges/i.exec(l);
    if (mPowerChg) bonusPowerCharges += Number(mPowerChg[1]);

    const mGemLvl = /\+(\d+) to level of all (.+?) skill gems/i.exec(l);
    if (mGemLvl) {
      const tag = mGemLvl[2].toLowerCase();
      const hitsSkill =
        tag === 'skill' ||
        (tag === 'spell' && isSpellMain) ||
        (tag === 'minion' && arch.damageStyle === 'minion') ||
        arch.elements.some((el) => tag.includes(el));
      if (hitsSkill) skillLevel += Number(mGemLvl[1]);
    }

    const mMoreDmg = /(\d+)% more ([^.]+?damage[^.]*)/i.exec(l);
    if (mMoreDmg) {
      const val = Number(mMoreDmg[1]);
      const kind = mMoreDmg[2].toLowerCase();
      if (/taken|less/.test(tl)) {
        // Skip damage taken / downside lines
      } else if (tl.includes('minion')) {
        if (arch.damageStyle === 'minion') moreTreeGearMult *= 1 + val / 100;
      } else if (tl.includes('spell') && isSpellMain) {
        moreTreeGearMult *= 1 + val / 100;
      } else if (tl.includes('attack') && isAttackMain) {
        moreTreeGearMult *= 1 + val / 100;
      } else if (!/minion|totem|trap|mine/.test(kind) && arch.damageStyle !== 'minion') {
        moreTreeGearMult *= 1 + val / 100;
      }
    }

    const mIncDmg = /(\d+)% increased ([^.]*?damage[^.]*)/i.exec(l);
    if (mIncDmg) {
      const val = Number(mIncDmg[1]);
      const kind = mIncDmg[2].toLowerCase();
      if (/taken|reflected/.test(tl) || !isWeaponOrOffhandModCompatible(tl, gearCtx)) {
        // Ignore mismatched weapon/handedness/shield mods and non-offense damage taken lines
      } else if (tl.includes('minion')) {
        if (arch.damageStyle === 'minion') incDamage += val;
      } else if (tl.includes('totem')) {
        if (arch.damageStyle === 'totem') incDamage += val;
      } else if (tl.includes('trap') || tl.includes('mine')) {
        if (arch.damageStyle === 'trap_mine') incDamage += val;
      } else if (/damage with hits and ailments|damage with hits\b/.test(tl)) {
        const arrowOk = !tl.includes('arrows') || gearCtx.hasBow;
        if (arrowOk && arch.damageStyle !== 'minion') incDamage += val;
      } else if (/with ailments|damage over time|burning/.test(tl)) {
        if (arch.damageStyle === 'dot' || (arch.elements.includes('chaos') && arch.mainSkill.types.includes('Duration'))) incDamage += val;
      } else if (/spell damage/.test(tl)) {
        if (isSpellMain && arch.damageStyle !== 'minion') incDamage += val;
      } else if (/two handed|one handed|dual wield|holding a shield|wielding a staff|\bstaves\b/.test(tl)) {
        if (arch.damageStyle !== 'minion') incDamage += val;
      } else if (/physical|fire|cold|lightning|chaos|elemental|projectile|area|melee|wand|bow|sword|axe|mace|staff|claw|dagger/.test(tl)) {
        const eleHit = arch.elements.some((e) => tl.includes(e)) || (tl.includes('elemental') && arch.elements.some((e) => e === 'fire' || e === 'cold' || e === 'lightning'));
        const kwHit = arch.statKeywords.some((kw) => tl.includes(kw)) || tl.includes(arch.weaponClass);
        const atkOk = !tl.includes('attack') || isAttackMain;
        if ((eleHit || kwHit) && atkOk && arch.damageStyle !== 'minion') incDamage += val;
      } else if (tl.includes('attack damage')) {
        if (isAttackMain) incDamage += val;
      } else if (kind.trim() === 'damage' && arch.damageStyle !== 'minion') {
        incDamage += val;
      }
    }

    const mAtkSpd = /(\d+)% increased attack speed/i.exec(l);
    if (mAtkSpd && !/minion/.test(tl) && isWeaponOrOffhandModCompatible(tl, gearCtx)) incAtkSpeed += Number(mAtkSpd[1]);

    const mMinionSpd = /minions have (\d+)% increased (?:attack(?: and cast)?|cast) speed/i.exec(l);
    if (mMinionSpd) minionIncSpeed += Number(mMinionSpd[1]);

    const mMinionFlat = /minions deal (\d+) to (\d+) additional .* damage/i.exec(l);
    if (mMinionFlat) addedFlatMinion += (Number(mMinionFlat[1]) + Number(mMinionFlat[2])) / 2;

    const mMinionCrit = /minions have (\d+)% increased critical strike chance/i.exec(l);
    if (mMinionCrit) minionCritInc += Number(mMinionCrit[1]);

    const mMinionMulti = /minions have \+(\d+)% to critical strike multiplier/i.exec(l);
    if (mMinionMulti) minionCritMulti += Number(mMinionMulti[1]);

    if (/minions have unholy might/i.test(l)) hasUnholyMightMinions = true;

    const mMaxMinion = /\+(\d+) to maximum number of (?:raised )?(zombies|skeletons|spectres|summoned golems|golems)/i.exec(l);
    if (mMaxMinion) {
      const n = Number(mMaxMinion[1]);
      const kind = mMaxMinion[2].toLowerCase();
      if (kind.includes('zombie')) extraZombies += n;
      else if (kind.includes('skeleton')) extraSkeletons += n;
      else if (kind.includes('spectre')) extraSpectres += n;
      else if (kind.includes('golem')) extraGolems += n;
    }

    const mCastSpd = /(\d+)% increased cast speed/i.exec(l);
    if (mCastSpd && !/minion/.test(tl)) incCastSpeed += Number(mCastSpd[1]);

    const mCrit = /(\d+)% increased (?:global )?critical strike chance/i.exec(l);
    if (mCrit && !/minion/.test(tl) && isWeaponOrOffhandModCompatible(tl, gearCtx)) incCrit += Number(mCrit[1]);

    const mMulti = /\+(\d+)% to (?:global )?critical strike multiplier/i.exec(l);
    if (mMulti && isWeaponOrOffhandModCompatible(tl, gearCtx)) critMultiBonus += Number(mMulti[1]);

    const mDotMulti = /\+(\d+)% to .*damage over time multiplier/i.exec(l);
    if (mDotMulti) dotMultiBonus += Number(mDotMulti[1]);

    const mHelmSpec = /\+(\d+) to maximum number of Raised Spectres per Socketed Ghastly Eye Jewel/i.exec(l);
    if (mHelmSpec) extraSpectres += Number(mHelmSpec[1]) * helmGhastlyCount;

    const mAbyssPen = /Penetrate (\d+)% Elemental Resistances per Abyss Jewel affecting you/i.exec(l);
    if (mAbyssPen && arch.elements.some((e) => e === 'fire' || e === 'cold' || e === 'lightning')) {
      moreTreeGearMult *= 1 + (Number(mAbyssPen[1]) * abyssJewelCount) / 100;
    }

    const mAdds = /adds (\d+) to (\d+) (fire|cold|lightning|physical|chaos) damage(?: to (?:(?:[a-z ]+?) )?(spells|attacks))?/i.exec(l);
    if (mAdds && isWeaponOrOffhandModCompatible(tl, gearCtx)) {
      const avg = (Number(mAdds[1]) + Number(mAdds[2])) / 2;
      const elem = mAdds[3].toLowerCase();
      const target = mAdds[4]?.toLowerCase();
      if (arch.elements.includes(elem as BuildArchetype['elements'][number]) || elem === 'physical') {
        if (target === 'spells' && isSpellMain) addedFlatSpell += avg;
        else if (target === 'attacks' && isAttackMain) addedFlatAttack += avg;
      }
    }
  }

  // Flask buffs (Diamond / Silver / Sulphur)
  if (calcConfig.flasksActive) {
    for (const item of gear.items) {
      if (item.base.type !== 'Flask') continue;
      if (item.baseName === 'Diamond Flask') incCrit += 100;
      if (item.baseName === 'Silver Flask') { incAtkSpeed += 20; incCastSpeed += 20; }
      if (item.baseName === 'Sulphur Flask') { incDamage += 40; incCrit += 50; }
    }
  }

  // Account for Strength melee / Iron Grip / Iron Will
  const strPctBonus = Math.floor(gear.attributes.str / 5);
  if (isAttackMain && (!arch.statKeywords.includes('projectile') || keystones.has('Iron Grip'))) {
    incDamage += strPctBonus;
  } else if (keystones.has('Iron Will') && isSpellMain) {
    incDamage += strPctBonus;
  }

  // Weapon base DPS for attacks (or Weapon 1 + Weapon 2 average for dual_wield)
  const w1 = gear.items[gear.slotMap['Weapon 1']];
  const w2 = gear.slotMap['Weapon 2'] ? gear.items[gear.slotMap['Weapon 2']] : undefined;
  const computeWeaponProfile = (item: typeof w1) => {
    if (!item?.base.weapon) return { avgDmg: 140, aps: 1.6, crit: 6.5 };
    const wb = item.base.weapon;
    const avgPhys = ((wb.PhysicalMin ?? 0) + (wb.PhysicalMax ?? 0)) / 2;
    let locIncPhys = (item.quality ?? 0);
    let locFlatPhys = 0;
    let locFlatEle = 0;
    let locIncAps = 0;
    let locIncCrit = 0;
    for (const raw of [...item.implicits, ...item.explicits]) {
      const l = raw.replace(/\{[^}]+\}/g, '');
      const mIncP = /^(\d+)% increased physical damage$/i.exec(l);
      if (mIncP) locIncPhys += Number(mIncP[1]);
      const mFlP = /^adds (\d+) to (\d+) physical damage$/i.exec(l);
      if (mFlP) locFlatPhys += (Number(mFlP[1]) + Number(mFlP[2])) / 2;
      const mFlE = /^adds (\d+) to (\d+) (fire|cold|lightning|chaos) damage$/i.exec(l);
      if (mFlE) locFlatEle += (Number(mFlE[1]) + Number(mFlE[2])) / 2;
      const mAps = /^(\d+)% increased attack speed$/i.exec(l);
      if (mAps) locIncAps += Number(mAps[1]);
      const mCr = /^(\d+)% increased critical strike chance$/i.exec(l);
      if (mCr) locIncCrit += Number(mCr[1]);
    }
    const scaledPhys = (avgPhys + locFlatPhys) * (1 + locIncPhys / 100);
    const wpFloor = isHC ? (isTrade ? 260 : 225) : (isTrade ? 335 : 275);
    return {
      avgDmg: Math.max(wpFloor, scaledPhys + locFlatEle),
      aps: (wb.AttackRateBase ?? 1.45) * (1 + locIncAps / 100),
      crit: (wb.CritChanceBase ?? 5.5) * (1 + locIncCrit / 100),
    };
  };

  // Level 20 skill & quality baseline scaling
  const lvlScale = Math.pow(1.11, skillLevel - 20);
  const gemQualityBonus = 20;
  incDamage = Math.max(incDamage + gemQualityBonus, Math.round(arch.options.level * 1.5));

  const hasBuffGem = (name: string) => activeGemNames.has(name) && mainSkillName !== name;
  if (calcConfig.useTemporaryBuffs) {
    if (!mainSkillName.startsWith('Smite') && (hasBuffGem('Smite') || hasBuffGem('Smite of Divine Judgement'))) {
      if (isAttackMain) addedFlatAttack += 115;
      else if (arch.damageStyle === 'minion') addedFlatMinion += 115;
    }
    if (hasBuffGem('Flame Wall') && gearCtx.isProjectileSkill) {
      if (isAttackMain) addedFlatAttack += 110;
      else if (isSpellMain) addedFlatSpell += 110;
    }
    if (hasBuffGem('Sigil of Power') && isSpellMain) addedFlatSpell += 120;
    if (arch.damageStyle === 'minion' && hasBuffGem('Summon Carrion Golem')) addedFlatMinion += 45;
  }

  let baseHit = 0;
  let hitsPerSec = 1;
  let hitCountMult = 1;
  const minionMeta = arch.damageStyle === 'minion' && mainGem ? data.minions.gemMinions[mainGem.gem.skillId] : undefined;
  const minionEntry = minionMeta ? data.minions.minions[minionMeta.minionList[0]] : undefined;

  if (minionMeta && minionEntry) {
    const actorLvl = Math.min(100, Math.max(1, minionMeta.actorLevel20 + (skillLevel - 20) * 2));
    const allyDmg = data.minions.allyDamageTable[actorLvl - 1] ?? 332;

    let rawMinionBase: number;
    if (minionEntry.id.startsWith('ArrowClone')) {
      rawMinionBase = computeWeaponProfile(w1).avgDmg * 1.9;
    } else if (minionEntry.id === 'HolyStrikeMinion') {
      rawMinionBase = (computeWeaponProfile(w1).avgDmg + allyDmg * 0.9) * 1.45;
    } else if (minionEntry.damage === 0) {
      rawMinionBase = (allyDmg * 1.15 + minionMeta.addedPhysAvg + 170) * minionEntry.skillMult;
    } else if (minionEntry.isSpell) {
      rawMinionBase = allyDmg * minionEntry.damage * Math.max(1.2, minionEntry.skillMult * 1.65);
    } else {
      rawMinionBase = (allyDmg * minionEntry.damage + (minionEntry.addedFlat ?? 0) + minionMeta.addedPhysAvg) * minionEntry.skillMult;
    }

    baseHit = (rawMinionBase + addedFlatMinion * 1.8) * 3.15;
    incDamage += minionEntry.incDamage;
    moreTreeGearMult *= minionEntry.moreDamage * minionMeta.gemMoreDamage;
    if (hasUnholyMightMinions) moreTreeGearMult *= 1.30;
    if (minionMeta.virulenceScale) {
      incDamage += 225;
      minionIncSpeed += 100;
    }
    if (minionEntry.id === 'SummonedCarrionGolem') moreTreeGearMult *= 1.50;
    if (minionEntry.id === 'SummonedReaper') moreTreeGearMult *= 4.8; // Single-minion Consume + Ultimate combo + Bleed
    if (minionEntry.id === 'HolyLivingRelic') moreTreeGearMult *= 1.35;
    if (mainGem?.gem.skillId === 'RaiseZombieAltY') moreTreeGearMult *= 2.6; // Falling zombie meteor impact

    const isFallingZombie = mainGem?.gem.skillId === 'RaiseZombieAltY';
    const basePeriod = minionEntry.isSpell ? (minionEntry.castTime ?? 0.9) : Math.max(0.3, minionEntry.attackTime);
    const totalMinionSpdInc = minionIncSpeed + minionEntry.incSpeed + (calcConfig.useTemporaryBuffs && activeGemNames.has('Flesh Offering') ? 30 : 0);
    hitsPerSec = isFallingZombie
      ? 1.65 * (1 + incCastSpeed / 100)
      : (1 / basePeriod) * minionEntry.moreSpeed * minionMeta.gemMoreSpeed * (1 + totalMinionSpdInc / 100);

    if (arch.critMode === 'crit' && minionCritInc > 0) {
      incCrit += minionCritInc;
      critMultiBonus += minionCritMulti;
    }
    if (mainGem?.gem.skillId === 'SummonRagingSpiritAltX') {
      incCrit += 400; // Always crits / high crit scaling
      critMultiBonus += 80;
    }
    globalWeaponCritBase = 5;

    const limitBonus = minionMeta.limitType === 'zombies' ? extraZombies
      : minionMeta.limitType === 'skeletons' ? extraSkeletons
        : minionMeta.limitType === 'spectres' ? extraSpectres
          : minionMeta.limitType === 'golems' ? extraGolems
            : 0;
    const maxMinions = isFallingZombie ? 1 : minionMeta.limit + limitBonus;
    if (minionMeta.limitType === 'srs') hitCountMult = Math.min(maxMinions, 14);
    else if (minionMeta.limitType === 'weapons') hitCountMult = Math.min(maxMinions, 10);
    else if (minionMeta.limitType === 'sentinels') hitCountMult = Math.max(3, Math.round(maxMinions * 0.8));
    else if (minionMeta.limitType === 'golems') hitCountMult = Math.max(maxMinions, arch.classData.name === 'Witch' ? 3 : 2);
    else if (minionMeta.limitType === 'relics') hitCountMult = mainGem?.gem.skillId === 'SummonHolyRelicAltX' ? 2 : maxMinions;
    else if (minionEntry.id === 'HolyStrikeMinion') hitCountMult = 3;
    else if (minionMeta.limitType === 'reapers') hitCountMult = maxMinions;
    else hitCountMult = Math.max(1, maxMinions);

    incDamage = Math.max(incDamage, 160);
  } else if (isAttackMain) {
    const p1 = computeWeaponProfile(w1);
    const p2 = arch.weaponSetup === 'dual_wield' && w2?.base.weapon ? computeWeaponProfile(w2) : undefined;
    const wpAvg = p2 ? (p1.avgDmg + p2.avgDmg) / 2 : p1.avgDmg;
    const wpAps = p2 ? ((p1.aps + p2.aps) / 2) * 1.15 : p1.aps;
    globalWeaponCritBase = p2 ? (p1.crit + p2.crit) / 2 : p1.crit;
    const gemAddedAttack = arch.elements.some((e) => e !== 'physical') ? 460 * lvlScale : 320 * lvlScale;
    baseHit = (wpAvg + addedFlatAttack * 1.7 + gemAddedAttack) * 3.35;
    if (arch.damageStyle === 'dot') {
      baseHit = Math.max(baseHit, 5400 * lvlScale);
    }
    hitsPerSec = wpAps * (1 + incAtkSpeed / 100) * 1.3;
    if (arch.damageStyle === 'totem') hitCountMult = maxTotems;
    if (arch.elements.length === 1 && arch.elements[0] === 'physical' && arch.damageStyle !== 'dot') {
      moreTreeGearMult *= 1.45; // Impale / banner / phys scaling
    } else if (arch.elements.includes('chaos')) {
      moreTreeGearMult *= 1.45; // Chaos pod overlap / Wither / Poison scaling
    }
  } else {
    // Spell / Totem / Trap / Mine / Spell DoT base scaling at Lv 20+
    const rawSpellBase = (arch.damageStyle === 'dot' ? 5400 : 3800) * lvlScale;
    baseHit = rawSpellBase + addedFlatSpell * 2.1;
    globalWeaponCritBase = 6.5;
    const baseCastRate = arch.damageStyle === 'trap_mine' ? 2.1 : (arch.damageStyle === 'totem' ? 1.45 : 1.8);
    hitsPerSec = baseCastRate * (1 + incCastSpeed / 100);
    if (arch.damageStyle === 'totem') hitCountMult = maxTotems;
    else if (arch.damageStyle === 'trap_mine') hitCountMult = 2.4;
  }

  // Support gem More multiplier
  let moreMult = moreTreeGearMult;
  for (const sg of supports) {
    const sn = sg.gem.name;
    const isAwk = sg.gem.tags.includes('awakened');
    if (sn === 'Spell Echo' || sn === 'Multistrike') moreMult *= 1.48;
    else if (sn === 'Empower') {
      baseHit *= Math.pow(1.11, Math.min(4, Math.max(1, sg.level - 1)));
    } else if (/Multiple Projectiles|Volley|Chain|Fork|Pierce|Increased Area/.test(sn)) {
      moreMult *= isAwk ? 1.34 : 1.28;
    } else if (/Lifetap|Inspiration|Fortify/.test(sn)) {
      moreMult *= 1.26;
    } else {
      moreMult *= isAwk ? 1.46 : 1.37;
    }
  }

  // Aura, Herald, Utility, Buff & Curse multipliers
  if (activeGemNames.has('Hatred')) moreMult *= 1.28;
  if (activeGemNames.has('Anger')) moreMult *= 1.20;
  if (activeGemNames.has('Wrath')) moreMult *= 1.24;
  if (activeGemNames.has('Pride')) moreMult *= 1.32;
  if (activeGemNames.has('Zealotry')) moreMult *= 1.22;
  if (activeGemNames.has('Malevolence')) moreMult *= 1.24;
  if (activeGemNames.has('Haste')) hitsPerSec *= 1.18;
  if (activeGemNames.has('Precision')) incCrit += 75;
  if (activeGemNames.has('Summon Skitterbots')) moreMult *= 1.18;
  if (activeGemNames.has('Herald of Ash') || activeGemNames.has('Herald of Ice') || activeGemNames.has('Herald of Thunder') || activeGemNames.has('Herald of Purity')) {
    moreMult *= 1.14;
  }
  if (calcConfig.useTemporaryBuffs) {
    if (hasBuffGem('Blood Rage')) {
      if (calcConfig.frenzyCharges) {
        hitsPerSec *= 1.15;
      } else {
        hitsPerSec *= 1.20;
        moreMult *= 1.12;
      }
    }
    if (hasBuffGem('Arcane Surge')) { hitsPerSec *= 1.12; moreMult *= 1.20; }
    // Dual-role main/buff skills (must never self-buff when used as the main skill)
    if (!mainSkillName.startsWith('Righteous Fire') && isSpellMain && arch.damageStyle !== 'minion') {
      if (hasBuffGem('Righteous Fire')) moreMult *= 1.39;
      if (hasBuffGem('Righteous Fire of Arcane Devotion')) hitsPerSec *= 1.25;
    }
    if (hasBuffGem('Wave of Conviction') && arch.elements.some((e) => e === 'fire' || e === 'cold' || e === 'lightning')) {
      moreMult *= 1.15;
    }
    if (hasBuffGem('Hydrosphere') && (arch.elements.includes('cold') || arch.elements.includes('lightning'))) {
      moreMult *= 1.12;
    }
    if (hasBuffGem('Frost Shield') && arch.critMode === 'crit') incCrit += 60;
    if (hasBuffGem('Bear Trap') && (arch.damageStyle === 'dot' || arch.damageStyle === 'trap_mine')) moreMult *= 1.18;
    if (hasBuffGem('Withering Step') && arch.elements.includes('chaos')) moreMult *= 1.25;
    if (arch.damageStyle !== 'minion') {
      if (hasBuffGem('Summon Flame Golem')) incDamage += 20;
      if (hasBuffGem('Summon Ice Golem')) incCrit += 30;
      if (hasBuffGem('Summon Lightning Golem')) hitsPerSec *= 1.09;
    }
  }
  if (calcConfig.cursesActive) {
    if (activeGemNames.has("Assassin's Mark")) { incCrit += 90; critMultiBonus += 45; }
    if (activeGemNames.has("Sniper's Mark")) moreMult *= 1.30;
    if (activeGemNames.has('Flammability') || activeGemNames.has('Frostbite') || activeGemNames.has('Conductivity') || activeGemNames.has('Elemental Weakness') || activeGemNames.has('Despair') || activeGemNames.has('Vulnerability')) {
      moreMult *= 1.28;
    }
  }
  if (calcConfig.frenzyCharges) {
    const fz = Math.max(0, 3 + bonusFrenzyCharges);
    moreMult *= Math.pow(1.04, fz);
    hitsPerSec *= 1 + (fz * 0.04);
  }
  if (calcConfig.powerCharges) {
    const pw = Math.max(0, 3 + bonusPowerCharges);
    incCrit += pw * 50;
  }
  if (calcConfig.onslaught && !(calcConfig.flasksActive && gear.items.some((i) => i.baseName === 'Silver Flask'))) {
    hitsPerSec *= 1.14;
  }
  if (calcConfig.killedRecently) {
    incDamage += 24;
    hitsPerSec *= 1.06;
  }
  if (!calcConfig.hitRecently) {
    moreMult *= 0.94;
  }
  if (calcConfig.enemyIntimidated && isAttackMain) {
    moreMult *= 1.10;
  }
  if (calcConfig.enemyUnnerved && isSpellMain) {
    moreMult *= 1.10;
  }

  // Keystones & non-crit optimization
  if (keystones.has('Elemental Overload')) moreMult *= 1.40;
  if (keystones.has('Precise Technique')) moreMult *= 1.40;
  if (keystones.has('Point Blank')) moreMult *= 1.25;
  if (arch.critMode === 'non_crit' && !keystones.has('Elemental Overload') && !keystones.has('Precise Technique')) {
    moreMult *= 1.35; // Non-crit damage / lucky lightning / extra passive scaling
  }

  // Baseline endgame optimization factor reflecting trade gear optimization & aggressive SC playstyle
  const leagueTuning = isHC ? (isTrade ? 3.35 : 3.15) : (isTrade ? 5.05 : 4.70);
  moreMult *= leagueTuning;

  // Crit vs DoT multi
  let critChancePct = 0;
  let critMultiPct = 150;
  let critExpectedMult = 1.0;
  if (arch.critMode === 'crit') {
    critChancePct = Math.min(100, Math.round(globalWeaponCritBase * (1 + incCrit / 100)));
    critMultiPct = Math.max(240, 175 + critMultiBonus);
    if (arch.damageStyle === 'dot' && keystones.has('Perfect Agony')) {
      dotMultiBonus += critMultiBonus;
    } else {
      critExpectedMult = 1 + (critChancePct / 100) * ((critMultiPct - 100) / 100);
    }
  }

  // DoT stacking (Poison / Crimson Dance Bleed / Ignite / Spell DoT)
  let dotStackMult = 1;
  if (arch.damageStyle === 'dot') {
    if (arch.elements.includes('chaos') && isAttackMain) {
      dotStackMult = Math.max(4, Math.min(14, hitsPerSec * 2.4)); // Poison stacks
    } else if (arch.elements.includes('chaos')) {
      dotStackMult = 2.6; // Chaos/Poison spell + Wither stacks
    } else if (arch.elements.includes('physical')) {
      dotStackMult = keystones.has('Crimson Dance') ? 4.2 : 2.8; // Aggravated/high bleed
    } else {
      dotStackMult = 2.5; // Ignite exposure / scorch / combustion / fire DoT
    }
  }

  const dotMult = arch.damageStyle === 'dot' ? (1 + dotMultiBonus / 100) * dotStackMult : 1;
  const avgHit = Math.round(baseHit * (1 + incDamage / 100) * moreMult * critExpectedMult * dotMult);
  const rawDps = arch.damageStyle === 'dot'
    ? avgHit
    : Math.round(avgHit * hitsPerSec * hitCountMult);

  const dpsMode: ProjectedOffense['dpsMode'] =
    arch.damageStyle === 'dot' ? 'DoT DPS'
      : arch.damageStyle === 'totem' ? 'Totem DPS'
        : arch.damageStyle === 'minion' ? 'Minion DPS'
          : arch.damageStyle === 'trap_mine' ? 'Trap/Mine DPS'
            : 'Hit DPS';

  const rateLabel = arch.damageStyle === 'dot'
    ? `+${dotMultiBonus}% DoT Multi`
    : arch.damageStyle === 'totem'
      ? `${maxTotems} Totems · ${hitsPerSec.toFixed(2)}/s`
      : arch.damageStyle === 'minion'
        ? `${hitCountMult} × ${hitsPerSec.toFixed(2)}/s`
        : `${hitsPerSec.toFixed(2)}/s`;

  return {
    totalDps: rawDps,
    hitDmg: avgHit,
    rateLabel,
    incDamagePct: incDamage,
    critChancePct,
    critMultiPct,
    skillLevel,
    dpsMode,
  };
}
