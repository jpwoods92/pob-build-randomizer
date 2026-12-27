import type { Rng } from '../rng.ts';
import type { Poe2TreeSelection } from './tree.ts';
import type {
  Poe2BaseData,
  Poe2BuildOptions,
  Poe2DefenseStyle,
  Poe2GameData,
  Poe2GemData,
  Poe2GeneratedGear,
  Poe2GeneratedItem,
  Poe2GeneratedTree,
  Poe2ModData,
  Poe2RuneData,
  Poe2WeaponSetup,
} from './types.ts';

const RARE_PREFIXES = [
  'Bramble', 'Dragon', 'Vortex', 'Glyph', 'Storm', 'Soul', 'Shadow', 'Blood',
  'Tempest', 'Dread', 'Runic', 'Rift', 'Gloom', 'Iron', 'Sovereign', 'Apex',
];
const RARE_SUFFIXES = [
  'Ward', 'Bane', 'Grip', 'Guard', 'Crown', 'Stride', 'Knot', 'Coil',
  'Loop', 'Edge', 'Spire', 'Fang', 'Veil', 'Wrap', 'Clasp', 'Song',
];

function getReq(base: Poe2BaseData): { level?: number; str?: number; dex?: number; int?: number } {
  return Array.isArray(base.req) ? {} : (base.req ?? {});
}

function resolveModLine(line: string, rng: Rng): string {
  return line.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_m, a, b) => {
    const min = Number(a);
    const max = Number(b);
    const isFloat = a.includes('.') || b.includes('.');
    const val = min + (max - min) * rng.range(0.45, 1.0);
    return isFloat ? val.toFixed(1) : String(Math.round(val));
  });
}

function modWeightForTags(mod: Poe2ModData, tagSet: Set<string>): number {
  let w = 0;
  for (let i = 0; i < mod.wk.length; i++) {
    if (tagSet.has(mod.wk[i])) w = Math.max(w, mod.wv[i] ?? 0);
  }
  return w;
}

function scoreMod(
  mod: Poe2ModData,
  selection: Poe2TreeSelection,
  slot: string,
  needRes: boolean,
): number {
  const txt = mod.lines.join(' ');
  let s = 1;
  if (/maximum Life/i.test(txt)) s += selection.defenseStyle === 'es' ? 1.2 : 4.5;
  if (/Spirit\b/i.test(txt)) s += selection.damageStyle === 'minion' ? 6 : (slot === 'Amulet' || slot === 'Body Armour' ? 3.5 : 1.5);
  if (/to (Fire|Cold|Lightning) Resistance/i.test(txt)) s += needRes ? 6 : 2.8;
  if (/to all Elemental Resistances/i.test(txt)) s += needRes ? 7.5 : 4;
  if (/to Chaos Resistance/i.test(txt)) s += 2.2;
  if (/Movement Speed/i.test(txt) && slot === 'Boots') s += 6.5;
  if (/Armour/i.test(txt) && (selection.defenseStyle === 'armour' || selection.defenseStyle === 'hybrid')) s += 3;
  if (/Evasion/i.test(txt) && (selection.defenseStyle === 'evasion' || selection.defenseStyle === 'hybrid')) s += 3;
  if (/Energy Shield/i.test(txt) && (selection.defenseStyle === 'es' || selection.defenseStyle === 'hybrid')) s += 3.5;
  if (/to Level of all/i.test(txt)) s += 5;
  if (/Minion/i.test(txt) && selection.damageStyle === 'minion') s += 5;
  if (/Spell Damage|Cast Speed/i.test(txt) && (selection.damageStyle === 'spell' || selection.damageStyle === 'dot')) s += 4;
  if (/Physical Damage|Attack Speed|Critical/i.test(txt) && selection.damageStyle === 'attack') s += 3.5;
  if (/to Strength|to Dexterity|to Intelligence/i.test(txt)) s += 1.6;
  return s;
}

