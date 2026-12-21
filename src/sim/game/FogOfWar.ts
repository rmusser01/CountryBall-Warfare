import {
  GRID_X,
  GRID_Z,
  type CritterState,
  type ProjectileState,
  type TeamState,
  type TurnPhase,
  type UnitState,
  type Vec3,
} from './Types';

export const FOG_UNEXPLORED = 0 as const;
export const FOG_EXPLORED = 1 as const;
export const FOG_VISIBLE = 2 as const;

export type FogCellState = typeof FOG_UNEXPLORED | typeof FOG_EXPLORED | typeof FOG_VISIBLE;

export const DEFAULT_FOG_VISION_RADIUS = 30;
export const PROJECTILE_REVEAL_RADIUS = 12;
export const CRITTER_FOG_RADIUS = 12;
export const HUSSAR_FLYING_FOG_RADIUS = 16;
export const IMPACT_REVEAL_DURATION = 3.5;
const ELEVATION_BONUS_BASE_OFFSET = 6;
const ELEVATION_BONUS_PER_VOXEL = 0.45;
const MAX_ELEVATION_BONUS = 10;
const MEMORY_MAX_AGE_SECONDS = 180;

export interface ExtraVisionSource {
  /** `null` = global reveal for all teams (e.g. alive connected Wonders). */
  teamIndex: number | null;
  pos: Vec3;
  radius: number;
}

/**
 * Computes the subtle elevation vision bonus granted for height above `waterLevel`.
 */
export function computeElevationVisionBonus(y: number, waterLevel: number): number {
  const heightAboveBase = y - waterLevel - ELEVATION_BONUS_BASE_OFFSET;
  return clamp(heightAboveBase * ELEVATION_BONUS_PER_VOXEL, 0, MAX_ELEVATION_BONUS);
}

interface TemporaryReveal {
  teamIndex: number;
  x: number;
  z: number;
  radius: number;
  ttl: number;
}

interface RememberedEnemy {
  pos: Vec3;
  age: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Pure headless 3-state Fog of War simulation (0=Unexplored, 1=Explored, 2=Visible)
 * with shared allied vision across all alive teammates on each team, elevation sight
 * bonuses, flying projectile scout trails, and temporary explosion impact reveals.
 */
export class FogOfWar {
  readonly enabled: boolean;
  readonly baseVisionRadius: number;
  readonly teamCount: number;
  readonly sizeX: number;
  readonly sizeZ: number;

  private readonly grids: Uint8Array[];
  private readonly prevGrids: Uint8Array[];
  private readonly dirtyByTeam: boolean[];
  private readonly tempReveals: TemporaryReveal[] = [];
  private readonly lastKnownByTeam: Array<Map<string, RememberedEnemy>>;

  constructor(
    teamCount: number,
    enabled: boolean,
    baseVisionRadius: number = DEFAULT_FOG_VISION_RADIUS,
    sizeX: number = GRID_X,
    sizeZ: number = GRID_Z,
  ) {
    this.teamCount = Math.max(0, teamCount);
    this.enabled = enabled;
    this.baseVisionRadius = clamp(baseVisionRadius, 10, 96);
    this.sizeX = sizeX;
    this.sizeZ = sizeZ;

    const cellCount = this.sizeX * this.sizeZ;
    this.grids = [];
    this.prevGrids = [];
    this.dirtyByTeam = new Array(this.teamCount).fill(true);
    this.lastKnownByTeam = [];
    for (let t = 0; t < this.teamCount; t++) {
      const grid = new Uint8Array(cellCount);
      if (!enabled) {
        grid.fill(FOG_VISIBLE);
      }
      this.grids.push(grid);
      this.prevGrids.push(enabled ? new Uint8Array(cellCount) : new Uint8Array(0));
      this.lastKnownByTeam.push(new Map());
    }
  }

  /**
   * Returns the configured base vision radius (before elevation or structure scaling).
   */
  getBaseVisionRadius(): number {
    return this.baseVisionRadius;
  }

  /**
   * Computes a countryball's effective horizontal vision radius including subtle
   * elevation bonus for claiming higher terrain peaks.
   */
  getEffectiveUnitVisionRadius(unit: UnitState, waterLevel: number): number {
    return this.baseVisionRadius + computeElevationVisionBonus(unit.pos.y, waterLevel);
  }

