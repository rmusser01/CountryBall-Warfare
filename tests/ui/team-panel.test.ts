import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { ballNames } from '../../src/sim/game/Roster';
import { VoxelMaterial, type MatchConfig, type UnitState } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { buildTeamPanelModel, TeamPanel, type BallMemory } from '../../src/ui/TeamPanel';

function makeFlatIslandGrid(surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 10 && x <= 118 && z >= 10 && z <= 118) {
        for (let y = 1; y < surfaceY; y++) {
          grid.set(x, y, z, VoxelMaterial.DIRT);
        }
        grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

// Team corners far apart so, under fog, no team starts inside another's vision.
const CORNERS = [
  { x: 25, z: 25 },
  { x: 100, z: 100 },
  { x: 25, z: 100 },
  { x: 100, z: 25 },
];

function makeEngine(opts: { fogOfWar: boolean; nations?: string[][]; ballNames?: string[] }): MatchEngine {
  const nations = opts.nations ?? [
    ['poland', 'usa'],
    ['uk', 'france'],
  ];
  const config: MatchConfig = {
    seed: 'team-panel-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: opts.fogOfWar,
    fogVisionRadius: 20,
    customSpawns: nations.flatMap((list, t) =>
      list.map((_, s) => ({
        id: `s${t}_${s}`,
        x: CORNERS[t].x + s * 5,
        y: 17,
        z: CORNERS[t].z,
        teamIndex: t,
      })),
    ),
    teams: nations.map((list, t) => ({
      name: `Team ${t}`,
      color: ['#e63946', '#3a86ff', '#2a9d8f', '#f4a261'][t],
      isCpu: false,
      cpuDifficulty: 'normal' as const,
      nations: list,
      ...(t === 0 && opts.ballNames ? { ballNames: opts.ballNames } : {}),
    })),
  };
  return new MatchEngine(config, makeFlatIslandGrid(16));
}

function unit(engine: MatchEngine, id: string): UnitState {
  return engine.units.find((u) => u.id === id)!;
}

function moveTo(engine: MatchEngine, id: string, x: number, z: number): void {
  const u = unit(engine, id);
  u.pos = { x, y: u.pos.y, z };
}

function refreshFog(engine: MatchEngine): void {
  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
}

describe('team panel model', () => {
  it('lists every ball with live HP when fog is off', () => {
    const engine = makeEngine({ fogOfWar: false });
    const rows = buildTeamPanelModel(engine, new Map(), [], new Map());
    expect(rows.map((r) => r.balls.length)).toEqual([2, 2]);
    expect(rows[1].balls[0].hp).toBe(100);
    expect(rows[1].totalKnown).toBe(true);
  });

  it('shows each team its gun game step, and nobody as out while their balls are on the way back', () => {
    const engine = makeEngine({ fogOfWar: false });
    expect(buildTeamPanelModel(engine, new Map(), [], new Map()).map((r) => r.gun)).toEqual([null, null]);
    engine.teams[0].gunStep = 2;
    engine.teams[1].gunStep = 0;
    for (const u of engine.units.filter((u) => u.teamIndex === 1)) Object.assign(u, { alive: false, hp: 0 });
    const rows = buildTeamPanelModel(engine, new Map(), [], new Map());
    expect(rows.map((r) => r.gun)).toEqual(['3/8 Shotgun', '1/8 Bazooka']);
    expect(rows[1].eliminated).toBe(false);
  });

  it('stops showing a beaten ball as down once its team is up again, seen or not', () => {
    const engine = makeEngine({ fogOfWar: true });
    engine.teams[0].gunStep = 0;
    engine.teams[1].gunStep = 0;
    const memory = new Map([['0|t1_u0', { hp: 0, pending: 0, alive: false }]]);
    const enemy = () => buildTeamPanelModel(engine, memory, [], new Map())[1].balls[0];
    engine.getViewerTeamIndex = () => 0;
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 0;
    refreshFog(engine);
    expect(enemy().alive).toBe(false);
    engine.phase = 'TURN_INTRO';
    engine.activeTeamIndex = 1;
    expect(enemy()).toMatchObject({ alive: true, hp: 100 });
  });

  it('shows ? for enemies never seen by this viewer', () => {
    const engine = makeEngine({ fogOfWar: true }); // enemies spawned out of vision
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 0;
    refreshFog(engine);
    const rows = buildTeamPanelModel(engine, new Map(), [], new Map());
    expect(rows[0].balls.every((b) => b.hp !== null)).toBe(true);
    expect(rows[1].balls.every((b) => b.hp === null && b.alive)).toBe(true);
    expect(rows[1].balls.some((b) => b.isNext)).toBe(false);
    expect(rows[1].totalKnown).toBe(false);
    expect(rows[1].balls.map((b) => b.name)).toEqual(['UK', 'France']); // names are never hidden
  });

  it('uses custom ball names', () => {
    const engine = makeEngine({ fogOfWar: false, ballNames: ['Bolek', ''] });
    const rows = buildTeamPanelModel(engine, new Map(), [], new Map());
    expect(rows[0].balls.map((b) => b.name)).toEqual(['Bolek', 'USA']);
  });

  it('exposes each team flag nation', () => {
    const engine = makeEngine({ fogOfWar: false });
    const rows = buildTeamPanelModel(engine, new Map(), [], new Map());
    expect(rows.map((r) => r.flagNationId)).toEqual(['poland', 'uk']);
  });

  it('numbers repeated countries', () => {
    expect(ballNames(['poland', 'usa', 'poland', 'poland'])).toEqual([
      'Poland',
      'USA',
      'Poland 2',
      'Poland 3',
    ]);
    const engine = makeEngine({
      fogOfWar: false,
      nations: [
        ['poland', 'poland'],
        ['uk', 'france'],
      ],
    });
    expect(engine.units.filter((u) => u.teamIndex === 0).map((u) => u.name)).toEqual([
      'Poland',
      'Poland 2',
    ]);
  });

  it('hidden death stays alive at last-seen HP until seen', () => {
    const engine = makeEngine({ fogOfWar: true });
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 0;
    const memory: BallMemory = new Map();

    // Seen once at full HP
    moveTo(engine, 't1_u0', 30, 25);
    refreshFog(engine);
    let rows = buildTeamPanelModel(engine, memory, [], new Map());
    expect(rows[1].balls[0]).toMatchObject({ hp: 100, alive: true });

    // Dies out of sight: the panel keeps the last-seen state
    moveTo(engine, 't1_u0', 100, 100);
    const enemy = unit(engine, 't1_u0');
    enemy.alive = false;
    enemy.hp = 0;
    refreshFog(engine);
    rows = buildTeamPanelModel(engine, memory, [], new Map());
    expect(rows[1].balls[0]).toMatchObject({ hp: 100, alive: true });
    expect(rows[1].eliminated).toBe(false);

    // Seen again: now it shows as fallen
    moveTo(engine, 't1_u0', 30, 25);
    refreshFog(engine);
    rows = buildTeamPanelModel(engine, memory, [], new Map());
    expect(rows[1].balls[0]).toMatchObject({ hp: 0, alive: false });
  });

  it('keeps separate memory per viewer team', () => {
    const engine = makeEngine({ fogOfWar: true });
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 0;
    const memory: BallMemory = new Map();

    moveTo(engine, 't1_u0', 30, 25);
    refreshFog(engine);
    let rows = buildTeamPanelModel(engine, memory, [], new Map());
    expect(rows[1].balls[0].hp).toBe(100);

    // Team 1's turn, with team 0 out of team 1's vision
    moveTo(engine, 't1_u0', 100, 100);
    engine.activeTeamIndex = 1;
    refreshFog(engine);
    rows = buildTeamPanelModel(engine, memory, [], new Map());
    expect(rows[0].balls.every((b) => b.hp === null)).toBe(true);
    expect(rows[1].balls.every((b) => b.hp === 100)).toBe(true);
  });

  it('collapses non-viewer, non-active teams when there are more than 2', () => {
    const engine = makeEngine({
      fogOfWar: false,
      nations: [['poland'], ['uk'], ['france'], ['germany']],
    });
    engine.activeTeamIndex = 1;
    let rows = buildTeamPanelModel(engine, new Map(), [], new Map());
    expect(rows.map((r) => r.expanded)).toEqual([false, true, false, false]);

    rows = buildTeamPanelModel(engine, new Map(), [], new Map([[2, true]]));
    expect(rows.map((r) => r.expanded)).toEqual([false, true, true, false]);
  });

  it('never marks a hidden active enemy ball as active', () => {
    const engine = makeEngine({ fogOfWar: true });
    engine.teams[1].isCpu = true;
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 1;
    engine.activeUnitId = 't1_u0'; // far outside team 0's vision
    refreshFog(engine);
    const rows = buildTeamPanelModel(engine, new Map(), [], new Map());
    expect(rows[1].balls.some((b) => b.isActive)).toBe(false);
  });

  it('labels CPU teams and connected players', () => {
    const engine = makeEngine({ fogOfWar: false });
    engine.teams[1].isCpu = true;
    const rows = buildTeamPanelModel(engine, new Map(), ['Robert', 'Ignored'], new Map());
    expect(rows.map((r) => r.controller)).toEqual(['Robert', 'CPU']);
  });
});

// Minimal DOM stand-in (subset of the FakeElement in ui-overlays.test.ts)
class FakeClassList {
  private readonly set = new Set<string>();
  constructor(private readonly sync: (value: string) => void) {}
  setFromString(value: string): void {
    this.set.clear();
    for (const part of value.split(/\s+/)) if (part) this.set.add(part);
  }
  add(...tokens: string[]): void {
    for (const t of tokens) if (t) this.set.add(t);
    this.sync(Array.from(this.set).join(' '));
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this.set.delete(t);
    this.sync(Array.from(this.set).join(' '));
  }
  toggle(token: string, force?: boolean): boolean {
    const on = force !== undefined ? force : !this.set.has(token);
    if (on) this.set.add(token);
    else this.set.delete(token);
    this.sync(Array.from(this.set).join(' '));
    return on;
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
}

class FakeElement {
  readonly tagName: string;
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  readonly classList: FakeClassList;
  private _className = '';
  private _textContent = '';
  type = '';
  src = '';
  alt = '';
  title = '';
  blurCount = 0;
  private readonly listeners = new Map<string, Array<(e: unknown) => void>>();

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList((joined) => {
      this._className = joined;
    });
  }
  get className(): string {
    return this._className;
  }
  set className(val: string) {
    this._className = val;
    this.classList.setFromString(val);
  }
  get textContent(): string {
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }
  set textContent(val: string) {
    this._textContent = val;
    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }
  appendChild(child: FakeElement): FakeElement {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child: FakeElement): FakeElement {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  addEventListener(type: string, handler: (e: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }
  click(): void {
    for (const fn of this.listeners.get('click') ?? []) fn({ currentTarget: this, target: this });
  }
  blur(): void {
    this.blurCount++;
  }
  findAll(predicate: (el: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      if (predicate(node)) out.push(node);
      for (const child of node.children) visit(child);
    };
    visit(this);
    return out;
  }
}

describe('TeamPanel DOM', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;
  beforeEach(() => {
    (globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => new FakeElement(tag),
    };
  });
  afterEach(() => {
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  it('renders every ball and marks fallen ones', () => {
    const engine = makeEngine({ fogOfWar: false });
    const panel = new TeamPanel();
    const root = panel.root as unknown as FakeElement;
    panel.update(engine, []);

    expect(root.findAll((e) => e.classList.contains('tp-team')).length).toBe(2);
    const balls = root.findAll((e) => e.classList.contains('tp-ball'));
    expect(balls.length).toBe(4);
    expect(root.findAll((e) => e.tagName === 'BUTTON').length).toBe(0);

    unit(engine, 't1_u0').alive = false;
    unit(engine, 't1_u0').hp = 0;
    panel.update(engine, []);
    const after = root.findAll((e) => e.classList.contains('tp-ball'));
    expect(after).toEqual(balls); // updated in place, not rebuilt
    const fallen = after.filter((e) => e.classList.contains('fallen'));
    expect(fallen.length).toBe(1);
    expect(fallen[0].textContent).toContain('UK');
    panel.dispose();
  });

  it('toggles a collapsed team from its header button when there are more than 2 teams', () => {
    const engine = makeEngine({
      fogOfWar: false,
      nations: [['poland'], ['uk'], ['france']],
    });
    engine.activeTeamIndex = 0;
    const panel = new TeamPanel();
    const root = panel.root as unknown as FakeElement;
    panel.update(engine, []);
    const teams = root.findAll((e) => e.classList.contains('tp-team'));
    expect(teams.map((t) => t.classList.contains('collapsed'))).toEqual([false, true, true]);

    const heads = root.findAll((e) => e.tagName === 'BUTTON');
    expect(heads.length).toBe(3);
    heads[2].click();
    expect(heads[2].blurCount).toBe(1);
    panel.update(engine, []);
    expect(teams[2].classList.contains('collapsed')).toBe(false);
    panel.dispose();
  });

  it('shows the uploaded team flag in the head', () => {
    const id = 'c'.repeat(64) + '.png';
    const engine = makeEngine({ fogOfWar: false });
    engine.config.teams[0].media = { flag: id };
    const panel = new TeamPanel();
    const root = panel.root as unknown as FakeElement;
    panel.update(engine, []);
    const flag = root.findAll((e) => e.classList.contains('tp-team-flag'))[0];
    expect(flag.src.endsWith(`/api/library/assets/${id}`)).toBe(true);
    panel.dispose();
  });

  it('a flag change re-renders the team panel', () => {
    const engine = makeEngine({ fogOfWar: false });
    const panel = new TeamPanel();
    const root = panel.root as unknown as FakeElement;
    panel.update(engine, []);
    const before = root.findAll((e) => e.classList.contains('tp-team'))[0];
    engine.config.teams[0].media = { flag: 'd'.repeat(64) + '.png' };
    panel.update(engine, []);
    const after = root.findAll((e) => e.classList.contains('tp-team'))[0];
    expect(after).not.toBe(before);
    expect(root.findAll((e) => e.classList.contains('tp-team-flag'))[0].src).toContain('d'.repeat(64));
    panel.dispose();
  });
});
