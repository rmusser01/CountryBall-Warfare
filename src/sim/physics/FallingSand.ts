import { UNIT_COLLISION_RADIUS, VoxelMaterial, type UnitState, type Vec3 } from '../core/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { overlapsSolid } from './PhysicsStepper';

const { AIR, SAND } = VoxelMaterial;
/** Seconds sand takes to move one block. */
const SAND_TICK = 1 / 20;
/**
 * How long one collapse may keep sliding. Untouched slopes can be too steep already, so a slide could
 * creep across the whole map while everyone waits. After this, sand with nothing under it still drops.
 */
const SLIDE_SECONDS = 3;
/** Sand that came down fewer blocks than this doesn't hurt. */
const CRUSH_MIN_FALL = 3;
/** Most health one collapse takes, the same as a fall. */
const CRUSH_MAX = 35;
/** Set in `state` while a tick runs: this sand has had its move. */
const MOVED = 128;

/**
 * Loose sand: it drops, slides down anything steeper than one in one, and lies on balls instead of
 * passing through them. A block only starts to move when one next to it goes away, so a map never
 * collapses by itself. No randomness: the same grid always settles the same way.
 */
export class FallingSand {
  /** Sand that may move next, by grid index. An index can be out of date or in here twice; `state` decides. */
  private loose: number[] = [];
  /** For each block of the grid: 0, or loose sand: 1 + how many blocks it has come down, as far as that matters. */
  private readonly state: Uint8Array;
  /** Blocks that fell on each ball in this collapse. */
  private readonly hits = new Map<UnitState, number>();
  private readonly emptied: number[] = [];
  private readonly layer: number;
  private clock = 0;
  /** Seconds sand has moved since something other than sand last went away. */
  private age = 0;
  private moving = false;
  private spared: UnitState | null = null;

  constructor(private readonly grid: VoxelGrid) {
    this.layer = grid.sizeX * grid.sizeZ;
    this.state = new Uint8Array(grid.rawData().length);
    grid.emptied = this.emptied;
  }

  /** Nothing moves, or is about to, and every hit has been handed out. */
  get quiet(): boolean {
    this.wake();
    return !this.moving && this.hits.size === 0;
  }

  /** `unit` sets the next slide off itself, so that one doesn't hurt it. Ends when something other than sand goes. */
  spare(unit: UnitState): void {
    this.spared = unit;
  }

  /** Moves the sand on. When it comes to rest, returns the balls it hurt. */
  step(dt: number, units: readonly UnitState[]): Array<{ unit: UnitState; damage: number }> {
    this.wake();
    if (this.loose.length === 0) {
      this.moving = false;
      this.clock = 0;
    } else {
      this.clock += dt;
      if (this.clock < SAND_TICK - 1e-9) return [];
      this.clock -= SAND_TICK;
      this.moving = this.tick(units);
      if (this.moving) this.age += SAND_TICK;
      this.wake(true);
    }
    if (this.moving || this.hits.size === 0) return [];
    // A ball has two rows of blocks over it in Side View and four columns in 3D.
    const each = this.grid.strip ? 2 : 1;
    const hurt = [...this.hits].map(([unit, blocks]) => ({ unit, damage: Math.min(CRUSH_MAX, blocks * each) }));
    this.hits.clear();
    return hurt;
  }

  /** The sand beside and above every block that went away may move now. `own`: it was sand moving on. */
  private wake(own = false): void {
    if (this.emptied.length === 0) return;
    if (!own) {
      this.age = 0;
      this.spared = null;
    }
    for (const at of this.emptied) {
      if (this.grid.strip && at % this.layer >= this.grid.sizeX) continue; // the other slices are copies
      this.loosen(at + this.layer);
      for (const near of this.beside(at)) {
        this.loosen(near);
        this.loosen(near + this.layer);
      }
    }
    this.emptied.length = 0;
  }

  private loosen(at: number): void {
    if (this.state[at] !== 0 || !this.isLoose(at)) return;
    this.state[at] = 1;
    this.loose.push(at);
    this.moving = true;
  }

  private moveTo(at: number, fallen: number): void {
    this.state[at] = MOVED | (1 + Math.min(fallen, CRUSH_MIN_FALL));
    this.loose.push(at);
  }

  /** One block of movement for all loose sand, lowest first. Returns whether any moved. */
  private tick(units: readonly UnitState[]): boolean {
    const { state, layer } = this;
    const held = this.ballCells(units);
    const starts = Int32Array.from(this.loose).sort();
    this.loose = [];
    let moved = false;
    for (let i = 0; i < starts.length; i++) {
      if (starts[i] === starts[i - 1]) continue;
      // The block, then the sand standing on it, so a column comes down in one piece.
      for (let at = starts[i]; at < state.length && !(state[at] & MOVED); at += layer) {
        const fallen = Math.max(0, state[at] - 1);
        state[at] = 0;
        if (!this.isLoose(at)) break;
        const to = this.next(at, held);
        if (to < 0) {
          if (fallen >= CRUSH_MIN_FALL) this.land(at, held);
          if (this.touchesBall(at, held)) {
            state[at] = 1; // moves on when the ball does
            this.loose.push(at);
          }
          break;
        }
        this.put(to, SAND);
        this.moveTo(to, fallen + 1);
        moved = true;
        // What stands on it drops into its place, so of the whole column only the top has to be cleared.
        for (let above = at + layer; !(state[above] & MOVED) && !held.has(at) && this.isLoose(above); above += layer) {
          this.emptied.push(at); // it did move, so the sand beside it may too
          this.moveTo(at, Math.max(1, state[above]));
          state[above] = 0;
          at = above;
        }
        this.put(at, AIR);
      }
    }
    for (const at of this.loose) state[at] &= ~MOVED;
    return moved;
  }

