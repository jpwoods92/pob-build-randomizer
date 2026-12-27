import type { Rng } from '../rng.ts';
import type { Poe2TreeSelection } from './tree.ts';
import type {
  Poe2GameData,
  Poe2GemData,
  Poe2GeneratedSkills,
  Poe2SkillGemInstance,
  Poe2SkillGroup,
  Poe2WeaponSetup,
} from './types.ts';

function isUsableActiveGem(g: Poe2GemData): boolean {
  if (g.support) return false;
  if (!g.name || g.name.includes('{0}')) return false;
  if (g.weaponReqs?.some((r) => /Unborn Lich/i.test(r))) return false;
  return true;
}

function weaponSetupFromReqs(reqs: string[] | undefined, damageStyle: string, rng: Rng): Poe2WeaponSetup {
  const joined = (reqs ?? []).join(' | ');
  if (damageStyle === 'minion') {
    return rng.chance(0.55) ? 'sceptre_shield' : 'wand_sceptre';
  }
  if (/Bow/i.test(joined)) return 'bow_quiver';
  if (/Crossbow/i.test(joined)) return 'crossbow';
  if (/Quarterstaff/i.test(joined)) return 'quarterstaff';
  if (/Two Hand Mace/i.test(joined) && !/One Hand Mace/i.test(joined)) return 'two_hand_mace';
  if (/One Hand Mace/i.test(joined)) return rng.chance(0.45) ? 'two_hand_mace' : 'mace_shield';
  if (/Spear/i.test(joined)) return 'spear_buckler';
  if (/Talisman/i.test(joined)) return 'talisman';
  if (/Dual Daggers|Dagger/i.test(joined)) return 'dagger_focus';
  if (/Dual Swords|One Hand Sword/i.test(joined)) return rng.chance(0.35) ? 'two_hand_sword' : 'sword_shield';
  if (/Two Hand Sword/i.test(joined)) return 'two_hand_sword';
  if (/Flail/i.test(joined)) return 'flail_shield';
  if (/Claw/i.test(joined)) return 'claw_shield';
  if (/Any Melee Martial|Any Martial/i.test(joined)) {
    return rng.pick<Poe2WeaponSetup>(['quarterstaff', 'two_hand_mace', 'mace_shield', 'spear_buckler', 'sword_shield']);
  }
  if (/Shield|Buckler|Targe/i.test(joined)) return 'mace_shield';
  if (damageStyle === 'spell' || damageStyle === 'dot') {
    return rng.chance(0.55) ? 'wand_focus' : 'staff';
  }
  if (damageStyle === 'totem') {
    return rng.pick<Poe2WeaponSetup>(['mace_shield', 'two_hand_mace', 'staff', 'wand_focus']);
  }
  return rng.pick<Poe2WeaponSetup>(['bow_quiver', 'crossbow', 'quarterstaff', 'two_hand_mace', 'spear_buckler']);
}

