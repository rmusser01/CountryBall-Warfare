import { getMiniFlagDataUrl } from '../render/FlagCanvas';
import { ballNames } from '../sim/game/Roster';
import type { MatchView } from '../sim/game/Types';

export interface BallRow {
  unitId: string;
  nationId: string;
  name: string;
  hp: number | null;
  alive: boolean;
  isNext: boolean;
  isActive: boolean;
}

export interface TeamRow {
  teamIndex: number;
  name: string;
  color: string;
  controller: string;
  flagNationId: string | null;
  total: number;
  totalKnown: boolean;
  balls: BallRow[];
  eliminated: boolean;
  expanded: boolean;
}

/** Last-seen ball state, keyed `${viewerTeam ?? 'all'}|${unitId}`. */
export type BallMemory = Map<string, { hp: number; alive: boolean }>;

/**
 * Full roster for every team. Names are always shown; HP and fallen state come
 * only from balls the viewer sees now, else from what that viewer last saw.
 */
export function buildTeamPanelModel(
  view: MatchView,
  memory: BallMemory,
  controllers: readonly (string | null)[],
  expandOverrides: ReadonlyMap<number, boolean>,
): TeamRow[] {
  const viewer = view.getViewerTeamIndex();
  const focusTeam = view.getLocalTeamIndex() ?? viewer;
  const unitsById = new Map(view.units.map((u) => [u.id, u]));
  const many = view.teams.length > 2;

  return view.teams.map((team, t) => {
    const nations = view.config.teams[t]?.nations ?? [];
    const names = ballNames(nations, view.config.teams[t]?.ballNames);
    const balls: BallRow[] = nations.map((nationId, slot) => {
      const unitId = `t${t}_u${slot}`;
      const key = `${viewer ?? 'all'}|${unitId}`;
      const unit = unitsById.get(unitId);
      const seen =
        unit !== undefined &&
        (viewer === null || unit.teamIndex === viewer || view.fog.isUnitVisibleToTeam(viewer, unit));
      if (seen) {
        memory.set(key, { hp: unit.alive ? Math.max(0, Math.ceil(unit.hp)) : 0, alive: unit.alive });
      }
      const known = memory.get(key);
      return {
        unitId,
        nationId,
        name: names[slot],
        hp: known?.hp ?? null,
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
    return {
      teamIndex: t,
      name: team.name,
      color: team.color,
      controller: team.isCpu ? 'CPU' : (controllers[t] ?? ''),
      flagNationId: nations[0] ?? null,
      total: living.reduce((sum, b) => sum + (b.hp ?? 0), 0),
      totalKnown: living.every((b) => b.hp !== null),
      balls,
      eliminated: living.length === 0,
      expanded: !many || (expandOverrides.get(t) ?? (t === focusTeam || t === view.activeTeamIndex)),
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

function safeMiniFlagUrl(nationId: string): string {
  try {
    return getMiniFlagDataUrl(nationId);
  } catch {
    return '';
  }
}

interface BallNodes {
  row: HTMLDivElement;
  fill: HTMLSpanElement;
  hp: HTMLSpanElement;
}

interface TeamNodes {
  block: HTMLDivElement;
  who: HTMLSpanElement;
  total: HTMLSpanElement;
  caret: HTMLSpanElement | null;
  balls: BallNodes[];
}

export class TeamPanel {
  readonly root: HTMLDivElement;
  private readonly memory: BallMemory = new Map();
  private readonly overrides = new Map<number, boolean>();
  private rows: TeamRow[] = [];
  private signature = '';
  private nodes: TeamNodes[] = [];

  constructor() {
    this.root = el('div', 'tp-panel');
  }

  update(view: MatchView, controllers: readonly (string | null)[]): void {
    this.rows = buildTeamPanelModel(view, this.memory, controllers, this.overrides);
    const signature = JSON.stringify(
      this.rows.map((r) => [r.name, r.color, r.balls.map((b) => b.unitId)]),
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
      n.total.textContent = row.totalKnown ? `${row.total}` : `${row.total}+?`;
      row.balls.forEach((ball, j) => {
        const b = n.balls[j];
        b.row.classList.toggle('fallen', !ball.alive);
        b.row.classList.toggle('next', ball.isNext);
        b.row.classList.toggle('active', ball.isActive);
        b.fill.style.width = `${Math.min(100, ball.hp ?? 0)}%`;
        b.hp.textContent = ball.hp === null ? '?' : `${ball.hp}`;
      });
    });
  }

  reset(): void {
    this.memory.clear();
    this.overrides.clear();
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
      const teamFlag = row.flagNationId ? safeMiniFlagUrl(row.flagNationId) : '';
      let flagImg: HTMLImageElement | null = null;
      if (teamFlag) {
        flagImg = el('img', 'tp-team-flag');
        flagImg.src = teamFlag;
        flagImg.alt = '';
      }
      const total = el('span', 'tp-total');
      const caret = many ? el('span', 'tp-caret') : null;
      add(head, stripe);
      if (flagImg) head.appendChild(flagImg);
      add(head, el('span', 'tp-name', row.name), who, total);
      if (caret) head.appendChild(caret);

      const roster = el('div', 'tp-roster');
      const balls = row.balls.map((ball) => {
        const ballRow = el('div', 'tp-ball');
        const flag = el('span', 'tp-flag');
        const img = el('img', '');
        img.src = safeMiniFlagUrl(ball.nationId);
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

      add(block, head, roster);
      this.root.appendChild(block);
      return { block, who, total, caret, balls };
    });
  }
}
