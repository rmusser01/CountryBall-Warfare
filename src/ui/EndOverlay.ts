import { safeMiniFlagUrl, teamFlagImg } from './teamMedia';
import { getNationDef } from '../sim/game/Roster';
import type { MatchView } from '../sim/game/Types';

export interface EndOverlayCallbacks {
  onResume: () => void;
  onRestartSameSeed: () => void;
  onNewIsland: () => void;
  onBackToSetup: () => void;
  onReturnToLobby?: () => void;
  onEditMap?: () => void;
  onVolumeChange: (v: number) => void;
  onMuteToggle: () => void;
  onShotGhostToggle?: () => void;
}

type OverlayMode = 'closed' | 'pause' | 'match_over';

/** How long a match-ending pause button stays armed waiting for its confirming second click. */
const CONFIRM_WINDOW_MS = 2500;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function blurTarget(e: Event): void {
  const el = e.currentTarget as HTMLElement | null;
  if (el && typeof el.blur === 'function') {
    el.blur();
  }
}

function makeButton(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener('click', (e) => {
    blurTarget(e);
    onClick();
  });
  return btn;
}

/** Abandoning a match mid-turn is a two-click action: first click arms, second confirms. */
function makeConfirmButton(label: string, className: string, onConfirm: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = label;
  let armedTimer: ReturnType<typeof setTimeout> | null = null;
  const disarm = (): void => {
    if (armedTimer !== null) clearTimeout(armedTimer);
    armedTimer = null;
    btn.textContent = label;
    btn.classList.remove('confirming');
  };
  btn.addEventListener('click', (e) => {
    blurTarget(e);
    if (armedTimer !== null) {
      disarm();
      onConfirm();
      return;
    }
    btn.textContent = `${label}? Click to confirm`;
    btn.classList.add('confirming');
    armedTimer = setTimeout(disarm, CONFIRM_WINDOW_MS);
  });
  return btn;
}

export class EndOverlay {
  private readonly parent: HTMLElement;
  private readonly callbacks: EndOverlayCallbacks;
  private readonly backdrop: HTMLDivElement;

  private mode: OverlayMode = 'closed';
  private pausedMuted = false;

  constructor(parent: HTMLElement, callbacks: EndOverlayCallbacks) {
    this.parent = parent;
    this.callbacks = callbacks;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'overlay-backdrop';
    this.backdrop.style.display = 'none';
    this.parent.appendChild(this.backdrop);
  }

  showPause(
    volume: number,
    muted: boolean,
    isCustomMap = false,
    opts?: { isOnline?: boolean; shotGhost?: boolean; testMatch?: boolean },
  ): void {
    const isOnline = Boolean(opts?.isOnline);
    this.mode = 'pause';
    this.pausedMuted = muted;
    this.backdrop.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'panel-card modal-card';

    const title = document.createElement('h2');
    title.className = 'modal-title hud-outline';
    title.textContent = 'PAUSED';
    card.appendChild(title);

    const actions = document.createElement('div');
    actions.className = 'pause-actions';

    actions.appendChild(
      makeButton('Resume', 'btn btn-primary btn-lg', () => this.callbacks.onResume()),
    );

    // Audio: master volume slider (0-100%) + mute toggle
    const volRow = document.createElement('div');
    volRow.className = 'volume-row';

    const volLabel = document.createElement('span');
    volLabel.textContent = 'Volume';

    const clampedPct = Math.round(clamp(volume, 0, 1) * 100);
    const volSlider = document.createElement('input');
    volSlider.type = 'range';
    volSlider.className = 'volume-slider';
    volSlider.min = '0';
    volSlider.max = '100';
    volSlider.step = '1';
    volSlider.value = String(clampedPct);
    volSlider.setAttribute('aria-label', 'Master Volume');

    const volPct = document.createElement('span');
    volPct.className = 'volume-pct';
    volPct.textContent = `${clampedPct}%`;

    volSlider.addEventListener('input', () => {
      const pct = clamp(Number(volSlider.value) || 0, 0, 100);
      volPct.textContent = `${Math.round(pct)}%`;
      this.callbacks.onVolumeChange(pct / 100);
    });

    volRow.appendChild(volLabel);
    volRow.appendChild(volSlider);
    volRow.appendChild(volPct);
    actions.appendChild(volRow);

    const muteLabel = (): string => (this.pausedMuted ? 'Unmute Audio 🔇' : 'Mute Audio 🔊');
    const muteBtn = makeButton(muteLabel(), 'btn', () => {
      this.pausedMuted = !this.pausedMuted;
      muteBtn.textContent = muteLabel();
      this.callbacks.onMuteToggle();
    });
    actions.appendChild(muteBtn);

    let ghost = opts?.shotGhost ?? true;
    const ghostLabel = (): string => `Last-shot ghost: ${ghost ? 'On' : 'Off'}`;
    const ghostBtn = makeButton(ghostLabel(), 'btn', () => {
      ghost = !ghost;
      ghostBtn.textContent = ghostLabel();
      this.callbacks.onShotGhostToggle?.();
    });
    actions.appendChild(ghostBtn);

    // Match-ending actions sit apart and need a confirming second click
    const danger = document.createElement('div');
    danger.className = 'pause-danger-group';

    const dangerLabel = document.createElement('div');
    dangerLabel.className = 'pause-group-label';
    dangerLabel.textContent = 'Leave this match';
    danger.appendChild(dangerLabel);

    if (isOnline) {
      const note = document.createElement('div');
      note.className = 'pause-online-note';
      note.textContent = 'Match continues live on server';
      danger.appendChild(note);
    } else {
      danger.appendChild(
        makeConfirmButton(isCustomMap ? 'Restart Custom Map' : 'Restart Same Seed', 'btn', () =>
          this.callbacks.onRestartSameSeed(),
        ),
      );
      if (isCustomMap) {
        // A test match from the Level Editor has nothing to lose, so one click ends it
        const make = opts?.testMatch ? makeButton : makeConfirmButton;
        danger.appendChild(make('Edit Map', 'btn end-edit-map-btn', () => this.callbacks.onEditMap?.()));
      } else {
        danger.appendChild(
          makeConfirmButton('New Random Island', 'btn', () => this.callbacks.onNewIsland()),
        );
      }
    }
    danger.appendChild(
      makeConfirmButton(isOnline ? 'Leave Match' : 'Back to Setup', 'btn', () =>
        this.callbacks.onBackToSetup(),
      ),
    );
    actions.appendChild(danger);

    card.appendChild(actions);
    this.backdrop.appendChild(card);
    this.backdrop.style.display = 'flex';
  }

