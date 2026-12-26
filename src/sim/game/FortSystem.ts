import {
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type ConstructibleFortKind,
  type FortBounds,
  type FortBuildingKind,
  type FortBuildingState,
  type FortSlotDef,
  type FortSlotState,
  type FortStateView,
  type SimEvent,
  type SuperWeaponMode,
  type UnitState,
  type Vec3,
  type WeaponId,
} from './Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import {
  FORT_BUILDING_DEFS,
  measurePadSupport,
  stampFortStructure,
  type StampedFortResult,
} from './FortBlueprints';
import { SUPER_WEAPONS } from './Weapons';
import {
  computeElevationVisionBonus,
  type ExtraVisionSource,
  type FogOfWar,
} from './FogOfWar';
import { GRAVITY } from '../physics/PhysicsStepper';
import { raycastVoxels } from '../physics/VoxelRaycast';
import { clamp } from '../core/math';

export const FORT_BUILDING_CAP = 5;
export const FORT_BRIDGE_CAP = 2;
export const FORT_RUIN_COOLDOWN_ROUNDS = 2;
export const FORT_REPAIR_COOLDOWN_ROUNDS = 3;
export const FORT_REPAIR_FRACTION = 0.3;
export const FORT_WONDER_ROUNDS = 3;
export const FORT_WONDER_MIN_BUILDINGS = 2;
export const FORT_WONDER_REVEAL_RADIUS = 10;
export const FORT_SUDDEN_DEATH_DEGRADATION = 0.15;
export const FORT_BUILDING_FOUNDATION_COLLAPSE = 0.35;
export const FORT_BUILDING_STRUCTURE_COLLAPSE = 0.25;
export const FORT_KEEP_FOUNDATION_COLLAPSE = 0.2;
export const FORT_KEEP_HP_COLLAPSE_THRESHOLD = 0.5;
export const FORT_TURRET_TELEGRAPH_SECONDS = 0.35;
export const FORT_SIEGE_DAMAGE_MULT = 1.25;
export const FORT_MAX_COLLAPSE_QUEUE = 16;

export const FORT_SIEGE_SOURCES: ReadonlySet<string> = new Set([
  'dynamite',
  'mortar',
  'airstrike',
  'napalm_strike',
  'obelisk',
  'bomb_500kg',
  'orbital_laser',
  'battle_axe',
  'drill',
  'blowtorch',
]);

export const FORT_BUILDING_COLLAPSE_BLAST = {
  radius: 4.5,
  maxDamage: 35,
  knockback: 22,
} as const;

export const FORT_KEEP_COLLAPSE_BLAST = {
  radius: 7.5,
  maxDamage: 60,
  knockback: 34,
} as const;

export const FORT_DEPOT_POOL_LV1: readonly WeaponId[] = [
  'cluster',
  'dynamite',
  'molotov',
  'mustard_gas',
  'ram',
  'bison',
];

export const FORT_DEPOT_POOL_LV2: readonly WeaponId[] = [
  ...FORT_DEPOT_POOL_LV1,
  'banana',
  'holy_grenade',
  'hussar',
];

const TURRET_STATS_BY_LEVEL: Readonly<
  Record<1 | 2, { range: number; maxDamage: number; blastRadius: number; knockback: number }>
> = {
  1: { range: 32, maxDamage: 20, blastRadius: 2.6, knockback: 18 },
  2: { range: 42, maxDamage: 30, blastRadius: 3.2, knockback: 22 },
};

const BUNKER_DAMAGE_MULT_BY_LEVEL: Readonly<Record<1 | 2, number>> = {
  1: 0.65,
  2: 0.5,
};

const EXPLOSION_BUILDING_REACH_MULT = 1.45;
const TURRET_ARC_SPEED = 36;
const TURRET_ARC_SAMPLES = 10;

export interface FortActionResult {
  ok: boolean;
  reason?: string;
  building?: FortBuildingState;
  events: SimEvent[];
}

export interface FortCollapseDescriptor {
  buildingId: string;
  slotId: string;
  kind: FortBuildingKind;
  pos: Vec3;
  radius: number;
  maxDamage: number;
  knockback: number;
  teamIndex: number;
  isKeep: boolean;
}

export interface FortDamageResult {
  collapses: FortCollapseDescriptor[];
  destroyedKeepTeams: number[];
  events: SimEvent[];
}

export interface FortTurnStartResult {
  wonderWinnerTeamIndex: number | null;
  events: SimEvent[];
}

export interface FortTurretShellSpec {
  origin: Vec3;
  vel: Vec3;
  blastRadius: number;
  maxDamage: number;
  knockback: number;
  ownerTeamIndex: number;
  buildingId: string;
  targetPos: Vec3;
}

export interface FortOverwatchStepResult {
  active: boolean;
  focusPoint: Vec3 | null;
  firedShell: FortTurretShellSpec | null;
  events: SimEvent[];
}

interface BuildingRecord {
  state: FortBuildingState;
  foundationVoxels: Vec3[];
  structureVoxels: Vec3[];
  structureKeys: Set<string>;
  coreProtectedVoxels: Vec3[];
  coreProtectedKeys: Set<string>;
  coreBounds: FortBounds | null;
  roofVoxels: Vec3[];
  interiorBounds: FortBounds | null;
}

interface PendingOverwatch {
  buildingId: string;
  teamIndex: number;
  muzzle: Vec3;
  targetPos: Vec3;
  vel: Vec3;
  blastRadius: number;
  maxDamage: number;
  knockback: number;
}

interface BridgeCorridor {
  originX: number;
  originZ: number;
  dirX: number;
  dirZ: number;
  spanDist: number;
}

interface ProspectiveClearanceVolume {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  baseY: number;
  topVoxelY: number;
  bridgeCorridor?: BridgeCorridor;
}

function voxelKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

function cloneBuildingState(b: FortBuildingState): FortBuildingState {
  return {
    ...b,
    pos: { ...b.pos },
    bounds: { ...b.bounds },
  };
}

/**
 * Shortest 3D Euclidean distance from `point` to the world-space box covered by integer
 * voxel bounds `[minX .. maxX + 1] × [minY .. maxY + 1] × [minZ .. maxZ + 1]`.
 */
function distancePointToBounds(point: Vec3, bounds: FortBounds): number {
  const qx = clamp(point.x, bounds.minX, bounds.maxX + 1);
  const qy = clamp(point.y, bounds.minY, bounds.maxY + 1);
  const qz = clamp(point.z, bounds.minZ, bounds.maxZ + 1);
  return Math.hypot(point.x - qx, point.y - qy, point.z - qz);
}

