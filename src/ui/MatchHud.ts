import type { CameraMode } from '../render/HybridCamera';
import { BRIDGE_SHAPE_LABELS } from '../sim/game/BridgeBuilder';
import type { MatchEngine } from '../sim/game/MatchEngine';
import type { BridgeShape, WeaponId } from '../sim/game/Types';
import { QUICK_BAR_WEAPONS, WEAPON_CATEGORIES, WEAPON_ORDER, WEAPONS } from '../sim/game/Weapons';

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
  hpSpan: HTMLSpanElement;
}

export class MatchHud {
  private readonly parent: HTMLElement;
  private readonly callbacks: MatchHudCallbacks;
  private readonly root: HTMLDivElement;

  // Top-left elements
  private unitNameSpan!: HTMLSpanElement;
  private unitHpSpan!: HTMLSpanElement;
  private unitPoisonBadgeSpan!: HTMLSpanElement;
  private overchargeBadgeSpan!: HTMLSpanElement;
  private lowgBadgeSpan!: HTMLSpanElement;
  private iceBadgeSpan!: HTMLSpanElement;
  private chuteArmedBadgeSpan!: HTMLSpanElement;
  private weaponLineEl!: HTMLDivElement;
  private tipLineEl!: HTMLDivElement;
  private windTextSpan!: HTMLSpanElement;
  private windBarFillEl!: HTMLDivElement;
  private teamSummaryEl!: HTMLDivElement;
  private controlsToggleBtn!: HTMLButtonElement;
  private controlsLegendEl!: HTMLDivElement;
  private controlsExpanded = true;

  // Top-center elements
  private roundBadgeEl!: HTMLDivElement;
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

  // Bottom-center elements
  private arsenalDrawerEl!: HTMLDivElement;
  private arsenalToggleBtn!: HTMLButtonElement;
  private arsenalOpen = false;
  private jetpackActiveNow = false;
  private parachuteActiveNow = false;
  private chargeWrapEl!: HTMLDivElement;
  private chargeFillEl!: HTMLDivElement;
  private readonly weaponSlots = new Map<WeaponId, WeaponSlotNodes>();
  private readonly arsenalItems = new Map<WeaponId, WeaponSlotNodes>();
  private camBtn!: HTMLButtonElement;
  private fpsBtn!: HTMLButtonElement;
  private skipBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private pauseBtn!: HTMLButtonElement;

  // Cached team summary structure to avoid DOM churn
  private teamSummarySignature = '';
  private teamSummaryNodes: TeamSummaryNode[] = [];

  constructor(parent: HTMLElement, callbacks: MatchHudCallbacks) {
    this.parent = parent;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'hud-layer';
    this.root.style.display = 'none';

    this.buildTopLeft();
    this.buildTopCenter();
    this.buildFpsReticle();
    this.buildBottomCenter();

    this.parent.appendChild(this.root);
  }

