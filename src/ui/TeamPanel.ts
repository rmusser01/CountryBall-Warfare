import { HpCountdown, pendingTint } from './hpCountdown';
import { gunStepLabel } from '../sim/game/GunGame';
import { flagImg, safeMiniFlagUrl } from './teamMedia';
import { effectiveHp } from '../sim/physics/Damage';
import type { SkinId } from '../sim/game/Skins';
import { ballNames } from '../sim/game/Roster';
import { fullHp, type MatchView } from '../sim/game/Types';

export interface BallRow {
  unitId: string;
  nationId: string;
  skin?: SkinId;
  name: string;
  hp: number | null;
  /** What a full bar stands for. */
  full: number;
  /** Part of `hp` that comes off when the turn settles. */
  pending: number;
  alive: boolean;
  isNext: boolean;
  isActive: boolean;
}

export interface TeamKeepStatus {
  hp: number;
  alive: boolean;
  known: boolean;
}

export interface TeamRow {
  teamIndex: number;
  name: string;
  color: string;
  controller: string;
  flagNationId: string | null;
  flagAsset?: string;
  total: number;
  totalKnown: boolean;
  balls: BallRow[];
  eliminated: boolean;
  expanded: boolean;
  keep: TeamKeepStatus | null;
  wonderTurnsLeft: number | null;
  /** Gun game: "3/8 Shotgun"; null otherwise. */
  gun: string | null;
}

/** Last-seen ball state, keyed `${viewerTeam ?? 'all'}|${unitId}`. */
export type BallMemory = Map<string, { hp: number; pending: number; alive: boolean }>;

/**
 * Full roster for every team. Names are always shown; HP and fallen state come
 * only from balls the viewer sees now, else from what that viewer last saw.
 */