  /**
   * Registers a temporary reveal circle (e.g. explosion impact) for `teamIndex`.
   */
  addTemporaryReveal(
    teamIndex: number,
    pos: Vec3,
    radius: number,
    duration: number = IMPACT_REVEAL_DURATION,
  ): void {
    if (!this.enabled) return;
    if (teamIndex < 0 || teamIndex >= this.teamCount) return;
    if (radius <= 0 || duration <= 0) return;

    this.tempReveals.push({
      teamIndex,
      x: pos.x,
      z: pos.z,
      radius,
      ttl: duration,
    });
    // Immediately stamp so events emitted on the exact same tick see the reveal
    if (this.stampCircle(this.grids[teamIndex], pos.x, pos.z, radius)) {
      this.dirtyByTeam[teamIndex] = true;
    }
  }

  /**
   * Recomputes shared allied vision for every team from alive units, friendly
   * projectiles, active critters, temporary reveals, and optional extra vision sources
   * (e.g. Watchtowers and globally revealed Wonders), preserving previously explored cells.
   */
  update(
    units: readonly UnitState[],
    projectiles: readonly ProjectileState[],
    waterLevel: number,
    dt: number,
    critters: readonly CritterState[] = [],
    extraVisionSources: readonly ExtraVisionSource[] = [],
  ): void {
    if (!this.enabled) return;

    const safeDt = Math.max(0, dt);

    // 1. Decay temporary reveals
    for (let i = this.tempReveals.length - 1; i >= 0; i--) {
      this.tempReveals[i].ttl -= safeDt;
      if (this.tempReveals[i].ttl <= 0) {
        this.tempReveals.splice(i, 1);
      }
    }

    // Map unitId -> teamIndex for projectile ownership lookup
    const ownerTeamById = new Map<string, number>();
    for (const unit of units) {
      ownerTeamById.set(unit.id, unit.teamIndex);
    }

    // Snapshot clean team grids before recomputing visibility so stationary frames stay clean
    for (let t = 0; t < this.teamCount; t++) {
      if (!this.dirtyByTeam[t]) {
        this.prevGrids[t].set(this.grids[t]);
      }
    }

    // 2. Downgrade VISIBLE -> EXPLORED on every team grid
    for (let t = 0; t < this.teamCount; t++) {
      const grid = this.grids[t];
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === FOG_VISIBLE) {
          grid[i] = FOG_EXPLORED;
        }
      }
    }

    // 3. Stamp shared allied vision circles from every alive countryball
    for (const unit of units) {
      if (!unit.alive) continue;
      if (unit.teamIndex < 0 || unit.teamIndex >= this.teamCount) continue;
      const radius = this.getEffectiveUnitVisionRadius(unit, waterLevel);
      this.stampCircle(this.grids[unit.teamIndex], unit.pos.x, unit.pos.z, radius);
    }

    // 4. Stamp scout circles around flying friendly projectiles
    for (const proj of projectiles) {
      const teamIdx =
        proj.ownerTeamIndex !== undefined ? proj.ownerTeamIndex : ownerTeamById.get(proj.ownerId);
      if (teamIdx === undefined || teamIdx < 0 || teamIdx >= this.teamCount) continue;
      this.stampCircle(this.grids[teamIdx], proj.pos.x, proj.pos.z, PROJECTILE_REVEAL_RADIUS);
    }

    // 4b. Stamp live scout circles around active friendly critters
    for (const critter of critters) {
      const teamIdx = critter.ownerTeamIndex;
      if (teamIdx < 0 || teamIdx >= this.teamCount) continue;
      const radius =
        critter.kind === 'hussar' && critter.flying
          ? HUSSAR_FLYING_FOG_RADIUS
          : CRITTER_FOG_RADIUS;
      this.stampCircle(this.grids[teamIdx], critter.pos.x, critter.pos.z, radius);
    }

    // 5. Stamp active temporary impact reveals
    for (const rev of this.tempReveals) {
      if (rev.teamIndex < 0 || rev.teamIndex >= this.teamCount) continue;
      this.stampCircle(this.grids[rev.teamIndex], rev.x, rev.z, rev.radius);
    }