export function pickPoe2MainSkillAndWeapon(
  data: Poe2GameData,
  selection: Poe2TreeSelection,
  rng: Rng,
): { mainSkill: Poe2GemData; weaponSetup: Poe2WeaponSetup } {
  const { damageStyle } = selection;
  const actives = data.gems.filter(isUsableActiveGem);

  const matchesStyle = (g: Poe2GemData): boolean => {
    const tags = new Set(g.tags);
    const gt = (g.gemType ?? '').toLowerCase();
    const text = `${g.name} ${g.tagString ?? ''} ${g.description ?? ''}`;
    if (damageStyle === 'minion') {
      return gt === 'minion' || tags.has('minion');
    }
    if (damageStyle === 'totem') {
      return gt === 'totem' || tags.has('totem') || /\btotem\b/i.test(g.name);
    }
    if (damageStyle === 'dot') {
      return (
        !g.spiritCost &&
        (tags.has('chaos') || tags.has('poison') || tags.has('ignite') || tags.has('bleed') || /damage over time|ignit|poison|bleed|chaotic/i.test(text))
      );
    }
    if (damageStyle === 'spell') {
      return !g.spiritCost && (gt === 'spell' || tags.has('spell')) && !tags.has('minion') && !tags.has('curse') && !tags.has('mark') && !tags.has('totem');
    }
    // attack
    return !g.spiritCost && (gt === 'attack' || tags.has('attack')) && !tags.has('minion') && !tags.has('warcry') && !tags.has('mark');
  };

  let pool = actives.filter(matchesStyle);
  if (damageStyle === 'minion') {
    const nonSpiritMinion = pool.filter((g) => !g.spiritCost);
    const spiritMinion = pool.filter((g) => Boolean(g.spiritCost));
    // Prefer a direct minion command or spirit skeleton skill as the showcase main skill.
    pool = spiritMinion.length > 0 ? spiritMinion : nonSpiritMinion;
  }
  // Prefer gems that deal damage and aren't pure utility buffs/curses/banners/guards.
  const offensivePool = pool.filter((g) => !['Buff', 'Banner', 'Warcry', 'Blocking', 'Mark'].includes(g.gemType ?? ''));
  if (offensivePool.length > 0) pool = offensivePool;
  if (pool.length === 0) {
    pool = actives.filter((g) => !g.spiritCost && (g.gemType === 'Attack' || g.gemType === 'Spell'));
  }

  const mainSkill = rng.weighted(pool, (g) => {
    let w = 1;
    if (damageStyle === 'spell' && g.gemType === 'Spell') w += 2;
    if (damageStyle === 'attack' && g.gemType === 'Attack') w += 2;
    if (damageStyle === 'minion' && g.spiritCost && /skeletal/i.test(g.name)) w += 3;
    if (damageStyle === 'dot' && /contagion|essence drain|chaos|poison|ignite|bleed/i.test(g.name)) w += 3;
    if ((g.tier ?? 1) >= 7) w += 0.8;
    return w;
  }) ?? pool[0];

  const weaponSetup = weaponSetupFromReqs(mainSkill.weaponReqs, damageStyle, rng);
  return { mainSkill, weaponSetup };
}

function weaponMatchesSetup(reqs: string[] | undefined, setup: Poe2WeaponSetup): boolean {
  if (!reqs || reqs.length === 0) return true;
  const joined = reqs.join(' | ');
  if (/Any Martial/i.test(joined)) return !['staff', 'wand_focus', 'wand_sceptre', 'sceptre_shield'].includes(setup);
  if (setup === 'bow_quiver') return /Bow/i.test(joined);
  if (setup === 'crossbow') return /Crossbow/i.test(joined);
  if (setup === 'quarterstaff') return /Quarterstaff|Unarmed/i.test(joined);
  if (setup === 'two_hand_mace') return /Two Hand Mace/i.test(joined);
  if (setup === 'mace_shield') return /One Hand Mace|Shield|Armoured Shield|Targe/i.test(joined);
  if (setup === 'spear_buckler') return /Spear|Buckler|Shield/i.test(joined);
  if (setup === 'two_hand_sword') return /Two Hand Sword/i.test(joined);
  if (setup === 'sword_shield') return /One Hand Sword|Shield/i.test(joined);
  if (setup === 'two_hand_axe') return /Two Hand Axe/i.test(joined);
  if (setup === 'axe_shield') return /One Hand Axe|Shield/i.test(joined);
  if (setup === 'dagger_focus') return /Dagger/i.test(joined);
  if (setup === 'flail_shield') return /Flail|Shield/i.test(joined);
  if (setup === 'claw_shield') return /Claw|Shield/i.test(joined);
  if (setup === 'talisman') return /Talisman/i.test(joined);
  if (setup === 'sceptre_shield') return /Shield|Targe|Armoured Shield/i.test(joined);
  return false;
}

export function canSupportPoe2Skill(active: Poe2GemData, support: Poe2GemData): boolean {
  if (!support.support || active.support) return false;
  const activeTypes = new Set([...(active.types ?? []), ...(active.minionTypes ?? [])]);
  if (support.require && support.require.length > 0) {
    // Require at least one listed SkillType to be present (matches PoB's common OR semantics cleanly).
    const hasReq = support.require.some((req) => req === 'AND' || req === 'OR' || req === 'NOT' || activeTypes.has(req));
    if (!hasReq) return false;
  }
  if (support.exclude && support.exclude.length > 0) {
    for (const ex of support.exclude) {
      if (ex === 'AND' || ex === 'OR' || ex === 'NOT') continue;
      if (activeTypes.has(ex)) return false;
    }
  }
  return true;
}

