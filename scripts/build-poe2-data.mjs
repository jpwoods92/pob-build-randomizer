#!/usr/bin/env node
// Converts Path of Building PoE2's tree.json + GameVersions.lua + Lua data files into compact JSON
// consumed by the lazy-loaded PoE 2 engine (src/data/poe2/*.json).
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLuaReturn, parseLuaValue } from './lua-parse.mjs';
import { parsePoe2GameVersionsLua } from './pob-version.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pob2Dir = join(root, '.cache/pob2');
const pob2Data = join(pob2Dir, 'src/Data');
const outDir = join(root, 'src/data/poe2');
mkdirSync(outDir, { recursive: true });

const read = (p) => readFileSync(p, 'utf8');
const write = (name, obj) => {
  const json = JSON.stringify(obj);
  writeFileSync(join(outDir, name), json);
  console.log(`wrote src/data/poe2/${name} (${(json.length / 1024).toFixed(0)} KB)`);
};

function detectPoe2TreeVersion() {
  return parsePoe2GameVersionsLua(read(join(pob2Dir, 'src/GameVersions.lua')));
}

// ---------------------------------------------------------------------------
// Passive tree
// ---------------------------------------------------------------------------
function buildPoe2Tree() {
  const { version, display, targetVersion } = detectPoe2TreeVersion();
  const treeFile = join(pob2Dir, 'src/TreeData', version, 'tree.json');
  const raw = JSON.parse(read(treeFile));

  const orbitRadii = raw.constants?.orbitRadii ?? [];
  const orbitAnglesByOrbit = raw.constants?.orbitAnglesByOrbit ?? [];

  const excluded = new Set();
  for (const [id, n] of Object.entries(raw.nodes)) {
    if (
      !n ||
      id === 'root' ||
      n.isOnlyImage ||
      n.isProxy ||
      n.isBlighted ||
      n.group === undefined ||
      !raw.groups[n.group - 1]
    ) {
      excluded.add(id);
    }
  }

  const nodes = {};
  for (const [id, n] of Object.entries(raw.nodes)) {
    if (excluded.has(id)) continue;
    // CRITICAL: PoB2 tree.json uses 1-based group indices into the 0-based JSON array raw.groups.
    const g = raw.groups[n.group - 1];
    const orbit = n.orbit ?? 0;
    const orbitIndex = n.orbitIndex ?? 0;
    const angle = orbitAnglesByOrbit[orbit]?.[orbitIndex] ?? 0;
    const r = orbitRadii[orbit] ?? 0;

    let type = 'normal';
    if (Array.isArray(n.classesStart) && n.classesStart.length > 0) type = 'start';
    else if (n.isAscendancyStart) type = 'ascStart';
    else if (n.isKeystone) type = 'keystone';
    else if (n.isJewelSocket) type = 'jewel';
    else if (n.isNotable) type = 'notable';

    const adj = new Set();
    for (const conn of n.connections ?? []) {
      const targetId = typeof conn === 'number' ? conn : conn?.id;
      if (targetId === undefined) continue;
      const targetKey = String(targetId);
      if (!excluded.has(targetKey) && raw.nodes[targetKey]) {
        adj.add(Number(targetId));
      }
    }

    const node = {
      n: n.name ?? '',
      t: type,
      x: Math.round(g.x + Math.sin(angle) * r),
      y: Math.round(g.y - Math.cos(angle) * r),
      adj: [...adj],
    };
    if (Array.isArray(n.stats) && n.stats.length > 0) node.s = n.stats;
    if (n.ascendancyName) node.a = n.ascendancyName;
    if (n.isAttribute) node.attr = 1;
    if (n.grantedPassivePoints) node.gp = n.grantedPassivePoints;
    if (n.grantedStrength) node.gs = n.grantedStrength;
    if (n.grantedDexterity) node.gd = n.grantedDexterity;
    if (n.grantedIntelligence) node.gi = n.grantedIntelligence;

    nodes[id] = node;
  }

  for (const [, node] of Object.entries(nodes)) {
    node.adj = node.adj.filter((otherId) => Boolean(nodes[String(otherId)]));
  }
  for (const [id, node] of Object.entries(nodes)) {
    const numId = Number(id);
    for (const otherId of node.adj) {
      const other = nodes[String(otherId)];
      if (other && !other.adj.includes(numId)) other.adj.push(numId);
    }
  }

  const rawNodeEntries = Object.entries(raw.nodes);
  const includedNodeEntries = Object.entries(nodes);

  const classes = raw.classes.map((c, i) => {
    const startMatch = rawNodeEntries.find(
      ([id, n]) => !excluded.has(id) && Array.isArray(n.classesStart) && n.classesStart.includes(c.name),
    );
    if (!startMatch) {
      throw new Error(`Could not locate PoE 2 start node for class "${c.name}"`);
    }

    const ascendancies = (c.ascendancies ?? []).map((a, j) => {
      const ascStart = includedNodeEntries.find(
        ([, n]) => n.t === 'ascStart' && (n.a === a.id || n.a === a.name),
      );
      return {
        id: j + 1,
        internal: a.id,
        internalId: a.internalId ?? a.id,
        name: a.name,
        start: ascStart ? Number(ascStart[0]) : null,
      };
    });

    return {
      id: i,
      integerId: c.integerId ?? i,
      name: c.name,
      str: c.base_str,
      dex: c.base_dex,
      int: c.base_int,
      start: Number(startMatch[0]),
      ascendancies,
    };
  });

  return {
    version,
    display,
    targetVersion,
    urlVersion: display,
    points: { totalPoints: 123, ascendancyPoints: 8 },
    bounds: { minX: raw.min_x, minY: raw.min_y, maxX: raw.max_x, maxY: raw.max_y },
    classes,
    nodes,
  };
}