  /** Where the sand at `at` goes: straight down, or else down to a side that is open. -1: it stays. */
  private next(at: number, held: ReadonlyMap<number, UnitState>): number {
    if (at < this.layer) return -1;
    const open = (i: number) => this.grid.rawData()[i] === AIR && !held.has(i) && !this.inBuilding(i);
    if (open(at - this.layer)) return at - this.layer;
    if (this.age > SLIDE_SECONDS) return -1;
    const sides = this.beside(at);
    const first = at + Math.floor(at / this.layer); // a different side first from block to block, so heaps are even
    for (let i = 0; i < sides.length; i++) {
      const side = sides[(first + i) % sides.length];
      if (open(side) && open(side - this.layer)) return side - this.layer;
    }
    return -1;
  }

  /** Sand came to rest: counts as a hit if it lies on a ball, directly or on other sand. */
  private land(at: number, held: ReadonlyMap<number, UnitState>): void {
    let below = at - this.layer;
    while (below >= 0 && this.grid.rawData()[below] === SAND) below -= this.layer;
    const unit = held.get(below);
    if (unit && !unit.frozen && unit !== this.spared) this.hits.set(unit, (this.hits.get(unit) ?? 0) + 1);
  }

  private touchesBall(at: number, held: ReadonlyMap<number, UnitState>): boolean {
    return [at, ...this.beside(at)].some((i) => held.has(i) || held.has(i - this.layer));
  }

  /** The blocks next to `at` on the same level, inside the board. */
  private beside(at: number): number[] {
    const { sizeX, sizeZ, strip } = this.grid;
    const x = at % sizeX;
    const z = Math.floor((at % this.layer) / sizeX);
    const out: number[] = [];
    if (x > 0) out.push(at - 1);
    if (x < sizeX - 1) out.push(at + 1);
    if (!strip && z > 0) out.push(at - sizeX);
    if (!strip && z < sizeZ - 1) out.push(at + sizeX);
    return out;
  }

  /** The blocks each living ball takes up. */
  private ballCells(units: readonly UnitState[]): Map<number, UnitState> {
    const { sizeX, sizeY, sizeZ, strip } = this.grid;
    const cells = new Map<number, UnitState>();
    for (const unit of units) {
      if (!unit.alive) continue;
      for (const { x, y, z } of cellsIn(unit.pos)) {
        if (x < 0 || x >= sizeX || y < 0 || y >= sizeY || z < 0 || z >= sizeZ) continue;
        cells.set(y * this.layer + (strip ? 0 : z * sizeX) + x, unit);
      }
    }
    return cells;
  }

  private isLoose(at: number): boolean {
    return this.grid.rawData()[at] === SAND && !this.inBuilding(at);
  }

  private inBuilding(at: number): boolean {
    if (!this.grid.isBuilding) return false;
    const { x, y, z } = this.at(at);
    return this.grid.isBuilding(x, y, z);
  }

  private put(at: number, mat: VoxelMaterial): void {
    const { x, y, z } = this.at(at);
    this.grid.set(x, y, z, mat);
  }

  private at(i: number): Vec3 {
    const { sizeX } = this.grid;
    return { x: i % sizeX, y: Math.floor(i / this.layer), z: Math.floor((i % this.layer) / sizeX) };
  }
}

/** The blocks a ball at `pos` takes up. */
function cellsIn(pos: Vec3): Vec3[] {
  const r = UNIT_COLLISION_RADIUS - 1e-3; // resting against a block is not in it
  const gap = (p: number, i: number) => p - Math.max(i, Math.min(p, i + 1));
  const cells: Vec3[] = [];
  for (let y = Math.floor(pos.y - r); y <= pos.y + r; y++) {
    for (let z = Math.floor(pos.z - r); z <= pos.z + r; z++) {
      for (let x = Math.floor(pos.x - r); x <= pos.x + r; x++) {
        if (Math.hypot(gap(pos.x, x), gap(pos.y, y), gap(pos.z, z)) < r) cells.push({ x, y, z });
      }
    }
  }
  return cells;
}

/**
 * Lifts a buried ball onto the sand over it. Buried: sand right above it and no way to move a whole block.
 * Returns false when it isn't, or when something other than sand is in the way.
 */
export function climbOut(grid: VoxelGrid, unit: UnitState): boolean {
  const { x, y, z } = unit.pos;
  const r = UNIT_COLLISION_RADIUS;
  if (grid.get(x, Math.floor(y + r - 1e-3) + 1, z) !== SAND) return false;
  const ways = grid.strip ? [[1, 0], [-1, 0]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  if (ways.some(([dx, dz]) => !overlapsSolid(grid, x + dx, y, z + dz, r))) return false;
  // a whole block up at least: for a ball resting on an edge, less than that is still the hole it lies in
  for (let floor = Math.ceil(y - r - 1e-3) + 1; floor <= grid.sizeY; floor++) {
    const pos = { x, y: floor + r, z };
    const inWay = cellsIn(pos).map((c) => grid.get(c.x, c.y, c.z)).filter((m) => m !== AIR);
    if (inWay.some((m) => m !== SAND)) return false;
    if (inWay.length > 0) continue;
    unit.pos = pos;
    unit.vel = { x: 0, y: 0, z: 0 };
    unit.fallStartY = pos.y;
    unit.grounded = false;
    unit.settled = false;
    unit.sleepTimer = 0;
    return true;
  }
  return false;
}
