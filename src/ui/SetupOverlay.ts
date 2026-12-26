import { loadPracticeSeed } from '../storage/PracticeSeed';
import { UNIT_START_HP } from '../sim/game/Types';
import { GUN_GAME_HINT, GUN_GAME_HP } from '../sim/game/GunGame';
import { practiceConfig } from '../sim/game/Practice';
import { withAppBasePath } from '../net/LibraryApi';
import type { AmmoRules } from '../sim/game/Rules';
import { RulesControl } from './RulesControl';
import { getMiniFlagDataUrl } from '../render/FlagCanvas';
import { cleanSkins, type SkinId, type SkinProgress } from '../sim/game/Skins';
import { loadSkinProgress } from '../storage/SkinProgress';
import { buildSkinSelect } from './SkinSelect';
import { ballNames, customNationId, getNationDef, MAX_BALL_NAME_LEN, registerCustomNations, registeredCustomNations, ROSTER } from '../sim/game/Roster';
import { EXTRA_TEAM_NATIONS, MIN_BALLS_PER_TEAM, capTeamRoster, teamSizeCap } from '../sim/game/TeamRules';
import { CROWDED_SMALL_MAP_BALLS, GRAVE_LABELS, LOSER_LABELS, VICTORY_LABELS } from './teamIdentityLabels';
import {
  DEFAULT_ISLAND_PRESET,
  GRAVE_STYLES,
  LOSER_SOUNDS,
  getBoardPreset,
  TEAM_COLORS,
  VICTORY_SOUNDS,
  type BiomeId,
  type CountryMapConfig,
  type CountryMapId,
  type CustomCountry,
  type CpuDifficulty,
  type FortTemplateId,
  type GameMode,
  type IslandPreset,
  type LoserSoundId,
  type MapSizeId,
  type MatchConfig,
  type NationShape,
  type ResolvedCountryMap,
  SEA_LABELS,
  type SeaDepth,
  INSIDE_MAP_HINT,
  STRIP_STYLE_LABELS,
  type StripStyleChoice,
  type SuperWeaponMode,
  type TeamConfig,
  type VictorySoundId,
} from '../sim/game/Types';
import { countryMapKey, resolveCountryMap } from '../sim/voxel/CountryShapes';
import { mapFitsMode, resolveDefaultStorage, type CustomMapMeta, type StorageLike } from '../storage/CustomMapStore';
import { loadSetup, saveSetup, type SavedSetup } from '../storage/SetupPrefs';
import type { LibraryItem } from '../net/LibraryApi';
import { assetUrl, type SavedTeam } from '../net/TeamLibraryFormat';
import { newTeamId } from '../storage/TeamLibrary';
import { MapSelectorControl, type MapSelectionChange } from './MapSelectorControl';
import type { CountryEntry } from '../storage/CountryLibrary';
import type { CountryPreview } from '../render/CountryPreview';
import { buildCountryEditor } from './CountryEditor';
import { buildTeamLibraryMenu } from './TeamLibraryMenu';
import { buildLandTexturesControl, type LandTexturesDeps } from './LandTexturesControl';
import { buildTeamMediaControls, type TeamMediaDeps } from './TeamMediaControls';

export interface PreviewParams {
  seed: string;
  preset: IslandPreset;
  biome: BiomeId;
  mapSize: MapSizeId;
  gameMode: GameMode;
  fortTemplate: FortTemplateId;
  teamCount: number;
  /** Side View only. */
  stripStyle?: StripStyleChoice;
  ropeAnchors?: boolean;
  sea?: SeaDepth;
  countryMap?: CountryMapConfig;
  resolvedCountryMap?: ResolvedCountryMap;
}

export interface SetupOverlayCallbacks {
  onPreviewChange: (params: PreviewParams) => void;
  /** What the player has unlocked; the saved progress when left out. */
  skinProgress?: () => SkinProgress;
  onStartMatch: (config: MatchConfig) => void;
  onOpenEditor?: () => void;
  onOpenMultiplayer?: () => void;
  onRejoinRoom?: () => void;
  onSelectCustomMap?: (mapId: string | null) => void;
  onEditCustomMap?: (mapId: string) => void;
  onDeleteCustomMap?: (mapId: string) => void;
  onImportCustomMapFile?: (rawJson: string) => void;
  /** Where Custom Match is remembered; defaults to localStorage. */
  storage?: StorageLike | null;
  onPreviewTeamSound?: (
    kind: 'victory' | 'loser',
    id: VictorySoundId | LoserSoundId,
    clipUrl?: string,
  ) => void;
  teamLibrary?: {
    online(): boolean;
    list(): LibraryItem<SavedTeam>[];
    save(team: SavedTeam, id?: string): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
    remove(id: string): Promise<{ ok: true } | { ok: false; error: string }>;
  };
  media?: Omit<TeamMediaDeps, 'onChange' | 'jobs'>;
  /** The player's own land textures; the control is left out without it. */
  landTextures?: LandTexturesDeps;
  /** Makes the editor's 3D preview; null when WebGL is unavailable. */
  createCountryPreview?: () => CountryPreview | null;
  countryLibrary?: {
    online(): boolean;
    list(): CountryEntry[];
    save(c: CustomCountry): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
    remove(id: string): Promise<{ ok: boolean }>;
  };
}

function cleanBallNames(t: TeamConfig): string[] {
  const names = (t.ballNames ?? []).map((n) => n.trim().slice(0, MAX_BALL_NAME_LEN));
  while (names.length > 0 && names[names.length - 1] === '') names.pop();
  return names;
}

const SEED_DEBOUNCE_MS = 250;
const CUSTOM_MAP_NOTICE_MS = 4000;
const MIN_TEAMS = 2;
const MAX_TEAMS = 4;
const DEFAULT_CRATE_INTERVAL_TURNS = 2;

const GAME_MODES: ReadonlyArray<{ id: GameMode; label: string }> = [
  { id: 'classic', label: 'Classic Skirmish' },
  { id: 'forts', label: 'Forts Siege' },
  { id: 'side', label: 'Side View' },
];

const STRIP_STYLES = Object.keys(STRIP_STYLE_LABELS) as StripStyleChoice[];
const SEA_DEPTHS = Object.keys(SEA_LABELS) as SeaDepth[];

const FORT_TEMPLATES: ReadonlyArray<{ id: FortTemplateId; label: string }> = [
  { id: 'twin_citadels', label: 'Twin Citadels' },
  { id: 'siege_causeway', label: 'Siege Causeway' },
  { id: 'highland_bastion', label: 'Highland Bastion' },
];
const MAP_SIZE_ORDER: readonly MapSizeId[] = ['small', 'medium', 'large'];

const BIOMES: ReadonlyArray<{ id: BiomeId; label: string }> = [
  { id: 'temperate', label: 'Temperate' },
  { id: 'alpine', label: 'Alpine' },
  { id: 'desert', label: 'Desert' },
  { id: 'volcanic', label: 'Volcanic' },
];

const TURN_TIMERS = [30, 45, 60] as const;
const RETREAT_TIMES = [0, 3, 5, 10] as const;

const SUDDEN_DEATH_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 6, label: '6' },
  { value: 10, label: '10' },
  { value: 15, label: '15' },
  { value: 0, label: 'Off' },
];

const FOG_VISION_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 22, label: 'Tight' },
  { value: 30, label: 'Standard' },
  { value: 40, label: 'Wide' },
];

const SUPER_WEAPON_OPTIONS: ReadonlyArray<{
  value: SuperWeaponMode;
  label: string;
  title: string;
  ariaLabel?: string;
}> = [
  { value: 'crates', label: 'Rare Crates', title: 'Super weapons drop from rare supply crates' },
  { value: 'off', label: 'Off', title: 'Disable super weapons' },
  {
    value: 'sandbox',
    label: 'Sandbox',
    title: 'Start with 1 of each super weapon',
    ariaLabel: 'Sandbox — Start with 1 of each super weapon',
  },
];

const SHAPE_BADGES: Partial<Record<NationShape, string>> = {
  cube: 'CUBE',
  brick: 'BRICK',
  pennant: 'RAWR',
  slab: 'SLAB',
};

const EXTRA_TEAM_TEMPLATES: ReadonlyArray<{ name: string; nations: string[] }> = [
  { name: 'Coalition', nations: [...EXTRA_TEAM_NATIONS[0]] },
  { name: 'Entente', nations: [...EXTRA_TEAM_NATIONS[1]] },
];

const SEED_WORDS = [
  'clay',
  'plunger',
  'island',
  'voxel',
  'bork',
  'fjord',
  'ridge',
  'mesa',
  'kurwa',
  'potassium',
] as const;

function createQuickPlayTeams(): TeamConfig[] {
  return [
    {
      name: 'Allies',
      color: TEAM_COLORS[0],
      isCpu: false,
      cpuDifficulty: 'normal',
      nations: ['poland', 'uk', 'usa', 'israel'],
    },
    {
      name: 'Axis',
      color: TEAM_COLORS[1],
      isCpu: true,
      cpuDifficulty: 'normal',
      nations: ['germany', 'russia', 'nepal', 'reichtangle'],
    },
  ];
}