  private buildTopLeft(): void {
    const topLeft = document.createElement('div');
    topLeft.className = 'hud-top-left';

    // Line 1: <TEAM> · <CountryName> [(CPU)]   HP <hp>
    const lineUnit = document.createElement('div');
    lineUnit.className = 'hud-line-unit hud-outline';

    this.unitNameSpan = document.createElement('span');
    this.unitHpSpan = document.createElement('span');
    this.unitHpSpan.className = 'hud-unit-hp';

    this.unitPoisonBadgeSpan = document.createElement('span');
    this.unitPoisonBadgeSpan.className = 'hud-poison-badge';
    this.unitPoisonBadgeSpan.textContent = '☠';
    this.unitPoisonBadgeSpan.title = 'Poisoned (-5 HP/turn)';
    this.unitPoisonBadgeSpan.style.display = 'none';

    this.overchargeBadgeSpan = document.createElement('span');
    this.overchargeBadgeSpan.className = 'hud-buff-badge hud-buff-overcharge';
    this.overchargeBadgeSpan.textContent = '2× DMG';
    this.overchargeBadgeSpan.title = 'Overcharge (2× outgoing damage this turn)';
    this.overchargeBadgeSpan.style.display = 'none';

    this.lowgBadgeSpan = document.createElement('span');
    this.lowgBadgeSpan.className = 'hud-buff-badge hud-buff-lowg';
    this.lowgBadgeSpan.textContent = 'LOW-G';
    this.lowgBadgeSpan.title = 'Lunar Boots (halved gravity this turn)';
    this.lowgBadgeSpan.style.display = 'none';

    this.iceBadgeSpan = document.createElement('span');
    this.iceBadgeSpan.className = 'hud-buff-badge hud-buff-ice';
    this.iceBadgeSpan.textContent = '❄ ICE';
    this.iceBadgeSpan.title = 'Permafrost Shell (invulnerable until next turn)';
    this.iceBadgeSpan.style.display = 'none';

    this.chuteArmedBadgeSpan = document.createElement('span');
    this.chuteArmedBadgeSpan.className = 'hud-buff-badge hud-buff-chute';
    this.chuteArmedBadgeSpan.textContent = 'CHUTE ARMED';
    this.chuteArmedBadgeSpan.title = 'Glide Chute armed (auto-deploys when falling)';
    this.chuteArmedBadgeSpan.style.display = 'none';

    lineUnit.appendChild(this.unitNameSpan);
    lineUnit.appendChild(this.unitHpSpan);
    lineUnit.appendChild(this.unitPoisonBadgeSpan);
    lineUnit.appendChild(this.overchargeBadgeSpan);
    lineUnit.appendChild(this.lowgBadgeSpan);
    lineUnit.appendChild(this.iceBadgeSpan);
    lineUnit.appendChild(this.chuteArmedBadgeSpan);

    // Line 2: > <WeaponName> [(fuse Ns)]   x<count>
    this.weaponLineEl = document.createElement('div');
    this.weaponLineEl.className = 'hud-line-weapon hud-outline';

    // Line 3: Weapon 1-line tip
    this.tipLineEl = document.createElement('div');
    this.tipLineEl.className = 'hud-line-tip hud-outline';

    // Line 4: Wind N% + compact visual wind bar
    const windRow = document.createElement('div');
    windRow.className = 'hud-wind-row hud-outline';

    this.windTextSpan = document.createElement('span');

    const windTrack = document.createElement('div');
    windTrack.className = 'hud-wind-bar-track';
    this.windBarFillEl = document.createElement('div');
    this.windBarFillEl.className = 'hud-wind-bar-fill';
    windTrack.appendChild(this.windBarFillEl);

    windRow.appendChild(this.windTextSpan);
    windRow.appendChild(windTrack);

    // Line 5: Team total HP summary in team colors
    this.teamSummaryEl = document.createElement('div');
    this.teamSummaryEl.className = 'hud-team-summary hud-outline';

    // Collapsible controls legend toggled via tiny [?] button
    const controlsWrap = document.createElement('div');
    controlsWrap.className = 'hud-controls-wrap';

    this.controlsToggleBtn = document.createElement('button');
    this.controlsToggleBtn.type = 'button';
    this.controlsToggleBtn.className = 'hud-controls-toggle hud-interactive';
    this.controlsToggleBtn.textContent = '[?]';
    this.controlsToggleBtn.title = 'Toggle controls legend';
    this.controlsToggleBtn.setAttribute('aria-label', 'Toggle controls legend');
    this.controlsToggleBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.controlsExpanded = !this.controlsExpanded;
      this.controlsLegendEl.style.display = this.controlsExpanded ? 'flex' : 'none';
    });

    this.controlsLegendEl = document.createElement('div');
    this.controlsLegendEl.className = 'hud-controls-legend hud-outline';
    const ctrlLine1 = document.createElement('div');
    ctrlLine1.textContent = '[WASD] roll  [J] jump  [Arrows] aim  [Space] hold to fire';
    const ctrlLine2 = document.createElement('div');
    ctrlLine2.textContent =
      '[Tab] arsenal  [Q/E] weapon  [F] fuse/shape  [X] detach  [V] FPS  [C] cam  [Esc] menu';
    this.controlsLegendEl.appendChild(ctrlLine1);
    this.controlsLegendEl.appendChild(ctrlLine2);

    controlsWrap.appendChild(this.controlsToggleBtn);
    controlsWrap.appendChild(this.controlsLegendEl);

    topLeft.appendChild(lineUnit);
    topLeft.appendChild(this.weaponLineEl);
    topLeft.appendChild(this.tipLineEl);
    topLeft.appendChild(windRow);
    topLeft.appendChild(this.teamSummaryEl);
    topLeft.appendChild(controlsWrap);

    this.root.appendChild(topLeft);
  }

  private buildTopCenter(): void {
    const topCenter = document.createElement('div');
    topCenter.className = 'hud-top-center';

    this.roundBadgeEl = document.createElement('div');
    this.roundBadgeEl.className = 'hud-round-badge hud-outline';
    this.roundBadgeEl.textContent = 'Round 1';

    this.timerEl = document.createElement('div');
    this.timerEl.className = 'hud-timer hud-outline';
    this.timerEl.textContent = '45s';

    this.sdBannerEl = document.createElement('div');
    this.sdBannerEl.style.display = 'none';

    this.airstrikePromptEl = document.createElement('div');
    this.airstrikePromptEl.className = 'hud-airstrike-prompt hud-outline';
    this.airstrikePromptEl.textContent = 'Click island to drop Airstrike · [R] rotate sweep';
    this.airstrikePromptEl.style.display = 'none';

    topCenter.appendChild(this.roundBadgeEl);
    topCenter.appendChild(this.timerEl);
    topCenter.appendChild(this.sdBannerEl);
    topCenter.appendChild(this.airstrikePromptEl);

    this.root.appendChild(topCenter);
  }

  private buildFpsReticle(): void {
    this.fpsReticleEl = document.createElement('div');
    this.fpsReticleEl.className = 'fps-reticle';
    this.fpsReticleEl.style.display = 'none';

    const ring = document.createElement('div');
    ring.className = 'fps-reticle-ring';

    this.fpsChargeArcEl = document.createElement('div');
    this.fpsChargeArcEl.className = 'fps-reticle-charge';

    const tickTop = document.createElement('div');
    tickTop.className = 'fps-tick fps-tick-top';
    const tickBottom = document.createElement('div');
    tickBottom.className = 'fps-tick fps-tick-bottom';
    const tickLeft = document.createElement('div');
    tickLeft.className = 'fps-tick fps-tick-left';
    const tickRight = document.createElement('div');
    tickRight.className = 'fps-tick fps-tick-right';
    const dot = document.createElement('div');
    dot.className = 'fps-reticle-dot';

    ring.appendChild(this.fpsChargeArcEl);
    ring.appendChild(tickTop);
    ring.appendChild(tickBottom);
    ring.appendChild(tickLeft);
    ring.appendChild(tickRight);
    ring.appendChild(dot);

    const telemetry = document.createElement('div');
    telemetry.className = 'fps-telemetry hud-outline';
    this.fpsPitchEl = document.createElement('span');
    this.fpsPitchEl.className = 'fps-pitch-readout';
    this.fpsPitchEl.textContent = '+0°';
    this.fpsWindEl = document.createElement('span');
    this.fpsWindEl.className = 'fps-wind-readout';
    this.fpsWindEl.textContent = '0%';
    this.fpsRangeEl = document.createElement('span');
    this.fpsRangeEl.className = 'fps-range-readout';
    this.fpsRangeEl.style.display = 'none';
    telemetry.appendChild(this.fpsPitchEl);
    telemetry.appendChild(this.fpsWindEl);
    telemetry.appendChild(this.fpsRangeEl);

    this.fpsHintEl = document.createElement('div');
    this.fpsHintEl.className = 'fps-hint hud-outline';
    this.fpsHintEl.textContent =
      'Drag or [Arrows] aim · [Wheel] zoom · [Space] hold to fire · [V] exit FPS';

    this.fpsReticleEl.appendChild(ring);
    this.fpsReticleEl.appendChild(telemetry);
    this.fpsReticleEl.appendChild(this.fpsHintEl);
    this.root.appendChild(this.fpsReticleEl);
  }

  private buildBottomCenter(): void {
    const bottomCenter = document.createElement('div');
    bottomCenter.className = 'hud-bottom-center';

    // Floating 4-category 36-weapon Arsenal Drawer (toggled via [Tab] or Arsenal button)
    this.arsenalDrawerEl = document.createElement('div');
    this.arsenalDrawerEl.className = 'arsenal-drawer hud-interactive';
    this.arsenalDrawerEl.style.display = 'none';

    const drawerTitle = document.createElement('div');
    drawerTitle.className = 'arsenal-drawer-header';
    drawerTitle.textContent = `ARSENAL (${WEAPON_ORDER.length}) · Click weapon or press [Tab] / [Esc] to close`;
    this.arsenalDrawerEl.appendChild(drawerTitle);

    const drawerGrid = document.createElement('div');
    drawerGrid.className = 'arsenal-grid';

    for (const cat of WEAPON_CATEGORIES) {
      const catEl = document.createElement('div');
      catEl.className = 'arsenal-category';
      catEl.style.borderTopColor = cat.accent;

      const catHead = document.createElement('div');
      catHead.className = 'arsenal-cat-head';
      catHead.textContent = cat.label;
      catHead.style.color = cat.accent;
      catEl.appendChild(catHead);

      const listEl = document.createElement('div');
      listEl.className = 'arsenal-cat-list';

      for (const weaponId of cat.weapons) {
        const def = WEAPONS[weaponId];
        const itemBtn = document.createElement('button');
        itemBtn.type = 'button';
        itemBtn.className = 'arsenal-item';
        itemBtn.dataset.weaponId = weaponId;
        itemBtn.title = `${def.name} — ${def.tip}`;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'aitem-name';
        nameSpan.textContent = def.name;

        const ammoSpan = document.createElement('span');
        ammoSpan.className = 'aitem-ammo';
        ammoSpan.textContent = Number.isFinite(def.initialAmmo) ? String(def.initialAmmo) : '∞';

        itemBtn.appendChild(nameSpan);
        itemBtn.appendChild(ammoSpan);

        itemBtn.addEventListener('click', (e) => {
          blurTarget(e);
          if (weaponId === 'jetpack' && this.jetpackActiveNow) {
            this.callbacks.onDetachJetpack?.();
            this.closeArsenalDrawer();
            return;
          }
          if (weaponId === 'parachute' && this.parachuteActiveNow) {
            this.callbacks.onDetachParachute?.();
            this.closeArsenalDrawer();
            return;
          }
          this.callbacks.onSelectWeapon(weaponId);
          this.closeArsenalDrawer();
        });

        this.arsenalItems.set(weaponId, { button: itemBtn, ammoSpan });
        listEl.appendChild(itemBtn);
      }

      catEl.appendChild(listEl);
      drawerGrid.appendChild(catEl);
    }

    this.arsenalDrawerEl.appendChild(drawerGrid);

    // Hold-to-charge power / Fuel / Dig Timer meter
    this.chargeWrapEl = document.createElement('div');
    this.chargeWrapEl.className = 'charge-bar-wrap hidden-meter';
    this.chargeFillEl = document.createElement('div');
    this.chargeFillEl.className = 'charge-bar-fill';
    this.chargeWrapEl.appendChild(this.chargeFillEl);

    const bottomRow = document.createElement('div');
    bottomRow.className = 'hud-bottom-row';

    // Compact 8-slot quick weapon hotbar (1-8)
    const hotbar = document.createElement('div');
    hotbar.className = 'weapon-hotbar hud-interactive';

    QUICK_BAR_WEAPONS.forEach((weaponId, idx) => {
      const def = WEAPONS[weaponId];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'weapon-slot';
      btn.dataset.weaponId = weaponId;
      btn.title = `${idx + 1}. ${def.name} — ${def.tip}`;

      const topRow = document.createElement('div');
      topRow.className = 'wslot-top';

      const keySpan = document.createElement('span');
      keySpan.textContent = String(idx + 1);

      const ammoSpan = document.createElement('span');
      ammoSpan.textContent = Number.isFinite(def.initialAmmo) ? String(def.initialAmmo) : '∞';

      topRow.appendChild(keySpan);
      topRow.appendChild(ammoSpan);

      const nameSpan = document.createElement('div');
      nameSpan.className = 'wslot-name';
      nameSpan.textContent = def.shortName;

      btn.appendChild(topRow);
      btn.appendChild(nameSpan);

      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (weaponId === 'jetpack' && this.jetpackActiveNow) {
          this.callbacks.onDetachJetpack?.();
          return;
        }
        if (weaponId === 'parachute' && this.parachuteActiveNow) {
          this.callbacks.onDetachParachute?.();
          return;
        }
        this.callbacks.onSelectWeapon(weaponId);
      });

      this.weaponSlots.set(weaponId, { button: btn, ammoSpan });
      hotbar.appendChild(btn);
    });

    // Quick action buttons
    const actions = document.createElement('div');
    actions.className = 'hud-actions hud-interactive';

    this.arsenalToggleBtn = document.createElement('button');
    this.arsenalToggleBtn.type = 'button';
    this.arsenalToggleBtn.className = 'btn hud-action-btn arsenal-toggle-btn';
    this.arsenalToggleBtn.textContent = 'Arsenal [Tab]';
    this.arsenalToggleBtn.title = `Open full ${WEAPON_ORDER.length}-weapon Arsenal drawer [Tab]`;
    this.arsenalToggleBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.toggleArsenalDrawer();
    });

    this.camBtn = document.createElement('button');
    this.camBtn.type = 'button';
    this.camBtn.className = 'btn hud-action-btn';
    this.camBtn.textContent = '[C] Cam: Tabletop';
    this.camBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onToggleCamera();
    });

    this.fpsBtn = document.createElement('button');
    this.fpsBtn.type = 'button';
    this.fpsBtn.className = 'btn hud-action-btn';
    this.fpsBtn.textContent = '[V] FPS Aim';
    this.fpsBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.callbacks.onToggleFps) {
        this.callbacks.onToggleFps();
      } else {
        this.callbacks.onToggleCamera();
      }
    });

    this.skipBtn = document.createElement('button');
    this.skipBtn.type = 'button';
    this.skipBtn.className = 'btn hud-action-btn';
    this.skipBtn.textContent = 'Skip';
    this.skipBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onSkipTurn();
    });

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'btn hud-action-btn';
    this.muteBtn.textContent = '🔊';
    this.muteBtn.title = 'Toggle Mute';
    this.muteBtn.setAttribute('aria-label', 'Toggle Mute');
    this.muteBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onToggleMute();
    });

    this.pauseBtn = document.createElement('button');
    this.pauseBtn.type = 'button';
    this.pauseBtn.className = 'btn hud-action-btn';
    this.pauseBtn.textContent = 'Menu [Esc]';
    this.pauseBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onOpenPause();
    });

    actions.appendChild(this.arsenalToggleBtn);
    actions.appendChild(this.camBtn);
    actions.appendChild(this.fpsBtn);
    actions.appendChild(this.skipBtn);
    actions.appendChild(this.muteBtn);
    actions.appendChild(this.pauseBtn);

    bottomRow.appendChild(hotbar);
    bottomRow.appendChild(actions);

    bottomCenter.appendChild(this.arsenalDrawerEl);
    bottomCenter.appendChild(this.chargeWrapEl);
    bottomCenter.appendChild(bottomRow);

    this.root.appendChild(bottomCenter);
  }

  private ensureTeamSummaryNodes(engine: MatchEngine): void {
    const signature = engine.teams.map((t) => `${t.index}:${t.name}:${t.color}`).join('|');
    if (signature === this.teamSummarySignature) {
      return;
    }

    this.teamSummarySignature = signature;
    this.teamSummaryNodes = [];
    this.teamSummaryEl.innerHTML = '';

    engine.teams.forEach((team, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'hud-team-sep';
        sep.textContent = '|';
        this.teamSummaryEl.appendChild(sep);
      }

      const item = document.createElement('span');
      item.style.color = team.color;

      const nameNode = document.createElement('span');
      nameNode.textContent = `${team.name} `;

      const hpNode = document.createElement('span');
      hpNode.textContent = '0';

      item.appendChild(nameNode);
      item.appendChild(hpNode);
      this.teamSummaryEl.appendChild(item);

      this.teamSummaryNodes.push({ teamIndex: team.index, hpSpan: hpNode });
    });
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
    return this.arsenalOpen;
  }

  closeArsenalDrawer(): void {
    if (!this.arsenalOpen) return;
    this.arsenalOpen = false;
    this.arsenalDrawerEl.style.display = 'none';
  }

  isArsenalDrawerOpen(): boolean {
    return this.arsenalOpen;
  }

  update(
    engine: MatchEngine,
    camMode: CameraMode,
    muted: boolean,
    fpsActive = false,
    fpsTargetDistance: number | null = null,
    bridgeShape: BridgeShape = 'flat',
  ): void {
    const activeTeam = engine.teams[engine.activeTeamIndex] ?? null;
    const activeUnit = engine.getActiveUnit();
    const isCpuTurn = Boolean(activeTeam?.isCpu);
    const viewerTeam = engine.getViewerTeamIndex();
    const isActiveHiddenByFog =
      viewerTeam !== null &&
      activeUnit !== null &&
      !engine.fog.isUnitVisibleToTeam(viewerTeam, activeUnit);

    // Top-left Line 1: <TEAM> · <CountryName> [(CPU)]   HP <hp>
    const teamLabel = activeTeam ? activeTeam.name : 'Team';
    const unitLabel = isActiveHiddenByFog ? 'Hidden' : activeUnit ? activeUnit.name : '—';
    const cpuTag = isCpuTurn ? ' (CPU)' : '';
    this.unitNameSpan.textContent = `${teamLabel} · ${unitLabel}${cpuTag}`;
    this.unitNameSpan.style.color = activeTeam ? activeTeam.color : '#ffffff';
    this.unitHpSpan.textContent = isActiveHiddenByFog
      ? 'HP ???'
      : activeUnit
        ? `HP ${Math.max(0, Math.ceil(activeUnit.hp))}`
        : '';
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

    // Top-left Line 2 & 3: Weapon details + tip
    const weaponId = engine.selectedWeapon;
    const weaponDef = WEAPONS[weaponId];
    const ammo = activeTeam ? activeTeam.ammo[weaponId] : 0;

    let fuseText = '';
    if (weaponId === 'dynamite' || weaponId === 'holy_grenade') {
      fuseText = ` (fuse ${weaponDef.defaultFuse}s)`;
    } else if (weaponDef.hasFuse) {
      fuseText = ` (fuse ${engine.fuseSeconds}s)`;
    }

    const ammoText =
      weaponId === 'shotgun'
        ? `${engine.shotgunShotsLeft}/${weaponDef.shotsPerTurn} shots`
        : `x${Number.isFinite(ammo) ? ammo : '∞'}`;

    this.weaponLineEl.textContent = isActiveHiddenByFog
      ? '> ??? (Shrouded in Fog)'
      : `> ${weaponDef.name}${fuseText}   ${ammoText}`;
    this.tipLineEl.textContent = isActiveHiddenByFog
      ? 'Enemy movement hidden outside your allied vision.'
      : weaponDef.tip;

    // Top-left Line 4: Wind
    const windPct = Math.round(clamp((engine.wind.strength / MAX_WIND_STRENGTH) * 100, 0, 100));
    const windDir = formatWindDirection(engine.wind.x, engine.wind.z, windPct);
    this.windTextSpan.textContent = `Wind ${windPct}% ${windDir}`;
    this.windBarFillEl.style.width = `${windPct}%`;

    // Top-left Line 5: Team total HP summary
    this.ensureTeamSummaryNodes(engine);
    for (const node of this.teamSummaryNodes) {
      node.hpSpan.textContent = String(Math.max(0, Math.ceil(engine.getTeamTotalHp(node.teamIndex))));
    }

    // Top-center: Round, Timer / Phase status, Sudden Death, Airstrike prompt
    this.roundBadgeEl.textContent = `Round ${engine.roundNumber}`;

    this.timerEl.classList.remove('hud-timer-urgent', 'hud-timer-retreat', 'hud-timer-cpu');
    if (engine.phase === 'RETREAT') {
      this.timerEl.textContent = `RETREAT ${Math.max(1, Math.ceil(engine.retreatTimer))}s`;
      this.timerEl.classList.add('hud-timer-retreat');
    } else if (isCpuTurn && (engine.phase === 'ACTING' || engine.phase === 'TURN_INTRO')) {
      this.timerEl.textContent = 'CPU THINKING...';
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
    this.jetpackActiveNow = activeTool?.kind === 'jetpack';
    this.parachuteActiveNow = activeTool?.kind === 'parachute';

    let promptText = '';
    if (engine.phase === 'ACTING' && !isCpuTurn) {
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

    // Bottom-center: Charge power / Fuel / Dig Timer meter
    this.chargeFillEl.classList.remove('fuel-mode', 'dig-mode');
    if (activeTool?.kind === 'jetpack') {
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
      (isCpuTurn ||
        engine.phase === 'RESOLVING' ||
        engine.phase === 'TURN_END' ||
        engine.phase === 'MATCH_OVER')
    ) {
      this.closeArsenalDrawer();
    }

    // Bottom-center: Weapon hotbar & Arsenal drawer states (mutated in-place, never recreated)
    const shotgunLocked =
      engine.phase === 'ACTING' &&
      engine.selectedWeapon === 'shotgun' &&
      engine.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn;

    const switchBlockedByPhase =
      isCpuTurn ||
      engine.isCharging ||
      activeTool !== null ||
      engine.phase === 'RETREAT' ||
      engine.phase === 'RESOLVING' ||
      engine.phase === 'TURN_END' ||
      engine.phase === 'CRATE_DROP' ||
      engine.phase === 'MATCH_OVER';

    const syncSlotNode = (id: WeaponId, slot: WeaponSlotNodes): void => {
      const slotAmmo = activeTeam ? activeTeam.ammo[id] : 0;
      const isActive = engine.selectedWeapon === id;
      const isJetpackDetachSlot =
        id === 'jetpack' && this.jetpackActiveNow && !isCpuTurn && engine.phase === 'ACTING';
      const isParachuteDetachSlot =
        id === 'parachute' && this.parachuteActiveNow && !isCpuTurn && engine.phase === 'ACTING';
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

      slot.ammoSpan.textContent = Number.isFinite(slotAmmo) ? String(slotAmmo) : '∞';
      slot.button.classList.toggle('active', isActive || isDetachSlot);
      slot.button.classList.toggle('empty', isEmpty);
      slot.button.classList.toggle(
        'locked',
        !isEmpty && isLockedOut && (!isActive || isFreeActionSpent),
      );
      slot.button.disabled = isEmpty || (isLockedOut && (!isActive || isFreeActionSpent));
    };

    for (const id of QUICK_BAR_WEAPONS) {
      const slot = this.weaponSlots.get(id);
      if (slot) syncSlotNode(id, slot);
    }
    for (const id of WEAPON_ORDER) {
      const item = this.arsenalItems.get(id);
      if (item) syncSlotNode(id, item);
    }

    // Highlight Arsenal toggle button with short-name badge when a non-quick-bar weapon is equipped
    const equippedOutsideQuickBar = !QUICK_BAR_SET.has(weaponId);
    if (equippedOutsideQuickBar) {
      this.arsenalToggleBtn.textContent = `Arsenal · ${weaponDef.shortName}`;
      this.arsenalToggleBtn.classList.add('active');
    } else {
      this.arsenalToggleBtn.textContent = this.arsenalOpen ? 'Arsenal [Tab] ▾' : 'Arsenal [Tab]';
      this.arsenalToggleBtn.classList.toggle('active', this.arsenalOpen);
    }
    this.arsenalToggleBtn.disabled = isCpuTurn;

    // Center FPS Aim reticle overlay
    const showFpsReticle = fpsActive && !isCpuTurn && engine.phase === 'ACTING' && activeUnit !== null;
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

    // Quick action buttons
    this.camBtn.textContent =
      camMode === 'fps'
        ? '[C] Cam: FPS'
        : camMode === 'behind'
          ? '[C] Cam: Behind'
          : '[C] Cam: Tabletop';
    this.fpsBtn.classList.toggle('active', camMode === 'fps');
    this.fpsBtn.textContent = camMode === 'fps' ? '[V] Exit FPS' : '[V] FPS Aim';
    this.fpsBtn.disabled =
      isCpuTurn ||
      activeTool?.kind === 'critter_control' ||
      engine.selectedWeapon === 'airstrike' ||
      engine.selectedWeapon === 'napalm_strike' ||
      engine.selectedWeapon === 'teleport' ||
      engine.selectedWeapon === 'girder';
    this.skipBtn.disabled =
      isCpuTurn || (engine.phase !== 'ACTING' && engine.phase !== 'TURN_INTRO');
    this.muteBtn.textContent = muted ? '🔇' : '🔊';
    this.muteBtn.title = muted ? 'Unmute Audio' : 'Mute Audio';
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