// ---------------------------------------------------------------------------
// Gems + skills
// ---------------------------------------------------------------------------
const SKILL_FILES = ['act_str.lua', 'act_dex.lua', 'act_int.lua', 'sup_str.lua', 'sup_dex.lua', 'sup_int.lua'];

function parsePoe2SkillFiles() {
  const skills = {};
  const dir = join(pob2Data, 'Skills');
  for (const file of SKILL_FILES) {
    let src;
    try {
      src = read(join(dir, file));
    } catch {
      continue;
    }
    const re = /^skills\["([^"]+)"\] = \{/gm;
    const starts = [];
    let m;
    while ((m = re.exec(src))) starts.push({ id: m[1], pos: m.index });
    starts.forEach((s, i) => {
      const block = src.slice(s.pos, i + 1 < starts.length ? starts[i + 1].pos : src.length);
      const field = (name) => {
        const fm = new RegExp(`^\\t${name} = (.*?),?\\r?$`, 'm').exec(block);
        return fm ? fm[1] : undefined;
      };
      const typeList = (name) => {
        const v = field(name);
        if (!v) return [];
        return [...v.matchAll(/SkillType\.(\w+)/g)].map((x) => x[1]);
      };
      const famRaw = field('gemFamily');
      const gemFamily = famRaw ? [...famRaw.matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];

      const levelsBlock = /^\tlevels = \{([\s\S]*?)\n\t\},?/m.exec(block)?.[1] ?? '';
      const spiritMatches = [...levelsBlock.matchAll(/spiritReservationFlat\s*=\s*([\d.]+)/g)];
      const spiritCost = spiritMatches.length > 0 ? Number(spiritMatches[spiritMatches.length - 1][1]) : 0;

      const lvl20 = /\[20\] = \{([^\n]*)\}/.exec(levelsBlock) || /\[1\] = \{([^\n]*)\}/.exec(levelsBlock);
      const lvl = lvl20 ? lvl20[1] : '';
      const lvlReqMatch = /levelRequirement\s*=\s*([\d.]+)/.exec(lvl);
      const desc = /^\tdescription = "((?:[^"\\]|\\.)*)"/m.exec(block);

      skills[s.id] = {
        name: /^\tname = "([^"]*)"/m.exec(block)?.[1],
        color: Number(field('color') ?? 0),
        support: field('support') === 'true',
        hidden: field('hidden') === 'true',
        legacy: field('legacy') === 'true',
        types: typeList('skillTypes'),
        minionTypes: typeList('minionSkillTypes'),
        require: typeList('requireSkillTypes'),
        exclude: typeList('excludeSkillTypes'),
        add: typeList('addSkillTypes'),
        gemFamily,
        spiritCost: spiritCost > 0 ? spiritCost : undefined,
        levelReq: lvlReqMatch ? Number(lvlReqMatch[1]) : undefined,
        description: desc ? desc[1].replace(/\\n/g, ' ').replace(/\\"/g, '"') : undefined,
      };
    });
  }
  return skills;
}

