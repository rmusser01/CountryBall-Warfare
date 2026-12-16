import { getMiniFlagDataUrl } from '../render/FlagCanvas';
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
}

type OverlayMode = 'closed' | 'pause' | 'match_over';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function blurTarget(e: Event): void {
  const el = e.currentTarget as HTMLElement | null;
  if (el && typeof el.blur === 'function') {
    el.blur();
  }
}

function safeMiniFlagUrl(nationId: string): string {
  try {
    return getMiniFlagDataUrl(nationId);
  } catch {
    return '';
  }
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
    opts?: { isOnline?: boolean },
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

    // Resume
    const resumeBtn = document.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'btn btn-primary';
    resumeBtn.textContent = 'Resume';
    resumeBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onResume();
    });
    actions.appendChild(resumeBtn);

    // Master Volume Slider (0-100%)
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

    // Mute / Unmute
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'btn';
    muteBtn.textContent = this.pausedMuted ? 'Unmute Audio 🔇' : 'Mute Audio 🔊';
    muteBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.pausedMuted = !this.pausedMuted;
      muteBtn.textContent = this.pausedMuted ? 'Unmute Audio 🔇' : 'Mute Audio 🔊';
      this.callbacks.onMuteToggle();
    });
    actions.appendChild(muteBtn);

    if (isOnline) {
      const note = document.createElement('div');
      note.className = 'pause-online-note';
      note.textContent = 'Match continues live on server';
      actions.appendChild(note);
    } else {
      // Restart Same Seed / Restart Custom Map
      const restartBtn = document.createElement('button');
      restartBtn.type = 'button';
      restartBtn.className = 'btn';
      restartBtn.textContent = isCustomMap ? 'Restart Custom Map' : 'Restart Same Seed';
      restartBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.callbacks.onRestartSameSeed();
      });
      actions.appendChild(restartBtn);

      if (isCustomMap) {
        // Edit Map
        const editMapBtn = document.createElement('button');
        editMapBtn.type = 'button';
        editMapBtn.className = 'btn end-edit-map-btn';
        editMapBtn.textContent = 'Edit Map';
        editMapBtn.addEventListener('click', (e) => {
          blurTarget(e);
          this.callbacks.onEditMap?.();
        });
        actions.appendChild(editMapBtn);
      } else {
        // New Random Island
        const newIslandBtn = document.createElement('button');
        newIslandBtn.type = 'button';
        newIslandBtn.className = 'btn';
        newIslandBtn.textContent = 'New Random Island';
        newIslandBtn.addEventListener('click', (e) => {
          blurTarget(e);
          this.callbacks.onNewIsland();
        });
        actions.appendChild(newIslandBtn);
      }
    }

    // Back to Setup / Leave Match
    const setupBtn = document.createElement('button');
    setupBtn.type = 'button';
    setupBtn.className = 'btn';
    setupBtn.textContent = isOnline ? 'Leave Match' : 'Back to Setup';
    setupBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onBackToSetup();
    });
    actions.appendChild(setupBtn);

    card.appendChild(actions);
    this.backdrop.appendChild(card);
    this.backdrop.style.display = 'flex';
  }

  showMatchOver(
    engine: MatchView,
    opts?: { isOnline?: boolean; isHost?: boolean },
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

    // Victory / Draw Banner
    const banner = document.createElement('h2');
    banner.className = 'victory-banner hud-outline';
    if (winnerTeam) {
      banner.textContent = `🏆 ${winnerTeam.name} WINS!`;
      banner.style.color = winnerTeam.color;
    } else {
      banner.textContent = 'DRAW — MUTUAL ANNIHILATION!';
      banner.style.color = '#fbbf24';
    }
    card.appendChild(banner);

    // Comic victory quote
    const quote = document.createElement('p');
    quote.className = 'victory-quote';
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

      // Winning team roster badges
      if (teamUnits.length > 0) {
        const flagsRow = document.createElement('div');
        flagsRow.className = 'victory-flags';
        for (const u of teamUnits) {
          const pill = document.createElement('span');
          pill.className = u.alive ? 'victory-flag-pill' : 'victory-flag-pill fallen';
          const url = safeMiniFlagUrl(u.nationId);
          if (url) {
            const img = document.createElement('img');
            img.className = 'roster-chip-flag';
            img.src = url;
            img.alt = u.name;
            pill.appendChild(img);
          }
          const nameSpan = document.createElement('span');
          nameSpan.textContent = u.alive ? `${u.name} (${Math.ceil(u.hp)} HP)` : u.name;
          pill.appendChild(nameSpan);
          flagsRow.appendChild(pill);
        }
        card.appendChild(quote);
        card.appendChild(flagsRow);
      } else {
        card.appendChild(quote);
      }
    } else {
      quote.textContent = '"Nobody can into clay today..."';
      card.appendChild(quote);
    }

    // Match Stats Table
    const table = document.createElement('table');
    table.className = 'stats-table';
    const tbody = document.createElement('tbody');

    for (const team of engine.teams) {
      const dmg = Math.round(engine.stats.totalDamageByTeam[team.index] ?? 0);
      const tr = document.createElement('tr');
      const th = document.createElement('th');

      const dot = document.createElement('span');
      dot.className = 'stats-team-dot';
      dot.style.backgroundColor = team.color;
      th.appendChild(dot);

      const label = document.createElement('span');
      label.textContent = `${team.name} Damage`;
      th.appendChild(label);

      const td = document.createElement('td');
      td.textContent = `${dmg} dmg`;

      tr.appendChild(th);
      tr.appendChild(td);
      tbody.appendChild(tr);
    }

    const biggest = engine.stats.biggestSingleHit;
    const biggestText =
      biggest.damage > 0
        ? `${Math.round(biggest.damage)} dmg (${biggest.unitName})`
        : '—';

    const rows: ReadonlyArray<[string, string]> = [
      ['Biggest Single Hit', biggestText],
      ['Drownings', String(engine.stats.drownings)],
      ['Shots Fired', String(engine.stats.shotsFired)],
      ['Crates Collected', String(engine.stats.cratesCollected)],
    ];

    for (const [label, value] of rows) {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.textContent = label;
      const td = document.createElement('td');
      td.textContent = value;
      tr.appendChild(th);
      tr.appendChild(td);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    card.appendChild(table);

    // Footer buttons
    const isCustomMap = Boolean(engine.config.customMapId || engine.config.customMapName);
    const endActions = document.createElement('div');
    endActions.className = 'end-actions';

    if (isOnline) {
      const lobbyBtn = document.createElement('button');
      lobbyBtn.type = 'button';
      lobbyBtn.className = 'btn btn-primary';
      lobbyBtn.textContent = isHost ? 'Return to Lobby' : 'Waiting for Host...';
      lobbyBtn.disabled = !isHost;
      lobbyBtn.addEventListener('click', (e) => {
        blurTarget(e);
        if (isHost) {
          this.callbacks.onReturnToLobby?.();
        }
      });
      endActions.appendChild(lobbyBtn);

      const leaveRoomBtn = document.createElement('button');
      leaveRoomBtn.type = 'button';
      leaveRoomBtn.className = 'btn';
      leaveRoomBtn.textContent = 'Leave Room';
      leaveRoomBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.callbacks.onBackToSetup();
      });
      endActions.appendChild(leaveRoomBtn);
    } else {
      const rematchBtn = document.createElement('button');
      rematchBtn.type = 'button';
      rematchBtn.className = 'btn btn-primary';
      rematchBtn.textContent = isCustomMap ? 'Rematch (Same Map)' : 'Rematch (New Island)';
      rematchBtn.addEventListener('click', (e) => {
        blurTarget(e);
        if (isCustomMap) {
          this.callbacks.onRestartSameSeed();
        } else {
          this.callbacks.onNewIsland();
        }
      });
      endActions.appendChild(rematchBtn);

      if (isCustomMap) {
        const editMapBtn = document.createElement('button');
        editMapBtn.type = 'button';
        editMapBtn.className = 'btn end-edit-map-btn';
        editMapBtn.textContent = 'Edit Map';
        editMapBtn.addEventListener('click', (e) => {
          blurTarget(e);
          this.callbacks.onEditMap?.();
        });
        endActions.appendChild(editMapBtn);
      }

      const setupBtn = document.createElement('button');
      setupBtn.type = 'button';
      setupBtn.className = 'btn';
      setupBtn.textContent = 'Back to Setup';
      setupBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.callbacks.onBackToSetup();
      });
      endActions.appendChild(setupBtn);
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