function rollRareMods(
  pool: Poe2ModData[],
  base: Poe2BaseData,
  ilvl: number,
  maxPrefix: number,
  maxSuffix: number,
  selection: Poe2TreeSelection,
  slot: string,
  rng: Rng,
  needRes = true,
): { explicits: string[] } {
  const tagSet = new Set(base.tags);
  const eligible = pool.filter((m) => m.lvl <= ilvl && modWeightForTags(m, tagSet) > 0);
  const usedGroups = new Set<string>();
  const explicits: string[] = [];

  const pickSide = (side: 'P' | 'S', count: number) => {
    for (let i = 0; i < count; i++) {
      const sidePool = eligible.filter((m) => m.t === side && !usedGroups.has(m.group));
      if (sidePool.length === 0) break;
      const picked = rng.weighted(sidePool, (m) => {
        const lvlBias = 0.5 + (m.lvl / Math.max(1, ilvl));
        return scoreMod(m, selection, slot, needRes) * lvlBias;
      });
      if (!picked) break;
      usedGroups.add(picked.group);
      for (const l of picked.lines) explicits.push(resolveModLine(l, rng));
    }
  };

  pickSide('P', maxPrefix);
  pickSide('S', maxSuffix);
  return { explicits };
}

function weaponSlotsForSetup(setup: Poe2WeaponSetup): { w1: string; w2: string | null } {
  switch (setup) {
    case 'bow_quiver': return { w1: 'Bow', w2: 'Quiver' };
    case 'crossbow': return { w1: 'Crossbow', w2: null };
    case 'quarterstaff': return { w1: 'Quarterstaff', w2: null };
    case 'staff': return { w1: 'Staff', w2: null };
    case 'wand_focus': return { w1: 'Wand', w2: 'Focus' };
    case 'wand_sceptre': return { w1: 'Wand', w2: 'Sceptre' };
    case 'sceptre_shield': return { w1: 'Sceptre', w2: 'Tower Shield' };
    case 'mace_shield': return { w1: 'One Hand Mace', w2: 'Tower Shield' };
    case 'two_hand_mace': return { w1: 'Two Hand Mace', w2: null };
    case 'spear_buckler': return { w1: 'Spear', w2: 'Buckler' };
    case 'sword_shield': return { w1: 'One Hand Sword', w2: 'Targe' };
    case 'two_hand_sword': return { w1: 'Two Hand Sword', w2: null };
    case 'axe_shield': return { w1: 'One Hand Axe', w2: 'Tower Shield' };
    case 'two_hand_axe': return { w1: 'Two Hand Axe', w2: null };
    case 'claw_shield': return { w1: 'Claw', w2: 'Buckler' };
    case 'dagger_focus': return { w1: 'Dagger', w2: 'Focus' };
    case 'flail_shield': return { w1: 'Flail', w2: 'Crest Shield' };
    case 'talisman': return { w1: 'Talisman', w2: null };
  }
}

function matchesDefenseStyle(base: Poe2BaseData, def: Poe2DefenseStyle): boolean {
  const a = base.armour ?? {};
  const ar = a.ArmourBaseMax ?? a.Armour ?? 0;
  const ev = a.EvasionBaseMax ?? a.Evasion ?? 0;
  const es = a.EnergyShieldBaseMax ?? a.EnergyShield ?? 0;
  if (def === 'armour') return ar > 0 && ev === 0 && es === 0;
  if (def === 'evasion') return ev > 0 && ar === 0 && es === 0;
  if (def === 'es') return es > 0 && ar === 0 && ev === 0;
  // hybrid
  return [ar > 0, ev > 0, es > 0].filter(Boolean).length >= 2;
}

function pickBase(
  bases: Record<string, Poe2BaseData>,
  baseType: string,
  level: number,
  defenseStyle: Poe2DefenseStyle | null,
  rng: Rng,
): Poe2BaseData {
  const all = Object.values(bases).filter((b) => b.type === baseType);
  let pool = all.filter((b) => (getReq(b).level ?? 0) <= level);
  if (pool.length === 0) pool = all;
  if (defenseStyle) {
    const defPool = pool.filter((b) => matchesDefenseStyle(b, defenseStyle));
    if (defPool.length > 0) pool = defPool;
  }
  pool.sort((a, b) => (getReq(b).level ?? 0) - (getReq(a).level ?? 0));
  const top = pool.slice(0, Math.min(5, pool.length));
  return rng.pick(top);
}

