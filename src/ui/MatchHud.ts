import { getMiniFlagDataUrl } from '../render/FlagCanvas';
import type { CameraMode } from '../render/HybridCamera';
import { BRIDGE_SHAPE_LABELS } from '../sim/game/BridgeBuilder';
import { UNIT_START_HP, type BridgeShape, type MatchView, type WeaponId } from '../sim/game/Types';
import { QUICK_BAR_WEAPONS, WEAPON_CATEGORIES, WEAPON_ORDER, WEAPONS } from '../sim/game/Weapons';

export interface MatchHudNetStatus {
  roomCode: string;
  pingMs: number | null;
  bannerText?: string | null;
  bannerWarn?: boolean;
}

export interface MatchHudCallbacks {
  onSelectWeapon: (w: WeaponId) => void;
  onToggleCamera: () => void;
  onToggleFps?: () => void;
  onSkipTurn: () => void;
  onOpenPause: () => void;
  onToggleMute: () => void;
  onDetachJetpack?: () => void;
  onDetachParachute?: () => void;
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
  teleport: '🌀',
  girder: '🌉',
  parachute: '🪂',
  freeze: '🧊',
  low_gravity: '🌙',
  double_damage: '💪',
  obelisk: '🗿',
  earthquake: '🌋',
  nuke: '☢️',
  meteor_barrage: '☄️',
  orbital_laser: '📡',
  bomb_500kg: '💣',
};

const CONTROLS_LEGEND: ReadonlyArray<[string, string]> = [
  ['WASD', 'Roll'],
  ['J', 'Jump'],
  ['Arrows', 'Aim'],
  ['Space', 'Hold to fire'],
  ['Tab', 'Arsenal'],
  ['Q / E', 'Cycle weapon'],
  ['F', 'Fuse / shape'],
  ['X', 'Detach'],
  ['V', 'FPS aim'],
  ['C', 'Camera'],
  ['H', 'Recenter'],
  ['Esc', 'Menu'],
];

const QUICK_BAR_SET = new Set<WeaponId>(QUICK_BAR_WEAPONS);

const MAX_WIND_STRENGTH = 10.0;

const COMPASS_SECTORS: ReadonlyArray<{ arrow: string; label: string }> = [
  { arrow: '→', label: 'E' },
  { arrow: '↘', label: 'SE' },
  { arrow: '↓', label: 'S' },
  { arrow: '↙', label: 'SW' },
  { arrow: '←', label: 'W' },
  { arrow: '↖', label: 'NW' },
  { arrow: '↑', label: 'N' },
  { arrow: '↗', label: 'NE' },
];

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

