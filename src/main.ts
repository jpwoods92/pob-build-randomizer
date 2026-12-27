import './styles.css';
import { loadGameData } from './lib/data.ts';
import { randomSeed } from './lib/rng.ts';
import {
  TARGET_STAT_DEFS,
  evaluateBuildTargets,
  generateBuild,
  hasActiveTargets,
  recomputeBuildWithCalcConfig,
  replayBuildRerolls,
  rerollBuildItem,
  rerollBuildSupportGem,
  rerollBuildTree,
  type BuildRerollOp,
  type GeneratedBuild,
} from './lib/generator.ts';
import {
  DEFAULT_CALC_CONFIG,
  FULL_BURST_CALC_CONFIG,
  UNBUFFED_CALC_CONFIG,
  type CalcConfig,
} from './lib/stats.ts';
import { isMandatoryTotemSupport } from './lib/skills.ts';
import { getPoeWikiGemUrl, getPoeWikiItemUrl } from './lib/pob-export.ts';
import type {
  BuildOptions,
  BuildTargets,
  DamageStyle,
  DefenseStyle,
  EconomyMode,
  LeagueMode,
  TargetStatKey,
} from './lib/archetype.ts';
import type { GameData } from './lib/types.ts';
import type {
  Poe2BuildOptions,
  Poe2BuildTargets,
  Poe2CalcConfig,
  Poe2DamageStyle,
  Poe2DefenseStyle,
  Poe2EconomyMode,
  Poe2GameData,
  Poe2GeneratedBuild,
  Poe2LeagueMode,
  Poe2RerollOp,
  Poe2TargetStatKey,
} from './lib/poe2/types.ts';
import { TreeCanvas } from './components/TreeCanvas.ts';
import {
  buildOptionsSignature,
  buildPoe2OptionsSignature,
  clearSavedBuilds,
  deleteSavedBuild,
  loadSavedBuilds,
  renameSavedBuild,
  saveBuildToStorage,
  savePoe2BuildToStorage,
  type SavedBuildEntry,
} from './lib/storage.ts';

type ThemePref = 'system' | 'light' | 'dark';
type GameId = 'poe1' | 'poe2';
type NavView = 'dashboard' | 'tree' | 'skills' | 'gear' | 'export' | 'saved';

const THEME_STORAGE_KEY = 'pob-randomizer-theme';
const GAME_STORAGE_KEY = 'pob-randomizer-game';

function getSavedGame(): GameId {
  try {
    const v = localStorage.getItem(GAME_STORAGE_KEY);
    if (v === 'poe1' || v === 'poe2') return v;
  } catch {
    // ignore storage errors
  }
  return 'poe1';
}

const POE1_STYLE_OPTIONS: readonly [DamageStyle | 'random', string][] = [
  ['random', 'Random'],
  ['attack', 'Attack'],
  ['spell', 'Spell'],
  ['minion', 'Minion'],
  ['totem', 'Totem'],
  ['trap_mine', 'Trap / Mine'],
  ['dot', 'DoT'],
  ['link_support', 'Mercenary / Link'],
];

const POE1_DEF_OPTIONS: readonly [DefenseStyle | 'random', string][] = [
  ['random', 'Random'],
  ['life', 'Life'],
  ['es', 'ES (CI)'],
  ['hybrid', 'Hybrid'],
];

const POE2_STYLE_OPTIONS: readonly [Poe2DamageStyle | 'random', string][] = [
  ['random', 'Random'],
  ['attack', 'Attack'],
  ['spell', 'Spell'],
  ['minion', 'Minion'],
  ['totem', 'Totem'],
  ['dot', 'DoT'],
];