function runeSlotsForItem(slot: string, base: Poe2BaseData): string[] {
  const typeLower = base.type.toLowerCase();
  const out = [typeLower];
  if (slot === 'Body Armour') out.push('body armour', 'armour');
  else if (slot === 'Helmet') out.push('helmet', 'armour');
  else if (slot === 'Gloves') out.push('gloves', 'armour');
  else if (slot === 'Boots') out.push('boots', 'armour');
  else if (slot === 'Weapon 1' || slot === 'Weapon 2') {
    if (typeLower === 'wand' || typeLower === 'staff' || typeLower === 'sceptre' || typeLower === 'focus') {
      out.push('caster');
    } else if (/shield|buckler|targe/.test(typeLower)) {
      out.push('shield', 'armour');
    } else if (typeLower !== 'quiver') {
      out.push('weapon');
    }
  }
  return out;
}

function pickRunesForItem(
  runes: Poe2RuneData[],
  slot: string,
  base: Poe2BaseData,
  level: number,
  needRes: boolean,
  rng: Rng,
): { name: string; lines: string[] }[] {
  const count = Math.min(base.sockets ?? 0, slot === 'Body Armour' || slot === 'Weapon 1' ? 2 : 1);
  if (count <= 0) return [];
  const acceptSlots = new Set(runeSlotsForItem(slot, base));
  let pool = runes.filter((r) => acceptSlots.has(r.slot) && r.levelReq <= level);
  if (pool.length === 0) return [];
  if (slot === 'Body Armour' || slot === 'Helmet' || slot === 'Gloves' || slot === 'Boots' || /shield|buckler|targe/i.test(base.type)) {
    const resRunes = pool.filter((r) => r.type === 'Rune' && /Resistance/i.test(r.lines.join(' ')));
    if (needRes && resRunes.length > 0) pool = resRunes;
  }
  const picked: { name: string; lines: string[] }[] = [];
  for (let i = 0; i < count; i++) {
    const r = rng.weighted(pool, (cand) => {
      let w = cand.type === 'Rune' ? 3 : 1;
      if (/Resistance/i.test(cand.lines.join(' ')) && needRes) w += 4;
      if (cand.levelReq >= 20) w += 1;
      return w;
    }) ?? pool[0];
    picked.push({ name: r.name, lines: [...r.lines] });
  }
  return picked;
}

function buildRawText(item: Omit<Poe2GeneratedItem, 'rawText'>): string {
  const lines: string[] = [];
  lines.push(`Rarity: ${item.rarity}`);
  if (item.rarity === 'UNIQUE' || item.rarity === 'RARE') {
    lines.push(item.name);
    lines.push(item.baseName);
  } else {
    lines.push(item.name);
  }
  if (item.charmSlots) lines.push(`Charm Slots: ${item.charmSlots}`);
  if (item.base.spirit) lines.push(`Spirit: ${item.base.spirit}`);
  if (item.quality > 0) lines.push(`Quality: ${item.quality}`);
  if (item.sockets) lines.push(`Sockets: ${item.sockets}`);
  for (const r of item.runes) lines.push(`Rune: ${r.name}`);
  lines.push(`Item Level: ${item.itemLevel}`);

  const runeModLines = item.runes.flatMap((r) => r.lines.map((l) => `{rune}${l}`));
  const totalImplicits = runeModLines.length + item.implicits.length;
  lines.push(`Implicits: ${totalImplicits}`);
  for (const rl of runeModLines) lines.push(rl);
  for (const imp of item.implicits) lines.push(imp);
  for (const exp of item.explicits) lines.push(exp);
  return lines.join('\n');
}

function parseLineStats(lines: string[], out: {
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
  str: number;
  dex: number;
  int: number;
  spirit: number;
}): void {
  for (const raw of lines) {
    const l = raw.replace(/^\{rune\}/, '');
    let m;
    if ((m = /\+(\d+)% to all Elemental Resistances/i.exec(l))) {
      const v = Number(m[1]);
      out.fire += v; out.cold += v; out.lightning += v;
    } else {
      if ((m = /\+(\d+)% to Fire Resistance/i.exec(l))) out.fire += Number(m[1]);
      if ((m = /\+(\d+)% to Cold Resistance/i.exec(l))) out.cold += Number(m[1]);
      if ((m = /\+(\d+)% to Lightning Resistance/i.exec(l))) out.lightning += Number(m[1]);
      if ((m = /\+(\d+)% to Fire and Cold Resistances/i.exec(l))) { out.fire += Number(m[1]); out.cold += Number(m[1]); }
      if ((m = /\+(\d+)% to Fire and Lightning Resistances/i.exec(l))) { out.fire += Number(m[1]); out.lightning += Number(m[1]); }
      if ((m = /\+(\d+)% to Cold and Lightning Resistances/i.exec(l))) { out.cold += Number(m[1]); out.lightning += Number(m[1]); }
    }
    if ((m = /\+(\d+)% to Chaos Resistance/i.exec(l))) out.chaos += Number(m[1]);
    if ((m = /\+(\d+) to all Attributes/i.exec(l))) {
      const v = Number(m[1]);
      out.str += v; out.dex += v; out.int += v;
    } else {
      if ((m = /\+(\d+) to Strength/i.exec(l))) out.str += Number(m[1]);
      if ((m = /\+(\d+) to Dexterity/i.exec(l))) out.dex += Number(m[1]);
      if ((m = /\+(\d+) to Intelligence/i.exec(l))) out.int += Number(m[1]);
    }
    if ((m = /\+(\d+) to Spirit\b/i.exec(l))) out.spirit += Number(m[1]);
  }
}