function scoreSupport(active: Poe2GemData, sup: Poe2GemData): number {
  const activeTags = new Set(active.tags);
  const desc = `${sup.name} ${sup.description ?? ''}`.toLowerCase();
  let score = 1;

  for (const tag of activeTags) {
    if (tag === 'strength' || tag === 'dexterity' || tag === 'intelligence' || tag === 'grants_active_skill') continue;
    if (sup.tags.includes(tag)) score += 2.2;
    if (desc.includes(tag.replace(/_/g, ' '))) score += 0.9;
  }
  if (/more .*damage|extra .*damage/i.test(sup.description ?? '')) score += 2.5;
  if (/attack speed|cast speed/i.test(sup.description ?? '')) score += 1.6;
  if (/critical/i.test(sup.description ?? '') && !activeTags.has('minion')) score += 0.8;
  if (/minion/i.test(sup.description ?? '') && activeTags.has('minion')) score += 3.5;
  if (/duration|area of effect|projectile/i.test(sup.description ?? '')) score += 0.7;
  if (/trigger|meta|cannot support/i.test(sup.name)) score -= 0.4;
  return score;
}

export function generatePoe2Skills(
  data: Poe2GameData,
  selection: Poe2TreeSelection,
  mainSkill: Poe2GemData,
  weaponSetup: Poe2WeaponSetup,
  spiritBudget: number,
  level: number,
  rng: Rng,
): Poe2GeneratedSkills {
  const gemLevel = Math.min(20, Math.max(1, Math.round(level / 4.6)));
  const gemQuality = level >= 88 ? 20 : 10;

  const allSupports = data.gems.filter((g) => g.support && g.name && !g.name.includes('{0}'));
  const allActives = data.gems.filter(isUsableActiveGem);

  // PoE 2 enforces unique support gems / gem families across the entire character.
  const usedSupportKeys = new Set<string>();
  const usedSupportFamilies = new Set<string>();
  const usedActiveKeys = new Set<string>([mainSkill.key]);

  const canUseSupport = (sup: Poe2GemData): boolean => {
    if (usedSupportKeys.has(sup.key)) return false;
    if (sup.gemFamily && sup.gemFamily.some((f) => usedSupportFamilies.has(f))) return false;
    return true;
  };

  const markSupportUsed = (sup: Poe2GemData): void => {
    usedSupportKeys.add(sup.key);
    for (const f of sup.gemFamily ?? []) usedSupportFamilies.add(f);
  };

  const pickSupportsFor = (active: Poe2GemData, count: number): Poe2GemData[] => {
    const picked: Poe2GemData[] = [];
    for (let i = 0; i < count; i++) {
      const candidates = allSupports.filter((s) => canUseSupport(s) && canSupportPoe2Skill(active, s));
      if (candidates.length === 0) break;
      const scored = candidates
        .map((s) => ({ s, score: scoreSupport(active, s) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 14);
      const chosen = rng.weighted(scored, (x) => Math.max(0.2, x.score ** 1.5))?.s ?? scored[0].s;
      picked.push(chosen);
      markSupportUsed(chosen);
    }
    return picked;
  };

  const mkInst = (gem: Poe2GemData, lvl = gemLevel, q = gemQuality): Poe2SkillGemInstance => ({
    gem,
    level: Math.min(gem.maxLevel || 20, lvl),
    quality: q,
    enabled: true,
  });

  const groups: Poe2SkillGroup[] = [];
  let spiritUsed = 0;

  // 1. Main Skill (reserve Spirit if main skill is a persistent minion/skill).
  const mainSpirit = mainSkill.spiritCost ?? 0;
  if (mainSpirit > 0 && mainSpirit <= spiritBudget) {
    spiritUsed += mainSpirit;
  }
  const mainSupports = pickSupportsFor(mainSkill, 5);
  groups.push({
    label: `Main Skill — ${mainSkill.name}`,
    enabled: true,
    includeInFullDps: true,
    spiritCost: mainSpirit,
    gems: [mkInst(mainSkill), ...mainSupports.map((s) => mkInst(s))],
  });

  // 2. Secondary Skill compatible with weapon setup & damage style.
  const secondaryCandidates = allActives.filter(
    (g) =>
      !usedActiveKeys.has(g.key) &&
      !g.spiritCost &&
      !['Buff', 'Banner', 'Blocking', 'Mark'].includes(g.gemType ?? '') &&
      !g.tags.includes('curse') &&
      weaponMatchesSetup(g.weaponReqs, weaponSetup),
  );
  if (secondaryCandidates.length > 0) {
    const sec = rng.weighted(secondaryCandidates, (g) => {
      let w = 1;
      if (g.gemType === mainSkill.gemType) w += 3;
      if (g.tags.some((t) => mainSkill.tags.includes(t) && t !== 'grants_active_skill')) w += 1.5;
      return w;
    }) ?? secondaryCandidates[0];
    usedActiveKeys.add(sec.key);
    const secSupports = pickSupportsFor(sec, rng.int(3, 4));
    groups.push({
      label: `Secondary — ${sec.name}`,
      enabled: true,
      includeInFullDps: false,
      spiritCost: 0,
      gems: [mkInst(sec), ...secSupports.map((s) => mkInst(s))],
    });
  }

  // 3. Persistent Spirit Buffs within remaining Spirit budget.
  const spiritBuffPool = allActives.filter(
    (g) =>
      !usedActiveKeys.has(g.key) &&
      Boolean(g.spiritCost) &&
      (g.spiritCost ?? 0) <= spiritBudget - spiritUsed &&
      (selection.damageStyle === 'minion'
        ? g.gemType === 'Minion' || g.gemType === 'Buff'
        : g.gemType === 'Buff' || /herald|arctic|wind dancer|ghost dance|grim feast|archmage|berserk|banner/i.test(g.name)),
  );
  const chosenBuffs: Poe2GemData[] = [];
  let remainingSpirit = spiritBudget - spiritUsed;
  const maxBuffs = selection.damageStyle === 'minion' ? 3 : 2;
  for (let i = 0; i < maxBuffs; i++) {
    const avail = spiritBuffPool.filter((g) => !usedActiveKeys.has(g.key) && (g.spiritCost ?? 0) <= remainingSpirit);
    if (avail.length === 0) break;
    const pick = rng.weighted(avail, (g) => {
      let w = 1;
      if (selection.defenseStyle === 'evasion' && /wind dancer/i.test(g.name)) w += 3;
      if (selection.defenseStyle === 'es' && /ghost dance|grim feast|discipline/i.test(g.name)) w += 3;
      if (selection.defenseStyle === 'armour' && /arctic armour|scavenged/i.test(g.name)) w += 3;
      if (selection.damageStyle === 'spell' && /archmage|herald/i.test(g.name)) w += 2.5;
      if (selection.damageStyle === 'attack' && /herald/i.test(g.name)) w += 3;
      if (selection.damageStyle === 'minion' && g.gemType === 'Minion') w += 2.5;
      return w;
    }) ?? avail[0];
    usedActiveKeys.add(pick.key);
    chosenBuffs.push(pick);
    const cost = pick.spiritCost ?? 0;
    spiritUsed += cost;
    remainingSpirit -= cost;
  }
  for (const buff of chosenBuffs) {
    const sup = pickSupportsFor(buff, rng.int(1, 2));
    groups.push({
      label: `Spirit — ${buff.name}`,
      enabled: true,
      includeInFullDps: false,
      spiritCost: buff.spiritCost ?? 0,
      gems: [mkInst(buff), ...sup.map((s) => mkInst(s))],
    });
  }

  // 4. Curse or Mark
  const debuffPool = allActives.filter(
    (g) => !usedActiveKeys.has(g.key) && !g.spiritCost && (g.tags.includes('curse') || g.tags.includes('mark')),
  );
  if (debuffPool.length > 0) {
    const debuff = rng.weighted(debuffPool, (g) => {
      let w = 1;
      if (selection.damageStyle === 'attack' && g.tags.includes('mark')) w += 2.5;
      if ((selection.damageStyle === 'spell' || selection.damageStyle === 'dot') && g.tags.includes('curse')) w += 2.5;
      if (g.tags.some((t) => mainSkill.tags.includes(t) && ['fire', 'cold', 'lightning', 'chaos', 'physical'].includes(t))) w += 3;
      return w;
    }) ?? debuffPool[0];
    usedActiveKeys.add(debuff.key);
    const debuffSups = pickSupportsFor(debuff, rng.int(1, 2));
    groups.push({
      label: `Debuff — ${debuff.name}`,
      enabled: true,
      includeInFullDps: false,
      spiritCost: 0,
      gems: [mkInst(debuff), ...debuffSups.map((s) => mkInst(s))],
    });
  }

  // 5. Utility / Warcry / Mobility (if non-spirit).
  const utilPool = allActives.filter(
    (g) =>
      !usedActiveKeys.has(g.key) &&
      !g.spiritCost &&
      (g.gemType === 'Warcry' || g.tags.includes('travel') || g.tags.includes('movement')) &&
      weaponMatchesSetup(g.weaponReqs, weaponSetup),
  );
  if (utilPool.length > 0) {
    const util = rng.pick(utilPool);
    usedActiveKeys.add(util.key);
    const utilSups = pickSupportsFor(util, rng.int(1, 2));
    groups.push({
      label: `Utility — ${util.name}`,
      enabled: true,
      includeInFullDps: false,
      spiritCost: 0,
      gems: [mkInst(util), ...utilSups.map((s) => mkInst(s))],
    });
  }

  return {
    mainSkill,
    weaponSetup,
    groups,
    spiritUsed,
    spiritBudget,
  };
}

/**
 * Rerolls a single support gem slot while strictly preserving PoE 2's unique
 * support gem and gemFamily rule across every skill group in the build.
 */
export function rerollPoe2SupportGem(
  data: Poe2GameData,
  skills: Poe2GeneratedSkills,
  groupIdx: number,
  gemIdx: number,
  rng: Rng,
): Poe2GeneratedSkills {
  const grp = skills.groups[groupIdx];
  if (!grp) return skills;
  const active = grp.gems[0]?.gem;
  const current = grp.gems[gemIdx];
  if (!active || !current || !current.gem.support) return skills;

  const usedKeys = new Set<string>();
  const usedFamilies = new Set<string>();
  skills.groups.forEach((g, gi) => {
    g.gems.forEach((inst, ii) => {
      if (gi === groupIdx && ii === gemIdx) return;
      if (!inst.gem.support) return;
      usedKeys.add(inst.gem.key);
      for (const fam of inst.gem.gemFamily ?? []) usedFamilies.add(fam);
    });
  });

  const allSupports = data.gems.filter((g) => g.support && g.name && !g.name.includes('{0}'));
  let candidates = allSupports.filter(
    (s) =>
      s.key !== current.gem.key &&
      !usedKeys.has(s.key) &&
      !(s.gemFamily ?? []).some((f) => usedFamilies.has(f)) &&
      canSupportPoe2Skill(active, s),
  );
  if (candidates.length === 0) {
    return skills;
  }

  const scored = candidates
    .map((s) => ({ s, score: scoreSupport(active, s) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 14);
  const picked = rng.weighted(scored, (x) => Math.max(0.2, x.score ** 1.4))?.s ?? scored[0].s;

  const nextGroups = skills.groups.map((g, gi) => {
    if (gi !== groupIdx) return g;
    return {
      ...g,
      gems: g.gems.map((inst, ii) =>
        ii === gemIdx
          ? { gem: picked, level: Math.min(picked.maxLevel || 20, inst.level), quality: inst.quality, enabled: inst.enabled }
          : inst,
      ),
    };
  });

  return {
    ...skills,
    groups: nextGroups,
  };
}
