import type { SkinId } from '../sim/game/Skins';
import { getMiniFlagDataUrl } from '../render/FlagCanvas';
import { gunStepLabel } from '../sim/game/GunGame';
import { PhraseMenu } from './PhraseMenu';
import type { CameraMode } from '../render/HybridCamera';
import { BRIDGE_SHAPE_LABELS } from '../sim/game/BridgeBuilder';
import { effectiveHp } from '../sim/game/Damage';
import { FORT_BUILDING_DEFS, FORT_CONSTRUCTIBLE_KINDS } from '../sim/game/FortBlueprints';
import {
  FORT_BRIDGE_CAP,
  FORT_BUILDING_CAP,
  FORT_WONDER_MIN_BUILDINGS,
} from '../sim/game/FortSystem';
import {
  UNIT_START_HP,
  fullHp,
  type BridgeShape,
  type ConstructibleFortKind,
  type MatchView,
  type WeaponId,
} from '../sim/game/Types';
import { isSubmerged } from '../sim/game/Shoes';
import { QUICK_BAR_WEAPONS, WEAPON_CATEGORIES, WEAPON_ORDER, WEAPONS } from '../sim/game/Weapons';
import { HpCountdown, pendingTint } from './hpCountdown';
import { TeamPanel } from './TeamPanel';
import { FirstHints } from './FirstHints';
import { isAwaitingTarget, isFreeTargetCamera, isTabletopForcedWeapon } from './targetPan';
import { touchWording } from './TouchControls';

export interface MatchHudNetStatus {
  roomCode: string;
  pingMs: number | null;
  bannerText?: string | null;
  bannerWarn?: boolean;
  /** Per team index: the connected player's name (online only). */
  teamControllers?: readonly (string | null)[];
  /** This player has no team and is only looking on. */
  watching?: boolean;
  /** Names of everyone looking on. */
  watchers?: readonly string[];
}

export interface MatchHudCallbacks {
  onSelectWeapon: (w: WeaponId) => void;
  onToggleCamera: () => void;
  onToggleFps?: () => void;
  onToggleLook?: () => void;
  onSkipTurn: () => void;
  onOpenPause: () => void;
  /** Test matches from the Level Editor only: end it and go back to the map. */
  onBackToEditor?: () => void;
  onToggleMute: () => void;
  onDetachJetpack?: () => void;
  onDetachPogo?: () => void;
  onDetachParachute?: () => void;
  onPhrase?: (index: number) => void;
  onFortSelectBuild?: (kind: ConstructibleFortKind) => void;
  onFortSelectUpgrade?: () => void;
  onFortSelectRepair?: () => void;
  onFortCancelPlacement?: () => void;
  onFortTrayToggle?: (open: boolean) => void;
}

/** Emoji weapon icons: zero-asset stand-ins until bespoke icon art exists. */
export const WEAPON_ICONS: Record<WeaponId, string> = {
  bazooka: '🚀',
  mortar: '🎇',
  homing: '🎯',
  falcon: '🦅',
  airstrike: '✈️',
  napalm_strike: '🔥',
  grenade: '🍍',
  cluster: '🍇',
  banana: '🍌',
  holy_grenade: '👼',
  poland_rocket: '🪐',
  molotov: '🍾',
  mustard_gas: '🤢',
  sticky_clay: '🍯',
  ram: '🐏',
  hussar: '🐎',
  babushka: '👵',
  bison: '🦬',
  dynamite: '🧨',
  mine: '⚠️',
  shotgun: '🔫',
  sniper: '🔭',
  smg: '⚡',
  bat: '🏏',
  uppercut: '🥊',
  poke: '👉',
  battle_axe: '🪓',
  blowtorch: '🔦',
  drill: '🪛',
  jetpack: '🎒',
  pogo: '🦘',
  rope: '🪢',
  teleport: '🌀',
  girder: '🌉',
  parachute: '🪂',
  freeze: '🧊',
  low_gravity: '🌙',
  running_shoes: '👟',
  ice_shoes: '⛸️',
  water_shoes: '🤿',
  climbing_shoes: '🧗',
  double_damage: '💪',
  radar: '🧭',
  obelisk: '🗿',
  earthquake: '🌋',
  nuke: '☢️',
  meteor_barrage: '☄️',
  orbital_laser: '📡',
  bomb_500kg: '💣',
};

const CONTROLS_LEGEND: ReadonlyArray<[string, string]> = [
  ['WASD', 'Roll'],
  ['Space', 'Hop / jump'],
  ['Space ×2', 'Backflip'],
  ['Shift+Space', 'Long jump (standing: backflip)'],
  ['Hold Space', 'Speed up CPU turn'],
  ['Drag / Q E', 'Turn camera'],
  ['Z', 'Free look'],
  ['Arrows', 'Slide view'],
  ['V', 'First person / sniper scope'],
  ['I J K L', 'Aim'],
  ['F', 'Hold to fire'],
  ['9', 'Rope'],
  ['Q E', 'Rope up / down'],
  ['B', 'Fort build'],
  ['Tab', 'Arsenal'],
  ['T', 'Switch ball'],
  ['Backspace', 'End retreat (×2: skip turn)'],
  ['G', 'Fuse / shape'],
  ['X', 'Detach'],
  ['C', 'Camera'],
  ['H', 'Recenter'],
  ['P', 'Say (online)'],
  ['Esc', 'Menu'],
];

/** Side View has one camera, walks left and right only and aims with the right button. */
const SIDE_CONTROLS_LEGEND: ReadonlyArray<[string, string]> = [
  ['A D', 'Roll'],
  ['Space', 'Hop / jump'],
  ['Space ×2', 'Backflip'],
  ['Shift+Space', 'Long jump (standing: backflip)'],
  ['Hold Space', 'Speed up CPU turn'],
  ['W S / I K', 'Aim'],
  ['Right-drag', 'Aim with mouse'],
  ['Arrows / drag', 'Look around'],
  ['Scroll', 'Zoom'],
  ['F', 'Hold to fire'],
  ['9', 'Rope'],
  ['Q E', 'Rope up / down'],
  ['Tab', 'Arsenal'],
  ['T', 'Switch ball'],
  ['Backspace', 'End retreat (×2: skip turn)'],
  ['G', 'Fuse / shape'],
  ['X', 'Detach'],
  ['H', 'Recenter'],
  ['P', 'Say (online)'],
  ['Esc', 'Menu'],
  ['Pad RT / A', 'Fire / jump'],
  ['Pad Y / Start', 'Weapons / menu'],
  ['Pad L stick click', 'First person / scope'],
];

const ropeLabel = (latches: number): string => `ROPE · ${latches} ${latches === 1 ? 'latch' : 'latches'} left`;

const QUICK_BAR_SET = new Set<WeaponId>(QUICK_BAR_WEAPONS);

/** Text that names keys, reworded on a touch screen. */
const inHandWords = (text: string): string =>
  globalThis.document?.documentElement?.classList?.contains('touch') ? touchWording(text) : text;

export const SIEGE_TOAST_MS = 3000;

const FORT_CARD_PERKS: Readonly<Record<ConstructibleFortKind, string>> = {
  watchtower: 'Fog vision + Sniper',
  turret: 'Overwatch + Airstrike',
  depot: 'Resupply + Cluster/TNT',
  bunker: 'Roof shelter (-35/-50%)',
  bridge: 'Cross chasm + link slot',
  wonder: 'Hold 3 rounds to win!',
};

interface FortCardNodes {
  button: HTMLButtonElement;
  unlockPill: HTMLSpanElement;
}

const MAX_WIND_STRENGTH = 10.0;

const COMPASS_SECTORS: ReadonlyArray<{ label: string }> = [
  { label: 'E' },
  { label: 'SE' },
  { label: 'S' },
  { label: 'SW' },
  { label: 'W' },
  { label: 'NW' },
  { label: 'N' },
  { label: 'NE' },
];

/** Dial angle (CSS degrees, 0 = right, clockwise) of a world XZ vector for a camera heading. */
function dialDeg(vx: number, vz: number, yaw: number): number {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const dx = vx * -fz + vz * fx;
  const dy = -(vx * fx + vz * fz);
  const deg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
  return deg === -180 ? 180 : deg;
}