function buildPoe2Gems() {
  const gemsRaw = parseLuaReturn(read(join(pob2Data, 'Gems.lua')));
  const skills = parsePoe2SkillFiles();
  const gems = [];
  for (const [key, g] of Object.entries(gemsRaw)) {
    const sk = skills[g.grantedEffectId];
    if (!sk || sk.hidden || sk.legacy) continue;
    const tags = Object.keys(g.tags || {});
    const weaponReqs = typeof g.weaponRequirements === 'string' && g.weaponRequirements.trim()
      ? g.weaponRequirements.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    gems.push({
      key,
      gameId: g.gameId ?? key,
      variantId: g.variantId ?? g.grantedEffectId,
      skillId: g.grantedEffectId,
      name: g.name ?? sk.name,
      gemType: g.gemType || undefined,
      tags,
      tagString: g.tagString || undefined,
      weaponReqs: weaponReqs.length > 0 ? weaponReqs : undefined,
      str: g.reqStr || 0,
      dex: g.reqDex || 0,
      int: g.reqInt || 0,
      maxLevel: g.naturalMaxLevel || 20,
      tier: g.Tier || undefined,
      support: sk.support,
      color: sk.color,
      types: sk.types,
      minionTypes: sk.minionTypes.length ? sk.minionTypes : undefined,
      require: sk.require.length ? sk.require : undefined,
      exclude: sk.exclude.length ? sk.exclude : undefined,
      add: sk.add.length ? sk.add : undefined,
      gemFamily: sk.gemFamily.length ? sk.gemFamily : undefined,
      spiritCost: sk.spiritCost,
      levelReq: sk.levelReq,
      description: sk.description,
    });
  }
  return gems;
}

// ---------------------------------------------------------------------------
// Item bases (PoB2 keys itemBases by metadata path; display name is in value.name)
// ---------------------------------------------------------------------------
const SKIP_BASE_FILES = new Set(['fishing.lua', 'coin.lua', 'incursionlimb.lua', 'traptool.lua']);

function buildPoe2Bases() {
  const bases = {};
  const dir = join(pob2Data, 'Bases');
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.lua') || SKIP_BASE_FILES.has(file)) continue;
    const src = read(join(dir, file));
    const re = /^itemBases\["([^"]+)"\] = /gm;
    let m;
    while ((m = re.exec(src))) {
      let value;
      try {
        value = parseLuaValue(src, m.index + m[0].length).value;
      } catch {
        continue;
      }
      if (!value || value.hidden || !value.name || !value.type) continue;
      const b = {
        name: value.name,
        type: value.type,
        tags: Object.keys(value.tags || {}),
        req: value.req || {},
      };
      if (value.subType) b.subType = value.subType;
      if (value.implicit) b.implicit = value.implicit;
      if (value.socketLimit) b.sockets = value.socketLimit;
      if (value.weapon) b.weapon = value.weapon;
      if (value.armour) b.armour = value.armour;
      if (value.flask) b.flask = { ...value.flask };
      if (value.charm) b.charm = { ...value.charm };
      if (value.spirit) b.spirit = value.spirit;

      const existing = bases[value.name];
      if (!existing || (b.req.level ?? 0) > (existing.req.level ?? 0)) {
        bases[value.name] = b;
      }
    }
  }
  return bases;
}

// ---------------------------------------------------------------------------
// Mods + Runes / Soul Cores
// ---------------------------------------------------------------------------
function compactMods(file, { maxLevel = 100 } = {}) {
  const raw = parseLuaReturn(read(join(pob2Data, file)));
  const out = [];
  for (const [id, m] of Object.entries(raw)) {
    if (!m || (m.type !== 'Prefix' && m.type !== 'Suffix')) continue;
    if (!Array.isArray(m.weightVal) || !m.weightVal.some((w) => w > 0)) continue;
    if ((m.level ?? 0) > maxLevel) continue;
    const lines = m.__array || [];
    if (!lines.length) continue;
    out.push({
      id,
      t: m.type === 'Prefix' ? 'P' : 'S',
      affix: m.affix ?? '',
      lines,
      lvl: m.level ?? 0,
      group: m.group ?? id,
      wk: m.weightKey ?? [],
      wv: m.weightVal ?? [],
      tags: Array.isArray(m.modTags) && m.modTags.length ? m.modTags : undefined,
    });
  }
  return out;
}

