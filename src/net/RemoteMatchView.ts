import { decodeBase64, decodeVoxelsRle } from '../sim/editor/CustomMapFormat';
import { DEFAULT_FOG_VISION_RADIUS, FogOfWar } from '../sim/game/FogOfWar';
import {
  AIM_PITCH_MAX,
  BLOWTORCH_PITCH_MAX,
  BLOWTORCH_PITCH_MIN,
  aimPitchMinFor,
  DEFAULT_ISLAND_PRESET,
  getBoardPreset,
  INITIAL_WATER_LEVEL,
  seaOf,
  UNIT_COLLISION_RADIUS,
  type ActiveToolState,
  type CrateState,
  type CritterState,
  type DisasterState,
  type FireEmberState,
  type FortBuildingState,
  type FortSlotState,
  type FortStateView,
  type GasCloudState,
  type MatchConfig,
  type MatchStats,
  type MatchView,
  type MineState,
  type ProjectileState,
  type RadarScan,
  type SimEvent,
  type TeamState,
  type TurnPhase,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../sim/game/Types';
import { hazardFocusPoint } from '../sim/game/HazardSystem';
import { snapYawToPlane } from '../sim/voxel/StripPlane';
import { ROPE_LATCHES, WEAPON_ORDER, WEAPONS } from '../sim/game/Weapons';
import { generateIsland } from '../sim/voxel/IslandGenerator';
import { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { decodeFogGridRle } from './FogFilter';
import type { FilteredMatchSnapshot, ServerMessage, TeamSnapshot, WindState } from './Protocol';

const INTERP_DURATION_SECONDS = 0.055;
const SNAP_DISTANCE_VOXELS = 6.0;
const FORT_TURRET_FOCUS_SECONDS = 0.45;

interface InterpTrack {
  from: Vec3;
  to: Vec3;
}

interface LocalAimOverride {
  turnCount: number;
  unitId: string;
  yaw: number;
  pitch: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  const twoPi = Math.PI * 2;
  const r = ((((a + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
  return r === -Math.PI ? Math.PI : r;
}

function cloneVec3(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function distance3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function cloneUnit(u: UnitState): UnitState {
  return {
    ...u,
    pos: cloneVec3(u.pos),
    vel: cloneVec3(u.vel),
  };
}

function cloneProjectile(p: ProjectileState): ProjectileState {
  return {
    ...p,
    pos: cloneVec3(p.pos),
    vel: cloneVec3(p.vel),
    ...(p.homingTarget ? { homingTarget: cloneVec3(p.homingTarget) } : {}),
    ...(p.polandTarget ? { polandTarget: cloneVec3(p.polandTarget) } : {}),
    ...(p.stuckVoxel ? { stuckVoxel: cloneVec3(p.stuckVoxel) } : {}),
  };
}

function cloneMine(m: MineState): MineState {
  return {
    ...m,
    pos: cloneVec3(m.pos),
    vel: cloneVec3(m.vel),
  };
}

function cloneCrate(c: CrateState): CrateState {
  return {
    ...c,
    pos: cloneVec3(c.pos),
    vel: cloneVec3(c.vel),
  };
}

function cloneFireEmber(e: FireEmberState): FireEmberState {
  return {
    ...e,
    pos: cloneVec3(e.pos),
    vel: cloneVec3(e.vel),
    burnCooldowns: { ...e.burnCooldowns },
  };
}

function cloneGasCloud(g: GasCloudState): GasCloudState {
  return {
    ...g,
    pos: cloneVec3(g.pos),
    affectedUnitIds: g.affectedUnitIds.slice(),
  };
}

function cloneCritter(c: CritterState): CritterState {
  return {
    ...c,
    pos: cloneVec3(c.pos),
    vel: cloneVec3(c.vel),
    ...(c.targetPos ? { targetPos: cloneVec3(c.targetPos) } : {}),
  };
}

function cloneDisaster(d: DisasterState): DisasterState {
  return {
    ...d,
    target: cloneVec3(d.target),
    pos: cloneVec3(d.pos),
    vel: cloneVec3(d.vel),
    meteorTargets: d.meteorTargets.map(cloneVec3),
    remainingCap: { ...d.remainingCap },
    burnCooldowns: { ...d.burnCooldowns },
  };
}

function cloneActiveTool(tool: ActiveToolState | null): ActiveToolState | null {
  if (!tool) return null;
  if (tool.kind === 'blowtorch') {
    return {
      ...tool,
      burnCooldowns: { ...tool.burnCooldowns },
    };
  }
  if (tool.kind === 'rope') return { ...tool, pivots: tool.pivots.map(cloneVec3) };
  return { ...tool };
}

function cloneFortSlot(s: FortSlotState): FortSlotState {
  return {
    ...s,
    neighbors: s.neighbors.slice(),
    connectedTeams: s.connectedTeams.slice(),
  };
}

function cloneFortBuilding(b: FortBuildingState): FortBuildingState {
  return {
    ...b,
    pos: cloneVec3(b.pos),
    bounds: { ...b.bounds },
  };
}

function cloneFortState(forts: FortStateView | null): FortStateView | null {
  if (!forts) return null;
  return {
    slots: forts.slots.map(cloneFortSlot),
    buildings: forts.buildings.map(cloneFortBuilding),
    fortActionUsedThisTurn: forts.fortActionUsedThisTurn,
    repairCooldownByTeam: forts.repairCooldownByTeam.slice(),
    wonderTurnsLeftByTeam: forts.wonderTurnsLeftByTeam.slice(),
    unlockedTiersByTeam: forts.unlockedTiersByTeam.map((arr) => arr.slice()),
  };
}

function expandTeamAmmo(partial: Partial<Record<WeaponId, number>>): Record<WeaponId, number> {
  const ammo = {} as Record<WeaponId, number>;
  for (const weaponId of WEAPON_ORDER) {
    ammo[weaponId] = partial[weaponId] ?? 0;
  }
  return ammo;
}

function snapshotPositions<T extends { id: string; pos: Vec3 }>(items: readonly T[]): Map<string, Vec3> {
  const map = new Map<string, Vec3>();
  for (const item of items) {
    map.set(item.id, cloneVec3(item.pos));
  }
  return map;
}

function buildTracksAndInitializePos<T extends { id: string; pos: Vec3 }>(
  items: T[],
  prevPositions: ReadonlyMap<string, Vec3> | null,
): Map<string, InterpTrack> {
  const tracks = new Map<string, InterpTrack>();
  for (const item of items) {
    const to = cloneVec3(item.pos);
    const prev = prevPositions?.get(item.id);
    if (!prev || distance3(prev, to) > SNAP_DISTANCE_VOXELS) {
      tracks.set(item.id, { from: cloneVec3(to), to });
      item.pos = cloneVec3(to);
    } else {
      tracks.set(item.id, { from: cloneVec3(prev), to });
      item.pos = cloneVec3(prev);
    }
  }
  return tracks;
}

function applyInterpolatedPositions<T extends { id: string; pos: Vec3 }>(
  items: T[],
  tracks: ReadonlyMap<string, InterpTrack>,
  alpha: number,
): void {
  for (const item of items) {
    const track = tracks.get(item.id);
    if (!track) continue;
    item.pos.x = track.from.x + (track.to.x - track.from.x) * alpha;
    item.pos.y = track.from.y + (track.to.y - track.from.y) * alpha;
    item.pos.z = track.from.z + (track.to.z - track.from.z) * alpha;
  }
}

function createEmptyConfig(): MatchConfig {
  return {
    seed: '',
    preset: DEFAULT_ISLAND_PRESET,
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    teams: [],
  };
}

/**
 * Pure client-side implementation of `MatchView` driven by authoritative server
 * `match_init` and `match_tick` snapshots with 20Hz -> 60fps position interpolation.
 */
export class RemoteMatchView implements MatchView {
  config: MatchConfig = createEmptyConfig();
  grid: VoxelGrid = new VoxelGrid(1, 1, 1);
  fog: FogOfWar = new FogOfWar(0, false, DEFAULT_FOG_VISION_RADIUS, 1, 1);

  phase: TurnPhase = 'TURN_INTRO';
  roundNumber = 1;
  turnCount = 0;
  waterLevel = INITIAL_WATER_LEVEL;
  suddenDeathActive = false;
  wind: WindState = { x: 0, z: 0, strength: 0, angle: 0 };

  teams: TeamState[] = [];
  units: UnitState[] = [];
  projectiles: ProjectileState[] = [];
  mines: MineState[] = [];
  crates: CrateState[] = [];
  fireEmbers: FireEmberState[] = [];
  gasClouds: GasCloudState[] = [];
  activeCritters: CritterState[] = [];
  activeDisasters: DisasterState[] = [];
  forts: FortStateView | null = null;

  activeTeamIndex = 0;
  activeUnitId: string | null = null;
  turnTimer = 0;
  retreatTimer = 0;
  selectedWeapon: WeaponId = 'bazooka';
  fuseSeconds: number = WEAPONS.grenade.defaultFuse;
  isCharging = false;
  chargeRatio = 0;
  shotgunShotsLeft: number = WEAPONS.shotgun.shotsPerTurn;
  ropeLatchesLeft: number = ROPE_LATCHES;
  activeTool: ActiveToolState | null = null;
  jetpackUsedThisTurn = false;
  pogoUsedThisTurn = false;
  bridgeUsedThisTurn = false;
  parachuteUsedThisTurn = false;
  parachuteArmed = false;
  lowGravityActive = false;
  lowGravityUsedThisTurn = false;
  damageMultiplier = 1;
  doubleDamageUsedThisTurn = false;
  radarScan: RadarScan | null = null;
  homingTarget: Vec3 | null = null;
  winnerTeamIndex: number | null = null;
  isDraw = false;
  stats: MatchStats = {
    totalDamageByTeam: [],
    biggestSingleHit: { unitName: '', damage: 0 },
    drownings: 0,
    shotsFired: 0,
    cratesCollected: 0,
  };

  /** The team this client plays; set by `applyMatchInit`. */
  localTeamIndex = 0;
  private lastAppliedTick = -1;
  private readonly teamTotalHp = new Map<number, number>();
  private readonly pendingEvents: SimEvent[] = [];
  private interpElapsed = INTERP_DURATION_SECONDS;

  private unitTracks = new Map<string, InterpTrack>();
  private projectileTracks = new Map<string, InterpTrack>();
  private crateTracks = new Map<string, InterpTrack>();
  private fireEmberTracks = new Map<string, InterpTrack>();
  private gasCloudTracks = new Map<string, InterpTrack>();
  private critterTracks = new Map<string, InterpTrack>();
  private disasterTracks = new Map<string, InterpTrack>();
  private localAimOverride: LocalAimOverride | null = null;
  private fortFocusPoint: Vec3 | null = null;
  private fortFocusTimer = 0;

  constructor(init?: Extract<ServerMessage, { type: 'match_init' }>) {
    if (init) {
      this.applyMatchInit(init);
    }
  }

  /**
   * Rebuilds terrain, Fog of War, and initial snapshot state from a `match_init` frame.
   */
  applyMatchInit(init: Extract<ServerMessage, { type: 'match_init' }>): void {
    this.config = init.config;
    this.localTeamIndex = init.localTeamIndex;
    this.lastAppliedTick = init.snapshotTick;
    this.pendingEvents.length = 0;
    this.localAimOverride = null;
    this.forts = null;
    this.fortFocusPoint = null;
    this.fortFocusTimer = 0;

    if (init.terrain.kind === 'procedural') {
      const sea = seaOf(init.config);
      const preset = getBoardPreset('classic', init.terrain.mapSize, sea);
      const grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ);
      generateIsland(grid, {
        seed: init.terrain.seed,
        preset: init.terrain.preset,
        biome: init.terrain.biome,
        waterLevel: init.terrain.waterLevel,
        countryMap: init.terrain.countryMap,
        sea,
      });
      grid.markAllDirty();
      this.grid = grid;
    } else {
      const { sizeX, sizeY, sizeZ, voxelsRle } = init.terrain;
      const grid = new VoxelGrid(sizeX, sizeY, sizeZ, { strip: init.config.gameMode === 'side' });
      const encodedBytes = decodeBase64(voxelsRle);
      if (encodedBytes) {
        const decoded = decodeVoxelsRle(encodedBytes, sizeX * sizeY * sizeZ);
        if (decoded) {
          grid.rawData().set(decoded);
        }
      }
      grid.markAllDirty();
      this.grid = grid;
    }

    const mapPreset = getBoardPreset(init.config.gameMode, init.config.mapSize);
    const teamCount = Math.max(init.snapshot.teams.length, init.config.teams.length);
    const visionRadius =
      (init.config.fogVisionRadius ?? DEFAULT_FOG_VISION_RADIUS) * mapPreset.fogVisionScale;
    this.fog = new FogOfWar(
      teamCount,
      Boolean(init.config.fogOfWar),
      visionRadius,
      this.grid.sizeX,
      this.grid.sizeZ,
    );

    if (init.fogRle !== null) {
      const decodedFog = decodeFogGridRle(init.fogRle, this.grid.sizeX * this.grid.sizeZ);
      if (decodedFog) {
        this.fog.replaceTeamGrid(this.localTeamIndex, decodedFog);
      }
    }

    this.applySnapshot(init.snapshot, false);
    this.interpElapsed = INTERP_DURATION_SECONDS;
  }

  /**
   * Applies an authoritative `match_tick` update, dropping stale ticks (`tick <= lastAppliedTick`).
   */
  applyTick(msg: Extract<ServerMessage, { type: 'match_tick' }>): void {
    if (msg.tick <= this.lastAppliedTick) {
      return;
    }
    this.lastAppliedTick = msg.tick;

    if (msg.voxelDeltas && msg.voxelDeltas.length > 0) {
      this.grid.applyVoxelDeltas(msg.voxelDeltas);
    }

    if (msg.fogRle !== undefined) {
      const decodedFog = decodeFogGridRle(msg.fogRle, this.grid.sizeX * this.grid.sizeZ);
      if (decodedFog) {
        this.fog.replaceTeamGrid(this.localTeamIndex, decodedFog);
      }
    }

    if (msg.events.length > 0) {
      this.pendingEvents.push(...msg.events);
      for (const ev of msg.events) {
        if (ev.type === 'FORT_TURRET_FIRE') {
          this.fortFocusPoint = cloneVec3(ev.targetPos);
          this.fortFocusTimer = FORT_TURRET_FOCUS_SECONDS;
        }
      }
    }

    this.applySnapshot(msg.snapshot, true);
    this.interpElapsed = 0;
  }

  /**
   * Advances linear entity position interpolation toward the latest snapshot targets.
   */
  advanceInterpolation(frameDt: number): void {
    if (frameDt > 0) {
      this.interpElapsed = Math.min(INTERP_DURATION_SECONDS, this.interpElapsed + frameDt);
      if (this.fortFocusTimer > 0) {
        this.fortFocusTimer = Math.max(0, this.fortFocusTimer - frameDt);
        if (this.fortFocusTimer === 0) {
          this.fortFocusPoint = null;
        }
      }
    }
    const alpha =
      INTERP_DURATION_SECONDS > 0 ? Math.min(1, this.interpElapsed / INTERP_DURATION_SECONDS) : 1;

    applyInterpolatedPositions(this.units, this.unitTracks, alpha);
    applyInterpolatedPositions(this.projectiles, this.projectileTracks, alpha);
    applyInterpolatedPositions(this.crates, this.crateTracks, alpha);
    applyInterpolatedPositions(this.fireEmbers, this.fireEmberTracks, alpha);
    applyInterpolatedPositions(this.gasClouds, this.gasCloudTracks, alpha);
    applyInterpolatedPositions(this.activeCritters, this.critterTracks, alpha);
    applyInterpolatedPositions(this.activeDisasters, this.disasterTracks, alpha);
  }

  /**
   * Updates the active unit's local aim immediately at 60fps when the local player
   * controls the turn and is not locked by SMG burst or Pneumatic Drill.
   */
  setLocalAim(yaw: number, pitch: number): void {
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    if (!this.isLocalPlayerControllingTurn()) return;
    if (this.phase !== 'ACTING' && this.phase !== 'RETREAT') return;
    if (
      this.activeTool?.kind === 'smg' ||
      this.activeTool?.kind === 'drill' ||
      this.activeTool?.kind === 'critter_control'
    ) {
      return;
    }

    const active = this.getActiveUnit();
    if (!active || !active.alive) return;

    // Side View: as on the server, client yaw is ignored and the unit turns only by walking.
    const wrappedYaw = this.grid.strip ? snapYawToPlane(active.yaw) : wrapAngle(yaw);
    const minPitch =
      this.activeTool?.kind === 'blowtorch' ? BLOWTORCH_PITCH_MIN : aimPitchMinFor(this.grid.strip);
    const maxPitch = this.activeTool?.kind === 'blowtorch' ? BLOWTORCH_PITCH_MAX : AIM_PITCH_MAX;
    const clampedPitch = clamp(pitch, minPitch, maxPitch);

    active.aimYaw = wrappedYaw;
    active.yaw = wrappedYaw;
    active.aimPitch = clampedPitch;

    this.localAimOverride = {
      turnCount: this.turnCount,
      unitId: active.id,
      yaw: wrappedYaw,
      pitch: clampedPitch,
    };
  }

  /** Clears the client-side aim override so server walk-heading updates apply cleanly. */
  clearLocalAimOverride(): void {
    this.localAimOverride = null;
  }

  drainEvents(): SimEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const drained = this.pendingEvents.slice();
    this.pendingEvents.length = 0;
    return drained;
  }

  getLastAppliedTick(): number {
    return this.lastAppliedTick;
  }

  getActiveUnit(): UnitState | null {
    if (!this.activeUnitId) return null;
    return this.units.find((u) => u.id === this.activeUnitId) ?? null;
  }

  getTeamTotalHp(teamIndex: number): number {
    return this.teamTotalHp.get(teamIndex) ?? 0;
  }

  getViewerTeamIndex(): number | null {
    return !this.fog.enabled || this.phase === 'MATCH_OVER' ? null : this.localTeamIndex;
  }

  getHazardFocusPoint(): Vec3 | null {
    return hazardFocusPoint(this.fireEmbers, this.gasClouds);
  }

  validateTeleportTarget(
    hitPoint: Vec3,
    hitNormal: Vec3,
    viewerTeam: number | null,
  ): { valid: boolean; landingPos: Vec3 } {
    const gx = Math.floor(hitPoint.x);
    const gy = Math.round(hitPoint.y);
    const gz = Math.floor(hitPoint.z);
    const landingPos: Vec3 = {
      x: gx + 0.5,
      y: gy + UNIT_COLLISION_RADIUS,
      z: gz + 0.5,
    };

    if (hitNormal.y <= 0.5) return { valid: false, landingPos };
    if (gx < 2 || gx >= this.grid.sizeX - 2 || gz < 2 || gz >= this.grid.sizeZ - 2) {
      return { valid: false, landingPos };
    }
    if (gy < this.waterLevel + 0.5 || gy + 3 >= this.grid.sizeY) {
      return { valid: false, landingPos };
    }
    if (!this.grid.isSolid(gx, gy - 1, gz)) {
      return { valid: false, landingPos };
    }
    for (let dy = 0; dy < 3; dy++) {
      if (this.grid.isSolid(gx, gy + dy, gz)) {
        return { valid: false, landingPos };
      }
    }
    if (this.fog.enabled && !this.fog.isPointExplored(viewerTeam, landingPos)) {
      return { valid: false, landingPos };
    }

    return { valid: true, landingPos };
  }

  getControlledCritter(): CritterState | null {
    const tool = this.activeTool;
    if (tool?.kind !== 'critter_control') return null;
    return this.activeCritters.find((c) => c.id === tool.critterId) ?? null;
  }

  /** Mirrors `MatchEngine.getCritterFocusPoint` over the fog-filtered critters. */
  getCritterFocusPoint(): Vec3 | null {
    const target =
      this.getControlledCritter() ??
      this.activeCritters.find((c) => c.kind === 'ram' || c.kind === 'hussar') ??
      this.activeCritters[0];
    return target ? cloneVec3(target.pos) : null;
  }

  /**
   * Mirrors `DisasterSystem.getFocusPoint(this.grid)` with explicit priority:
   * `bomb_500kg` -> `orbital_laser` -> `obelisk` -> `meteor_barrage` (island center); `null` for `earthquake`/empty.
   */
  getDisasterFocusPoint(): Vec3 | null {
    const active = this.activeDisasters.filter((d) => d.phase !== 'done' && d.kind !== 'earthquake');
    const bomb = active.find((d) => d.kind === 'bomb_500kg');
    if (bomb) return cloneVec3(bomb.pos);
    const laser = active.find((d) => d.kind === 'orbital_laser');
    if (laser) return cloneVec3(laser.pos);
    const obelisk = active.find((d) => d.kind === 'obelisk');
    if (obelisk) return cloneVec3(obelisk.pos);
    const barrage = active.find((d) => d.kind === 'meteor_barrage');
    if (barrage) {
      return { x: this.grid.sizeX / 2, y: barrage.pos.y, z: this.grid.sizeZ / 2 };
    }
    return null;
  }

  getFortFocusPoint(): Vec3 | null {
    if (this.phase !== 'RESOLVING' || !this.fortFocusPoint) {
      return null;
    }
    return cloneVec3(this.fortFocusPoint);
  }

  getLocalTeamIndex(): number | null {
    return this.localTeamIndex;
  }

  isLocalPlayerControllingTurn(): boolean {
    const activeTeam = this.teams[this.activeTeamIndex];
    return this.activeTeamIndex === this.localTeamIndex && Boolean(activeTeam && !activeTeam.isCpu);
  }

  private applySnapshot(snapshot: FilteredMatchSnapshot, interpolate: boolean): void {
    const prevUnitPos = interpolate ? snapshotPositions(this.units) : null;
    const prevProjPos = interpolate ? snapshotPositions(this.projectiles) : null;
    const prevCratePos = interpolate ? snapshotPositions(this.crates) : null;
    const prevEmberPos = interpolate ? snapshotPositions(this.fireEmbers) : null;
    const prevGasPos = interpolate ? snapshotPositions(this.gasClouds) : null;
    const prevCritterPos = interpolate ? snapshotPositions(this.activeCritters) : null;
    const prevDisasterPos = interpolate ? snapshotPositions(this.activeDisasters) : null;

    this.phase = snapshot.phase;
    this.roundNumber = snapshot.roundNumber;
    this.turnCount = snapshot.turnCount;
    this.waterLevel = snapshot.waterLevel;
    this.suddenDeathActive = snapshot.suddenDeathActive;
    this.wind = {
      x: snapshot.wind.x,
      z: snapshot.wind.z,
      strength: snapshot.wind.strength,
      angle: snapshot.wind.angle,
    };

    this.teamTotalHp.clear();
    this.teams = snapshot.teams.map((t: TeamSnapshot): TeamState => {
      if (t.totalHp !== null) this.teamTotalHp.set(t.index, t.totalHp);
      return {
        index: t.index,
        name: t.name,
        color: t.color,
        isCpu: t.isCpu,
        cpuDifficulty: t.cpuDifficulty,
        ammo: expandTeamAmmo(t.ammo),
        nextUnitCursor: t.nextUnitCursor ?? -1,
        gunStep: t.gunStep,
      };
    });

    this.units = snapshot.units.map(cloneUnit);
    this.projectiles = snapshot.projectiles.map(cloneProjectile);
    this.mines = snapshot.mines.map(cloneMine);
    this.crates = snapshot.crates.map(cloneCrate);
    this.fireEmbers = snapshot.fireEmbers.map(cloneFireEmber);
    this.gasClouds = snapshot.gasClouds.map(cloneGasCloud);
    this.activeCritters = snapshot.critters.map(cloneCritter);
    this.activeDisasters = snapshot.disasters.map(cloneDisaster);
    this.forts = cloneFortState(snapshot.forts);
    if (this.phase !== 'RESOLVING' || this.projectiles.some((p) => p.isTurretShell)) {
      this.fortFocusPoint = null;
      this.fortFocusTimer = 0;
    }

    this.activeTeamIndex = snapshot.activeTeamIndex;
    this.activeUnitId = snapshot.activeUnitId;
    this.turnTimer = snapshot.turnTimer;
    this.retreatTimer = snapshot.retreatTimer;
    this.selectedWeapon = snapshot.selectedWeapon;
    this.fuseSeconds = snapshot.fuseSeconds;
    this.isCharging = snapshot.isCharging;
    this.chargeRatio = snapshot.chargeRatio;
    this.shotgunShotsLeft = snapshot.shotgunShotsLeft;
    this.ropeLatchesLeft = snapshot.ropeLatchesLeft;
    this.activeTool = cloneActiveTool(snapshot.activeTool);
    this.jetpackUsedThisTurn = snapshot.jetpackUsedThisTurn;
    this.pogoUsedThisTurn = snapshot.pogoUsedThisTurn;
    this.bridgeUsedThisTurn = snapshot.bridgeUsedThisTurn;
    this.parachuteUsedThisTurn = snapshot.parachuteUsedThisTurn;
    this.parachuteArmed = snapshot.parachuteArmed;
    this.lowGravityActive = snapshot.lowGravityActive;
    this.lowGravityUsedThisTurn = snapshot.lowGravityUsedThisTurn;
    this.damageMultiplier = snapshot.damageMultiplier;
    this.doubleDamageUsedThisTurn = snapshot.doubleDamageUsedThisTurn;
    this.homingTarget = snapshot.homingTarget ? cloneVec3(snapshot.homingTarget) : null;
    this.radarScan = snapshot.radarScan
      ? { origin: cloneVec3(snapshot.radarScan.origin), pings: snapshot.radarScan.pings.map((p) => ({ ...p })) }
      : null;
    this.winnerTeamIndex = snapshot.winnerTeamIndex;
    this.isDraw = snapshot.isDraw;
    this.stats = {
      totalDamageByTeam: snapshot.stats.totalDamageByTeam.slice(),
      biggestSingleHit: { ...snapshot.stats.biggestSingleHit },
      drownings: snapshot.stats.drownings,
      shotsFired: snapshot.stats.shotsFired,
      cratesCollected: snapshot.stats.cratesCollected,
    };

    // Preserve local client aim while player actively aims to prevent 20Hz crosshair rubber-banding
    const canKeepLocalAim =
      this.localAimOverride !== null &&
      this.isLocalPlayerControllingTurn() &&
      (this.phase === 'ACTING' || this.phase === 'RETREAT') &&
      this.activeTool?.kind !== 'smg' &&
      this.activeTool?.kind !== 'drill' &&
      this.activeTool?.kind !== 'critter_control' &&
      this.localAimOverride.turnCount === this.turnCount &&
      this.localAimOverride.unitId === this.activeUnitId;

    if (canKeepLocalAim && this.localAimOverride) {
      const active = this.getActiveUnit();
      if (active && active.alive) {
        const minPitch =
          this.activeTool?.kind === 'blowtorch'
            ? BLOWTORCH_PITCH_MIN
            : aimPitchMinFor(this.grid.strip);
        const maxPitch =
          this.activeTool?.kind === 'blowtorch' ? BLOWTORCH_PITCH_MAX : AIM_PITCH_MAX;
        const clampedPitch = clamp(this.localAimOverride.pitch, minPitch, maxPitch);
        this.localAimOverride.pitch = clampedPitch;
        // Side View keeps the server's facing: only walking turns the unit, and the override is stale then.
        const yaw = this.grid.strip ? snapYawToPlane(active.yaw) : this.localAimOverride.yaw;
        active.aimYaw = yaw;
        active.yaw = yaw;
        active.aimPitch = clampedPitch;
      } else {
        this.localAimOverride = null;
      }
    } else {
      this.localAimOverride = null;
    }

    this.unitTracks = buildTracksAndInitializePos(this.units, prevUnitPos);
    this.projectileTracks = buildTracksAndInitializePos(this.projectiles, prevProjPos);
    this.crateTracks = buildTracksAndInitializePos(this.crates, prevCratePos);
    this.fireEmberTracks = buildTracksAndInitializePos(this.fireEmbers, prevEmberPos);
    this.gasCloudTracks = buildTracksAndInitializePos(this.gasClouds, prevGasPos);
    this.critterTracks = buildTracksAndInitializePos(this.activeCritters, prevCritterPos);
    this.disasterTracks = buildTracksAndInitializePos(this.activeDisasters, prevDisasterPos);
  }
}