export function generatePoe2Gear(
  data: Poe2GameData,
  options: Poe2BuildOptions,
  selection: Poe2TreeSelection,
  tree: Poe2GeneratedTree,
  weaponSetup: Poe2WeaponSetup,
  rng: Rng,
  skillGemsForReqs: Poe2GemData[] = [],
): Poe2GeneratedGear {
  const level = options.level;
  const ilvl = Math.min(84, Math.max(60, level - 8));
  const items: Poe2GeneratedItem[] = [];
  const slotMap: Record<string, number> = {};
  const jewelMap: Record<string, number> = {};
  let nextId = 1;

  const { w1, w2 } = weaponSlotsForSetup(weaponSetup);
  const equipPlan: { slot: string; type: string; defStyle: Poe2DefenseStyle | null }[] = [
    { slot: 'Weapon 1', type: w1, defStyle: null },
    ...(w2 ? [{ slot: 'Weapon 2', type: w2, defStyle: /shield|buckler|targe|focus/i.test(w2) ? selection.defenseStyle : null }] : []),
    { slot: 'Helmet', type: 'Helmet', defStyle: selection.defenseStyle },
    { slot: 'Body Armour', type: 'Body Armour', defStyle: selection.defenseStyle },
    { slot: 'Gloves', type: 'Gloves', defStyle: selection.defenseStyle },
    { slot: 'Boots', type: 'Boots', defStyle: selection.defenseStyle },
    { slot: 'Amulet', type: 'Amulet', defStyle: null },
    { slot: 'Ring 1', type: 'Ring', defStyle: null },
    { slot: 'Ring 2', type: 'Ring', defStyle: null },
    { slot: 'Belt', type: 'Belt', defStyle: null },
  ];

  // Track unique count (0-2) on non-weapon armour/jewelry slots so weapon setups stay valid.
  const uniqueSlots = new Set(['Helmet', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt']);
  let uniquesUsed = 0;
  const maxUniques = options.leagueMode === 'hardcore' ? 1 : 2;
  const usedUniqueNames = new Set<string>();

  const totals = {
    fire: -60,
    cold: -60,
    lightning: -60,
    chaos: 0,
    str: tree.attributes.str,
    dex: tree.attributes.dex,
    int: tree.attributes.int,
    spirit: 0,
  };

  for (const entry of equipPlan) {
    const id = nextId++;
    let item: Poe2GeneratedItem | null = null;

    if (uniquesUsed < maxUniques && uniqueSlots.has(entry.slot) && rng.chance(options.economy === 'ssf' ? 0.08 : 0.22)) {
      const uPool = data.uniques.filter(
        (u) => u.type === entry.type && !usedUniqueNames.has(u.name) && (u.levelReq ?? 0) <= level,
      );
      if (uPool.length > 0) {
        const u = rng.pick(uPool);
        const base = data.bases[u.base];
        if (base) {
          usedUniqueNames.add(u.name);
          uniquesUsed += 1;
          const needRes = totals.fire < 75 || totals.cold < 75 || totals.lightning < 75;
          const runes = pickRunesForItem(data.mods.runes, entry.slot, base, level, needRes, rng);
          const sockets = runes.length > 0 ? Array(runes.length).fill('S').join(' ') : '';
          const charmSlots = entry.slot === 'Belt' ? 2 : undefined;
          const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
            id,
            slot: entry.slot,
            rarity: 'UNIQUE',
            name: u.name,
            baseName: u.base,
            base,
            itemLevel: ilvl,
            quality: entry.slot === 'Ring 1' || entry.slot === 'Ring 2' || entry.slot === 'Amulet' || entry.slot === 'Belt' ? 0 : 20,
            sockets,
            charmSlots,
            runes,
            implicits: u.implicits.map((l) => resolveModLine(l, rng)),
            explicits: u.explicits.map((l) => resolveModLine(l, rng)),
          };
          item = { ...partial, rawText: buildRawText(partial) };
        }
      }
    }

    if (!item) {
      const base = pickBase(data.bases, entry.type, level, entry.defStyle, rng);
      const needRes = totals.fire < 75 || totals.cold < 75 || totals.lightning < 75;
      const { explicits } = rollRareMods(
        data.mods.item,
        base,
        ilvl,
        3,
        3,
        selection,
        entry.slot,
        rng,
        needRes,
      );
      const runes = pickRunesForItem(data.mods.runes, entry.slot, base, level, needRes, rng);
      const sockets = runes.length > 0 ? Array(runes.length).fill('S').join(' ') : '';
      let charmSlots: number | undefined;
      if (entry.slot === 'Belt') {
        const hasExtraCharm = explicits.some((l) => /Charm Slots?/i.test(l));
        charmSlots = hasExtraCharm ? 3 : 2;
      }
      const implicits = base.implicit ? [resolveModLine(base.implicit, rng)] : [];
      const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
        id,
        slot: entry.slot,
        rarity: 'RARE',
        name: `${rng.pick(RARE_PREFIXES)} ${rng.pick(RARE_SUFFIXES)}`,
        baseName: base.name,
        base,
        itemLevel: ilvl,
        quality: entry.slot === 'Ring 1' || entry.slot === 'Ring 2' || entry.slot === 'Amulet' || entry.slot === 'Belt' ? 0 : 20,
        sockets,
        charmSlots,
        runes,
        implicits,
        explicits,
      };
      item = { ...partial, rawText: buildRawText(partial) };
    }

    if (item.base.spirit) totals.spirit += item.base.spirit;
    parseLineStats(item.implicits, totals);
    parseLineStats(item.explicits, totals);
    for (const r of item.runes) parseLineStats(r.lines, totals);

    items.push(item);
    slotMap[entry.slot] = id;
  }

  // Ensure elemental resistances are reasonably covered with crafted resistance lines if still low.
  const bodyOrRing = items.find((i) => i.slot === 'Ring 2' && i.rarity === 'RARE')
    ?? items.find((i) => i.slot === 'Belt' && i.rarity === 'RARE')
    ?? items.find((i) => i.rarity === 'RARE' && !i.slot.startsWith('Weapon'));
  if (bodyOrRing) {
    let added = false;
    const extra: string[] = [];
    if (totals.fire < 75) {
      const gap = Math.min(45, 75 - totals.fire);
      extra.push(`+${gap}% to Fire Resistance`);
      totals.fire += gap;
      added = true;
    }
    if (totals.cold < 75) {
      const gap = Math.min(45, 75 - totals.cold);
      extra.push(`+${gap}% to Cold Resistance`);
      totals.cold += gap;
      added = true;
    }
    if (totals.lightning < 75) {
      const gap = Math.min(45, 75 - totals.lightning);
      extra.push(`+${gap}% to Lightning Resistance`);
      totals.lightning += gap;
      added = true;
    }
    if (added) {
      bodyOrRing.explicits.push(...extra);
      bodyOrRing.rawText = buildRawText(bodyOrRing);
    }
  }

  // 2 Flasks ONLY: Flask 1 (Life) + Flask 2 (Mana)
  const flaskBases = Object.values(data.bases).filter((b) => b.type === 'Flask');
  const pickFlaskBase = (kind: 'life' | 'mana'): Poe2BaseData => {
    const tag = kind === 'life' ? 'life_flask' : 'mana_flask';
    let pool = flaskBases.filter((b) => b.tags.includes(tag) || b.name.toLowerCase().includes(`${kind} flask`));
    const leveled = pool.filter((b) => (getReq(b).level ?? 0) <= level);
    if (leveled.length > 0) pool = leveled;
    pool.sort((a, b) => (getReq(b).level ?? 0) - (getReq(a).level ?? 0));
    return pool[0] ?? flaskBases[0];
  };

  for (const [slot, kind] of [['Flask 1', 'life'], ['Flask 2', 'mana']] as const) {
    const base = pickFlaskBase(kind);
    const { explicits } = rollRareMods(data.mods.flask, base, ilvl, 1, 1, selection, slot, rng, false);
    const id = nextId++;
    const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
      id,
      slot,
      rarity: 'MAGIC',
      name: base.name,
      baseName: base.name,
      base,
      itemLevel: ilvl,
      quality: 20,
      sockets: '',
      runes: [],
      implicits: base.implicit ? [resolveModLine(base.implicit, rng)] : [],
      explicits,
    };
    items.push({ ...partial, rawText: buildRawText(partial) });
    slotMap[slot] = id;
  }

  // Belt Charms (Charm 1 .. Charm N)
  const beltItem = items.find((i) => i.slot === 'Belt');
  const charmCount = Math.min(3, Math.max(1, beltItem?.charmSlots ?? 2));
  const charmBases = Object.values(data.bases).filter((b) => b.type === 'Charm');
  const usedCharms = new Set<string>();
  for (let i = 0; i < charmCount; i++) {
    const avail = charmBases.filter((b) => !usedCharms.has(b.name));
    if (avail.length === 0) break;
    const base = rng.weighted(avail, (b) => {
      if (/thawing|staunching|stone/i.test(b.name)) return 3;
      if (/grounding|dousing|antidote/i.test(b.name)) return 2;
      return 1;
    }) ?? avail[0];
    usedCharms.add(base.name);
    const slot = `Charm ${i + 1}`;
    const { explicits } = rollRareMods(data.mods.charm, base, ilvl, 1, 1, selection, slot, rng, false);
    const id = nextId++;
    const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
      id,
      slot,
      rarity: 'MAGIC',
      name: base.name,
      baseName: base.name,
      base,
      itemLevel: ilvl,
      quality: 20,
      sockets: '',
      runes: [],
      implicits: base.implicit ? [resolveModLine(base.implicit, rng)] : [],
      explicits,
    };
    items.push({ ...partial, rawText: buildRawText(partial) });
    slotMap[slot] = id;
  }

  // Tree Jewels
  const jewelBases = Object.values(data.bases).filter((b) => b.type === 'Jewel');
  for (const nodeId of tree.jewelSockets) {
    if (jewelBases.length === 0) break;
    const base = rng.weighted(jewelBases, (b) => {
      const n = b.name.toLowerCase();
      if (selection.defenseStyle === 'armour' && n.includes('ruby')) return 3;
      if (selection.defenseStyle === 'evasion' && n.includes('emerald')) return 3;
      if (selection.defenseStyle === 'es' && n.includes('sapphire')) return 3;
      return 1;
    }) ?? jewelBases[0];
    const { explicits } = rollRareMods(data.mods.jewel, base, ilvl, 2, 2, selection, 'Jewel', rng, false);
    const id = nextId++;
    const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
      id,
      slot: `Jewel #${nodeId}`,
      rarity: 'RARE',
      name: `${rng.pick(RARE_PREFIXES)} ${rng.pick(RARE_SUFFIXES)}`,
      baseName: base.name,
      base,
      itemLevel: ilvl,
      quality: 0,
      sockets: '',
      runes: [],
      implicits: base.implicit ? [resolveModLine(base.implicit, rng)] : [],
      explicits,
      jewelNodeId: nodeId,
    };
    items.push({ ...partial, rawText: buildRawText(partial) });
    jewelMap[String(nodeId)] = id;
  }

  const requiredAttributes = computePoe2RequiredAttributes(items, skillGemsForReqs);

  return {
    items,
    slotMap,
    jewelMap,
    spiritFromGear: totals.spirit,
    resists: {
      fire: totals.fire,
      cold: totals.cold,
      lightning: totals.lightning,
      chaos: totals.chaos,
    },
    attributes: {
      str: totals.str,
      dex: totals.dex,
      int: totals.int,
    },
    requiredAttributes,
  };
}