export function buildTeamPanelModel(
  view: MatchView,
  memory: BallMemory,
  controllers: readonly (string | null)[],
  expandOverrides: ReadonlyMap<number, boolean>,
  destroyedKeepTeams?: ReadonlySet<number>,
): TeamRow[] {
  const viewer = view.getViewerTeamIndex();
  const focusTeam = view.getLocalTeamIndex() ?? viewer;
  const unitsById = new Map(view.units.map((u) => [u.id, u]));
  const many = view.teams.length > 2;

  return view.teams.map((team, t) => {
    const nations = view.config.teams[t]?.nations ?? [];
    const skins = view.config.teams[t]?.ballSkins;
    const names = ballNames(nations, view.config.teams[t]?.ballNames);
    const returned =
      team.gunStep !== undefined &&
      t === view.activeTeamIndex &&
      (view.phase === 'TURN_INTRO' || view.phase === 'CRATE_DROP');
    const balls: BallRow[] = nations.map((nationId, slot) => {
      const unitId = `t${t}_u${slot}`;
      const key = `${viewer ?? 'all'}|${unitId}`;
      const unit = unitsById.get(unitId);
      const seen =
        unit !== undefined &&
        (viewer === null || unit.teamIndex === viewer || view.fog.isUnitVisibleToTeam(viewer, unit));
      if (seen) {
        const hp = unit.alive ? Math.max(0, Math.ceil(unit.hp)) : 0;
        const pending = hp > 0 ? hp - Math.max(0, Math.ceil(effectiveHp(unit))) : 0;
        memory.set(key, { hp, pending, alive: unit.alive });
      } else if (memory.get(key)?.alive === false && returned) {
        // gun game: its turn has started, so everyone knows it is up again, and whole
        memory.set(key, { hp: fullHp(unit ?? view.units[0] ?? {}), pending: 0, alive: true });
      }
      const known = memory.get(key);
      return {
        unitId,
        nationId,
        skin: skins?.[slot],
        name: names[slot],
        hp: known?.hp ?? null,
        // every ball in a match starts alike, so a hidden one borrows another's cap
        full: fullHp(unit ?? view.units[0] ?? {}),
        pending: known?.pending ?? 0,
        alive: known?.alive ?? true,
        isNext: false,
        // Matches the server's redaction of a hidden active unit
        isActive: seen && unitId === view.activeUnitId,
      };
    });

    const cursor = team.nextUnitCursor;
    if (cursor >= 0 && (viewer === null || t === viewer)) {
      const next = [...balls.slice(cursor), ...balls.slice(0, cursor)].find((b) => b.alive);
      if (next) next.isNext = true;
    }

    const living = balls.filter((b) => b.alive);
    let keep: TeamKeepStatus | null = null;
    let wonderTurnsLeft: number | null = null;

    if (view.forts !== null) {
      if (destroyedKeepTeams?.has(t)) {
        keep = { hp: 0, alive: false, known: true };
      } else {
        const keepBuilding =
          view.forts.buildings.find((b) => b.kind === 'keep' && b.teamIndex === t) ?? null;
        if (keepBuilding !== null) {
          const keepVisible =
            viewer === null ||
            t === viewer ||
            !keepBuilding.alive ||
            view.fog.isPointVisible(viewer, keepBuilding.pos);
          keep = keepVisible
            ? {
                hp: keepBuilding.alive ? Math.max(0, Math.ceil(keepBuilding.hp)) : 0,
                alive: keepBuilding.alive,
                known: true,
              }
            : { hp: 0, alive: true, known: false };
        } else {
          keep =
            living.length === 0
              ? { hp: 0, alive: false, known: true }
              : { hp: 0, alive: true, known: false };
        }
      }
      const rawWonder = view.forts.wonderTurnsLeftByTeam[t];
      wonderTurnsLeft = typeof rawWonder === 'number' ? rawWonder : null;
    }

    return {
      teamIndex: t,
      name: team.name,
      color: team.color,
      controller: team.isCpu ? 'CPU' : (controllers[t] ?? ''),
      flagNationId: nations[0] ?? null,
      flagAsset: view.config.teams[t]?.media?.flag,
      total: living.reduce((sum, b) => sum + (b.hp ?? 0), 0),
      totalKnown: living.every((b) => b.hp !== null),
      balls,
      // gun game puts nobody out: beaten balls return
      eliminated: team.gunStep === undefined && living.length === 0,
      gun: team.gunStep === undefined ? null : gunStepLabel(team.gunStep),
      expanded: !many || (expandOverrides.get(t) ?? (t === focusTeam || t === view.activeTeamIndex)),
      keep,
      wonderTurnsLeft,
    };
  });
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function add(parent: HTMLElement, ...children: HTMLElement[]): void {
  for (const child of children) parent.appendChild(child);
}

interface BallNodes {
  row: HTMLDivElement;
  fill: HTMLSpanElement;
  hp: HTMLSpanElement;
}

interface TeamNodes {
  block: HTMLDivElement;
  who: HTMLSpanElement;
  keepBadge: HTMLSpanElement;
  wonderBadge: HTMLSpanElement;
  total: HTMLSpanElement;
  gun: HTMLDivElement;
  caret: HTMLSpanElement | null;
  balls: BallNodes[];
}

export class TeamPanel {
  readonly root: HTMLDivElement;
  private readonly memory: BallMemory = new Map();
  private readonly counts = new HpCountdown();
  private readonly overrides = new Map<number, boolean>();
  private readonly destroyedKeepTeams = new Set<number>();
  private rows: TeamRow[] = [];
  private signature = '';
  private nodes: TeamNodes[] = [];

  constructor() {
    this.root = el('div', 'tp-panel');
  }

  markKeepDestroyed(teamIndex: number): void {
    this.destroyedKeepTeams.add(teamIndex);
  }

  update(view: MatchView, controllers: readonly (string | null)[]): void {
    this.rows = buildTeamPanelModel(
      view,
      this.memory,
      controllers,
      this.overrides,
      this.destroyedKeepTeams,
    );
    const signature = JSON.stringify(
      this.rows.map((r) => [r.name, r.color, r.flagNationId, r.flagAsset, r.balls.map((b) => b.unitId)]),
    );
    if (signature !== this.signature) {
      this.signature = signature;
      this.build();
    }

    this.rows.forEach((row, i) => {
      const n = this.nodes[i];
      n.block.classList.toggle('active', row.teamIndex === view.activeTeamIndex);
      n.block.classList.toggle('eliminated', row.eliminated);
      n.block.classList.toggle('collapsed', !row.expanded);
      if (n.caret) n.caret.textContent = row.expanded ? '▾' : '▸';
      n.who.textContent = row.controller ? `· ${row.controller}` : '';
      n.gun.textContent = row.gun ?? '';
      n.gun.style.display = row.gun ? '' : 'none';
      if (row.keep !== null) {
        n.keepBadge.style.display = 'inline-flex';
        n.keepBadge.textContent = row.keep.known
          ? row.keep.alive
            ? `🏰 ${row.keep.hp}`
            : '🏰 0'
          : '🏰 ?';
        n.keepBadge.classList.toggle('destroyed', row.keep.known && !row.keep.alive);
        n.keepBadge.classList.toggle('fogged', !row.keep.known);
        n.keepBadge.title = row.keep.known
          ? row.keep.alive
            ? `Citadel Keep: ${row.keep.hp} HP`
            : 'Citadel Keep Destroyed'
          : 'Enemy Keep hidden in Fog of War';
      } else {
        n.keepBadge.style.display = 'none';
        n.keepBadge.textContent = '';
      }
      if (row.wonderTurnsLeft !== null) {
        n.wonderBadge.style.display = 'inline-flex';
        n.wonderBadge.textContent = `🏛️ ${row.wonderTurnsLeft}T`;
        n.wonderBadge.title = `Grand Wonder: ${row.wonderTurnsLeft} turns to victory`;
      } else {
        n.wonderBadge.style.display = 'none';
        n.wonderBadge.textContent = '';
      }
      const total = this.counts.next(`t${row.teamIndex}`, row.total);
      n.total.textContent = row.totalKnown ? `${total}` : `${total}+?`;
      row.balls.forEach((ball, j) => {
        const b = n.balls[j];
        b.row.classList.toggle('fallen', !ball.alive);
        b.row.classList.toggle('next', ball.isNext);
        b.row.classList.toggle('active', ball.isActive);
        b.fill.style.width = `${Math.min(100, ((ball.hp ?? 0) * 100) / ball.full)}%`;
        b.fill.style.backgroundImage = pendingTint(ball.hp ?? 0, ball.pending);
        b.hp.textContent = ball.hp === null ? '?' : `${this.counts.next(ball.unitId, ball.hp)}`;
      });
    });
  }

  reset(): void {
    this.memory.clear();
    this.overrides.clear();
    this.destroyedKeepTeams.clear();
    this.rows = [];
    this.signature = '';
    this.nodes = [];
    this.root.textContent = '';
  }

  dispose(): void {
    this.reset();
    this.root.parentNode?.removeChild(this.root);
  }

  private build(): void {
    this.root.textContent = '';
    const many = this.rows.length > 2;
    this.nodes = this.rows.map((row) => {
      const block = el('div', 'tp-team');
      const head = el(many ? 'button' : 'div', many ? 'tp-head hud-interactive' : 'tp-head');
      if (many) {
        head.title = 'Show or hide this team';
        head.addEventListener('click', () => {
          head.blur(); // keep Space (jump) from re-clicking it
          this.overrides.set(row.teamIndex, !(this.rows[row.teamIndex]?.expanded ?? false));
        });
      }
      const stripe = el('span', 'tp-stripe');
      stripe.style.backgroundColor = row.color;
      const who = el('span', 'tp-who');
      const keepBadge = el('span', 'tp-keep-badge');
      keepBadge.style.display = 'none';
      const wonderBadge = el('span', 'tp-wonder-badge');
      wonderBadge.style.display = 'none';
      const teamFlag = flagImg(row.flagAsset, row.flagNationId, 'tp-team-flag');
      const total = el('span', 'tp-total');
      const caret = many ? el('span', 'tp-caret') : null;
      add(head, stripe);
      if (teamFlag) head.appendChild(teamFlag);
      add(head, el('span', 'tp-name', row.name), who, keepBadge, wonderBadge, total);
      if (caret) head.appendChild(caret);

      const roster = el('div', 'tp-roster');
      const balls = row.balls.map((ball) => {
        const ballRow = el('div', 'tp-ball');
        const flag = el('span', 'tp-flag');
        const img = el('img', '');
        img.src = safeMiniFlagUrl(ball.nationId, ball.skin);
        img.alt = '';
        flag.appendChild(img);
        const bar = el('span', 'tp-bar');
        const fill = el('span', 'tp-fill');
        fill.style.backgroundColor = row.color;
        bar.appendChild(fill);
        const hp = el('span', 'tp-hp');
        add(ballRow, flag, el('span', 'tp-bname', ball.name), bar, hp);
        roster.appendChild(ballRow);
        return { row: ballRow, fill, hp };
      });

      const gun = el('div', 'tp-gun');
      add(block, head, gun, roster);
      this.root.appendChild(block);
      return { block, who, keepBadge, wonderBadge, total, caret, balls, gun };
    });
  }
}