  showMatchOver(
    engine: MatchView,
    opts?: { isOnline?: boolean; isHost?: boolean; unlocked?: string[] },
  ): void {
    const isOnline = Boolean(opts?.isOnline);
    const isHost = Boolean(opts?.isHost);
    this.mode = 'match_over';
    this.backdrop.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'panel-card end-modal-card';

    const winnerTeam =
      !engine.isDraw && engine.winnerTeamIndex !== null
        ? (engine.teams[engine.winnerTeamIndex] ?? null)
        : null;

    // Victory / Draw ribbon in the winner's colour
    const banner = document.createElement('h2');
    banner.className = 'victory-banner hud-outline';
    if (winnerTeam) {
      const winnerCfg = engine.config.teams[winnerTeam.index];
      const flag = winnerCfg && teamFlagImg(winnerCfg, 'victory-team-flag');
      if (flag) banner.appendChild(flag);
      const text = document.createElement('span');
      text.textContent = `🏆 ${winnerTeam.name} WINS!`;
      banner.appendChild(text);
      banner.style.backgroundColor = winnerTeam.color;
    } else {
      banner.textContent = 'DRAW — MUTUAL ANNIHILATION!';
      banner.style.backgroundColor = '#f59e0b';
    }
    card.appendChild(banner);

    // Comic victory quote + winning roster
    const quote = document.createElement('p');
    quote.className = 'victory-quote';
    card.appendChild(quote);
    if (winnerTeam) {
      const teamUnits = engine.units.filter((u) => u.teamIndex === winnerTeam.index);
      const spokesman = teamUnits.find((u) => u.alive) ?? teamUnits[0];
      if (spokesman) {
        const nation = getNationDef(spokesman.nationId);
        const line = nation.quips.victory[0] ?? 'Victory!';
        quote.textContent = `"${line}" — ${nation.name}`;
      } else {
        quote.textContent = `"Clay secured!" — ${winnerTeam.name}`;
      }

      if (teamUnits.length > 0) {
        const flagsRow = document.createElement('div');
        flagsRow.className = 'victory-flags';
        for (const u of teamUnits) {
          const token = document.createElement('div');
          token.className = u.alive ? 'victory-ball' : 'victory-ball fallen';
          const url = safeMiniFlagUrl(u.nationId, u.skin);
          if (url) {
            const img = document.createElement('img');
            img.className = 'victory-ball-flag';
            img.src = url;
            img.alt = u.name;
            token.appendChild(img);
          }
          const nameSpan = document.createElement('span');
          nameSpan.className = 'victory-ball-name';
          nameSpan.textContent = u.name;
          token.appendChild(nameSpan);
          const hpSpan = document.createElement('span');
          hpSpan.className = 'victory-ball-hp';
          hpSpan.textContent = u.alive ? `${Math.ceil(u.hp)} HP` : 'KO';
          token.appendChild(hpSpan);
          flagsRow.appendChild(token);
        }
        card.appendChild(flagsRow);
      }
    } else {
      quote.textContent = '"Nobody can into clay today..."';
    }

    if (opts?.unlocked?.length) {
      const unlocks = document.createElement('p');
      unlocks.className = 'skin-unlocks';
      unlocks.textContent = `New skins unlocked: ${opts.unlocked.join(', ')}`;
      card.appendChild(unlocks);
    }

    // Damage dealt per team, as bars on a shared scale
    const dmgSection = document.createElement('div');
    dmgSection.className = 'stats-damage';
    const dmgTitle = document.createElement('div');
    dmgTitle.className = 'stats-section-title';
    dmgTitle.textContent = 'Damage dealt';
    dmgSection.appendChild(dmgTitle);

    const damages = engine.teams.map((team) =>
      Math.round(engine.stats.totalDamageByTeam[team.index] ?? 0),
    );
    const maxDmg = Math.max(1, ...damages);
    engine.teams.forEach((team, i) => {
      const row = document.createElement('div');
      row.className = 'stats-damage-row';

      const name = document.createElement('span');
      name.className = 'stats-damage-name';
      name.textContent = team.name;
      name.style.borderLeftColor = team.color;

      const track = document.createElement('div');
      track.className = 'stats-damage-track';
      const fill = document.createElement('div');
      fill.className = 'stats-damage-fill';
      fill.style.backgroundColor = team.color;
      fill.style.width = `${Math.round((damages[i] / maxDmg) * 100)}%`;
      track.appendChild(fill);

      const value = document.createElement('span');
      value.className = 'stats-damage-value';
      value.textContent = `${damages[i]} dmg`;

      row.appendChild(name);
      row.appendChild(track);
      row.appendChild(value);
      dmgSection.appendChild(row);
    });
    card.appendChild(dmgSection);

    // Highlight tiles
    const biggest = engine.stats.biggestSingleHit;
    const biggestText =
      biggest.damage > 0 ? `${Math.round(biggest.damage)} dmg (${biggest.unitName})` : '—';

    const tiles: ReadonlyArray<[string, string, string]> = [
      ['💥', biggestText, 'Biggest Single Hit'],
      ['🌊', String(engine.stats.drownings), 'Drownings'],
      ['🎯', String(engine.stats.shotsFired), 'Shots Fired'],
      ['📦', String(engine.stats.cratesCollected), 'Crates Collected'],
    ];
    const tileGrid = document.createElement('div');
    tileGrid.className = 'stats-tiles';
    for (const [icon, value, label] of tiles) {
      const tile = document.createElement('div');
      tile.className = 'stats-tile';
      const iconEl = document.createElement('span');
      iconEl.className = 'stats-tile-icon';
      iconEl.textContent = icon;
      const valueEl = document.createElement('span');
      valueEl.className = 'stats-tile-value';
      valueEl.textContent = value;
      const labelEl = document.createElement('span');
      labelEl.className = 'stats-tile-label';
      labelEl.textContent = label;
      tile.appendChild(iconEl);
      tile.appendChild(valueEl);
      tile.appendChild(labelEl);
      tileGrid.appendChild(tile);
    }
    card.appendChild(tileGrid);

    // Footer buttons
    const isCustomMap = Boolean(engine.config.customMapId || engine.config.customMapName);
    const endActions = document.createElement('div');
    endActions.className = 'end-actions';

    if (isOnline) {
      const lobbyBtn = makeButton(
        isHost ? 'Return to Lobby' : 'Waiting for Host...',
        'btn btn-primary btn-lg',
        () => {
          if (isHost) {
            this.callbacks.onReturnToLobby?.();
          }
        },
      );
      lobbyBtn.disabled = !isHost;
      endActions.appendChild(lobbyBtn);
      endActions.appendChild(makeButton('Leave Room', 'btn', () => this.callbacks.onBackToSetup()));
    } else {
      endActions.appendChild(
        makeButton(
          isCustomMap ? 'Rematch (Same Map)' : 'Rematch (New Island)',
          'btn btn-primary btn-lg',
          () => {
            if (isCustomMap) {
              this.callbacks.onRestartSameSeed();
            } else {
              this.callbacks.onNewIsland();
            }
          },
        ),
      );
      if (isCustomMap) {
        endActions.appendChild(
          makeButton('Edit Map', 'btn end-edit-map-btn', () => this.callbacks.onEditMap?.()),
        );
      }
      endActions.appendChild(
        makeButton('Back to Setup', 'btn', () => this.callbacks.onBackToSetup()),
      );
    }

    card.appendChild(endActions);

    this.backdrop.appendChild(card);
    this.backdrop.style.display = 'flex';
  }

  hide(): void {
    this.mode = 'closed';
    this.backdrop.style.display = 'none';
  }

  isOpen(): boolean {
    return this.mode !== 'closed';
  }

  isPauseOpen(): boolean {
    return this.mode === 'pause';
  }

  dispose(): void {
    this.mode = 'closed';
    if (this.backdrop.parentNode) {
      this.backdrop.parentNode.removeChild(this.backdrop);
    }
  }
}