export function computePoe2RequiredAttributes(
  items: Poe2GeneratedItem[],
  gems: Poe2GemData[],
): { str: number; dex: number; int: number } {
  let str = 0;
  let dex = 0;
  let int = 0;
  for (const it of items) {
    const req = getReq(it.base);
    str = Math.max(str, req.str ?? 0);
    dex = Math.max(dex, req.dex ?? 0);
    int = Math.max(int, req.int ?? 0);
  }
  for (const g of gems) {
    str = Math.max(str, g.str ?? 0);
    dex = Math.max(dex, g.dex ?? 0);
    int = Math.max(int, g.int ?? 0);
  }
  return { str, dex, int };
}

export function syncPoe2GearWithNewTree(
  data: Poe2GameData,
  gear: Poe2GeneratedGear,
  selection: Poe2TreeSelection,
  nextTree: Poe2GeneratedTree,
  level: number,
  rng: Rng,
  gems: Poe2GemData[],
): Poe2GeneratedGear {
  const ilvl = Math.min(84, Math.max(60, level - 8));
  const nonJewels = gear.items.filter((it) => it.jewelNodeId === undefined);
  let nextId = nonJewels.reduce((m, it) => Math.max(m, it.id), 0) + 1;
  const jewelBases = Object.values(data.bases).filter((b) => b.type === 'Jewel');
  const newJewels: Poe2GeneratedItem[] = [];
  const jewelMap: Record<string, number> = {};

  for (const nodeId of nextTree.jewelSockets) {
    if (jewelBases.length === 0) break;
    const base = rng.pick(jewelBases);
    const { explicits } = rollRareMods(data.mods.jewel, base, ilvl, 2, 2, selection, 'Jewel', rng, false);
    const id = nextId++;
    const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
      id,
      slot: `Jewel #${nodeId}`,
      rarity: 'RARE',
      name: `${rng.pick(RARE_PREFIXES)} ${rng.pick(RARE_SUFFIXES)}`,
      baseName: base.name,
      base,
      itemLevel: ilvl,
      quality: 0,
      sockets: '',
      runes: [],
      implicits: base.implicit ? [resolveModLine(base.implicit, rng)] : [],
      explicits,
      jewelNodeId: nodeId,
    };
    newJewels.push({ ...partial, rawText: buildRawText(partial) });
    jewelMap[String(nodeId)] = id;
  }

  const items = [...nonJewels, ...newJewels];
  const requiredAttributes = computePoe2RequiredAttributes(items, gems);
  return {
    ...gear,
    items,
    jewelMap,
    requiredAttributes,
  };
}