const POE2_DEF_OPTIONS: readonly [Poe2DefenseStyle | 'random', string][] = [
  ['random', 'Random'],
  ['armour', 'Armour'],
  ['evasion', 'Evasion'],
  ['es', 'ES'],
  ['hybrid', 'Hybrid'],
];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function svgIcon(body: string, cls = ''): string {
  const clsAttr = cls ? ` class="${cls}"` : '';
  return `<svg${clsAttr} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  tree: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M6 8.5v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-2M12 13.5v2"/>',
  skills: '<path d="M12 2.5 14.6 9.4 21.5 12 14.6 14.6 12 21.5 9.4 14.6 2.5 12 9.4 9.4Z"/>',
  gear: '<path d="M12 2.5 21.5 12 12 21.5 2.5 12Z"/><path d="M12 7.5 16.5 12 12 16.5 7.5 12Z"/>',
  export: '<path d="M17 4l4 4-4 4"/><path d="M3 8h18"/><path d="M7 20l-4-4 4-4"/><path d="M21 16H3"/>',
  saved: '<polygon points="12 2.95 14.47 9.55 21.51 9.86 15.99 14.25 17.88 21.04 12 17.15 6.12 21.04 8.01 14.25 2.49 9.86 9.53 9.55 12 2.95" fill="currentColor" stroke-width="1.5"/>',
  collapse: '<path d="m11 17-5-5 5-5"/><path d="m18 17-5-5 5-5"/>',
  reroll: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"/>',
  bookmarkFilled: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z" fill="currentColor"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  externalLink: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  hash: '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke-width="1.5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
} as const;

interface NavItemDef {
  view: NavView;
  label: string;
  shortLabel: string;
  icon: keyof typeof ICONS;
  pillId?: 'saved';
}

const NAV_ITEMS: NavItemDef[] = [
  { view: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: 'dashboard' },
  { view: 'tree', label: 'Passive Tree', shortLabel: 'Tree', icon: 'tree' },
  { view: 'skills', label: 'Skill Gems', shortLabel: 'Gems', icon: 'skills' },
  { view: 'gear', label: 'Gear & Flasks', shortLabel: 'Gear', icon: 'gear' },
  { view: 'export', label: 'PoB Export', shortLabel: 'Export', icon: 'export' },
  { view: 'saved', label: 'Saved Builds', shortLabel: 'Saved', icon: 'saved', pillId: 'saved' },
];

function renderNavItems(variant: 'tabs' | 'bottom'): string {
  return NAV_ITEMS.map((item) => {
    const active = item.view === 'dashboard' ? ' active' : '';
    if (variant === 'tabs') {
      return `
        <button type="button" class="view-tab${active}" data-view="${item.view}">
          ${svgIcon(ICONS[item.icon], 'view-tab-icon')}
          <span>${item.label}</span>
          ${item.pillId ? `<span class="tab-count" data-nav-pill="${item.pillId}" hidden></span>` : ''}
        </button>`;
    }
    return `
      <button type="button" class="mobile-nav-btn${active}" data-view="${item.view}" aria-label="${item.label}" title="${item.label}">
        <span class="mobile-nav-icon-wrap">
          ${svgIcon(ICONS[item.icon], 'mobile-nav-icon')}
          ${item.pillId ? `<span class="mobile-nav-badge" data-nav-pill="${item.pillId}" hidden></span>` : ''}
        </span>
        <span class="mobile-nav-label">${item.shortLabel}</span>
      </button>`;
  }).join('');
}

function setBtnIconAndLabel(btn: HTMLButtonElement, iconBody: string, label: string, shortLabel?: string) {
  const iconSlot = btn.querySelector<HTMLElement>('.btn-icon-slot');
  if (iconSlot) iconSlot.innerHTML = svgIcon(iconBody, 'btn-icon');
  const labelEl = btn.querySelector<HTMLElement>('.btn-label');
  if (labelEl) labelEl.textContent = label;
  const shortEl = btn.querySelector<HTMLElement>('.btn-label-short');
  if (shortEl && shortLabel !== undefined) shortEl.textContent = shortLabel;
}

function getSavedTheme(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

function resolveIsDark(pref: ThemePref, media: MediaQueryList): boolean {
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  return media.matches;
}

async function main() {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  let themePref: ThemePref = getSavedTheme();
  let isDark = resolveIsDark(themePref, media);
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';

  let activeGame: GameId = getSavedGame();
  let poe1Data: GameData | null = null;
  let poe2Data: Poe2GameData | null = null;
  let poe2GenMod: typeof import('./lib/poe2/generator.ts') | null = null;
  let poe2StatsMod: typeof import('./lib/poe2/stats.ts') | null = null;

  const ensurePoe1Loaded = async (): Promise<GameData> => {
    if (!poe1Data) {
      poe1Data = await loadGameData();
    }
    return poe1Data;
  };

  const ensurePoe2Loaded = async (): Promise<{
    data: Poe2GameData;
    gen: typeof import('./lib/poe2/generator.ts');
    stats: typeof import('./lib/poe2/stats.ts');
  }> => {
    if (!poe2Data || !poe2GenMod || !poe2StatsMod) {
      const [dataMod, genMod, statsMod] = await Promise.all([
        import('./lib/poe2/data.ts'),
        import('./lib/poe2/generator.ts'),
        import('./lib/poe2/stats.ts'),
      ]);
      poe2Data = await dataMod.loadPoe2Data();
      poe2GenMod = genMod;
      poe2StatsMod = statsMod;
    }
    return { data: poe2Data, gen: poe2GenMod, stats: poe2StatsMod };
  };

  const root = document.getElementById('app')!;
  root.innerHTML = `<div class="loading">${activeGame === 'poe2' ? 'Loading Path of Exile 2 passive tree...' : 'Loading Path of Exile tree, gems, bases, mods &amp; uniques...'}</div>`;

  if (activeGame === 'poe2') {
    await ensurePoe2Loaded();
  } else {
    await ensurePoe1Loaded();
  }

  const options: BuildOptions = {
    seed: randomSeed(),
    leagueMode: 'softcore',
    economy: 'trade',
    classId: 'random',
    ascendancyIndex: 'random',
    level: 92,
    damageStyle: 'random',
    defenseStyle: 'random',
  };

  const poe2Options: Poe2BuildOptions = {
    seed: randomSeed(),
    leagueMode: 'softcore',
    economy: 'trade',
    classId: 'random',
    ascendancyIndex: 'random',
    level: 92,
    damageStyle: 'random',
    defenseStyle: 'random',
  };

  let activeView: NavView = 'dashboard';
  let currentBuild: GeneratedBuild | null = null;
  let currentPoe2Build: Poe2GeneratedBuild | null = null;
  let treeCanvas: TreeCanvas | null = null;
  let poe2TreeRerollCount = 0;
  const poe2ItemRerollCounts = new Map<number, number>();
  const poe2SupportRerollCounts = new Map<string, number>();
  let poe2CalcConfig: Poe2CalcConfig = {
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
  let activePoe2TargetKeys: Poe2TargetStatKey[] = [];

  const initialBrandSub = activeGame === 'poe2'
    ? `PoE 2 (${poe2Data!.tree.display}) Randomizer`
    : `PoE 1 (${poe1Data!.tree.version.replace('_', '.')}) Randomizer`;
  const initialMobileSub = activeGame === 'poe2'
    ? `PoE 2 (${poe2Data!.tree.display})`
    : `PoE 1 (${poe1Data!.tree.version.replace('_', '.')})`;
  const initialSeed = activeGame === 'poe2' ? poe2Options.seed : options.seed;

  root.innerHTML = `
    <div class="layout${activeGame === 'poe2' ? ' is-poe2' : ''}" id="app-layout">
      <div class="drawer-backdrop" id="drawer-backdrop"></div>
      <aside class="sidebar" id="app-sidebar">
        <div class="brand">
          <div class="brand-mark">PoB</div>
          <div class="brand-text">
            <h1>PoB Forge</h1>
            <p id="brand-sub">${esc(initialBrandSub)}</p>
          </div>
          <button type="button" class="drawer-close-btn" id="drawer-close-btn" aria-label="Close build settings" title="Close">${svgIcon(ICONS.close)}</button>
        </div>

        <div class="segmented game-switch" id="game-switch" role="group" aria-label="Game version">
          <button type="button" data-game="poe1" class="${activeGame === 'poe1' ? 'active' : ''}">PoE 1</button>
          <button type="button" data-game="poe2" class="${activeGame === 'poe2' ? 'active' : ''}">PoE 2</button>
        </div>

        <div class="sidebar-section">
          <div class="section-caption">Build Generator</div>

          <div class="knob">
            <div class="knob-label">League Mode</div>
            <div class="segmented" id="league-seg">
              <button type="button" data-mode="softcore" class="active">Softcore</button>
              <button type="button" data-mode="hardcore">Hardcore</button>
            </div>
          </div>

          <div class="knob">
            <div class="knob-label">Economy</div>
            <div class="segmented" id="eco-seg">
              <button type="button" data-eco="ssf">SSF</button>
              <button type="button" data-eco="trade" class="active">Trade</button>
            </div>
          </div>

          <div class="knob-row">
            <div class="knob">
              <label for="class-select">Class</label>
              <select id="class-select">
                <option value="random">Random</option>
              </select>
            </div>
            <div class="knob">
              <label for="asc-select">Ascendancy</label>
              <select id="asc-select" disabled>
                <option value="random">Random</option>
              </select>
            </div>
          </div>

          <div class="knob-row">
            <div class="knob">
              <label for="style-select">Style</label>
              <select id="style-select"></select>
            </div>
            <div class="knob">
              <label for="def-select">Defense</label>
              <select id="def-select"></select>
            </div>
          </div>

          <div class="knob">
            <label for="level-range"><span>Target Level</span><span id="level-val">92</span></label>
            <input type="range" id="level-range" min="80" max="100" value="92" />
          </div>

          <div class="targets-block" id="targets-block">
            <div class="knob-targets-head">
              <span class="section-caption" style="padding:0;">Targets (Optional)</span>
              <div class="target-head-actions">
                <button type="button" class="target-clear-btn" id="clear-targets-btn" hidden>Clear</button>
                <button type="button" class="target-add-btn" id="add-target-btn">+ Add</button>
              </div>
            </div>
            <div class="target-picker-row" id="target-picker-row" hidden>
              <select id="target-stat-picker" aria-label="Choose target stat"></select>
              <button type="button" class="target-picker-cancel" id="cancel-target-picker-btn" title="Cancel" aria-label="Cancel">${svgIcon(ICONS.close)}</button>
            </div>
            <div class="target-rows" id="target-rows"></div>
            <div class="target-empty-hint" id="target-empty-hint">No targets set — click + Add to steer stats.</div>
          </div>

          <div class="generator-actions">
            <button type="button" class="generator-reroll-btn" id="reroll-btn" title="Randomize Build">
              ${svgIcon(ICONS.reroll, 'btn-icon')}
              <span class="reroll-label">Randomize Build</span>
            </button>
            <div class="pending-note" id="pending-note" hidden>Settings changed — re-roll to apply</div>
          </div>
        </div>

        <button type="button" class="collapse-btn" id="collapse-btn" title="Collapse or expand sidebar">
          <span class="collapse-icon">${svgIcon(ICONS.collapse)}</span>
          <span class="collapse-label">Collapse sidebar</span>
        </button>
      </aside>

      <main class="workspace">
        <header class="mobile-header">
          <div class="mobile-brand">
            <div class="brand-mark">PoB</div>
            <div class="mobile-brand-text">
              <strong>PoB Forge</strong>
              <span id="mobile-brand-sub">${esc(initialMobileSub)}</span>
            </div>
          </div>
          <div class="mobile-header-actions">
            <button
              type="button"
              class="btn btn-icon-only mobile-header-btn"
              id="mobile-menu-btn"
              aria-label="Build knobs and targets"
              aria-expanded="false"
              title="Build Knobs &amp; Targets"
            >${svgIcon(ICONS.sliders, 'btn-icon')}<span class="mobile-pending-dot" id="mobile-pending-dot" hidden></span></button>
            <button
              type="button"
              class="btn btn-cta btn-icon-only mobile-header-btn"
              id="mobile-reroll-btn"
              aria-label="Randomize Build"
              title="Randomize Build"
            >${svgIcon(ICONS.reroll, 'btn-icon')}</button>
          </div>
        </header>

        <header class="topbar">
          <div class="seed-search">
            <span class="seed-icon" title="Seed">${svgIcon(ICONS.hash, 'btn-icon')}</span>
            <input type="text" id="seed-input" value="${esc(initialSeed)}" placeholder="Seed" aria-label="Build seed" />
            <button type="button" class="btn btn-sm" id="apply-seed-btn" title="Apply seed" aria-label="Apply seed">${svgIcon(ICONS.arrowRight, 'btn-icon')}<span class="btn-label">Apply</span></button>
          </div>

          <div class="topbar-actions">
            <div class="theme-switch" id="theme-switch" role="group" aria-label="Color Theme">
              <button type="button" data-theme-pref="system" title="System theme" aria-label="System theme">${svgIcon(ICONS.monitor, 'theme-icon')}</button>
              <button type="button" data-theme-pref="light" title="Light theme" aria-label="Light theme">${svgIcon(ICONS.sun, 'theme-icon')}</button>
              <button type="button" data-theme-pref="dark" title="Dark theme" aria-label="Dark theme">${svgIcon(ICONS.moon, 'theme-icon')}</button>
            </div>
            <button type="button" class="btn" id="save-build-btn" title="Save Build" aria-label="Save Build"><span class="btn-icon-slot">${svgIcon(ICONS.bookmark, 'btn-icon')}</span><span class="btn-label">Save Build</span></button>
            <button type="button" class="btn btn-cta" id="copy-pob-btn" title="Copy PoB Code" aria-label="Copy PoB Code"><span class="btn-icon-slot">${svgIcon(ICONS.copy, 'btn-icon')}</span><span class="btn-label">Copy PoB Code</span><span class="btn-label-short">PoB</span></button>
            <button type="button" class="btn" id="download-xml-btn" title="Download .xml" aria-label="Download .xml"><span class="btn-icon-slot">${svgIcon(ICONS.download, 'btn-icon')}</span><span class="btn-label">Download .xml</span></button>
            <a class="btn" id="official-tree-link" href="#" target="_blank" rel="noreferrer" title="Official Tree" aria-label="Official Tree"><span class="btn-icon-slot">${svgIcon(ICONS.externalLink, 'btn-icon')}</span><span class="btn-label">Official Tree</span></a>
          </div>
        </header>

        <nav class="view-tabs" id="workspace-nav" aria-label="Primary navigation">
          ${renderNavItems('tabs')}
        </nav>

        <section class="view-panel active" id="view-dashboard"></section>

        <section class="view-panel" id="view-tree">
          <div class="tree-grid">
            <div id="tree-canvas-host"></div>
            <div class="tree-side" id="tree-side"></div>
          </div>
        </section>

        <section class="view-panel" id="view-skills"></section>
        <section class="view-panel" id="view-gear"></section>
        <section class="view-panel" id="view-export"></section>
        <section class="view-panel" id="view-saved"></section>
      </main>

      <nav class="mobile-bottom-nav" id="mobile-bottom-nav" aria-label="Primary navigation">
        ${renderNavItems('bottom')}
      </nav>
    </div>
  `;

  const initialTree = activeGame === 'poe2' ? poe2Data!.tree : poe1Data!.tree;
  treeCanvas = new TreeCanvas(document.getElementById('tree-canvas-host')!, initialTree, isDark, () => {
    document.querySelectorAll('#tree-side [data-node-id].is-focused').forEach((el) => el.classList.remove('is-focused'));
  });

  const layoutEl = document.getElementById('app-layout')!;
  const brandSubEl = document.getElementById('brand-sub')!;
  const mobileBrandSubEl = document.getElementById('mobile-brand-sub')!;
  const copyPobBtn = document.getElementById('copy-pob-btn') as HTMLButtonElement;
  const drawerBackdrop = document.getElementById('drawer-backdrop')!;
  const drawerCloseBtn = document.getElementById('drawer-close-btn')!;
  const mobileMenuBtn = document.getElementById('mobile-menu-btn') as HTMLButtonElement;
  const mobileRerollBtn = document.getElementById('mobile-reroll-btn') as HTMLButtonElement;
  const mobilePendingDot = document.getElementById('mobile-pending-dot')!;
  const classSel = document.getElementById('class-select') as HTMLSelectElement;
  const ascSel = document.getElementById('asc-select') as HTMLSelectElement;
  const styleSel = document.getElementById('style-select') as HTMLSelectElement;
  const defSel = document.getElementById('def-select') as HTMLSelectElement;
  const levelRange = document.getElementById('level-range') as HTMLInputElement;
  const levelVal = document.getElementById('level-val')!;
  const targetRowsEl = document.getElementById('target-rows')!;
  const targetPickerRow = document.getElementById('target-picker-row')!;
  const targetStatPicker = document.getElementById('target-stat-picker') as HTMLSelectElement;
  const addTargetBtn = document.getElementById('add-target-btn') as HTMLButtonElement;
  const cancelTargetPickerBtn = document.getElementById('cancel-target-picker-btn') as HTMLButtonElement;
  const targetEmptyHint = document.getElementById('target-empty-hint')!;
  const clearTargetsBtn = document.getElementById('clear-targets-btn') as HTMLButtonElement;
  let activeTargetKeys: TargetStatKey[] = [];
  const seedInput = document.getElementById('seed-input') as HTMLInputElement;
  const rerollBtn = document.getElementById('reroll-btn') as HTMLButtonElement;
  const pendingNoteEl = document.getElementById('pending-note')!;
  const officialTreeLink = document.getElementById('official-tree-link') as HTMLAnchorElement;
  const saveBuildBtn = document.getElementById('save-build-btn') as HTMLButtonElement;
  let saveFlashTimer: number | null = null;
  let savedBuilds: SavedBuildEntry[] = loadSavedBuilds();
  let editingSavedId: string | null = null;
  const itemRerollCounts = new Map<number, number>();
  const supportRerollCounts = new Map<string, number>();
  let treeRerollCount = 0;
  let calcConfig: CalcConfig = { ...DEFAULT_CALC_CONFIG };
  let calcsPopoverOpen = false;
  let drawerOpen = false;

  const setDrawerOpen = (open: boolean) => {
    drawerOpen = open;
    layoutEl.classList.toggle('drawer-open', open);
    mobileMenuBtn.setAttribute('aria-expanded', String(open));
  };

  const setSavedCount = (count: number) => {
    document.querySelectorAll<HTMLElement>('[data-nav-pill="saved"]').forEach((el) => {
      el.textContent = String(count);
      el.hidden = count === 0;
    });
  };

  const sameCalcConfig = (a: CalcConfig, b: CalcConfig) =>
    (Object.keys(DEFAULT_CALC_CONFIG) as (keyof CalcConfig)[]).every((k) => a[k] === b[k]);

  function describeCalcMode(cfg: CalcConfig): string {
    if (sameCalcConfig(cfg, UNBUFFED_CALC_CONFIG)) return 'Unbuffed';
    if (sameCalcConfig(cfg, DEFAULT_CALC_CONFIG)) return 'Standard';
    if (sameCalcConfig(cfg, FULL_BURST_CALC_CONFIG)) return 'Full Burst';
    return 'Custom';
  }

  function applyTheme(pref: ThemePref) {
    themePref = pref;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, pref);
    } catch {
      // ignore
    }
    isDark = resolveIsDark(pref, media);
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    treeCanvas?.setTheme(isDark);
    document.querySelectorAll('#theme-switch button').forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.themePref === pref);
    });
  }

  media.addEventListener('change', () => {
    if (themePref === 'system') applyTheme('system');
  });
  applyTheme(themePref);

  function switchView(view: NavView) {
    activeView = view;
    setDrawerOpen(false);
    gemTooltip.classList.add('hidden');
    document.querySelectorAll('#workspace-nav .view-tab, #mobile-bottom-nav .mobile-nav-btn').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.view === view);
    });
    document.querySelectorAll('.view-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `view-${view}`);
    });
    if (view === 'tree') {
      treeCanvas?.resize();
      if (activeGame === 'poe2' ? currentPoe2Build : currentBuild) treeCanvas?.fitToBuild();
    }
  }

  function populateGameDropdowns() {
    if (activeGame === 'poe2') {
      const classes = poe2Data?.tree.classes ?? [];
      classSel.innerHTML = `<option value="random">Random</option>` +
        classes.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
      classSel.value = String(poe2Options.classId);
      styleSel.innerHTML = POE2_STYLE_OPTIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
      styleSel.value = poe2Options.damageStyle;
      defSel.innerHTML = POE2_DEF_OPTIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
      defSel.value = poe2Options.defenseStyle;
      levelRange.value = String(poe2Options.level);
      levelVal.textContent = String(poe2Options.level);
      seedInput.value = poe2Options.seed;
      document.querySelectorAll('#league-seg button').forEach((b) => {
        b.classList.toggle('active', (b as HTMLElement).dataset.mode === poe2Options.leagueMode);
      });
      document.querySelectorAll('#eco-seg button').forEach((b) => {
        b.classList.toggle('active', (b as HTMLElement).dataset.eco === poe2Options.economy);
      });
    } else {
      const classes = poe1Data?.tree.classes ?? [];
      classSel.innerHTML = `<option value="random">Random</option>` +
        classes.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
      classSel.value = String(options.classId);
      styleSel.innerHTML = POE1_STYLE_OPTIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
      styleSel.value = options.damageStyle;
      defSel.innerHTML = POE1_DEF_OPTIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
      defSel.value = options.defenseStyle;
      levelRange.value = String(options.level);
      levelVal.textContent = String(options.level);
      seedInput.value = options.seed;
      document.querySelectorAll('#league-seg button').forEach((b) => {
        b.classList.toggle('active', (b as HTMLElement).dataset.mode === options.leagueMode);
      });
      document.querySelectorAll('#eco-seg button').forEach((b) => {
        b.classList.toggle('active', (b as HTMLElement).dataset.eco === options.economy);
      });
    }
    syncAscDropdown();
  }

  function syncGameChrome() {
    const isPoe2 = activeGame === 'poe2';
    layoutEl.classList.toggle('is-poe2', isPoe2);
    document.querySelectorAll('#game-switch button[data-game]').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.game === activeGame);
    });

    if (isPoe2 && poe2Data) {
      brandSubEl.textContent = `PoE 2 (${poe2Data.tree.display}) Randomizer`;
      mobileBrandSubEl.textContent = `PoE 2 (${poe2Data.tree.display})`;
    } else if (!isPoe2 && poe1Data) {
      const v = poe1Data.tree.version.replace('_', '.');
      brandSubEl.textContent = `PoE 1 (${v}) Randomizer`;
      mobileBrandSubEl.textContent = `PoE 1 (${v})`;
    }

    const copyLabel = isPoe2 ? 'Copy PoB2 Code' : 'Copy PoB Code';
    const copyShort = isPoe2 ? 'PoB2' : 'PoB';
    setBtnIconAndLabel(copyPobBtn, ICONS.copy, copyLabel, copyShort);
    copyPobBtn.title = copyLabel;
    copyPobBtn.setAttribute('aria-label', copyLabel);

    const treeLabelEl = officialTreeLink.querySelector<HTMLElement>('.btn-label');
    if (isPoe2) {
      if (treeLabelEl) treeLabelEl.textContent = 'PoE2DB Tree';
      officialTreeLink.title = 'Open PoE 2 Passive Tree (PoE2DB)';
      officialTreeLink.setAttribute('aria-label', 'Open PoE 2 Passive Tree (PoE2DB)');
      officialTreeLink.href = 'https://poe2db.tw/us/passive-skill-tree/';
    } else {
      if (treeLabelEl) treeLabelEl.textContent = 'Official Tree';
      officialTreeLink.title = 'Official Tree';
      officialTreeLink.setAttribute('aria-label', 'Official Tree');
      officialTreeLink.href = currentBuild?.tree.url ?? '#';
    }

    populateGameDropdowns();
    syncTargetControls();
    updateSavedUiState();
    updateKnobSummary();
    renderSavedBuilds();
  }

  function syncAscDropdown() {
    if (activeGame === 'poe2') {
      if (poe2Options.classId === 'random' || !poe2Data) {
        ascSel.innerHTML = `<option value="random">Random</option>`;
        ascSel.disabled = true;
        poe2Options.ascendancyIndex = 'random';
        return;
      }
      const cls = poe2Data.tree.classes.find((c) => c.id === poe2Options.classId);
      ascSel.disabled = false;
      ascSel.innerHTML = `<option value="random">Random</option>` +
        (cls?.ascendancies.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('') ?? '');
      if (poe2Options.ascendancyIndex !== 'random') ascSel.value = String(poe2Options.ascendancyIndex);
      return;
    }

    if (options.classId === 'random' || !poe1Data) {
      ascSel.innerHTML = `<option value="random">Random</option>`;
      ascSel.disabled = true;
      options.ascendancyIndex = 'random';
      return;
    }
    const cls = poe1Data.tree.classes.find((c) => c.id === options.classId);
    ascSel.disabled = false;
    ascSel.innerHTML = `<option value="random">Random</option>` +
      (cls?.ascendancies.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('') ?? '');
    if (options.ascendancyIndex !== 'random') ascSel.value = String(options.ascendancyIndex);
  }

  const TARGET_DEF_BY_KEY = new Map(TARGET_STAT_DEFS.map((d) => [d.key, d]));

  interface AnyTargetDef {
    key: string;
    label: string;
    unit: '' | '%';
    min: number;
    max?: number;
    step: number;
    defaultValue: number;
    placeholder: string;
  }

  function getActiveTargetDefs(): readonly AnyTargetDef[] {
    if (activeGame === 'poe2' && poe2GenMod) {
      return poe2GenMod.POE2_TARGET_STAT_DEFS;
    }
    return TARGET_STAT_DEFS;
  }

  function getActiveTargetKeysList(): string[] {
    return activeGame === 'poe2' ? activePoe2TargetKeys : activeTargetKeys;
  }

  function renderTargetPickerOptions() {
    const defs = getActiveTargetDefs();
    const keys = getActiveTargetKeysList();
    const remaining = defs.filter((d) => !keys.includes(d.key));
    targetStatPicker.innerHTML = [
      '<option value="">Select stat to add…</option>',
      ...remaining.map((d) => `<option value="${d.key}">${esc(d.label)}</option>`),
    ].join('');
    addTargetBtn.disabled = remaining.length === 0;
    if (remaining.length === 0) targetPickerRow.hidden = true;
  }

  function renderTargetRows() {
    const defs = getActiveTargetDefs();
    const defByKey = new Map(defs.map((d) => [d.key, d]));
    const keys = getActiveTargetKeysList();
    targetRowsEl.innerHTML = keys
      .map((key) => {
        const def = defByKey.get(key);
        if (!def) return '';
        const val = activeGame === 'poe2'
          ? poe2Options.targets?.[key as Poe2TargetStatKey]
          : options.targets?.[key as TargetStatKey];
        const maxAttr = def.max !== undefined ? ` max="${def.max}"` : '';
        return `
          <div class="target-row" data-target-row="${key}">
            <label class="target-row-label" for="target-input-${key}">${esc(def.label)}</label>
            <div class="target-row-input-wrap">
              <input
                type="number"
                id="target-input-${key}"
                data-target-key="${key}"
                min="${def.min}"${maxAttr}
                step="${def.step}"
                placeholder="${esc(def.placeholder)}"
                value="${val && val > 0 ? val : ''}"
              />
              ${def.unit ? `<span class="target-row-unit">${def.unit}</span>` : ''}
            </div>
            <button type="button" class="target-remove-btn" data-remove-target="${key}" title="Remove ${esc(def.label)}" aria-label="Remove ${esc(def.label)}">${svgIcon(ICONS.close)}</button>
          </div>
        `;
      })
      .join('');
    targetEmptyHint.hidden = keys.length > 0;
    clearTargetsBtn.hidden = keys.length === 0;
    renderTargetPickerOptions();
  }

  function syncTargetControls() {
    if (activeGame === 'poe2' && poe2GenMod) {
      activePoe2TargetKeys = poe2GenMod.POE2_TARGET_STAT_DEFS
        .filter((d) => {
          const v = poe2Options.targets?.[d.key];
          return typeof v === 'number' && Number.isFinite(v) && v > 0;
        })
        .map((d) => d.key);
    } else {
      activeTargetKeys = TARGET_STAT_DEFS
        .filter((d) => {
          const v = options.targets?.[d.key];
          return typeof v === 'number' && Number.isFinite(v) && v > 0;
        })
        .map((d) => d.key);
    }
    targetPickerRow.hidden = true;
    renderTargetRows();
  }

  function addTargetStat(key: string) {
    if (activeGame === 'poe2' && poe2GenMod) {
      const k = key as Poe2TargetStatKey;
      if (activePoe2TargetKeys.includes(k)) return;
      const def = poe2GenMod.POE2_TARGET_STAT_DEFS.find((d) => d.key === k);
      if (!def) return;
      activePoe2TargetKeys.push(k);
      poe2Options.targets = { ...(poe2Options.targets ?? {}), [k]: def.defaultValue };
    } else {
      const k = key as TargetStatKey;
      if (activeTargetKeys.includes(k)) return;
      const def = TARGET_DEF_BY_KEY.get(k);
      if (!def) return;
      activeTargetKeys.push(k);
      options.targets = { ...(options.targets ?? {}), [k]: def.defaultValue };
    }
    targetPickerRow.hidden = true;
    renderTargetRows();
    const inp = targetRowsEl.querySelector<HTMLInputElement>(`input[data-target-key="${key}"]`);
    inp?.focus();
    inp?.select();
    updateKnobSummary();
  }

  function removeTargetStat(key: string) {
    if (activeGame === 'poe2' && poe2GenMod) {
      const k = key as Poe2TargetStatKey;
      activePoe2TargetKeys = activePoe2TargetKeys.filter((x) => x !== k);
      if (poe2Options.targets) {
        const next: Poe2BuildTargets = { ...poe2Options.targets };
        delete next[k];
        poe2Options.targets = poe2GenMod.hasActivePoe2Targets(next) ? next : undefined;
      }
    } else {
      const k = key as TargetStatKey;
      activeTargetKeys = activeTargetKeys.filter((x) => x !== k);
      if (options.targets) {
        const next: BuildTargets = { ...options.targets };
        delete next[k];
        options.targets = hasActiveTargets(next) ? next : undefined;
      }
    }
    renderTargetRows();
    updateKnobSummary();
  }

  function commitTargetInput(key: string, raw: string) {
    const n = Number(raw.trim());
    if (activeGame === 'poe2' && poe2GenMod) {
      const k = key as Poe2TargetStatKey;
      const def = poe2GenMod.POE2_TARGET_STAT_DEFS.find((d) => d.key === k);
      if (!def) return;
      const next: Poe2BuildTargets = { ...(poe2Options.targets ?? {}) };
      if (Number.isFinite(n) && n > 0) {
        next[k] = def.max !== undefined ? Math.min(def.max, n) : n;
      } else {
        delete next[k];
      }
      poe2Options.targets = poe2GenMod.hasActivePoe2Targets(next) ? next : undefined;
      return;
    }
    const k = key as TargetStatKey;
    const def = TARGET_DEF_BY_KEY.get(k);
    if (!def) return;
    const next: BuildTargets = { ...(options.targets ?? {}) };
    if (Number.isFinite(n) && n > 0) {
      next[k] = def.max !== undefined ? Math.min(def.max, n) : n;
    } else {
      delete next[k];
    }
    options.targets = hasActiveTargets(next) ? next : undefined;
  }

  function commitAllTargetInputs() {
    targetRowsEl.querySelectorAll<HTMLInputElement>('input[data-target-key]').forEach((inp) => {
      commitTargetInput(inp.dataset.targetKey ?? '', inp.value);
    });
  }

  function hasPendingSidebarChanges(): boolean {
    if (activeGame === 'poe2') {
      if (!currentPoe2Build) return false;
      return buildPoe2OptionsSignature(poe2Options) !== buildPoe2OptionsSignature(currentPoe2Build.options);
    }
    if (!currentBuild) return false;
    return buildOptionsSignature(options) !== buildOptionsSignature(currentBuild.archetype.options);
  }

  function updateKnobSummary() {
    const dirty = hasPendingSidebarChanges();
    rerollBtn.classList.toggle('has-pending', dirty);
    pendingNoteEl.hidden = !dirty;
    mobilePendingDot.hidden = !dirty;
  }

  function updateSidebarMeta(b: GeneratedBuild) {
    updateKnobSummary();
    officialTreeLink.href = b.tree.url;
  }

  function syncControlsFromOptions(next: BuildOptions) {
    Object.assign(options, {
      ...next,
      targets: next.targets ? { ...next.targets } : undefined,
    });
    document.querySelectorAll('#league-seg button').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.mode === options.leagueMode);
    });
    document.querySelectorAll('#eco-seg button').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.eco === options.economy);
    });
    classSel.value = String(options.classId);
    syncAscDropdown();
    if (options.ascendancyIndex !== 'random') ascSel.value = String(options.ascendancyIndex);
    styleSel.value = String(options.damageStyle);
    defSel.value = String(options.defenseStyle);
    levelRange.value = String(options.level);
    levelVal.textContent = String(options.level);
    syncTargetControls();
    seedInput.value = options.seed;
  }

  function sameRerolls(a?: BuildRerollOp[], b?: BuildRerollOp[]): boolean {
    const la = a ?? [];
    const lb = b ?? [];
    if (la.length !== lb.length) return false;
    for (let i = 0; i < la.length; i++) {
      const oa = la[i];
      const ob = lb[i];
      if (oa.kind !== ob.kind || oa.seed !== ob.seed) return false;
      if (oa.kind === 'item' && ob.kind === 'item' && oa.itemId !== ob.itemId) return false;
      if (oa.kind === 'support' && ob.kind === 'support' && (oa.groupIdx !== ob.groupIdx || oa.gemIdx !== ob.gemIdx)) {
        return false;
      }
    }
    return true;
  }

  function restoreRerollCounters(rerolls: BuildRerollOp[]) {
    itemRerollCounts.clear();
    supportRerollCounts.clear();
    treeRerollCount = 0;
    for (const op of rerolls) {
      const m = /reroll-(\d+)$/.exec(op.seed);
      const n = m ? Number(m[1]) : 1;
      if (op.kind === 'item') {
        itemRerollCounts.set(op.itemId, Math.max((itemRerollCounts.get(op.itemId) ?? 0) + 1, n));
      } else if (op.kind === 'support') {
        const key = `${op.groupIdx}:${op.gemIdx}`;
        supportRerollCounts.set(key, Math.max((supportRerollCounts.get(key) ?? 0) + 1, n));
      } else if (op.kind === 'tree') {
        treeRerollCount = Math.max(treeRerollCount + 1, n);
      }
    }
  }

  function samePoe2Rerolls(a?: Poe2RerollOp[], b?: Poe2RerollOp[]): boolean {
    const la = a ?? [];
    const lb = b ?? [];
    if (la.length !== lb.length) return false;
    for (let i = 0; i < la.length; i++) {
      const oa = la[i];
      const ob = lb[i];
      if (oa.kind !== ob.kind || oa.seed !== ob.seed) return false;
      if (oa.kind === 'item' && ob.kind === 'item' && oa.itemId !== ob.itemId) return false;
      if (oa.kind === 'support' && ob.kind === 'support' && (oa.groupIdx !== ob.groupIdx || oa.gemIdx !== ob.gemIdx)) {
        return false;
      }
    }
    return true;
  }

  function restorePoe2RerollCounters(rerolls: Poe2RerollOp[]) {
    poe2ItemRerollCounts.clear();
    poe2SupportRerollCounts.clear();
    poe2TreeRerollCount = 0;
    for (const op of rerolls) {
      const m = /reroll-(\d+)$/.exec(op.seed);
      const n = m ? Number(m[1]) : 1;
      if (op.kind === 'item') {
        poe2ItemRerollCounts.set(op.itemId, Math.max((poe2ItemRerollCounts.get(op.itemId) ?? 0) + 1, n));
      } else if (op.kind === 'support') {
        const key = `${op.groupIdx}:${op.gemIdx}`;
        poe2SupportRerollCounts.set(key, Math.max((poe2SupportRerollCounts.get(key) ?? 0) + 1, n));
      } else if (op.kind === 'tree') {
        poe2TreeRerollCount = Math.max(poe2TreeRerollCount + 1, n);
      }
    }
  }

  function updateSavedUiState() {
    setSavedCount(savedBuilds.length);
    let isSavedExact = false;
    let needsUpdate = false;
    if (activeGame === 'poe2') {
      const sig = buildPoe2OptionsSignature(currentPoe2Build?.options ?? poe2Options);
      const matched = savedBuilds.find((e) => e.id === sig);
      isSavedExact = Boolean(matched && samePoe2Rerolls(matched.poe2Rerolls, currentPoe2Build?.rerolls));
      needsUpdate = Boolean(matched && !isSavedExact);
    } else {
      const sig = buildOptionsSignature(currentBuild?.archetype.options ?? options);
      const matched = savedBuilds.find((e) => e.id === sig);
      isSavedExact = Boolean(matched && sameRerolls(matched.rerolls, currentBuild?.rerolls));
      needsUpdate = Boolean(matched && !isSavedExact);
    }
    const label = isSavedExact ? 'Saved' : needsUpdate ? 'Update Save' : 'Save Build';
    const title = isSavedExact
      ? 'Saved'
      : needsUpdate
        ? 'Update saved build with current rerolls'
        : 'Save Build';
    setBtnIconAndLabel(saveBuildBtn, isSavedExact ? ICONS.bookmarkFilled : ICONS.bookmark, label);
    saveBuildBtn.title = title;
    saveBuildBtn.setAttribute('aria-label', title);
    saveBuildBtn.classList.toggle('is-saved', isSavedExact);
  }

  function applyBuildToUi(
    build: GeneratedBuild,
    opts?: { preserveScroll?: boolean; syncSaved?: boolean },
  ) {
    const ws = opts?.preserveScroll ? document.querySelector<HTMLElement>('.workspace') : null;
    const prevScroll = ws?.scrollTop ?? 0;
    currentBuild = build;
    updateSidebarMeta(build);
    updateSavedUiState();
    renderDashboard(build);
    renderTreeSide(build);
    renderSkills(build);
    renderGear(build);
    renderExport(build);
    if (opts?.syncSaved) renderSavedBuilds();
    treeCanvas?.setBuildTree(build.tree);
    if (ws) ws.scrollTop = prevScroll;
  }

  async function handleRerollTree(triggerBtn?: HTMLButtonElement | null) {
    if (activeGame === 'poe2') {
      if (!currentPoe2Build || !poe2Data || !poe2GenMod) return;
      poe2TreeRerollCount += 1;
      if (triggerBtn) triggerBtn.disabled = true;
      try {
        const next = await poe2GenMod.rerollPoe2Tree(
          poe2Data,
          currentPoe2Build,
          `${currentPoe2Build.options.seed}|poe2-tree|reroll-${poe2TreeRerollCount}`,
          poe2CalcConfig,
        );
        applyPoe2BuildToUi(next, { preserveScroll: true });
      } finally {
        if (triggerBtn) triggerBtn.disabled = false;
      }
      return;
    }
    if (!currentBuild || !poe1Data) return;
    treeRerollCount += 1;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const next = await rerollBuildTree(
        poe1Data,
        currentBuild,
        `${currentBuild.archetype.options.seed}|tree|reroll-${treeRerollCount}`,
        calcConfig,
      );
      applyBuildToUi(next, { preserveScroll: true });
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  function applyPoe2BuildToUi(
    build: Poe2GeneratedBuild,
    opts?: { preserveScroll?: boolean; syncSaved?: boolean },
  ) {
    const ws = opts?.preserveScroll ? document.querySelector<HTMLElement>('.workspace') : null;
    const prevScroll = ws?.scrollTop ?? 0;
    currentPoe2Build = build;
    updateKnobSummary();
    updateSavedUiState();
    renderPoe2Dashboard(build);
    renderPoe2TreeSide(build);
    renderPoe2Skills(build);
    renderPoe2Gear(build);
    renderPoe2Export(build);
    if (opts?.syncSaved) renderSavedBuilds();
    treeCanvas?.setBuildTree(build.tree);
    if (ws) ws.scrollTop = prevScroll;
  }

  async function regeneratePoe2() {
    const { data: p2Data, gen } = await ensurePoe2Loaded();
    seedInput.value = poe2Options.seed;
    poe2TreeRerollCount = 0;
    poe2ItemRerollCounts.clear();
    poe2SupportRerollCounts.clear();
    const snapshot: Poe2BuildOptions = {
      ...poe2Options,
      targets: poe2Options.targets ? { ...poe2Options.targets } : undefined,
    };
    const build = await gen.generatePoe2Build(p2Data, snapshot, poe2CalcConfig);
    applyPoe2BuildToUi(build, { syncSaved: true });
  }

  async function regenerate() {
    if (activeGame === 'poe2') {
      await regeneratePoe2();
      return;
    }
    const p1Data = await ensurePoe1Loaded();
    seedInput.value = options.seed;
    itemRerollCounts.clear();
    supportRerollCounts.clear();
    treeRerollCount = 0;
    const snapshot: BuildOptions = {
      ...options,
      targets: options.targets ? { ...options.targets } : undefined,
    };
    let build = await generateBuild(p1Data, snapshot);
    if (!sameCalcConfig(calcConfig, DEFAULT_CALC_CONFIG)) {
      build = await recomputeBuildWithCalcConfig(p1Data, build, calcConfig);
    }
    applyBuildToUi(build, { syncSaved: true });
  }

  async function switchGame(nextGame: GameId) {
    if (nextGame === activeGame) return;
    activeGame = nextGame;
    try {
      localStorage.setItem(GAME_STORAGE_KEY, nextGame);
    } catch {
      // ignore storage errors
    }
    setCalcsOpen(false);
    gemTooltip.classList.add('hidden');
    layoutEl.classList.toggle('is-poe2', nextGame === 'poe2');
    document.querySelectorAll('#game-switch button[data-game]').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.game === nextGame);
    });

    if (nextGame === 'poe2') {
      if (!poe2Data || !poe2GenMod) {
        document.getElementById('view-dashboard')!.innerHTML =
          '<div class="bento-card dash-loading">Loading Path of Exile 2 passive tree...</div>';
        await ensurePoe2Loaded();
      }
      syncGameChrome();
      treeCanvas?.setTreeData(poe2Data!.tree);
      if (currentPoe2Build) {
        applyPoe2BuildToUi(currentPoe2Build);
      } else {
        await regeneratePoe2();
      }
    } else {
      if (!poe1Data) {
        document.getElementById('view-dashboard')!.innerHTML =
          '<div class="bento-card dash-loading">Loading Path of Exile 1 data...</div>';
        await ensurePoe1Loaded();
      }
      syncGameChrome();
      treeCanvas?.setTreeData(poe1Data!.tree);
      if (currentBuild) {
        applyBuildToUi(currentBuild, { syncSaved: true });
      } else {
        await regenerate();
      }
    }
  }

  function meterHtml(label: string, valText: string, pct: number, color: string): string {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    return `
      <div class="meter-item">
        <div class="meter-top">
          <span>${esc(label)}</span>
          <span>${esc(valText)}</span>
        </div>
        <div class="meter-track">
          <div class="meter-fill" style="width:${clamped}%;background:${color};"></div>
        </div>
      </div>
    `;
  }

  function renderPoe2Dashboard(b: Poe2GeneratedBuild) {
    if (!poe2Data || !poe2GenMod || !poe2StatsMod) return;
    const { nodes } = poe2Data.tree;
    const t = b.tree;
    const r = b.gear.resists;
    const at = b.gear.attributes;
    const req = b.gear.requiredAttributes;
    const d = b.defenses;
    const o = b.offense;
    const eleCapped = r.fire >= d.maxFireRes && r.cold >= d.maxColdRes && r.lightning >= d.maxLightRes;
    const attrsAllMet = at.str >= req.str && at.dex >= req.dex && at.int >= req.int;
    const ascNotableNodes = t.ascendancyNodes
      .map((id) => ({ id, node: nodes[String(id)] }))
      .filter((x) => x.node && x.node.t === 'notable');
    const keystoneNodes = t.nodes
      .map((id) => ({ id, node: nodes[String(id)] }))
      .filter((x) => x.node && x.node.t === 'keystone');
    const spiritPct = b.skills.spiritBudget > 0
      ? Math.min(100, Math.round((b.skills.spiritUsed / b.skills.spiritBudget) * 100))
      : 0;
    const hasCustomCaps = d.maxFireRes !== 75 || d.maxColdRes !== 75 || d.maxLightRes !== 75 || d.maxChaosRes !== 75;
    const resCapNote = !hasCustomCaps
      ? ''
      : d.maxFireRes === d.maxColdRes && d.maxColdRes === d.maxLightRes && d.maxChaosRes === 75
        ? `Max ${d.maxFireRes}%`
        : `Max ${d.maxFireRes}/${d.maxColdRes}/${d.maxLightRes}%`;
    const fmtRes = (val: number, cap: number) =>
      val >= cap
        ? (cap === 75 ? `${cap}% (${val}%)` : `${cap}% / ${cap}% (${val}%)`)
        : `${val}% / ${cap}%`;

    const targetEval = poe2GenMod.evaluatePoe2BuildTargets(b);
    const fmtTargetActual = (val: number, unit: '' | '%') =>
      !Number.isFinite(val) ? 'Immune' : unit === '%' ? `${Math.round(val)}%` : Math.round(val).toLocaleString();
    const fmtTargetGoal = (val: number, unit: '' | '%') =>
      unit === '%' ? `${Math.round(val)}%` : Math.round(val).toLocaleString();
    const modeLabel = poe2StatsMod.describePoe2CalcMode(poe2CalcConfig);
    const isUnbuffed = poe2StatsMod.samePoe2CalcConfig(poe2CalcConfig, poe2StatsMod.UNBUFFED_POE2_CALC_CONFIG);
    const isStd = poe2StatsMod.samePoe2CalcConfig(poe2CalcConfig, poe2StatsMod.DEFAULT_POE2_CALC_CONFIG);
    const isBurst = poe2StatsMod.samePoe2CalcConfig(poe2CalcConfig, poe2StatsMod.FULL_BURST_POE2_CALC_CONFIG);

    document.getElementById('view-dashboard')!.innerHTML = `
      <div class="bento-card dash-hero">
        <div class="card-head">
          <div>
            <h2 class="hero-title">${esc(b.title)}</h2>
            <p class="card-sub">Level ${b.options.level} ${esc(b.classData.name)} · ${esc(b.ascendancy.name)} · ${esc(b.skills.weaponSetup.replace(/_/g, ' '))}</p>
            <div class="badges">
              <span class="badge badge-poe2">PoE 2 · ${esc(poe2Data.tree.display)}</span>
              <span class="badge ${b.options.leagueMode === 'hardcore' ? 'badge-hc' : 'badge-sc'}">${esc(b.options.leagueMode)}</span>
              <span class="badge ${b.options.economy === 'ssf' ? 'badge-ssf' : 'badge-trade'}">${esc(b.options.economy)}</span>
              <span class="badge">${esc(b.damageStyle)}</span>
              <span class="badge">${esc(b.defenseStyle)}</span>
            </div>
            ${targetEval.active
              ? `<div class="target-status-strip">${targetEval.items
                  .map((it) => `<span class="target-chip ${it.met ? 'met' : 'missed'}" title="${esc(it.label)}">${it.met ? '✓' : '✗'} ${esc(it.shortLabel)} ${esc(fmtTargetActual(it.actual, it.unit))}/${esc(fmtTargetGoal(it.target, it.unit))}</span>`)
                  .join('')}</div>`
              : ''}
          </div>
          <div class="hero-head-actions">
            <div class="calcs-popover-anchor">
              <button
                type="button"
                class="btn btn-sm calcs-toggle-btn ${calcsPopoverOpen ? 'active' : ''}"
                id="calcs-popover-btn"
                aria-expanded="${calcsPopoverOpen}"
                title="PoE 2 Calcs &amp; Buffs"
              >${svgIcon(ICONS.settings, 'calcs-gear-icon')}<span><span class="calcs-label-prefix">Calcs: </span>${esc(modeLabel)}</span></button>
              <div class="calcs-popover ${calcsPopoverOpen ? '' : 'hidden'}" id="calcs-popover" role="dialog" aria-label="PoE 2 Calcs and Buffs">
                <div class="calcs-pop-head">
                  <div>
                    <div class="calcs-pop-title">PoE 2 Calcs &amp; Buffs</div>
                    <div class="calcs-pop-sub">Toggle Spirit buffs, charms, charges, and combat conditions</div>
                  </div>
                  <button type="button" class="calcs-close-btn" id="calcs-close-btn" title="Close" aria-label="Close calculation settings">${svgIcon(ICONS.close)}</button>
                </div>
                <div class="calcs-presets">
                  <button type="button" class="calcs-preset-btn ${isUnbuffed ? 'active' : ''}" data-calc-preset="unbuffed">Unbuffed Baseline</button>
                  <button type="button" class="calcs-preset-btn ${isStd ? 'active' : ''}" data-calc-preset="standard">Standard Combat</button>
                  <button type="button" class="calcs-preset-btn ${isBurst ? 'active' : ''}" data-calc-preset="burst">Full Burst</button>
                </div>
                <div class="calcs-section">
                  <div class="calcs-section-title">Buffs &amp; Charms</div>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="combatBuffs" ${poe2CalcConfig.combatBuffs ? 'checked' : ''} /><span>Persistent Spirit Buffs (Heralds, Wind Dancer, Ghost Dance, Arctic Armour)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="charmsActive" ${poe2CalcConfig.charmsActive ? 'checked' : ''} /><span>Charms &amp; Flasks Active</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="cursesActive" ${poe2CalcConfig.cursesActive ? 'checked' : ''} /><span>Socketed Curses &amp; Marks Active</span></label>
                </div>
                <div class="calcs-section">
                  <div class="calcs-section-title">Charges</div>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="enduranceCharges" ${poe2CalcConfig.enduranceCharges ? 'checked' : ''} /><span>Endurance Charges (+4% PDR per charge)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="frenzyCharges" ${poe2CalcConfig.frenzyCharges ? 'checked' : ''} /><span>Frenzy Charges (4% more Damage &amp; Speed per charge)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="powerCharges" ${poe2CalcConfig.powerCharges ? 'checked' : ''} /><span>Power Charges (+50% Crit Chance per charge)</span></label>
                </div>
                <div class="calcs-section">
                  <div class="calcs-section-title">Combat Conditions</div>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="killedRecently" ${poe2CalcConfig.killedRecently ? 'checked' : ''} /><span>Killed Recently</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="hitRecently" ${poe2CalcConfig.hitRecently ? 'checked' : ''} /><span>Hit / Cast Recently</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="onslaught" ${poe2CalcConfig.onslaught ? 'checked' : ''} /><span>Onslaught (+20% Attack &amp; Cast Speed)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-poe2-calc-key="enemyShocked" ${poe2CalcConfig.enemyShocked ? 'checked' : ''} /><span>Enemy is Shocked (20% increased Damage taken)</span></label>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="hero-summary">
          <div class="dash-col">
            <div class="dash-col-head">
              <span class="dash-col-label">Projected ${esc(o.dpsMode)}</span>
              <span class="dash-col-meta">Lv ${o.skillLevel}</span>
            </div>
            <div class="dash-dps-val">${o.totalDps.toLocaleString()} DPS</div>
            <div class="dash-dps-inline">
              <div><span>Avg Damage</span> <strong>${o.hitDmg.toLocaleString()}</strong></div>
              <div><span>Rate</span> <strong>${esc(o.rateLabel)}</strong></div>
              <div><span>Inc Damage</span> <strong>+${o.incDamagePct}%</strong></div>
              <div><span>Crit</span> <strong>${o.critChancePct > 0 ? `${o.critChancePct}% / ${o.critMultiPct}%` : 'Non-Crit'}</strong></div>
            </div>
          </div>

          <div class="dash-col">
            <div class="dash-col-head">
              <span class="dash-col-label">Ascendancy${keystoneNodes.length ? ' &amp; Keystones' : ''}</span>
            </div>
            <div class="dash-node-list">
              ${ascNotableNodes.length
                ? ascNotableNodes.map(({ id, node }) => `<span class="dash-node-item is-asc" tabindex="0" data-hover-node="${id}">${esc(node.n)}</span>`).join('')
                : '<span class="tt-muted">Ascendancy tree pending upstream coordinates</span>'}
              ${keystoneNodes.map(({ id, node }) => `<span class="dash-node-item is-ks" tabindex="0" data-hover-node="${id}">${esc(node.n)}</span>`).join('')}
            </div>
          </div>

          <div class="dash-col">
            <div class="dash-col-head">
              <span class="dash-col-label">Spirit &amp; Passives</span>
            </div>
            <div class="dash-bp-list">
              <div class="dash-bp-row">
                <span class="dash-bp-label">Spirit</span>
                <span class="poe2-attr-total"><strong>${b.skills.spiritUsed}</strong> <span class="tt-muted">/ ${b.skills.spiritBudget}</span></span>
              </div>
              <div class="dash-bp-row">
                <span class="dash-bp-label">Passives</span>
                <span class="poe2-attr-total"><strong>${t.pointsUsed}</strong> <span class="tt-muted">/ ${t.pointsBudget}</span></span>
              </div>
              <div class="dash-bp-row">
                <span class="dash-bp-label">Ascendancy</span>
                <span class="poe2-attr-total"><strong>${t.ascPointsUsed}</strong> <span class="tt-muted">/ ${poe2Data.tree.points.ascendancyPoints}</span></span>
              </div>
              <div class="dash-bp-row">
                <span class="dash-bp-label">Jewels</span>
                <span class="poe2-attr-total"><strong>${t.jewelSockets.length}</strong></span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="bento-card dash-stats">
        <div class="dash-stats-grid">
          <div class="dash-stats-col">
            <div class="dash-section-head">
              <h3>Defenses &amp; Mitigation</h3>
            </div>
            <div class="dash-pools">
              <div class="dash-pool">
                <span class="dash-pool-label">Life</span>
                <div class="dash-pool-val-row">
                  <span class="dash-pool-val def-life">${d.maxLife.toLocaleString()}</span>
                  <span class="dash-pool-pct" title="${d.lifePct}% increased maximum Life">+${d.lifePct}%</span>
                </div>
              </div>
              <div class="dash-pool">
                <span class="dash-pool-label">Energy Shield</span>
                <div class="dash-pool-val-row">
                  <span class="dash-pool-val def-es">${d.maxEs.toLocaleString()}</span>
                  <span class="dash-pool-pct" title="${d.esPct}% increased maximum Energy Shield">+${d.esPct}%</span>
                </div>
              </div>
              <div class="dash-pool">
                <span class="dash-pool-label">Mana</span>
                <div class="dash-pool-val-row">
                  <span class="dash-pool-val def-mana">${d.maxMana.toLocaleString()}</span>
                  <span class="dash-pool-pct" title="${d.manaPct}% increased maximum Mana">+${d.manaPct}%</span>
                </div>
              </div>
            </div>
            <div class="dash-mana-bar">
              <div class="dash-mana-top">
                <span class="dash-kv-name">Spirit Reserved</span>
                <span class="dash-kv-meta">${b.skills.spiritBudget - b.skills.spiritUsed} available</span>
                <span class="dash-kv-val">${b.skills.spiritUsed} / ${b.skills.spiritBudget}</span>
              </div>
              <div class="meter-track dash-mana-track">
                <div class="meter-fill" style="width:${spiritPct}%;background:var(--lime);"></div>
              </div>
            </div>
            <div class="dash-kv-list">
              <div class="dash-kv-row">
                <span class="dash-kv-name">Phys Max Hit</span>
                <span class="dash-kv-meta">${d.armour.toLocaleString()} AR</span>
                <span class="dash-kv-val">${d.physMaxHit.toLocaleString()}</span>
              </div>
              <div class="dash-kv-row">
                <span class="dash-kv-name">Ele Max Hit</span>
                <span class="dash-kv-meta">${d.effEleRes}% Res</span>
                <span class="dash-kv-val">${d.eleMaxHit.toLocaleString()}</span>
              </div>
              <div class="dash-kv-row">
                <span class="dash-kv-name">Chaos Max Hit</span>
                <span class="dash-kv-meta">${d.chaosMaxHit === null ? 'CI' : `${d.effChaosRes}% Res`}</span>
                <span class="dash-kv-val ${d.chaosMaxHit === null ? 'def-immune' : ''}">${d.chaosMaxHit === null ? 'Immune' : d.chaosMaxHit.toLocaleString()}</span>
              </div>
              <div class="dash-kv-row">
                <span class="dash-kv-name">Evasion</span>
                <span class="dash-kv-meta">${d.evadeChancePct}% Evade</span>
                <span class="dash-kv-val">${d.evasion.toLocaleString()}</span>
              </div>
              ${d.blockChancePct > 0 ? `
                <div class="dash-kv-row">
                  <span class="dash-kv-name">Block Chance</span>
                  <span class="dash-kv-meta">Cap 75%</span>
                  <span class="dash-kv-val">${d.blockChancePct}%</span>
                </div>
              ` : ''}
            </div>
          </div>

          <div class="dash-stats-col dash-stats-col-right">
            <div class="dash-section-head">
              <h3>Resistances</h3>
              <div class="dash-res-status">
                ${resCapNote ? `<span class="dash-res-cap">${esc(resCapNote)}</span>` : ''}
                <span class="dash-status-text ${eleCapped ? 'is-ok' : 'is-deficit'}">${eleCapped ? 'Ele Capped' : 'Uncapped'}</span>
              </div>
            </div>
            <div class="meter-stack">
              ${meterHtml('Fire', fmtRes(r.fire, d.maxFireRes), (Math.max(0, r.fire) / d.maxFireRes) * 100, '#ef4444')}
              ${meterHtml('Cold', fmtRes(r.cold, d.maxColdRes), (Math.max(0, r.cold) / d.maxColdRes) * 100, '#3b82f6')}
              ${meterHtml('Lightning', fmtRes(r.lightning, d.maxLightRes), (Math.max(0, r.lightning) / d.maxLightRes) * 100, '#eab308')}
              ${t.summary.keystones.includes('Chaos Inoculation')
                ? meterHtml('Chaos', 'Immune (CI)', 100, '#8b5cf6')
                : meterHtml('Chaos', fmtRes(r.chaos, d.maxChaosRes), (Math.max(0, r.chaos) / d.maxChaosRes) * 100, '#8b5cf6')}
            </div>

            <div class="dash-attrs">
              <div class="dash-section-head">
                <h3>Attributes</h3>
                <span class="dash-status-text ${attrsAllMet ? 'is-ok' : 'is-deficit'}">${attrsAllMet ? 'All Met' : 'Deficit'}</span>
              </div>
              <div class="dash-attr-grid">
                <div class="dash-attr-item">
                  <span class="dash-attr-label"><i class="gem-dot gem-c1"></i>Strength</span>
                  <span class="dash-attr-val"><strong class="${at.str >= req.str ? '' : 'is-deficit'}">${at.str}</strong> <span class="dash-attr-req">/ ${req.str}</span></span>
                </div>
                <div class="dash-attr-item">
                  <span class="dash-attr-label"><i class="gem-dot gem-c2"></i>Dexterity</span>
                  <span class="dash-attr-val"><strong class="${at.dex >= req.dex ? '' : 'is-deficit'}">${at.dex}</strong> <span class="dash-attr-req">/ ${req.dex}</span></span>
                </div>
                <div class="dash-attr-item">
                  <span class="dash-attr-label"><i class="gem-dot gem-c3"></i>Intelligence</span>
                  <span class="dash-attr-val"><strong class="${at.int >= req.int ? '' : 'is-deficit'}">${at.int}</strong> <span class="dash-attr-req">/ ${req.int}</span></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderPoe2Skills(b: Poe2GeneratedBuild) {
    document.getElementById('view-skills')!.innerHTML = `
      <div class="bento-card poe2-spirit-strip">
        <div>
          <strong>Spirit Reserved:</strong> ${b.skills.spiritUsed} / ${b.skills.spiritBudget}
          <span class="tt-muted" style="margin-left:8px;">(${b.skills.spiritBudget - b.skills.spiritUsed} available · unique support gems enforced)</span>
        </div>
        <span class="badge badge-poe2">${esc(b.skills.weaponSetup.replace(/_/g, ' '))}</span>
      </div>
      <div class="skills-grid" style="margin-top:14px;">
        ${b.skills.groups.map((grp, gIdx) => `
          <div class="bento-card">
            <div class="card-head">
              <div>
                <h3>${esc(grp.label)}</h3>
                <p class="card-sub">${grp.spiritCost > 0 ? `${grp.spiritCost} Spirit` : 'Active Skill Group'}</p>
              </div>
              <span class="badge">${grp.gems.length}G</span>
            </div>
            <div class="gem-list">
              ${grp.gems.map((gi, idx) => {
                const rerollBtn = gi.gem.support
                  ? `<button type="button" class="gear-reroll-btn gem-reroll-btn" data-reroll-grp="${gIdx}" data-reroll-gem="${idx}" title="Reroll ${esc(gi.gem.name)} (unique support enforced)" aria-label="Reroll ${esc(gi.gem.name)}">${svgIcon(ICONS.reroll)}</button>`
                  : '';
                return `
                  <div class="gem-row gem-row-hover" tabindex="0" data-grp="${gIdx}" data-gem="${idx}">
                    <span style="display:flex;align-items:center;">
                      <i class="gem-dot gem-c${gi.gem.color}"></i>
                      ${esc(gi.gem.name)}
                    </span>
                    <span class="gem-row-right">
                      ${gi.gem.spiritCost ? `<span class="badge badge-poe2" style="padding:1px 6px;font-size:0.65rem;">${gi.gem.spiritCost} SP</span>` : ''}
                      <span class="gem-meta">Lv ${gi.level} / ${gi.quality}%</span>
                      ${rerollBtn}
                    </span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderPoe2GearCard(item: Poe2GeneratedBuild['gear']['items'][number], slotLabel?: string): string {
    const runeHtml = item.runes.length > 0
      ? `<div class="item-runes">${item.runes.map((r) => `<div class="item-rune">${esc(r.name)}: ${esc(r.lines.join(', '))}</div>`).join('')}</div>`
      : '';
    return `
      <div class="item-card gear-item-card rarity-${item.rarity}" data-item-id="${item.id}">
        <div class="gear-item-head">
          <div class="gear-item-titles">
            <div class="item-name-${item.rarity}">${esc(item.name)}</div>
            <div class="item-base">${esc(item.baseName)}</div>
          </div>
          <div class="gear-item-head-top">
            <span class="gear-slot-tag">${esc(slotLabel ?? item.slot)}</span>
            <button
              type="button"
              class="gear-reroll-btn"
              data-reroll-item="${item.id}"
              title="Reroll ${esc(slotLabel ?? item.slot)}"
              aria-label="Reroll ${esc(slotLabel ?? item.slot)}"
            >${svgIcon(ICONS.reroll)}</button>
          </div>
        </div>
        <div class="item-meta-line">
          <span>iLvl ${item.itemLevel}</span>
          ${item.quality ? `<span>+${item.quality}%</span>` : ''}
          ${item.base.spirit ? `<span>Spirit ${item.base.spirit}</span>` : ''}
          ${item.charmSlots ? `<span>${item.charmSlots} Charms</span>` : ''}
          ${item.sockets ? `<span>${esc(item.sockets)}</span>` : ''}
        </div>
        ${runeHtml}
        ${item.implicits.length ? `<div class="item-implicits">${item.implicits.map(esc).join('<br>')}</div>` : ''}
        <div class="item-mods">
          ${item.explicits.map((line) => `<div>${esc(line)}</div>`).join('')}
        </div>
      </div>
    `;
  }

  function renderPoe2Gear(b: Poe2GeneratedBuild) {
    const itemById = new Map(b.gear.items.map((it) => [it.id, it]));
    const slotItem = (slot: string) => {
      const id = b.gear.slotMap[slot];
      return id ? itemById.get(id) : undefined;
    };
    const renderSlot = (slot: string, areaClass: string, emptyNote?: string) => {
      const it = slotItem(slot);
      if (it) return `<div class="gear-slot ${areaClass}">${renderPoe2GearCard(it, slot)}</div>`;
      return `
        <div class="gear-slot ${areaClass}">
          <div class="item-card gear-item-card gear-slot-empty">
            <div class="gear-slot-tag">${esc(slot)}</div>
            <div class="gear-empty-note">${esc(emptyNote ?? 'Empty')}</div>
          </div>
        </div>
      `;
    };

    const flasks = ['Flask 1', 'Flask 2']
      .map((s) => slotItem(s))
      .filter((it): it is NonNullable<typeof it> => Boolean(it));
    const charms = ['Charm 1', 'Charm 2', 'Charm 3']
      .map((s) => slotItem(s))
      .filter((it): it is NonNullable<typeof it> => Boolean(it));
    const jewels = b.gear.items.filter((it) => it.jewelNodeId !== undefined);

    document.getElementById('view-gear')!.innerHTML = `
      <div class="gear-layout">
        <div class="bento-card gear-equipment-panel">
          <div class="card-head gear-section-head">
            <div>
              <h2>Equipment</h2>
              <p class="card-sub">${esc(b.skills.weaponSetup.replace(/_/g, ' '))} · ${esc(b.defenseStyle)} profile · Spirit from gear: +${b.gear.spiritFromGear}</p>
            </div>
          </div>

          <div class="gear-paperdoll">
            ${renderSlot('Weapon 1', 'slot-weapon1')}
            ${renderSlot('Helmet', 'slot-helmet')}
            ${renderSlot('Weapon 2', 'slot-weapon2', 'Occupied by 2H Weapon')}
            ${renderSlot('Body Armour', 'slot-body')}
            ${renderSlot('Amulet', 'slot-amulet')}
            ${renderSlot('Ring 1', 'slot-ring1')}
            ${renderSlot('Ring 2', 'slot-ring2')}
            ${renderSlot('Gloves', 'slot-gloves')}
            ${renderSlot('Belt', 'slot-belt')}
            ${renderSlot('Boots', 'slot-boots')}
          </div>

          <div class="poe2-flasks-charms">
            ${flasks.map((f) => renderPoe2GearCard(f, f.slot)).join('')}
            ${charms.map((c) => renderPoe2GearCard(c, c.slot)).join('')}
          </div>
        </div>

        ${jewels.length > 0 ? `
          <div class="bento-card gear-jewels-panel">
            <div class="gear-jewel-group">
              <div class="card-head gear-section-head">
                <div>
                  <h3>Jewels</h3>
                  <p class="card-sub">${jewels.length} jewel socket${jewels.length === 1 ? '' : 's'} allocated</p>
                </div>
              </div>
              <div class="gear-jewels-grid">
                ${jewels.map((j) => renderPoe2GearCard(j, `Socket #${j.jewelNodeId}`)).join('')}
              </div>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderPoe2TreeSide(b: Poe2GeneratedBuild) {
    if (!poe2Data) return;
    const { nodes } = poe2Data.tree;
    const t = b.tree;
    const ascNodes = t.ascendancyNodes
      .map((id) => ({ id, node: nodes[String(id)] }))
      .filter((x) => x.node && x.node.t === 'notable');
    const keystones = t.nodes
      .map((id) => ({ id, node: nodes[String(id)] }))
      .filter((x) => x.node && x.node.t === 'keystone');
    const notables = t.nodes
      .map((id) => ({ id, node: nodes[String(id)] }))
      .filter((x) => x.node && x.node.t === 'notable' && !x.node.a);

    const sideEl = document.getElementById('tree-side')!;
    sideEl.innerHTML = `
      <div class="tree-side-head">
        <div>
          <div class="tree-side-title">PoE 2 Passive Tree</div>
          <div class="card-sub">${t.pointsUsed}/${t.pointsBudget} pts · ${t.ascPointsUsed}/${poe2Data.tree.points.ascendancyPoints} asc · ${t.jewelSockets.length} sockets</div>
        </div>
        <button type="button" class="btn btn-sm tree-reroll-btn" data-reroll-tree title="Reroll passive tree" aria-label="Reroll passive tree">${svgIcon(ICONS.reroll, 'btn-icon')}<span>Reroll Tree</span></button>
      </div>
      <div>
        <h3>Ascendancy (${esc(b.ascendancy.name)})</h3>
        <div class="pill-list">
          ${ascNodes.length
            ? ascNodes.map(({ id, node }) => `<button type="button" class="pill pill-btn pill-accent" data-node-id="${id}">${esc(node.n)}</button>`).join('')
            : '<span class="tt-muted">None</span>'}
        </div>
      </div>
      <div>
        <h3>Attribute Nodes (${t.strNodes.length + t.dexNodes.length + t.intNodes.length})</h3>
        <div class="pill-list">
          <span class="pill"><i class="gem-dot gem-c1 poe2-attr-dot"></i>${t.strNodes.length} Str</span>
          <span class="pill"><i class="gem-dot gem-c2 poe2-attr-dot"></i>${t.dexNodes.length} Dex</span>
          <span class="pill"><i class="gem-dot gem-c3 poe2-attr-dot"></i>${t.intNodes.length} Int</span>
        </div>
      </div>
      <div>
        <h3>Keystones (${keystones.length})</h3>
        <div class="pill-list">
          ${keystones.length ? keystones.map(({ id, node }) => `<button type="button" class="pill pill-btn pill-accent" data-node-id="${id}">${esc(node.n)}</button>`).join('') : '<span class="tt-muted">None</span>'}
        </div>
      </div>
      <div>
        <h3>Notable Passives (${notables.length})</h3>
        <div class="pill-list">
          ${notables.map(({ id, node }) => `<button type="button" class="pill pill-btn" data-node-id="${id}">${esc(node.n)}</button>`).join('')}
        </div>
      </div>
    `;
  }

  function renderPoe2Export(b: Poe2GeneratedBuild) {
    document.getElementById('view-export')!.innerHTML = `
      <div class="bento-card" style="display:flex;flex-direction:column;gap:12px;">
        <div class="card-head" style="margin-bottom:0;">
          <div>
            <h2>Path of Building 2 Import Code</h2>
            <p class="card-sub">In Path of Building (PoE2): Import/Export Build → Import from Code</p>
          </div>
          <button type="button" class="btn btn-cta" id="copy-code-tab-btn" title="Copy PoB2 Code" aria-label="Copy PoB2 Code"><span class="btn-icon-slot">${svgIcon(ICONS.copy, 'btn-icon')}</span><span class="btn-label">Copy Code</span></button>
        </div>
        <textarea class="code-box" readonly id="pob-code-area">${esc(b.pobCode)}</textarea>
        <div class="card-head" style="margin:6px 0 0;">
          <h3>Raw PoB2 XML Preview</h3>
        </div>
        <textarea class="code-box" style="min-height:280px;" readonly>${esc(b.xml)}</textarea>
      </div>
    `;
    document.getElementById('copy-code-tab-btn')!.addEventListener('click', async (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      await navigator.clipboard.writeText(b.pobCode);
      setBtnIconAndLabel(btn, ICONS.check, 'Copied!');
      setTimeout(() => { setBtnIconAndLabel(btn, ICONS.copy, 'Copy Code'); }, 1500);
    });
  }

  function renderDashboard(b: GeneratedBuild) {
    if (!poe1Data) return;
    const data = poe1Data;
    const a = b.archetype;
    const r = b.gear.resists;
    const at = b.gear.attributes;
    const req = b.gear.requiredAttributes;
    const pantheonMaj = data.pantheons.major.find((p) => p.id === a.pantheonMajor)?.name ?? a.pantheonMajor;
    const pantheonMin = data.pantheons.minor.find((p) => p.id === a.pantheonMinor)?.name ?? a.pantheonMinor;

    const d = b.defenses;
    const o = b.offense;
    const reserved = Math.min(100, b.skills.manaReservedPct);
    const unreservedMana = d.maxMana === 0 ? 0 : Math.max(0, d.maxMana - Math.ceil((d.maxMana * reserved) / 100));
    const ascNotableNodes = b.tree.ascendancyNodes
      .map((id) => ({ id, node: data.tree.nodes[id] }))
      .filter((x) => x.node && (x.node.t === 'notable' || x.node.mco));
    const keystoneNodes = b.tree.nodes
      .map((id) => ({ id, node: b.tree.clusterNodes?.[id] ?? data.tree.nodes[id] }))
      .filter((x) => x.node && x.node.t === 'keystone');

    const eleCapped = r.fire >= d.maxFireRes && r.cold >= d.maxColdRes && r.lightning >= d.maxLightRes;
    const attrsAllMet = at.str >= req.str && at.dex >= req.dex && at.int >= req.int;

    const targetEval = evaluateBuildTargets(b);
    const fmtTargetActual = (val: number, unit: '' | '%') =>
      !Number.isFinite(val) ? 'Immune' : unit === '%' ? `${Math.round(val)}%` : Math.round(val).toLocaleString();
    const fmtTargetGoal = (val: number, unit: '' | '%') =>
      unit === '%' ? `${Math.round(val)}%` : Math.round(val).toLocaleString();
    const hasCustomCaps = d.maxFireRes !== 75 || d.maxColdRes !== 75 || d.maxLightRes !== 75 || d.maxChaosRes !== 75;
    const resCapNote = !hasCustomCaps
      ? ''
      : d.maxFireRes === d.maxColdRes && d.maxColdRes === d.maxLightRes && d.maxChaosRes === 75
        ? `Max ${d.maxFireRes}%`
        : `Max ${d.maxFireRes}/${d.maxColdRes}/${d.maxLightRes}%`;
    const fmtRes = (val: number, cap: number) =>
      val >= cap
        ? (cap === 75 ? `${cap}% (${val}%)` : `${cap}% / ${cap}% (${val}%)`)
        : `${val}% / ${cap}%`;

    document.getElementById('view-dashboard')!.innerHTML = `
      <div class="bento-card dash-hero">
        <div class="card-head">
          <div>
            <h2 class="hero-title">${esc(a.title)}</h2>
            <p class="card-sub">Level ${a.options.level} ${esc(a.classData.name)} · ${esc(a.ascendancy.name)}</p>
            <div class="badges">
              <span class="badge ${a.options.leagueMode === 'hardcore' ? 'badge-hc' : 'badge-sc'}">${esc(a.options.leagueMode)}</span>
              <span class="badge ${a.options.economy === 'ssf' ? 'badge-ssf' : 'badge-trade'}">${esc(a.options.economy)}</span>
              <span class="badge">${esc(a.damageStyle)}</span>
              <span class="badge">${esc(a.defenseStyle)}</span>
              <span class="badge">${esc(a.critMode === 'crit' ? 'Crit' : a.critMode === 'dot' ? 'DoT' : 'Non-Crit')}</span>
            </div>
            ${targetEval.active
              ? `<div class="target-status-strip">${targetEval.items
                  .map((it) => `<span class="target-chip ${it.met ? 'met' : 'missed'}" title="${esc(it.label)}">${it.met ? '✓' : '✗'} ${esc(it.shortLabel)} ${esc(fmtTargetActual(it.actual, it.unit))}/${esc(fmtTargetGoal(it.target, it.unit))}</span>`)
                  .join('')}</div>`
              : ''}
          </div>
          <div class="hero-head-actions">
            <div class="calcs-popover-anchor">
              <button
                type="button"
                class="btn btn-sm calcs-toggle-btn ${calcsPopoverOpen ? 'active' : ''}"
                id="calcs-popover-btn"
                aria-expanded="${calcsPopoverOpen}"
                title="Calcs &amp; Temporary Buffs"
              >${svgIcon(ICONS.settings, 'calcs-gear-icon')}<span><span class="calcs-label-prefix">Calcs: </span>${esc(describeCalcMode(calcConfig))}</span></button>
              <div class="calcs-popover ${calcsPopoverOpen ? '' : 'hidden'}" id="calcs-popover" role="dialog" aria-label="PoB Calcs and Temporary Buffs">
                <div class="calcs-pop-head">
                  <div>
                    <div class="calcs-pop-title">Calcs &amp; Temporary Buffs</div>
                    <div class="calcs-pop-sub">Toggle temporary buffs, charges, and combat conditions for DPS &amp; Max Hits</div>
                  </div>
                  <button type="button" class="calcs-close-btn" id="calcs-close-btn" title="Close" aria-label="Close calculation settings">${svgIcon(ICONS.close)}</button>
                </div>
                <div class="calcs-presets">
                  <button type="button" class="calcs-preset-btn ${sameCalcConfig(calcConfig, UNBUFFED_CALC_CONFIG) ? 'active' : ''}" data-calc-preset="unbuffed">Unbuffed Baseline</button>
                  <button type="button" class="calcs-preset-btn ${sameCalcConfig(calcConfig, DEFAULT_CALC_CONFIG) ? 'active' : ''}" data-calc-preset="standard">Standard Combat</button>
                  <button type="button" class="calcs-preset-btn ${sameCalcConfig(calcConfig, FULL_BURST_CALC_CONFIG) ? 'active' : ''}" data-calc-preset="burst">Full Burst</button>
                </div>
                <div class="calcs-section">
                  <div class="calcs-section-title">Flasks, Guard &amp; Skill Buffs</div>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="useTemporaryBuffs" ${calcConfig.useTemporaryBuffs ? 'checked' : ''} /><span>Temporary Combat Buffs (Fortify, Blood Rage, Arcane Surge, RF, Smite, Offerings)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="flasksActive" ${calcConfig.flasksActive ? 'checked' : ''} /><span>Offensive Utility Flasks (Diamond, Silver, Sulphur)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="defensiveFlasksActive" ${calcConfig.defensiveFlasksActive ? 'checked' : ''} /><span>Defensive Utility Flasks on Max Hits (Granite, Jade, Basalt, Quartz, Res)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="guardSkillActive" ${calcConfig.guardSkillActive ? 'checked' : ''} /><span>Guard Skill Active on Max Hits (Molten Shell, Steelskin, Immortal Call, Cloak)</span></label>
                </div>
                <div class="calcs-section">
                  <div class="calcs-section-title">Charges</div>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="enduranceCharges" ${calcConfig.enduranceCharges ? 'checked' : ''} /><span>Endurance Charges (+4% PDR &amp; Ele DR per charge)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="frenzyCharges" ${calcConfig.frenzyCharges ? 'checked' : ''} /><span>Frenzy Charges (4% more Damage &amp; Speed per charge)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="powerCharges" ${calcConfig.powerCharges ? 'checked' : ''} /><span>Power Charges (+50% Crit Chance per charge)</span></label>
                </div>
                <div class="calcs-section">
                  <div class="calcs-section-title">Combat Conditions &amp; Enemy</div>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="killedRecently" ${calcConfig.killedRecently ? 'checked' : ''} /><span>Killed Recently</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="hitRecently" ${calcConfig.hitRecently ? 'checked' : ''} /><span>Attacked / Cast / Hit Recently</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="onslaught" ${calcConfig.onslaught ? 'checked' : ''} /><span>Onslaught (+20% Attack &amp; Cast Speed)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="cursesActive" ${calcConfig.cursesActive ? 'checked' : ''} /><span>Socketed Curses &amp; Marks Active</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="enemyIntimidated" ${calcConfig.enemyIntimidated ? 'checked' : ''} /><span>Enemy is Intimidated (+10% Attack Dmg taken)</span></label>
                  <label class="calcs-check-row"><input type="checkbox" data-calc-key="enemyUnnerved" ${calcConfig.enemyUnnerved ? 'checked' : ''} /><span>Enemy is Unnerved (+10% Spell Dmg taken)</span></label>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="hero-summary">
          <div class="dash-col">
            <div class="dash-col-head">
              <span class="dash-col-label">Projected ${esc(o.dpsMode)}</span>
              <span class="dash-col-meta">Lv ${o.skillLevel}</span>
            </div>
            <div class="dash-dps-val">${o.dpsMode === 'Support' ? 'Link Buff' : `${o.totalDps.toLocaleString()} DPS`}</div>
            <div class="dash-dps-inline">
              ${o.dpsMode === 'Support'
                ? '<div><span>Role</span> <strong>Allied Link Buff</strong></div>'
                : `
                  <div><span>Avg Damage</span> <strong>${o.hitDmg.toLocaleString()}</strong></div>
                  <div><span>${o.dpsMode === 'DoT DPS' ? 'DoT Multi' : 'Rate'}</span> <strong>${esc(o.rateLabel)}</strong></div>
                  <div><span>Inc Damage</span> <strong>+${o.incDamagePct}%</strong></div>
                  <div><span>Crit</span> <strong>${o.critChancePct > 0 ? `${o.critChancePct}% / ${o.critMultiPct}%` : 'Non-Crit'}</strong></div>
                `}
            </div>
          </div>

          <div class="dash-col">
            <div class="dash-col-head">
              <span class="dash-col-label">Ascendancy${keystoneNodes.length ? ' &amp; Keystones' : ''}</span>
            </div>
            <div class="dash-node-list">
              ${ascNotableNodes.map(({ id, node }) => `<span class="dash-node-item is-asc" tabindex="0" data-hover-node="${id}">${esc(node.n)}</span>`).join('')}
              ${keystoneNodes.map(({ id, node }) => `<span class="dash-node-item is-ks" tabindex="0" data-hover-node="${id}">${esc(node.n)}</span>`).join('')}
            </div>
          </div>

          <div class="dash-col">
            <div class="dash-col-head">
              <span class="dash-col-label">Bandit &amp; Pantheon</span>
            </div>
            <div class="dash-bp-list">
              <div class="dash-bp-row">
                <span class="dash-bp-label">Bandit</span>
                <span class="dash-hover-link" tabindex="0" data-hover-bandit="${esc(a.bandit)}">${a.bandit === 'None' ? 'Kill All (Eramir)' : `Help ${esc(a.bandit)}`}</span>
              </div>
              <div class="dash-bp-row">
                <span class="dash-bp-label">Major</span>
                <span class="dash-hover-link" tabindex="0" data-hover-pantheon="${esc(a.pantheonMajor)}">${esc(pantheonMaj)}</span>
              </div>
              <div class="dash-bp-row">
                <span class="dash-bp-label">Minor</span>
                <span class="dash-hover-link" tabindex="0" data-hover-pantheon="${esc(a.pantheonMinor)}">${esc(pantheonMin)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="bento-card dash-stats">
        <div class="dash-stats-grid">
          <div class="dash-stats-col">
            <div class="dash-section-head">
              <h3>Defenses &amp; Mitigation</h3>
            </div>
            <div class="dash-pools">
              <div class="dash-pool">
                <span class="dash-pool-label">Life</span>
                <div class="dash-pool-val-row">
                  <span class="dash-pool-val def-life">${d.maxLife.toLocaleString()}</span>
                  <span class="dash-pool-pct" title="${d.lifePct}% increased maximum Life">+${d.lifePct}%</span>
                </div>
              </div>
              <div class="dash-pool">
                <span class="dash-pool-label">Energy Shield</span>
                <div class="dash-pool-val-row">
                  <span class="dash-pool-val def-es">${d.maxEs.toLocaleString()}</span>
                  <span class="dash-pool-pct" title="${d.esPct}% increased maximum Energy Shield">+${d.esPct}%</span>
                </div>
              </div>
              <div class="dash-pool">
                <span class="dash-pool-label">Mana</span>
                <div class="dash-pool-val-row">
                  <span class="dash-pool-val def-mana">${d.maxMana.toLocaleString()}</span>
                  <span class="dash-pool-pct" title="${d.manaPct}% increased maximum Mana">+${d.manaPct}%</span>
                </div>
              </div>
            </div>
            <div class="dash-mana-bar" title="${reserved}% mana reserved — ${unreservedMana.toLocaleString()} of ${d.maxMana.toLocaleString()} mana available">
              <div class="dash-mana-top">
                <span class="dash-kv-name">Unreserved Mana</span>
                <span class="dash-kv-meta">${reserved}% reserved</span>
                <span class="dash-kv-val def-mana">${unreservedMana.toLocaleString()}</span>
              </div>
              <div class="meter-track dash-mana-track">
                <div class="meter-fill" style="width:${reserved}%;background:var(--lime);"></div>
              </div>
            </div>
            <div class="dash-kv-list">
              <div class="dash-kv-row">
                <span class="dash-kv-name">Phys Max Hit</span>
                <span class="dash-kv-meta">${d.armour.toLocaleString()} AR</span>
                <span class="dash-kv-val">${d.physMaxHit.toLocaleString()}</span>
              </div>
              <div class="dash-kv-row">
                <span class="dash-kv-name">Ele Max Hit</span>
                <span class="dash-kv-meta">${d.spellSuppressPct >= 100 ? `${d.effEleRes}% Res · Spell ${d.spellEleMaxHit.toLocaleString()}` : `${d.effEleRes}% Res`}</span>
                <span class="dash-kv-val">${d.eleMaxHit.toLocaleString()}</span>
              </div>
              <div class="dash-kv-row">
                <span class="dash-kv-name">Chaos Max Hit</span>
                <span class="dash-kv-meta">${d.chaosMaxHit === null ? 'CI' : `${d.effChaosRes}% Res`}</span>
                <span class="dash-kv-val ${d.chaosMaxHit === null ? 'def-immune' : ''}">${d.chaosMaxHit === null ? 'Immune' : d.chaosMaxHit.toLocaleString()}</span>
              </div>
              <div class="dash-kv-row">
                <span class="dash-kv-name">Evasion</span>
                <span class="dash-kv-meta">${d.evadeChancePct}% Evade</span>
                <span class="dash-kv-val">${d.evasion.toLocaleString()}</span>
              </div>
              <div class="dash-kv-row">
                <span class="dash-kv-name">Spell Suppression</span>
                <span class="dash-kv-meta">${d.spellSuppressPct > 0 ? `${d.spellSuppressPreventPct}% Prev${d.isSuppressLucky ? ' · Lucky' : ''}` : (d.spellDodgePct > 0 ? 'Acrobatics' : '—')}</span>
                <span class="dash-kv-val">${d.spellSuppressPct}%</span>
              </div>
              <div class="dash-kv-row">
                <span class="dash-kv-name">Block (Atk / Spell)</span>
                <span class="dash-kv-meta">Cap ${d.maxAttackBlockPct}% / ${d.maxSpellBlockPct}%</span>
                <span class="dash-kv-val">${d.attackBlockPct}% / ${d.spellBlockPct}%</span>
              </div>
              ${d.attackDodgePct > 0 || d.spellDodgePct > 0 ? `
                <div class="dash-kv-row">
                  <span class="dash-kv-name">Dodge (Atk / Spell)</span>
                  <span class="dash-kv-meta">Cap 75%</span>
                  <span class="dash-kv-val">${d.attackDodgePct}% / ${d.spellDodgePct}%</span>
                </div>
              ` : ''}
            </div>
          </div>

          <div class="dash-stats-col dash-stats-col-right">
            <div class="dash-section-head">
              <h3>Resistances</h3>
              <div class="dash-res-status">
                ${resCapNote ? `<span class="dash-res-cap">${esc(resCapNote)}</span>` : ''}
                <span class="dash-status-text ${eleCapped ? 'is-ok' : 'is-deficit'}">${eleCapped ? 'Ele Capped' : 'Uncapped'}</span>
              </div>
            </div>
            <div class="meter-stack">
              ${meterHtml('Fire', fmtRes(r.fire, d.maxFireRes), (Math.max(0, r.fire) / d.maxFireRes) * 100, '#ef4444')}
              ${meterHtml('Cold', fmtRes(r.cold, d.maxColdRes), (Math.max(0, r.cold) / d.maxColdRes) * 100, '#3b82f6')}
              ${meterHtml('Lightning', fmtRes(r.lightning, d.maxLightRes), (Math.max(0, r.lightning) / d.maxLightRes) * 100, '#eab308')}
              ${b.tree.summary.keystones.includes('Chaos Inoculation')
                ? meterHtml('Chaos', 'Immune (CI)', 100, '#8b5cf6')
                : meterHtml('Chaos', fmtRes(r.chaos, d.maxChaosRes), (Math.max(0, r.chaos) / d.maxChaosRes) * 100, '#8b5cf6')}
            </div>

            <div class="dash-attrs">
              <div class="dash-section-head">
                <h3>Attributes</h3>
                <span class="dash-status-text ${attrsAllMet ? 'is-ok' : 'is-deficit'}">${attrsAllMet ? 'All Met' : 'Deficit'}</span>
              </div>
              <div class="dash-attr-grid">
                <div class="dash-attr-item">
                  <span class="dash-attr-label"><i class="gem-dot gem-c1"></i>Strength</span>
                  <span class="dash-attr-val"><strong class="${at.str >= req.str ? '' : 'is-deficit'}">${at.str}</strong> <span class="dash-attr-req">/ ${req.str}</span></span>
                </div>
                <div class="dash-attr-item">
                  <span class="dash-attr-label"><i class="gem-dot gem-c2"></i>Dexterity</span>
                  <span class="dash-attr-val"><strong class="${at.dex >= req.dex ? '' : 'is-deficit'}">${at.dex}</strong> <span class="dash-attr-req">/ ${req.dex}</span></span>
                </div>
                <div class="dash-attr-item">
                  <span class="dash-attr-label"><i class="gem-dot gem-c3"></i>Intelligence</span>
                  <span class="dash-attr-val"><strong class="${at.int >= req.int ? '' : 'is-deficit'}">${at.int}</strong> <span class="dash-attr-req">/ ${req.int}</span></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderTreeSide(b: GeneratedBuild) {
    if (!poe1Data) return;
    const data = poe1Data;
    const s = b.tree.summary;
    const ascNodes = b.tree.ascendancyNodes
      .map((id) => ({ id, node: data.tree.nodes[id] }))
      .filter((x) => x.node && (x.node.t === 'notable' || x.node.mco));
    const keystones = b.tree.nodes
      .map((id) => ({ id, node: b.tree.clusterNodes?.[id] ?? data.tree.nodes[id] }))
      .filter((x) => x.node && x.node.t === 'keystone');
    const notables = b.tree.nodes
      .map((id) => ({ id, node: b.tree.clusterNodes?.[id] ?? data.tree.nodes[id] }))
      .filter((x) => x.node && x.node.t === 'notable' && !x.node.a);

    const sideEl = document.getElementById('tree-side')!;
    sideEl.innerHTML = `
      <div class="tree-side-head">
        <div>
          <div class="tree-side-title">Passive Tree</div>
          <div class="card-sub">${b.tree.pointsUsed}/${b.tree.pointsBudget} pts · ${s.masteries.length} masteries</div>
        </div>
        <button type="button" class="btn btn-sm tree-reroll-btn" data-reroll-tree title="Reroll passive tree for this build" aria-label="Reroll passive tree">${svgIcon(ICONS.reroll, 'btn-icon')}<span>Reroll Tree</span></button>
      </div>
      <div>
        <h3>Ascendancy (${esc(b.archetype.ascendancy.name)})</h3>
        <div class="pill-list">
          ${ascNodes.map(({ id, node }) => `<button type="button" class="pill pill-btn pill-accent" data-node-id="${id}">${esc(node.n)}</button>`).join('')}
        </div>
      </div>
      <div>
        <h3>Keystones (${keystones.length})</h3>
        <div class="pill-list">
          ${keystones.length ? keystones.map(({ id, node }) => `<button type="button" class="pill pill-btn pill-accent" data-node-id="${id}">${esc(node.n)}</button>`).join('') : '<span class="tt-muted">None</span>'}
        </div>
      </div>
      <div>
        <h3>Masteries (${s.masteries.length})</h3>
        <div class="gem-list">
          ${s.masteries.map((m) => `<button type="button" class="gem-row gem-row-btn" data-node-id="${m.nodeId}"><span><strong>${esc(m.name)}:</strong> ${esc(m.text)}</span></button>`).join('') || '<span class="tt-muted">None</span>'}
        </div>
      </div>
      <div>
        <h3>Notable Passives (${notables.length})</h3>
        <div class="pill-list">
          ${notables.map(({ id, node }) => `<button type="button" class="pill pill-btn" data-node-id="${id}">${esc(node.n)}</button>`).join('')}
        </div>
      </div>
    `;
  }

  function formatGemTags(tags: string[]): string {
    const skip = new Set(['grants_active_skill', 'strength', 'dexterity', 'intelligence', 'support', 'low_max_level', 'exceptional']);
    return tags
      .filter((t) => !skip.has(t))
      .map((t) => t.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
      .join(' · ');
  }

  function renderSkills(b: GeneratedBuild) {
    document.getElementById('view-skills')!.innerHTML = `
      <div class="skills-grid">
        ${b.skills.groups.map((grp, gIdx) => `
          <div class="bento-card">
            <div class="card-head">
              <div>
                <h3>${esc(grp.label)}</h3>
                <p class="card-sub">${esc(grp.slot)}</p>
              </div>
              <span class="badge">${grp.gems.length}L</span>
            </div>
            <div class="gem-list">
              ${grp.gems.map((gi, idx) => {
                const rerollBtn = gi.gem.support
                  ? (isMandatoryTotemSupport(b.archetype, gi.gem.name)
                    ? `<button type="button" class="gear-reroll-btn gem-reroll-btn" disabled title="Required by totem setup" aria-label="${esc(gi.gem.name)} required by totem setup">${svgIcon(ICONS.reroll)}</button>`
                    : `<button type="button" class="gear-reroll-btn gem-reroll-btn" data-reroll-grp="${gIdx}" data-reroll-gem="${idx}" title="Reroll ${esc(gi.gem.name)} for this build" aria-label="Reroll ${esc(gi.gem.name)}">${svgIcon(ICONS.reroll)}</button>`)
                  : '';
                return `
                  <div class="gem-row gem-row-hover" tabindex="0" data-grp="${gIdx}" data-gem="${idx}">
                    <span style="display:flex;align-items:center;">
                      <i class="gem-dot gem-c${gi.gem.color}"></i>
                      ${esc(gi.gem.name)}
                    </span>
                    <span class="gem-row-right">
                      <span class="gem-meta">Lv ${gi.level} / ${gi.quality}%</span>
                      ${rerollBtn}
                    </span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function openWikiInNewTab(url: string) {
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function renderGearCard(item: GeneratedBuild['gear']['items'][number], slotLabel?: string): string {
    return `
      <div class="item-card gear-item-card rarity-${item.rarity}" data-item-id="${item.id}">
        <div class="gear-item-head">
          <div class="gear-item-titles">
            <div class="item-name-${item.rarity}">${esc(item.name)}</div>
            <div class="item-base">${esc(item.baseName)}</div>
          </div>
          <div class="gear-item-head-top">
            <span class="gear-slot-tag">${esc(slotLabel ?? item.slot)}</span>
            <button
              type="button"
              class="gear-reroll-btn"
              data-reroll-item="${item.id}"
              title="Reroll ${esc(slotLabel ?? item.slot)} for this build"
              aria-label="Reroll ${esc(slotLabel ?? item.slot)}"
            >${svgIcon(ICONS.reroll)}</button>
          </div>
        </div>
        <div class="item-meta-line">
          <span>iLvl ${item.itemLevel}</span>
          ${item.quality ? `<span>+${item.quality}%</span>` : ''}
          ${item.sockets ? `<span>${esc(item.sockets)}</span>` : ''}
        </div>
        ${item.implicits.length ? `<div class="item-implicits">${item.implicits.map(esc).join('<br>')}</div>` : ''}
        <div class="item-mods">
          ${item.explicits.map((line) =>
            line.endsWith('(crafted)')
              ? `<div class="item-crafted">${esc(line)}</div>`
              : `<div>${esc(line)}</div>`,
          ).join('')}
        </div>
      </div>
    `;
  }

  function renderGear(b: GeneratedBuild) {
    const itemById = new Map(b.gear.items.map((it) => [it.id, it]));
    const slotItem = (slot: string) => {
      const id = b.gear.slotMap[slot];
      return id ? itemById.get(id) : undefined;
    };
    const renderSlot = (slot: string, areaClass: string, emptyNote?: string) => {
      const it = slotItem(slot);
      if (it) {
        return `<div class="gear-slot ${areaClass}">${renderGearCard(it, slot)}</div>`;
      }
      return `
        <div class="gear-slot ${areaClass}">
          <div class="item-card gear-item-card gear-slot-empty">
            <div class="gear-slot-tag">${esc(slot)}</div>
            <div class="gear-empty-note">${esc(emptyNote ?? 'Empty')}</div>
          </div>
        </div>
      `;
    };

    const flasks = ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5']
      .map((slot) => slotItem(slot))
      .filter((it): it is NonNullable<typeof it> => Boolean(it));
    const jewels = b.gear.items.filter((it) => it.jewelNodeId !== undefined);
    const clusterJewels = jewels.filter((j) => j.base.subType === 'Cluster');
    const baseJewels = jewels.filter((j) => j.base.subType !== 'Cluster');
    const abyssJewels = b.gear.items.filter((it) => it.abyssalParentSlot !== undefined);

    document.getElementById('view-gear')!.innerHTML = `
      <div class="gear-layout">
        <div class="bento-card gear-equipment-panel">
          <div class="card-head gear-section-head">
            <div>
              <h2>Equipment</h2>
              <p class="card-sub">${esc(b.archetype.weaponSetup.replace(/_/g, ' '))} · ${esc(b.archetype.defenseStyle)} profile</p>
            </div>
          </div>

          <div class="gear-paperdoll">
            ${renderSlot('Weapon 1', 'slot-weapon1')}
            ${renderSlot('Helmet', 'slot-helmet')}
            ${renderSlot('Weapon 2', 'slot-weapon2', 'Occupied by 2H Weapon')}
            ${renderSlot('Body Armour', 'slot-body')}
            ${renderSlot('Amulet', 'slot-amulet')}
            ${renderSlot('Ring 1', 'slot-ring1')}
            ${renderSlot('Ring 2', 'slot-ring2')}
            ${renderSlot('Gloves', 'slot-gloves')}
            ${renderSlot('Belt', 'slot-belt')}
            ${renderSlot('Boots', 'slot-boots')}
          </div>

          <div class="gear-flasks">
            ${flasks.map((f) => renderGearCard(f, f.slot)).join('')}
          </div>
        </div>

        ${clusterJewels.length > 0 || abyssJewels.length > 0 || baseJewels.length > 0 ? `
          <div class="bento-card gear-jewels-panel">
            ${clusterJewels.length > 0 ? `
              <div class="gear-jewel-group">
                <div class="card-head gear-section-head">
                  <div>
                    <h3>Cluster Jewels</h3>
                    <p class="card-sub">${clusterJewels.length} cluster jewel${clusterJewels.length === 1 ? '' : 's'} socketed in passive tree</p>
                  </div>
                </div>
                <div class="gear-jewels-grid">
                  ${clusterJewels.map((j) => renderGearCard(j, `Cluster #${j.jewelNodeId}`)).join('')}
                </div>
              </div>
            ` : ''}
            ${abyssJewels.length > 0 ? `
              <div class="gear-jewel-group">
                <div class="card-head gear-section-head">
                  <div>
                    <h3>Abyss Jewels</h3>
                    <p class="card-sub">${abyssJewels.length} abyss jewel${abyssJewels.length === 1 ? '' : 's'} socketed in gear</p>
                  </div>
                </div>
                <div class="gear-jewels-grid">
                  ${abyssJewels.map((j) => renderGearCard(j, `${j.abyssalParentSlot} · Abyssal #${j.abyssalSocketIndex}`)).join('')}
                </div>
              </div>
            ` : ''}
            ${baseJewels.length > 0 ? `
              <div class="gear-jewel-group">
                <div class="card-head gear-section-head">
                  <div>
                    <h3>Base Jewels</h3>
                    <p class="card-sub">${baseJewels.length} jewel socket${baseJewels.length === 1 ? '' : 's'} allocated</p>
                  </div>
                </div>
                <div class="gear-jewels-grid">
                  ${baseJewels.map((j) => renderGearCard(j, `Socket #${j.jewelNodeId}`)).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderExport(b: GeneratedBuild) {
    document.getElementById('view-export')!.innerHTML = `
      <div class="bento-card" style="display:flex;flex-direction:column;gap:12px;">
        <div class="card-head" style="margin-bottom:0;">
          <div>
            <h2>Path of Building Import Code</h2>
            <p class="card-sub">In Path of Building Community: Import/Export Build → Import from Pastebin / Code</p>
          </div>
          <button type="button" class="btn btn-cta" id="copy-code-tab-btn" title="Copy Code" aria-label="Copy Code"><span class="btn-icon-slot">${svgIcon(ICONS.copy, 'btn-icon')}</span><span class="btn-label">Copy Code</span></button>
        </div>
        <textarea class="code-box" readonly id="pob-code-area">${esc(b.pobCode)}</textarea>
        <div class="card-head" style="margin:6px 0 0;">
          <h3>Raw PoB XML Preview</h3>
        </div>
        <textarea class="code-box" style="min-height:280px;" readonly>${esc(b.xml)}</textarea>
      </div>
    `;
    document.getElementById('copy-code-tab-btn')!.addEventListener('click', async (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      await navigator.clipboard.writeText(b.pobCode);
      setBtnIconAndLabel(btn, ICONS.check, 'Copied!');
      setTimeout(() => { setBtnIconAndLabel(btn, ICONS.copy, 'Copy Code'); }, 1500);
    });
  }

  function formatSavedDate(iso: string): string {
    try {
      return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return iso;
    }
  }

  function renderSavedBuilds() {
    const viewSavedEl = document.getElementById('view-saved')!;
    const activeSig = activeGame === 'poe2'
      ? buildPoe2OptionsSignature(poe2Options)
      : buildOptionsSignature(options);
    viewSavedEl.innerHTML = `
      <div class="bento-card">
        <div class="card-head" style="margin-bottom:0;">
          <div>
            <h2>Saved Builds</h2>
            <p class="card-sub">${savedBuilds.length} saved in browser localStorage · deterministic by seed &amp; knobs</p>
          </div>
          <div class="saved-header-actions">
            <button type="button" class="btn btn-cta" id="saved-tab-save-btn"><span class="btn-icon-slot">${svgIcon(ICONS.bookmark, 'btn-icon')}</span><span class="btn-label">Save Current Build</span></button>
            ${savedBuilds.length ? `<button type="button" class="btn saved-compact-btn" id="saved-clear-all-btn" title="Clear All" aria-label="Clear All"><span class="btn-icon-slot">${svgIcon(ICONS.trash, 'btn-icon')}</span><span class="btn-label">Clear All</span></button>` : ''}
          </div>
        </div>
      </div>
      ${savedBuilds.length === 0
        ? `
          <div class="bento-card saved-empty">
            <h3>No builds saved yet</h3>
            <p class="card-sub">Click <strong>Save Build</strong> in the top bar (or <strong>Save Current Build</strong> above) to bookmark a build locally so you can reload it anytime.</p>
          </div>
        `
        : `
          <div class="saved-grid">
            ${savedBuilds.map((entry) => {
              const s = entry.summary;
              const isPoe2Entry = entry.game === 'poe2';
              const o = isPoe2Entry && entry.poe2Options ? entry.poe2Options : entry.options;
              const rerollCount = isPoe2Entry ? (entry.poe2Rerolls?.length ?? 0) : (entry.rerolls?.length ?? 0);
              const isCurrent = entry.id === activeSig;
              const isEditing = editingSavedId === entry.id;
              return `
                <div class="bento-card saved-card ${isCurrent ? 'is-active' : ''}" data-saved-id="${esc(entry.id)}">
                  <div class="card-head" style="margin-bottom:8px;">
                    <div style="min-width:0;flex:1;">
                      ${isEditing
                        ? `<div class="saved-rename-row">
                            <input type="text" class="saved-rename-input" value="${esc(entry.name)}" data-rename-input="${esc(entry.id)}" aria-label="Build name" />
                            <button type="button" class="btn btn-sm btn-cta" data-saved-action="save-rename" data-id="${esc(entry.id)}">Save</button>
                            <button type="button" class="btn btn-sm" data-saved-action="cancel-rename" data-id="${esc(entry.id)}">Cancel</button>
                          </div>`
                        : `<h3 class="saved-title">${esc(entry.name)}${isCurrent ? ' <span class="badge">Active</span>' : ''}</h3>`}
                      <p class="card-sub">${esc(s.className)} (${esc(s.ascendancyName)}) · ${esc(s.mainSkill)} · Lv ${o.level}${rerollCount ? ` · ${rerollCount} reroll${rerollCount === 1 ? '' : 's'}` : ''}</p>
                    </div>
                  </div>
                  <div class="badges" style="margin-bottom:10px;">
                    <span class="badge ${isPoe2Entry ? 'badge-poe2' : ''}">${isPoe2Entry ? 'PoE 2' : 'PoE 1'} · ${esc(entry.treeVersion.replace('_', '.'))}</span>
                    <span class="badge ${o.leagueMode === 'hardcore' ? 'badge-hc' : 'badge-sc'}">${esc(o.leagueMode)}</span>
                    <span class="badge ${o.economy === 'ssf' ? 'badge-ssf' : 'badge-trade'}">${esc(o.economy)}</span>
                    <span class="badge">${esc(s.damageStyle)}</span>
                    <span class="badge">${esc(s.defenseStyle)}</span>
                  </div>
                  <div class="saved-stats">
                    <div class="saved-stat"><span>Offense</span><strong>${s.dpsMode === 'Support' ? 'Link Buff' : `${s.totalDps.toLocaleString()} DPS`}</strong></div>
                    <div class="saved-stat"><span>Pool</span><strong>${s.maxLife.toLocaleString()} HP / ${s.maxEs.toLocaleString()} ES</strong></div>
                    <div class="saved-stat"><span>Resists</span><strong>${s.effEleRes}% Ele / ${s.effChaosRes}% Chaos</strong></div>
                    <div class="saved-stat"><span>Seed</span><strong><code>${esc(o.seed)}</code></strong></div>
                  </div>
                  <div class="saved-card-foot">
                    <span class="saved-date">Saved ${esc(formatSavedDate(entry.savedAt))}</span>
                    <div class="saved-actions">
                      <button type="button" class="btn btn-sm btn-cta" data-saved-action="load" data-id="${esc(entry.id)}" title="Load" aria-label="Load build"><span class="btn-icon-slot">${svgIcon(ICONS.play, 'btn-icon')}</span><span class="btn-label">Load</span></button>
                      <button type="button" class="btn btn-sm saved-compact-btn" data-saved-action="rename" data-id="${esc(entry.id)}" title="Rename" aria-label="Rename build"><span class="btn-icon-slot">${svgIcon(ICONS.edit, 'btn-icon')}</span><span class="btn-label">Rename</span></button>
                      <button type="button" class="btn btn-sm saved-compact-btn" data-saved-action="delete" data-id="${esc(entry.id)}" title="Delete" aria-label="Delete build"><span class="btn-icon-slot">${svgIcon(ICONS.trash, 'btn-icon')}</span><span class="btn-label">Delete</span></button>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
    `;
  }

  // Event wiring
  const gemTooltip = document.createElement('div');
  gemTooltip.className = 'gem-tooltip hidden';
  document.body.appendChild(gemTooltip);

  const positionFloatingTip = (anchor: HTMLElement) => {
    gemTooltip.classList.remove('hidden');
    const r = anchor.getBoundingClientRect();
    const tipRect = gemTooltip.getBoundingClientRect();
    const left = Math.min(window.innerWidth - tipRect.width - 12, Math.max(12, r.left));
    const spaceBelow = window.innerHeight - r.bottom;
    const top = spaceBelow >= tipRect.height + 14
      ? r.bottom + 8
      : Math.max(12, r.top - tipRect.height - 8);
    gemTooltip.style.left = `${left}px`;
    gemTooltip.style.top = `${top}px`;
  };

  const showNodeTooltipFor = (el: HTMLElement) => {
    const nodeId = Number(el.dataset.hoverNode);
    if (activeGame === 'poe2') {
      const n = poe2Data?.tree.nodes[String(nodeId)];
      if (!n) return;
      const choice = currentPoe2Build?.tree.attributeChoices[nodeId];
      const kind = n.a ? `${n.a} Ascendancy` : n.t === 'keystone' ? 'Keystone' : n.t === 'jewel' ? 'Jewel Socket' : 'Notable';
      const body = choice
        ? `+5 to ${choice === 'str' ? 'Strength' : choice === 'dex' ? 'Dexterity' : 'Intelligence'}`
        : (n.s?.map(esc).join('<br>') ?? '');
      gemTooltip.innerHTML = `
        <div class="gt-head">
          <span>${esc(n.n)}</span>
          <span class="gt-kind">${esc(kind)}</span>
        </div>
        ${body ? `<div class="gt-desc">${body}</div>` : ''}
      `;
      positionFloatingTip(el);
      return;
    }
    const n = currentBuild?.tree.clusterNodes?.[nodeId] ?? poe1Data?.tree.nodes[nodeId];
    if (!n) return;
    const kind = n.a ? `${n.a} Ascendancy` : n.t === 'keystone' ? 'Keystone' : 'Notable';
    gemTooltip.innerHTML = `
      <div class="gt-head">
        <span>${esc(n.n)}</span>
        <span class="gt-kind">${esc(kind)}</span>
      </div>
      ${n.s?.length ? `<div class="gt-desc">${n.s.map(esc).join('<br>')}</div>` : ''}
    `;
    positionFloatingTip(el);
  };

  const BANDIT_INFO: Record<string, { title: string; desc: string }> = {
    None: { title: 'Kill All Bandits (Eramir)', desc: '+1 Passive Skill Point' },
    Alira: { title: 'Help Alira', desc: '+15% to all Elemental Resistances' },
    Oak: { title: 'Help Oak', desc: '+40 to maximum Life' },
    Kraityn: { title: 'Help Kraityn', desc: '8% increased Movement Speed' },
  };

  const showBanditOrPantheonTip = (el: HTMLElement) => {
    if (el.dataset.hoverBandit) {
      const info = BANDIT_INFO[el.dataset.hoverBandit] ?? BANDIT_INFO.None;
      gemTooltip.innerHTML = `
        <div class="gt-head"><span>${esc(info.title)}</span><span class="gt-kind">Act 2 Bandit</span></div>
        <div class="gt-desc">${esc(info.desc)}</div>
      `;
      positionFloatingTip(el);
      return;
    }
    const gid = el.dataset.hoverPantheon;
    if (gid && poe1Data) {
      const maj = poe1Data.pantheons.major.find((p) => p.id === gid);
      const min = poe1Data.pantheons.minor.find((p) => p.id === gid);
      const god = maj ?? min;
      if (!god) return;
      const kind = maj ? 'Major God' : 'Minor God';
      gemTooltip.innerHTML = `
        <div class="gt-head"><span>Soul of ${esc(god.name)}</span><span class="gt-kind">${kind}</span></div>
        <div class="gt-desc">${god.mods.map(esc).join('<br>')}</div>
      `;
      positionFloatingTip(el);
    }
  };

  const viewDashEl = document.getElementById('view-dashboard')!;
  viewDashEl.addEventListener('mouseover', (e) => {
    const bpTarget = (e.target as HTMLElement).closest<HTMLElement>('[data-hover-bandit], [data-hover-pantheon]');
    if (bpTarget) { showBanditOrPantheonTip(bpTarget); return; }
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-hover-node]');
    if (target) showNodeTooltipFor(target);
  });
  viewDashEl.addEventListener('mouseout', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-hover-node], [data-hover-bandit], [data-hover-pantheon]');
    if (!target) return;
    const related = e.relatedTarget as Node | null;
    if (!related || !target.contains(related)) gemTooltip.classList.add('hidden');
  });
  viewDashEl.addEventListener('focusin', (e) => {
    const bpTarget = (e.target as HTMLElement).closest<HTMLElement>('[data-hover-bandit], [data-hover-pantheon]');
    if (bpTarget) { showBanditOrPantheonTip(bpTarget); return; }
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-hover-node]');
    if (target) showNodeTooltipFor(target);
  });
  viewDashEl.addEventListener('focusout', () => {
    gemTooltip.classList.add('hidden');
  });
  const setCalcsOpen = (open: boolean) => {
    calcsPopoverOpen = open;
    const pop = document.getElementById('calcs-popover');
    const btn = document.getElementById('calcs-popover-btn');
    if (pop) pop.classList.toggle('hidden', !open);
    if (btn) {
      btn.classList.toggle('active', open);
      btn.setAttribute('aria-expanded', String(open));
    }
  };
  viewDashEl.addEventListener('change', async (e) => {
    const p2Cb = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-poe2-calc-key]');
    if (p2Cb && activeGame === 'poe2' && poe2Data && poe2GenMod && currentPoe2Build) {
      const key = p2Cb.dataset.poe2CalcKey as keyof Poe2CalcConfig;
      poe2CalcConfig = { ...poe2CalcConfig, [key]: p2Cb.checked };
      calcsPopoverOpen = true;
      const next = await poe2GenMod.recomputePoe2BuildWithCalcConfig(poe2Data, currentPoe2Build, poe2CalcConfig);
      applyPoe2BuildToUi(next, { preserveScroll: true });
      return;
    }
    if (activeGame !== 'poe1' || !poe1Data) return;
    const cb = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-calc-key]');
    if (!cb || !currentBuild) return;
    const key = cb.dataset.calcKey as keyof CalcConfig;
    if (!(key in DEFAULT_CALC_CONFIG)) return;
    calcConfig = { ...calcConfig, [key]: cb.checked };
    calcsPopoverOpen = true;
    const next = await recomputeBuildWithCalcConfig(poe1Data, currentBuild, calcConfig);
    applyBuildToUi(next, { preserveScroll: true });
  });
  viewDashEl.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('#calcs-close-btn')) {
      setCalcsOpen(false);
      return;
    }
    const calcsBtn = t.closest('#calcs-popover-btn');
    if (calcsBtn) {
      e.stopPropagation();
      setCalcsOpen(!calcsPopoverOpen);
      return;
    }
    const presetBtn = t.closest<HTMLElement>('[data-calc-preset]');
    if (presetBtn) {
      const preset = presetBtn.dataset.calcPreset;
      if (activeGame === 'poe2' && poe2Data && poe2GenMod && poe2StatsMod && currentPoe2Build) {
        poe2CalcConfig = preset === 'unbuffed'
          ? { ...poe2StatsMod.UNBUFFED_POE2_CALC_CONFIG }
          : preset === 'burst'
            ? { ...poe2StatsMod.FULL_BURST_POE2_CALC_CONFIG }
            : { ...poe2StatsMod.DEFAULT_POE2_CALC_CONFIG };
        calcsPopoverOpen = true;
        const next = await poe2GenMod.recomputePoe2BuildWithCalcConfig(poe2Data, currentPoe2Build, poe2CalcConfig);
        applyPoe2BuildToUi(next, { preserveScroll: true });
        return;
      }
      if (currentBuild && poe1Data) {
        calcConfig = preset === 'unbuffed'
          ? { ...UNBUFFED_CALC_CONFIG }
          : preset === 'burst'
            ? { ...FULL_BURST_CALC_CONFIG }
            : { ...DEFAULT_CALC_CONFIG };
        calcsPopoverOpen = true;
        const next = await recomputeBuildWithCalcConfig(poe1Data, currentBuild, calcConfig);
        applyBuildToUi(next, { preserveScroll: true });
        return;
      }
    }
  });
  document.addEventListener('click', (e) => {
    if (!calcsPopoverOpen) return;
    const t = e.target as HTMLElement;
    if (t.closest('.calcs-popover-anchor')) return;
    setCalcsOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (calcsPopoverOpen) setCalcsOpen(false);
      if (drawerOpen) setDrawerOpen(false);
    }
  });

  const openPoe2Wiki = (title: string) => {
    const slug = title.trim().replace(/\s+/g, '_');
    openWikiInNewTab(`https://www.poe2wiki.net/wiki/${encodeURI(slug)}`);
  };

  const showGemTooltipFor = (row: HTMLElement) => {
    const gIdx = Number(row.dataset.grp);
    const idx = Number(row.dataset.gem);
    if (activeGame === 'poe2') {
      const gi = currentPoe2Build?.skills.groups[gIdx]?.gems[idx];
      if (!gi) return;
      const tagLine = gi.gem.tagString || formatGemTags(gi.gem.tags);
      const kind = gi.gem.support ? 'Support' : (gi.gem.gemType ?? 'Active');
      gemTooltip.innerHTML = `
        <div class="gt-head">
          <span><i class="gem-dot gem-c${gi.gem.color}"></i>${esc(gi.gem.name)}</span>
          <span class="gt-kind">${esc(kind)} · Lv ${gi.level}/${gi.quality}%</span>
        </div>
        ${gi.gem.spiritCost ? `<div class="gt-tags">Spirit Reservation: ${gi.gem.spiritCost}</div>` : ''}
        ${tagLine ? `<div class="gt-tags">${esc(tagLine)}</div>` : ''}
        ${gi.gem.description ? `<div class="gt-desc">${esc(gi.gem.description)}</div>` : ''}
      `;
      positionFloatingTip(row);
      return;
    }
    if (!currentBuild) return;
    const gi = currentBuild.skills.groups[gIdx]?.gems[idx];
    if (!gi) return;
    const tagLine = formatGemTags(gi.gem.tags);
    const kind = gi.gem.support ? 'Support' : 'Active';
    gemTooltip.innerHTML = `
      <div class="gt-head">
        <span><i class="gem-dot gem-c${gi.gem.color}"></i>${esc(gi.gem.name)}</span>
        <span class="gt-kind">${kind} · Lv ${gi.level}/${gi.quality}%</span>
      </div>
      ${tagLine ? `<div class="gt-tags">${esc(tagLine)}</div>` : ''}
      ${gi.gem.description ? `<div class="gt-desc">${esc(gi.gem.description)}</div>` : ''}
    `;
    positionFloatingTip(row);
  };

  const viewSkillsEl = document.getElementById('view-skills')!;
  viewSkillsEl.addEventListener('mouseover', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.gem-row-hover');
    if (row) showGemTooltipFor(row);
  });
  viewSkillsEl.addEventListener('mouseout', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.gem-row-hover');
    if (!row) return;
    const related = e.relatedTarget as Node | null;
    if (!related || !row.contains(related)) gemTooltip.classList.add('hidden');
  });
  viewSkillsEl.addEventListener('focusin', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.gem-row-hover');
    if (row) showGemTooltipFor(row);
  });
  viewSkillsEl.addEventListener('focusout', () => {
    gemTooltip.classList.add('hidden');
  });
  viewSkillsEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const targetEl = e.target as HTMLElement;
    if (targetEl.closest('button[data-reroll-grp]')) return;
    const row = targetEl.closest<HTMLElement>('.gem-row[data-grp][data-gem]');
    if (!row) return;
    if (activeGame === 'poe2') {
      const gi = currentPoe2Build?.skills.groups[Number(row.dataset.grp)]?.gems[Number(row.dataset.gem)];
      if (gi) openPoe2Wiki(gi.gem.name);
      return;
    }
    if (!currentBuild) return;
    const gi = currentBuild.skills.groups[Number(row.dataset.grp)]?.gems[Number(row.dataset.gem)];
    if (gi) openWikiInNewTab(getPoeWikiGemUrl(gi.gem));
  });
  viewSkillsEl.addEventListener('click', async (e) => {
    if (activeGame === 'poe2') {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-reroll-grp]');
      if (btn) {
        if (btn.disabled || !currentPoe2Build || !poe2Data || !poe2GenMod) return;
        e.stopPropagation();
        gemTooltip.classList.add('hidden');
        const gIdx = Number(btn.dataset.rerollGrp);
        const gemIdx = Number(btn.dataset.rerollGem);
        if (!Number.isFinite(gIdx) || !Number.isFinite(gemIdx)) return;
        const key = `${gIdx}:${gemIdx}`;
        const nextCount = (poe2SupportRerollCounts.get(key) ?? 0) + 1;
        poe2SupportRerollCounts.set(key, nextCount);
        btn.disabled = true;
        try {
          const next = await poe2GenMod.rerollPoe2BuildSupportGem(
            poe2Data,
            currentPoe2Build,
            gIdx,
            gemIdx,
            `${currentPoe2Build.options.seed}|poe2-sup-${gIdx}-${gemIdx}|reroll-${nextCount}`,
            poe2CalcConfig,
          );
          applyPoe2BuildToUi(next, { preserveScroll: true });
        } finally {
          btn.disabled = false;
        }
        return;
      }
      if (window.getSelection()?.toString() || !currentPoe2Build) return;
      const row = (e.target as HTMLElement).closest<HTMLElement>('.gem-row[data-grp][data-gem]');
      if (!row) return;
      const gi = currentPoe2Build.skills.groups[Number(row.dataset.grp)]?.gems[Number(row.dataset.gem)];
      if (gi) openPoe2Wiki(gi.gem.name);
      return;
    }
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-reroll-grp]');
    if (btn) {
      if (btn.disabled || !currentBuild) return;
      e.stopPropagation();
      gemTooltip.classList.add('hidden');
      const gIdx = Number(btn.dataset.rerollGrp);
      const gemIdx = Number(btn.dataset.rerollGem);
      if (!Number.isFinite(gIdx) || !Number.isFinite(gemIdx)) return;
      const key = `${gIdx}:${gemIdx}`;
      const nextCount = (supportRerollCounts.get(key) ?? 0) + 1;
      supportRerollCounts.set(key, nextCount);
      btn.disabled = true;
      try {
        if (!poe1Data) return;
        const next = await rerollBuildSupportGem(
          poe1Data,
          currentBuild,
          gIdx,
          gemIdx,
          `${currentBuild.archetype.options.seed}|sup-${gIdx}-${gemIdx}|reroll-${nextCount}`,
          calcConfig,
        );
        applyBuildToUi(next, { preserveScroll: true });
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (window.getSelection()?.toString() || !currentBuild) return;
    const row = (e.target as HTMLElement).closest<HTMLElement>('.gem-row[data-grp][data-gem]');
    if (!row) return;
    const gi = currentBuild.skills.groups[Number(row.dataset.grp)]?.gems[Number(row.dataset.gem)];
    if (gi) openWikiInNewTab(getPoeWikiGemUrl(gi.gem));
  });

  document.getElementById('tree-side')!.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    const rerollBtn = target.closest<HTMLButtonElement>('[data-reroll-tree]');
    if (rerollBtn) {
      await handleRerollTree(rerollBtn);
      return;
    }
    const btn = target.closest<HTMLElement>('[data-node-id]');
    if (!btn) return;
    const nodeId = Number(btn.dataset.nodeId);
    document.querySelectorAll('#tree-side [data-node-id].is-focused').forEach((el) => el.classList.remove('is-focused'));
    btn.classList.add('is-focused');
    treeCanvas?.focusNode(nodeId);
  });

  const bindViewNav = (el: Element | null) => {
    el?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-view]') as HTMLElement | null;
      if (!btn) return;
      switchView(btn.dataset.view as NavView);
    });
  };
  bindViewNav(document.getElementById('workspace-nav'));
  bindViewNav(document.getElementById('mobile-bottom-nav'));

  mobileMenuBtn.addEventListener('click', () => setDrawerOpen(!drawerOpen));
  drawerBackdrop.addEventListener('click', () => setDrawerOpen(false));
  drawerCloseBtn.addEventListener('click', () => setDrawerOpen(false));

  document.getElementById('collapse-btn')!.addEventListener('click', () => {
    layoutEl.classList.toggle('sidebar-collapsed');
    if (activeView === 'tree') {
      setTimeout(() => treeCanvas?.resize(), 220);
    }
  });

  document.getElementById('theme-switch')!.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-theme-pref]') as HTMLElement | null;
    if (!btn) return;
    applyTheme(btn.dataset.themePref as ThemePref);
  });

  function saveCurrentBuild() {
    let res: { entries: SavedBuildEntry[]; saved: SavedBuildEntry; updated: boolean };
    if (activeGame === 'poe2') {
      if (!currentPoe2Build || !poe2Data) return;
      res = savePoe2BuildToStorage(currentPoe2Build, poe2Data.tree.version);
    } else {
      if (!currentBuild || !poe1Data) return;
      res = saveBuildToStorage(currentBuild, poe1Data.tree.version);
    }
    savedBuilds = res.entries;
    updateSavedUiState();
    renderSavedBuilds();
    if (saveFlashTimer !== null) window.clearTimeout(saveFlashTimer);
    setBtnIconAndLabel(saveBuildBtn, ICONS.check, res.updated ? 'Updated!' : 'Saved!');
    saveFlashTimer = window.setTimeout(() => {
      saveFlashTimer = null;
      updateSavedUiState();
    }, 1200);
  }

  saveBuildBtn.addEventListener('click', saveCurrentBuild);

  const viewSavedEl = document.getElementById('view-saved')!;
  viewSavedEl.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('#saved-tab-save-btn')) {
      saveCurrentBuild();
      return;
    }
    if (target.closest('#saved-clear-all-btn')) {
      savedBuilds = clearSavedBuilds();
      editingSavedId = null;
      updateSavedUiState();
      renderSavedBuilds();
      return;
    }
    const actionBtn = target.closest<HTMLElement>('[data-saved-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.savedAction;
    const id = actionBtn.dataset.id ?? '';
    if (action === 'load') {
      const found = savedBuilds.find((entry) => entry.id === id);
      if (!found) return;
      if (found.game === 'poe2' && found.poe2Options) {
        const { data: p2Data, gen } = await ensurePoe2Loaded();
        Object.assign(poe2Options, {
          ...found.poe2Options,
          targets: found.poe2Options.targets ? { ...found.poe2Options.targets } : undefined,
        });
        activeGame = 'poe2';
        try { localStorage.setItem(GAME_STORAGE_KEY, 'poe2'); } catch { /* ignore */ }
        restorePoe2RerollCounters(found.poe2Rerolls ?? []);
        syncGameChrome();
        treeCanvas?.setTreeData(p2Data.tree);
        const reloaded = await gen.replayPoe2BuildRerolls(p2Data, poe2Options, found.poe2Rerolls, poe2CalcConfig);
        applyPoe2BuildToUi(reloaded, { syncSaved: true });
        switchView('dashboard');
        return;
      }
      const p1Data = await ensurePoe1Loaded();
      activeGame = 'poe1';
      try { localStorage.setItem(GAME_STORAGE_KEY, 'poe1'); } catch { /* ignore */ }
      syncControlsFromOptions(found.options);
      seedInput.value = found.options.seed;
      restoreRerollCounters(found.rerolls ?? []);
      syncGameChrome();
      treeCanvas?.setTreeData(p1Data.tree);
      const reloaded = await replayBuildRerolls(p1Data, found.options, found.rerolls, calcConfig);
      applyBuildToUi(reloaded, { syncSaved: true });
      switchView('dashboard');
    } else if (action === 'delete') {
      savedBuilds = deleteSavedBuild(id);
      if (editingSavedId === id) editingSavedId = null;
      updateSavedUiState();
      renderSavedBuilds();
    } else if (action === 'rename') {
      editingSavedId = id;
      renderSavedBuilds();
      const inp = viewSavedEl.querySelector<HTMLInputElement>(`input[data-rename-input="${CSS.escape(id)}"]`);
      inp?.focus();
      inp?.select();
    } else if (action === 'cancel-rename') {
      editingSavedId = null;
      renderSavedBuilds();
    } else if (action === 'save-rename') {
      const inp = viewSavedEl.querySelector<HTMLInputElement>(`input[data-rename-input="${CSS.escape(id)}"]`);
      if (inp) savedBuilds = renameSavedBuild(id, inp.value);
      editingSavedId = null;
      renderSavedBuilds();
    }
  });
  viewSavedEl.addEventListener('keydown', (e) => {
    const inp = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-rename-input]');
    if (!inp) return;
    if (e.key === 'Enter') {
      const id = inp.dataset.renameInput ?? '';
      savedBuilds = renameSavedBuild(id, inp.value);
      editingSavedId = null;
      renderSavedBuilds();
    } else if (e.key === 'Escape') {
      editingSavedId = null;
      renderSavedBuilds();
    }
  });

  let copyPobTimer: number | null = null;
  copyPobBtn.addEventListener('click', async (e) => {
    const code = activeGame === 'poe2' ? currentPoe2Build?.pobCode : currentBuild?.pobCode;
    if (!code) return;
    const btn = e.currentTarget as HTMLButtonElement;
    await navigator.clipboard.writeText(code);
    if (copyPobTimer !== null) window.clearTimeout(copyPobTimer);
    setBtnIconAndLabel(btn, ICONS.check, 'Copied!', 'Copied');
    btn.classList.add('is-copied');
    copyPobTimer = window.setTimeout(() => {
      copyPobTimer = null;
      const label = activeGame === 'poe2' ? 'Copy PoB2 Code' : 'Copy PoB Code';
      const short = activeGame === 'poe2' ? 'PoB2' : 'PoB';
      setBtnIconAndLabel(btn, ICONS.copy, label, short);
      btn.classList.remove('is-copied');
    }, 1500);
  });

  document.getElementById('download-xml-btn')!.addEventListener('click', () => {
    const xml = activeGame === 'poe2' ? currentPoe2Build?.xml : currentBuild?.xml;
    if (!xml) return;
    const filename = activeGame === 'poe2' && currentPoe2Build
      ? `poe2-${currentPoe2Build.ascendancy.name.toLowerCase().replace(/\s+/g, '-')}-${currentPoe2Build.options.seed}.xml`
      : `${currentBuild!.archetype.ascendancy.name.toLowerCase()}-${currentBuild!.archetype.options.seed}.xml`;
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('view-gear')!.addEventListener('click', async (e) => {
    if (activeGame === 'poe2') {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-reroll-item]');
      if (btn) {
        if (!currentPoe2Build || !poe2Data || !poe2GenMod) return;
        const itemId = Number(btn.dataset.rerollItem);
        if (!Number.isFinite(itemId)) return;
        const nextCount = (poe2ItemRerollCounts.get(itemId) ?? 0) + 1;
        poe2ItemRerollCounts.set(itemId, nextCount);
        btn.disabled = true;
        try {
          const next = await poe2GenMod.rerollPoe2BuildItem(
            poe2Data,
            currentPoe2Build,
            itemId,
            `${currentPoe2Build.options.seed}|poe2-item-${itemId}|reroll-${nextCount}`,
            poe2CalcConfig,
          );
          applyPoe2BuildToUi(next, { preserveScroll: true });
        } finally {
          btn.disabled = false;
        }
        return;
      }
      if (window.getSelection()?.toString() || !currentPoe2Build) return;
      const card = (e.target as HTMLElement).closest<HTMLElement>('.gear-item-card[data-item-id]');
      if (!card) return;
      const item = currentPoe2Build.gear.items.find((it) => it.id === Number(card.dataset.itemId));
      if (item) openPoe2Wiki(item.rarity === 'UNIQUE' ? item.name : item.baseName);
      return;
    }
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-reroll-item]');
    if (btn) {
      if (!currentBuild || !poe1Data) return;
      const itemId = Number(btn.dataset.rerollItem);
      if (!Number.isFinite(itemId)) return;
      const nextCount = (itemRerollCounts.get(itemId) ?? 0) + 1;
      itemRerollCounts.set(itemId, nextCount);
      btn.disabled = true;
      try {
        const next = await rerollBuildItem(
          poe1Data,
          currentBuild,
          itemId,
          `${currentBuild.archetype.options.seed}|item-${itemId}|reroll-${nextCount}`,
          calcConfig,
        );
        applyBuildToUi(next, { preserveScroll: true });
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (window.getSelection()?.toString() || !currentBuild) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('.gear-item-card[data-item-id]');
    if (!card) return;
    const item = currentBuild.gear.items.find((it) => it.id === Number(card.dataset.itemId));
    if (item) openWikiInNewTab(getPoeWikiItemUrl(item));
  });

  document.getElementById('game-switch')!.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-game]');
    if (!btn) return;
    const nextGame = btn.dataset.game as GameId;
    if (nextGame === 'poe1' || nextGame === 'poe2') {
      void switchGame(nextGame);
    }
  });

  document.getElementById('league-seg')!.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button');
    if (!btn) return;
    const mode = btn.dataset.mode as LeagueMode;
    if (activeGame === 'poe2') poe2Options.leagueMode = mode as Poe2LeagueMode;
    else options.leagueMode = mode;
    document.querySelectorAll('#league-seg button').forEach((b) => b.classList.toggle('active', b === btn));
    updateKnobSummary();
  });

  document.getElementById('eco-seg')!.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button');
    if (!btn) return;
    const eco = btn.dataset.eco as EconomyMode;
    if (activeGame === 'poe2') poe2Options.economy = eco as Poe2EconomyMode;
    else options.economy = eco;
    document.querySelectorAll('#eco-seg button').forEach((b) => b.classList.toggle('active', b === btn));
    updateKnobSummary();
  });

  classSel.addEventListener('change', () => {
    const nextClass = classSel.value === 'random' ? 'random' : Number(classSel.value);
    if (activeGame === 'poe2') {
      poe2Options.classId = nextClass;
      poe2Options.ascendancyIndex = 'random';
    } else {
      options.classId = nextClass;
      options.ascendancyIndex = 'random';
    }
    syncAscDropdown();
    updateKnobSummary();
  });

  ascSel.addEventListener('change', () => {
    const nextAsc = ascSel.value === 'random' ? 'random' : Number(ascSel.value);
    if (activeGame === 'poe2') poe2Options.ascendancyIndex = nextAsc;
    else options.ascendancyIndex = nextAsc;
    updateKnobSummary();
  });

  styleSel.addEventListener('change', () => {
    if (activeGame === 'poe2') poe2Options.damageStyle = styleSel.value as Poe2DamageStyle | 'random';
    else options.damageStyle = styleSel.value as DamageStyle | 'random';
    updateKnobSummary();
  });

  defSel.addEventListener('change', () => {
    if (activeGame === 'poe2') poe2Options.defenseStyle = defSel.value as Poe2DefenseStyle | 'random';
    else options.defenseStyle = defSel.value as DefenseStyle | 'random';
    updateKnobSummary();
  });

  levelRange.addEventListener('input', () => {
    levelVal.textContent = levelRange.value;
    if (activeGame === 'poe2') poe2Options.level = Number(levelRange.value);
    else options.level = Number(levelRange.value);
    updateKnobSummary();
  });

  addTargetBtn.addEventListener('click', () => {
    renderTargetPickerOptions();
    targetPickerRow.hidden = false;
    targetStatPicker.value = '';
    targetStatPicker.focus();
  });

  cancelTargetPickerBtn.addEventListener('click', () => {
    targetPickerRow.hidden = true;
  });

  targetStatPicker.addEventListener('change', () => {
    const key = targetStatPicker.value as TargetStatKey;
    if (key) addTargetStat(key);
  });

  targetRowsEl.addEventListener('input', (e) => {
    const inp = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-target-key]');
    if (!inp) return;
    commitTargetInput(inp.dataset.targetKey as TargetStatKey, inp.value);
    updateKnobSummary();
  });

  targetRowsEl.addEventListener('change', (e) => {
    const inp = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-target-key]');
    if (!inp) return;
    commitTargetInput(inp.dataset.targetKey as TargetStatKey, inp.value);
    updateKnobSummary();
  });

  targetRowsEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-remove-target]');
    if (!btn) return;
    removeTargetStat(btn.dataset.removeTarget as TargetStatKey);
  });

  clearTargetsBtn.addEventListener('click', () => {
    if (activeGame === 'poe2') {
      activePoe2TargetKeys = [];
      poe2Options.targets = undefined;
    } else {
      activeTargetKeys = [];
      options.targets = undefined;
    }
    targetPickerRow.hidden = true;
    renderTargetRows();
    updateKnobSummary();
  });

  const applySeed = () => {
    commitAllTargetInputs();
    if (activeGame === 'poe2') {
      poe2Options.seed = seedInput.value.trim() || randomSeed();
      void regeneratePoe2();
    } else {
      options.seed = seedInput.value.trim() || randomSeed();
      void regenerate();
    }
  };

  document.getElementById('apply-seed-btn')!.addEventListener('click', applySeed);

  seedInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applySeed();
  });

  const triggerReroll = () => {
    commitAllTargetInputs();
    if (activeGame === 'poe2') {
      poe2Options.seed = randomSeed();
      setDrawerOpen(false);
      void regeneratePoe2();
    } else {
      options.seed = randomSeed();
      setDrawerOpen(false);
      void regenerate();
    }
  };
  document.getElementById('reroll-btn')!.addEventListener('click', triggerReroll);
  mobileRerollBtn.addEventListener('click', triggerReroll);

  syncTargetControls();
  syncGameChrome();
  await regenerate();
}

void main();
