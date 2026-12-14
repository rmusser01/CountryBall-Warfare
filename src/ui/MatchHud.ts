import type { CameraMode } from '../render/HybridCamera';
import type { MatchEngine } from '../sim/game/MatchEngine';
import type { WeaponId } from '../sim/game/Types';
import { WEAPON_ORDER, WEAPONS } from '../sim/game/Weapons';

export interface MatchHudCallbacks {
  onSelectWeapon: (w: WeaponId) => void;
  onToggleCamera: () => void;
  onSkipTurn: () => void;
  onOpenPause: () => void;
  onToggleMute: () => void;
}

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

  // Bottom-center elements
  private chargeWrapEl!: HTMLDivElement;
  private chargeFillEl!: HTMLDivElement;
  private readonly weaponSlots = new Map<WeaponId, WeaponSlotNodes>();
  private camBtn!: HTMLButtonElement;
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

    lineUnit.appendChild(this.unitNameSpan);
    lineUnit.appendChild(this.unitHpSpan);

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
      '[Q/E] weapon  [F] fuse  [C] cam  [Esc] menu  [Drag] orbit  [Wheel] zoom';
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

  private buildBottomCenter(): void {
    const bottomCenter = document.createElement('div');
    bottomCenter.className = 'hud-bottom-center';

    // Hold-to-charge power meter
    this.chargeWrapEl = document.createElement('div');
    this.chargeWrapEl.className = 'charge-bar-wrap hidden-meter';
    this.chargeFillEl = document.createElement('div');
    this.chargeFillEl.className = 'charge-bar-fill';
    this.chargeWrapEl.appendChild(this.chargeFillEl);

    const bottomRow = document.createElement('div');
    bottomRow.className = 'hud-bottom-row';

    // Compact weapon hotbar (1-8)
    const hotbar = document.createElement('div');
    hotbar.className = 'weapon-hotbar hud-interactive';

    WEAPON_ORDER.forEach((weaponId, idx) => {
      const def = WEAPONS[weaponId];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'weapon-slot';
      btn.dataset.weaponId = weaponId;
      btn.title = `${idx + 1}. ${def.name} — ${def.tip}`;

      const topRow = document.createElement('div');
      topRow.className = 'weapon-slot-top';

      const keySpan = document.createElement('span');
      keySpan.textContent = String(idx + 1);

      const ammoSpan = document.createElement('span');
      ammoSpan.textContent = Number.isFinite(def.initialAmmo) ? String(def.initialAmmo) : '∞';

      topRow.appendChild(keySpan);
      topRow.appendChild(ammoSpan);

      const nameSpan = document.createElement('div');
      nameSpan.className = 'weapon-slot-name';
      nameSpan.textContent = def.shortName;

      btn.appendChild(topRow);
      btn.appendChild(nameSpan);

      btn.addEventListener('click', (e) => {
        blurTarget(e);
        this.callbacks.onSelectWeapon(weaponId);
      });

      this.weaponSlots.set(weaponId, { button: btn, ammoSpan });
      hotbar.appendChild(btn);
    });

    // Quick action buttons
    const actions = document.createElement('div');
    actions.className = 'hud-actions hud-interactive';

    this.camBtn = document.createElement('button');
    this.camBtn.type = 'button';
    this.camBtn.className = 'btn hud-action-btn';
    this.camBtn.textContent = '[C] Cam: Tabletop';
    this.camBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onToggleCamera();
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

    actions.appendChild(this.camBtn);
    actions.appendChild(this.skipBtn);
    actions.appendChild(this.muteBtn);
    actions.appendChild(this.pauseBtn);

    bottomRow.appendChild(hotbar);
    bottomRow.appendChild(actions);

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
    this.root.style.display = 'none';
  }

  update(engine: MatchEngine, camMode: CameraMode, muted: boolean): void {
    const activeTeam = engine.teams[engine.activeTeamIndex] ?? null;
    const activeUnit = engine.getActiveUnit();
    const isCpuTurn = Boolean(activeTeam?.isCpu);

    // Top-left Line 1: <TEAM> · <CountryName> [(CPU)]   HP <hp>
    const teamLabel = activeTeam ? activeTeam.name : 'Team';
    const unitLabel = activeUnit ? activeUnit.name : '—';
    const cpuTag = isCpuTurn ? ' (CPU)' : '';
    this.unitNameSpan.textContent = `${teamLabel} · ${unitLabel}${cpuTag}`;
    this.unitNameSpan.style.color = activeTeam ? activeTeam.color : '#ffffff';
    this.unitHpSpan.textContent = activeUnit ? `HP ${Math.max(0, Math.ceil(activeUnit.hp))}` : '';

    // Top-left Line 2 & 3: Weapon details + tip
    const weaponId = engine.selectedWeapon;
    const weaponDef = WEAPONS[weaponId];
    const ammo = activeTeam ? activeTeam.ammo[weaponId] : 0;

    let fuseText = '';
    if (weaponId === 'dynamite') {
      fuseText = ` (fuse ${weaponDef.defaultFuse}s)`;
    } else if (weaponDef.hasFuse) {
      fuseText = ` (fuse ${engine.fuseSeconds}s)`;
    }

    const ammoText =
      weaponId === 'shotgun'
        ? `${engine.shotgunShotsLeft}/${weaponDef.shotsPerTurn} shots`
        : `x${Number.isFinite(ammo) ? ammo : '∞'}`;

    this.weaponLineEl.textContent = `> ${weaponDef.name}${fuseText}   ${ammoText}`;
    this.tipLineEl.textContent = weaponDef.tip;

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

    // Airstrike targeting prompt
    const showAirstrikePrompt =
      engine.phase === 'ACTING' && !isCpuTurn && engine.selectedWeapon === 'airstrike';
    this.airstrikePromptEl.style.display = showAirstrikePrompt ? 'block' : 'none';

    // Bottom-center: Charge power meter
    const showCharge = engine.isCharging || engine.chargeRatio > 0;
    this.chargeWrapEl.classList.toggle('hidden-meter', !showCharge);
    const chargePct = Math.round(clamp(engine.chargeRatio, 0, 1) * 100);
    this.chargeFillEl.style.width = `${chargePct}%`;

    // Bottom-center: Weapon hotbar states (mutated in-place, never recreated)
    const shotgunLocked =
      engine.phase === 'ACTING' &&
      engine.selectedWeapon === 'shotgun' &&
      engine.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn;

    const switchBlockedByPhase =
      isCpuTurn ||
      engine.isCharging ||
      engine.phase === 'RETREAT' ||
      engine.phase === 'RESOLVING' ||
      engine.phase === 'TURN_END' ||
      engine.phase === 'CRATE_DROP' ||
      engine.phase === 'MATCH_OVER';

    for (const id of WEAPON_ORDER) {
      const slot = this.weaponSlots.get(id);
      if (!slot) continue;

      const slotAmmo = activeTeam ? activeTeam.ammo[id] : 0;
      const isActive = engine.selectedWeapon === id;
      const isEmpty = slotAmmo <= 0;
      const isLockedOut = (shotgunLocked && id !== 'shotgun') || switchBlockedByPhase;

      slot.ammoSpan.textContent = Number.isFinite(slotAmmo) ? String(slotAmmo) : '∞';
      slot.button.classList.toggle('active', isActive);
      slot.button.classList.toggle('empty', isEmpty);
      slot.button.classList.toggle('locked', !isEmpty && isLockedOut && !isActive);
      slot.button.disabled = isEmpty || (isLockedOut && !isActive);
    }

    // Quick action buttons
    this.camBtn.textContent =
      camMode === 'behind' ? '[C] Cam: Behind' : '[C] Cam: Tabletop';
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
    this.teamSummaryNodes = [];
  }
}