function generateRandomSeed(): string {
  const word = SEED_WORDS[Math.floor(Math.random() * SEED_WORDS.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${word}-${num}`;
}

function blurTarget(e: Event): void {
  const el = e.currentTarget as HTMLElement | null;
  if (el && typeof el.blur === 'function') {
    el.blur();
  }
}

function readFileText(
  file: File,
  onText: (text: string) => void,
  onError?: () => void,
): void {
  if (typeof file.text === 'function') {
    void file
      .text()
      .then(onText)
      .catch(() => {
        onError?.();
      });
    return;
  }
  if (typeof FileReader !== 'undefined') {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onText(reader.result);
      } else {
        onError?.();
      }
    };
    reader.onerror = () => {
      onError?.();
    };
    reader.readAsText(file);
  }
}

const SIZE_SHORT_BADGE: Record<MapSizeId, string> = {
  small: 'S',
  medium: 'M',
  large: 'L',
};

function safeMiniFlagUrl(nationId: string, skin?: SkinId): string {
  try {
    return getMiniFlagDataUrl(nationId, skin);
  } catch {
    return '';
  }
}

function encodeController(team: TeamConfig): string {
  if (!team.isCpu) return 'human';
  return `cpu_${team.cpuDifficulty}`;
}

function applyController(team: TeamConfig, value: string): void {
  if (value === 'human') {
    team.isCpu = false;
    team.cpuDifficulty = 'normal';
    return;
  }
  team.isCpu = true;
  if (value === 'cpu_easy') {
    team.cpuDifficulty = 'easy';
  } else if (value === 'cpu_hard') {
    team.cpuDifficulty = 'hard';
  } else {
    team.cpuDifficulty = 'normal';
  }
}

export class SetupOverlay {
  private readonly parent: HTMLElement;
  private readonly callbacks: SetupOverlayCallbacks;
  private readonly root: HTMLDivElement;
  private readonly storage: StorageLike | null;
  private readonly defaults: SavedSetup;
  /** The saved setup is applied once, when Custom Match is first opened. */
  private setupRestored = false;

  private seed = 'clay-1914';
  private gameMode: GameMode = 'classic';
  private fortTemplate: FortTemplateId = 'twin_citadels';
  private preset: IslandPreset = DEFAULT_ISLAND_PRESET;
  private countryMap: CountryMapConfig | undefined = undefined;
  private landTextures: ReturnType<typeof buildLandTexturesControl> | null = null;
  private lastSuggestedSingleBiome: BiomeId | null = null;
  private lastPreviewKey = '';
  private initialized = false;
  private mapSize: MapSizeId = 'medium';
  private biome: BiomeId = 'temperate';
  private turnSeconds = 45;
  private retreatSeconds = 5;
  private ballSelect = true;
  private gunGame = false;
  private startHp = 100;
  private ammo: AmmoRules = {};
  private rulesControl!: RulesControl;
  private readonly ballSelectButtons = new Map<boolean, HTMLButtonElement>();
  private readonly gunGameButtons = new Map<boolean, HTMLButtonElement>();
  private gunGameFieldEl!: HTMLDivElement;
  private suddenDeathRound = 10;
  private suddenDeathOneHp = false;
  private fogOfWar = true;
  private stripStyle: StripStyleChoice = 'random';
  private ropeAnchors = false;
  private sea: SeaDepth = 'random';
  private readonly ropeAnchorsButtons = new Map<boolean, HTMLButtonElement>();
  private readonly seaButtons = new Map<SeaDepth, HTMLButtonElement>();
  private fogVisionRadius = 30;
  private superWeapons: SuperWeaponMode = 'crates';
  private teams: TeamConfig[] = createQuickPlayTeams();
  private customMaps: CustomMapMeta[] = [];
  private selectedCustomMapId: string | null = null;
  private openPickerTeamIndex: number | null = null;
  private readonly openNamesTeams = new Set<TeamConfig>();
  /** The one open country editor; its element keeps the fields (and an in-flight upload) across re-renders. */
  private countryEditor: { team: TeamConfig; el: HTMLElement } | null = null;
  private readonly mediaJobs = new WeakMap<TeamConfig, { busy: boolean; msg: string }>();
  private readonly libraryStatus = new WeakMap<TeamConfig, string>();
  private readonly libraryStatusEl = new WeakMap<TeamConfig, HTMLElement>();
  /** Live status line under each open picker's tiles; absent when that picker isn't built. */
  private readonly pickerNoticeEl = new WeakMap<TeamConfig, HTMLElement>();
  private readonly openLibraryMenus = new Set<TeamConfig>();
  private readonly libraryIds = new WeakMap<TeamConfig, string>();
  private crowdingEl!: HTMLDivElement;
  private seedDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private customMapNoticeTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly gameModeButtons = new Map<GameMode, HTMLButtonElement>();
  private readonly fortTemplateButtons = new Map<FortTemplateId, HTMLButtonElement>();
  private mapSelector!: MapSelectorControl;
  private readonly mapSizeButtons = new Map<MapSizeId, HTMLButtonElement>();
  private readonly biomeButtons = new Map<BiomeId, HTMLButtonElement>();
  private readonly timerButtons = new Map<number, HTMLButtonElement>();
  private readonly retreatButtons = new Map<number, HTMLButtonElement>();
  private readonly sdButtons = new Map<number, HTMLButtonElement>();
  private readonly fogVisionButtons = new Map<number, HTMLButtonElement>();
  private readonly superWeaponButtons = new Map<SuperWeaponMode, HTMLButtonElement>();
  private presetFieldEl!: HTMLDivElement;
  private fortTemplateFieldEl!: HTMLDivElement;
  private stripStyleFieldEl!: HTMLDivElement;
  private readonly stripStyleButtons = new Map<StripStyleChoice, HTMLButtonElement>();
  private fortsCustomMapNoteEl!: HTMLDivElement;
  private customMapsListEl!: HTMLDivElement;
  private customMapNoticeEl!: HTMLDivElement;
  private importMapInput!: HTMLInputElement;
  private proceduralFieldsEl!: HTMLDivElement;
  private seedInput!: HTMLInputElement;
  private randomSeedBtn!: HTMLButtonElement;
  private oneHpCheckbox!: HTMLInputElement;
  private fogCheckbox!: HTMLInputElement;
  private teamListEl!: HTMLDivElement;
  private addTeamBtn!: HTMLButtonElement;
  private fortTeamWarningEl!: HTMLDivElement;
  private startBtn!: HTMLButtonElement;
  private footerHintEl!: HTMLDivElement;

  private menuEl!: HTMLDivElement;
  private lobbyEl!: HTMLDivElement;
  private readonly announcer: HTMLElement;
  private rejoinBannerEl!: HTMLDivElement;
  private rejoinLabelEl!: HTMLSpanElement;

  constructor(parent: HTMLElement, callbacks: SetupOverlayCallbacks) {
    this.parent = parent;
    this.callbacks = callbacks;
    this.storage = callbacks.storage !== undefined ? callbacks.storage : resolveDefaultStorage();

    this.root = document.createElement('div');
    this.root.className = 'setup-overlay';
    // One persistent live region for library messages: a re-render can't drop an announcement.
    this.announcer = document.createElement('div');
    this.announcer.className = 'sr-only';
    this.announcer.setAttribute('role', 'status');
    this.root.appendChild(this.announcer);
    this.buildDom();
    this.parent.appendChild(this.root);
    this.renderCustomMaps();
    this.syncMapAndRulesDom();
    this.renderTeams();
    this.lastPreviewKey = this.computePreviewKey(this.getPreviewParams());
    this.initialized = true;
    this.defaults = this.snapshotSetup();
  }

  private snapshotSetup(): SavedSetup {
    const teams = this.getCurrentConfig().teams;
    return structuredClone({
      config: {
        gameMode: this.gameMode,
        stripStyle: this.stripStyle,
        ropeAnchors: this.ropeAnchors,
        sea: this.sea,
        fortTemplate: this.fortTemplate,
        preset: this.preset,
        countryMap: this.countryMap,
        biome: this.biome,
        mapSize: this.mapSize,
        seed: this.seed,
        turnSeconds: this.turnSeconds,
        retreatSeconds: this.retreatSeconds,
        ballSelect: this.ballSelect,
        gunGame: this.gunGame,
        startHp: this.startHp,
        ammo: this.ammo,
        suddenDeathRound: this.suddenDeathRound,
        suddenDeathOneHp: this.suddenDeathOneHp,
        fogOfWar: this.fogOfWar,
        fogVisionRadius: this.fogVisionRadius,
        superWeapons: this.superWeapons,
      },
      customMapId: this.selectedCustomMapId,
      teams,
      customNations: registeredCustomNations(teams.flatMap((t) => t.nations)),
    });
  }

  /** Puts a saved (or the default) setup on the screen. Anything missing from it is left as it is. */
  private applySetup(setup: SavedSetup): void {
    const c = setup.config;
    this.gameMode = c.gameMode ?? this.gameMode;
    this.stripStyle = c.stripStyle ?? this.stripStyle;
    this.ropeAnchors = c.ropeAnchors ?? this.ropeAnchors;
    this.sea = c.sea ?? this.sea;
    this.fortTemplate = c.fortTemplate ?? this.fortTemplate;
    this.preset = c.preset ?? this.preset;
    this.countryMap = c.countryMap && structuredClone(c.countryMap);
    this.biome = c.biome ?? this.biome;
    this.mapSize = c.mapSize ?? this.mapSize;
    this.seed = c.seed ?? this.seed;
    this.turnSeconds = c.turnSeconds ?? this.turnSeconds;
    this.retreatSeconds = c.retreatSeconds ?? this.retreatSeconds;
    this.ballSelect = c.ballSelect ?? this.ballSelect;
    this.gunGame = c.gunGame ?? this.gunGame;
    this.startHp = c.startHp ?? this.startHp;
    this.ammo = c.ammo ?? this.ammo;
    this.suddenDeathRound = c.suddenDeathRound ?? this.suddenDeathRound;
    this.suddenDeathOneHp = c.suddenDeathOneHp ?? this.suddenDeathOneHp;
    this.fogOfWar = c.fogOfWar ?? this.fogOfWar;
    this.fogVisionRadius = c.fogVisionRadius ?? this.fogVisionRadius;
    this.superWeapons = c.superWeapons ?? this.superWeapons;

    // A country edited since the save keeps its newer definition.
    for (const [id, def] of Object.entries(setup.customNations)) {
      if (!(id in registeredCustomNations([id]))) registerCustomNations({ [id]: def });
    }
    if (setup.teams.length > 0) {
      this.teams = structuredClone(setup.teams);
      this.openPickerTeamIndex = null;
      this.openNamesTeams.clear();
      this.countryEditor = null;
    }

    // A map that has since been deleted, or that this mode can't use, falls back to the generated island.
    const map = this.customMaps.find((m) => m.id === setup.customMapId);
    const usable =
      map && mapFitsMode(map, this.gameMode) && (this.gameMode !== 'forts' || (map.fortTeamCount ?? 0) >= 2);
    const previousMapId = this.selectedCustomMapId;
    this.selectedCustomMapId = usable ? map.id : null;

    this.seedInput.value = this.seed;
    this.lastSuggestedSingleBiome = null;
    this.mapSelector.setState(this.preset, this.countryMap, this.getResolvedTeamCountries());
    this.renderCustomMaps();
    this.renderTeams();
    this.syncMapAndRulesDom();
    if (this.selectedCustomMapId !== previousMapId) {
      this.callbacks.onSelectCustomMap?.(this.selectedCustomMapId);
    }
    if (this.selectedCustomMapId === null) this.emitPreviewImmediate();
  }

  private buildDom(): void {
    this.root.appendChild(this.buildMainMenu());

    const container = document.createElement('div');
    container.className = 'panel-card setup-container';
    this.lobbyEl = container;
    this.lobbyEl.style.display = 'none';

    // Lobby header: back to main menu + title
    const header = document.createElement('div');
    header.className = 'setup-header';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn btn-sm setup-back-btn';
    backBtn.textContent = '← Back';
    backBtn.addEventListener('click', (e) => {
      blurTarget(e);
      saveSetup(this.snapshotSetup(), this.storage);
      this.showView('menu');
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-sm setup-reset-btn';
    resetBtn.textContent = 'Reset to defaults';
    resetBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.clearSeedDebounce();
      this.clearCustomMapNotice();
      this.applySetup(this.defaults);
      saveSetup(this.defaults, this.storage);
    });

    const title = document.createElement('h1');
    title.className = 'setup-lobby-title hud-outline';
    title.textContent = 'Custom Match';


    header.appendChild(backBtn);
    header.appendChild(title);
    header.appendChild(resetBtn);
    container.appendChild(header);

    // Main 2-column grid: teams first (the stars of the show), then map & rules
    const grid = document.createElement('div');
    grid.className = 'setup-grid';

    grid.appendChild(this.buildTeamBuilderSection());
    grid.appendChild(this.buildMapRulesSection());

    container.appendChild(grid);

    // Footer CTA
    const footer = document.createElement('div');
    footer.className = 'setup-footer';

    this.footerHintEl = document.createElement('div');
    this.footerHintEl.className = 'setup-footer-hint';
    this.footerHintEl.textContent = 'Live 3D island updates as you change preset, biome, or seed.';

    this.startBtn = document.createElement('button');
    this.startBtn.type = 'button';
    this.startBtn.className = 'btn btn-primary btn-lg setup-start-btn';
    this.startBtn.textContent = 'Start Match';
    this.startBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.startBtn.disabled) return;
      this.clearSeedDebounce();
      this.clearCustomMapNotice();
      saveSetup(this.snapshotSetup(), this.storage);
      this.callbacks.onStartMatch(this.getCurrentConfig());
    });

    // Some sounds are CC BY and must be credited.
    const credits = document.createElement('a');
    credits.className = 'setup-footer-hint';
    credits.href = withAppBasePath('/sounds/credits.html');
    credits.target = '_blank';
    credits.rel = 'noopener';
    credits.textContent = 'Sound credits';

    footer.appendChild(this.footerHintEl);
    footer.appendChild(credits);
    footer.appendChild(this.startBtn);
    container.appendChild(footer);

    this.root.appendChild(container);
  }

  private buildMainMenu(): HTMLElement {
    const menu = document.createElement('div');
    menu.className = 'setup-menu';
    this.menuEl = menu;

    const logo = document.createElement('h1');
    logo.className = 'setup-title';
    const logoTop = document.createElement('span');
    logoTop.className = 'setup-title-top hud-outline';
    logoTop.textContent = 'Countryball';
    const logoBottom = document.createElement('span');
    logoBottom.className = 'setup-title-bottom hud-outline';
    logoBottom.textContent = 'Warfare 3D';
    logo.appendChild(logoTop);
    logo.appendChild(logoBottom);

    const subtitle = document.createElement('div');
    subtitle.className = 'setup-subtitle';
    subtitle.textContent = 'Destructible voxel islands · Turn-based countryball artillery';

    const buttons = document.createElement('div');
    buttons.className = 'setup-menu-buttons';

    const menuButton = (className: string, label: string, sub: string): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn menu-btn ${className}`;
      const labelEl = document.createElement('span');
      labelEl.className = 'menu-btn-label';
      labelEl.textContent = label;
      const subEl = document.createElement('span');
      subEl.className = 'menu-btn-sub';
      subEl.textContent = sub;
      btn.appendChild(labelEl);
      btn.appendChild(subEl);
      buttons.appendChild(btn);
      return btn;
    };

    const quickPlayBtn = menuButton(
      'btn-primary setup-quickplay-btn',
      '▶ Quick Play',
      'You vs CPU · Allies vs Axis, 4 on 4',
    );
    quickPlayBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.clearSeedDebounce();
      this.clearCustomMapNotice();
      let base = this.getCurrentConfig();
      const selected = this.getSelectedCustomMap();
      // A side view map cannot be played as Classic: Quick Play leaves it behind
      if (selected !== null && !mapFitsMode(selected, 'classic')) {
        const { customMapId, customMapName, customWaterLevel, ...rest } = base;
        base = { ...rest, biome: this.biome, mapSize: this.mapSize };
      }
      this.callbacks.onStartMatch({
        ...base,
        gameMode: 'classic',
        teams: createQuickPlayTeams(),
      });
    });

    const sideViewBtn = menuButton(
      'setup-sideview-btn',
      '⛰ Side View',
      'You vs CPU · Seen from the side, 4 on 4',
    );
    sideViewBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.clearSeedDebounce();
      this.clearCustomMapNotice();
      // A custom map picked in Custom Match must not follow us onto the strip map; a fresh
      // seed is what makes the random strip style (resolved from the seed) actually vary.
      const { customMapId, customMapName, customWaterLevel, ...base } = this.getCurrentConfig();
      this.callbacks.onStartMatch({
        ...base,
        seed: generateRandomSeed(),
        biome: this.biome,
        mapSize: this.mapSize,
        gameMode: 'side',
        stripStyle: 'random',
        ropeAnchors: false,
        sea: 'random',
        fogOfWar: false,
        teams: createQuickPlayTeams(),
      });
    });

    const practiceBtn = menuButton(
      'setup-practice-btn',
      '🎯 Practice',
      'Learn shots · no clock, targets come back',
    );
    practiceBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.clearSeedDebounce();
      this.clearCustomMapNotice();
      this.callbacks.onStartMatch(practiceConfig(loadPracticeSeed(this.storage), 'side'));
    });

    const customBtn = menuButton(
      'setup-custom-btn',
      '⚔ Custom Match',
      'Pick teams, countryballs, island & rules',
    );
    customBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (!this.setupRestored) {
        this.setupRestored = true;
        const saved = loadSetup(this.storage);
        if (saved) this.applySetup(saved);
      }
      this.showView('lobby');
    });

    const editorBtn = menuButton(
      'setup-editor-btn',
      '🛠 Level Editor',
      'Sculpt and save your own voxel island',
    );
    editorBtn.title = 'Build and edit custom 3D voxel islands';
    editorBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.clearSeedDebounce();
      this.clearCustomMapNotice();
      this.callbacks.onOpenEditor?.();
    });

    const mpBtn = menuButton(
      'setup-mp-btn',
      '🌐 Online Multiplayer',
      'Create or join a private room with friends',
    );
    mpBtn.title = 'Create or join a private online multiplayer room';
    mpBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.clearSeedDebounce();
      this.clearCustomMapNotice();
      this.callbacks.onOpenMultiplayer?.();
    });

    // Rejoin banner for an online match still in progress (toggled via setRejoinRoomCode)
    this.rejoinBannerEl = document.createElement('div');
    this.rejoinBannerEl.className = 'setup-rejoin-banner';
    this.rejoinBannerEl.style.display = 'none';

    this.rejoinLabelEl = document.createElement('span');
    this.rejoinLabelEl.className = 'setup-rejoin-label';

    const rejoinBtn = document.createElement('button');
    rejoinBtn.type = 'button';
    rejoinBtn.className = 'btn btn-sm btn-primary setup-rejoin-btn';
    rejoinBtn.textContent = 'Rejoin';
    rejoinBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.clearSeedDebounce();
      this.clearCustomMapNotice();
      this.callbacks.onRejoinRoom?.();
    });

    this.rejoinBannerEl.appendChild(this.rejoinLabelEl);
    this.rejoinBannerEl.appendChild(rejoinBtn);

    menu.appendChild(logo);
    menu.appendChild(subtitle);
    menu.appendChild(this.rejoinBannerEl);
    menu.appendChild(buttons);
    return menu;
  }

  private showView(view: 'menu' | 'lobby'): void {
    this.menuEl.style.display = view === 'menu' ? 'flex' : 'none';
    this.lobbyEl.style.display = view === 'lobby' ? 'flex' : 'none';
    this.root.classList.toggle('setup-overlay-lobby', view === 'lobby');
  }

  private buildMapRulesSection(): HTMLElement {
    const section = document.createElement('section');
    section.className = 'setup-section';

    const head = document.createElement('div');
    head.className = 'setup-section-head';
    const heading = document.createElement('h2');
    heading.className = 'setup-section-title';
    heading.textContent = 'Island';
    head.appendChild(heading);
    section.appendChild(head);

    // Game Mode selector (Classic Skirmish vs Forts Siege)
    const modeField = document.createElement('div');
    modeField.className = 'setup-field';
    const modeLabel = document.createElement('span');
    modeLabel.className = 'setup-label';
    modeLabel.textContent = 'Game Mode';
    const modeGroup = document.createElement('div');
    modeGroup.className = 'pill-group';

    for (const item of GAME_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = item.label;
      btn.dataset.gameMode = item.id;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.gameMode === item.id) return;
        this.gameMode = item.id;
        let clearedCustomMap = false;
        const selected = this.getSelectedCustomMap();
        const kept = selected !== null && mapFitsMode(selected, item.id) ? selected : null;
        if (selected !== null && kept === null) {
          this.selectedCustomMapId = null;
          clearedCustomMap = true;
        }
        if (item.id === 'side') {
          this.fogOfWar = false; // only on entering; the player can turn it back on
        } else if (item.id === 'forts') {
          if (kept !== null) {
            if ((kept.fortTeamCount ?? 0) < 2) {
              this.selectedCustomMapId = null;
              clearedCustomMap = true;
              this.showCustomMapNotice(
                'Add ≥ 2 Keep markers in Level Editor for Forts Siege',
                false,
              );
            }
          } else if (this.mapSize === 'small') {
            this.mapSize = 'medium';
          }
        }
        this.renderCustomMaps(); // the list depends on the mode
        this.renderTeams();
        this.syncMapAndRulesDom();
        if (clearedCustomMap) {
          this.callbacks.onSelectCustomMap?.(null);
        }
        if (!clearedCustomMap || !this.callbacks.onSelectCustomMap) {
          this.emitPreviewImmediate();
        }
      });
      this.gameModeButtons.set(item.id, btn);
      modeGroup.appendChild(btn);
    }

    modeField.appendChild(modeLabel);
    modeField.appendChild(modeGroup);
    section.appendChild(modeField);

    // Custom Maps library (Procedural Island pill + saved custom map chips + Import .cbmap)
    const customMapsField = document.createElement('div');
    customMapsField.className = 'setup-field setup-custom-maps';

    const customHead = document.createElement('div');
    customHead.className = 'custom-maps-head';

    const customLabel = document.createElement('span');
    customLabel.className = 'setup-label';
    customLabel.textContent = 'Custom Maps';

    this.importMapInput = document.createElement('input');
    this.importMapInput.type = 'file';
    this.importMapInput.accept = '.cbmap,.json,application/json';
    this.importMapInput.style.display = 'none';
    this.importMapInput.addEventListener('change', () => {
      const files = this.importMapInput.files;
      const file = files && files.length > 0 ? files[0] : null;
      if (file) {
        readFileText(
          file,
          (rawJson) => {
            this.callbacks.onImportCustomMapFile?.(rawJson);
          },
          () => {
            this.showCustomMapNotice('Failed to read map file.', true);
          },
        );
      }
      this.importMapInput.value = '';
    });

    const importMapBtn = document.createElement('button');
    importMapBtn.type = 'button';
    importMapBtn.className = 'btn btn-sm setup-import-map-btn';
    importMapBtn.textContent = 'Import .cbmap';
    importMapBtn.title = 'Import a custom .cbmap map file';
    importMapBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.importMapInput.click();
    });

    customHead.appendChild(customLabel);
    customHead.appendChild(importMapBtn);
    customHead.appendChild(this.importMapInput);

    this.customMapsListEl = document.createElement('div');
    this.customMapsListEl.className = 'custom-maps-list';

    this.customMapNoticeEl = document.createElement('div');
    this.customMapNoticeEl.className = 'custom-map-notice';
    this.customMapNoticeEl.setAttribute('role', 'status');
    this.customMapNoticeEl.style.display = 'none';

    this.fortsCustomMapNoteEl = document.createElement('div');
    this.fortsCustomMapNoteEl.className = 'setup-forts-custom-note';
    this.fortsCustomMapNoteEl.textContent =
      'Add ≥ 2 Keep markers in Level Editor for Forts Siege';
    this.fortsCustomMapNoteEl.style.display = 'none';

    customMapsField.appendChild(customHead);
    customMapsField.appendChild(this.customMapsListEl);
    customMapsField.appendChild(this.fortsCustomMapNoteEl);
    customMapsField.appendChild(this.customMapNoticeEl);
    section.appendChild(customMapsField);

    // Procedural map controls container (disabled visually when a Custom Map is active)
    this.proceduralFieldsEl = document.createElement('div');
    this.proceduralFieldsEl.className = 'setup-procedural-fields';

    // Terrain & Country Map Selector (Classic Skirmish)
    const presetField = document.createElement('div');
    presetField.className = 'setup-field';
    this.presetFieldEl = presetField;
    const presetLabel = document.createElement('span');
    presetLabel.className = 'setup-label';
    presetLabel.textContent = 'Terrain & Countries';
    this.mapSelector = new MapSelectorControl({
      allowTeamCountries: true,
      getTeamCount: () => this.teams.length,
      onChange: (change) => this.handleMapSelectionChange(change),
    });
    this.mapSelector.setState(this.preset, this.countryMap, this.getResolvedTeamCountries());

    presetField.appendChild(presetLabel);
    presetField.appendChild(this.mapSelector.root);
    this.proceduralFieldsEl.appendChild(presetField);

    // Fort Template (Forts Siege)
    const fortTemplateField = document.createElement('div');
    fortTemplateField.className = 'setup-field';
    this.fortTemplateFieldEl = fortTemplateField;
    const fortTemplateLabel = document.createElement('span');
    fortTemplateLabel.className = 'setup-label';
    fortTemplateLabel.textContent = 'Fort Template';
    const fortTemplateGroup = document.createElement('div');
    fortTemplateGroup.className = 'pill-group';

    for (const item of FORT_TEMPLATES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = item.label;
      btn.dataset.fortTemplate = item.id;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.selectedCustomMapId !== null || this.fortTemplate === item.id) return;
        this.fortTemplate = item.id;
        this.syncMapAndRulesDom();
        this.emitPreviewImmediate();
      });
      this.fortTemplateButtons.set(item.id, btn);
      fortTemplateGroup.appendChild(btn);
    }

    fortTemplateField.appendChild(fortTemplateLabel);
    fortTemplateField.appendChild(fortTemplateGroup);
    this.proceduralFieldsEl.appendChild(fortTemplateField);

    // Strip style (Side View)
    const stripStyleField = document.createElement('div');
    stripStyleField.className = 'setup-field';
    this.stripStyleFieldEl = stripStyleField;
    const stripStyleLabel = document.createElement('span');
    stripStyleLabel.className = 'setup-label';
    stripStyleLabel.textContent = 'Strip Style';
    const stripStyleGroup = document.createElement('div');
    stripStyleGroup.className = 'pill-group';
    for (const id of STRIP_STYLES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = STRIP_STYLE_LABELS[id];
      btn.dataset.stripStyle = id;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.stripStyle === id) return;
        this.stripStyle = id;
        this.syncMapAndRulesDom();
        this.emitPreviewImmediate();
      });
      this.stripStyleButtons.set(id, btn);
      stripStyleGroup.appendChild(btn);
    }
    stripStyleField.appendChild(stripStyleLabel);
    stripStyleField.appendChild(stripStyleGroup);
    this.proceduralFieldsEl.appendChild(stripStyleField);

    // Rope anchors
    const ropeField = document.createElement('div');
    ropeField.className = 'setup-field';
    const ropeLabel = document.createElement('span');
    ropeLabel.className = 'setup-label';
    ropeLabel.textContent = 'Rope Anchors';
    const ropeGroup = document.createElement('div');
    ropeGroup.className = 'pill-group';
    for (const on of [false, true]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = on ? 'Everywhere' : 'Off';
      btn.dataset.ropeAnchors = on ? 'everywhere' : 'off';
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.ropeAnchors === on) return;
        this.ropeAnchors = on;
        this.syncMapAndRulesDom();
        this.emitPreviewImmediate();
      });
      this.ropeAnchorsButtons.set(on, btn);
      ropeGroup.appendChild(btn);
    }
    ropeField.appendChild(ropeLabel);
    ropeField.appendChild(ropeGroup);
    this.proceduralFieldsEl.appendChild(ropeField);

    // Sea
    const seaField = document.createElement('div');
    seaField.className = 'setup-field';
    const seaLabel = document.createElement('span');
    seaLabel.className = 'setup-label';
    seaLabel.textContent = 'Sea';
    const seaGroup = document.createElement('div');
    seaGroup.className = 'pill-group';
    for (const sea of SEA_DEPTHS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = SEA_LABELS[sea];
      btn.dataset.sea = sea;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.sea === sea) return;
        this.sea = sea;
        this.syncMapAndRulesDom();
        this.emitPreviewImmediate();
      });
      this.seaButtons.set(sea, btn);
      seaGroup.appendChild(btn);
    }
    seaField.appendChild(seaLabel);
    seaField.appendChild(seaGroup);
    this.proceduralFieldsEl.appendChild(seaField);

    // Map Size
    const mapSizeField = document.createElement('div');
    mapSizeField.className = 'setup-field';
    const mapSizeLabel = document.createElement('span');
    mapSizeLabel.className = 'setup-label';
    mapSizeLabel.textContent = 'Map Size';
    const mapSizeGroup = document.createElement('div');
    mapSizeGroup.className = 'pill-group';

    for (const id of MAP_SIZE_ORDER) {
      const def = getBoardPreset(this.gameMode, id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = def.label;
      btn.dataset.mapSize = id;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.selectedCustomMapId !== null || this.mapSize === id) return;
        this.mapSize = id;
        this.syncMapAndRulesDom();
        this.emitPreviewImmediate();
      });
      this.mapSizeButtons.set(id, btn);
      mapSizeGroup.appendChild(btn);
    }

    mapSizeField.appendChild(mapSizeLabel);
    mapSizeField.appendChild(mapSizeGroup);
    this.proceduralFieldsEl.appendChild(mapSizeField);

    // Biome
    const biomeField = document.createElement('div');
    biomeField.className = 'setup-field';
    const biomeLabel = document.createElement('span');
    biomeLabel.className = 'setup-label';
    biomeLabel.textContent = 'Biome';
    const biomeGroup = document.createElement('div');
    biomeGroup.className = 'pill-group';

    for (const item of BIOMES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = item.label;
      btn.dataset.biome = item.id;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.selectedCustomMapId !== null || this.biome === item.id) return;
        this.biome = item.id;
        this.syncMapAndRulesDom();
        this.emitPreviewImmediate();
      });
      this.biomeButtons.set(item.id, btn);
      biomeGroup.appendChild(btn);
    }

    biomeField.appendChild(biomeLabel);
    biomeField.appendChild(biomeGroup);
    this.proceduralFieldsEl.appendChild(biomeField);

    // Seed input + Randomize button
    const seedField = document.createElement('div');
    seedField.className = 'setup-field';
    const seedLabel = document.createElement('label');
    seedLabel.className = 'setup-label';
    seedLabel.textContent = 'Island Seed';

    const seedRow = document.createElement('div');
    seedRow.className = 'seed-row';

    this.seedInput = document.createElement('input');
    this.seedInput.type = 'text';
    this.seedInput.className = 'setup-input seed-input';
    this.seedInput.value = this.seed;
    this.seedInput.maxLength = 32;
    this.seedInput.placeholder = 'Enter seed...';
    this.seedInput.setAttribute('aria-label', 'Island Seed');
    this.seedInput.addEventListener('input', () => {
      if (this.selectedCustomMapId !== null) return;
      this.seed = this.seedInput.value;
      this.scheduleSeedPreview();
    });

    this.randomSeedBtn = document.createElement('button');
    this.randomSeedBtn.type = 'button';
    this.randomSeedBtn.className = 'btn btn-sm';
    this.randomSeedBtn.textContent = '🎲 Randomize';
    this.randomSeedBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.selectedCustomMapId !== null) return;
      this.seed = generateRandomSeed();
      this.seedInput.value = this.seed;
      this.emitPreviewImmediate();
    });

    seedRow.appendChild(this.seedInput);
    seedRow.appendChild(this.randomSeedBtn);
    seedField.appendChild(seedLabel);
    seedField.appendChild(seedRow);
    this.proceduralFieldsEl.appendChild(seedField);

    section.appendChild(this.proceduralFieldsEl);

    if (this.callbacks.landTextures) {
      this.landTextures = buildLandTexturesControl(this.callbacks.landTextures);
      section.appendChild(this.landTextures.el);
    }

    // Turn Timer & Sudden Death Round
    const rulesHeading = document.createElement('h3');
    rulesHeading.className = 'setup-subsection-title';
    rulesHeading.textContent = 'Rules';
    section.appendChild(rulesHeading);

    const rulesRow = document.createElement('div');
    rulesRow.className = 'setup-rules-row';

    const timerField = document.createElement('div');
    timerField.className = 'setup-field';
    const timerLabel = document.createElement('span');
    timerLabel.className = 'setup-label';
    timerLabel.textContent = 'Turn Timer';
    const timerGroup = document.createElement('div');
    timerGroup.className = 'pill-group';

    for (const sec of TURN_TIMERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = `${sec}s`;
      btn.dataset.turnSeconds = String(sec);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        this.turnSeconds = sec;
        this.syncMapAndRulesDom();
      });
      this.timerButtons.set(sec, btn);
      timerGroup.appendChild(btn);
    }

    timerField.appendChild(timerLabel);
    timerField.appendChild(timerGroup);

    const retreatField = document.createElement('div');
    retreatField.className = 'setup-field';
    const retreatLabel = document.createElement('span');
    retreatLabel.className = 'setup-label';
    retreatLabel.textContent = 'Retreat Time';
    const retreatGroup = document.createElement('div');
    retreatGroup.className = 'pill-group';

    for (const sec of RETREAT_TIMES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = sec ? `${sec}s` : 'Off';
      btn.dataset.retreatSeconds = String(sec);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        this.retreatSeconds = sec;
        this.syncMapAndRulesDom();
      });
      this.retreatButtons.set(sec, btn);
      retreatGroup.appendChild(btn);
    }

    retreatField.appendChild(retreatLabel);
    retreatField.appendChild(retreatGroup);

    const ballField = document.createElement('div');
    ballField.className = 'setup-field';
    const ballLabel = document.createElement('span');
    ballLabel.className = 'setup-label';
    ballLabel.textContent = 'Ball Select (T)';
    const ballGroup = document.createElement('div');
    ballGroup.className = 'pill-group';
    for (const on of [false, true]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = on ? 'On' : 'Off';
      btn.dataset.ballSelect = on ? 'on' : 'off';
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        this.ballSelect = on;
        this.syncMapAndRulesDom();
      });
      this.ballSelectButtons.set(on, btn);
      ballGroup.appendChild(btn);
    }
    ballField.appendChild(ballLabel);
    ballField.appendChild(ballGroup);

    const gunField = document.createElement('div');
    gunField.className = 'setup-field';
    this.gunGameFieldEl = gunField;
    const gunLabel = document.createElement('span');
    gunLabel.className = 'setup-label';
    gunLabel.textContent = 'Gun game';
    gunLabel.title = GUN_GAME_HINT;
    const gunGroup = document.createElement('div');
    gunGroup.className = 'pill-group';
    for (const on of [false, true]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = on ? 'On' : 'Off';
      btn.dataset.gunGame = on ? 'on' : 'off';
      btn.title = GUN_GAME_HINT;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.gunGame !== on) this.setGunGame(on);
        this.syncMapAndRulesDom();
      });
      this.gunGameButtons.set(on, btn);
      gunGroup.appendChild(btn);
    }
    gunField.appendChild(gunLabel);
    gunField.appendChild(gunGroup);

    const sdField = document.createElement('div');
    sdField.className = 'setup-field';
    const sdLabel = document.createElement('span');
    sdLabel.className = 'setup-label';
    sdLabel.textContent = 'Sudden Death Round';
    const sdGroup = document.createElement('div');
    sdGroup.className = 'pill-group';

    for (const opt of SUDDEN_DEATH_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = opt.label;
      btn.dataset.suddenDeath = String(opt.value);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        this.suddenDeathRound = opt.value;
        this.syncMapAndRulesDom();
      });
      this.sdButtons.set(opt.value, btn);
      sdGroup.appendChild(btn);
    }

    sdField.appendChild(sdLabel);
    sdField.appendChild(sdGroup);

    rulesRow.appendChild(timerField);
    rulesRow.appendChild(retreatField);
    rulesRow.appendChild(ballField);
    rulesRow.appendChild(gunField);
    rulesRow.appendChild(sdField);
    section.appendChild(rulesRow);

    this.rulesControl = new RulesControl((rules) => {
      this.startHp = rules.startHp;
      this.ammo = rules.ammo;
    }, this.storage);
    section.appendChild(this.rulesControl.root);

    // 1 HP Sudden Death checkbox
    const oneHpRow = document.createElement('label');
    oneHpRow.className = 'setup-checkbox-row';

    this.oneHpCheckbox = document.createElement('input');
    this.oneHpCheckbox.type = 'checkbox';
    this.oneHpCheckbox.className = 'toggle-switch';
    this.oneHpCheckbox.checked = this.suddenDeathOneHp;
    this.oneHpCheckbox.addEventListener('change', () => {
      this.suddenDeathOneHp = this.oneHpCheckbox.checked;
    });

    const oneHpText = this.buildToggleText('1 HP Sudden Death', 'Every ball drops to 1 HP when the water rises');

    oneHpRow.appendChild(this.oneHpCheckbox);
    oneHpRow.appendChild(oneHpText);
    section.appendChild(oneHpRow);

    // Fog of War toggle + Vision Range selector
    const fogRow = document.createElement('label');
    fogRow.className = 'setup-checkbox-row';

    this.fogCheckbox = document.createElement('input');
    this.fogCheckbox.type = 'checkbox';
    this.fogCheckbox.className = 'toggle-switch';
    this.fogCheckbox.checked = this.fogOfWar;
    this.fogCheckbox.addEventListener('change', () => {
      this.fogOfWar = this.fogCheckbox.checked;
      this.syncMapAndRulesDom();
    });

    const fogText = this.buildToggleText('Fog of War', 'Shared allied vision · high ground sees farther');

    fogRow.appendChild(this.fogCheckbox);
    fogRow.appendChild(fogText);
    section.appendChild(fogRow);

    const visionField = document.createElement('div');
    visionField.className = 'setup-field';
    const visionLabel = document.createElement('span');
    visionLabel.className = 'setup-label';
    visionLabel.textContent = 'Vision Range';
    const visionGroup = document.createElement('div');
    visionGroup.className = 'pill-group';

    for (const opt of FOG_VISION_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = opt.label;
      btn.dataset.fogVision = String(opt.value);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        this.fogVisionRadius = opt.value;
        this.syncMapAndRulesDom();
      });
      this.fogVisionButtons.set(opt.value, btn);
      visionGroup.appendChild(btn);
    }

    visionField.appendChild(visionLabel);
    visionField.appendChild(visionGroup);
    section.appendChild(visionField);

    // Super Weapons mode selector
    const superField = document.createElement('div');
    superField.className = 'setup-field';
    const superLabel = document.createElement('span');
    superLabel.className = 'setup-label';
    superLabel.textContent = 'Super Weapons';
    const superGroup = document.createElement('div');
    superGroup.className = 'pill-group';

    for (const opt of SUPER_WEAPON_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = opt.label;
      btn.dataset.superWeapons = opt.value;
      btn.title = opt.title;
      if (opt.ariaLabel) {
        btn.setAttribute('aria-label', opt.ariaLabel);
      }
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        this.superWeapons = opt.value;
        this.syncMapAndRulesDom();
      });
      this.superWeaponButtons.set(opt.value, btn);
      superGroup.appendChild(btn);
    }

    superField.appendChild(superLabel);
    superField.appendChild(superGroup);
    section.appendChild(superField);

    return section;
  }

  private buildToggleText(title: string, hint: string): HTMLSpanElement {
    const wrap = document.createElement('span');
    wrap.className = 'toggle-text';
    const titleEl = document.createElement('span');
    titleEl.className = 'toggle-title';
    titleEl.textContent = title;
    const hintEl = document.createElement('span');
    hintEl.className = 'toggle-hint';
    hintEl.textContent = hint;
    wrap.appendChild(titleEl);
    wrap.appendChild(hintEl);
    return wrap;
  }

  private buildTeamBuilderSection(): HTMLElement {
    const section = document.createElement('section');
    section.className = 'setup-section';

    const head = document.createElement('div');
    head.className = 'setup-section-head';

    const heading = document.createElement('h2');
    heading.className = 'setup-section-title';
    heading.textContent = 'Teams & Countryballs';

    this.addTeamBtn = document.createElement('button');
    this.addTeamBtn.type = 'button';
    this.addTeamBtn.className = 'btn btn-sm';
    this.addTeamBtn.textContent = '+ Add Team';
    this.addTeamBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.addTeam();
    });

    head.appendChild(heading);
    head.appendChild(this.addTeamBtn);
    section.appendChild(head);

    this.teamListEl = document.createElement('div');
    this.teamListEl.className = 'team-list';
    section.appendChild(this.teamListEl);

    this.crowdingEl = document.createElement('div');
    this.crowdingEl.className = 'crowding-warning';
    this.crowdingEl.style.display = 'none';
    section.appendChild(this.crowdingEl);

    this.fortTeamWarningEl = document.createElement('div');
    this.fortTeamWarningEl.className = 'setup-fort-team-warning';
    this.fortTeamWarningEl.setAttribute('role', 'alert');
    this.fortTeamWarningEl.style.display = 'none';
    section.appendChild(this.fortTeamWarningEl);

    return section;
  }

  private getSelectedCustomMap(): CustomMapMeta | null {
    if (this.selectedCustomMapId === null) return null;
    return this.customMaps.find((m) => m.id === this.selectedCustomMapId) ?? null;
  }

  private getSelectedFortMapTeamCap(): number | null {
    if (this.gameMode !== 'forts') return null;
    const selected = this.getSelectedCustomMap();
    if (!selected || (selected.fortTeamCount ?? 0) < 2) return null;
    return selected.fortTeamCount!;
  }

  private updateFortTeamGuard(): void {
    const fortCap = this.getSelectedFortMapTeamCap();
    const maxAllowed = fortCap !== null ? Math.min(MAX_TEAMS, fortCap) : MAX_TEAMS;
    if (this.addTeamBtn) {
      this.addTeamBtn.disabled = this.teams.length >= maxAllowed;
    }
    const tooManyTeams = fortCap !== null && this.teams.length > fortCap;
    if (this.startBtn) {
      this.startBtn.disabled = tooManyTeams;
    }
    if (this.fortTeamWarningEl) {
      if (tooManyTeams) {
        const msg = `This custom Fort map supports up to ${fortCap} teams — remove extra teams or switch to Classic`;
        this.fortTeamWarningEl.textContent = msg;
        this.fortTeamWarningEl.style.display = 'block';
        if (this.footerHintEl) {
          this.footerHintEl.textContent = msg;
        }
      } else {
        this.fortTeamWarningEl.textContent = '';
        this.fortTeamWarningEl.style.display = 'none';
      }
    }
  }

  private addTeam(): void {
    const fortCap = this.getSelectedFortMapTeamCap();
    const maxAllowed = fortCap !== null ? Math.min(MAX_TEAMS, fortCap) : MAX_TEAMS;
    if (this.teams.length >= maxAllowed) return;

    const usedColors = new Set(this.teams.map((t) => t.color));
    const nextColor =
      TEAM_COLORS.find((c) => !usedColors.has(c)) ??
      TEAM_COLORS[this.teams.length % TEAM_COLORS.length];

    const template =
      EXTRA_TEAM_TEMPLATES.find((t) => !this.teams.some((x) => x.name === t.name)) ??
      EXTRA_TEAM_TEMPLATES[0];

    this.teams.push({
      name: template.name,
      color: nextColor,
      isCpu: true,
      cpuDifficulty: 'normal' as CpuDifficulty,
      nations: [...template.nations],
    });
    this.openPickerTeamIndex = this.teams.length - 1;
    this.renderTeams();
    this.syncMapAndRulesDom();
    if (this.gameMode === 'forts') {
      this.emitPreviewImmediate();
    }
  }

  private removeTeam(index: number): void {
    if (this.teams.length <= MIN_TEAMS) return;
    this.openNamesTeams.delete(this.teams[index]);
    this.pickerNoticeEl.delete(this.teams[index]);
    const moveEditor = this.countryEditor?.team === this.teams[index];
    if (moveEditor) this.countryEditor!.team = this.teams[index === 0 ? 1 : 0];
    this.teams.splice(index, 1);
    if (this.openPickerTeamIndex === index) {
      this.openPickerTeamIndex = null;
    } else if (this.openPickerTeamIndex !== null && this.openPickerTeamIndex > index) {
      this.openPickerTeamIndex--;
    }
    if (moveEditor) this.openPickerTeamIndex = 0; // the editor lives in team 0's open picker
    this.renderTeams();
    this.syncMapAndRulesDom();
    if (this.gameMode === 'forts') {
      this.emitPreviewImmediate();
    }
  }

  /** Shows or hides the active-match Rejoin Room banner in Setup. */
  setRejoinRoomCode(code: string | null): void {
    const trimmed = code?.trim() ?? '';
    if (!trimmed) {
      this.rejoinLabelEl.textContent = '';
      this.rejoinBannerEl.style.display = 'none';
      return;
    }
    this.rejoinLabelEl.textContent = `Active Match: Room ${trimmed}`;
    this.rejoinBannerEl.style.display = 'flex';
  }

  setCustomMaps(maps: readonly CustomMapMeta[], selectedId: string | null): void {
    const prevSelectedId = this.selectedCustomMapId;
    this.customMaps = [...maps];
    this.selectedCustomMapId =
      selectedId !== null && this.customMaps.some((m) => m.id === selectedId && mapFitsMode(m, this.gameMode))
        ? selectedId
        : null;
    const selected = this.getSelectedCustomMap();
    if (selected !== null && this.gameMode === 'forts' && (selected.fortTeamCount ?? 0) < 2) {
      this.gameMode = 'classic';
    }
    this.renderCustomMaps();
    this.renderTeams();
    this.syncMapAndRulesDom();
    if (prevSelectedId !== null && this.selectedCustomMapId === null) {
      this.lastPreviewKey = this.computePreviewKey(this.getPreviewParams());
    }
  }

  /** Notice under the team's country tiles while its picker is open, else the custom-maps notice. */
  private teamNotice(team: TeamConfig, text: string, isError = false): void {
    const el = this.pickerNoticeEl.get(team);
    if (el) {
      el.textContent = text;
      el.classList.toggle('error', isError);
    }
    else this.showCustomMapNotice(text, isError);
  }

  showCustomMapNotice(message: string, isError = false): void {
    this.clearCustomMapNoticeTimer();
    this.customMapNoticeEl.textContent = message;
    this.customMapNoticeEl.classList.toggle('error', isError);
    this.customMapNoticeEl.style.display = 'block';
    this.customMapNoticeTimer = setTimeout(() => {
      this.customMapNoticeTimer = null;
      this.customMapNoticeEl.style.display = 'none';
      this.customMapNoticeEl.textContent = '';
      this.customMapNoticeEl.classList.remove('error');
    }, CUSTOM_MAP_NOTICE_MS);
  }

  private clearCustomMapNotice(): void {
    this.clearCustomMapNoticeTimer();
    this.customMapNoticeEl.style.display = 'none';
    this.customMapNoticeEl.textContent = '';
    this.customMapNoticeEl.classList.remove('error');
  }

  private clearCustomMapNoticeTimer(): void {
    if (this.customMapNoticeTimer !== null) {
      clearTimeout(this.customMapNoticeTimer);
      this.customMapNoticeTimer = null;
    }
  }

  private deleteConfirmTimer: ReturnType<typeof setTimeout> | null = null;

  private clearDeleteConfirmTimer(): void {
    if (this.deleteConfirmTimer !== null) clearTimeout(this.deleteConfirmTimer);
    this.deleteConfirmTimer = null;
  }

  private renderCustomMaps(): void {
    this.clearDeleteConfirmTimer();
    this.customMapsListEl.innerHTML = '';

    const procBtn = document.createElement('button');
    procBtn.type = 'button';
    procBtn.className = 'pill-btn custom-map-procedural-btn';
    procBtn.dataset.customMap = 'procedural';
    procBtn.textContent = this.gameMode === 'side' ? 'Generated strip' : 'Procedural Island';
    procBtn.classList.toggle('active', this.selectedCustomMapId === null);
    procBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.clearCustomMapNotice();
      if (this.selectedCustomMapId === null) return;
      this.selectedCustomMapId = null;
      this.renderCustomMaps();
      this.renderTeams();
      this.syncMapAndRulesDom();
      this.lastPreviewKey = this.computePreviewKey(this.getPreviewParams());
      this.callbacks.onSelectCustomMap?.(null);
    });
    this.customMapsListEl.appendChild(procBtn);

    for (const map of this.customMaps.filter((m) => mapFitsMode(m, this.gameMode))) {
      const chip = document.createElement('div');
      chip.className = 'custom-map-chip';
      chip.classList.toggle('active', map.id === this.selectedCustomMapId);

      const selectBtn = document.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'custom-map-select-btn';
      selectBtn.dataset.customMapId = map.id;
      selectBtn.title = `${map.name} (${getBoardPreset(map.view, map.mapSize).label} · ${map.biome})`;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'custom-map-name';
      nameSpan.textContent = map.name;

      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'custom-map-size-tag';
      sizeSpan.textContent = SIZE_SHORT_BADGE[map.mapSize];

      selectBtn.appendChild(nameSpan);
      selectBtn.appendChild(sizeSpan);
      if (map.view === 'side') selectBtn.title += ' · Side View';
      if ((map.fortTeamCount ?? 0) >= 2) {
        const fortsBadge = document.createElement('span');
        fortsBadge.className = 'custom-map-forts-badge';
        fortsBadge.textContent = `🏰 FORTS (${map.fortTeamCount}T)`;
        selectBtn.appendChild(fortsBadge);
        selectBtn.title += ` · Forts (${map.fortTeamCount}T)`;
      }
      if (map.savedBy) {
        const bySpan = document.createElement('span');
        bySpan.className = 'custom-map-by';
        bySpan.textContent = `by ${map.savedBy}`;
        selectBtn.appendChild(bySpan);
        selectBtn.title += ` · saved by ${map.savedBy}`;
      }
      selectBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.clearCustomMapNotice();
        if (this.selectedCustomMapId === map.id) return;
        this.clearSeedDebounce();
        this.selectedCustomMapId = map.id;
        if ((map.fortTeamCount ?? 0) < 2 && this.gameMode === 'forts') {
          this.gameMode = 'classic';
        }
        this.renderCustomMaps();
        this.renderTeams();
        this.syncMapAndRulesDom();
        this.callbacks.onSelectCustomMap?.(map.id);
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'custom-map-action-btn custom-map-edit-btn';
      editBtn.dataset.editCustomMap = map.id;
      editBtn.textContent = 'Edit';
      editBtn.title = `Edit ${map.name} in Level Editor`;
      editBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.clearSeedDebounce();
        this.clearCustomMapNotice();
        this.callbacks.onEditCustomMap?.(map.id);
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'custom-map-action-btn custom-map-delete-btn';
      deleteBtn.dataset.deleteCustomMap = map.id;
      deleteBtn.textContent = '×';
      deleteBtn.title = `Delete ${map.name}`;
      deleteBtn.setAttribute('aria-label', `Delete ${map.name}`);
      deleteBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.clearCustomMapNotice();
        if (!deleteBtn.classList.contains('confirming')) {
          deleteBtn.classList.add('confirming');
          deleteBtn.textContent = 'Delete?';
          deleteBtn.title = 'Click again to delete for everyone';
          deleteBtn.setAttribute('aria-label', `Confirm delete ${map.name}`);
          this.clearDeleteConfirmTimer();
          this.deleteConfirmTimer = setTimeout(() => this.renderCustomMaps(), 3000);
          return;
        }
        this.clearDeleteConfirmTimer();
        this.callbacks.onDeleteCustomMap?.(map.id);
      });

      chip.appendChild(selectBtn);
      chip.appendChild(editBtn);
      chip.appendChild(deleteBtn);
      this.customMapsListEl.appendChild(chip);
    }
  }

  /** Gun game is played on less health, so turning it on and off moves the health with it. */
  private setGunGame(on: boolean): void {
    this.gunGame = on;
    if (on) this.startHp = GUN_GAME_HP;
    else if (this.startHp === GUN_GAME_HP) this.startHp = UNIT_START_HP;
  }

  private syncMapAndRulesDom(): void {
    const selected = this.getSelectedCustomMap();
    const isCustom = selected !== null;
    const isForts = this.gameMode === 'forts';
    const isSide = this.gameMode === 'side';
    const isFortCustom = isForts && isCustom && (selected.fortTeamCount ?? 0) >= 2;
    this.landTextures?.show(selected?.biome ?? this.biome);
    this.proceduralFieldsEl.classList.toggle('procedural-disabled', isCustom);
    this.proceduralFieldsEl.style.display = isFortCustom ? 'none' : '';

    for (const [id, btn] of this.gameModeButtons) {
      btn.classList.toggle('active', id === this.gameMode);
    }
    this.presetFieldEl.style.display = isForts || isSide ? 'none' : '';
    this.fortTemplateFieldEl.style.display = isForts ? '' : 'none';
    this.gunGameFieldEl.style.display = isForts ? 'none' : '';
    if (isForts && this.gunGame) this.setGunGame(false);
    this.stripStyleFieldEl.style.display = isSide ? '' : 'none';
    this.fortsCustomMapNoteEl.style.display = isForts && !isFortCustom ? 'block' : 'none';
    for (const [id, btn] of this.stripStyleButtons) {
      btn.classList.toggle('active', id === this.stripStyle);
      btn.disabled = isCustom;
    }
    for (const [on, btn] of this.ropeAnchorsButtons) {
      btn.classList.toggle('active', on === this.ropeAnchors);
      btn.disabled = isCustom; // a saved map plays as drawn
    }
    const lagoon = isSide && this.stripStyle === 'lagoon'; // always deep
    for (const [sea, btn] of this.seaButtons) {
      btn.classList.toggle('active', sea === (lagoon ? 'deep' : this.sea));
      btn.disabled = isCustom || lagoon;
    }

    for (const [id, btn] of this.fortTemplateButtons) {
      btn.classList.toggle('active', id === this.fortTemplate);
      btn.disabled = isCustom;
    }
    this.mapSelector.setDisabled(isCustom);
    this.mapSelector.setResolvedTeamCountries(this.getResolvedTeamCountries());
    for (const [id, btn] of this.mapSizeButtons) {
      btn.textContent = getBoardPreset(this.gameMode, id).label;
      btn.classList.toggle('active', id === this.mapSize);
      btn.disabled = isCustom;
    }
    for (const [id, btn] of this.biomeButtons) {
      btn.classList.toggle('active', id === this.biome);
      btn.disabled = isCustom;
    }
    this.seedInput.disabled = isCustom;
    this.randomSeedBtn.disabled = isCustom;
    this.updateCrowding();

    if (isFortCustom && selected) {
      this.footerHintEl.textContent = `Custom Fort map "${selected.name}" (${selected.fortTeamCount}T max) — Keeps stamp fresh at match start.`;
    } else if (isCustom) {
      this.footerHintEl.textContent = selected
        ? `Custom map "${selected.name}" selected — switch to Procedural Island to edit seed or preset.`
        : 'Custom map selected.';
    } else if (isSide) {
      this.footerHintEl.textContent =
        this.stripStyle === 'grotto' ? INSIDE_MAP_HINT : 'Live strip preview updates as you change style, biome, or seed.';
    } else if (isForts) {
      this.footerHintEl.textContent =
        'Live 3D fort arena updates as you change template, biome, seed, or team count.';
    } else {
      this.footerHintEl.textContent = 'Live 3D island updates as you change preset, biome, or seed.';
    }
    this.updateFortTeamGuard();

    for (const [sec, btn] of this.retreatButtons) {
      btn.classList.toggle('active', sec === this.retreatSeconds);
    }
    this.rulesControl.set({ startHp: this.startHp, ammo: this.ammo });
    for (const [on, btn] of this.ballSelectButtons) {
      btn.classList.toggle('active', on === this.ballSelect);
    }
    for (const [on, btn] of this.gunGameButtons) {
      btn.classList.toggle('active', on === this.gunGame);
    }
    for (const [sec, btn] of this.timerButtons) {
      btn.classList.toggle('active', sec === this.turnSeconds);
    }
    for (const [round, btn] of this.sdButtons) {
      btn.classList.toggle('active', round === this.suddenDeathRound);
    }
    this.oneHpCheckbox.checked = this.suddenDeathOneHp;
    this.fogCheckbox.checked = this.fogOfWar;
    for (const [radius, btn] of this.fogVisionButtons) {
      btn.classList.toggle('active', radius === this.fogVisionRadius);
      btn.disabled = !this.fogOfWar;
    }
    for (const [mode, btn] of this.superWeaponButtons) {
      btn.classList.toggle('active', mode === this.superWeapons);
    }
  }

  private renderTeams(): void {
    this.teamListEl.innerHTML = '';
    const cap = teamSizeCap(this.teams.length);

    this.teams.forEach((team, teamIdx) => {
      const card = document.createElement('div');
      card.className = 'team-card';
      card.style.borderLeftColor = team.color;

      // Team header row: color dot + editable name + controller select + optional remove
      const head = document.createElement('div');
      head.className = 'team-card-head';

      const colorDot = document.createElement('span');
      colorDot.className = 'team-color-dot';
      colorDot.style.backgroundColor = team.color;

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'setup-input team-name-input';
      nameInput.value = team.name;
      nameInput.maxLength = 18;
      nameInput.setAttribute('aria-label', `Team ${teamIdx + 1} name`);
      nameInput.addEventListener('input', () => {
        team.name = nameInput.value;
      });

      const ctrlSelect = document.createElement('select');
      ctrlSelect.className = 'setup-select team-ctrl-select';
      ctrlSelect.setAttribute('aria-label', `Team ${teamIdx + 1} controller`);

      const ctrlOptions: ReadonlyArray<{ value: string; label: string }> = [
        { value: 'human', label: 'Human' },
        { value: 'cpu_easy', label: 'CPU Easy' },
        { value: 'cpu_normal', label: 'CPU Normal' },
        { value: 'cpu_hard', label: 'CPU Hard' },
      ];
      for (const opt of ctrlOptions) {
        const optEl = document.createElement('option');
        optEl.value = opt.value;
        optEl.textContent = opt.label;
        ctrlSelect.appendChild(optEl);
      }
      ctrlSelect.value = encodeController(team);
      ctrlSelect.addEventListener('change', () => {
        applyController(team, ctrlSelect.value);
      });

      head.appendChild(colorDot);
      head.appendChild(nameInput);
      head.appendChild(ctrlSelect);

      if (this.teams.length > MIN_TEAMS) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'btn team-remove-btn';
        removeBtn.textContent = '×';
        removeBtn.title = 'Remove team';
        removeBtn.setAttribute('aria-label', `Remove ${team.name}`);
        removeBtn.addEventListener('click', (e) => {
          blurTarget(e);
          this.removeTeam(teamIdx);
        });
        head.appendChild(removeBtn);
      }

      card.appendChild(head);

      // Active roster slots (1..5 countryballs)
      const rosterRow = document.createElement('div');
      rosterRow.className = 'team-roster-row';

      const shownNames = ballNames(team.nations, team.ballNames);
      const chipLabels: HTMLSpanElement[] = [];
      const nameInputs: HTMLInputElement[] = [];
      team.nations.forEach((nationId, slotIdx) => {
        const nation = getNationDef(nationId);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'roster-chip';
        chip.disabled = team.nations.length <= MIN_BALLS_PER_TEAM;
        const shown = shownNames[slotIdx];
        chip.title =
          team.nations.length > MIN_BALLS_PER_TEAM
            ? `Click to remove ${shown}`
            : `${shown} (minimum 1 countryball per team)`;
        if (slotIdx >= cap) chip.title += ` (sits out: only the first ${cap} play)`;
        chip.dataset.slot = String(slotIdx);

        const flagUrl = safeMiniFlagUrl(nation.id, team.ballSkins?.[slotIdx]);
        if (flagUrl) {
          const img = document.createElement('img');
          img.className = 'roster-chip-flag';
          img.src = flagUrl;
          img.alt = nation.name;
          chip.appendChild(img);
        }

        const label = document.createElement('span');
        label.textContent = shownNames[slotIdx];
        chipLabels.push(label);
        chip.appendChild(label);

        if (team.nations.length > MIN_BALLS_PER_TEAM) {
          const x = document.createElement('span');
          x.className = 'roster-chip-x';
          x.textContent = '×';
          chip.appendChild(x);
        }

        chip.addEventListener('click', (e) => {
          blurTarget(e);
          if (team.nations.length <= MIN_BALLS_PER_TEAM) return;
          team.nations.splice(slotIdx, 1);
          if (team.ballNames) team.ballNames.splice(slotIdx, 1);
          if (team.ballSkins) team.ballSkins.splice(slotIdx, 1);
          this.renderTeams();
        });

        rosterRow.appendChild(chip);
      });

      const isPickerOpen = this.openPickerTeamIndex === teamIdx;
      const togglePickerBtn = document.createElement('button');
      togglePickerBtn.type = 'button';
      togglePickerBtn.className = 'roster-add-toggle';
      togglePickerBtn.textContent = isPickerOpen
        ? `Done (${Math.min(team.nations.length, cap)}/${cap})`
        : `+ Roster (${Math.min(team.nations.length, cap)}/${cap})`;
      togglePickerBtn.setAttribute('aria-expanded', String(isPickerOpen));
      togglePickerBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.openPickerTeamIndex = isPickerOpen ? null : teamIdx;
        this.renderTeams();
      });
      rosterRow.appendChild(togglePickerBtn);

      const isNamesOpen = this.openNamesTeams.has(team);
      const namesToggle = document.createElement('button');
      namesToggle.type = 'button';
      namesToggle.className = 'roster-add-toggle roster-names-toggle';
      namesToggle.textContent = '\u270E Names & skins';
      namesToggle.setAttribute('aria-expanded', String(isNamesOpen));
      namesToggle.addEventListener('click', (e) => {
        blurTarget(e);
        if (isNamesOpen) this.openNamesTeams.delete(team);
        else this.openNamesTeams.add(team);
        this.renderTeams();
      });
      rosterRow.appendChild(namesToggle);

      card.appendChild(rosterRow);

      if (team.nations.length > cap) {
        const note = document.createElement('div');
        note.className = 'team-over-cap-note';
        note.textContent = `Only the first ${cap} play with ${this.teams.length} teams.`;
        card.appendChild(note);
      }

      if (isNamesOpen) {
        const namesRow = document.createElement('div');
        namesRow.className = 'team-names-row';
        team.nations.forEach((_id, slotIdx) => {
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'setup-input ball-name-input';
          input.maxLength = MAX_BALL_NAME_LEN;
          input.placeholder = shownNames[slotIdx];
          input.value = team.ballNames?.[slotIdx] ?? '';
          input.setAttribute('aria-label', `Name for ${team.name} ball ${slotIdx + 1}`);
          input.addEventListener('input', () => {
            const names = team.ballNames ?? [];
            while (names.length < team.nations.length) names.push('');
            names[slotIdx] = input.value;
            team.ballNames = names;
            // Refresh in place (no re-render) so focus survives Tab between boxes.
            const resolved = ballNames(team.nations, names);
            chipLabels.forEach((l, i) => {
              l.textContent = resolved[i];
            });
            nameInputs.forEach((inp, i) => {
              inp.placeholder = resolved[i];
            });
          });
          nameInputs.push(input);
          const look = document.createElement('div');
          look.className = 'team-ball-look';
          look.appendChild(input);
          look.appendChild(
            buildSkinSelect({
              label: `Skin for ${team.name} ball ${slotIdx + 1}`,
              nations: team.nations,
              skins: team.ballSkins,
              ball: slotIdx,
              progress: this.skinProgress(),
              onPick: (skins) => {
                team.ballSkins = skins;
                this.renderTeams();
              },
            }),
          );
          namesRow.appendChild(look);
        });
        card.appendChild(namesRow);
      }

      card.appendChild(this.buildIdentityRow(team));
      if (this.callbacks.teamLibrary?.online()) {
        card.appendChild(this.buildLibraryRow(team));
        if (this.callbacks.media) {
          card.appendChild(
            buildTeamMediaControls(team, { ...this.callbacks.media, jobs: this.mediaJobs, onChange: () => this.renderTeams() }),
          );
        }
      }

      // Expandable nation picker grid
      if (!isPickerOpen) this.pickerNoticeEl.delete(team);
      else {
        const pickerGrid = document.createElement('div');
        pickerGrid.className = 'nation-picker-grid';
        const isFull = team.nations.length >= cap;

        for (const nation of ROSTER) {
          const pickBtn = document.createElement('button');
          pickBtn.type = 'button';
          pickBtn.className = 'nation-pick-btn';
          pickBtn.disabled = isFull;
          pickBtn.dataset.nationId = nation.id;
          pickBtn.title = isFull
            ? `Team full (${cap} max with ${this.teams.length} teams)`
            : `Add ${nation.name} to ${team.name}`;

          const flagUrl = safeMiniFlagUrl(nation.id);
          if (flagUrl) {
            const img = document.createElement('img');
            img.className = 'nation-pick-flag';
            img.src = flagUrl;
            img.alt = nation.name;
            pickBtn.appendChild(img);
          }

          const nameSpan = document.createElement('span');
          nameSpan.className = 'nation-pick-name';
          nameSpan.textContent = nation.name;
          pickBtn.appendChild(nameSpan);

          const shapeBadge = SHAPE_BADGES[nation.shape];
          if (shapeBadge) {
            const badge = document.createElement('span');
            badge.className = 'nation-shape-badge';
            badge.textContent = shapeBadge;
            pickBtn.appendChild(badge);
          }

          pickBtn.addEventListener('click', (e) => {
            blurTarget(e);
            if (team.nations.length >= cap) return;
            team.nations.push(nation.id);
            if (team.ballNames) team.ballNames.push('');
            this.renderTeams();
          });

          pickerGrid.appendChild(pickBtn);
        }

        this.appendCustomCountryTiles(pickerGrid, team, isFull, cap);
        card.appendChild(pickerGrid);
        const notice = document.createElement('div');
        notice.className = 'nation-picker-notice';
        notice.setAttribute('role', 'status');
        card.appendChild(notice);
        this.pickerNoticeEl.set(team, notice);
        if (this.countryEditor?.team === team) card.appendChild(this.countryEditor.el);
      }

      this.teamListEl.appendChild(card);
    });
    this.updateCrowding();
    this.updateFortTeamGuard();
    this.mapSelector.setResolvedTeamCountries(this.getResolvedTeamCountries());
    if (this.initialized && (this.selectedCustomMapId === null || this.gameMode === 'forts')) {
      this.emitPreviewChange();
    }
  }

  private appendCustomCountryTiles(grid: HTMLElement, team: TeamConfig, isFull: boolean, cap: number): void {
    const lib = this.callbacks.countryLibrary;
    if (!lib) return;
    const add = (nationId: string): void => {
      if (team.nations.length >= cap) return;
      team.nations.push(nationId);
      if (team.ballNames) team.ballNames.push('');
    };
    for (const entry of lib.list()) {
      const { name, flag } = entry.country;
      const wrap = document.createElement('div');
      wrap.className = 'nation-pick-custom';
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'nation-pick-btn nation-pick-btn-custom';
      pick.disabled = isFull;
      pick.dataset.nationId = entry.nationId;
      pick.title = isFull ? `Team full (${cap} max with ${this.teams.length} teams)` : `Add ${name} to ${team.name}`;
      if (flag) {
        const img = document.createElement('img');
        img.className = 'nation-pick-flag';
        img.src = assetUrl(flag);
        img.alt = '';
        pick.appendChild(img);
      }
      const nameSpan = document.createElement('span');
      nameSpan.className = 'nation-pick-name';
      nameSpan.textContent = `★ ${name}`;
      pick.appendChild(nameSpan);
      pick.addEventListener('click', (e) => {
        blurTarget(e);
        add(entry.nationId);
        this.renderTeams();
      });
      wrap.appendChild(pick);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'nation-pick-del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Delete country ${name}`);
      let armTimer: ReturnType<typeof setTimeout> | null = null;
      del.addEventListener('click', (e) => {
        blurTarget(e);
        if (armTimer === null) {
          del.textContent = 'Delete?';
          del.setAttribute('aria-label', `Confirm delete country ${name}`);
          armTimer = setTimeout(() => {
            armTimer = null;
            del.textContent = '×';
            del.setAttribute('aria-label', `Delete country ${name}`);
          }, 3000);
          return;
        }
        clearTimeout(armTimer);
        armTimer = null;
        del.disabled = true;
        void lib
          .remove(entry.id)
          .catch(() => ({ ok: false }))
          .then((r) => {
            if (r.ok) this.renderTeams();
            else this.teamNotice(team, 'Country delete failed.', true);
          })
          .finally(() => {
            del.textContent = '×';
            del.setAttribute('aria-label', `Delete country ${name}`);
            del.disabled = false;
          });
      });
      wrap.appendChild(del);
      grid.appendChild(wrap);
    }

    const online = lib.online() && !!this.callbacks.media;
    const fresh = document.createElement('button');
    fresh.type = 'button';
    fresh.className = 'nation-pick-btn nation-pick-new';
    fresh.textContent = '＋ New country';
    fresh.disabled = !online;
    fresh.title = online ? 'Make your own country' : "Needs the game server's library";
    fresh.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.countryEditor) this.countryEditor.team = team; // one editor: move it, keeping its fields
      else {
        const ed: { team: TeamConfig; el: HTMLElement } = {
          team,
          el: buildCountryEditor({
            uploadPicture: this.callbacks.media!.uploadPicture,
            createPreview: this.callbacks.createCountryPreview,
            save: (c) => lib.save(c),
            onDone: (savedId) => {
              if (this.countryEditor !== ed) return;
              this.countryEditor = null;
              let full = false;
              if (savedId) {
                const t = ed.team;
                const room = teamSizeCap(this.teams.length) - t.nations.length;
                if (room > 0) {
                  t.nations.push(customNationId(savedId));
                  if (t.ballNames) t.ballNames.push('');
                } else full = true;
              }
              this.renderTeams();
              if (full) this.teamNotice(ed.team, 'Saved to your library, but the team is full.');
            },
          }),
        };
        this.countryEditor = ed;
      }
      this.renderTeams();
    });
    grid.appendChild(fresh);
  }

  private skinProgress(): SkinProgress {
    return this.callbacks.skinProgress?.() ?? loadSkinProgress();
  }

  private buildIdentityRow(team: TeamConfig): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'team-identity-row';
    const skinField = document.createElement('label');
    skinField.className = 'team-identity-field';
    const skinText = document.createElement('span');
    skinText.textContent = 'Team skin';
    skinField.appendChild(skinText);
    skinField.appendChild(
      buildSkinSelect({
        label: `Team skin for ${team.name}`,
        nations: team.nations,
        skins: team.ballSkins,
        progress: this.skinProgress(),
        onPick: (skins) => {
          team.ballSkins = skins;
          this.renderTeams();
        },
      }),
    );
    row.appendChild(skinField);
    const field = <T extends string>(
      label: string,
      aria: string,
      ids: readonly T[],
      labels: Record<T, string>,
      current: T,
      set: (v: T) => void,
      preview?: { aria: string; fire: (v: string) => void },
      uploaded?: { label: string; media: 'grave' | 'victory' | 'loser' },
    ): void => {
      const wrap = document.createElement('label');
      wrap.className = 'team-identity-field';
      const text = document.createElement('span');
      text.textContent = label;
      const select = document.createElement('select');
      select.className = 'setup-select';
      select.setAttribute('aria-label', `${aria} for ${team.name}`);
      for (const id of ids) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = labels[id];
        select.appendChild(opt);
      }
      const hasUploaded = !!uploaded && !!team.media?.[uploaded.media];
      if (uploaded && hasUploaded) {
        const opt = document.createElement('option');
        opt.value = 'uploaded';
        opt.textContent = uploaded.label;
        select.appendChild(opt);
      }
      select.value = hasUploaded ? 'uploaded' : current;
      select.addEventListener('change', () => {
        if (select.value === 'uploaded') return;
        if (uploaded && team.media?.[uploaded.media]) {
          delete team.media[uploaded.media];
          const opt = Array.from(select.children).find((o) => (o as HTMLOptionElement).value === 'uploaded');
          if (opt) select.removeChild(opt);
        }
        set(select.value as T);
      });
      wrap.appendChild(text);
      wrap.appendChild(select);
      if (preview) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm sound-preview-btn';
        btn.textContent = '\u25B6';
        btn.setAttribute('aria-label', preview.aria);
        btn.addEventListener('click', (e) => {
          blurTarget(e);
          preview.fire(select.value);
        });
        wrap.appendChild(btn);
      }
      row.appendChild(wrap);
    };
    field('Grave', 'Grave style', GRAVE_STYLES, GRAVE_LABELS, team.graveStyle ?? 'headstone', (v) => {
      team.graveStyle = v;
    }, undefined, { label: 'Uploaded picture', media: 'grave' });
    field('Win', 'Victory sound', VICTORY_SOUNDS, VICTORY_LABELS, team.victorySound ?? 'fanfare', (v) => {
      team.victorySound = v;
    }, { aria: `Preview victory sound for ${team.name}`, fire: (v) => this.previewClipOrBuiltIn('victory', v, team) },
    { label: 'Uploaded clip', media: 'victory' });
    field('Lose', 'Loser sound', LOSER_SOUNDS, LOSER_LABELS, team.loserSound ?? 'trombone', (v) => {
      team.loserSound = v;
    }, { aria: `Preview loser sound for ${team.name}`, fire: (v) => this.previewClipOrBuiltIn('loser', v, team) },
    { label: 'Uploaded clip', media: 'loser' });
    return row;
  }

  private previewClipOrBuiltIn(kind: 'victory' | 'loser', v: string, team: TeamConfig): void {
    if (v !== 'uploaded') {
      this.callbacks.onPreviewTeamSound?.(kind, v as VictorySoundId | LoserSoundId);
      return;
    }
    const clip = team.media?.[kind];
    const builtIn = kind === 'victory' ? team.victorySound ?? 'fanfare' : team.loserSound ?? 'trombone';
    if (clip) this.callbacks.onPreviewTeamSound?.(kind, builtIn, assetUrl(clip));
  }

  /** Re-render the team cards (call after the team library has refreshed). */
  refreshTeamLibrary(): void {
    this.renderTeams();
  }

  /** Says text in the announcer; a repeat gets a trailing NBSP toggled so the text still changes. */
  private announce(text: string): void {
    this.announcer.textContent = text + (this.announcer.textContent === text ? '\u00a0' : '');
  }

  private buildLibraryRow(team: TeamConfig): HTMLElement {
    const lib = this.callbacks.teamLibrary!;
    const wrap = document.createElement('div');
    wrap.className = 'team-library-actions';
    const status = document.createElement('span');
    status.className = 'team-library-status';
    status.textContent = this.libraryStatus.get(team) ?? '';
    this.libraryStatusEl.set(team, status);
    // Writes go to the team's current span, so a result landing after a re-render is not lost.
    const say = (text: string): void => {
      this.libraryStatus.set(team, text);
      this.libraryStatusEl.get(team)!.textContent = text;
      this.announce(text);
    };
    const mk = (label: string, aria: string, onClick: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-sm';
      b.textContent = label;
      b.setAttribute('aria-label', `${aria} ${team.name}`);
      b.addEventListener('click', (e) => {
        blurTarget(e);
        onClick();
      });
      wrap.appendChild(b);
      return b;
    };
    const load = mk('\uD83D\uDCDA Load', 'Load a saved team into', () => {
      if (this.openLibraryMenus.has(team)) this.openLibraryMenus.delete(team);
      else this.openLibraryMenus.add(team);
      this.renderTeams();
    });
    load.disabled = !!this.mediaJobs.get(team)?.busy;
    const save = mk('\uD83D\uDCBE Save', 'Save team', () => {
      save.disabled = true;
      say('Saving\u2026');
      const saved: SavedTeam = {
        name: team.name.trim() || 'Team',
        nations: [...team.nations],
        ballNames: cleanBallNames(team),
        ...(cleanSkins(team.ballSkins).length > 0 && { ballSkins: cleanSkins(team.ballSkins) }),
        graveStyle: team.graveStyle ?? 'headstone',
        victorySound: team.victorySound ?? 'fanfare',
        loserSound: team.loserSound ?? 'trombone',
        media: { ...(team.media ?? {}) },
      };
      // Id assigned before the request: a second Save (even from a re-rendered card) overwrites.
      const id = this.libraryIds.get(team) ?? newTeamId();
      this.libraryIds.set(team, id);
      void lib
        .save(saved, id)
        .then((r) => {
          if (r.ok) {
            // Live span only: the next re-render clears it.
            this.libraryStatus.delete(team);
            this.libraryStatusEl.get(team)!.textContent = 'Saved \u2713';
            this.announce('Saved \u2713');
          }
          else say(r.error);
        })
        .catch((e: unknown) => {
          say(e instanceof Error ? e.message : 'Save failed.');
        })
        .finally(() => {
          save.disabled = false;
        });
    });
    wrap.appendChild(status);
    if (this.openLibraryMenus.has(team)) {
      wrap.appendChild(
        buildTeamLibraryMenu({
          items: lib.list(),
          onPick: (id) => {
            const d = lib.list().find((i) => i.id === id)?.data;
            if (!d) return;
            team.name = d.name;
            registerCustomNations(d.customNations ?? {});
            team.nations = [...d.nations];
            team.ballNames = [...d.ballNames];
            team.ballSkins = [...(d.ballSkins ?? [])];
            team.graveStyle = d.graveStyle;
            team.victorySound = d.victorySound;
            team.loserSound = d.loserSound;
            team.media = { ...d.media };
            this.libraryIds.set(team, id);
            this.openLibraryMenus.delete(team);
            this.renderTeams();
          },
          onDelete: (id) =>
            lib.remove(id).then(
              (r) => {
                if (r.ok) this.renderTeams();
                else say(r.error);
              },
              (e: unknown) => {
                say(e instanceof Error ? e.message : 'Delete failed.');
              },
            ),
        }),
      );
    }
    return wrap;
  }

  private updateCrowding(): void {
    if (!this.crowdingEl) return;
    const selected = this.customMaps.find((m) => m.id === this.selectedCustomMapId);
    const size = selected ? selected.mapSize : this.mapSize;
    const n = this.teams.length;
    const total = this.teams.reduce((sum, t) => sum + Math.min(t.nations.length, teamSizeCap(n)), 0);
    const crowded = size === 'small' && total > CROWDED_SMALL_MAP_BALLS;
    this.crowdingEl.textContent = crowded ? `\u26A0 Crowded: ${total} balls on a Small map` : '';
    this.crowdingEl.style.display = crowded ? '' : 'none';
  }

  private getResolvedTeamCountries(): CountryMapId[] {
    const seed = this.seed.trim() || 'clay-1914';
    return resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      this.teams,
      seed,
    ).countries;
  }

  private handleMapSelectionChange(change: MapSelectionChange): void {
    if (this.selectedCustomMapId !== null) return;

    const wasSingleCountry =
      this.preset === 'country' && this.countryMap?.layout === 'single';
    const isNextSingleCountry =
      change.preset === 'country' && change.countryMap?.layout === 'single';

    this.preset = change.preset;
    this.countryMap = change.countryMap
      ? {
          ...change.countryMap,
          countries: [...change.countryMap.countries],
        }
      : undefined;

    if (isNextSingleCountry && change.suggestedBiome) {
      if (!wasSingleCountry || this.biome === this.lastSuggestedSingleBiome) {
        this.biome = change.suggestedBiome;
      }
      this.lastSuggestedSingleBiome = change.suggestedBiome;
    } else {
      this.lastSuggestedSingleBiome = null;
    }

    this.syncMapAndRulesDom();
    this.emitPreviewImmediate();
  }

  private computePreviewKey(params: PreviewParams): string {
    const resolvedKey =
      params.gameMode === 'classic' && params.preset === 'country'
        ? countryMapKey(params.resolvedCountryMap)
        : '';
    const modeKey =
      params.gameMode === 'forts'
        ? `forts|${params.fortTemplate}|${params.teamCount}`
        : params.gameMode === 'side'
          ? `side|${params.stripStyle}`
          : 'classic';
    return `${params.seed}|${modeKey}|${params.ropeAnchors ? 'ropes' : ''}|${params.sea ?? ''}|${params.preset}|${params.biome}|${params.mapSize}|${resolvedKey}`;
  }

  private emitPreviewChange(): void {
    const params = this.getPreviewParams();
    const key = this.computePreviewKey(params);
    if (key === this.lastPreviewKey) return;
    this.lastPreviewKey = key;
    this.callbacks.onPreviewChange(params);
  }

  private scheduleSeedPreview(): void {
    this.clearSeedDebounce();
    this.seedDebounceTimer = setTimeout(() => {
      this.seedDebounceTimer = null;
      this.mapSelector.setResolvedTeamCountries(this.getResolvedTeamCountries());
      this.emitPreviewChange();
    }, SEED_DEBOUNCE_MS);
  }

  private emitPreviewImmediate(): void {
    this.clearSeedDebounce();
    this.mapSelector.setResolvedTeamCountries(this.getResolvedTeamCountries());
    this.emitPreviewChange();
  }

  private clearSeedDebounce(): void {
    if (this.seedDebounceTimer !== null) {
      clearTimeout(this.seedDebounceTimer);
      this.seedDebounceTimer = null;
    }
  }

  show(): void {
    this.root.style.display = 'flex';
  }

  hide(): void {
    this.clearSeedDebounce();
    this.clearCustomMapNotice();
    this.root.style.display = 'none';
  }

  getPreviewParams(): PreviewParams {
    const seed = this.seed.trim() || 'clay-1914';
    const strip = {
      ...(this.gameMode === 'side'
        ? { stripStyle: this.stripStyle, ropeAnchors: this.ropeAnchors }
        : this.ropeAnchors
          ? { ropeAnchors: true } // 3D: said only when on
          : {}),
      sea: this.sea,
    };
    if (this.preset !== 'country') {
      return {
        seed,
        preset: this.preset,
        biome: this.biome,
        mapSize: this.mapSize,
        gameMode: this.gameMode,
        fortTemplate: this.fortTemplate,
        teamCount: this.teams.length,
        ...strip,
      };
    }
    const countryMap: CountryMapConfig = this.countryMap
      ? {
          ...this.countryMap,
          countries: [...this.countryMap.countries],
        }
      : { layout: 'single', countries: ['italy'] };
    const resolvedCountryMap = resolveCountryMap(countryMap, this.teams, seed);
    return {
      seed,
      preset: this.preset,
      biome: this.biome,
      mapSize: this.mapSize,
      gameMode: this.gameMode,
      fortTemplate: this.fortTemplate,
      teamCount: this.teams.length,
      ...strip,
      countryMap,
      resolvedCountryMap,
    };
  }

  getCurrentConfig(): MatchConfig {
    const preview = this.getPreviewParams();
    const selectedCustom =
      this.selectedCustomMapId !== null
        ? this.customMaps.find((m) => m.id === this.selectedCustomMapId) ?? null
        : null;

    const config: MatchConfig = {
      seed: preview.seed,
      gameMode: this.gameMode,
      fortTemplate: this.fortTemplate,
      ...(this.gameMode === 'side'
        ? { stripStyle: this.stripStyle, ropeAnchors: this.ropeAnchors }
        : this.ropeAnchors
          ? { ropeAnchors: true }
          : {}),
      ...(selectedCustom ? {} : { sea: this.sea }),
      preset: preview.preset,
      biome: selectedCustom ? selectedCustom.biome : preview.biome,
      mapSize: selectedCustom ? selectedCustom.mapSize : preview.mapSize,
      ...(preview.preset === 'country' && preview.countryMap
        ? {
            countryMap: {
              ...preview.countryMap,
              countries: [...preview.countryMap.countries],
            },
          }
        : {}),
      turnSeconds: this.turnSeconds,
      retreatSeconds: this.retreatSeconds,
      ballSelect: this.ballSelect,
      gunGame: this.gunGame,
      startHp: this.startHp,
      ammo: { ...this.ammo },
      suddenDeathRound: this.suddenDeathRound,
      suddenDeathOneHp: this.suddenDeathOneHp,
      crateIntervalTurns: DEFAULT_CRATE_INTERVAL_TURNS,
      fogOfWar: this.fogOfWar,
      fogVisionRadius: this.fogVisionRadius,
      superWeapons: this.superWeapons,
      teams: this.teams.map((t, idx) => {
        const names = cleanBallNames(t);
        return capTeamRoster(
          {
            name: t.name.trim() || `Team ${idx + 1}`,
            color: t.color,
            isCpu: t.isCpu,
            cpuDifficulty: t.cpuDifficulty,
            nations: [...t.nations],
            ...(names.length > 0 ? { ballNames: names } : {}),
            ...(cleanSkins(t.ballSkins).length > 0 ? { ballSkins: cleanSkins(t.ballSkins) } : {}),
            graveStyle: t.graveStyle ?? 'headstone',
            victorySound: t.victorySound ?? 'fanfare',
            loserSound: t.loserSound ?? 'trombone',
            ...(t.media && Object.keys(t.media).length > 0 ? { media: { ...t.media } } : {}),
          },
          this.teams.length,
        );
      }),
    };

    if (selectedCustom) {
      config.customMapId = selectedCustom.id;
      config.customMapName = selectedCustom.name;
      config.customWaterLevel = selectedCustom.waterLevel;
    }

    return config;
  }

  dispose(): void {
    this.clearDeleteConfirmTimer();
    this.clearSeedDebounce();
    this.clearCustomMapNotice();
    if (this.root.parentNode) {
      this.root.parentNode.removeChild(this.root);
    }
  }
}