function buildPoe2Runes() {
  const raw = parseLuaReturn(read(join(pob2Data, 'ModRunes.lua')));
  const out = [];
  for (const [name, slotMap] of Object.entries(raw)) {
    if (!slotMap || typeof slotMap !== 'object') continue;
    for (const [slot, entry] of Object.entries(slotMap)) {
      if (!entry || typeof entry !== 'object') continue;
      if (entry.type !== 'Rune' && entry.type !== 'SoulCore') continue;
      const lines = (entry.__array || []).filter((l) => typeof l === 'string' && l.trim().length > 0);
      if (!lines.length) continue;
      out.push({
        name,
        slot: slot.toLowerCase(),
        type: entry.type,
        lines,
        levelReq: entry.levelReq ?? 0,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Uniques
// ---------------------------------------------------------------------------
const SKIP_UNIQUE_FILES = new Set([
  'fishing.lua',
  'coin.lua',
  'incursionlimb.lua',
  'tincture.lua',
  'soulcore.lua',
  'traptool.lua',
]);

function parseUnique(text, bases) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const name = lines[0];
  const base = lines[1];
  const baseData = bases[base];
  if (!baseData) return null;
  if (/Has Alt Variant|Selected Variant|\{group:/.test(text)) return null;

  const variants = [];
  const sources = [];
  let league;
  let levelReq;
  let implicitCount = 0;
  let i = 2;
  for (; i < lines.length; i++) {
    const l = lines[i];
    let mm;
    if ((mm = /^Variant: (.*)$/.exec(l))) variants.push(mm[1]);
    else if ((mm = /^Source: (.*)$/.exec(l))) sources.push(mm[1]);
    else if ((mm = /^League: (.*)$/.exec(l))) league = mm[1];
    else if ((mm = /^(?:Requires Level|LevelReq:) (\d+)/.exec(l))) levelReq = Number(mm[1]);
    else if (/^(Upgrade|Crafted|Talisman Tier|Sockets|Rarity|Unreleased|Charm Slots|Spirit|Version|Radius|Limited to|Base Type Id): /.test(l)) { /* ignore */ }
    else if ((mm = /^Implicits: (\d+)$/.exec(l))) { implicitCount = Number(mm[1]); i++; break; }
    else break;
  }
  const modLines = lines.slice(i);
  const implicits = modLines.slice(0, implicitCount);
  const explicits = modLines.slice(implicitCount);
  if (sources.some((s) => /No longer obtainable/i.test(s))) return null;

  const u = {
    name,
    base,
    type: baseData.type,
    implicits,
    explicits,
  };
  if (variants.length) u.variants = variants;
  if (levelReq) u.levelReq = levelReq;
  if (sources.length) u.source = sources.join('; ');
  if (league) u.league = league;
  return u;
}

function buildPoe2Uniques(bases) {
  const dir = join(pob2Data, 'Uniques');
  const out = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.lua') || SKIP_UNIQUE_FILES.has(file)) continue;
    let list;
    try {
      list = parseLuaReturn(read(join(dir, file)));
    } catch {
      continue;
    }
    if (!Array.isArray(list)) continue;
    for (const text of list) {
      if (typeof text !== 'string') continue;
      const u = parseUnique(text, bases);
      if (u) out.push(u);
    }
  }
  return out;
}

const tree = buildPoe2Tree();
write('tree.json', tree);

const gems = buildPoe2Gems();
write('gems.json', gems);

const bases = buildPoe2Bases();
write('bases.json', bases);

const mods = {
  item: compactMods('ModItem.lua'),
  flask: compactMods('ModFlask.lua'),
  charm: compactMods('ModCharm.lua'),
  jewel: compactMods('ModJewel.lua'),
  runes: buildPoe2Runes(),
};
write('mods.json', mods);

const uniques = buildPoe2Uniques(bases);
write('uniques.json', uniques);

console.log(
  `PoE 2 ${tree.display}: ${Object.keys(tree.nodes).length} nodes, ${tree.classes.length} classes, ` +
  `${gems.length} gems, ${Object.keys(bases).length} bases, ` +
  `${mods.item.length}/${mods.flask.length}/${mods.charm.length}/${mods.jewel.length} mods, ` +
  `${mods.runes.length} runes/cores, ${uniques.length} uniques`,
);