function computeVoxelBounds(voxels: readonly Vec3[]): FortBounds | null {
  if (voxels.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const v of voxels) {
    if (v.x < minX) minX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.x > maxX) maxX = v.x;
    if (v.y > maxY) maxY = v.y;
    if (v.z > maxZ) maxZ = v.z;
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

function addFiniteAmmo(teamAmmo: Record<WeaponId, number>, weaponId: WeaponId, amount: number): void {
  if (amount <= 0) return;
  const current = teamAmmo[weaponId] ?? 0;
  if (Number.isFinite(current)) {
    teamAmmo[weaponId] = current + amount;
  }
}

/**
 * Pure-TypeScript Forts Siege simulation state machine:
 * territory connectivity BFS, free-action Build/Upgrade/Repair, anti-farming tier unlocks,
 * voxel damage & bounded collapse queue, Keep reinforced core protection, Bunker shelter,
 * Watchtower/Wonder Fog vision sources, Turret overwatch, Depot resupply, and Wonder victory.
 */
export class FortSystem {
  readonly teamCount: number;

  private readonly slots: FortSlotState[];
  private readonly slotMap = new Map<string, FortSlotState>();
  private readonly buildings: BuildingRecord[] = [];
  private readonly buildingMap = new Map<string, BuildingRecord>();
  private readonly keepRecords: BuildingRecord[] = [];

  private fortActionUsedThisTurn = false;
  private readonly repairCooldownByTeam: number[];
  private readonly wonderTurnsLeftByTeam: Array<number | null>;
  private readonly unlockedTiersByTeam: Array<Set<string>>;
  private nextBuildingSeq = 1;

  private overwatchState: 'ready' | 'telegraphing' | 'done' = 'ready';
  private overwatchTimer = 0;
  private pendingOverwatch: PendingOverwatch | null = null;
  private overwatchFocusPoint: Vec3 | null = null;

  constructor(slots: readonly FortSlotDef[], teamCount: number) {
    this.teamCount = Math.max(0, teamCount);
    this.slots = slots.map((s) => ({
      ...s,
      neighbors: [...s.neighbors],
      ruinCooldown: 0,
      destroyed: false,
      buildingId: null,
      connectedTeams: [],
    }));
    for (const slot of this.slots) {
      this.slotMap.set(slot.id, slot);
    }

    this.repairCooldownByTeam = new Array<number>(this.teamCount).fill(0);
    this.wonderTurnsLeftByTeam = new Array<number | null>(this.teamCount).fill(null);
    this.unlockedTiersByTeam = Array.from({ length: this.teamCount }, () => new Set<string>());
  }

  /** Read-only snapshot view matching `MatchView.forts`. */
  get view(): FortStateView {
    return this.getSnapshot();
  }

  /** Returns a defensive read-only snapshot suitable for `MatchView.forts` and network filtering. */
  getSnapshot(): FortStateView {
    return {
      slots: this.slots.map((s) => ({
        ...s,
        neighbors: [...s.neighbors],
        connectedTeams: [...s.connectedTeams],
      })),
      buildings: this.buildings.map((r) => cloneBuildingState(r.state)),
      fortActionUsedThisTurn: this.fortActionUsedThisTurn,
      repairCooldownByTeam: [...this.repairCooldownByTeam],
      wonderTurnsLeftByTeam: [...this.wonderTurnsLeftByTeam],
      unlockedTiersByTeam: this.unlockedTiersByTeam.map((set) => Array.from(set)),
    };
  }

  /**
   * Stamps each team's Citadel Keep (`isKeep: true`) into `grid`, registers its building state
   * (`350 / 350` HP + `7×7×2` reinforced core plinth), and computes initial territory connectivity.
   */
  initializeKeeps(grid: VoxelGrid, waterLevel: number): void {
    void waterLevel;
    for (const slot of this.slots) {
      if (!slot.isKeep) continue;
      const teamIndex = slot.ownerTeamIndex;
      if (teamIndex === null || teamIndex < 0 || teamIndex >= this.teamCount) continue;
      if (slot.buildingId !== null) continue;

      const stamped = stampFortStructure(grid, slot, 'keep', 1);
      const keepHp = FORT_BUILDING_DEFS.keep.hpByLevel[1];
      const id = `fort_keep_t${teamIndex}`;
      const record = this.createBuildingRecord(id, slot, 'keep', teamIndex, 1, keepHp, stamped);
      this.updateBuildingRatios(record, grid);

      this.buildings.push(record);
      this.buildingMap.set(id, record);
      this.keepRecords.push(record);
      slot.buildingId = id;
    }

    this.recomputeConnectivity();
  }

  /** Whether whole block `(x, y, z)` is, or was, part of a building or Keep that still stands. */
  isBuildingVoxel(x: number, y: number, z: number): boolean {
    const key = voxelKey(x, y, z);
    return this.buildings.some((b) => b.state.alive && b.structureKeys.has(key));
  }

  /**
   * Returns `true` iff `(Math.floor(x), Math.floor(y), Math.floor(z))` lies inside an alive
   * Keep's `7×7×2` reinforced core plinth while that Keep remains above 50% HP.
   */
  isProtectedKeepVoxel(x: number, y: number, z: number): boolean {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);

    for (const keep of this.keepRecords) {
      const s = keep.state;
      if (!s.alive || s.hp <= s.maxHp * FORT_KEEP_HP_COLLAPSE_THRESHOLD) continue;
      const cb = keep.coreBounds;
      if (
        !cb ||
        ix < cb.minX ||
        ix > cb.maxX ||
        iy < cb.minY ||
        iy > cb.maxY ||
        iz < cb.minZ ||
        iz > cb.maxZ
      ) {
        continue;
      }
      if (keep.coreProtectedKeys.has(voxelKey(ix, iy, iz))) {
        return true;
      }
    }
    return false;
  }

  canUseFortAction(): boolean {
    return !this.fortActionUsedThisTurn;
  }

  resetTurnAction(): void {
    this.fortActionUsedThisTurn = false;
    this.resetTurnOverwatch();
  }

  getBuilding(buildingId: string): FortBuildingState | null {
    const rec = this.buildingMap.get(buildingId);
    return rec ? cloneBuildingState(rec.state) : null;
  }

  getSlot(slotId: string): FortSlotState | null {
    const slot = this.slotMap.get(slotId);
    return slot
      ? { ...slot, neighbors: [...slot.neighbors], connectedTeams: [...slot.connectedTeams] }
      : null;
  }

  getKeepForTeam(teamIndex: number): FortBuildingState | null {
    const keep = this.keepRecords.find((k) => k.state.teamIndex === teamIndex);
    return keep ? cloneBuildingState(keep.state) : null;
  }

  /**
   * Recomputes `slot.connectedTeams` via per-team BFS from each team's alive Keep, enforcing
   * Fort Bridge traversal rules on `bridgeTargetSlotId` links, and updates `building.isolated`.
   */
  recomputeConnectivity(): void {
    const reachedBySlot = new Map<string, number[]>();
    for (const slot of this.slots) {
      reachedBySlot.set(slot.id, []);
    }

    for (let t = 0; t < this.teamCount; t++) {
      const keep = this.keepRecords.find((k) => k.state.teamIndex === t && k.state.alive);
      if (!keep) continue;

      const startSlotId = keep.state.slotId;
      const visited = new Set<string>([startSlotId]);
      const queue: string[] = [startSlotId];

      while (queue.length > 0) {
        const curId = queue.shift()!;
        const curSlot = this.slotMap.get(curId);
        if (!curSlot) continue;

        const curBuilding = curSlot.buildingId ? this.buildingMap.get(curSlot.buildingId) : undefined;
        // Only slots holding an alive building owned by team `t` (including Keep) expand outward
        if (!curBuilding || !curBuilding.state.alive || curBuilding.state.teamIndex !== t) {
          continue;
        }

        for (const nbId of curSlot.neighbors) {
          if (visited.has(nbId)) continue;
          const nbSlot = this.slotMap.get(nbId);
          if (!nbSlot) continue;

          // Bridge traversal rule: if either side designates a bridge link between curSlot and nbSlot,
          // the slot with `bridgeTargetSlotId` must hold an alive 'bridge' owned by team `t`.
          if (curSlot.bridgeTargetSlotId === nbSlot.id && curBuilding.state.kind !== 'bridge') {
            continue;
          }
          if (nbSlot.bridgeTargetSlotId === curSlot.id) {
            const nbBuilding = nbSlot.buildingId ? this.buildingMap.get(nbSlot.buildingId) : undefined;
            if (
              !nbBuilding ||
              !nbBuilding.state.alive ||
              nbBuilding.state.teamIndex !== t ||
              nbBuilding.state.kind !== 'bridge'
            ) {
              continue;
            }
          }

          visited.add(nbId);
          queue.push(nbId);
        }
      }

      for (const slotId of visited) {
        reachedBySlot.get(slotId)!.push(t);
      }
    }

    for (const slot of this.slots) {
      slot.connectedTeams = reachedBySlot.get(slot.id) ?? [];
    }

    for (const rec of this.buildings) {
      if (!rec.state.alive) {
        rec.state.isolated = false;
        continue;
      }
      if (rec.state.kind === 'keep') {
        rec.state.isolated = false;
        continue;
      }
      const slot = this.slotMap.get(rec.state.slotId);
      rec.state.isolated = !slot || !slot.connectedTeams.includes(rec.state.teamIndex);
    }
  }

  /**
   * Free-action construction of a Lv.1 Fort building on an open connected slot during `ACTING`.
   */
  buildOnSlot(
    slotId: string,
    kind: ConstructibleFortKind,
    teamIndex: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    waterLevel: number,
    rng: () => number,
    teamAmmo: Record<WeaponId, number>,
    superWeaponsMode: SuperWeaponMode,
    fogEnabled: boolean,
  ): FortActionResult {
    if (this.fortActionUsedThisTurn) {
      return { ok: false, reason: 'action_used', events: [] };
    }
    if (teamIndex < 0 || teamIndex >= this.teamCount) {
      return { ok: false, reason: 'invalid_team', events: [] };
    }
    const def = FORT_BUILDING_DEFS[kind];
    if (!def || (kind as FortBuildingKind) === 'keep') {
      return { ok: false, reason: 'invalid_kind', events: [] };
    }

    const slot = this.slotMap.get(slotId);
    if (!slot) {
      return { ok: false, reason: 'invalid_slot', events: [] };
    }
    if (slot.isKeep) {
      return { ok: false, reason: 'keep_slot', events: [] };
    }
    if (slot.destroyed) {
      return { ok: false, reason: 'destroyed', events: [] };
    }
    if (slot.buildingId !== null) {
      return { ok: false, reason: 'occupied', events: [] };
    }
    if (slot.ruinCooldown > 0) {
      return { ok: false, reason: 'ruin_cooldown', events: [] };
    }
    if (!slot.connectedTeams.includes(teamIndex)) {
      return { ok: false, reason: 'not_connected', events: [] };
    }

    let bridgeTargetSlot: FortSlotState | null = null;
    if (kind === 'bridge') {
      if (!slot.bridgeTargetSlotId) {
        return { ok: false, reason: 'not_bridgehead', events: [] };
      }
      bridgeTargetSlot = this.slotMap.get(slot.bridgeTargetSlotId) ?? null;
      if (!bridgeTargetSlot) {
        return { ok: false, reason: 'not_bridgehead', events: [] };
      }
      const activeBridges = this.countActiveBuildings(teamIndex, (b) => b.kind === 'bridge');
      if (activeBridges >= FORT_BRIDGE_CAP) {
        return { ok: false, reason: 'bridge_cap', events: [] };
      }
    } else {
      const activeNormal = this.countActiveBuildings(
        teamIndex,
        (b) => b.kind !== 'keep' && b.kind !== 'bridge',
      );
      if (activeNormal >= FORT_BUILDING_CAP) {
        return { ok: false, reason: 'building_cap', events: [] };
      }
    }

    if (kind === 'wonder') {
      const hasWonder = this.buildings.some(
        (r) => r.state.alive && r.state.teamIndex === teamIndex && r.state.kind === 'wonder',
      );
      if (hasWonder) {
        return { ok: false, reason: 'wonder_exists', events: [] };
      }
      const connectedNonKeep = this.countActiveBuildings(
        teamIndex,
        (b) => b.kind !== 'keep' && !b.isolated,
      );
      if (connectedNonKeep < FORT_WONDER_MIN_BUILDINGS) {
        return { ok: false, reason: 'wonder_prereq', events: [] };
      }
    }

    // Pad support / crater integrity check
    const support = measurePadSupport(grid, slot, waterLevel, def.footprintHalfXZ);
    if (!support.buildable) {
      slot.destroyed = true;
      return { ok: false, reason: 'destroyed', events: [] };
    }

    // Prospective 3D AABB check for enemy blocking & friendly safe lift-up headroom
    const prospective = this.computeProspectiveBox(grid, slot, kind, 1, bridgeTargetSlot);
    const placementCheck = this.validateUnitClearance(grid, units, teamIndex, prospective, null);
    if (!placementCheck.ok) {
      return { ok: false, reason: placementCheck.reason, events: [] };
    }

    // Stamp structure into VoxelGrid
    const stamped = stampFortStructure(grid, slot, kind, 1, bridgeTargetSlot);
    this.liftFriendlyUnits(placementCheck.friendlyToLift, stamped.topY);

    const maxHp = def.hpByLevel[1];
    const id = `fort_${kind}_${this.nextBuildingSeq++}`;
    const record = this.createBuildingRecord(id, slot, kind, teamIndex, 1, maxHp, stamped);
    this.updateBuildingRatios(record, grid);

    this.buildings.push(record);
    this.buildingMap.set(id, record);
    slot.buildingId = id;
    this.fortActionUsedThisTurn = true;
    this.recomputeConnectivity();

    const events: SimEvent[] = [
      {
        type: 'FORT_BUILDING_BUILT',
        buildingId: id,
        slotId: slot.id,
        kind,
        teamIndex,
        level: 1,
        pos: { ...record.state.pos },
      },
    ];

    // One-time tier unlock ammo grant
    this.grantOneTimeTierUnlock(teamIndex, kind, 1, rng, teamAmmo, superWeaponsMode, fogEnabled);

    if (kind === 'wonder') {
      this.wonderTurnsLeftByTeam[teamIndex] = FORT_WONDER_ROUNDS;
      events.push({
        type: 'FORT_WONDER_TICK',
        teamIndex,
        turnsLeft: FORT_WONDER_ROUNDS,
        pos: { ...record.state.pos },
      });
    }

    return {
      ok: true,
      building: cloneBuildingState(record.state),
      events,
    };
  }

  /**
   * Free-action upgrade of an alive, connected Lv.1 building to Lv.2 during `ACTING`.
   */
  upgradeBuilding(
    buildingId: string,
    teamIndex: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    waterLevel: number,
    teamAmmo: Record<WeaponId, number>,
    fogEnabled: boolean,
  ): FortActionResult {
    void waterLevel;
    if (this.fortActionUsedThisTurn) {
      return { ok: false, reason: 'action_used', events: [] };
    }
    if (teamIndex < 0 || teamIndex >= this.teamCount) {
      return { ok: false, reason: 'invalid_team', events: [] };
    }

    const record = this.buildingMap.get(buildingId);
    if (!record || !record.state.alive) {
      return { ok: false, reason: 'invalid_building', events: [] };
    }
    if (record.state.teamIndex !== teamIndex) {
      return { ok: false, reason: 'not_owner', events: [] };
    }
    if (record.state.isolated) {
      return { ok: false, reason: 'isolated', events: [] };
    }
    const def = FORT_BUILDING_DEFS[record.state.kind];
    if (record.state.level !== 1 || def.maxLevel !== 2) {
      return { ok: false, reason: 'cannot_upgrade', events: [] };
    }

    const slot = this.slotMap.get(record.state.slotId);
    if (!slot) {
      return { ok: false, reason: 'invalid_slot', events: [] };
    }

    const prospective = this.computeProspectiveBox(grid, slot, record.state.kind, 2, null);
    const exemptFriendlyInterior = record.state.kind === 'bunker' ? record.interiorBounds : null;
    const placementCheck = this.validateUnitClearance(
      grid,
      units,
      teamIndex,
      prospective,
      exemptFriendlyInterior,
    );
    if (!placementCheck.ok) {
      return { ok: false, reason: placementCheck.reason, events: [] };
    }

    const stamped = stampFortStructure(grid, slot, record.state.kind, 2);
    this.liftFriendlyUnits(placementCheck.friendlyToLift, stamped.topY);

    const oldMaxHp = record.state.maxHp;
    const newMaxHp = def.hpByLevel[2];
    record.state.level = 2;
    record.state.maxHp = newMaxHp;
    record.state.hp = Math.min(newMaxHp, record.state.hp + (newMaxHp - oldMaxHp));
    this.applyStampedGeometry(record, stamped);
    this.updateBuildingRatios(record, grid);

    this.fortActionUsedThisTurn = true;
    this.grantOneTimeTierUnlock(
      teamIndex,
      record.state.kind,
      2,
      () => 0,
      teamAmmo,
      'off',
      fogEnabled,
    );

    const events: SimEvent[] = [
      {
        type: 'FORT_BUILDING_BUILT',
        buildingId: record.state.id,
        slotId: record.state.slotId,
        kind: record.state.kind,
        teamIndex,
        level: 2,
        pos: { ...record.state.pos },
      },
    ];

    return {
      ok: true,
      building: cloneBuildingState(record.state),
      events,
    };
  }

  /**
   * Free-action repair (+30% max HP + patches missing structural masonry) with a 3-round
   * team cooldown. Disabled once Sudden Death begins.
   */
  repairBuilding(
    buildingId: string,
    teamIndex: number,
    grid: VoxelGrid,
    suddenDeathActive: boolean,
  ): FortActionResult {
    if (this.fortActionUsedThisTurn) {
      return { ok: false, reason: 'action_used', events: [] };
    }
    if (suddenDeathActive) {
      return { ok: false, reason: 'sudden_death', events: [] };
    }
    if (teamIndex < 0 || teamIndex >= this.teamCount) {
      return { ok: false, reason: 'invalid_team', events: [] };
    }
    if (this.repairCooldownByTeam[teamIndex] > 0) {
      return { ok: false, reason: 'repair_cooldown', events: [] };
    }

    const record = this.buildingMap.get(buildingId);
    if (!record || !record.state.alive) {
      return { ok: false, reason: 'invalid_building', events: [] };
    }
    if (record.state.teamIndex !== teamIndex) {
      return { ok: false, reason: 'not_owner', events: [] };
    }
    if (record.state.isolated) {
      return { ok: false, reason: 'isolated', events: [] };
    }
    if (record.state.hp >= record.state.maxHp && record.state.structureRatio >= 0.99) {
      return { ok: false, reason: 'full_health', events: [] };
    }

    const hpRestored = Math.min(
      record.state.maxHp - record.state.hp,
      Math.round(record.state.maxHp * FORT_REPAIR_FRACTION),
    );
    record.state.hp += hpRestored;

    // Patch missing structural masonry back to ROCK, never modifying y = 0 bedrock
    for (const v of record.structureVoxels) {
      if (v.y < 1 || v.y >= grid.sizeY) continue;
      if (!grid.isSolid(v.x, v.y, v.z)) {
        grid.set(v.x, v.y, v.z, VoxelMaterial.ROCK);
      }
    }

    this.updateBuildingRatios(record, grid);
    this.repairCooldownByTeam[teamIndex] = FORT_REPAIR_COOLDOWN_ROUNDS;
    this.fortActionUsedThisTurn = true;

    const events: SimEvent[] = [
      {
        type: 'FORT_BUILDING_REPAIRED',
        buildingId: record.state.id,
        teamIndex,
        hpRestored,
        pos: { ...record.state.pos },
      },
    ];

    return {
      ok: true,
      building: cloneBuildingState(record.state),
      events,
    };
  }

  /**
   * Called once at the start of every full round: decrements `ruinCooldown` on ALL slots
   * (home and neutral contested), and during Sudden Death applies `-15%` max HP degradation
   * and reconciles collapses before any team's `onTurnStart` Wonder tick runs.
   */
  onRoundStart(grid: VoxelGrid, suddenDeathActive: boolean): FortDamageResult {
    for (const slot of this.slots) {
      if (slot.ruinCooldown > 0) {
        slot.ruinCooldown = Math.max(0, slot.ruinCooldown - 1);
      }
    }

    if (!suddenDeathActive) {
      return { collapses: [], destroyedKeepTeams: [], events: [] };
    }

    const events: SimEvent[] = [];
    for (const rec of this.buildings) {
      const b = rec.state;
      if (!b.alive) continue;
      const damage = Math.max(1, Math.round(b.maxHp * FORT_SUDDEN_DEATH_DEGRADATION));
      b.hp = Math.max(0, b.hp - damage);
      events.push({
        type: 'FORT_BUILDING_DAMAGED',
        buildingId: b.id,
        teamIndex: b.teamIndex,
        damage,
        hp: b.hp,
        maxHp: b.maxHp,
        pos: { ...b.pos },
      });
    }

    const reconciled = this.reconcileTerrain(grid);
    return {
      collapses: reconciled.collapses,
      destroyedKeepTeams: reconciled.destroyedKeepTeams,
      events: [...events, ...reconciled.events],
    };
  }

  /**
   * Called at the start of `teamIndex`'s turn: resets free fort action & turret overwatch,
   * ticks `repairCooldownByTeam[teamIndex]`, runs deterministic Depot resupply for connected
   * Depots, and ticks any connected Wonder countdown (`3 → 2 → 1 → 0`).
   */
  onTurnStart(
    teamIndex: number,
    rng: () => number,
    teamAmmo: Record<WeaponId, number>,
  ): FortTurnStartResult {
    this.fortActionUsedThisTurn = false;
    this.resetTurnOverwatch();

    if (teamIndex < 0 || teamIndex >= this.teamCount) {
      return { wonderWinnerTeamIndex: null, events: [] };
    }

    this.repairCooldownByTeam[teamIndex] = Math.max(0, this.repairCooldownByTeam[teamIndex] - 1);

    const events: SimEvent[] = [];

    // Connected Depot resupply
    for (const rec of this.buildings) {
      const b = rec.state;
      if (!b.alive || b.isolated || b.teamIndex !== teamIndex || b.kind !== 'depot') continue;
      const pool = b.level === 2 ? FORT_DEPOT_POOL_LV2 : FORT_DEPOT_POOL_LV1;
      const count = b.level === 2 ? 2 : 1;
      const weaponIds: WeaponId[] = [];
      for (let i = 0; i < count; i++) {
        const idx = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
        const wid = pool[idx];
        weaponIds.push(wid);
        addFiniteAmmo(teamAmmo, wid, 1);
      }
      events.push({
        type: 'FORT_DEPOT_RESUPPLY',
        teamIndex,
        weaponIds,
        pos: { ...b.pos },
      });
    }

    // Connected Wonder countdown tick
    let wonderWinnerTeamIndex: number | null = null;
    const wonderRec = this.buildings.find(
      (r) => r.state.alive && r.state.teamIndex === teamIndex && r.state.kind === 'wonder',
    );
    const keepRec = this.keepRecords.find(
      (k) => k.state.alive && k.state.teamIndex === teamIndex,
    );

    if (!wonderRec) {
      this.wonderTurnsLeftByTeam[teamIndex] = null;
    } else if (keepRec && !wonderRec.state.isolated) {
      const current = this.wonderTurnsLeftByTeam[teamIndex] ?? FORT_WONDER_ROUNDS;
      const next = Math.max(0, current - 1);
      this.wonderTurnsLeftByTeam[teamIndex] = next;
      events.push({
        type: 'FORT_WONDER_TICK',
        teamIndex,
        turnsLeft: next,
        pos: { ...wonderRec.state.pos },
      });
      if (next === 0) {
        wonderWinnerTeamIndex = teamIndex;
      }
    }
    // If Wonder is alive but isolated (or Keep dead), pause without decrementing

    return { wonderWinnerTeamIndex, events };
  }

  /**
   * Applies explosion falloff damage (with `1.45×` reach and `1.25×` siege multiplier) to all
   * alive buildings intersecting the blast, then reconciles terrain integrity & collapses.
   */
  onExplosion(
    center: Vec3,
    radius: number,
    maxDamage: number,
    source: string,
    grid: VoxelGrid,
  ): FortDamageResult {
    const events: SimEvent[] = [];
    const effectiveRadius = Math.max(0.01, radius * EXPLOSION_BUILDING_REACH_MULT);
    const siegeMult = FORT_SIEGE_SOURCES.has(source) ? FORT_SIEGE_DAMAGE_MULT : 1.0;

    if (maxDamage > 0 && radius > 0) {
      for (const rec of this.buildings) {
        const b = rec.state;
        if (!b.alive) continue;
        const dist = distancePointToBounds(center, b.bounds);
        if (dist >= effectiveRadius) continue;

        const falloff = 1 - dist / effectiveRadius;
        const damage = Math.max(1, Math.round(maxDamage * falloff * siegeMult));
        b.hp = Math.max(0, b.hp - damage);
        events.push({
          type: 'FORT_BUILDING_DAMAGED',
          buildingId: b.id,
          teamIndex: b.teamIndex,
          damage,
          hp: b.hp,
          maxHp: b.maxHp,
          pos: { ...b.pos },
        });
      }
    }

    const reconciled = this.reconcileTerrain(grid);
    return {
      collapses: reconciled.collapses,
      destroyedKeepTeams: reconciled.destroyedKeepTeams,
      events: [...events, ...reconciled.events],
    };
  }

  /**
   * Applies direct structure damage when a hitscan, melee strike, or digging tool hits a voxel
   * belonging to an alive building, then reconciles terrain integrity & collapses.
   */
  onVoxelDamage(
    hitPos: Vec3,
    damage: number,
    source: string,
    grid: VoxelGrid,
  ): FortDamageResult {
    const events: SimEvent[] = [];
    const ix = Math.floor(hitPos.x);
    const iy = Math.floor(hitPos.y);
    const iz = Math.floor(hitPos.z);
    const key = voxelKey(ix, iy, iz);
    const siegeMult = FORT_SIEGE_SOURCES.has(source) ? FORT_SIEGE_DAMAGE_MULT : 1.0;

    if (damage > 0) {
      for (const rec of this.buildings) {
        const b = rec.state;
        if (!b.alive) continue;
        if (!rec.structureKeys.has(key)) continue;

        const applied = Math.max(1, Math.round(damage * siegeMult));
        b.hp = Math.max(0, b.hp - applied);
        events.push({
          type: 'FORT_BUILDING_DAMAGED',
          buildingId: b.id,
          teamIndex: b.teamIndex,
          damage: applied,
          hp: b.hp,
          maxHp: b.maxHp,
          pos: { ...b.pos },
        });
      }
    }

    const reconciled = this.reconcileTerrain(grid);
    return {
      collapses: reconciled.collapses,
      destroyedKeepTeams: reconciled.destroyedKeepTeams,
      events: [...events, ...reconciled.events],
    };
  }

  /**
   * Recomputes `foundationRatio` and `structureRatio` for all alive buildings and processes
   * collapses through a bounded queue (`max 16`), clearing remaining structure voxels (never `y = 0`),
   * applying ruin cooldowns, recomputing connectivity BFS, and returning collapse blast descriptors.
   */
  reconcileTerrain(grid: VoxelGrid): FortDamageResult {
    const collapses: FortCollapseDescriptor[] = [];
    const destroyedKeepTeams: number[] = [];
    const events: SimEvent[] = [];

    const queue: BuildingRecord[] = [];
    const queuedIds = new Set<string>();

    const scanAndEnqueue = (): void => {
      for (const rec of this.buildings) {
        if (!rec.state.alive) continue;
        this.updateBuildingRatios(rec, grid);
        if (!queuedIds.has(rec.state.id) && this.shouldCollapse(rec.state)) {
          queuedIds.add(rec.state.id);
          queue.push(rec);
        }
      }
    };

    scanAndEnqueue();

    let processed = 0;
    while (queue.length > 0 && processed < FORT_MAX_COLLAPSE_QUEUE) {
      const rec = queue.shift()!;
      const b = rec.state;
      if (!b.alive) continue;

      processed++;
      // Immediately mark dead to prevent re-entrancy / double-collapse
      b.alive = false;
      b.hp = 0;
      b.isolated = false;

      // Clear remaining structure voxels cleanly without ever carving y = 0 bedrock
      for (const v of rec.structureVoxels) {
        if (v.y < 1 || v.y >= grid.sizeY) continue;
        if (grid.get(v.x, v.y, v.z) !== VoxelMaterial.BEDROCK) {
          grid.set(v.x, v.y, v.z, VoxelMaterial.AIR);
        }
      }
      b.foundationRatio = 0;
      b.structureRatio = 0;

      const slot = this.slotMap.get(b.slotId);
      if (slot && slot.buildingId === b.id) {
        slot.buildingId = null;
        if (b.kind !== 'keep') {
          slot.ruinCooldown = FORT_RUIN_COOLDOWN_ROUNDS;
        }
      }

      if (b.kind === 'wonder') {
        this.wonderTurnsLeftByTeam[b.teamIndex] = null;
      }

      const collapsePos: Vec3 = {
        x: (b.bounds.minX + b.bounds.maxX + 1) * 0.5,
        y: (b.bounds.minY + b.bounds.maxY + 1) * 0.5,
        z: (b.bounds.minZ + b.bounds.maxZ + 1) * 0.5,
      };

      events.push({
        type: 'FORT_BUILDING_COLLAPSED',
        buildingId: b.id,
        slotId: b.slotId,
        kind: b.kind,
        teamIndex: b.teamIndex,
        pos: { ...collapsePos },
      });

      const isKeep = b.kind === 'keep';
      if (isKeep) {
        events.push({
          type: 'FORT_KEEP_DESTROYED',
          teamIndex: b.teamIndex,
          pos: { ...collapsePos },
        });
        if (!destroyedKeepTeams.includes(b.teamIndex)) {
          destroyedKeepTeams.push(b.teamIndex);
        }
      }

      const blast = isKeep ? FORT_KEEP_COLLAPSE_BLAST : FORT_BUILDING_COLLAPSE_BLAST;
      collapses.push({
        buildingId: b.id,
        slotId: b.slotId,
        kind: b.kind,
        pos: collapsePos,
        radius: blast.radius,
        maxDamage: blast.maxDamage,
        knockback: blast.knockback,
        teamIndex: b.teamIndex,
        isKeep,
      });

      // Re-scan in case clearing this structure undermined an adjacent structure
      scanAndEnqueue();
    }

    if (processed > 0) {
      this.recomputeConnectivity();
    }

    return { collapses, destroyedKeepTeams, events };
  }

  /**
   * Returns incoming damage multiplier for `unit` if sheltered inside an alive, connected Bunker
   * with at least 1 solid roof voxel directly overhead (`0.65` Lv.1 / `0.50` Lv.2), else `1.0`.
   */
  getBunkerDamageMultiplier(unit: UnitState, grid: VoxelGrid): number {
    let bestMult = 1.0;
    const ux = Math.floor(unit.pos.x);
    const uz = Math.floor(unit.pos.z);

    for (const rec of this.buildings) {
      const b = rec.state;
      if (!b.alive || b.isolated || b.kind !== 'bunker' || !rec.interiorBounds) continue;

      const ib = rec.interiorBounds;
      const insideInterior =
        unit.pos.x >= ib.minX &&
        unit.pos.x <= ib.maxX + 1 &&
        unit.pos.y >= ib.minY &&
        unit.pos.y <= ib.maxY + 1 &&
        unit.pos.z >= ib.minZ &&
        unit.pos.z <= ib.maxZ + 1;
      if (!insideInterior) continue;

      let hasRoofOverhead = false;
      for (const rv of rec.roofVoxels) {
        if (rv.x === ux && rv.z === uz && rv.y > unit.pos.y && grid.isSolid(rv.x, rv.y, rv.z)) {
          hasRoofOverhead = true;
          break;
        }
      }

      if (hasRoofOverhead) {
        const mult = BUNKER_DAMAGE_MULT_BY_LEVEL[b.level];
        if (mult < bestMult) bestMult = mult;
      }
    }

    return bestMult;
  }

  /**
   * Returns Fog of War extra vision sources for all alive, connected Watchtowers (team-scoped,
   * scaled with `fogBaseRadius` + tower-top elevation) and Wonders (global `10v` reveal).
   */
  getExtraVisionSources(fogBaseRadius: number, waterLevel: number): ExtraVisionSource[] {
    const sources: ExtraVisionSource[] = [];

    for (const rec of this.buildings) {
      const b = rec.state;
      if (!b.alive || b.isolated) continue;

      if (b.kind === 'watchtower') {
        const parapetY = b.bounds.maxY + 1;
        const elevBonus = computeElevationVisionBonus(parapetY, waterLevel);
        const scaledBase =
          b.level === 2
            ? Math.max(36, Math.round(fogBaseRadius * 1.45))
            : Math.max(26, Math.round(fogBaseRadius * 1.15));
        sources.push({
          teamIndex: b.teamIndex,
          pos: { x: b.pos.x, y: parapetY, z: b.pos.z },
          radius: scaledBase + elevBonus,
        });
      } else if (b.kind === 'wonder') {
        sources.push({
          teamIndex: null,
          pos: { ...b.pos },
          radius: FORT_WONDER_REVEAL_RADIUS,
        });
      }
    }

    return sources;
  }

  /** Resets the per-turn Turret Overwatch state machine to `'ready'`. */
  resetTurnOverwatch(): void {
    this.overwatchState = 'ready';
    this.overwatchTimer = 0;
    this.pendingOverwatch = null;
    this.overwatchFocusPoint = null;
  }

  /** Returns the active Turret overwatch camera focus while telegraphing, else `null`. */
  getFocusPoint(): Vec3 | null {
    return this.overwatchFocusPoint ? { ...this.overwatchFocusPoint } : null;
  }

  /**
   * Steps the per-turn Turret Overwatch state machine (`'ready' → 'telegraphing' → 'done'`).
   * At most 1 connected enemy turret fires per turn after the active unit's action settles.
   */
  stepOverwatch(
    dt: number,
    activeTeamIndex: number,
    actingUnit: UnitState | null,
    turnSkipped: boolean,
    grid: VoxelGrid,
    units: readonly UnitState[],
    fog: FogOfWar,
  ): FortOverwatchStepResult {
    if (this.overwatchState === 'done') {
      return { active: false, focusPoint: null, firedShell: null, events: [] };
    }

    if (this.overwatchState === 'ready') {
      if (turnSkipped || !actingUnit || !actingUnit.alive) {
        this.overwatchState = 'done';
        this.overwatchFocusPoint = null;
        return { active: false, focusPoint: null, firedShell: null, events: [] };
      }

      const candidate = this.findOverwatchTurret(activeTeamIndex, actingUnit, grid, units, fog);
      if (!candidate) {
        this.overwatchState = 'done';
        this.overwatchFocusPoint = null;
        return { active: false, focusPoint: null, firedShell: null, events: [] };
      }

      this.overwatchState = 'telegraphing';
      this.overwatchTimer = FORT_TURRET_TELEGRAPH_SECONDS;
      this.pendingOverwatch = candidate;
      this.overwatchFocusPoint = { ...candidate.muzzle };

      const events: SimEvent[] = [
        {
          type: 'FORT_TURRET_FIRE',
          buildingId: candidate.buildingId,
          teamIndex: candidate.teamIndex,
          from: { ...candidate.muzzle },
          targetPos: { ...candidate.targetPos },
        },
      ];

      return {
        active: true,
        focusPoint: { ...candidate.muzzle },
        firedShell: null,
        events,
      };
    }

    // 'telegraphing'
    const pending = this.pendingOverwatch;
    if (!pending) {
      this.overwatchState = 'done';
      this.overwatchFocusPoint = null;
      return { active: false, focusPoint: null, firedShell: null, events: [] };
    }

    // Guard against turret being destroyed or isolated mid-telegraph
    const turretRec = this.buildingMap.get(pending.buildingId);
    if (!turretRec || !turretRec.state.alive || turretRec.state.isolated) {
      this.overwatchState = 'done';
      this.pendingOverwatch = null;
      this.overwatchFocusPoint = null;
      return { active: false, focusPoint: null, firedShell: null, events: [] };
    }

    this.overwatchTimer -= Math.max(0, dt);
    if (this.overwatchTimer > 0) {
      this.overwatchFocusPoint = { ...pending.targetPos };
      return {
        active: true,
        focusPoint: { ...pending.targetPos },
        firedShell: null,
        events: [],
      };
    }

    this.overwatchState = 'done';
    this.pendingOverwatch = null;
    this.overwatchFocusPoint = null;

    return {
      active: false,
      focusPoint: { ...pending.targetPos },
      firedShell: {
        origin: { ...pending.muzzle },
        vel: { ...pending.vel },
        blastRadius: pending.blastRadius,
        maxDamage: pending.maxDamage,
        knockback: pending.knockback,
        ownerTeamIndex: pending.teamIndex,
        buildingId: pending.buildingId,
        targetPos: { ...pending.targetPos },
      },
      events: [],
    };
  }

  private createBuildingRecord(
    id: string,
    slot: FortSlotState,
    kind: FortBuildingKind,
    teamIndex: number,
    level: 1 | 2,
    maxHp: number,
    stamped: StampedFortResult,
  ): BuildingRecord {
    const state: FortBuildingState = {
      id,
      slotId: slot.id,
      kind,
      teamIndex,
      level,
      hp: maxHp,
      maxHp,
      pos: { x: slot.x + 0.5, y: slot.y, z: slot.z + 0.5 },
      bounds: { ...stamped.bounds },
      foundationRatio: 1,
      structureRatio: 1,
      isolated: false,
      alive: true,
    };

    const record: BuildingRecord = {
      state,
      foundationVoxels: [],
      structureVoxels: [],
      structureKeys: new Set<string>(),
      coreProtectedVoxels: [],
      coreProtectedKeys: new Set<string>(),
      coreBounds: null,
      roofVoxels: [],
      interiorBounds: null,
    };

    this.applyStampedGeometry(record, stamped);
    return record;
  }

  private applyStampedGeometry(record: BuildingRecord, stamped: StampedFortResult): void {
    record.state.bounds = { ...stamped.bounds };
    record.foundationVoxels = stamped.foundationVoxels.map((v) => ({ ...v }));
    record.structureVoxels = stamped.structureVoxels.map((v) => ({ ...v }));
    record.structureKeys = new Set(
      record.structureVoxels.map((v) => voxelKey(v.x, v.y, v.z)),
    );
    record.coreProtectedVoxels = stamped.coreProtectedVoxels.map((v) => ({ ...v }));
    record.coreProtectedKeys = new Set(
      record.coreProtectedVoxels.map((v) => voxelKey(v.x, v.y, v.z)),
    );
    record.coreBounds = computeVoxelBounds(record.coreProtectedVoxels);
    record.roofVoxels = stamped.roofVoxels.map((v) => ({ ...v }));
    record.interiorBounds = stamped.interiorBounds ? { ...stamped.interiorBounds } : null;
  }

  private updateBuildingRatios(record: BuildingRecord, grid: VoxelGrid): void {
    const totalFound = record.foundationVoxels.length;
    if (totalFound > 0) {
      let aliveFound = 0;
      for (const v of record.foundationVoxels) {
        if (grid.isSolid(v.x, v.y, v.z)) aliveFound++;
      }
      record.state.foundationRatio = aliveFound / totalFound;
    } else {
      record.state.foundationRatio = 1;
    }

    const totalStruct = record.structureVoxels.length;
    if (totalStruct > 0) {
      let aliveStruct = 0;
      for (const v of record.structureVoxels) {
        if (grid.isSolid(v.x, v.y, v.z)) aliveStruct++;
      }
      record.state.structureRatio = aliveStruct / totalStruct;
    } else {
      record.state.structureRatio = 1;
    }
  }

  private shouldCollapse(b: FortBuildingState): boolean {
    if (!b.alive) return false;
    if (b.kind === 'keep') {
      return (
        b.hp <= 0 ||
        (b.foundationRatio < FORT_KEEP_FOUNDATION_COLLAPSE &&
          b.hp <= b.maxHp * FORT_KEEP_HP_COLLAPSE_THRESHOLD)
      );
    }
    return (
      b.hp <= 0 ||
      b.foundationRatio < FORT_BUILDING_FOUNDATION_COLLAPSE ||
      b.structureRatio < FORT_BUILDING_STRUCTURE_COLLAPSE
    );
  }

  private countActiveBuildings(
    teamIndex: number,
    predicate: (b: FortBuildingState) => boolean,
  ): number {
    let count = 0;
    for (const rec of this.buildings) {
      if (rec.state.alive && rec.state.teamIndex === teamIndex && predicate(rec.state)) {
        count++;
      }
    }
    return count;
  }

  private computeProspectiveBox(
    grid: VoxelGrid,
    slot: FortSlotState,
    kind: FortBuildingKind,
    level: 1 | 2,
    bridgeTargetSlot: FortSlotState | null,
  ): ProspectiveClearanceVolume {
    const cx = Math.floor(slot.x);
    const baseY = Math.floor(slot.y);
    const cz = Math.floor(slot.z);
    const def = FORT_BUILDING_DEFS[kind];

    if (kind === 'bridge' && bridgeTargetSlot) {
      const tx = Math.floor(bridgeTargetSlot.x);
      const ty = Math.floor(bridgeTargetSlot.y);
      const tz = Math.floor(bridgeTargetSlot.z);
      const fullDist = Math.max(1, Math.hypot(tx - cx, tz - cz));
      const targetStopTrim = fullDist > 6 ? 4 : 0;
      const spanDist = Math.max(2, fullDist - targetStopTrim);
      const dirX = (tx - cx) / fullDist;
      const dirZ = (tz - cz) / fullDist;
      const endX = Math.round(cx + dirX * spanDist);
      const endZ = Math.round(cz + dirZ * spanDist);
      const startDeckY = Math.max(2, baseY - 1);
      const endDeckY = Math.max(2, ty - 1);
      const archLift = Math.min(3, Math.max(1, Math.floor(spanDist / 10)));
      const topVoxelY = Math.min(grid.sizeY - 3, Math.max(startDeckY, endDeckY) + archLift);

      return {
        minX: Math.min(cx, endX) - 2,
        maxX: Math.max(cx, endX) + 3,
        minZ: Math.min(cz, endZ) - 2,
        maxZ: Math.max(cz, endZ) + 3,
        baseY: Math.min(baseY, ty),
        topVoxelY,
        bridgeCorridor: {
          originX: cx + 0.5,
          originZ: cz + 0.5,
          dirX,
          dirZ,
          spanDist,
        },
      };
    }

    const half = def.footprintHalfXZ;
    const height = def.heightByLevel[level];
    const topVoxelY = Math.min(grid.sizeY - 2, baseY + height - 1);

    return {
      minX: cx - half,
      maxX: cx + half + 1,
      minZ: cz - half,
      maxZ: cz + half + 1,
      baseY,
      topVoxelY,
    };
  }

  private validateUnitClearance(
    grid: VoxelGrid,
    units: readonly UnitState[],
    teamIndex: number,
    box: ProspectiveClearanceVolume,
    exemptFriendlyInterior: FortBounds | null,
  ): { ok: boolean; reason?: string; friendlyToLift: UnitState[] } {
    const friendlyToLift: UnitState[] = [];
    const roofSurfaceY = box.topVoxelY + 1;

    for (const unit of units) {
      if (!unit.alive) continue;

      // Strict lower bound `baseY - 1`: units safely tunneling beneath the pad are never touched;
      // upper bound `topVoxelY + 2.2` catches units perched directly on the top voxel surface.
      if (unit.pos.y < box.baseY - 1 || unit.pos.y > box.topVoxelY + 2.2) {
        continue;
      }

      let intersectsXZ: boolean;
      if (box.bridgeCorridor) {
        const c = box.bridgeCorridor;
        const relX = unit.pos.x - c.originX;
        const relZ = unit.pos.z - c.originZ;
        const proj = relX * c.dirX + relZ * c.dirZ;
        const perp = Math.abs(-relX * c.dirZ + relZ * c.dirX);
        intersectsXZ = proj >= -2.5 && proj <= c.spanDist + 2.5 && perp <= 3.0;
      } else {
        intersectsXZ =
          unit.pos.x >= box.minX - 0.5 &&
          unit.pos.x <= box.maxX + 0.5 &&
          unit.pos.z >= box.minZ - 0.5 &&
          unit.pos.z <= box.maxZ + 0.5;
      }

      if (!intersectsXZ) continue;

      if (unit.teamIndex !== teamIndex) {
        return { ok: false, reason: 'enemy_blocking', friendlyToLift: [] };
      }

      // Friendly unit safely inside an existing Bunker hollow interior stays undisturbed on Lv.2 upgrade
      if (
        exemptFriendlyInterior &&
        unit.pos.x >= exemptFriendlyInterior.minX &&
        unit.pos.x <= exemptFriendlyInterior.maxX + 1 &&
        unit.pos.y >= exemptFriendlyInterior.minY &&
        unit.pos.y <= exemptFriendlyInterior.maxY + 1 &&
        unit.pos.z >= exemptFriendlyInterior.minZ &&
        unit.pos.z <= exemptFriendlyInterior.maxZ + 1
      ) {
        continue;
      }

      // Verify solid-free headroom across roofSurfaceY .. roofSurfaceY + 2 before mutating grid
      const ux = Math.floor(unit.pos.x);
      const uz = Math.floor(unit.pos.z);
      if (
        roofSurfaceY + 2 >= grid.sizeY ||
        grid.isSolid(ux, roofSurfaceY, uz) ||
        grid.isSolid(ux, roofSurfaceY + 1, uz) ||
        grid.isSolid(ux, roofSurfaceY + 2, uz)
      ) {
        return { ok: false, reason: 'headroom_blocked', friendlyToLift: [] };
      }

      friendlyToLift.push(unit);
    }

    return { ok: true, friendlyToLift };
  }

  private liftFriendlyUnits(unitsToLift: readonly UnitState[], topVoxelY: number): void {
    const roofSurfaceY = topVoxelY + 1;
    const liftY = roofSurfaceY + UNIT_COLLISION_RADIUS + 0.05;
    for (const unit of unitsToLift) {
      unit.pos.y = liftY;
      unit.vel = { x: 0, y: 0, z: 0 };
      unit.grounded = false;
      unit.settled = false;
      unit.fallStartY = liftY;
    }
  }

  private grantOneTimeTierUnlock(
    teamIndex: number,
    kind: FortBuildingKind,
    level: 1 | 2,
    rng: () => number,
    teamAmmo: Record<WeaponId, number>,
    superWeaponsMode: SuperWeaponMode,
    fogEnabled: boolean,
  ): void {
    const tierKey = `${kind}:${level}`;
    const unlocked = this.unlockedTiersByTeam[teamIndex];
    if (!unlocked || unlocked.has(tierKey)) return;

    unlocked.add(tierKey);

    const grants = FORT_BUILDING_DEFS[kind].unlockAmmoByLevel[level];
    for (const grant of grants) {
      if (grant.fogOnly && !fogEnabled) continue;
      addFiniteAmmo(teamAmmo, grant.weaponId, grant.amount);
    }

    if (kind === 'wonder' && level === 1 && superWeaponsMode !== 'off' && SUPER_WEAPONS.length > 0) {
      const idx = Math.min(SUPER_WEAPONS.length - 1, Math.floor(rng() * SUPER_WEAPONS.length));
      addFiniteAmmo(teamAmmo, SUPER_WEAPONS[idx], 1);
    }
  }

  private findOverwatchTurret(
    activeTeamIndex: number,
    actingUnit: UnitState,
    grid: VoxelGrid,
    units: readonly UnitState[],
    fog: FogOfWar,
  ): PendingOverwatch | null {
    const targetPos: Vec3 = { ...actingUnit.pos };

    // Collect alive, connected enemy turrets sorted nearest-first (deterministic tie-break by id)
    const candidates: Array<{ rec: BuildingRecord; muzzle: Vec3; dist: number }> = [];
    for (const rec of this.buildings) {
      const b = rec.state;
      if (!b.alive || b.isolated || b.kind !== 'turret' || b.teamIndex === activeTeamIndex) {
        continue;
      }
      const muzzle: Vec3 = {
        x: b.pos.x,
        y: b.bounds.maxY + 1.5,
        z: b.pos.z,
      };
      const dist = Math.hypot(
        targetPos.x - muzzle.x,
        targetPos.y - muzzle.y,
        targetPos.z - muzzle.z,
      );
      const stats = TURRET_STATS_BY_LEVEL[b.level];
      if (dist > stats.range || dist < 0.5) continue;
      candidates.push({ rec, muzzle, dist });
    }

    candidates.sort((a, b) => {
      if (a.dist !== b.dist) return a.dist - b.dist;
      return a.rec.state.id < b.rec.state.id ? -1 : a.rec.state.id > b.rec.state.id ? 1 : 0;
    });

    for (const { rec, muzzle, dist } of candidates) {
      const b = rec.state;
      const stats = TURRET_STATS_BY_LEVEL[b.level];

      // 1. Fog visibility check for turret's owning team
      if (!fog.isUnitVisibleToTeam(b.teamIndex, actingUnit)) {
        continue;
      }

      // 2. Friendly-fire safety check: no friendly unit or alive friendly building within blastRadius + 2
      const safeRadius = stats.blastRadius + 2;
      let ffRisk = false;
      for (const u of units) {
        if (!u.alive || u.teamIndex !== b.teamIndex) continue;
        const ud = Math.hypot(
          u.pos.x - targetPos.x,
          u.pos.y - targetPos.y,
          u.pos.z - targetPos.z,
        );
        if (ud <= safeRadius) {
          ffRisk = true;
          break;
        }
      }
      if (ffRisk) continue;

      for (const other of this.buildings) {
        const ob = other.state;
        if (!ob.alive || ob.teamIndex !== b.teamIndex) continue;
        if (distancePointToBounds(targetPos, ob.bounds) <= safeRadius) {
          ffRisk = true;
          break;
        }
      }
      if (ffRisk) continue;

      // 3. Deterministic ballistic trajectory & unobstructed voxel raycast check
      const dx = targetPos.x - muzzle.x;
      const dy = targetPos.y - muzzle.y;
      const dz = targetPos.z - muzzle.z;
      const flightTime = clamp(dist / TURRET_ARC_SPEED, 0.22, 1.5);
      const vel: Vec3 = {
        x: dx / flightTime,
        y: (dy + 0.5 * GRAVITY * flightTime * flightTime) / flightTime,
        z: dz / flightTime,
      };

      if (!this.isBallisticArcClear(grid, muzzle, vel, flightTime, dist)) {
        continue;
      }

      return {
        buildingId: b.id,
        teamIndex: b.teamIndex,
        muzzle,
        targetPos,
        vel,
        blastRadius: stats.blastRadius,
        maxDamage: stats.maxDamage,
        knockback: stats.knockback,
      };
    }

    return null;
  }

  /**
   * Verifies via piecewise `raycastVoxels` segments along the parabolic trajectory from `muzzle`
   * stopping ~1.2v shy of impact so no solid terrain blocks the turret shell.
   */
  private isBallisticArcClear(
    grid: VoxelGrid,
    origin: Vec3,
    vel: Vec3,
    flightTime: number,
    dist: number,
  ): boolean {
    const endT = flightTime * Math.max(0.5, 1 - 1.2 / Math.max(dist, 1.5));
    let prev: Vec3 = { ...origin };

    for (let i = 1; i <= TURRET_ARC_SAMPLES; i++) {
      const t = (endT * i) / TURRET_ARC_SAMPLES;
      const next: Vec3 = {
        x: origin.x + vel.x * t,
        y: origin.y + vel.y * t - 0.5 * GRAVITY * t * t,
        z: origin.z + vel.z * t,
      };
      const segDir: Vec3 = {
        x: next.x - prev.x,
        y: next.y - prev.y,
        z: next.z - prev.z,
      };
      const segLen = Math.hypot(segDir.x, segDir.y, segDir.z);
      if (segLen > 1e-4) {
        const hit = raycastVoxels(grid, prev, segDir, segLen);
        if (hit.hit) {
          return false;
        }
      }
      prev = next;
    }

    return true;
  }
}