/** A pitch for the readouts: whole degrees, always signed. */
const signedDeg = (deg: number): string => `${deg >= 0 ? '+' : ''}${deg}°`;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function blurTarget(e: Event): void {
  const el = e.currentTarget as HTMLElement | null;
  if (el && typeof el.blur === 'function') {
    el.blur();
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function safeMiniFlagUrl(nationId: string, skin?: SkinId): string {
  try {
    return getMiniFlagDataUrl(nationId, skin);
  } catch {
    return '';
  }
}

function formatAmmo(ammo: number): string {
  return Number.isFinite(ammo) ? String(ammo) : '∞';
}

function formatWindDirection(windX: number, windZ: number, pct: number): string {
  if (pct <= 0) {
    return '· Calm';
  }
  const angle = Math.atan2(windZ, windX);
  const normalized = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const sectorIdx = Math.round((normalized / (Math.PI * 2)) * 8) % 8;
  const sector = COMPASS_SECTORS[sectorIdx];
  return sector.label;
}

interface WeaponSlotNodes {
  button: HTMLButtonElement;
  ammoSpan: HTMLSpanElement;
}

interface ActionButton {
  btn: HTMLButtonElement;
  icon: HTMLSpanElement;
  label: HTMLSpanElement;
}

export class MatchHud {
  private readonly parent: HTMLElement;
  private readonly callbacks: MatchHudCallbacks;
  private readonly root: HTMLDivElement;

  // Turn banner (shown during TURN_INTRO)
  private turnBannerEl!: HTMLDivElement;
  private rectCache: { at: number; rects: DOMRect[] } | null = null;
  private turnBannerFlag!: HTMLImageElement;
  private turnBannerName!: HTMLDivElement;
  private turnBannerSub!: HTMLDivElement;

  // Top-left active unit card
  private unitCardEl!: HTMLDivElement;
  private unitFlagImg!: HTMLImageElement;
  private unitFlagKey = '|';
  private unitNameSpan!: HTMLSpanElement;
  private unitTeamSpan!: HTMLSpanElement;
  private unitHpSpan!: HTMLSpanElement;
  private unitHpFillEl!: HTMLDivElement;
  private readonly hpCounts = new HpCountdown();
  private unitPoisonBadgeSpan!: HTMLSpanElement;
  private overchargeBadgeSpan!: HTMLSpanElement;
  private lowgBadgeSpan!: HTMLSpanElement;
  private iceBadgeSpan!: HTMLSpanElement;
  private shoesBadgeSpan!: HTMLSpanElement;
  private chuteArmedBadgeSpan!: HTMLSpanElement;

  // Top-right wind + controls
  private windTextSpan!: HTMLSpanElement;
  private windArrowEl!: HTMLDivElement;
  private windNorthEl!: HTMLSpanElement;
  private viewYaw = Math.PI;
  private windBarFillEl!: HTMLDivElement;
  private controlsToggleBtn!: HTMLButtonElement;
  private controlsLegendEl!: HTMLDivElement;
  private controlsExpanded = false;

  // Top-center elements
  private roundBadgeEl!: HTMLDivElement;
  private clockEl!: HTMLDivElement;
  private timerEl!: HTMLDivElement;
  private sdBannerEl!: HTMLDivElement;
  private airstrikePromptEl!: HTMLDivElement;
  private siegeToastEl!: HTMLDivElement;
  private siegeToastTimer: ReturnType<typeof setTimeout> | null = null;

  // Center FPS Aim reticle elements
  private fpsReticleEl!: HTMLDivElement;
  private fpsChargeArcEl!: HTMLDivElement;
  private fpsPitchEl!: HTMLSpanElement;
  private fpsWindEl!: HTMLSpanElement;
  private fpsRangeEl!: HTMLSpanElement;
  private fpsHintEl!: HTMLDivElement;

  // Bottom-left team roster panel
  private readonly teamPanel = new TeamPanel();
  private firstHints!: FirstHints;
  private shownLegend: ReadonlyArray<[string, string]> | null = null;
  private phrases: PhraseMenu | null = null;
  private actionsEl!: HTMLDivElement;

  // Bottom-center weapon card, charge meter, hotbar & arsenal drawer
  private weaponIconEl!: HTMLSpanElement;
  private weaponLineEl!: HTMLDivElement;
  private weaponNameSpan!: HTMLSpanElement;
  private weaponAmmoSpan!: HTMLSpanElement;
  private tipLineEl!: HTMLDivElement;
  private arsenalDrawerEl!: HTMLDivElement;
  private arsenalDetailIcon!: HTMLSpanElement;
  private arsenalDetailName!: HTMLSpanElement;
  private arsenalDetailTip!: HTMLSpanElement;
  private arsenalDetailId: WeaponId | null = null;
  private arsenalDetailCrateOnly = false;
  private hoveredWeapon: WeaponId | null = null;
  private arsenalOpen = false;
  private fortTrayEl!: HTMLDivElement;
  private fortTrayStatusEl!: HTMLSpanElement;
  private readonly fortCards = new Map<ConstructibleFortKind, FortCardNodes>();
  private fortUpgradeBtn!: HTMLButtonElement;
  private fortUpgradeSubEl!: HTMLSpanElement;
  private fortRepairBtn!: HTMLButtonElement;
  private fortRepairSubEl!: HTMLSpanElement;
  private fortTrayOpen = false;
  private fortPlacementMode: 'build' | 'upgrade' | 'repair' | null = null;
  private fortBuildKind: ConstructibleFortKind | null = null;
  private jetpackActiveNow = false;
  private pogoActiveNow = false;

  // Online room pill & transient disconnect/reclaim banner (top-right)
  private netPillEl!: HTMLDivElement;
  private netBannerEl!: HTMLDivElement;
  private parachuteActiveNow = false;
  private chargeWrapEl!: HTMLDivElement;
  private chargeFillEl!: HTMLDivElement;
  private chargeMarkEl!: HTMLDivElement;
  private aimAngleEl!: HTMLDivElement;
  private bottomCenterEl!: HTMLDivElement;
  private readonly weaponSlots = new Map<WeaponId, WeaponSlotNodes>();
  private readonly arsenalItems = new Map<WeaponId, WeaponSlotNodes>();

  // Bottom-right action buttons
  private fortBuildToggle!: ActionButton;
  private arsenalToggle!: ActionButton;
  private camAction!: ActionButton;
  private fpsAction!: ActionButton;
  private lookAction!: ActionButton;
  private skipAction!: ActionButton;
  private muteAction!: ActionButton;
  private pauseBtn!: HTMLButtonElement;
  private editorBtn!: HTMLButtonElement;

  constructor(parent: HTMLElement, callbacks: MatchHudCallbacks) {
    this.parent = parent;
    this.callbacks = callbacks;

    this.root = el('div', 'hud-layer');
    this.root.style.display = 'none';

    this.buildTurnBanner();
    this.buildTopLeft();
    this.buildTopCenter();
    this.buildTopRight();
    this.buildFpsReticle();
    this.buildBottomLeft();
    this.buildBottomCenter();
    this.buildBottomRight();

    this.parent.appendChild(this.root);
  }

  private fillControlsLegend(legend: ReadonlyArray<[string, string]>): void {
    if (legend === this.shownLegend) return;
    this.shownLegend = legend;
    this.controlsLegendEl.textContent = '';
    for (const [key, action] of legend) {
      this.controlsLegendEl.appendChild(el('kbd', 'kbd', key));
      this.controlsLegendEl.appendChild(el('span', 'hud-controls-action', action));
    }
  }

  /** Right edge of the team panel as a share of the screen width, for framing Side View beside it. */
  leftPanelShare(): number {
    const right = this.teamPanel.root.getBoundingClientRect?.().right ?? 0;
    return typeof window === 'undefined' ? 0 : right / window.innerWidth;
  }

  private buildTurnBanner(): void {
    this.turnBannerEl = el('div', 'hud-turn-banner');
    this.turnBannerEl.style.display = 'none';
    this.turnBannerFlag = el('img', 'hud-turn-flag');
    this.turnBannerFlag.alt = '';
    const text = el('div', 'hud-turn-text');
    this.turnBannerName = el('div', 'hud-turn-name hud-outline');
    this.turnBannerSub = el('div', 'hud-turn-sub');
    text.appendChild(this.turnBannerName);
    text.appendChild(this.turnBannerSub);
    this.turnBannerEl.appendChild(this.turnBannerFlag);
    this.turnBannerEl.appendChild(text);
    this.root.appendChild(this.turnBannerEl);
  }

  private makeBadge(className: string, text: string, title: string): HTMLSpanElement {
    const badge = el('span', className, text);
    badge.title = title;
    badge.style.display = 'none';
    return badge;
  }

  private buildTopLeft(): void {
    const topLeft = el('div', 'hud-top-left');

    this.unitCardEl = el('div', 'hud-unit-card');
    this.unitFlagImg = el('img', 'hud-unit-flag');
    this.unitFlagImg.alt = '';

    const info = el('div', 'hud-unit-info');

    // Name row: <CountryName> <TeamTag> + status badges
    const lineUnit = el('div', 'hud-line-unit');
    this.unitNameSpan = el('span', 'hud-unit-name hud-outline');
    this.unitTeamSpan = el('span', 'hud-unit-team');

    this.unitPoisonBadgeSpan = this.makeBadge('hud-poison-badge', '☠', 'Poisoned (-5 HP/turn)');
    this.overchargeBadgeSpan = this.makeBadge(
      'hud-buff-badge hud-buff-overcharge',
      '2× DMG',
      'Overcharge (2× outgoing damage this turn)',
    );
    this.lowgBadgeSpan = this.makeBadge(
      'hud-buff-badge hud-buff-lowg',
      'LOW-G',
      'Lunar Boots (halved gravity this turn)',
    );
    this.iceBadgeSpan = this.makeBadge(
      'hud-buff-badge hud-buff-ice',
      '❄ ICE',
      'Permafrost Shell (invulnerable until next turn)',
    );
    this.shoesBadgeSpan = this.makeBadge('hud-buff-badge hud-buff-shoes', '', '');
    this.chuteArmedBadgeSpan = this.makeBadge(
      'hud-buff-badge hud-buff-chute',
      'CHUTE ARMED',
      'Glide Chute armed (auto-deploys when falling)',
    );

    lineUnit.appendChild(this.unitNameSpan);
    lineUnit.appendChild(this.unitTeamSpan);
    lineUnit.appendChild(this.unitPoisonBadgeSpan);
    lineUnit.appendChild(this.overchargeBadgeSpan);
    lineUnit.appendChild(this.lowgBadgeSpan);
    lineUnit.appendChild(this.iceBadgeSpan);
    lineUnit.appendChild(this.shoesBadgeSpan);
    lineUnit.appendChild(this.chuteArmedBadgeSpan);

    // HP bar row
    const hpRow = el('div', 'hud-hp-row');
    const hpTrack = el('div', 'hud-hp-track');
    this.unitHpFillEl = el('div', 'hud-hp-fill');
    hpTrack.appendChild(this.unitHpFillEl);
    this.unitHpSpan = el('span', 'hud-unit-hp');
    hpRow.appendChild(hpTrack);
    hpRow.appendChild(this.unitHpSpan);

    info.appendChild(lineUnit);
    info.appendChild(hpRow);
    this.unitCardEl.appendChild(this.unitFlagImg);
    this.unitCardEl.appendChild(info);
    topLeft.appendChild(this.unitCardEl);
    this.root.appendChild(topLeft);
  }

  private buildTopCenter(): void {
    const topCenter = el('div', 'hud-top-center');

    this.roundBadgeEl = el('div', 'hud-round-badge', 'Round 1');
    this.clockEl = el('div', 'hud-clock');
    this.timerEl = el('div', 'hud-timer hud-outline', '45s');
    this.clockEl.appendChild(this.timerEl);

    this.sdBannerEl = el('div');
    this.sdBannerEl.style.display = 'none';

    this.airstrikePromptEl = el(
      'div',
      'hud-airstrike-prompt',
      'Click island to drop Airstrike · [R] rotate sweep',
    );
    this.airstrikePromptEl.style.display = 'none';

    this.siegeToastEl = el('div', 'hud-siege-toast');
    this.siegeToastEl.setAttribute('role', 'status');
    this.siegeToastEl.style.display = 'none';

    topCenter.appendChild(this.roundBadgeEl);
    topCenter.appendChild(this.clockEl);
    topCenter.appendChild(this.sdBannerEl);
    topCenter.appendChild(this.airstrikePromptEl);
    topCenter.appendChild(this.siegeToastEl);
    this.firstHints = new FirstHints(topCenter); // last, so it sits below the prompts
    this.root.appendChild(topCenter);
  }

  private buildTopRight(): void {
    const topRight = el('div', 'hud-top-right');

    // Wind: compass dial + strength readout
    const wind = el('div', 'hud-wind');
    const dial = el('div', 'hud-wind-dial');
    this.windArrowEl = el('div', 'hud-wind-arrow', '➜');
    this.windNorthEl = el('span', 'hud-wind-north', 'N');
    dial.appendChild(this.windNorthEl);
    dial.appendChild(this.windArrowEl);

    const windInfo = el('div', 'hud-wind-info');
    windInfo.appendChild(el('span', 'hud-wind-label', 'Wind'));
    this.windTextSpan = el('span', 'hud-wind-text');
    const windTrack = el('div', 'hud-wind-bar-track');
    this.windBarFillEl = el('div', 'hud-wind-bar-fill');
    windTrack.appendChild(this.windBarFillEl);
    windInfo.appendChild(this.windTextSpan);
    windInfo.appendChild(windTrack);

    wind.appendChild(dial);
    wind.appendChild(windInfo);

    // Collapsible keycap controls legend (collapsed by default to keep the view clear)
    const controlsWrap = el('div', 'hud-controls-wrap');
    this.controlsToggleBtn = el('button', 'hud-controls-toggle hud-interactive', '⌨ Controls');
    this.controlsToggleBtn.type = 'button';
    this.controlsToggleBtn.title = 'Toggle controls legend';
    this.controlsToggleBtn.setAttribute('aria-label', 'Toggle controls legend');
    this.controlsToggleBtn.setAttribute('aria-expanded', 'false');
    this.controlsToggleBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.controlsExpanded = !this.controlsExpanded;
      this.controlsLegendEl.style.display = this.controlsExpanded ? 'grid' : 'none';
      this.controlsToggleBtn.classList.toggle('active', this.controlsExpanded);
      this.controlsToggleBtn.setAttribute('aria-expanded', String(this.controlsExpanded));
    });

    this.controlsLegendEl = el('div', 'hud-controls-legend');
    this.controlsLegendEl.style.display = 'none';
    this.fillControlsLegend(CONTROLS_LEGEND);

    controlsWrap.appendChild(this.controlsToggleBtn);
    controlsWrap.appendChild(this.controlsLegendEl);

    this.netPillEl = el('div', 'hud-net-pill hud-interactive'); // hover lists the watchers
    this.netPillEl.style.display = 'none';
    this.netBannerEl = el('div', 'hud-net-banner');
    this.netBannerEl.style.display = 'none';

    topRight.appendChild(this.buildSystemRow());
    topRight.appendChild(this.editorBtn); // its own line: the row above has no room left beside the turn timer
    topRight.appendChild(this.netPillEl);
    topRight.appendChild(this.netBannerEl);
    topRight.appendChild(wind);
    topRight.appendChild(controlsWrap);
    this.root.appendChild(topRight);
  }

  private buildFpsReticle(): void {
    this.fpsReticleEl = el('div', 'fps-reticle');
    this.fpsReticleEl.style.display = 'none';

    const ring = el('div', 'fps-reticle-ring');
    this.fpsChargeArcEl = el('div', 'fps-reticle-charge');
    ring.appendChild(this.fpsChargeArcEl);
    for (const side of ['top', 'bottom', 'left', 'right']) {
      ring.appendChild(el('div', `fps-tick fps-tick-${side}`));
    }
    ring.appendChild(el('div', 'fps-reticle-dot'));

    const telemetry = el('div', 'fps-telemetry hud-outline');
    this.fpsPitchEl = el('span', 'fps-pitch-readout', '+0°');
    this.fpsWindEl = el('span', 'fps-wind-readout', '0%');
    this.fpsRangeEl = el('span', 'fps-range-readout');
    this.fpsRangeEl.style.display = 'none';
    telemetry.appendChild(this.fpsPitchEl);
    telemetry.appendChild(this.fpsWindEl);
    telemetry.appendChild(this.fpsRangeEl);

    this.fpsHintEl = el(
      'div',
      'fps-hint hud-outline',
      'Drag or [Arrows] aim · [Z] look around · [Wheel] zoom · [F] hold to fire · [V] exit FPS',
    );

    this.fpsReticleEl.appendChild(ring);
    this.fpsReticleEl.appendChild(telemetry);
    this.fpsReticleEl.appendChild(this.fpsHintEl);
    this.root.appendChild(this.fpsReticleEl);
  }

  private buildBottomLeft(): void {
    const bottomLeft = el('div', 'hud-bottom-left');
    bottomLeft.appendChild(this.teamPanel.root);
    this.root.appendChild(bottomLeft);
  }

  private selectFromUi(weaponId: WeaponId): void {
    if (weaponId === 'jetpack' && this.jetpackActiveNow) {
      this.callbacks.onDetachJetpack?.();
      return;
    }
    if (weaponId === 'pogo' && this.pogoActiveNow) {
      this.callbacks.onDetachPogo?.();
      return;
    }
    if (weaponId === 'parachute' && this.parachuteActiveNow) {
      this.callbacks.onDetachParachute?.();
      return;
    }
    this.callbacks.onSelectWeapon(weaponId);
  }

  private buildBottomCenter(): void {
    const bottomCenter = el('div', 'hud-bottom-center');
    this.bottomCenterEl = bottomCenter;

    // Arsenal drawer: one row per category, icon tiles, hover detail strip
    this.arsenalDrawerEl = el('div', 'arsenal-drawer hud-interactive');
    this.arsenalDrawerEl.style.display = 'none';

    const drawerHead = el('div', 'arsenal-drawer-header');
    drawerHead.appendChild(el('span', 'arsenal-drawer-title', `Arsenal · ${WEAPON_ORDER.length}`));
    const closeHint = el('span', 'arsenal-drawer-hint');
    closeHint.appendChild(el('kbd', 'kbd', 'Tab'));
    closeHint.appendChild(el('span', '', ' or '));
    closeHint.appendChild(el('kbd', 'kbd', 'Esc'));
    closeHint.appendChild(el('span', '', ' to close'));
    drawerHead.appendChild(closeHint);
    // touch screens have no Tab or Esc (shown only there)
    const close = el('button', 'arsenal-close', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close the weapon list');
    close.addEventListener('click', (e) => {
      blurTarget(e);
      this.closeArsenalDrawer();
    });
    drawerHead.appendChild(close);
    this.arsenalDrawerEl.appendChild(drawerHead);

    const drawerGrid = el('div', 'arsenal-grid');
    for (const cat of WEAPON_CATEGORIES) {
      const catEl = el('div', 'arsenal-category');
      catEl.style.borderLeftColor = cat.accent;

      const catHead = el('div', 'arsenal-cat-head', cat.label);
      catHead.style.color = cat.accent;
      catEl.appendChild(catHead);

      const listEl = el('div', 'arsenal-cat-list');
      for (const weaponId of cat.weapons) {
        const def = WEAPONS[weaponId];
        const itemBtn = el(
          'button',
          def.category === 'super' ? 'arsenal-item super-item' : 'arsenal-item',
        );
        itemBtn.type = 'button';
        itemBtn.dataset.weaponId = weaponId;
        itemBtn.title =
          def.category === 'super' && def.initialAmmo <= 0
            ? 'Crate only'
            : `${def.name} — ${def.tip}`;

        if (def.category === 'super') {
          itemBtn.appendChild(el('span', 'aitem-super-tag', 'SUPER'));
        }
        const ammoSpan = el('span', 'aitem-ammo', formatAmmo(def.initialAmmo));
        itemBtn.appendChild(el('span', 'aitem-icon', WEAPON_ICONS[weaponId]));
        itemBtn.appendChild(el('span', 'aitem-name', def.name));
        itemBtn.appendChild(ammoSpan);

        itemBtn.addEventListener('click', (e) => {
          blurTarget(e);
          this.selectFromUi(weaponId);
          this.closeArsenalDrawer();
        });
        const hover = (): void => {
          this.hoveredWeapon = weaponId;
          const isCrateOnly =
            def.category === 'super' && itemBtn.classList.contains('empty');
          this.renderArsenalDetail(weaponId, isCrateOnly);
        };
        itemBtn.addEventListener('mouseenter', hover);
        itemBtn.addEventListener('focus', hover);
        itemBtn.addEventListener('mouseleave', () => {
          this.hoveredWeapon = null;
        });

        this.arsenalItems.set(weaponId, { button: itemBtn, ammoSpan });
        listEl.appendChild(itemBtn);
      }

      catEl.appendChild(listEl);
      drawerGrid.appendChild(catEl);
    }
    this.arsenalDrawerEl.appendChild(drawerGrid);

    const detail = el('div', 'arsenal-detail');
    this.arsenalDetailIcon = el('span', 'arsenal-detail-icon');
    this.arsenalDetailName = el('span', 'arsenal-detail-name');
    this.arsenalDetailTip = el('span', 'arsenal-detail-tip');
    detail.appendChild(this.arsenalDetailIcon);
    detail.appendChild(this.arsenalDetailName);
    detail.appendChild(this.arsenalDetailTip);
    this.arsenalDrawerEl.appendChild(detail);

    // Single-row Fort Build Tray (Forts Siege only)
    this.fortTrayEl = el('div', 'fort-build-tray hud-interactive');
    this.fortTrayEl.style.display = 'none';

    const fortHead = el('div', 'fort-tray-header');
    fortHead.appendChild(el('span', 'fort-tray-title', '🏰 Fort Construction'));
    this.fortTrayStatusEl = el('span', 'fort-tray-status', 'Buildings 0/5 · Bridges 0/2');
    fortHead.appendChild(this.fortTrayStatusEl);
    const fortCloseHint = el('span', 'arsenal-drawer-hint');
    fortCloseHint.appendChild(el('kbd', 'kbd', 'B'));
    fortCloseHint.appendChild(el('span', '', ' or '));
    fortCloseHint.appendChild(el('kbd', 'kbd', 'Esc'));
    fortCloseHint.appendChild(el('span', '', ' to close'));
    fortHead.appendChild(fortCloseHint);
    this.fortTrayEl.appendChild(fortHead);

    const fortRow = el('div', 'fort-tray-row');
    for (const kind of FORT_CONSTRUCTIBLE_KINDS) {
      const def = FORT_BUILDING_DEFS[kind];
      const cardBtn = el('button', 'fort-card');
      cardBtn.type = 'button';
      cardBtn.dataset.fortKind = kind;
      cardBtn.setAttribute('data-fort-kind', kind);
      cardBtn.title = `${def.name} (${def.hpByLevel[1]} HP) — ${def.tip}`;

      const topLine = el('div', 'fort-card-top');
      topLine.appendChild(el('span', 'fort-card-icon', def.icon));
      topLine.appendChild(el('span', 'fort-card-hp', `${def.hpByLevel[1]} HP`));

      const nameEl = el('div', 'fort-card-name', def.name);
      const perkEl = el('div', 'fort-card-perk', FORT_CARD_PERKS[kind]);
      const unlockPill = el('span', 'fort-card-unlock', '1st: +unlock');
      unlockPill.style.display = 'none';

      cardBtn.appendChild(topLine);
      cardBtn.appendChild(nameEl);
      cardBtn.appendChild(perkEl);
      cardBtn.appendChild(unlockPill);

      cardBtn.addEventListener('click', (e) => {
        blurTarget(e);
        if (cardBtn.disabled) return;
        this.setFortPlacementMode('build', kind);
        this.callbacks.onFortSelectBuild?.(kind);
      });

      this.fortCards.set(kind, { button: cardBtn, unlockPill });
      fortRow.appendChild(cardBtn);
    }

    const fortActions = el('div', 'fort-tray-actions');

    this.fortUpgradeBtn = el('button', 'fort-action-card');
    this.fortUpgradeBtn.type = 'button';
    this.fortUpgradeBtn.dataset.fortAction = 'upgrade';
    this.fortUpgradeBtn.setAttribute('data-fort-action', 'upgrade');
    this.fortUpgradeBtn.title = 'Upgrade a connected Lv.1 building to Lv.2';
    this.fortUpgradeBtn.appendChild(el('span', 'fort-action-title', '⬆ Upgrade (Lv.2)'));
    this.fortUpgradeSubEl = el('span', 'fort-action-sub', '+50% HP & Lv.2 perk');
    this.fortUpgradeBtn.appendChild(this.fortUpgradeSubEl);
    this.fortUpgradeBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.fortUpgradeBtn.disabled) return;
      this.setFortPlacementMode('upgrade');
      this.callbacks.onFortSelectUpgrade?.();
    });

    this.fortRepairBtn = el('button', 'fort-action-card');
    this.fortRepairBtn.type = 'button';
    this.fortRepairBtn.dataset.fortAction = 'repair';
    this.fortRepairBtn.setAttribute('data-fort-action', 'repair');
    this.fortRepairBtn.title = 'Repair a damaged connected building or Keep (+30% HP)';
    this.fortRepairBtn.appendChild(el('span', 'fort-action-title', '🔧 Repair (+30%)'));
    this.fortRepairSubEl = el('span', 'fort-action-sub', '+30% HP · 3r CD');
    this.fortRepairBtn.appendChild(this.fortRepairSubEl);
    this.fortRepairBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.fortRepairBtn.disabled) return;
      this.setFortPlacementMode('repair');
      this.callbacks.onFortSelectRepair?.();
    });

    fortActions.appendChild(this.fortUpgradeBtn);
    fortActions.appendChild(this.fortRepairBtn);
    fortRow.appendChild(fortActions);
    this.fortTrayEl.appendChild(fortRow);

    // Hold-to-charge power / Fuel / Dig Timer meter
    this.chargeWrapEl = el('div', 'charge-bar-wrap hidden-meter');
    this.chargeFillEl = el('div', 'charge-bar-fill');
    this.chargeMarkEl = el('div', 'charge-bar-mark');
    this.chargeWrapEl.appendChild(this.chargeFillEl);
    this.chargeWrapEl.appendChild(this.chargeMarkEl);
    this.aimAngleEl = el('div', 'hud-aim-angle');

    // Equipped weapon card: icon + name/ammo + one-line tip
    const weaponCard = el('div', 'hud-weapon-card');
    this.weaponIconEl = el('span', 'hud-weapon-icon');
    const weaponText = el('div', 'hud-weapon-text');
    this.weaponLineEl = el('div', 'hud-line-weapon');
    this.weaponNameSpan = el('span', 'hud-weapon-name');
    this.weaponAmmoSpan = el('span', 'hud-weapon-ammo');
    this.weaponLineEl.appendChild(this.weaponNameSpan);
    this.weaponLineEl.appendChild(this.weaponAmmoSpan);
    this.tipLineEl = el('div', 'hud-line-tip');
    weaponText.appendChild(this.weaponLineEl);
    weaponText.appendChild(this.tipLineEl);
    weaponCard.appendChild(this.weaponIconEl);
    weaponCard.appendChild(weaponText);
    // in the card, so it never floats over a ball standing low on the screen
    weaponCard.appendChild(this.aimAngleEl);

    // 9-slot quick weapon hotbar (1-9)
    const hotbar = el('div', 'weapon-hotbar hud-interactive');
    QUICK_BAR_WEAPONS.forEach((weaponId, idx) => {
      const def = WEAPONS[weaponId];
      const btn = el('button', 'weapon-slot');
      btn.type = 'button';
      btn.dataset.weaponId = weaponId;
      btn.title = `${idx + 1}. ${def.name} — ${def.tip}`;

      const topRow = el('div', 'wslot-top');
      const ammoSpan = el('span', 'wslot-ammo', formatAmmo(def.initialAmmo));
      topRow.appendChild(el('span', 'wslot-key', String(idx + 1)));
      topRow.appendChild(ammoSpan);

      btn.appendChild(topRow);
      btn.appendChild(el('div', 'wslot-icon', WEAPON_ICONS[weaponId]));
      btn.appendChild(el('div', 'wslot-name', def.shortName));

      btn.addEventListener('click', (e) => {
        blurTarget(e);
        this.selectFromUi(weaponId);
      });

      this.weaponSlots.set(weaponId, { button: btn, ammoSpan });
      hotbar.appendChild(btn);
    });

    bottomCenter.appendChild(this.arsenalDrawerEl);
    bottomCenter.appendChild(this.fortTrayEl);
    bottomCenter.appendChild(this.chargeWrapEl);
    bottomCenter.appendChild(weaponCard);
    bottomCenter.appendChild(hotbar);
    this.root.appendChild(bottomCenter);
  }

  private makeAction(
    icon: string,
    label: string,
    key: string | null,
    className: string,
    onClick: () => void,
  ): ActionButton {
    const btn = el('button', `hud-action-btn ${className}`.trim());
    btn.type = 'button';
    const iconEl = el('span', 'hab-icon', icon);
    btn.appendChild(iconEl);
    const labelEl = el('span', 'hab-label', label);
    btn.appendChild(labelEl);
    if (key) btn.appendChild(el('kbd', 'kbd', key));
    btn.addEventListener('click', (e) => {
      blurTarget(e);
      onClick();
    });
    return { btn, icon: iconEl, label: labelEl };
  }

  private buildBottomRight(): void {
    const actions = el('div', 'hud-bottom-right hud-actions hud-interactive');

    this.fortBuildToggle = this.makeAction('🏰', 'Build', 'B', 'fort-build-toggle-btn', () =>
      this.toggleFortBuildTray(),
    );
    this.fortBuildToggle.btn.dataset.fortBuildToggle = 'true';
    this.fortBuildToggle.btn.setAttribute('data-fort-build-toggle', 'true');
    this.fortBuildToggle.btn.title = 'Open Fort Build Tray [B]';
    this.fortBuildToggle.btn.style.display = 'none';

    this.arsenalToggle = this.makeAction('🧰', 'Arsenal', 'Tab', 'arsenal-toggle-btn', () =>
      this.toggleArsenalDrawer(),
    );
    this.arsenalToggle.btn.title = `Open full ${WEAPON_ORDER.length}-weapon Arsenal [Tab]`;

    this.skipAction = this.makeAction('⏭', 'Skip turn', null, 'hud-skip-btn', () =>
      this.callbacks.onSkipTurn(),
    );

    this.actionsEl = actions;
    actions.appendChild(this.fortBuildToggle.btn);
    actions.appendChild(this.arsenalToggle.btn);
    actions.appendChild(this.skipAction.btn);
    this.root.appendChild(actions);
  }

  /** Camera / FPS / audio / menu: system controls live top-right, away from the weapon hotbar. */
  private buildSystemRow(): HTMLDivElement {
    const row = el('div', 'hud-system-row hud-interactive');

    this.camAction = this.makeAction('🎥', 'Tabletop', 'C', '', () =>
      this.callbacks.onToggleCamera(),
    );
    this.camAction.btn.title = 'Cycle camera [C]';

    this.fpsAction = this.makeAction('🎯', 'FPS Aim', 'V', '', () => {
      if (this.callbacks.onToggleFps) {
        this.callbacks.onToggleFps();
      } else {
        this.callbacks.onToggleCamera();
      }
    });
    this.fpsAction.btn.title = 'First-person aim [V]';

    this.lookAction = this.makeAction('👁', '', 'Z', 'hud-icon-btn', () => this.callbacks.onToggleLook?.());
    this.lookAction.btn.title = 'Free look: the mouse turns the view [Z]';
    this.lookAction.btn.setAttribute('aria-label', 'Free look');

    this.muteAction = this.makeAction('🔊', '', null, 'hud-icon-btn', () =>
      this.callbacks.onToggleMute(),
    );
    this.muteAction.btn.title = 'Toggle Mute';
    this.muteAction.btn.setAttribute('aria-label', 'Toggle Mute');

    const pause = this.makeAction('☰', 'Menu', 'Esc', '', () => this.callbacks.onOpenPause());
    this.pauseBtn = pause.btn;

    const editor = this.makeAction('✏️', 'Editor', 'M', 'hud-editor-btn hud-interactive', () => this.callbacks.onBackToEditor?.());
    this.editorBtn = editor.btn;
    this.editorBtn.title = 'Back to the Level Editor [M]';
    this.editorBtn.style.display = 'none';

    row.appendChild(this.camAction.btn);
    row.appendChild(this.fpsAction.btn);
    row.appendChild(this.lookAction.btn);
    row.appendChild(this.muteAction.btn);
    row.appendChild(this.pauseBtn);
    return row;
  }

  private renderArsenalDetail(weaponId: WeaponId, crateOnly = false): void {
    if (this.arsenalDetailId === weaponId && this.arsenalDetailCrateOnly === crateOnly) return;
    this.arsenalDetailId = weaponId;
    this.arsenalDetailCrateOnly = crateOnly;
    const def = WEAPONS[weaponId];
    this.arsenalDetailIcon.textContent = WEAPON_ICONS[weaponId];
    this.arsenalDetailName.textContent = def.name;
    this.arsenalDetailTip.textContent = inHandWords(crateOnly ? `${def.tip} · Crate only` : def.tip);
  }

  /** Forget per-match HUD memory (last-seen enemy HP, expanded teams). */
  resetForNewMatch(): void {
    this.closeFortBuildTray();
    this.setFortPlacementMode(null);
    this.clearSiegeToast();
    this.teamPanel.reset();
  }

  /** Record globally-announced Keep destruction so TeamPanel shows `🏰 0` even under online Fog. */
  markKeepDestroyed(teamIndex: number): void {
    this.teamPanel.markKeepDestroyed(teamIndex);
  }

  /** Online only: created the first time it is needed, and part of the HUD so it hides with it. */
  private syncPhrases(online: boolean, turn: number): void {
    const say = this.callbacks.onPhrase;
    // in the action grid, so it never sits on top of the Build button
    if (online && say && !this.phrases) this.phrases = new PhraseMenu(this.actionsEl, say);
    this.phrases?.sync(online, turn);
  }

  togglePhrases(): void {
    this.phrases?.toggle();
  }

  /** False if the list was not open. */
  closePhrases(): boolean {
    return this.phrases?.close() ?? false;
  }

  /** A number key while the list is open. */
  pickPhrase(number: number): boolean {
    return this.phrases?.pick(number) ?? false;
  }

  /** `testMatch`: started from the Level Editor, so it offers the way back. */
  show(testMatch = false): void {
    this.editorBtn.style.display = testMatch ? '' : 'none';
    this.firstHints.start();
    this.root.style.display = 'block';
    this.phrases?.close();
  }

  hide(): void {
    this.closeArsenalDrawer();
    this.closeFortBuildTray();
    this.setFortPlacementMode(null);
    this.clearSiegeToast();
    this.root.style.display = 'none';
  }

  toggleArsenalDrawer(): boolean {
    this.arsenalOpen = !this.arsenalOpen;
    if (this.arsenalOpen) {
      this.closeFortBuildTray();
      if (this.fortPlacementMode !== null) {
        this.setFortPlacementMode(null);
        this.callbacks.onFortCancelPlacement?.();
      }
    }
    this.arsenalDrawerEl.style.display = this.arsenalOpen ? 'flex' : 'none';
    this.bottomCenterEl.classList.toggle('arsenal-open', this.arsenalOpen);
    return this.arsenalOpen;
  }

  closeArsenalDrawer(): void {
    if (!this.arsenalOpen) return;
    this.arsenalOpen = false;
    this.hoveredWeapon = null;
    this.arsenalDrawerEl.style.display = 'none';
    this.bottomCenterEl.classList.remove('arsenal-open');
  }

  isArsenalDrawerOpen(): boolean {
    return this.arsenalOpen;
  }

  isFortBuildTrayOpen(): boolean {
    return this.fortTrayOpen;
  }

  openFortBuildTray(): void {
    if (this.fortTrayOpen) return;
    this.closeArsenalDrawer();
    this.fortTrayOpen = true;
    this.fortTrayEl.style.display = 'flex';
    this.bottomCenterEl.classList.add('fort-tray-open');
    this.callbacks.onFortTrayToggle?.(true);
  }

  closeFortBuildTray(): void {
    if (!this.fortTrayOpen) return;
    this.fortTrayOpen = false;
    this.fortTrayEl.style.display = 'none';
    this.bottomCenterEl.classList.remove('fort-tray-open');
    this.callbacks.onFortTrayToggle?.(false);
  }

  toggleFortBuildTray(): boolean {
    if (this.fortTrayOpen) {
      this.closeFortBuildTray();
      return false;
    }
    this.openFortBuildTray();
    return true;
  }

  setFortPlacementMode(
    mode: 'build' | 'upgrade' | 'repair' | null,
    buildKind: ConstructibleFortKind | null = null,
  ): void {
    this.fortPlacementMode = mode;
    this.fortBuildKind = mode === 'build' ? buildKind : null;

    for (const [kind, card] of this.fortCards) {
      card.button.classList.toggle(
        'active',
        this.fortPlacementMode === 'build' && this.fortBuildKind === kind,
      );
    }
    this.fortUpgradeBtn.classList.toggle('active', this.fortPlacementMode === 'upgrade');
    this.fortRepairBtn.classList.toggle('active', this.fortPlacementMode === 'repair');
  }

  showSiegeToast(text: string, accent: 'gold' | 'danger' | 'info' = 'info'): void {
    this.clearSiegeToast();
    this.siegeToastEl.className = `hud-siege-toast accent-${accent}`;
    this.siegeToastEl.textContent = text;
    this.siegeToastEl.style.display = 'block';
    this.siegeToastTimer = setTimeout(() => {
      this.siegeToastTimer = null;
      this.siegeToastEl.style.display = 'none';
      this.siegeToastEl.textContent = '';
    }, SIEGE_TOAST_MS);
  }

  private clearSiegeToast(): void {
    if (this.siegeToastTimer !== null) {
      clearTimeout(this.siegeToastTimer);
      this.siegeToastTimer = null;
    }
    if (this.siegeToastEl) {
      this.siegeToastEl.style.display = 'none';
      this.siegeToastEl.textContent = '';
    }
  }

  /** Camera heading (HybridCamera.getCameraYaw convention) the wind dial is drawn relative to. */
  setViewYaw(yaw: number): void {
    this.viewYaw = yaw;
  }

  update(
    engine: MatchView,
    camMode: CameraMode,
    muted: boolean,
    fpsActive = false,
    fpsTargetDistance: number | null = null,
    bridgeShape: BridgeShape = 'flat',
    netStatus: MatchHudNetStatus | null = null,
    freeLook = false,
    scopeZoom: number | null = null,
  ): void {
    const activeTeam = engine.teams[engine.activeTeamIndex] ?? null;
    const activeUnit = engine.getActiveUnit();
    const isCpuTurn = Boolean(activeTeam?.isCpu);
    const localControlsTurn = engine.isLocalPlayerControllingTurn();
    const isRemoteHumanTurn = !isCpuTurn && !localControlsTurn;
    const viewerTeam = engine.getViewerTeamIndex();
    // A null active unit under fog means the server redacted it
    const isActiveHiddenByFog =
      viewerTeam !== null &&
      (activeUnit === null || !engine.fog.isUnitVisibleToTeam(viewerTeam, activeUnit));

    // Online room pill (room code + ping) and transient disconnect/reclaim banner
    if (netStatus) {
      const pingSuffix =
        netStatus.pingMs !== null && Number.isFinite(netStatus.pingMs)
          ? ` · ${Math.round(netStatus.pingMs)}ms`
          : '';
      const watchers = netStatus.watchers ?? [];
      const watchSuffix = netStatus.watching
        ? ' · Watching'
        : watchers.length
          ? ` · ${watchers.length} watching`
          : '';
      this.netPillEl.textContent = `ROOM ${netStatus.roomCode}${pingSuffix}${watchSuffix}`;
      this.netPillEl.title = watchers.length ? `Watching: ${watchers.join(', ')}` : '';
      this.netPillEl.style.display = 'inline-flex';
    } else {
      this.netPillEl.textContent = '';
      this.netPillEl.style.display = 'none';
    }
    const bannerText = netStatus?.bannerText ?? '';
    this.netBannerEl.textContent = bannerText;
    this.netBannerEl.classList.toggle('warn', Boolean(bannerText && netStatus?.bannerWarn));
    this.netBannerEl.style.display = bannerText ? 'block' : 'none';
    const teamColor = activeTeam ? activeTeam.color : '#ffffff';

    // Active unit card: flag, name, team tag, HP bar, status badges
    const unitLabel = isActiveHiddenByFog ? 'Hidden' : activeUnit ? activeUnit.name : '—';
    this.unitNameSpan.textContent = unitLabel;
    this.unitTeamSpan.textContent = `${activeTeam ? activeTeam.name : 'Team'}${isCpuTurn ? ' · CPU' : ''}`;
    this.unitTeamSpan.style.backgroundColor = teamColor;
    this.unitCardEl.style.borderColor = teamColor;

    const flagNation = !isActiveHiddenByFog && activeUnit ? activeUnit.nationId : '';
    const flagSkin = flagNation ? activeUnit?.skin : undefined;
    const flagKey = `${flagNation}|${flagSkin ?? ''}`;
    if (flagKey !== this.unitFlagKey) {
      this.unitFlagKey = flagKey;
      const url = flagNation ? safeMiniFlagUrl(flagNation, flagSkin) : '';
      this.unitFlagImg.src = url;
      this.unitFlagImg.style.visibility = url ? 'visible' : 'hidden';
      this.turnBannerFlag.src = url;
      this.turnBannerFlag.style.visibility = url ? 'visible' : 'hidden';
    }

    const hp = activeUnit ? Math.max(0, Math.ceil(activeUnit.hp)) : 0;
    this.unitHpSpan.textContent = isActiveHiddenByFog
      ? '???'
      : activeUnit
        ? `${this.hpCounts.next(activeUnit.id, hp)} HP`
        : '';
    const left = activeUnit ? Math.max(0, Math.ceil(effectiveHp(activeUnit))) : 0;
    this.unitHpFillEl.style.backgroundImage = isActiveHiddenByFog ? '' : pendingTint(hp, hp - left);
    this.unitHpFillEl.style.width = isActiveHiddenByFog
      ? '0%'
      : `${Math.round(clamp(hp / (activeUnit ? fullHp(activeUnit) : UNIT_START_HP), 0, 1) * 100)}%`;
    this.unitHpFillEl.classList.toggle('low', left <= 35);

    const showPoisonBadge =
      !isActiveHiddenByFog && Boolean(activeUnit && activeUnit.alive && activeUnit.poisoned);
    this.unitPoisonBadgeSpan.style.display = showPoisonBadge ? 'inline-flex' : 'none';
    this.overchargeBadgeSpan.style.display =
      !isActiveHiddenByFog && engine.damageMultiplier > 1 ? 'inline-flex' : 'none';
    this.lowgBadgeSpan.style.display =
      !isActiveHiddenByFog && engine.lowGravityActive ? 'inline-flex' : 'none';
    this.iceBadgeSpan.style.display =
      !isActiveHiddenByFog && Boolean(activeUnit && activeUnit.alive && activeUnit.frozen)
        ? 'inline-flex'
        : 'none';
    const shoes = !isActiveHiddenByFog && activeUnit?.alive ? activeUnit.shoes : undefined;
    this.shoesBadgeSpan.style.display = shoes ? 'inline-flex' : 'none';
    if (shoes) {
      this.shoesBadgeSpan.textContent = `${WEAPON_ICONS[shoes.kind]} ${shoes.turns}`;
      this.shoesBadgeSpan.title = `${WEAPONS[shoes.kind].name}: ${shoes.turns} of this ball's turns left`;
    }
    this.chuteArmedBadgeSpan.style.display =
      !isActiveHiddenByFog && engine.parachuteArmed && engine.activeTool === null
        ? 'inline-flex'
        : 'none';

    // Turn banner during the intro beat (CSS animates it in each time it appears)
    if (engine.phase === 'TURN_INTRO' && activeTeam && !engine.config.practice) {
      this.turnBannerEl.style.display = 'flex';
      this.turnBannerEl.style.borderColor = teamColor;
      this.turnBannerName.textContent = isActiveHiddenByFog ? activeTeam.name : unitLabel;
      // the team panel is hidden on phones, so the banner says the step too
      const gunStep = activeTeam.gunStep;
      const side = gunStep === undefined ? activeTeam.name : `${activeTeam.name} · ${gunStepLabel(gunStep)}`;
      this.turnBannerSub.textContent = isCpuTurn
        ? inHandWords(`${side} · CPU turn${netStatus ? '' : ' · hold Space to speed up'}`)
        : netStatus?.watching
          ? `${side} · Turn`
          : isRemoteHumanTurn
            ? `${side} · Opponent's turn`
            : `${side} · Your turn!`;
      this.turnBannerSub.style.backgroundColor = teamColor;
    } else {
      this.turnBannerEl.style.display = 'none';
    }

    // Equipped weapon card
    const weaponId = engine.selectedWeapon;
    const weaponDef = WEAPONS[weaponId];
    const ammo = activeTeam ? activeTeam.ammo[weaponId] : 0;

    let fuseText = '';
    if (weaponId === 'dynamite' || weaponId === 'holy_grenade') {
      fuseText = ` · fuse ${weaponDef.defaultFuse}s`;
    } else if (weaponDef.hasFuse) {
      fuseText = ` · fuse ${engine.fuseSeconds}s`;
    }

    const ammoText =
      weaponId === 'shotgun'
        ? `${engine.shotgunShotsLeft}/${weaponDef.shotsPerTurn} shots`
        : `×${formatAmmo(ammo)}`;

    if (isActiveHiddenByFog) {
      this.weaponIconEl.textContent = '❔';
      this.weaponNameSpan.textContent = '??? (Shrouded in Fog)';
      this.weaponAmmoSpan.textContent = '';
      this.tipLineEl.textContent = 'Enemy movement hidden outside your allied vision.';
    } else if (isRemoteHumanTurn) {
      // Never leak the opponent's loadout on their turn
      this.weaponIconEl.textContent = '⏳';
      this.weaponNameSpan.textContent = netStatus?.watching ? 'Watching' : 'Opponent Turn';
      this.weaponAmmoSpan.textContent = '';
      this.tipLineEl.textContent = netStatus?.watching
        ? `${activeTeam ? activeTeam.name : 'A team'} to play`
        : `Waiting for ${activeTeam ? activeTeam.name : 'opponent'}...`;
    } else {
      this.weaponIconEl.textContent = WEAPON_ICONS[weaponId];
      this.weaponNameSpan.textContent = `${weaponDef.name}${fuseText}`;
      this.weaponAmmoSpan.textContent = ammoText;
      this.tipLineEl.textContent = inHandWords(weaponDef.tip);
    }

    // Wind dial: arrow points the way the wind blows (+X = east/right, +Z = south/down)
    const windPct = Math.round(clamp((engine.wind.strength / MAX_WIND_STRENGTH) * 100, 0, 100));
    const windDir = formatWindDirection(engine.wind.x, engine.wind.z, windPct);
    this.windTextSpan.textContent = `${windPct}% ${windDir}`;
    this.windBarFillEl.style.width = `${windPct}%`;
    this.windArrowEl.style.transform = `rotate(${dialDeg(engine.wind.x, engine.wind.z, this.viewYaw)}deg)`;
    const n = dialDeg(0, -1, this.viewYaw);
    this.windNorthEl.style.transform = `rotate(${n}deg) translateX(var(--wind-north-r)) rotate(${-n}deg)`;
    this.windArrowEl.style.opacity = windPct > 0 ? '1' : '0.2';

    // Team roster (bottom-left)
    this.teamPanel.update(engine, netStatus?.teamControllers ?? []);
    this.firstHints.update(engine, camMode);
    this.fillControlsLegend(engine.grid.strip ? SIDE_CONTROLS_LEGEND : CONTROLS_LEGEND);
    this.syncPhrases(netStatus !== null && !netStatus.watching, engine.turnCount);

    // Top-center: Round, Timer / Phase status, Sudden Death, contextual prompt
    this.roundBadgeEl.textContent = `Round ${engine.roundNumber}`;
    this.clockEl.style.borderColor = teamColor;

    this.timerEl.classList.remove('hud-timer-urgent', 'hud-timer-retreat', 'hud-timer-cpu');
    this.roundBadgeEl.style.display = engine.config.practice ? 'none' : '';
    if (engine.config.practice) {
      this.timerEl.textContent = 'PRACTICE';
    } else if (engine.phase === 'RETREAT') {
      this.timerEl.textContent = `RETREAT ${Math.max(1, Math.ceil(engine.retreatTimer))}s`;
      this.timerEl.classList.add('hud-timer-retreat');
    } else if (isCpuTurn && (engine.phase === 'ACTING' || engine.phase === 'TURN_INTRO')) {
      this.timerEl.textContent = 'CPU THINKING...';
      this.timerEl.classList.add('hud-timer-cpu');
    } else if (isRemoteHumanTurn && (engine.phase === 'ACTING' || engine.phase === 'TURN_INTRO')) {
      const secs =
        engine.phase === 'TURN_INTRO'
          ? Math.max(0, Math.ceil(engine.config.turnSeconds))
          : Math.max(0, Math.ceil(engine.turnTimer));
      this.timerEl.textContent = `${activeTeam ? activeTeam.name : 'Opponent'}'s Turn · ${secs}s`;
      this.timerEl.classList.add('hud-timer-cpu');
    } else if (engine.phase === 'CRATE_DROP') {
      this.timerEl.textContent = 'SUPPLY DROP';
      this.timerEl.classList.add('hud-timer-cpu');
    } else if (engine.phase === 'TURN_INTRO') {
      this.timerEl.textContent = `${Math.max(0, Math.ceil(engine.config.turnSeconds))}s`;
    } else if (engine.phase === 'RESOLVING' || engine.phase === 'TURN_END') {
      this.timerEl.textContent = `${Math.max(0, Math.ceil(engine.turnTimer))}s`;
    } else {
      const secs = Math.max(0, Math.ceil(engine.turnTimer));
      this.timerEl.textContent = `${secs}s`;
      if (engine.phase === 'ACTING' && engine.turnTimer < 10) {
        this.timerEl.classList.add('hud-timer-urgent');
      }
    }

    // Sudden Death active or 1-round warning
    if (engine.suddenDeathActive) {
      this.sdBannerEl.className = 'hud-sd-banner';
      this.sdBannerEl.textContent = `⚠ SUDDEN DEATH — WATER RISING (${Math.round(engine.waterLevel)}m)`;
      this.sdBannerEl.style.display = 'block';
    } else if (
      activeTeam?.gunStep === undefined && // gun game has no sudden death to warn of
      engine.config.suddenDeathRound > 0 &&
      engine.roundNumber === engine.config.suddenDeathRound - 1
    ) {
      this.sdBannerEl.className = 'hud-sd-warning';
      this.sdBannerEl.textContent = '⚠ Sudden Death starts next round!';
      this.sdBannerEl.style.display = 'block';
    } else {
      this.sdBannerEl.style.display = 'none';
    }

    // Contextual prompt (Jetpack / Pogo Stick / Glide Chute / Tunneling / Critter Control / Airstrike / Homing / Falcon / Teleport / Bridge)
    const activeTool = engine.activeTool;
    this.jetpackActiveNow = localControlsTurn && activeTool?.kind === 'jetpack';
    this.pogoActiveNow = localControlsTurn && activeTool?.kind === 'pogo';
    this.parachuteActiveNow = localControlsTurn && activeTool?.kind === 'parachute';

    let promptText = '';
    if (localControlsTurn && activeUnit?.alive && isSubmerged(activeUnit, engine.waterLevel)) {
      promptText = 'UNDER WATER · No weapons · Get ashore before your turn ends';
    } else if (engine.phase === 'ACTING' && localControlsTurn) {
      if (
        this.fortPlacementMode !== null &&
        engine.forts !== null &&
        !engine.forts.fortActionUsedThisTurn &&
        activeTool === null
      ) {
        if (this.fortPlacementMode === 'build' && this.fortBuildKind !== null) {
          const def = FORT_BUILDING_DEFS[this.fortBuildKind];
          promptText = `FORT BUILD (${def.name.toUpperCase()}) · Click a highlighted slot · [Esc] cancel`;
        } else if (this.fortPlacementMode === 'upgrade') {
          promptText = 'FORT UPGRADE (LV.2) · Click a connected Lv.1 building · [Esc] cancel';
        } else if (this.fortPlacementMode === 'repair') {
          promptText = 'FORT REPAIR (+30% HP) · Click a damaged building or Keep · [Esc] cancel';
        }
      } else if (activeTool?.kind === 'rope') {
        const keys = engine.grid.strip ? '[A/D] swing · [Q/E] climb' : '[WASD] swing · [Q/E] climb';
        promptText = `${ropeLabel(engine.ropeLatchesLeft)} · ${keys} · [Space] let go`;
      } else if (activeTool?.kind === 'jetpack') {
        const fuelPct = Math.round(
          clamp(activeTool.maxFuel > 0 ? activeTool.fuel / activeTool.maxFuel : 0, 0, 1) * 100,
        );
        promptText = `JETPACK FUEL ${fuelPct}% · [Space] thrust · [WASD] steer · [X] detach`;
      } else if (activeTool?.kind === 'pogo') {
        promptText = `POGO STICK · hold [Space] higher · [${engine.grid.strip ? 'A/D' : 'WASD'}] steer · [X] get off`;
      } else if (activeTool?.kind === 'parachute') {
        promptText = 'GLIDE CHUTE · [WASD] steer · [X] detach';
      } else if (activeTool?.kind === 'blowtorch' || activeTool?.kind === 'drill') {
        promptText = 'TUNNELING · [A D / I J K L] steer · [F] stop early';
      } else if (activeTool?.kind === 'critter_control') {
        const controlled = engine.getControlledCritter();
        if (controlled?.kind === 'ram') {
          promptText = 'WOOLLY RAM · [F] Detonate';
        } else if (controlled?.kind === 'hussar') {
          promptText = controlled.flying
            ? 'WINGED HUSSAR · [WASD / I J K L] Steer · [F] Detonate'
            : 'WINGED HUSSAR · [F] Unfold Wings';
        }
      } else if (activeTool === null) {
        if (engine.selectedWeapon === 'airstrike') {
          promptText = 'Click island to drop Airstrike · [R] rotate sweep';
        } else if (engine.selectedWeapon === 'napalm_strike') {
          promptText = 'Click island to drop Napalm Strike · [R] rotate sweep';
        } else if (engine.selectedWeapon === 'homing') {
          promptText = `HOMING MISSILE · Left-click target to lock (${engine.homingTarget ? 'LOCKED' : 'unlocked'}) · [F] launch`;
        } else if (engine.selectedWeapon === 'falcon') {
          promptText = engine.homingTarget
            ? 'CARRIER FALCON · Target locked · Press [F] to launch'
            : 'CARRIER FALCON · Left-click target to lock (unlocked) · [F] launch';
        } else if (engine.selectedWeapon === 'teleport') {
          promptText = 'TELEPORT · Click explored dry ground or cave floor (cyan = valid)';
        } else if (engine.selectedWeapon === 'rope') {
          const point = engine.grid.strip ? '' : ' · point at a block';
          promptText = engine.ropeLatchesLeft > 0
            ? `${ropeLabel(engine.ropeLatchesLeft)}${point} · [F] fire`
            : 'ROPE · no latches left this turn';
        } else if (engine.selectedWeapon === 'girder') {
          promptText = `STEEL BRIDGE · Click to place · [R] rotate · [G] shape (${BRIDGE_SHAPE_LABELS[bridgeShape]})`;
        } else if (engine.selectedWeapon === 'parachute' && engine.parachuteArmed) {
          promptText = 'GLIDE CHUTE ARMED · Step/jump off a ledge to glide!';
        } else if (engine.selectedWeapon === 'obelisk') {
          promptText = 'MARBLE OBELISK · Click to drop';
        } else if (engine.selectedWeapon === 'orbital_laser') {
          promptText = 'ORBITAL LASER · Click to lock target';
        } else if (engine.selectedWeapon === 'bomb_500kg') {
          promptText = '500KG BOMB · Click to call in strike';
        }
        if (isFreeTargetCamera(camMode) && isAwaitingTarget(engine.selectedWeapon, engine.homingTarget)) {
          promptText += ' · Drag to pan';
        }
      }
    }
    if (freeLook) {
      // first, and even on another team's turn: the pointer is hidden, so say how to get it back
      promptText = `FREE LOOK · [Z] stop${promptText ? ` · ${promptText}` : ''}`;
    }
    if (promptText) {
      this.airstrikePromptEl.textContent = inHandWords(promptText);
      this.airstrikePromptEl.style.display = 'block';
    } else {
      this.airstrikePromptEl.style.display = 'none';
    }

    // Charge power / Fuel / Dig Timer meter
    this.chargeFillEl.classList.remove('fuel-mode', 'dig-mode');
    let chargeMode = false;
    if (!localControlsTurn) {
      this.chargeWrapEl.classList.add('hidden-meter');
      this.chargeFillEl.style.width = '0%';
    } else if (activeTool?.kind === 'jetpack') {
      const fuelRatio = activeTool.maxFuel > 0 ? clamp(activeTool.fuel / activeTool.maxFuel, 0, 1) : 0;
      this.chargeWrapEl.classList.remove('hidden-meter');
      this.chargeFillEl.classList.add('fuel-mode');
      this.chargeFillEl.style.width = `${Math.round(fuelRatio * 100)}%`;
    } else if (activeTool?.kind === 'blowtorch' || activeTool?.kind === 'drill') {
      const digRatio =
        activeTool.maxTime > 0 ? clamp(activeTool.timeLeft / activeTool.maxTime, 0, 1) : 0;
      this.chargeWrapEl.classList.remove('hidden-meter');
      this.chargeFillEl.classList.add('dig-mode');
      this.chargeFillEl.style.width = `${Math.round(digRatio * 100)}%`;
    } else {
      chargeMode = true;
      const showCharge = engine.isCharging || engine.chargeRatio > 0;
      this.chargeWrapEl.classList.toggle('hidden-meter', !showCharge);
      const chargePct = Math.round(clamp(engine.chargeRatio, 0, 1) * 100);
      this.chargeFillEl.style.width = `${chargePct}%`;
    }

    // Last-shot power mark: only visible with the meter, so it shows on the local player's turn.
    const lastShot = activeUnit?.lastShotPower;
    this.chargeMarkEl.style.display = lastShot === undefined || !chargeMode ? 'none' : '';
    if (lastShot !== undefined) this.chargeMarkEl.style.left = `${Math.round(clamp(lastShot, 0, 1) * 100)}%`;

    // Aim angle (pitch, up positive) for the local player while acting, in every camera mode
    const showAngle =
      localControlsTurn &&
      engine.phase === 'ACTING' &&
      activeUnit !== null &&
      activeUnit !== undefined &&
      !isTabletopForcedWeapon(engine.selectedWeapon);
    this.aimAngleEl.style.display = showAngle ? '' : 'none';
    if (showAngle) {
      const deg = Math.round((activeUnit.aimPitch * 180) / Math.PI);
      this.aimAngleEl.textContent = signedDeg(deg);
    }

    // Auto-close Arsenal drawer when turn transitions away from human planning
    if (
      this.arsenalOpen &&
      (!localControlsTurn ||
        engine.phase === 'RESOLVING' ||
        engine.phase === 'TURN_END' ||
        engine.phase === 'MATCH_OVER')
    ) {
      this.closeArsenalDrawer();
    }

    const shotgunLocked =
      engine.phase === 'ACTING' &&
      engine.selectedWeapon === 'shotgun' &&
      engine.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn;

    // Forts Build Toggle & Single-Row Fort Build Tray
    const forts = engine.forts;
    const localIdx = engine.getLocalTeamIndex();
    if (forts === null) {
      this.fortBuildToggle.btn.style.display = 'none';
      if (this.fortTrayOpen) this.closeFortBuildTray();
      if (this.fortPlacementMode !== null) this.setFortPlacementMode(null);
    } else {
      this.fortBuildToggle.btn.style.display = 'inline-flex';
      const fortSpent = forts.fortActionUsedThisTurn;
      const fortDisabled =
        !localControlsTurn ||
        engine.phase !== 'ACTING' ||
        engine.isCharging ||
        activeTool !== null ||
        shotgunLocked ||
        fortSpent;
      this.fortBuildToggle.label.textContent = fortSpent ? 'Built ✓' : 'Build';
      this.fortBuildToggle.btn.disabled = fortDisabled;
      this.fortBuildToggle.btn.classList.toggle(
        'active',
        !fortDisabled && (this.fortTrayOpen || this.fortPlacementMode !== null),
      );

      if (fortDisabled) {
        if (this.fortTrayOpen) this.closeFortBuildTray();
        if (this.fortPlacementMode !== null) this.setFortPlacementMode(null);
      }

      const fortTeam = localIdx ?? engine.activeTeamIndex;
      const slotById = new Map(forts.slots.map((s) => [s.id, s]));
      const openConnectedSlots = forts.slots.filter(
        (s) =>
          !s.isKeep &&
          !s.destroyed &&
          s.buildingId === null &&
          s.ruinCooldown === 0 &&
          s.connectedTeams.includes(fortTeam),
      );
      const openBridgeSlots = openConnectedSlots.filter(
        (s) => Boolean(s.bridgeTargetSlotId) && slotById.has(s.bridgeTargetSlotId!),
      );
      const ownAlive = forts.buildings.filter((b) => b.alive && b.teamIndex === fortTeam);
      const activeBuildings = ownAlive.filter((b) => b.kind !== 'keep' && b.kind !== 'bridge');
      const connectedNonKeep = ownAlive.filter((b) => b.kind !== 'keep' && !b.isolated);
      const activeBridges = ownAlive.filter((b) => b.kind === 'bridge');
      const hasWonder = ownAlive.some((b) => b.kind === 'wonder');
      const unlockedSet = new Set(forts.unlockedTiersByTeam[fortTeam] ?? []);

      this.fortTrayStatusEl.textContent = `Buildings ${activeBuildings.length}/${FORT_BUILDING_CAP} · Bridges ${activeBridges.length}/${FORT_BRIDGE_CAP}`;

      for (const kind of FORT_CONSTRUCTIBLE_KINDS) {
        const nodes = this.fortCards.get(kind);
        if (!nodes) continue;
        const def = FORT_BUILDING_DEFS[kind];

        let disableReason: string | null = null;
        if (fortDisabled) {
          disableReason = fortSpent ? 'Fort action already used this turn' : 'Unavailable right now';
        } else if (kind === 'bridge') {
          if (activeBridges.length >= FORT_BRIDGE_CAP) {
            disableReason = `Bridge cap ${FORT_BRIDGE_CAP}/${FORT_BRIDGE_CAP} reached`;
          } else if (openBridgeSlots.length === 0) {
            disableReason = 'No open bridgehead';
          }
        } else if (kind === 'wonder') {
          if (hasWonder) {
            disableReason = 'Already built Wonder';
          } else if (connectedNonKeep.length < FORT_WONDER_MIN_BUILDINGS) {
            disableReason = `Need ${FORT_WONDER_MIN_BUILDINGS} buildings`;
          } else if (activeBuildings.length >= FORT_BUILDING_CAP) {
            disableReason = `Cap ${FORT_BUILDING_CAP}/${FORT_BUILDING_CAP} reached`;
          } else if (openConnectedSlots.length === 0) {
            disableReason = 'No open connected slot';
          }
        } else {
          if (activeBuildings.length >= FORT_BUILDING_CAP) {
            disableReason = `Cap ${FORT_BUILDING_CAP}/${FORT_BUILDING_CAP} reached`;
          } else if (openConnectedSlots.length === 0) {
            disableReason = 'No open connected slot';
          }
        }

        nodes.button.disabled = disableReason !== null;
        nodes.button.classList.toggle('disabled', disableReason !== null);
        nodes.button.title = disableReason
          ? `${def.name} — ${disableReason}`
          : `${def.name} (${def.hpByLevel[1]} HP) — ${def.tip}`;

        const hasFirstUnlockReward =
          def.unlockAmmoByLevel[1].length > 0 ||
          (kind === 'wonder' && (engine.config.superWeapons ?? 'crates') !== 'off');
        const showUnlockPill = hasFirstUnlockReward && !unlockedSet.has(`${kind}:1`);
        nodes.unlockPill.style.display = showUnlockPill ? 'inline-block' : 'none';
      }

      // Upgrade Lv.2 action
      const upgradableCount = ownAlive.filter(
        (b) => !b.isolated && b.level === 1 && FORT_BUILDING_DEFS[b.kind].maxLevel >= 2,
      ).length;
      const upgradeDisabled = fortDisabled || upgradableCount === 0;
      this.fortUpgradeBtn.disabled = upgradeDisabled;
      this.fortUpgradeSubEl.textContent =
        upgradableCount > 0 ? `${upgradableCount} ready` : 'No Lv.1 building';
      this.fortUpgradeBtn.title = upgradeDisabled
        ? 'No connected Lv.1 building to upgrade'
        : 'Click a connected Lv.1 building to upgrade to Lv.2';

      // Repair +30% action
      const repairCd = Math.max(0, forts.repairCooldownByTeam[fortTeam] ?? 0);
      const damagedCount = ownAlive.filter(
        (b) => !b.isolated && (b.hp < b.maxHp || b.structureRatio < 0.99),
      ).length;
      let repairReason: string | null = null;
      if (engine.suddenDeathActive) {
        repairReason = 'Off in Sudden Death';
        this.fortRepairSubEl.textContent = 'Off in Sudden Death';
      } else if (repairCd > 0) {
        repairReason = `Cooldown: ${repairCd}r`;
        this.fortRepairSubEl.textContent = `CD: ${repairCd}r`;
      } else if (damagedCount === 0) {
        repairReason = 'No damaged structures';
        this.fortRepairSubEl.textContent = 'All full HP';
      } else {
        this.fortRepairSubEl.textContent = `${damagedCount} damaged`;
      }
      this.fortRepairBtn.disabled = fortDisabled || repairReason !== null;
      this.fortRepairBtn.title = repairReason
        ? `Repair — ${repairReason}`
        : 'Click a damaged connected building or Keep to restore +30% HP';
    }

    // Weapon hotbar & Arsenal drawer states (mutated in-place, never recreated)
    const switchBlockedByPhase =
      !localControlsTurn ||
      engine.isCharging ||
      activeTool !== null ||
      engine.phase === 'RETREAT' ||
      engine.phase === 'RESOLVING' ||
      engine.phase === 'TURN_END' ||
      engine.phase === 'CRATE_DROP' ||
      engine.phase === 'MATCH_OVER';

    // Hotbar always shows the local team's own ammo (opponent ammo is redacted online)
    const ammoTeam = localIdx !== null ? (engine.teams[localIdx] ?? activeTeam) : activeTeam;

    const syncSlotNode = (id: WeaponId, slot: WeaponSlotNodes): void => {
      slot.button.hidden = id === 'radar' && !engine.fog.enabled;
      const slotAmmo = ammoTeam ? ammoTeam.ammo[id] : 0;
      const isActive = localControlsTurn && engine.selectedWeapon === id;
      const isJetpackDetachSlot =
        id === 'jetpack' && this.jetpackActiveNow && engine.phase === 'ACTING';
      const isParachuteDetachSlot =
        id === 'parachute' && this.parachuteActiveNow && engine.phase === 'ACTING';
      const isPogoDetachSlot = id === 'pogo' && this.pogoActiveNow && engine.phase === 'ACTING';
      const isDetachSlot = isJetpackDetachSlot || isParachuteDetachSlot || isPogoDetachSlot;
      const isFreeActionSpent =
        (id === 'jetpack' && engine.jetpackUsedThisTurn && !isJetpackDetachSlot) ||
        (id === 'pogo' && engine.pogoUsedThisTurn && !isPogoDetachSlot) ||
        (id === 'girder' && engine.bridgeUsedThisTurn) ||
        (id === 'parachute' && engine.parachuteUsedThisTurn && !isParachuteDetachSlot) ||
        (id === 'low_gravity' && engine.lowGravityUsedThisTurn) ||
        (id === 'double_damage' && engine.doubleDamageUsedThisTurn) ||
        (id === 'radar' && engine.radarScan !== null) ||
        engine.getActiveUnit()?.shoes?.kind === id;
      const isEmpty = slotAmmo <= 0 && !isDetachSlot;
      const isLockedOut =
        ((shotgunLocked && id !== 'shotgun') || switchBlockedByPhase || isFreeActionSpent) &&
        !isDetachSlot;

      slot.ammoSpan.textContent = formatAmmo(slotAmmo);
      slot.button.classList.toggle('active', isActive || isDetachSlot);
      slot.button.classList.toggle('empty', isEmpty);
      slot.button.classList.toggle(
        'locked',
        !isEmpty && isLockedOut && (!isActive || isFreeActionSpent),
      );
      slot.button.disabled =
        !localControlsTurn || isEmpty || (isLockedOut && (!isActive || isFreeActionSpent));
      const def = WEAPONS[id];
      if (def.category === 'super') {
        slot.button.title = isEmpty ? 'Crate only' : `${def.name} — ${def.tip}`;
      }
    };

    for (const id of QUICK_BAR_WEAPONS) {
      const slot = this.weaponSlots.get(id);
      if (slot) syncSlotNode(id, slot);
    }
    for (const id of WEAPON_ORDER) {
      const item = this.arsenalItems.get(id);
      if (item) syncSlotNode(id, item);
    }

    if (this.arsenalOpen) {
      const detailWeapon = this.hoveredWeapon ?? weaponId;
      const detailItem = this.arsenalItems.get(detailWeapon);
      const isCrateOnly =
        WEAPONS[detailWeapon].category === 'super' &&
        Boolean(detailItem?.button.classList.contains('empty'));
      this.renderArsenalDetail(detailWeapon, isCrateOnly);
    }

    // Arsenal toggle carries the equipped weapon's short name when it isn't on the hotbar
    const equippedOutsideQuickBar = localControlsTurn && !QUICK_BAR_SET.has(weaponId);
    if (equippedOutsideQuickBar) {
      this.arsenalToggle.label.textContent = `Arsenal · ${weaponDef.shortName}`;
      this.arsenalToggle.btn.classList.add('active');
    } else {
      this.arsenalToggle.label.textContent = 'Arsenal';
      this.arsenalToggle.btn.classList.toggle('active', this.arsenalOpen);
    }
    this.arsenalToggle.btn.disabled = !localControlsTurn;

    // Center FPS Aim reticle overlay
    const showFpsReticle =
      fpsActive && !freeLook && localControlsTurn && engine.phase === 'ACTING' && activeUnit !== null;
    this.fpsReticleEl.style.display = showFpsReticle ? 'flex' : 'none';
    if (showFpsReticle && activeUnit) {
      const pitchDeg = Math.round((activeUnit.aimPitch * 180) / Math.PI);
      this.fpsPitchEl.textContent = signedDeg(pitchDeg);
      this.fpsWindEl.textContent = `Wind ${windPct}% ${windDir}`;
      const chargeDeg = Math.round(clamp(engine.chargeRatio, 0, 1) * 360);
      this.fpsChargeArcEl.style.opacity = engine.isCharging ? '1' : '0';
      this.fpsChargeArcEl.style.background = `conic-gradient(#ffd166 0deg, #ff595e ${chargeDeg}deg, transparent ${chargeDeg}deg 360deg)`;

      const sights: string[] = [];
      if (engine.selectedWeapon === 'sniper' && fpsTargetDistance !== null && Number.isFinite(fpsTargetDistance)) {
        sights.push(`RNG ${Math.round(fpsTargetDistance)}m`);
      }
      if (scopeZoom !== null) sights.push(`Zoom ${scopeZoom.toFixed(1)}×`);
      this.fpsRangeEl.textContent = sights.join(' · ');
      this.fpsRangeEl.style.display = sights.length > 0 ? 'inline' : 'none';
    }

    // Action buttons (Side View has a single camera, so neither button does anything there)
    const noCamButtons = camMode === 'side' ? 'none' : '';
    this.camAction.btn.style.display = noCamButtons;
    this.fpsAction.btn.style.display = noCamButtons;
    this.lookAction.btn.style.display = noCamButtons;
    this.lookAction.btn.classList.toggle('active', freeLook);
    this.camAction.label.textContent =
      camMode === 'fps' ? 'FPS' : camMode === 'behind' ? 'Behind' : 'Tabletop';
    this.fpsAction.btn.classList.toggle('active', camMode === 'fps');
    this.fpsAction.label.textContent = camMode === 'fps' ? 'Exit FPS' : engine.selectedWeapon === 'sniper' ? 'Scope' : 'FPS Aim';
    this.fpsAction.btn.disabled =
      !localControlsTurn ||
      this.fortPlacementMode !== null ||
      this.fortTrayOpen ||
      activeTool?.kind === 'critter_control' ||
      isAwaitingTarget(engine.selectedWeapon, engine.homingTarget);
    const retreating = localControlsTurn && engine.phase === 'RETREAT';
    this.skipAction.btn.disabled =
      !retreating && (!localControlsTurn || (engine.phase !== 'ACTING' && engine.phase !== 'TURN_INTRO'));
    this.skipAction.label.textContent = retreating ? 'End turn' : 'Skip turn';
    this.skipAction.btn.title = retreating ? 'End your turn now [Backspace]' : 'Skip turn [Backspace twice]';
    this.muteAction.icon.textContent = muted ? '🔇' : '🔊';
    this.muteAction.btn.title = muted ? 'Unmute Audio' : 'Mute Audio';
  }

  /** Screen rects of the HUD panels (everything but the turn banner and FPS reticle) for radar arrows to dodge; cached 250 ms. */
  panelRects(now: number = performance.now()): DOMRect[] {
    if (!this.rectCache || now - this.rectCache.at >= 250) {
      const rects = Array.from(this.root.children)
        .filter((c) => c !== this.turnBannerEl && c !== this.fpsReticleEl)
        .map((c) => c.getBoundingClientRect())
        .filter((r) => r.right > r.left && r.bottom > r.top);
      this.rectCache = { at: now, rects };
    }
    return this.rectCache.rects;
  }

  dispose(): void {
    this.clearSiegeToast();
    if (this.root.parentNode) {
      this.root.parentNode.removeChild(this.root);
    }
    this.weaponSlots.clear();
    this.arsenalItems.clear();
    this.fortCards.clear();
    this.teamPanel.dispose();
  }
}