function safeMiniFlagUrl(nationId: string): string {
  try {
    return getMiniFlagDataUrl(nationId);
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
  return `${sector.arrow} ${sector.label}`;
}

interface WeaponSlotNodes {
  button: HTMLButtonElement;
  ammoSpan: HTMLSpanElement;
}

interface TeamSummaryNode {
  teamIndex: number;
  row: HTMLDivElement;
  fill: HTMLDivElement;
  hpSpan: HTMLSpanElement;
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
  private turnBannerFlag!: HTMLImageElement;
  private turnBannerName!: HTMLDivElement;
  private turnBannerSub!: HTMLDivElement;

  // Top-left active unit card
  private unitCardEl!: HTMLDivElement;
  private unitFlagImg!: HTMLImageElement;
  private unitFlagNationId = '';
  private unitNameSpan!: HTMLSpanElement;
  private unitTeamSpan!: HTMLSpanElement;
  private unitHpSpan!: HTMLSpanElement;
  private unitHpFillEl!: HTMLDivElement;
  private unitPoisonBadgeSpan!: HTMLSpanElement;
  private overchargeBadgeSpan!: HTMLSpanElement;
  private lowgBadgeSpan!: HTMLSpanElement;
  private iceBadgeSpan!: HTMLSpanElement;
  private chuteArmedBadgeSpan!: HTMLSpanElement;

  // Top-right wind + controls
  private windTextSpan!: HTMLSpanElement;
  private windArrowEl!: HTMLDivElement;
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

  // Center FPS Aim reticle elements
  private fpsReticleEl!: HTMLDivElement;
  private fpsChargeArcEl!: HTMLDivElement;
  private fpsPitchEl!: HTMLSpanElement;
  private fpsWindEl!: HTMLSpanElement;
  private fpsRangeEl!: HTMLSpanElement;
  private fpsHintEl!: HTMLDivElement;

  // Bottom-left team health bars
  private teamSummaryEl!: HTMLDivElement;
  private teamSummarySignature = '';
  private teamSummaryNodes: TeamSummaryNode[] = [];
  private teamBarScale = 1;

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
  private hoveredWeapon: WeaponId | null = null;
  private arsenalOpen = false;
  private jetpackActiveNow = false;

  // Online room pill & transient disconnect/reclaim banner (top-right)
  private netPillEl!: HTMLDivElement;
  private netBannerEl!: HTMLDivElement;
  private parachuteActiveNow = false;
  private chargeWrapEl!: HTMLDivElement;
  private chargeFillEl!: HTMLDivElement;
  private bottomCenterEl!: HTMLDivElement;
  private readonly weaponSlots = new Map<WeaponId, WeaponSlotNodes>();
  private readonly arsenalItems = new Map<WeaponId, WeaponSlotNodes>();

  // Bottom-right action buttons
  private arsenalToggle!: ActionButton;
  private camAction!: ActionButton;
  private fpsAction!: ActionButton;
  private skipBtn!: HTMLButtonElement;
  private muteAction!: ActionButton;
  private pauseBtn!: HTMLButtonElement;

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

    topCenter.appendChild(this.roundBadgeEl);
    topCenter.appendChild(this.clockEl);
    topCenter.appendChild(this.sdBannerEl);
    topCenter.appendChild(this.airstrikePromptEl);
    this.root.appendChild(topCenter);
  }

  private buildTopRight(): void {
    const topRight = el('div', 'hud-top-right');

    // Wind: compass dial + strength readout
    const wind = el('div', 'hud-wind');
    const dial = el('div', 'hud-wind-dial');
    this.windArrowEl = el('div', 'hud-wind-arrow', '➜');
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
    for (const [key, action] of CONTROLS_LEGEND) {
      this.controlsLegendEl.appendChild(el('kbd', 'kbd', key));
      this.controlsLegendEl.appendChild(el('span', 'hud-controls-action', action));
    }

    controlsWrap.appendChild(this.controlsToggleBtn);
    controlsWrap.appendChild(this.controlsLegendEl);

    this.netPillEl = el('div', 'hud-net-pill');
    this.netPillEl.style.display = 'none';
    this.netBannerEl = el('div', 'hud-net-banner');
    this.netBannerEl.style.display = 'none';

    topRight.appendChild(this.buildSystemRow());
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
      'Drag or [Arrows] aim · [Wheel] zoom · [Space] hold to fire · [V] exit FPS',
    );

    this.fpsReticleEl.appendChild(ring);
    this.fpsReticleEl.appendChild(telemetry);
    this.fpsReticleEl.appendChild(this.fpsHintEl);
    this.root.appendChild(this.fpsReticleEl);
  }

  private buildBottomLeft(): void {
    const bottomLeft = el('div', 'hud-bottom-left');
    this.teamSummaryEl = el('div', 'hud-team-summary');
    bottomLeft.appendChild(this.teamSummaryEl);
    this.root.appendChild(bottomLeft);
  }

  private selectFromUi(weaponId: WeaponId): void {
    if (weaponId === 'jetpack' && this.jetpackActiveNow) {
      this.callbacks.onDetachJetpack?.();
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
        const itemBtn = el('button', 'arsenal-item');
        itemBtn.type = 'button';
        itemBtn.dataset.weaponId = weaponId;
        itemBtn.title = `${def.name} — ${def.tip}`;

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
          this.renderArsenalDetail(weaponId);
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

    // Hold-to-charge power / Fuel / Dig Timer meter
    this.chargeWrapEl = el('div', 'charge-bar-wrap hidden-meter');
    this.chargeFillEl = el('div', 'charge-bar-fill');
    this.chargeWrapEl.appendChild(this.chargeFillEl);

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

    // 8-slot quick weapon hotbar (1-8)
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

    this.arsenalToggle = this.makeAction('🧰', 'Arsenal', 'Tab', 'arsenal-toggle-btn', () =>
      this.toggleArsenalDrawer(),
    );
    this.arsenalToggle.btn.title = `Open full ${WEAPON_ORDER.length}-weapon Arsenal [Tab]`;

    const skip = this.makeAction('⏭', 'Skip turn', null, 'hud-skip-btn', () =>
      this.callbacks.onSkipTurn(),
    );
    this.skipBtn = skip.btn;
    this.skipBtn.title = 'Skip turn [Backspace]';

    actions.appendChild(this.arsenalToggle.btn);
    actions.appendChild(this.skipBtn);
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

    this.muteAction = this.makeAction('🔊', '', null, 'hud-icon-btn', () =>
      this.callbacks.onToggleMute(),
    );
    this.muteAction.btn.title = 'Toggle Mute';
    this.muteAction.btn.setAttribute('aria-label', 'Toggle Mute');

    const pause = this.makeAction('☰', 'Menu', 'Esc', '', () => this.callbacks.onOpenPause());
    this.pauseBtn = pause.btn;

    row.appendChild(this.camAction.btn);
    row.appendChild(this.fpsAction.btn);
    row.appendChild(this.muteAction.btn);
    row.appendChild(this.pauseBtn);
    return row;
  }

  private renderArsenalDetail(weaponId: WeaponId): void {
    if (this.arsenalDetailId === weaponId) return;
    this.arsenalDetailId = weaponId;
    const def = WEAPONS[weaponId];
    this.arsenalDetailIcon.textContent = WEAPON_ICONS[weaponId];
    this.arsenalDetailName.textContent = def.name;
    this.arsenalDetailTip.textContent = def.tip;
  }

  private ensureTeamSummaryNodes(engine: MatchView): void {
    const signature = engine.teams.map((t) => `${t.index}:${t.name}:${t.color}`).join('|');
    if (signature === this.teamSummarySignature) {
      return;
    }

    this.teamSummarySignature = signature;
    this.teamSummaryNodes = [];
    this.teamSummaryEl.innerHTML = '';

    // All bars share one scale (largest starting roster) so team sizes compare honestly.
    const largestRoster = Math.max(
      1,
      ...engine.teams.map((t) => engine.units.filter((u) => u.teamIndex === t.index).length),
    );
    this.teamBarScale = largestRoster * UNIT_START_HP;

    for (const team of engine.teams) {
      const row = el('div', 'hud-team-row');
      const name = el('span', 'htr-name hud-outline', team.name);
      name.style.borderLeftColor = team.color;
      const track = el('div', 'htr-track');
      const fill = el('div', 'htr-fill');
      fill.style.backgroundColor = team.color;
      track.appendChild(fill);
      const hpSpan = el('span', 'htr-hp', '0');

      row.appendChild(name);
      row.appendChild(track);
      row.appendChild(hpSpan);
      this.teamSummaryEl.appendChild(row);

      this.teamSummaryNodes.push({ teamIndex: team.index, row, fill, hpSpan });
    }
  }

  show(): void {
    this.root.style.display = 'block';
  }

  hide(): void {
    this.closeArsenalDrawer();
    this.root.style.display = 'none';
  }

  toggleArsenalDrawer(): boolean {
    this.arsenalOpen = !this.arsenalOpen;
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

  update(
    engine: MatchView,
    camMode: CameraMode,
    muted: boolean,
    fpsActive = false,
    fpsTargetDistance: number | null = null,
    bridgeShape: BridgeShape = 'flat',
    netStatus: MatchHudNetStatus | null = null,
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
      this.netPillEl.textContent = `ROOM ${netStatus.roomCode}${pingSuffix}`;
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
    if (flagNation !== this.unitFlagNationId) {
      this.unitFlagNationId = flagNation;
      const url = flagNation ? safeMiniFlagUrl(flagNation) : '';
      this.unitFlagImg.src = url;
      this.unitFlagImg.style.visibility = url ? 'visible' : 'hidden';
      this.turnBannerFlag.src = url;
      this.turnBannerFlag.style.visibility = url ? 'visible' : 'hidden';
    }

    const hp = activeUnit ? Math.max(0, Math.ceil(activeUnit.hp)) : 0;
    this.unitHpSpan.textContent = isActiveHiddenByFog ? '???' : activeUnit ? `${hp} HP` : '';
    this.unitHpFillEl.style.width = isActiveHiddenByFog
      ? '0%'
      : `${Math.round(clamp(hp / UNIT_START_HP, 0, 1) * 100)}%`;
    this.unitHpFillEl.classList.toggle('low', hp <= 35);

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
    this.chuteArmedBadgeSpan.style.display =
      !isActiveHiddenByFog && engine.parachuteArmed && engine.activeTool === null
        ? 'inline-flex'
        : 'none';

    // Turn banner during the intro beat (CSS animates it in each time it appears)
    if (engine.phase === 'TURN_INTRO' && activeTeam) {
      this.turnBannerEl.style.display = 'flex';
      this.turnBannerEl.style.borderColor = teamColor;
      this.turnBannerName.textContent = isActiveHiddenByFog ? activeTeam.name : unitLabel;
      this.turnBannerSub.textContent = isCpuTurn
        ? `${activeTeam.name} · CPU turn`
        : isRemoteHumanTurn
          ? `${activeTeam.name} · Opponent's turn`
          : `${activeTeam.name} · Your turn!`;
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
      this.weaponNameSpan.textContent = 'Opponent Turn';
      this.weaponAmmoSpan.textContent = '';
      this.tipLineEl.textContent = `Waiting for ${activeTeam ? activeTeam.name : 'opponent'}...`;
    } else {
      this.weaponIconEl.textContent = WEAPON_ICONS[weaponId];
      this.weaponNameSpan.textContent = `${weaponDef.name}${fuseText}`;
      this.weaponAmmoSpan.textContent = ammoText;
      this.tipLineEl.textContent = weaponDef.tip;
    }

    // Wind dial: arrow points the way the wind blows (+X = east/right, +Z = south/down)
    const windPct = Math.round(clamp((engine.wind.strength / MAX_WIND_STRENGTH) * 100, 0, 100));
    const windDir = formatWindDirection(engine.wind.x, engine.wind.z, windPct);
    this.windTextSpan.textContent = `${windPct}% ${windDir}`;
    this.windBarFillEl.style.width = `${windPct}%`;
    const windDeg = Math.round((Math.atan2(engine.wind.z, engine.wind.x) * 180) / Math.PI);
    this.windArrowEl.style.transform = `rotate(${windDeg}deg)`;
    this.windArrowEl.style.opacity = windPct > 0 ? '1' : '0.2';

    // Team health bars (bottom-left)
    this.ensureTeamSummaryNodes(engine);
    for (const node of this.teamSummaryNodes) {
      const teamHp = Math.max(0, Math.ceil(engine.getTeamTotalHp(node.teamIndex)));
      node.hpSpan.textContent = String(teamHp);
      node.fill.style.width = `${Math.round(clamp(teamHp / this.teamBarScale, 0, 1) * 100)}%`;
      node.row.classList.toggle('active', node.teamIndex === engine.activeTeamIndex);
      node.row.classList.toggle('eliminated', teamHp <= 0);
    }

    // Top-center: Round, Timer / Phase status, Sudden Death, contextual prompt
    this.roundBadgeEl.textContent = `Round ${engine.roundNumber}`;
    this.clockEl.style.borderColor = teamColor;

    this.timerEl.classList.remove('hud-timer-urgent', 'hud-timer-retreat', 'hud-timer-cpu');
    if (engine.phase === 'RETREAT') {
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
      engine.config.suddenDeathRound > 0 &&
      engine.roundNumber === engine.config.suddenDeathRound - 1
    ) {
      this.sdBannerEl.className = 'hud-sd-warning';
      this.sdBannerEl.textContent = '⚠ Sudden Death starts next round!';
      this.sdBannerEl.style.display = 'block';
    } else {
      this.sdBannerEl.style.display = 'none';
    }

    // Contextual prompt (Jetpack / Glide Chute / Tunneling / Critter Control / Airstrike / Homing / Falcon / Teleport / Bridge)
    const activeTool = engine.activeTool;
    this.jetpackActiveNow = localControlsTurn && activeTool?.kind === 'jetpack';
    this.parachuteActiveNow = localControlsTurn && activeTool?.kind === 'parachute';

    let promptText = '';
    if (engine.phase === 'ACTING' && localControlsTurn) {
      if (activeTool?.kind === 'jetpack') {
        const fuelPct = Math.round(
          clamp(activeTool.maxFuel > 0 ? activeTool.fuel / activeTool.maxFuel : 0, 0, 1) * 100,
        );
        promptText = `JETPACK FUEL ${fuelPct}% · [Space]/[J] thrust · [WASD] steer · [X] detach`;
      } else if (activeTool?.kind === 'parachute') {
        promptText = 'GLIDE CHUTE · [WASD] steer · [X] detach';
      } else if (activeTool?.kind === 'blowtorch' || activeTool?.kind === 'drill') {
        promptText = 'TUNNELING · [Arrows] steer · [Space] stop early';
      } else if (activeTool?.kind === 'critter_control') {
        const controlled = engine.getControlledCritter();
        if (controlled?.kind === 'ram') {
          promptText = 'WOOLLY RAM · [Space] Detonate';
        } else if (controlled?.kind === 'hussar') {
          promptText = controlled.flying
            ? 'WINGED HUSSAR · [WASD/Arrows] Steer · [Space] Detonate'
            : 'WINGED HUSSAR · [Space] Unfold Wings';
        }
      } else if (activeTool === null) {
        if (engine.selectedWeapon === 'airstrike') {
          promptText = 'Click island to drop Airstrike · [R] rotate sweep';
        } else if (engine.selectedWeapon === 'napalm_strike') {
          promptText = 'Click island to drop Napalm Strike · [R] rotate sweep';
        } else if (engine.selectedWeapon === 'homing') {
          promptText = `HOMING MISSILE · Left-click target to lock (${engine.homingTarget ? 'LOCKED' : 'unlocked'}) · [Space] launch`;
        } else if (engine.selectedWeapon === 'falcon') {
          promptText = engine.homingTarget
            ? 'CARRIER FALCON · Target locked · Press [Space] to launch'
            : 'CARRIER FALCON · Left-click target to lock (unlocked) · [Space] launch';
        } else if (engine.selectedWeapon === 'teleport') {
          promptText = 'TELEPORT · Click explored dry ground or cave floor (cyan = valid)';
        } else if (engine.selectedWeapon === 'girder') {
          promptText = `STEEL BRIDGE · Click to place · [R] rotate · [F] shape (${BRIDGE_SHAPE_LABELS[bridgeShape]})`;
        } else if (engine.selectedWeapon === 'parachute' && engine.parachuteArmed) {
          promptText = 'GLIDE CHUTE ARMED · Step/jump off a ledge to glide!';
        }
      }
    }
    if (promptText) {
      this.airstrikePromptEl.textContent = promptText;
      this.airstrikePromptEl.style.display = 'block';
    } else {
      this.airstrikePromptEl.style.display = 'none';
    }

    // Charge power / Fuel / Dig Timer meter
    this.chargeFillEl.classList.remove('fuel-mode', 'dig-mode');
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
      const showCharge = engine.isCharging || engine.chargeRatio > 0;
      this.chargeWrapEl.classList.toggle('hidden-meter', !showCharge);
      const chargePct = Math.round(clamp(engine.chargeRatio, 0, 1) * 100);
      this.chargeFillEl.style.width = `${chargePct}%`;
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
    if (this.arsenalOpen) {
      this.renderArsenalDetail(this.hoveredWeapon ?? weaponId);
    }

    // Weapon hotbar & Arsenal drawer states (mutated in-place, never recreated)
    const shotgunLocked =
      engine.phase === 'ACTING' &&
      engine.selectedWeapon === 'shotgun' &&
      engine.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn;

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
    const localIdx = engine.getLocalTeamIndex();
    const ammoTeam = localIdx !== null ? (engine.teams[localIdx] ?? activeTeam) : activeTeam;

    const syncSlotNode = (id: WeaponId, slot: WeaponSlotNodes): void => {
      const slotAmmo = ammoTeam ? ammoTeam.ammo[id] : 0;
      const isActive = localControlsTurn && engine.selectedWeapon === id;
      const isJetpackDetachSlot =
        id === 'jetpack' && this.jetpackActiveNow && engine.phase === 'ACTING';
      const isParachuteDetachSlot =
        id === 'parachute' && this.parachuteActiveNow && engine.phase === 'ACTING';
      const isDetachSlot = isJetpackDetachSlot || isParachuteDetachSlot;
      const isFreeActionSpent =
        (id === 'jetpack' && engine.jetpackUsedThisTurn && !isJetpackDetachSlot) ||
        (id === 'girder' && engine.bridgeUsedThisTurn) ||
        (id === 'parachute' && engine.parachuteUsedThisTurn && !isParachuteDetachSlot) ||
        (id === 'low_gravity' && engine.lowGravityUsedThisTurn) ||
        (id === 'double_damage' && engine.doubleDamageUsedThisTurn);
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
    };

    for (const id of QUICK_BAR_WEAPONS) {
      const slot = this.weaponSlots.get(id);
      if (slot) syncSlotNode(id, slot);
    }
    for (const id of WEAPON_ORDER) {
      const item = this.arsenalItems.get(id);
      if (item) syncSlotNode(id, item);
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
      fpsActive && localControlsTurn && engine.phase === 'ACTING' && activeUnit !== null;
    this.fpsReticleEl.style.display = showFpsReticle ? 'flex' : 'none';
    if (showFpsReticle && activeUnit) {
      const pitchDeg = Math.round((activeUnit.aimPitch * 180) / Math.PI);
      this.fpsPitchEl.textContent = `${pitchDeg >= 0 ? '+' : ''}${pitchDeg}°`;
      this.fpsWindEl.textContent = `Wind ${windPct}% ${windDir}`;
      const chargeDeg = Math.round(clamp(engine.chargeRatio, 0, 1) * 360);
      this.fpsChargeArcEl.style.opacity = engine.isCharging ? '1' : '0';
      this.fpsChargeArcEl.style.background = `conic-gradient(#ffd166 0deg, #ff595e ${chargeDeg}deg, transparent ${chargeDeg}deg 360deg)`;

      if (
        engine.selectedWeapon === 'sniper' &&
        fpsTargetDistance !== null &&
        Number.isFinite(fpsTargetDistance)
      ) {
        this.fpsRangeEl.textContent = `RNG ${Math.round(fpsTargetDistance)}m`;
        this.fpsRangeEl.style.display = 'inline';
      } else {
        this.fpsRangeEl.textContent = '';
        this.fpsRangeEl.style.display = 'none';
      }
    }

    // Action buttons
    this.camAction.label.textContent =
      camMode === 'fps' ? 'FPS' : camMode === 'behind' ? 'Behind' : 'Tabletop';
    this.fpsAction.btn.classList.toggle('active', camMode === 'fps');
    this.fpsAction.label.textContent = camMode === 'fps' ? 'Exit FPS' : 'FPS Aim';
    this.fpsAction.btn.disabled =
      !localControlsTurn ||
      activeTool?.kind === 'critter_control' ||
      engine.selectedWeapon === 'airstrike' ||
      engine.selectedWeapon === 'napalm_strike' ||
      engine.selectedWeapon === 'teleport' ||
      engine.selectedWeapon === 'girder';
    this.skipBtn.disabled =
      !localControlsTurn || (engine.phase !== 'ACTING' && engine.phase !== 'TURN_INTRO');
    this.muteAction.icon.textContent = muted ? '🔇' : '🔊';
    this.muteAction.btn.title = muted ? 'Unmute Audio' : 'Mute Audio';
  }

  dispose(): void {
    if (this.root.parentNode) {
      this.root.parentNode.removeChild(this.root);
    }
    this.weaponSlots.clear();
    this.arsenalItems.clear();
    this.teamSummaryNodes = [];
  }
}