/**
 * Rerolls a single PoE 2 item (equipment, Flask 1/2, Charm 1..N, or tree Jewel)
 * while preserving its id, slot, and jewelNodeId and recomputing gear totals.
 */
export function rerollPoe2GearItem(
  data: Poe2GameData,
  options: Poe2BuildOptions,
  selection: Poe2TreeSelection,
  tree: Poe2GeneratedTree,
  gear: Poe2GeneratedGear,
  itemId: number,
  rng: Rng,
  gems: Poe2GemData[],
): Poe2GeneratedGear {
  const idx = gear.items.findIndex((it) => it.id === itemId);
  if (idx < 0) return gear;
  const old = gear.items[idx];
  const level = options.level;
  const ilvl = Math.min(84, Math.max(60, level - 8));

  let replacement: Poe2GeneratedItem;

  if (old.jewelNodeId !== undefined) {
    const jewelBases = Object.values(data.bases).filter((b) => b.type === 'Jewel');
    const base = rng.pick(jewelBases);
    const { explicits } = rollRareMods(data.mods.jewel, base, ilvl, 2, 2, selection, 'Jewel', rng, false);
    const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
      id: old.id,
      slot: old.slot,
      rarity: 'RARE',
      name: `${rng.pick(RARE_PREFIXES)} ${rng.pick(RARE_SUFFIXES)}`,
      baseName: base.name,
      base,
      itemLevel: ilvl,
      quality: 0,
      sockets: '',
      runes: [],
      implicits: base.implicit ? [resolveModLine(base.implicit, rng)] : [],
      explicits,
      jewelNodeId: old.jewelNodeId,
    };
    replacement = { ...partial, rawText: buildRawText(partial) };
  } else if (old.slot === 'Flask 1' || old.slot === 'Flask 2') {
    const kind = old.slot === 'Flask 1' ? 'life' : 'mana';
    const tag = kind === 'life' ? 'life_flask' : 'mana_flask';
    const flaskBases = Object.values(data.bases).filter((b) => b.type === 'Flask');
    let pool = flaskBases.filter((b) => b.tags.includes(tag) || b.name.toLowerCase().includes(`${kind} flask`));
    const leveled = pool.filter((b) => (getReq(b).level ?? 0) <= level);
    if (leveled.length > 0) pool = leveled;
    pool.sort((a, b) => (getReq(b).level ?? 0) - (getReq(a).level ?? 0));
    const base = pool[0] ?? old.base;
    const { explicits } = rollRareMods(data.mods.flask, base, ilvl, 1, 1, selection, old.slot, rng, false);
    const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
      id: old.id,
      slot: old.slot,
      rarity: 'MAGIC',
      name: base.name,
      baseName: base.name,
      base,
      itemLevel: ilvl,
      quality: 20,
      sockets: '',
      runes: [],
      implicits: base.implicit ? [resolveModLine(base.implicit, rng)] : [],
      explicits,
    };
    replacement = { ...partial, rawText: buildRawText(partial) };
  } else if (old.slot.startsWith('Charm ')) {
    const charmBases = Object.values(data.bases).filter((b) => b.type === 'Charm');
    const otherNames = new Set(gear.items.filter((it) => it.id !== old.id && it.slot.startsWith('Charm ')).map((it) => it.baseName));
    const avail = charmBases.filter((b) => !otherNames.has(b.name));
    const base = rng.pick(avail.length > 0 ? avail : charmBases);
    const { explicits } = rollRareMods(data.mods.charm, base, ilvl, 1, 1, selection, old.slot, rng, false);
    const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
      id: old.id,
      slot: old.slot,
      rarity: 'MAGIC',
      name: base.name,
      baseName: base.name,
      base,
      itemLevel: ilvl,
      quality: 20,
      sockets: '',
      runes: [],
      implicits: base.implicit ? [resolveModLine(base.implicit, rng)] : [],
      explicits,
    };
    replacement = { ...partial, rawText: buildRawText(partial) };
  } else {
    const defStyle = ['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(old.slot) || (old.slot === 'Weapon 2' && /shield|buckler|targe|focus/i.test(old.base.type))
      ? selection.defenseStyle
      : null;
    const base = pickBase(data.bases, old.base.type, level, defStyle, rng);
    const { explicits } = rollRareMods(data.mods.item, base, ilvl, 3, 3, selection, old.slot, rng, true);
    const runes = pickRunesForItem(data.mods.runes, old.slot, base, level, true, rng);
    const sockets = runes.length > 0 ? Array(runes.length).fill('S').join(' ') : '';
    const charmSlots = old.slot === 'Belt' ? (old.charmSlots ?? 2) : undefined;
    const partial: Omit<Poe2GeneratedItem, 'rawText'> = {
      id: old.id,
      slot: old.slot,
      rarity: 'RARE',
      name: `${rng.pick(RARE_PREFIXES)} ${rng.pick(RARE_SUFFIXES)}`,
      baseName: base.name,
      base,
      itemLevel: ilvl,
      quality: ['Ring 1', 'Ring 2', 'Amulet', 'Belt'].includes(old.slot) ? 0 : 20,
      sockets,
      charmSlots,
      runes,
      implicits: base.implicit ? [resolveModLine(base.implicit, rng)] : [],
      explicits,
    };
    replacement = { ...partial, rawText: buildRawText(partial) };
  }

  const nextItems = gear.items.map((it) => (it.id === old.id ? replacement : it));

  const totals = {
    fire: -60,
    cold: -60,
    lightning: -60,
    chaos: 0,
    str: tree.attributes.str,
    dex: tree.attributes.dex,
    int: tree.attributes.int,
    spirit: 0,
  };
  for (const it of nextItems) {
    if (it.jewelNodeId !== undefined) continue;
    if (it.base.spirit) totals.spirit += it.base.spirit;
    parseLineStats(it.implicits, totals);
    parseLineStats(it.explicits, totals);
    for (const r of it.runes) parseLineStats(r.lines, totals);
  }

  return {
    ...gear,
    items: nextItems,
    spiritFromGear: totals.spirit,
    resists: {
      fire: totals.fire,
      cold: totals.cold,
      lightning: totals.lightning,
      chaos: totals.chaos,
    },
    attributes: {
      str: totals.str,
      dex: totals.dex,
      int: totals.int,
    },
    requiredAttributes: computePoe2RequiredAttributes(nextItems, gems),
  };
}