    // 5b. Stamp extra vision sources (team-scoped Watchtowers or global Wonders)
    for (const source of extraVisionSources) {
      if (source.radius <= 0) continue;
      if (source.teamIndex === null) {
        for (let t = 0; t < this.teamCount; t++) {
          this.stampCircle(this.grids[t], source.pos.x, source.pos.z, source.radius);
        }
      } else if (source.teamIndex >= 0 && source.teamIndex < this.teamCount) {
        this.stampCircle(this.grids[source.teamIndex], source.pos.x, source.pos.z, source.radius);
      }
    }

    // Detect real byte-level visibility changes per team
    for (let t = 0; t < this.teamCount; t++) {
      if (this.dirtyByTeam[t]) continue;
      const cur = this.grids[t];
      const prev = this.prevGrids[t];
      for (let i = 0; i < cur.length; i++) {
        if (cur[i] !== prev[i]) {
          this.dirtyByTeam[t] = true;
          break;
        }
      }
    }

    // 6. Update per-team remembered last-known enemy positions
    const aliveIds = new Set<string>();
    for (const unit of units) {
      if (unit.alive) aliveIds.add(unit.id);
    }

    for (let t = 0; t < this.teamCount; t++) {
      const mem = this.lastKnownByTeam[t];

      for (const [id, entry] of mem.entries()) {
        if (!aliveIds.has(id)) {
          mem.delete(id);
          continue;
        }
        entry.age += safeDt;
        if (entry.age > MEMORY_MAX_AGE_SECONDS) {
          mem.delete(id);
        }
      }

      for (const unit of units) {
        if (!unit.alive || unit.teamIndex === t) continue;
        if (this.isPointVisible(t, unit.pos)) {
          mem.set(unit.id, { pos: { ...unit.pos }, age: 0 });
        } else {
          // If an ally is actively looking at the old remembered spot and the enemy moved away, clear stale memory
          const remembered = mem.get(unit.id);
          if (remembered && this.isPointVisible(t, remembered.pos)) {
            mem.delete(unit.id);
          }
        }
      }
    }
  }

  private stampCircle(grid: Uint8Array, cx: number, cz: number, radius: number): boolean {
    const rSq = radius * radius;
    const minX = Math.max(0, Math.floor(cx - radius));
    const maxX = Math.min(this.sizeX - 1, Math.ceil(cx + radius));
    const minZ = Math.max(0, Math.floor(cz - radius));
    const maxZ = Math.min(this.sizeZ - 1, Math.ceil(cz + radius));
    let changed = false;

    for (let z = minZ; z <= maxZ; z++) {
      const dz = z + 0.5 - cz;
      const dzSq = dz * dz;
      const rowOffset = z * this.sizeX;
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - cx;
        if (dx * dx + dzSq <= rSq) {
          const idx = rowOffset + x;
          if (grid[idx] !== FOG_VISIBLE) {
            grid[idx] = FOG_VISIBLE;
            changed = true;
          }
        }
      }
    }
    return changed;
  }

  /** Replaces a team's Fog grid with a defensive copy of `data`. */
  replaceTeamGrid(teamIndex: number, data: Uint8Array): void {
    if (teamIndex < 0 || teamIndex >= this.teamCount) return;
    const target = this.grids[teamIndex];
    if (data.length !== target.length) return;
    let changed = false;
    for (let i = 0; i < target.length; i++) {
      if (target[i] !== data[i]) {
        changed = true;
        break;
      }
    }
    target.set(data);
    if (changed) {
      this.dirtyByTeam[teamIndex] = true;
    }
  }

  /** Returns whether `teamIndex`'s Fog grid changed since the last consume call and clears the flag. */
  consumeTeamDirty(teamIndex: number): boolean {
    if (teamIndex < 0 || teamIndex >= this.teamCount) return false;
    const dirty = this.dirtyByTeam[teamIndex];
    this.dirtyByTeam[teamIndex] = false;
    return dirty;
  }

  getCellState(teamIndex: number, x: number, z: number): FogCellState {
    if (!this.enabled) return FOG_VISIBLE;
    if (teamIndex < 0 || teamIndex >= this.teamCount) return FOG_VISIBLE;
    const ix = clamp(Math.floor(x), 0, this.sizeX - 1);
    const iz = clamp(Math.floor(z), 0, this.sizeZ - 1);
    return this.grids[teamIndex][iz * this.sizeX + ix] as FogCellState;
  }

  getGrid(teamIndex: number): Uint8Array | null {
    if (teamIndex < 0 || teamIndex >= this.teamCount) return null;
    return this.grids[teamIndex];
  }

  isPointVisible(teamIndex: number | null, pos: Vec3): boolean {
    if (!this.enabled || teamIndex === null) return true;
    return this.getCellState(teamIndex, pos.x, pos.z) === FOG_VISIBLE;
  }

  isPointExplored(teamIndex: number | null, pos: Vec3): boolean {
    if (!this.enabled || teamIndex === null) return true;
    return this.getCellState(teamIndex, pos.x, pos.z) >= FOG_EXPLORED;
  }

  isUnitVisibleToTeam(viewerTeamIndex: number | null, unit: UnitState): boolean {
    if (!this.enabled || viewerTeamIndex === null) return true;
    if (unit.teamIndex === viewerTeamIndex) return true;
    return this.isPointVisible(viewerTeamIndex, unit.pos);
  }

  /**
   * Returns whether any cell within `margin` voxels of `pos` is currently visible
   * to `teamIndex` (used to decide if a nearby enemy explosion flashes into view).
   */
  isNearVisibleArea(teamIndex: number, pos: Vec3, margin: number): boolean {
    if (!this.enabled) return true;
    if (teamIndex < 0 || teamIndex >= this.teamCount) return true;
    const grid = this.grids[teamIndex];
    const minX = Math.max(0, Math.floor(pos.x - margin));
    const maxX = Math.min(this.sizeX - 1, Math.ceil(pos.x + margin));
    const minZ = Math.max(0, Math.floor(pos.z - margin));
    const maxZ = Math.min(this.sizeZ - 1, Math.ceil(pos.z + margin));
    const rSq = margin * margin;

    for (let z = minZ; z <= maxZ; z += 2) {
      const dz = z + 0.5 - pos.z;
      const dzSq = dz * dz;
      const row = z * this.sizeX;
      for (let x = minX; x <= maxX; x += 2) {
        const dx = x + 0.5 - pos.x;
        if (dx * dx + dzSq <= rSq && grid[row + x] === FOG_VISIBLE) {
          return true;
        }
      }
    }
    return this.isPointVisible(teamIndex, pos);
  }

  getLastKnownEnemyPositions(
    teamIndex: number,
    units: readonly UnitState[],
  ): Array<{ unitId: string; pos: Vec3 }> {
    if (teamIndex < 0 || teamIndex >= this.teamCount) return [];
    const mem = this.lastKnownByTeam[teamIndex];
    const result: Array<{ unitId: string; pos: Vec3 }> = [];
    for (const [unitId, entry] of mem.entries()) {
      const unit = units.find((u) => u.id === unitId);
      if (unit && unit.alive && unit.teamIndex !== teamIndex) {
        result.push({ unitId, pos: { ...entry.pos } });
      }
    }
    return result;
  }

  /**
   * Determines which team's Fog of War perspective should be rendered:
   * - `null` (full bright map) if Fog of War is disabled or match is over.
   * - Single-player Human vs CPU: ALWAYS locks to the Human team's shared vision
   *   so CPU turns never spoil hidden enemy positions.
   * - Hotseat (2+ human teams) or CPU vs CPU: shows the currently active team's vision.
   */
  getViewerTeamIndex(
    teams: readonly TeamState[],
    activeTeamIndex: number,
    phase: TurnPhase,
  ): number | null {
    if (!this.enabled || phase === 'MATCH_OVER') {
      return null;
    }
    const humanTeams = teams.filter((t) => !t.isCpu);
    if (humanTeams.length === 1) {
      return humanTeams[0].index;
    }
    return activeTeamIndex >= 0 && activeTeamIndex < this.teamCount ? activeTeamIndex : 0;
  }
}
