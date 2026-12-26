import { FOG_UNEXPLORED } from '../game/FogOfWar';
import { GUN_LADDER } from '../game/GunGame';
import { FORT_BUILDING_DEFS, measurePadSupport } from '../game/FortBlueprints';
import {
  FORT_BRIDGE_CAP,
  FORT_BUILDING_CAP,
  FORT_SIEGE_DAMAGE_MULT,
  FORT_SIEGE_SOURCES,
  FORT_WONDER_MIN_BUILDINGS,
} from '../game/FortSystem';
import { GAS_CLOUD_RADIUS } from '../game/HazardSystem';
import { AIM_ORIGIN_HEIGHT, DEFAULT_SAFETY_FUSE, HOMING_CLIMB_SECONDS, MatchEngine, MUZZLE_OFFSET } from '../game/MatchEngine';
import { isSubmerged } from '../game/Shoes';
import { snapYawToPlane } from '../game/StripPlane';
import {
  AIM_PITCH_MAX,
  aimPitchMinFor,
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  type ConstructibleFortKind,
  type CpuDifficulty,
  type FortActionCommand,
  type FortBounds,
  type FortBuildingKind,
  type FortBuildingState,
  type FortSlotState,
  type FortStateView,
  type PlayerInput,
  type ProjectileState,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../game/Types';
import { SKIPPING_WEAPONS, WEAPONS } from '../game/Weapons';
import { getExplosionDamageRadius } from '../physics/Explosion';
import { GRAVITY, gripUnder, isSlippery, overlapsSolid, runUnderWater, stepProjectile } from '../physics/PhysicsStepper';
import { distanceToUnitCapsule, raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import { createRng } from '../voxel/Prng';
import { hasRoofOverhead, type VoxelGrid } from '../voxel/VoxelGrid';
import { cpuViewOf, engineOf } from './CpuView';

type SuperStrikeWeaponId = 'obelisk' | 'orbital_laser' | 'bomb_500kg';

export interface CpuCommand extends PlayerInput {
  fortAction?: FortActionCommand;
  triggerAirstrike?: {
    target: Vec3;
    sweepYaw: number;
    weaponId?: 'airstrike' | 'napalm_strike';
  };
  /** Tabletop super strike: dispatch via `engine.selectWeapon(weaponId)` + `engine.fireSuperStrike(target)`. */
  triggerSuperStrike?: {
    target: Vec3;
    weaponId: SuperStrikeWeaponId;
  };
  triggerSkip?: boolean;
  /** Gun game: dispatch via `engine.selectWeapon('teleport')` + `engine.executeTeleport(point, up)`. */
  triggerTeleport?: Vec3;
}

type PlannerStage = 'IDLE' | 'THINKING' | 'MOVING' | 'AIMING' | 'FIRING';

interface Candidate {
  weaponId: WeaponId;
  targetUnitId: string;
  aimYaw: number;
  aimPitch: number;
  power: number;
  fuseSeconds: number;
  airstrikeTarget?: Vec3;
  airstrikeSweepYaw?: number;
  homingTarget?: Vec3;
  superTarget?: Vec3;
  preScored?: number;
}

interface ChosenPlan {
  weaponId: WeaponId;
  targetUnitId: string | null;
  aimYaw: number;
  aimPitch: number;
  power: number;
  fuseSeconds: number;
  airstrikeTarget?: Vec3;
  airstrikeSweepYaw?: number;
  homingTarget?: Vec3;
  superTarget?: Vec3;
  skip: boolean;
  teleportTo?: Vec3;
}

interface ScoredEnemy {
  unit: UnitState;
  priority: number;
}

interface ScoredBuilding {
  building: FortBuildingState;
  aimPoint: Vec3;
  priority: number;
  bonus: number;
}

const FORT_KEEP_REPAIR_THRESHOLD = 0.65;
const FORT_BUILDING_REPAIR_THRESHOLD = 0.55;
const FORT_KEEP_LOW_HP_THRESHOLD = 0.4;
const FORT_SIEGE_WONDER_BONUS = 65;
const FORT_SIEGE_KEEP_BONUS = 45;
const FORT_SIEGE_KEEP_LOW_HP_BONUS = 70;
const FORT_SIEGE_OTHER_BONUS = 25;
const FORT_BUILDING_DAMAGE_WEIGHT = 0.5;
const FORT_EXPLOSION_REACH_MULT = 1.45;
const FORT_UPGRADE_PRIORITY: readonly FortBuildingKind[] = [
  'turret',
  'depot',
  'watchtower',
  'bunker',
];
const FORT_REPAIR_PRIORITY: readonly FortBuildingKind[] = [
  'wonder',
  'turret',
  'depot',
  'watchtower',
  'bunker',
  'bridge',
];
const FORT_ALTERNATE_KINDS: readonly ConstructibleFortKind[] = ['turret', 'depot', 'watchtower'];

const DEG_TO_RAD = Math.PI / 180;
const ROLLOUTS_PER_TICK = 8;
const MAX_THINK_TICKS = 20;
const MAX_CANDIDATES = MAX_THINK_TICKS * ROLLOUTS_PER_TICK;

const MAX_MOVE_TICKS = 36;
const AIM_MIN_TICKS = 24;
const AIM_MAX_TICKS = 36;
const SHOTGUN_SECOND_AIM_MIN_TICKS = 14;
const SHOTGUN_SECOND_AIM_MAX_TICKS = 24;

/** Each rollout is checked against every living unit, so fewer rollouts per tick when crowded. */
export function cpuRolloutsPerTick(livingUnitCount: number): number {
  return Math.min(8, Math.max(2, Math.round(64 / Math.max(1, livingUnitCount))));
}

const SAMPLE_PITCHES_DEG = [15, 30, 45, 60, 72] as const;
const SAMPLE_POWERS = [0.35, 0.55, 0.75, 0.95] as const;
const SAMPLE_FUSES = [2, 3, 4] as const;
const MORTAR_SAMPLE_PITCHES_DEG = [45, 60, 72] as const;
const MORTAR_SAMPLE_POWERS = [0.65, 0.9] as const;
const SUPER_GRENADE_PITCHES_DEG = [35, 55] as const;
const SUPER_GRENADE_POWERS = [0.55, 0.85] as const;

const POINT_BLANK_DIST = 4.2;
const BAT_RANGE = 4.4;
const BAT_CONE_DOT = 0.1;
const WAVE1_MELEE_MAX_DIST = 2.7;
const WAVE1_MELEE_MAX_DY = 2.2;
const AXE_RANGE = 2.7;
const AXE_CONE_DOT = 0.1;
const AXE_NEAR_DIST = 1.2;
const POKE_RANGE = 2.6;
const POKE_CONE_DOT = 0.15;
const POKE_NEAR_DIST = 1.2;
const UPPERCUT_RANGE_HORIZ = 2.8;
const UPPERCUT_NEAR_DIST = 1.6;
const UPPERCUT_DY_MIN = -1.5;
const UPPERCUT_DY_MAX = 2.2;
const UPPERCUT_CONE_DOT = 0.05;
const SHOTGUN_LOS_DIST = 40;
const SMG_LOS_DIST = 45;
const SMG_RECOIL_COUNTER_PITCH = -0.004;
const HAZARD_THROWABLE_SELF_MIN_DIST = 9.0;
const HAZARD_THROWABLE_ALLY_MIN_DIST = 5.5;
const HAZARD_THROWABLE_TARGET_MIN_DIST = 12.0;
const STICKY_CLAY_MIN_DIST = 9.0;
const THROWABLE_MAX_HORIZ_DIST = 42;
const MOLOTOV_PITCHES_DEG = [30, 50] as const;
const MOLOTOV_POWERS = [0.45, 0.7, 0.92] as const;
const MUSTARD_PITCHES_DEG = [30, 50] as const;
const MUSTARD_POWERS = [0.55, 0.85] as const;
const MUSTARD_FUSES = [2, 3] as const;
const STICKY_PITCHES_DEG = [25, 45, 62] as const;
const STICKY_POWERS = [0.45, 0.7, 0.92] as const;
const FIRE_EMBER_ZONE_RADIUS = 5.0;
const NAPALM_CLUSTER_DIST = 10;
const SNIPER_MIN_DIST = 36;
const SNIPER_MAX_DIST = 102;
const SNIPER_RANGE = 105;
const MORTAR_MIN_HORIZ_DIST = 42;
const MORTAR_SHRAPNEL_BONUS = 22;
const MORTAR_MAX_SIM_SECONDS = 6.0;
const HOMING_LAUNCH_PITCH_RAD = 62 * DEG_TO_RAD;
const HOMING_LAUNCH_POWER = 0.7;
/** Distance the homing missile covers along its launch direction before it steers: muzzle offset + speed x climb time. */
const HOMING_CLIMB_LEN =
  MUZZLE_OFFSET +
  (WEAPONS.homing.minSpeed + (WEAPONS.homing.maxSpeed - WEAPONS.homing.minSpeed) * HOMING_LAUNCH_POWER) *
    HOMING_CLIMB_SECONDS;
/** How far gravity pulls the missile below the straight line by the end of the climb. */
const HOMING_CLIMB_SAG = 0.5 * GRAVITY * HOMING_CLIMB_SECONDS * HOMING_CLIMB_SECONDS;
const HOMING_AMMO_PENALTY = 6;
const FALCON_AMMO_PENALTY = 5;
const FALCON_MIN_DIST = 8;
const FALCON_CLIMB_PITCH_RAD = 60 * DEG_TO_RAD;
const FALCON_CLIMB_CLEARANCE = 10;
const CRITTER_RAM_DETONATE_AGE = 0.3;
const CRITTER_RAM_DETONATE_DIST = 3.8;
const CRITTER_HUSSAR_DEPLOY_AGE = 0.4;
const CRITTER_HUSSAR_DETONATE_FLIGHT_AGE = 0.3;
const CRITTER_HUSSAR_DETONATE_DIST = 3.2;
const CRITTER_HUSSAR_MAX_YAW_STEP = 0.055;
const CRITTER_HUSSAR_MAX_PITCH_STEP = 0.045;
const CRITTER_SAFE_ALLY_MAX_DIST = 4.5;
const CRITTER_SAFE_ALLY_RADIUS_FACTOR = 0.7;
const GROUND_CRITTER_MIN_DIST = 8;
const GROUND_CRITTER_MAX_DIST = 38;
const GROUND_CRITTER_MAX_DY = 8;
const RAM_MIN_DIST = 9;
const BABUSHKA_MAX_DIST = 22;
const BISON_MIN_DIST = 10;
const BISON_MAX_DIST = 34;
const HUSSAR_MIN_DIST = 14;
const HUSSAR_MAX_DIST = 62;
const HUSSAR_CLUSTER_DIST = 7.5;
const HUSSAR_FWD_CLEARANCE = 3.2;
const CLUSTER_EXPLOSIVE_NEARBY_DIST = 8;
const CRATE_SEARCH_DIST = 7;
const MINE_AVOID_DIST = 4.5;
/** Spare ground a sliding CPU keeps between where it would stop and the sea. */
const SLIDE_MARGIN = 1.9;
const CLIFF_DROP_LIMIT = 4;
const AIRSTRIKE_BOMB_COUNT = 5;
const AIRSTRIKE_SPACING = 3.8;
const AIRSTRIKE_DROP_SPEED = -6;
const BAZOOKA_MAX_SIM_SECONDS = 4.5;
const SEA_SHOT_MAX_SIM_SECONDS = 12;
const BAZOOKA_LOW_G_MAX_SIM_SECONDS = 7.5;
const MORTAR_LOW_G_MAX_SIM_SECONDS = 9.0;
const AIRSTRIKE_MAX_SIM_SECONDS = 5.0;
const DAMAGE_FALLOFF_FACTOR = 0.85;
const MIN_EXPLOSION_DAMAGE = 5;
const LOW_GRAVITY_SCALE = 0.48;
const LOW_GRAVITY_MIN_TARGET_DIST = 52;
const OVERCHARGE_ENEMY_HP_MIN = 55;
const OVERCHARGE_SCORE = 85;
const LOW_GRAVITY_SCORE = 84;
const DEFENSIVE_FREEZE_HP_MAX = 45;
const DEFENSIVE_FREEZE_MIN_OFFENSIVE_SCORE = 55;
const DEFENSIVE_FREEZE_SCORE = 54;

// Wave 4 super weapons
const SUPER_THROTTLE_ROUNDS = 2;
const SUPER_MIN_EXPECTED_DAMAGE = 60;
const SUPER_MIN_TARGETS_HIT = 2;
const SUPER_EXTRA_ENEMY_BONUS = 4;
const SUPER_EXTRA_ENEMY_BONUS_CAP = 12;
const NUKE_WATER_RISE = 3.5;
const NUKE_ALLY_SAFE_MARGIN = 5;
const NUKE_ENEMY_DROWN_MARGIN = 1;
const NUKE_RADIATION_DAMAGE = 5;
const DROWN_EXPECTED_DAMAGE = 100;
const FALLOUT_SURGE_SCORE = 88;
const TREMOR_SCORE = 70;
const TREMOR_EDGE_MAX_DIST = 12;
const TREMOR_EDGE_DROP = 4;
const TREMOR_EDGE_ADVANTAGE = 3;
const METEOR_BARRAGE_SCORE = 72;
const LASER_DAMAGE_MARGIN = 1.5;

const SUPER_WEAPON_IDS: readonly WeaponId[] = [
  'obelisk',
  'earthquake',
  'nuke',
  'meteor_barrage',
  'orbital_laser',
  'bomb_500kg',
];

interface PlacementSuperSpec {
  id: SuperStrikeWeaponId;
  damageRadius: number;
  /** Laser burns a vertical column: measure horizontally for both hits and safety. */
  horizontal: boolean;
  /** True when the strike descends through a full vertical column (obelisk, laser): measure self/ally safety horizontally. */
  horizontalSafety: boolean;
  selfMinDist: number;
  baseScore: number;
  expectedDamage: (dist: number, damageRadius: number) => number;
}

const PLACEMENT_SUPERS: readonly PlacementSuperSpec[] = [
  {
    id: 'obelisk',
    damageRadius: getExplosionDamageRadius(WEAPONS.obelisk.blastRadius),
    horizontal: false,
    horizontalSafety: true,
    selfMinDist: 10,
    baseScore: 85,
    expectedDamage: () => 75,
  },
  {
    id: 'orbital_laser',
    damageRadius: WEAPONS.orbital_laser.blastRadius + LASER_DAMAGE_MARGIN,
    horizontal: true,
    horizontalSafety: true,
    selfMinDist: 10,
    baseScore: 82,
    expectedDamage: () => 60,
  },
  {
    id: 'bomb_500kg',
    damageRadius: getExplosionDamageRadius(WEAPONS.bomb_500kg.blastRadius),
    horizontal: false,
    horizontalSafety: false,
    selfMinDist: 18,
    baseScore: 92,
    expectedDamage: (dist, r) => 100 * (1 - DAMAGE_FALLOFF_FACTOR * Math.min(1, dist / r)),
  },
];

function isSuperWeapon(weaponId: WeaponId): boolean {
  return SUPER_WEAPON_IDS.includes(weaponId);
}

function isPlacementSuper(weaponId: WeaponId): weaponId is SuperStrikeWeaponId {
  return weaponId === 'obelisk' || weaponId === 'orbital_laser' || weaponId === 'bomb_500kg';
}

function horizontalDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

const OFFENSIVE_WEAPON_IDS: readonly WeaponId[] = [
  'bazooka',
  'mortar',
  'homing',
  'falcon',
  'airstrike',
  'napalm_strike',
  'grenade',
  'cluster',
  'banana',
  'holy_grenade',
  'molotov',
  'mustard_gas',
  'sticky_clay',
  'ram',
  'hussar',
  'babushka',
  'bison',
  'dynamite',
  'shotgun',
  'sniper',
  'smg',
  'bat',
  'uppercut',
  'battle_axe',
];

/** Gun game weapons that are thrown or launched, and so can be aimed anywhere. */
const LOBBED: readonly WeaponId[] = ['bazooka', 'grenade', 'mortar', 'sticky_clay'];

function isSelfCastUtilityWeapon(weaponId: WeaponId): boolean {
  return (
    weaponId === 'double_damage' ||
    weaponId === 'low_gravity' ||
    weaponId === 'freeze' ||
    weaponId === 'radar'
  );
}

/** The charge that drops a Depth Charge right on a diver: how far it gets by the time it is as deep. */
function depthChargePower(engine: MatchEngine, active: UnitState, diver: UnitState, pitch: number): number | null {
  const { minSpeed, maxSpeed } = WEAPONS.depth_charge;
  const g = GRAVITY * (engine.lowGravityActive ? LOW_GRAVITY_SCALE : 1);
  const reach = (power: number): number => {
    const v = minSpeed + (maxSpeed - minSpeed) * power;
    const pos = { x: 1.3 * Math.cos(pitch), y: active.pos.y + 0.35 + 1.3 * Math.sin(pitch), z: 0 };
    const shot = { weaponId: 'depth_charge' as const, pos, vel: { x: v * Math.cos(pitch), y: v * Math.sin(pitch), z: 0 } };
    while (pos.y > diver.pos.y) {
      if (pos.y < engine.waterLevel) runUnderWater(shot, engine.waterLevel, FIXED_DT);
      else shot.vel.y -= g * FIXED_DT;
      pos.x += shot.vel.x * FIXED_DT;
      pos.y += shot.vel.y * FIXED_DT;
    }
    return pos.x;
  };
  const dist = horizontalDistance(active.pos, diver.pos);
  if (reach(0) > dist || reach(1) < dist) return null;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    if (reach(mid) < dist) lo = mid;
    else hi = mid;
  }
  return hi;
}

function hasUsableOffensiveWeapon(ammo: Record<WeaponId, number>): boolean {
  for (const id of OFFENSIVE_WEAPON_IDS) {
    if (ammo[id] > 0) return true;
  }
  return false;
}

const DIFFICULTY_JITTER: Record<
  CpuDifficulty,
  { angleRad: number; power: number; airstrikeOffset: number }
> = {
  easy: { angleRad: 4.5 * DEG_TO_RAD, power: 0.08, airstrikeOffset: 2.2 },
  normal: { angleRad: 1.8 * DEG_TO_RAD, power: 0.035, airstrikeOffset: 0.8 },
  hard: { angleRad: 0.5 * DEG_TO_RAD, power: 0.012, airstrikeOffset: 0.2 },
};

function makeIdleCommand(): CpuCommand {
  return {
    moveX: 0,
    moveZ: 0,
    jump: false,
    aimDeltaYaw: 0,
    aimDeltaPitch: 0,
    fireHeld: false,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function distance3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function getAimDirection(yaw: number, pitch: number): Vec3 {
  const cosP = Math.cos(pitch);
  return {
    x: Math.sin(yaw) * cosP,
    y: Math.sin(pitch),
    z: Math.cos(yaw) * cosP,
  };
}

/**
 * Ground probes start this far above the reference floor. A ball (1.8 tall) can't pass under
 * anything lower, and on a strip a girder or ceiling any higher must not pass for the ground.
 */
const PROBE_RISE = 2;

/** Probe headings: the 8 compass points in 3D, only ±x on a Side View strip. */
const COMPASS_8 = Array.from({ length: 8 }, (_, i) => {
  const angle = (i * Math.PI) / 4;
  return { x: Math.cos(angle), z: Math.sin(angle) };
});
const COMPASS_16 = Array.from({ length: 16 }, (_, i) => {
  const angle = (i * Math.PI * 2) / 16;
  return { x: Math.cos(angle), z: Math.sin(angle) };
});
const STRIP_HEADINGS = [
  { x: 1, z: 0 },
  { x: -1, z: 0 },
];

/** Ground y at (x, z) for something at height `fromY`. Walking stays blocked by the callers' `ground - prevFloor > 1` checks. */
export function groundYAt(engine: MatchEngine, x: number, z: number, fromY: number): number {
  return engine.grid.groundAt(x, fromY, z);
}

function getUnitFloorY(engine: MatchEngine, pos: Vec3): number {
  const footY = Math.floor(pos.y - UNIT_COLLISION_RADIUS - 0.1);
  const surfY = groundYAt(engine, pos.x, pos.z, footY);
  if (surfY < 0) return footY;
  return Math.min(surfY, footY);
}

function isTileDryAndSafe(
  engine: MatchEngine,
  x: number,
  z: number,
  referenceFloorY: number,
): boolean {
  const offZ = !engine.grid.strip && (z < 2 || z >= engine.grid.sizeZ - 2);
  if (x < 2 || x >= engine.grid.sizeX - 2 || offZ) {
    return false;
  }
  const surfaceY = groundYAt(engine, x, z, referenceFloorY + PROBE_RISE);
  if (surfaceY < 0 || surfaceY < engine.waterLevel + 1) {
    return false;
  }
  if (referenceFloorY - surfaceY > CLIFF_DROP_LIMIT) {
    return false;
  }
  return true;
}

function hasArmedMineNear(
  engine: MatchEngine,
  pos: Vec3,
  radius: number,
  excludeMineId?: string,
): boolean {
  for (const mine of engine.mines) {
    if (mine.id === excludeMineId) continue;
    if (!mine.armed && !mine.triggered) continue;
    if (distance3(pos, mine.pos) < radius) {
      return true;
    }
  }
  return false;
}

export function hasCliffOrWaterNear(engine: MatchEngine, pos: Vec3, radius = 5): boolean {
  const refFloor = getUnitFloorY(engine, pos);
  for (const { x: dx, z: dz } of engine.grid.strip ? STRIP_HEADINGS : COMPASS_8) {
    for (const dist of [2.5, radius]) {
      const sx = pos.x + dx * dist;
      const sz = pos.z + dz * dist;
      if (!isTileDryAndSafe(engine, sx, sz, refFloor)) {
        return true;
      }
    }
  }
  return false;
}

function hasCliffOrWaterInDir(
  engine: MatchEngine,
  pos: Vec3,
  dirX: number,
  dirZ: number,
  radius = 5,
): boolean {
  const len = Math.hypot(dirX, dirZ);
  if (len <= 1e-6) return hasCliffOrWaterNear(engine, pos, radius);
  const nx = dirX / len;
  const nz = dirZ / len;
  const refFloor = getUnitFloorY(engine, pos);
  for (const dist of [2, 3.5, radius]) {
    if (!isTileDryAndSafe(engine, pos.x + nx * dist, pos.z + nz * dist, refFloor)) {
      return true;
    }
  }
  return false;
}

/** Dry ground with no big drop just ahead or, on slippery ground, as far as a ball moving at `vel` would slide. */
export function isStepDirectionSafe(
  engine: MatchEngine,
  fromPos: Vec3,
  dirX: number,
  dirZ: number,
  checkMines: boolean,
  vel: Vec3,
): boolean {
  const len = Math.hypot(dirX, dirZ);
  if (len <= 1e-6) return true;
  const nx = dirX / len;
  const nz = dirZ / len;
  const refFloor = getUnitFloorY(engine, fromPos);
  let floor = refFloor;
  let brake = gripUnder(engine.grid, fromPos).brake;
  const clearAt = (dist: number, fromFloor: number): boolean => {
    const px = fromPos.x + nx * dist;
    const pz = fromPos.z + nz * dist;
    if (!isTileDryAndSafe(engine, px, pz, fromFloor)) return false;
    floor = groundYAt(engine, px, pz, fromFloor + PROBE_RISE);
    const probePos: Vec3 = { x: px, y: floor + 1 + UNIT_COLLISION_RADIUS, z: pz };
    brake = Math.min(brake, gripUnder(engine.grid, probePos).brake);
    return !(checkMines && hasArmedMineNear(engine, probePos, MINE_AVOID_DIST));
  };

  for (const dist of [1.0, 2.0, 2.6]) {
    if (!clearAt(dist, refFloor)) return false;
  }
  const speed = Math.max(0, vel.x * nx + vel.z * nz);
  const reach = SLIDE_MARGIN + (speed * speed) / (2 * brake); // brake is Infinity on ground that grips
  for (let dist = 3.6; dist - 1 < reach; dist++) {
    if (!clearAt(Math.min(dist, reach), floor)) return false;
  }
  return true;
}

export function isPathSafeForMove(engine: MatchEngine, fromPos: Vec3, toPos: Vec3): boolean {
  const dx = toPos.x - fromPos.x;
  const dz = toPos.z - fromPos.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= 0.1) return true;
  const nx = dx / dist;
  const nz = dz / dist;
  let prevFloor = getUnitFloorY(engine, fromPos);

  const steps = Math.max(2, Math.ceil(dist + 1));
  for (let i = 1; i <= steps; i++) {
    const d = Math.min(dist + 0.8, i);
    const px = fromPos.x + nx * d;
    const pz = fromPos.z + nz * d;
    if (!isTileDryAndSafe(engine, px, pz, prevFloor)) {
      return false;
    }
    const surfY = groundYAt(engine, px, pz, prevFloor + PROBE_RISE);
    if (surfY - prevFloor > 1) {
      return false;
    }
    const probePos: Vec3 = { x: px, y: surfY + 1 + UNIT_COLLISION_RADIUS, z: pz };
    if (hasArmedMineNear(engine, probePos, MINE_AVOID_DIST)) {
      return false;
    }
    prevFloor = surfY;
  }
  return true;
}

function hasSafeRetreatPath(engine: MatchEngine, origin: Vec3): boolean {
  const refFloor = getUnitFloorY(engine, origin);
  for (const { x: dx, z: dz } of engine.grid.strip ? STRIP_HEADINGS : COMPASS_8) {
    let safeSteps = 0;
    let prevFloor = refFloor;
    for (let step = 1; step <= 7; step++) {
      const px = origin.x + dx * step;
      const pz = origin.z + dz * step;
      if (!isTileDryAndSafe(engine, px, pz, prevFloor)) break;
      const sy = groundYAt(engine, px, pz, prevFloor + PROBE_RISE);
      if (sy - prevFloor > 1) break;
      const probePos: Vec3 = { x: px, y: sy + 1 + UNIT_COLLISION_RADIUS, z: pz };
      if (hasArmedMineNear(engine, probePos, MINE_AVOID_DIST)) break;
      prevFloor = sy;
      safeSteps++;
    }
    if (safeSteps >= 6) {
      return true;
    }
  }
  return false;
}

function distancePointToFortBounds(point: Vec3, bounds: FortBounds): number {
  const qx = clamp(point.x, bounds.minX, bounds.maxX + 1);
  const qy = clamp(point.y, bounds.minY, bounds.maxY + 1);
  const qz = clamp(point.z, bounds.minZ, bounds.maxZ + 1);
  return Math.hypot(point.x - qx, point.y - qy, point.z - qz);
}

function horizontalDistancePointToFortBounds(point: Vec3, bounds: FortBounds): number {
  const qx = clamp(point.x, bounds.minX, bounds.maxX + 1);
  const qz = clamp(point.z, bounds.minZ, bounds.maxZ + 1);
  return Math.hypot(point.x - qx, point.z - qz);
}

function isVoxelInFortBounds(voxel: Vec3, bounds: FortBounds): boolean {
  return (
    voxel.x >= bounds.minX &&
    voxel.x <= bounds.maxX &&
    voxel.y >= bounds.minY &&
    voxel.y <= bounds.maxY &&
    voxel.z >= bounds.minZ &&
    voxel.z <= bounds.maxZ
  );
}

function isEnemyBuildingVisibleToTeam(
  engine: MatchEngine,
  teamIndex: number,
  b: FortBuildingState,
): boolean {
  if (!b.alive || b.teamIndex === teamIndex) return false;
  if (!engine.fog.enabled) return true;
  if (b.kind === 'wonder' && !b.isolated) return true;
  return engine.fog.isPointVisible(teamIndex, b.pos);
}

function getSiegeTargetBonus(b: FortBuildingState): number {
  if (b.kind === 'wonder') return FORT_SIEGE_WONDER_BONUS;
  if (b.kind === 'keep') {
    return b.maxHp > 0 && b.hp / b.maxHp < FORT_KEEP_LOW_HP_THRESHOLD
      ? FORT_SIEGE_KEEP_LOW_HP_BONUS
      : FORT_SIEGE_KEEP_BONUS;
  }
  return FORT_SIEGE_OTHER_BONUS;
}

/**
 * Computes an exposed exterior parapet/masonry aim point on the building's face oriented
 * toward `fromPos` (never the buried interior floor center `building.pos`).
 */
export function computeBuildingExteriorAimPoint(
  building: FortBuildingState,
  fromPos: Vec3,
  grid: VoxelGrid,
): Vec3 {
  const bounds = building.bounds;
  const cx = (bounds.minX + bounds.maxX + 1) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ + 1) * 0.5;
  const dx = fromPos.x - cx;
  const dz = fromPos.z - cz;

  const halfX = Math.max(0.5, (bounds.maxX - bounds.minX) * 0.5);
  const halfZ = Math.max(0.5, (bounds.maxZ - bounds.minZ) * 0.5);

  let faceX: number;
  let faceZ: number;
  if (Math.abs(dx) >= Math.abs(dz)) {
    faceX = dx >= 0 ? bounds.maxX + 0.5 : bounds.minX + 0.5;
    const t = Math.abs(dx) > 1e-6 ? halfX / Math.abs(dx) : 0;
    faceZ = clamp(cz + dz * t, bounds.minZ + 0.5, bounds.maxZ + 0.5);
  } else {
    faceZ = dz >= 0 ? bounds.maxZ + 0.5 : bounds.minZ + 0.5;
    const t = Math.abs(dz) > 1e-6 ? halfZ / Math.abs(dz) : 0;
    faceX = clamp(cx + dx * t, bounds.minX + 0.5, bounds.maxX + 0.5);
  }

  const upperY = Math.min(bounds.maxY, Math.max(bounds.minY + 2, bounds.maxY - 1));
  const minParapetY = Math.min(upperY, bounds.minY + 2);

  // 1. Direct outer XZ face at upper parapet height
  if (grid.isSolid(faceX, upperY, faceZ)) {
    return { x: faceX, y: upperY + 0.5, z: faceZ };
  }

  // 2. Scan downward along the outer XZ face down to minY + 2 (e.g. Keep outer curtain wall)
  for (let y = Math.floor(upperY) - 1; y >= minParapetY; y--) {
    if (grid.isSolid(faceX, y, faceZ)) {
      return { x: faceX, y: y + 0.5, z: faceZ };
    }
  }

  // 3. For stepped/tapered monuments (Wonder, Depot), step inward from the outer face toward
  //    center to find the outermost solid exterior masonry at >= minY + 2
  const toCenterX = cx - faceX;
  const toCenterZ = cz - faceZ;
  const inwardDist = Math.hypot(toCenterX, toCenterZ);
  const maxStep = Math.max(1, Math.ceil(inwardDist));
  if (inwardDist > 1e-4) {
    const ux = toCenterX / inwardDist;
    const uz = toCenterZ / inwardDist;
    for (let step = 1; step <= maxStep; step++) {
      const d = Math.min(inwardDist, step);
      const px = clamp(faceX + ux * d, bounds.minX + 0.5, bounds.maxX + 0.5);
      const pz = clamp(faceZ + uz * d, bounds.minZ + 0.5, bounds.maxZ + 0.5);
      for (let y = Math.floor(upperY); y >= minParapetY; y--) {
        if (grid.isSolid(px, y, pz)) {
          return { x: px, y: y + 0.5, z: pz };
        }
      }
    }
  }

  // 4. Heavily damaged fallback: lower masonry on outer face, else geometric face at upperY
  for (let y = minParapetY - 1; y >= bounds.minY; y--) {
    if (grid.isSolid(faceX, y, faceZ)) {
      return { x: faceX, y: y + 0.5, z: faceZ };
    }
  }

  return { x: faceX, y: upperY + 0.5, z: faceZ };
}

function isSlotClearForFortAction(
  engine: MatchEngine,
  slot: FortSlotState,
  kind: FortBuildingKind,
  level: 1 | 2,
  teamIndex: number,
  bridgeTargetSlot: FortSlotState | null,
): boolean {
  const cx = Math.floor(slot.x);
  const baseY = Math.floor(slot.y);
  const cz = Math.floor(slot.z);
  const def = FORT_BUILDING_DEFS[kind];

  let minX: number;
  let maxX: number;
  let minZ: number;
  let maxZ: number;
  let boxBaseY: number;
  let topVoxelY: number;
  let bridgeCorridor:
    | { originX: number; originZ: number; dirX: number; dirZ: number; spanDist: number }
    | undefined;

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

    minX = Math.min(cx, endX) - 2;
    maxX = Math.max(cx, endX) + 3;
    minZ = Math.min(cz, endZ) - 2;
    maxZ = Math.max(cz, endZ) + 3;
    boxBaseY = Math.min(baseY, ty);
    topVoxelY = Math.min(engine.grid.sizeY - 3, Math.max(startDeckY, endDeckY) + archLift);
    bridgeCorridor = { originX: cx + 0.5, originZ: cz + 0.5, dirX, dirZ, spanDist };
  } else {
    const half = def.footprintHalfXZ;
    const height = def.heightByLevel[level];
    minX = cx - half;
    maxX = cx + half + 1;
    minZ = cz - half;
    maxZ = cz + half + 1;
    boxBaseY = baseY;
    topVoxelY = Math.min(engine.grid.sizeY - 2, baseY + height - 1);
  }

  const roofSurfaceY = topVoxelY + 1;
  const exemptBunkerInterior = level === 2 && kind === 'bunker';

  for (const unit of engine.units) {
    if (!unit.alive) continue;
    if (unit.pos.y < boxBaseY - 1 || unit.pos.y > topVoxelY + 2.2) continue;

    let intersectsXZ: boolean;
    if (bridgeCorridor) {
      const relX = unit.pos.x - bridgeCorridor.originX;
      const relZ = unit.pos.z - bridgeCorridor.originZ;
      const proj = relX * bridgeCorridor.dirX + relZ * bridgeCorridor.dirZ;
      const perp = Math.abs(-relX * bridgeCorridor.dirZ + relZ * bridgeCorridor.dirX);
      intersectsXZ = proj >= -2.5 && proj <= bridgeCorridor.spanDist + 2.5 && perp <= 3.0;
    } else {
      intersectsXZ =
        unit.pos.x >= minX - 0.5 &&
        unit.pos.x <= maxX + 0.5 &&
        unit.pos.z >= minZ - 0.5 &&
        unit.pos.z <= maxZ + 0.5;
    }
    if (!intersectsXZ) continue;

    if (unit.teamIndex !== teamIndex) {
      // Strictly obey Fog: never peek at unspotted enemy units
      if (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(teamIndex, unit)) {
        return false;
      }
      continue;
    }

    if (
      exemptBunkerInterior &&
      unit.pos.x >= cx - 1 &&
      unit.pos.x <= cx + 2 &&
      unit.pos.y >= baseY &&
      unit.pos.y <= baseY + 3 &&
      unit.pos.z >= cz - 1 &&
      unit.pos.z <= cz + 2
    ) {
      continue;
    }

    const ux = Math.floor(unit.pos.x);
    const uz = Math.floor(unit.pos.z);
    if (
      roofSurfaceY + 2 >= engine.grid.sizeY ||
      engine.grid.isSolid(ux, roofSurfaceY, uz) ||
      engine.grid.isSolid(ux, roofSurfaceY + 1, uz) ||
      engine.grid.isSolid(ux, roofSurfaceY + 2, uz)
    ) {
      return false;
    }
  }

  return true;
}

function scoreExplosionImpact(
  engine: MatchEngine,
  active: UnitState,
  impactPos: Vec3,
  radius: number,
  maxDamage: number,
  ignoreSelf = false,
  sourceWeaponId?: WeaponId,
  fortBuildings?: readonly FortBuildingState[],
  seenBuildingBonus?: Map<string, number>,
): { score: number; enemyDamage: number; selfOrAllyPenalty: number } {
  let enemyScore = 0;
  let selfOrAllyPenalty = 0;

  const damageRadius = getExplosionDamageRadius(radius);
  if (damageRadius <= 0) {
    return { score: 0, enemyDamage: 0, selfOrAllyPenalty: 0 };
  }

  for (const unit of engine.units) {
    if (!unit.alive || unit.frozen) continue;
    if (ignoreSelf && unit.id === active.id) continue;

    const dist = distanceToUnitCapsule(impactPos, unit);
    if (dist > damageRadius) continue;

    const falloffRatio = dist / damageRadius;
    const damage =
      maxDamage > 0
        ? Math.max(
            MIN_EXPLOSION_DAMAGE,
            Math.round(maxDamage * (1 - DAMAGE_FALLOFF_FACTOR * falloffRatio)),
          )
        : 0;

    if (unit.teamIndex !== active.teamIndex) {
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unit)) {
        continue;
      }
      enemyScore += damage;
      if (damage >= unit.hp) {
        enemyScore += 30;
      }
      if (damage > 0 && hasCliffOrWaterNear(engine, unit.pos, 5)) {
        enemyScore += 18 * (1 - falloffRatio);
      }
    } else {
      const mult = unit.id === active.id ? 2.4 : 1.9;
      selfOrAllyPenalty += damage * mult;
      if (damage >= unit.hp) {
        selfOrAllyPenalty += 50;
      }
    }
  }

  if (fortBuildings && fortBuildings.length > 0 && maxDamage > 0 && radius > 0) {
    const effectiveRadius = Math.max(0.01, radius * FORT_EXPLOSION_REACH_MULT);
    const siegeMult =
      sourceWeaponId && FORT_SIEGE_SOURCES.has(sourceWeaponId) ? FORT_SIEGE_DAMAGE_MULT : 1.0;

    const pendingBonuses: Array<{ id: string; scaledBonus: number; killBonus: number }> = [];

    for (const b of fortBuildings) {
      if (!b.alive) continue;
      const dist = distancePointToFortBounds(impactPos, b.bounds);
      if (dist >= effectiveRadius) continue;

      const falloff = 1 - dist / effectiveRadius;
      const damage = Math.max(1, Math.round(maxDamage * falloff * siegeMult));

      if (b.teamIndex !== active.teamIndex) {
        if (!isEnemyBuildingVisibleToTeam(engine, active.teamIndex, b)) continue;
        enemyScore += damage * FORT_BUILDING_DAMAGE_WEIGHT;

        const scaledBonus = getSiegeTargetBonus(b) * falloff;
        const killBonus =
          !seenBuildingBonus && damage >= b.hp
            ? b.kind === 'keep' || b.kind === 'wonder'
              ? 60
              : 35
            : 0;
        pendingBonuses.push({ id: b.id, scaledBonus, killBonus });
      } else {
        const friendlyMult = b.kind === 'keep' || b.kind === 'wonder' ? 1.8 : 1.1;
        selfOrAllyPenalty += damage * friendlyMult;
      }
    }

    // Never let flat siege bonuses override self/ally or friendly-building penalties
    if (selfOrAllyPenalty === 0 && pendingBonuses.length > 0) {
      for (const entry of pendingBonuses) {
        if (seenBuildingBonus) {
          const prevBonus = seenBuildingBonus.get(entry.id) ?? 0;
          if (entry.scaledBonus > prevBonus) {
            enemyScore += entry.scaledBonus - prevBonus;
            seenBuildingBonus.set(entry.id, entry.scaledBonus);
          }
        } else {
          enemyScore += entry.scaledBonus + entry.killBonus;
        }
      }
    }
  }

  return {
    score: enemyScore - selfOrAllyPenalty,
    enemyDamage: enemyScore,
    selfOrAllyPenalty,
  };
}

/**
 * Horizontal distance from a unit to the nearest ledge (surface ≥ 4v below its feet) or water,
 * sampled in 8 directions (±x on a strip) at 1v steps up to 12v. Returns 12 when no edge is found.
 */
export function getEdgeProximity(engine: MatchEngine, pos: Vec3): number {
  const feetY = getUnitFloorY(engine, pos);
  const headings = engine.grid.strip ? STRIP_HEADINGS : COMPASS_8;
  for (let step = 1; step <= TREMOR_EDGE_MAX_DIST; step++) {
    for (const h of headings) {
      const surfY = groundYAt(engine, pos.x + h.x * step, pos.z + h.z * step, feetY + PROBE_RISE);
      if (surfY < 0 || surfY <= engine.waterLevel || feetY - surfY >= TREMOR_EDGE_DROP) {
        return step;
      }
    }
  }
  return TREMOR_EDGE_MAX_DIST;
}

function pickNearestFuses(estFlight: number, count: number): number[] {
  const sorted = [...SAMPLE_FUSES].sort(
    (a, b) => Math.abs(a - estFlight) - Math.abs(b - estFlight),
  );
  return sorted.slice(0, count);
}

function findNearestMeleeTarget(
  engine: MatchEngine,
  active: UnitState,
  aimYaw: number,
  maxDist: number,
  minDot: number,
  nearDist: number,
): UnitState | null {
  const fwdX = Math.sin(aimYaw);
  const fwdZ = Math.cos(aimYaw);
  let best: UnitState | null = null;
  let bestDist = maxDist;

  for (const target of engine.units) {
    if (!target.alive || target.id === active.id) continue;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - active.pos.y;
    const dz = target.pos.z - active.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > bestDist) continue;

    if (dist > nearDist) {
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (dot < minDot) continue;
    }

    best = target;
    bestDist = dist;
  }

  return best;
}

function isSafeHazardLanding(
  engine: MatchEngine,
  active: UnitState,
  landingPos: Vec3,
  selfMinDist = HAZARD_THROWABLE_SELF_MIN_DIST,
  allyMinDist = HAZARD_THROWABLE_ALLY_MIN_DIST,
): boolean {
  if (distance3(active.pos, landingPos) < selfMinDist) {
    return false;
  }
  for (const u of engine.units) {
    if (!u.alive || u.frozen || u.id === active.id || u.teamIndex !== active.teamIndex) continue;
    if (distanceToUnitCapsule(landingPos, u) < allyMinDist) {
      return false;
    }
  }
  return true;
}

function isSteepTerrainAt(engine: MatchEngine, pos: Vec3): boolean {
  if (hasCliffOrWaterNear(engine, pos, 4)) {
    return true;
  }
  const fromY = pos.y + PROBE_RISE;
  const s0 = groundYAt(engine, pos.x, pos.z, fromY);
  const offsets: ReadonlyArray<[number, number]> = engine.grid.strip
    ? [
        [2, 0],
        [-2, 0],
      ]
    : [
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2],
      ];
  for (const [ox, oz] of offsets) {
    const sy = groundYAt(engine, pos.x + ox, pos.z + oz, fromY);
    if (sy < 0 || Math.abs(sy - s0) >= 3) {
      return true;
    }
  }
  return false;
}

function hasBlockedTerrainLos(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
): boolean {
  const origin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const dx = enemy.pos.x - origin.x;
  const dy = enemy.pos.y - origin.y;
  const dz = enemy.pos.z - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= 0.5) return false;
  const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
  return raycastVoxels(engine.grid, origin, dir, Math.max(0.1, dist - 0.8)).hit;
}

/** True when terrain sits in a homing missile's unguided launch climb, where it would detonate. */
function isHomingLaunchBlocked(engine: MatchEngine, active: UnitState, aimYaw: number): boolean {
  const origin: Vec3 = { x: active.pos.x, y: active.pos.y + AIM_ORIGIN_HEIGHT, z: active.pos.z };
  const dir = getAimDirection(aimYaw, HOMING_LAUNCH_PITCH_RAD);
  // The missile sags under gravity, so cast the chord to where the arc ends the climb (below the arc).
  // ponytail: overhangs between chord and arc are not detected; sample the arc if that matters.
  const chord: Vec3 = {
    x: dir.x * HOMING_CLIMB_LEN,
    y: dir.y * HOMING_CLIMB_LEN - HOMING_CLIMB_SAG,
    z: dir.z * HOMING_CLIMB_LEN,
  };
  const len = Math.hypot(chord.x, chord.y, chord.z);
  return raycastVoxels(engine.grid, origin, { x: chord.x / len, y: chord.y / len, z: chord.z / len }, len).hit;
}

function isSafeToDetonateCritter(
  allies: readonly UnitState[],
  pos: Vec3,
  blastRadius: number,
): boolean {
  const safeDist = Math.min(
    CRITTER_SAFE_ALLY_MAX_DIST,
    blastRadius * CRITTER_SAFE_ALLY_RADIUS_FACTOR,
  );
  for (const ally of allies) {
    if (!ally.alive) continue;
    if (distance3(pos, ally.pos) <= safeDist) {
      return false;
    }
  }
  return true;
}

function evaluateGroundCritterPath(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
  horizDist: number,
): { valid: boolean; clearFront5v: boolean } {
  if (horizDist <= 0.5) {
    return { valid: false, clearFront5v: false };
  }
  const dirX = (enemy.pos.x - active.pos.x) / horizDist;
  const dirZ = (enemy.pos.z - active.pos.z) / horizDist;
  const startFloor = getUnitFloorY(engine, active.pos);
  let prevFloor = startFloor;
  let clearFront5v = true;

  // 1. Check first 8v for immediate water gap and sheer 3+ voxel wall (< 4v for all, < 5v for Bison)
  const frontProbes = [1.5, 3.0, 4.5, 6.0, 7.5];
  for (const probeDist of frontProbes) {
    if (probeDist > horizDist) break;
    const px = active.pos.x + dirX * probeDist;
    const pz = active.pos.z + dirZ * probeDist;
    const offZ = !engine.grid.strip && (pz < 2 || pz >= engine.grid.sizeZ - 2);
    if (px < 2 || px >= engine.grid.sizeX - 2 || offZ) {
      return { valid: false, clearFront5v: false };
    }
    const sy = groundYAt(engine, px, pz, prevFloor + PROBE_RISE);
    if (sy <= engine.waterLevel) {
      return { valid: false, clearFront5v: false };
    }
    const wallAtBody =
      engine.grid.isSolid(px, active.pos.y, pz) &&
      engine.grid.isSolid(px, active.pos.y + 1, pz);
    const sheerStep = sy - startFloor >= 3 || sy - prevFloor >= 3;
    if (wallAtBody || sheerStep) {
      if (probeDist < 4.0) {
        return { valid: false, clearFront5v: false };
      }
      if (probeDist <= 5.0) {
        clearFront5v = false;
      }
      // Mid-path wall well before the target blocks walking critters from reaching enemy
      if (horizDist - probeDist > 4.0) {
        return { valid: false, clearFront5v: false };
      }
    }
    prevFloor = sy;
  }

  // 2. Sample 5 points across the remainder of the path toward target
  const remStart = Math.min(8.0, horizDist);
  const remEnd = Math.max(remStart, horizDist - 1.5);
  if (remEnd > remStart + 0.5) {
    const samples = 5;
    for (let i = 1; i <= samples; i++) {
      const d = remStart + ((remEnd - remStart) * i) / samples;
      const px = active.pos.x + dirX * d;
      const pz = active.pos.z + dirZ * d;
      const offZ = !engine.grid.strip && (pz < 2 || pz >= engine.grid.sizeZ - 2);
      if (px < 2 || px >= engine.grid.sizeX - 2 || offZ) {
        return { valid: false, clearFront5v: false };
      }
      const sy = groundYAt(engine, px, pz, prevFloor + PROBE_RISE);
      if (sy <= engine.waterLevel) {
        return { valid: false, clearFront5v: false };
      }
      if (sy - prevFloor >= 3 && horizDist - d > 4.0) {
        return { valid: false, clearFront5v: false };
      }
      prevFloor = sy;
    }
  }

  return { valid: true, clearFront5v };
}

function hasAllyOnCritterCorridor(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
  horizDist: number,
): boolean {
  if (horizDist <= 2.0) return false;
  const dirX = (enemy.pos.x - active.pos.x) / horizDist;
  const dirZ = (enemy.pos.z - active.pos.z) / horizDist;

  for (const unit of engine.units) {
    if (!unit.alive || unit.id === active.id || unit.teamIndex !== active.teamIndex) continue;
    const ux = unit.pos.x - active.pos.x;
    const uz = unit.pos.z - active.pos.z;
    const proj = ux * dirX + uz * dirZ;
    if (proj < 2.0 || proj > horizDist) continue;
    const perp = Math.abs(ux * -dirZ + uz * dirX);
    if (perp <= 2.2 && Math.abs(unit.pos.y - active.pos.y) <= 3.5) {
      return true;
    }
  }
  return false;
}

/**
 * Time-sliced CPU AI planner that evaluates tactical & ballistic firing solutions
 * across ~15–20 ticks (8 rollouts per tick), visibly aims & charges, handles
 * Shotgun Shot 2, collects safe nearby crates, and retreats safely from hazards.
 */
export class CpuPlanner {
  private stage: PlannerStage = 'IDLE';
  private plannedTurnKey = '';
  private attemptedFortActionTurnKey: string | null = null;
  private needsReplanAfterFortAction = false;
  private cachedFortBuildings: readonly FortBuildingState[] | undefined = undefined;
  private topTargets: ScoredEnemy[] = [];
  private topBuildings: ScoredBuilding[] = [];
  private candidateQueue: Candidate[] = [];
  private queueCursor = 0;
  private thinkTicks = 0;
  private rolloutsPerTick = ROLLOUTS_PER_TICK;
  private maxThinkTicks = MAX_THINK_TICKS;
  private bestCandidate: Candidate | null = null;
  private bestScore = -Infinity;
  private bestOffensiveCandidate: Candidate | null = null;
  private bestOffensiveScore = -Infinity;
  private chosenPlan: ChosenPlan | null = null;

  private moveTarget: Vec3 | null = null;
  private moveCrateId: string | null = null;
  private moveStartPos: Vec3 | null = null;
  private moveTicks = 0;
  private allowCrateMove = true;
  private brakingAfterMove = false;
  private brakeTicks = 0;

  private aimTicks = 0;
  private aimMinTicks = AIM_MIN_TICKS;
  private aimMaxTicks = AIM_MAX_TICKS;
  private weaponSelectedForAim = false;

  private firePulseSent = false;
  private chargeReleased = false;
  private shotgunSecondShotPrepared = false;
  private lastCritterFireHeld = false;
  private rng: () => number = createRng('cpu-default');
  /** Round in which each CPU team last fired a super weapon (persists across turns). */
  private readonly lastSuperRoundByTeam = new Map<number, number>();

  isThinking(): boolean {
    return this.stage === 'THINKING';
  }

  resetForTurn(engine: MatchEngine): void {
    engine = cpuViewOf(engine, engine.activeTeamIndex);
    this.topTargets = [];
    this.topBuildings = [];
    this.cachedFortBuildings = undefined;
    this.needsReplanAfterFortAction = false;
    this.candidateQueue = [];
    this.queueCursor = 0;
    this.thinkTicks = 0;
    this.rolloutsPerTick = cpuRolloutsPerTick(engine.units.filter((u) => u.alive).length);
    this.maxThinkTicks = Math.ceil(MAX_CANDIDATES / this.rolloutsPerTick);
    this.bestCandidate = null;
    this.bestScore = -Infinity;
    this.bestOffensiveCandidate = null;
    this.bestOffensiveScore = -Infinity;
    this.chosenPlan = null;
    this.moveTarget = null;
    this.moveCrateId = null;
    this.moveStartPos = null;
    this.moveTicks = 0;
    this.allowCrateMove = true;
    this.brakingAfterMove = false;
    this.brakeTicks = 0;
    this.aimTicks = 0;
    this.aimMinTicks = AIM_MIN_TICKS;
    this.aimMaxTicks = AIM_MAX_TICKS;
    this.weaponSelectedForAim = false;
    this.firePulseSent = false;
    this.chargeReleased = false;
    this.shotgunSecondShotPrepared = false;
    this.lastCritterFireHeld = false;

    const active = engine.getActiveUnit();
    this.plannedTurnKey = `${engine.turnCount}:${engine.activeUnitId ?? ''}`;

    if (!active || !active.alive) {
      this.stage = 'FIRING';
      this.chosenPlan = {
        weaponId: 'bazooka',
        targetUnitId: null,
        aimYaw: 0,
        aimPitch: 0,
        power: 0.5,
        fuseSeconds: WEAPONS.grenade.defaultFuse,
        skip: true,
      };
      return;
    }

    this.rng = createRng(`${engine.config.seed}:cpu:${engine.turnCount}:${active.id}`);

    // If entering mid-turn during an active SMG burst, hold steady without re-thinking
    if (engine.phase === 'ACTING' && engine.activeTool?.kind === 'smg') {
      this.stage = 'FIRING';
      return;
    }

    // If entering mid-turn during live critter control (Woolly Ram / Winged Hussar), hold FIRING without re-thinking
    if (engine.phase === 'ACTING' && engine.activeTool?.kind === 'critter_control') {
      this.stage = 'FIRING';
      return;
    }

    // If entering mid-turn on Shotgun Shot 2, jump straight to quick shotgun re-aim
    if (
      engine.phase === 'ACTING' &&
      engine.selectedWeapon === 'shotgun' &&
      engine.shotgunShotsLeft === 1
    ) {
      this.prepareShotgunSecondShot(engine, active);
      return;
    }

    this.startThinking(engine, active);
  }

  private startThinking(engine: MatchEngine, active: UnitState): void {
    const fortSnapshot = engine.forts;
    this.cachedFortBuildings = fortSnapshot ? fortSnapshot.buildings : undefined;
    this.topTargets = this.scoreEnemies(engine, active);
    this.topBuildings = fortSnapshot
      ? this.collectVisibleEnemyBuildings(engine, active, fortSnapshot)
      : [];
    this.candidateQueue = [];
    this.queueCursor = 0;
    this.thinkTicks = 0;
    this.bestCandidate = null;
    this.bestScore = -Infinity;
    this.bestOffensiveCandidate = null;
    this.bestOffensiveScore = -Infinity;
    this.chosenPlan = null;

    if (this.topTargets.length === 0 && this.topBuildings.length === 0) {
      if (this.canUseDefensiveFreeze(engine, active)) {
        this.candidateQueue = [
          {
            weaponId: 'freeze',
            targetUnitId: '',
            aimYaw: active.aimYaw,
            aimPitch: active.aimPitch,
            power: 0,
            fuseSeconds: 0,
            preScored: DEFENSIVE_FREEZE_SCORE,
          },
        ];
        this.stage = 'THINKING';
        return;
      }

      // Read the real match: the CPU still scouts when it sees no one.
      const anyEnemyAlive = engineOf(engine).units.some(
        (u) =>
          u.alive &&
          u.teamIndex !== active.teamIndex &&
          !(u.frozen && engine.fog.isUnitVisibleToTeam(active.teamIndex, u)),
      );
      if (
        engine.fog.enabled &&
        anyEnemyAlive &&
        engine.teams[active.teamIndex].ammo.radar > 0 &&
        engine.radarScan === null
      ) {
        this.candidateQueue = [
          {
            weaponId: 'radar',
            targetUnitId: '',
            aimYaw: active.aimYaw,
            aimPitch: active.aimPitch,
            power: 0,
            fuseSeconds: 0,
            preScored: DEFENSIVE_FREEZE_SCORE,
          },
        ];
        this.stage = 'THINKING';
        return;
      }
      const gunStep = engine.teams[active.teamIndex].gunStep;
      if (engine.fog.enabled && anyEnemyAlive && gunStep !== undefined) {
        this.searchForEnemy(engine, active, GUN_LADDER[gunStep]);
        return;
      }
      if (engine.fog.enabled && anyEnemyAlive) {
        const scoutPlan = this.buildFogScoutPlan(engine, active);
        if (scoutPlan) {
          this.chosenPlan = scoutPlan;
          this.enterAimingStage(AIM_MIN_TICKS, AIM_MAX_TICKS);
          return;
        }
      }

      this.stage = 'FIRING';
      this.chosenPlan = {
        weaponId: 'bazooka',
        targetUnitId: null,
        aimYaw: active.aimYaw,
        aimPitch: active.aimPitch,
        power: 0.5,
        fuseSeconds: WEAPONS.grenade.defaultFuse,
        skip: true,
      };
      return;
    }

    this.candidateQueue = this.buildCandidateQueue(
      engine,
      active,
      this.topTargets,
      this.topBuildings,
    );
    this.stage = 'THINKING';
  }

  tick(engine: MatchEngine): CpuCommand {
    engine = cpuViewOf(engine, engine.activeTeamIndex);
    // Live critter control (Woolly Ram / Winged Hussar): steer & remote-detonate without re-thinking
    if (engine.phase === 'ACTING' && engine.activeTool?.kind === 'critter_control') {
      return this.tickCritterControl(engine);
    }
    this.lastCritterFireHeld = false;

    // Computer players never dive, but can take over a ball whose player did.
    const diver = engine.getActiveUnit();
    if (diver?.alive && isSubmerged(diver, engine.waterLevel) && (engine.phase === 'ACTING' || engine.phase === 'RETREAT')) {
      this.plannedTurnKey = ''; // think afresh once ashore
      return this.wadeAshore(engine, diver);
    }

    // Mid-SMG burst: hold steady with downward recoil counter without resetting stage or pressing fire
    if (engine.phase === 'ACTING' && engine.activeTool?.kind === 'smg') {
      const active = engine.getActiveUnit();
      let pitchCounter = SMG_RECOIL_COUNTER_PITCH;
      if (active && this.chosenPlan) {
        const pitchError = this.chosenPlan.aimPitch - active.aimPitch;
        if (pitchError < SMG_RECOIL_COUNTER_PITCH) {
          pitchCounter = clamp(pitchError * 0.35, -0.018, SMG_RECOIL_COUNTER_PITCH);
        }
      }
      return {
        moveX: 0,
        moveZ: 0,
        jump: false,
        aimDeltaYaw: 0,
        aimDeltaPitch: pitchCounter,
        fireHeld: false,
      };
    }

    if (engine.phase === 'RETREAT') {
      return this.computeRetreatCommand(engine);
    }

    if (engine.phase !== 'ACTING') {
      return makeIdleCommand();
    }

    const active = engine.getActiveUnit();
    if (!active || !active.alive) {
      return makeIdleCommand();
    }

    // Handle Shotgun Shot 2 transition after RESOLVING returns to ACTING
    if (
      engine.selectedWeapon === 'shotgun' &&
      engine.shotgunShotsLeft === 1 &&
      !this.shotgunSecondShotPrepared
    ) {
      this.prepareShotgunSecondShot(engine, active);
    }

    // Forts Mode pre-attack free action (single-attempt per turn, zero wasted think delay)
    const fortTurnKey = `${engine.turnCount}:${engine.activeTeamIndex}:${engine.activeUnitId ?? ''}`;
    if (
      engine.activeTool === null &&
      !engine.isCharging &&
      !(engine.selectedWeapon === 'shotgun' && engine.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn) &&
      this.attemptedFortActionTurnKey !== fortTurnKey
    ) {
      this.attemptedFortActionTurnKey = fortTurnKey;
      const forts = engine.forts;
      if (forts !== null && !forts.fortActionUsedThisTurn) {
        const fortAction = this.decideFortAction(engine, active.teamIndex, forts);
        if (fortAction) {
          if (this.stage !== 'IDLE') {
            this.needsReplanAfterFortAction = true;
          }
          return { ...makeIdleCommand(), fortAction };
        }
      }
    }

    // Auto-initialize if a new turn started without explicit resetForTurn
    const turnKey = `${engine.turnCount}:${engine.activeUnitId ?? ''}`;
    if (this.stage === 'IDLE' || this.plannedTurnKey !== turnKey) {
      this.resetForTurn(engine);
    } else if (this.needsReplanAfterFortAction) {
      this.needsReplanAfterFortAction = false;
      this.startThinking(engine, active);
    }

    // Detect completed free-action buff (Overcharge / Lunar Boots) and re-plan attack in the same turn
    if (
      this.chosenPlan &&
      ((this.chosenPlan.weaponId === 'double_damage' && engine.doubleDamageUsedThisTurn) ||
        (this.chosenPlan.weaponId === 'low_gravity' && engine.lowGravityUsedThisTurn) ||
        (this.chosenPlan.weaponId === 'radar' && engine.radarScan !== null))
    ) {
      this.chosenPlan = null;
      this.firePulseSent = false;
      this.chargeReleased = false;
      this.startThinking(engine, active);
      return makeIdleCommand();
    }

    switch (this.stage) {
      case 'THINKING':
        return this.tickThinking(engine, active);
      case 'MOVING':
        return this.tickMoving(engine, active);
      case 'AIMING':
        return this.tickAiming(engine, active);
      case 'FIRING':
        return this.tickFiring(engine, active);
      case 'IDLE':
        return makeIdleCommand();
    }
  }

  private canUseDefensiveFreeze(engine: MatchEngine, active: UnitState): boolean {
    const team = engine.teams[active.teamIndex];
    if (!team || team.ammo.freeze <= 0 || active.frozen) {
      return false;
    }
    let aliveAllies = 0;
    let aliveEnemies = 0;
    for (const u of engineOf(engine).units) {
      if (!u.alive) continue;
      if (u.teamIndex === active.teamIndex) {
        aliveAllies++;
      } else {
        aliveEnemies++;
      }
    }
    if (aliveEnemies === 0) return false;
    return active.hp <= DEFENSIVE_FREEZE_HP_MAX || aliveEnemies > aliveAllies;
  }

  /**
   * Forts Mode pre-attack builder/upgrade/repair heuristic (deterministic, Fog-compliant).
   */
  private decideFortAction(
    engine: MatchEngine,
    teamIndex: number,
    forts: FortStateView,
  ): FortActionCommand | null {
    const slotMap = new Map<string, FortSlotState>();
    for (const s of forts.slots) {
      slotMap.set(s.id, s);
    }

    const ownAliveBuildings = forts.buildings.filter((b) => b.alive && b.teamIndex === teamIndex);
    const ownKeep = ownAliveBuildings.find((b) => b.kind === 'keep') ?? null;
    if (!ownKeep) return null;

    const repairCooldown = forts.repairCooldownByTeam[teamIndex] ?? 0;
    const canRepair = !engine.suddenDeathActive && repairCooldown === 0;

    // 1. Repair Keep if alive, hp / maxHp < 0.65, pre-Sudden Death, and off cooldown
    if (
      canRepair &&
      ownKeep.maxHp > 0 &&
      ownKeep.hp / ownKeep.maxHp < FORT_KEEP_REPAIR_THRESHOLD
    ) {
      return { action: 'repair', buildingId: ownKeep.id };
    }

    const activeNormalCount = ownAliveBuildings.filter(
      (b) => b.kind !== 'keep' && b.kind !== 'bridge',
    ).length;
    const activeBridgeCount = ownAliveBuildings.filter((b) => b.kind === 'bridge').length;
    const connectedNonKeepCount = ownAliveBuildings.filter(
      (b) => b.kind !== 'keep' && !b.isolated,
    ).length;
    const hasWonder = ownAliveBuildings.some((b) => b.kind === 'wonder');

    const mapCenterX = engine.grid.sizeX * 0.5;
    const mapCenterZ = engine.grid.sizeZ * 0.5;

    const isSlotOpenAndBuildable = (
      slot: FortSlotState,
      kind: ConstructibleFortKind,
    ): boolean => {
      if (
        slot.isKeep ||
        slot.destroyed ||
        slot.buildingId !== null ||
        slot.ruinCooldown > 0 ||
        !slot.connectedTeams.includes(teamIndex)
      ) {
        return false;
      }
      const bridgeTargetSlot =
        kind === 'bridge' && slot.bridgeTargetSlotId
          ? (slotMap.get(slot.bridgeTargetSlotId) ?? null)
          : null;
      if (kind === 'bridge' && !bridgeTargetSlot) return false;
      const def = FORT_BUILDING_DEFS[kind];
      if (!measurePadSupport(engine.grid, slot, engine.waterLevel, def.footprintHalfXZ).buildable) {
        return false;
      }
      return isSlotClearForFortAction(engine, slot, kind, 1, teamIndex, bridgeTargetSlot);
    };

    const pickSlot = (
      candidates: FortSlotState[],
      scoreFn: (s: FortSlotState) => number,
    ): FortSlotState | null => {
      if (candidates.length === 0) return null;
      let best = candidates[0];
      let bestVal = scoreFn(best);
      for (let i = 1; i < candidates.length; i++) {
        const s = candidates[i];
        const val = scoreFn(s);
        if (val > bestVal || (val === bestVal && s.id < best.id)) {
          best = s;
          bestVal = val;
        }
      }
      return best;
    };

    const getNormalBuildableSlots = (
      kind: Exclude<ConstructibleFortKind, 'bridge'>,
      excludeBridgehead: boolean,
    ): FortSlotState[] => {
      const nonBridge = forts.slots.filter(
        (s) => !s.bridgeTargetSlotId && isSlotOpenAndBuildable(s, kind),
      );
      if (excludeBridgehead || nonBridge.length > 0) {
        return nonBridge;
      }
      return forts.slots.filter((s) => isSlotOpenAndBuildable(s, kind));
    };

    // 2. Build Wonder: no alive Wonder, >= 2 connected non-Keep buildings, closest inner non-bridgehead slot to Keep
    if (
      !hasWonder &&
      activeNormalCount < FORT_BUILDING_CAP &&
      connectedNonKeepCount >= FORT_WONDER_MIN_BUILDINGS
    ) {
      const wonderSlots = getNormalBuildableSlots('wonder', true);
      const bestWonderSlot = pickSlot(
        wonderSlots,
        (s) => -Math.hypot(s.x - ownKeep.pos.x, s.z - ownKeep.pos.z),
      );
      if (bestWonderSlot) {
        return { action: 'build', slotId: bestWonderSlot.id, building: 'wonder' };
      }
    }

    // 3. Build Watchtower early when Fog enabled and 0 Watchtowers
    const watchtowerCount = ownAliveBuildings.filter((b) => b.kind === 'watchtower').length;
    if (engine.fog.enabled && watchtowerCount === 0 && activeNormalCount < FORT_BUILDING_CAP) {
      const allWatchSlots = getNormalBuildableSlots('watchtower', false);
      const homeSlots = allWatchSlots.filter((s) => s.ownerTeamIndex === teamIndex);
      const pool = homeSlots.length > 0 ? homeSlots : allWatchSlots;
      // Prefer flank/front slot closer to map center for broader forward Fog sightline
      const bestTowerSlot = pickSlot(
        pool,
        (s) => -Math.hypot(s.x - mapCenterX, s.z - mapCenterZ),
      );
      if (bestTowerSlot) {
        return { action: 'build', slotId: bestTowerSlot.id, building: 'watchtower' };
      }
    }

    // 4. Build Core Siege Infrastructure (sequential fallthrough; Fort Bridge has its own cap)
    const depotCount = ownAliveBuildings.filter((b) => b.kind === 'depot').length;
    const turretCount = ownAliveBuildings.filter((b) => b.kind === 'turret').length;
    const bunkerCount = ownAliveBuildings.filter((b) => b.kind === 'bunker').length;

    if (activeNormalCount < FORT_BUILDING_CAP && depotCount === 0) {
      const depotSlots = getNormalBuildableSlots('depot', false);
      const bestDepotSlot = pickSlot(
        depotSlots,
        (s) => -Math.hypot(s.x - ownKeep.pos.x, s.z - ownKeep.pos.z),
      );
      if (bestDepotSlot) {
        return { action: 'build', slotId: bestDepotSlot.id, building: 'depot' };
      }
    }

    if (activeNormalCount < FORT_BUILDING_CAP && turretCount === 0) {
      const turretSlots = getNormalBuildableSlots('turret', false);
      const bestTurretSlot = pickSlot(
        turretSlots,
        (s) => -Math.hypot(s.x - mapCenterX, s.z - mapCenterZ),
      );
      if (bestTurretSlot) {
        return { action: 'build', slotId: bestTurretSlot.id, building: 'turret' };
      }
    }

    // Fort Bridge cap (FORT_BRIDGE_CAP) is independent of FORT_BUILDING_CAP
    if (activeBridgeCount < FORT_BRIDGE_CAP) {
      const bridgeSlots = forts.slots.filter((s) => {
        if (!s.bridgeTargetSlotId) return false;
        const target = slotMap.get(s.bridgeTargetSlotId);
        if (!target) return false;
        if (target.connectedTeams.includes(teamIndex)) return false;
        return isSlotOpenAndBuildable(s, 'bridge');
      });
      const bestBridgeSlot = pickSlot(
        bridgeSlots,
        (s) => -Math.hypot(s.x - mapCenterX, s.z - mapCenterZ),
      );
      if (bestBridgeSlot) {
        return { action: 'build', slotId: bestBridgeSlot.id, building: 'bridge' };
      }
    }

    if (activeNormalCount < FORT_BUILDING_CAP) {
      if (bunkerCount === 0) {
        const bunkerSlots = getNormalBuildableSlots('bunker', false);
        const ownUnits = engine.units.filter((u) => u.alive && u.teamIndex === teamIndex);
        const bestBunkerSlot = pickSlot(bunkerSlots, (s) => {
          if (ownUnits.length === 0) {
            return -Math.hypot(s.x - ownKeep.pos.x, s.z - ownKeep.pos.z);
          }
          let sumDist = 0;
          for (const u of ownUnits) {
            sumDist += Math.hypot(s.x - u.pos.x, s.z - u.pos.z);
          }
          return -(sumDist / ownUnits.length);
        });
        if (bestBunkerSlot) {
          return { action: 'build', slotId: bestBunkerSlot.id, building: 'bunker' };
        }
      }

      // Alternate turret / depot / watchtower on remaining open connected slots
      const countByKind: Record<'turret' | 'depot' | 'watchtower', number> = {
        turret: turretCount,
        depot: depotCount,
        watchtower: watchtowerCount,
      };
      const orderedKinds = [...FORT_ALTERNATE_KINDS].sort((a, b) => {
        const ca = countByKind[a as 'turret' | 'depot' | 'watchtower'];
        const cb = countByKind[b as 'turret' | 'depot' | 'watchtower'];
        return ca - cb;
      });
      for (const kind of orderedKinds) {
        const slots = getNormalBuildableSlots(
          kind as Exclude<ConstructibleFortKind, 'bridge'>,
          false,
        );
        const chosen = pickSlot(slots, (s) =>
          kind === 'depot'
            ? -Math.hypot(s.x - ownKeep.pos.x, s.z - ownKeep.pos.z)
            : -Math.hypot(s.x - mapCenterX, s.z - mapCenterZ),
        );
        if (chosen) {
          return { action: 'build', slotId: chosen.id, building: kind };
        }
      }
    }

    // 5. Upgrade Lv.1 -> Lv.2: highest-value alive connected Lv.1 upgradable building
    //    (priority: turret -> depot -> watchtower -> bunker)
    const upgradable = ownAliveBuildings.filter((b) => {
      if (b.isolated || b.level !== 1) return false;
      const def = FORT_BUILDING_DEFS[b.kind];
      if (!def || def.maxLevel !== 2) return false;
      const slot = slotMap.get(b.slotId);
      if (!slot) return false;
      return isSlotClearForFortAction(engine, slot, b.kind, 2, teamIndex, null);
    });
    if (upgradable.length > 0) {
      upgradable.sort((a, b) => {
        const pa = FORT_UPGRADE_PRIORITY.indexOf(a.kind);
        const pb = FORT_UPGRADE_PRIORITY.indexOf(b.kind);
        const ra = pa === -1 ? 99 : pa;
        const rb = pb === -1 ? 99 : pb;
        if (ra !== rb) return ra - rb;
        const hpRatioDiff = b.hp / Math.max(1, b.maxHp) - a.hp / Math.max(1, a.maxHp);
        if (Math.abs(hpRatioDiff) > 1e-6) return hpRatioDiff;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
      return { action: 'upgrade', buildingId: upgradable[0].id };
    }

    // 6. Fallback Repair: any damaged connected non-Keep building < 55% HP
    if (canRepair) {
      const damaged = ownAliveBuildings.filter(
        (b) =>
          b.kind !== 'keep' &&
          !b.isolated &&
          b.maxHp > 0 &&
          b.hp / b.maxHp < FORT_BUILDING_REPAIR_THRESHOLD &&
          (b.hp < b.maxHp || b.structureRatio < 0.99),
      );
      if (damaged.length > 0) {
        damaged.sort((a, b) => {
          const ratioDiff = a.hp / a.maxHp - b.hp / b.maxHp;
          if (Math.abs(ratioDiff) > 1e-6) return ratioDiff;
          const pa = FORT_REPAIR_PRIORITY.indexOf(a.kind);
          const pb = FORT_REPAIR_PRIORITY.indexOf(b.kind);
          if (pa !== pb) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        return { action: 'repair', buildingId: damaged[0].id };
      }
    }

    return null;
  }

  private collectVisibleEnemyBuildings(
    engine: MatchEngine,
    active: UnitState,
    forts: FortStateView,
  ): ScoredBuilding[] {
    const scored: ScoredBuilding[] = [];
    for (const b of forts.buildings) {
      if (!isEnemyBuildingVisibleToTeam(engine, active.teamIndex, b)) continue;
      const aimPoint = computeBuildingExteriorAimPoint(b, active.pos, engine.grid);
      const bonus = getSiegeTargetBonus(b);
      const dmgFrac = b.maxHp > 0 ? 1 - b.hp / b.maxHp : 0;
      const dist = distance3(active.pos, aimPoint);
      const priority = bonus + dmgFrac * 20 - dist * 0.15;
      scored.push({ building: b, aimPoint, priority, bonus });
    }
    scored.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.building.id < b.building.id ? -1 : a.building.id > b.building.id ? 1 : 0;
    });
    return scored.slice(0, 3);
  }

  /**
   * Wave 4 super weapon candidates (pre-scored). Strictly ammo-gated, throttled to one super per
   * team every 2 rounds, scored only against unfrozen enemies (and visible enemy Fort structures)
   * visible to the CPU team.
   */
  private buildSuperCandidates(engine: MatchEngine, active: UnitState): Candidate[] {
    const team = engine.teams[active.teamIndex];
    if (!team || !SUPER_WEAPON_IDS.some((id) => team.ammo[id] > 0)) return [];
    const lastRound = this.lastSuperRoundByTeam.get(active.teamIndex);
    if (lastRound !== undefined && engine.roundNumber - lastRound < SUPER_THROTTLE_ROUNDS) return [];

    const enemies = engine.units.filter(
      (u) =>
        u.alive &&
        !u.frozen &&
        u.teamIndex !== active.teamIndex &&
        (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)),
    );
    const enemyBuildings = this.topBuildings;
    if (enemies.length === 0 && enemyBuildings.length === 0) return [];
    const allies = engine.units.filter((u) => u.alive && u.teamIndex === active.teamIndex);

    const candidates: Candidate[] = [];
    const makeCandidate = (weaponId: WeaponId, preScored: number, superTarget?: Vec3): Candidate => ({
      weaponId,
      targetUnitId: enemies[0]?.id ?? '',
      aimYaw: active.aimYaw,
      aimPitch: active.aimPitch,
      power: 0,
      fuseSeconds: 0,
      superTarget,
      preScored,
    });

    // Placement supers: Obelisk, Orbital Laser, 500KG Bomb
    for (const spec of PLACEMENT_SUPERS) {
      if (team.ammo[spec.id] <= 0) continue;
      const best = this.findBestPlacementTarget(
        engine,
        active,
        spec,
        enemies,
        allies,
        enemyBuildings,
      );
      if (best) candidates.push(makeCandidate(spec.id, best.score, best.target));
    }

    // Fallout Surge: every ally safely above the new waterline
    if (team.ammo.nuke > 0 && enemies.length > 0) {
      const surgeLine = engine.waterLevel + NUKE_WATER_RISE;
      const alliesSafe = allies.every((u) => u.pos.y >= surgeLine + NUKE_ALLY_SAFE_MARGIN);
      let drowned = 0;
      let expected = 0;
      for (const e of enemies) {
        if (e.pos.y < surgeLine + NUKE_ENEMY_DROWN_MARGIN) {
          drowned++;
          expected += DROWN_EXPECTED_DAMAGE;
        } else {
          expected += Math.min(NUKE_RADIATION_DAMAGE, Math.max(0, e.hp - 1));
        }
      }
      if (
        alliesSafe &&
        (enemies.length >= 2 || drowned > 0) &&
        this.passesSuperValueGate(expected, enemies.length)
      ) {
        candidates.push(makeCandidate('nuke', FALLOUT_SURGE_SCORE));
      }
    }

    // Tectonic Tremor: enemies stand much closer to ledges / water than allies
    if (team.ammo.earthquake > 0 && enemies.length > 0 && this.passesSuperValueGate(0, enemies.length)) {
      const unfrozenAllies = allies.filter((u) => !u.frozen);
      const mean = (units: UnitState[]): number =>
        units.length === 0
          ? TREMOR_EDGE_MAX_DIST
          : units.reduce((sum, u) => sum + getEdgeProximity(engine, u.pos), 0) / units.length;
      if (mean(enemies) <= mean(unfrozenAllies) - TREMOR_EDGE_ADVANTAGE) {
        candidates.push(makeCandidate('earthquake', TREMOR_SCORE));
      }
    }

    // Meteor Barrage: island-wide, only when not outnumbering the enemy
    if (team.ammo.meteor_barrage > 0 && enemies.length >= 2 && allies.length <= enemies.length) {
      candidates.push(makeCandidate('meteor_barrage', METEOR_BARRAGE_SCORE));
    }

    return candidates;
  }

  private passesSuperValueGate(expectedDamage: number, targetsHit: number): boolean {
    return expectedDamage >= SUPER_MIN_EXPECTED_DAMAGE || targetsHit >= SUPER_MIN_TARGETS_HIT;
  }

  /** Best safe target (a visible enemy, pairwise midpoint, cluster centroid, or visible Fort building) for a placement super. */
  private findBestPlacementTarget(
    engine: MatchEngine,
    active: UnitState,
    spec: PlacementSuperSpec,
    enemies: UnitState[],
    allies: UnitState[],
    enemyBuildings: readonly ScoredBuilding[] = [],
  ): { target: Vec3; score: number } | null {
    const distTo = (target: Vec3, unit: UnitState): number =>
      spec.horizontal ? horizontalDistance(target, unit.pos) : distanceToUnitCapsule(target, unit);
    const safetyDistTo = (target: Vec3, unit: UnitState): number =>
      spec.horizontalSafety ? horizontalDistance(target, unit.pos) : distanceToUnitCapsule(target, unit);

    const rawTargets: Vec3[] = [];
    const clusterRadius = spec.damageRadius * 2;
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      rawTargets.push({ ...enemy.pos });

      // Pairwise midpoints catch enemy pairs spaced between R and 2R apart.
      for (let j = i + 1; j < enemies.length; j++) {
        const other = enemies[j];
        if (distTo(enemy.pos, other) <= clusterRadius) {
          rawTargets.push({
            x: (enemy.pos.x + other.pos.x) * 0.5,
            y: (enemy.pos.y + other.pos.y) * 0.5,
            z: (enemy.pos.z + other.pos.z) * 0.5,
          });
        }
      }

      // Multi-enemy cluster centroid within 2R (pairs are already covered above).
      const cluster = enemies.filter((e) => distTo(enemy.pos, e) <= clusterRadius);
      if (cluster.length >= 3) {
        const n = cluster.length;
        rawTargets.push({
          x: cluster.reduce((s, e) => s + e.pos.x, 0) / n,
          y: cluster.reduce((s, e) => s + e.pos.y, 0) / n,
          z: cluster.reduce((s, e) => s + e.pos.z, 0) / n,
        });
      }
    }

    for (const sb of enemyBuildings) {
      rawTargets.push({ ...sb.aimPoint });
    }

    const fortBuildings = this.cachedFortBuildings;
    const buildingEffectiveRadius = Math.max(0.01, WEAPONS[spec.id].blastRadius * FORT_EXPLOSION_REACH_MULT);

    let best: { target: Vec3; score: number; expected: number } | null = null;
    for (const raw of rawTargets) {
      // Reject water/void columns and snap Y to the real impact surface before safety and damage checks.
      const surfY = engine.grid.getSurfaceY(raw.x, raw.z);
      if (surfY < engine.waterLevel) continue;
      const target: Vec3 = { x: raw.x, y: surfY + 1, z: raw.z };

      const selfDist = spec.horizontalSafety
        ? horizontalDistance(active.pos, target)
        : distance3(active.pos, target);
      if (selfDist <= spec.selfMinDist) continue;
      if (allies.some((ally) => safetyDistTo(target, ally) <= spec.damageRadius)) continue;

      // Avoid blasting own Keep/Wonder/buildings with friendly super strikes
      if (fortBuildings && fortBuildings.length > 0) {
        const hitsFriendlyBuilding = fortBuildings.some(
          (b) =>
            b.alive &&
            b.teamIndex === active.teamIndex &&
            (spec.horizontalSafety
              ? horizontalDistancePointToFortBounds(target, b.bounds)
              : distancePointToFortBounds(target, b.bounds)) <= buildingEffectiveRadius,
        );
        if (hitsFriendlyBuilding) continue;
      }

      let hits = 0;
      let expected = 0;
      let siegeBonus = 0;
      for (const enemy of enemies) {
        const d = distTo(target, enemy);
        if (d > spec.damageRadius) continue;
        hits++;
        expected += spec.expectedDamage(Math.max(0, d), spec.damageRadius);
      }
      for (const sb of enemyBuildings) {
        const d = distancePointToFortBounds(target, sb.building.bounds);
        if (d >= buildingEffectiveRadius) continue;
        const falloff = 1 - d / buildingEffectiveRadius;
        hits++;
        expected +=
          spec.expectedDamage(Math.max(0, d), buildingEffectiveRadius) *
          FORT_SIEGE_DAMAGE_MULT *
          FORT_BUILDING_DAMAGE_WEIGHT;
        siegeBonus = Math.max(siegeBonus, sb.bonus * falloff);
      }

      if (hits === 0 || !this.passesSuperValueGate(expected + siegeBonus * 0.5, hits)) continue;

      const score =
        spec.baseScore +
        Math.min(SUPER_EXTRA_ENEMY_BONUS_CAP, SUPER_EXTRA_ENEMY_BONUS * (hits - 1)) +
        siegeBonus * 0.4;
      if (!best || score > best.score || (score === best.score && expected > best.expected)) {
        best = { target, score, expected };
      }
    }
    return best ? { target: best.target, score: best.score } : null;
  }

  private scoreEnemies(engine: MatchEngine, active: UnitState): ScoredEnemy[] {
    const scored: ScoredEnemy[] = [];

    for (const enemy of engine.units) {
      if (!enemy.alive || enemy.frozen || enemy.teamIndex === active.teamIndex) continue;
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, enemy)) {
        continue;
      }

      let priority = 50 + (150 - enemy.hp) * 0.4;

      if (hasCliffOrWaterNear(engine, enemy.pos, 5)) {
        priority += 25;
      }

      for (const other of engine.units) {
        if (!other.alive || other.frozen || other.id === enemy.id) continue;
        const dist = distance3(enemy.pos, other.pos);
        if (dist <= 6) {
          if (other.teamIndex !== active.teamIndex) {
            if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, other)) {
              continue;
            }
            priority += 20;
          } else {
            priority -= 35;
          }
        }
      }

      scored.push({ unit: enemy, priority });
    }

    scored.sort((a, b) => b.priority - a.priority);
    return scored.slice(0, 3);
  }

  private buildCandidateQueue(
    engine: MatchEngine,
    active: UnitState,
    targets: ScoredEnemy[],
    buildings: readonly ScoredBuilding[] = [],
  ): Candidate[] {
    const team = engine.teams[active.teamIndex];
    const tactical: Candidate[] = [];
    const specialBallistic: Candidate[] = [];
    const siegeBallistic: Candidate[] = [];
    const ballistic: Candidate[] = [];

    // 0. Wave 3 tactical utilities & free-action buffs (Overcharge, Lunar Boots, defensive Permafrost Shell)
    if (team) {
      let unfrozenVisibleCount = 0;
      let anyEnemyHighHp = false;
      let nearestUnfrozenDist = Infinity;
      for (const u of engine.units) {
        if (!u.alive || u.frozen || u.teamIndex === active.teamIndex) continue;
        if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) {
          continue;
        }
        unfrozenVisibleCount++;
        if (u.hp >= OVERCHARGE_ENEMY_HP_MIN) {
          anyEnemyHighHp = true;
        }
        const d = distance3(active.pos, u.pos);
        if (d < nearestUnfrozenDist) {
          nearestUnfrozenDist = d;
        }
      }

      const hasHighValueSiegeTarget = buildings.some(
        (sb) => sb.building.kind === 'wonder' || sb.building.kind === 'keep',
      );
      if (buildings.length > 0) {
        for (const sb of buildings) {
          const d = distance3(active.pos, sb.aimPoint);
          if (d < nearestUnfrozenDist) {
            nearestUnfrozenDist = d;
          }
        }
      }

      if (
        !engine.doubleDamageUsedThisTurn &&
        team.ammo.double_damage > 0 &&
        engine.damageMultiplier <= 1 &&
        (unfrozenVisibleCount > 0 || hasHighValueSiegeTarget) &&
        (anyEnemyHighHp || unfrozenVisibleCount >= 2 || hasHighValueSiegeTarget) &&
        hasUsableOffensiveWeapon(team.ammo)
      ) {
        tactical.push({
          weaponId: 'double_damage',
          targetUnitId: targets[0]?.unit.id ?? '',
          aimYaw: active.aimYaw,
          aimPitch: active.aimPitch,
          power: 0,
          fuseSeconds: 0,
          preScored: OVERCHARGE_SCORE,
        });
      }

      if (
        !engine.lowGravityUsedThisTurn &&
        team.ammo.low_gravity > 0 &&
        !engine.lowGravityActive &&
        (unfrozenVisibleCount > 0 || buildings.length > 0) &&
        nearestUnfrozenDist >= LOW_GRAVITY_MIN_TARGET_DIST &&
        (team.ammo.bazooka > 0 || team.ammo.grenade > 0) &&
        team.ammo.sniper === 0 &&
        team.ammo.mortar === 0 &&
        team.ammo.airstrike === 0 &&
        team.ammo.napalm_strike === 0 &&
        team.ammo.falcon === 0 &&
        team.ammo.homing === 0 &&
        !hasRoofOverhead(engine.grid, active.pos)
      ) {
        tactical.push({
          weaponId: 'low_gravity',
          targetUnitId: targets[0]?.unit.id ?? '',
          aimYaw: active.aimYaw,
          aimPitch: active.aimPitch,
          power: 0,
          fuseSeconds: 0,
          preScored: LOW_GRAVITY_SCORE,
        });
      }

      if (this.canUseDefensiveFreeze(engine, active)) {
        tactical.push({
          weaponId: 'freeze',
          targetUnitId: '',
          aimYaw: active.aimYaw,
          aimPitch: active.aimPitch,
          power: 0,
          fuseSeconds: 0,
          preScored: DEFENSIVE_FREEZE_SCORE,
        });
      }

      tactical.push(...this.buildSuperCandidates(engine, active));
    }

    for (let ti = 0; ti < targets.length; ti++) {
      const enemy = targets[ti].unit;
      const dx = enemy.pos.x - active.pos.x;
      const dy = enemy.pos.y - active.pos.y;
      const dz = enemy.pos.z - active.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      const horizDist = Math.hypot(dx, dz);
      const directYaw = Math.atan2(dx, dz);
      const directPitch = clamp(
        Math.atan2(dy, Math.max(0.05, horizDist)),
        aimPitchMinFor(engine.grid.strip),
        AIM_PITCH_MAX,
      );

      // 1. Point-blank: Wave 1 Melee (Battle Axe, Poke, Uppercut), Baseball Bat & Dynamite
      if (dist <= WAVE1_MELEE_MAX_DIST && Math.abs(dy) <= WAVE1_MELEE_MAX_DY) {
        if (team && team.ammo.battle_axe > 0) {
          const axeScore = this.scoreBattleAxeCandidate(engine, active, directYaw);
          if (axeScore > 0) {
            tactical.push({
              weaponId: 'battle_axe',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: 0,
              preScored: axeScore,
            });
          }
        }

        if (team && team.ammo.poke > 0 && dist <= POKE_RANGE) {
          const pokeScore = this.scorePokeCandidate(engine, active, directYaw);
          if (pokeScore > 0) {
            tactical.push({
              weaponId: 'poke',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: 0,
              preScored: pokeScore,
            });
          }
        }

        if (
          team &&
          team.ammo.uppercut > 0 &&
          horizDist <= UPPERCUT_RANGE_HORIZ &&
          dy >= UPPERCUT_DY_MIN &&
          dy <= UPPERCUT_DY_MAX
        ) {
          const uppercutScore = this.scoreUppercutCandidate(engine, active, directYaw);
          if (uppercutScore > 0) {
            tactical.push({
              weaponId: 'uppercut',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: 0,
              preScored: uppercutScore,
            });
          }
        }
      }

      if (dist < POINT_BLANK_DIST) {
        if (team && team.ammo.bat > 0) {
          const batScore = this.scoreBatCandidate(engine, active, directYaw, directPitch);
          if (batScore > 0) {
            tactical.push({
              weaponId: 'bat',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: directPitch,
              power: 0,
              fuseSeconds: 0,
              preScored: batScore,
            });
          }
        }

        if (team && team.ammo.dynamite > 0 && hasSafeRetreatPath(engine, active.pos)) {
          const dynImpact = scoreExplosionImpact(
            engine,
            active,
            active.pos,
            WEAPONS.dynamite.blastRadius,
            WEAPONS.dynamite.maxDamage,
            true,
            'dynamite',
            this.cachedFortBuildings,
          );
          const dynScore = dynImpact.score - 4;
          if (dynScore > 0) {
            tactical.push({
              weaponId: 'dynamite',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: WEAPONS.dynamite.defaultFuse,
              preScored: dynScore,
            });
          }
        }
      }

      // 2. Clear line-of-sight: Shotgun, SMG & Sniper Rifle
      let hasClearLos = false;
      if (team && team.ammo.shotgun > 0 && dist < SHOTGUN_LOS_DIST && dist > 0.2) {
        const shotgunCand = this.evaluateShotgunCandidate(engine, active, enemy);
        if (shotgunCand) {
          hasClearLos = true;
          tactical.push(shotgunCand);
        }
      }

      if (team && team.ammo.smg > 0 && dist <= SMG_LOS_DIST && dist > 0.2) {
        const smgCand = this.evaluateSmgCandidate(engine, active, enemy);
        if (smgCand) {
          hasClearLos = true;
          tactical.push(smgCand);
        }
      }

      // in gun game it may be all you hold, so it serves close up too
      const sniperMin = team?.gunStep !== undefined ? 3 : SNIPER_MIN_DIST;
      if (team && team.ammo.sniper > 0 && dist >= sniperMin && dist <= SNIPER_MAX_DIST) {
        const sniperCand = this.evaluateSniperCandidate(engine, active, enemy);
        if (sniperCand) {
          hasClearLos = true;
          tactical.push(sniperCand);
        }
      }

      // 2b. A diver: Torpedo and Depth Charge. Homing Missile, Falcon and Hussar would only sink.
      const diving = isSubmerged(enemy, engine.waterLevel);
      if (team && diving) {
        const shot = { targetUnitId: enemy.id, aimYaw: directYaw, fuseSeconds: 0 };
        if (team.ammo.torpedo > 0) {
          for (let deg = -80; deg <= 40; deg += 5) {
            const aimPitch = deg * DEG_TO_RAD;
            if (aimPitch < aimPitchMinFor(engine.grid.strip)) continue;
            specialBallistic.push({ ...shot, weaponId: 'torpedo', aimPitch, power: 1 });
          }
        }
        if (team.ammo.depth_charge > 0) {
          for (const deg of [0, 25, 45, 65]) {
            const aimPitch = deg * DEG_TO_RAD;
            const power = depthChargePower(engine, active, enemy, aimPitch);
            if (power !== null) specialBallistic.push({ ...shot, weaponId: 'depth_charge', aimPitch, power });
          }
        }
      }

      // 3. Covered target with clear sky: Homing Missile
      if (
        team &&
        !diving &&
        team.ammo.homing > 0 &&
        !hasClearLos &&
        !hasRoofOverhead(engine.grid, active.pos) &&
        !hasRoofOverhead(engine.grid, enemy.pos) &&
        !isHomingLaunchBlocked(engine, active, directYaw)
      ) {
        const homingImpact = scoreExplosionImpact(
          engine,
          active,
          enemy.pos,
          WEAPONS.homing.blastRadius,
          WEAPONS.homing.maxDamage,
          false,
          'homing',
          this.cachedFortBuildings,
        );
        const homingScore = homingImpact.score - HOMING_AMMO_PENALTY;
        if (homingImpact.enemyDamage > 0 && homingScore > 0) {
          tactical.push({
            weaponId: 'homing',
            targetUnitId: enemy.id,
            aimYaw: directYaw,
            aimPitch: HOMING_LAUNCH_PITCH_RAD,
            power: HOMING_LAUNCH_POWER,
            fuseSeconds: 0,
            homingTarget: { ...enemy.pos },
            preScored: homingScore,
          });
        }
      }

      // 3b. Carrier Falcon (ammo-gated, Fog-compliant, strong when terrain blocks straight-line LOS)
      const terrainLosBlocked = hasBlockedTerrainLos(engine, active, enemy);
      const attackerOpenSky = !hasRoofOverhead(engine.grid, active.pos);
      if (
        team &&
        !diving &&
        team.ammo.falcon > 0 &&
        dist >= FALCON_MIN_DIST &&
        attackerOpenSky &&
        !hasRoofOverhead(engine.grid, enemy.pos)
      ) {
        const launchOrigin: Vec3 = {
          x: active.pos.x,
          y: active.pos.y + 0.35,
          z: active.pos.z,
        };
        const climbDir = getAimDirection(directYaw, FALCON_CLIMB_PITCH_RAD);
        const horizDir: Vec3 = { x: Math.sin(directYaw), y: 0, z: Math.cos(directYaw) };
        const falconLaunchClear =
          !raycastVoxels(engine.grid, launchOrigin, horizDir, 2.2).hit &&
          !raycastVoxels(engine.grid, launchOrigin, climbDir, FALCON_CLIMB_CLEARANCE).hit;
        const falconImpact = falconLaunchClear
          ? scoreExplosionImpact(
              engine,
              active,
              enemy.pos,
              WEAPONS.falcon.blastRadius,
              WEAPONS.falcon.maxDamage,
              false,
              'falcon',
              this.cachedFortBuildings,
            )
          : null;
        if (falconImpact && falconImpact.enemyDamage > 0 && falconImpact.selfOrAllyPenalty <= 0) {
          const falconScore = terrainLosBlocked
            ? clamp(falconImpact.score - FALCON_AMMO_PENALTY, 0, 72)
            : clamp(falconImpact.score - 20, 0, 38);
          if (falconScore > 0) {
            tactical.push({
              weaponId: 'falcon',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: 0,
              homingTarget: { ...enemy.pos },
              preScored: falconScore,
            });
          }
        }
      }

      // 3c. Winged Hussar (ammo-gated, Fog-compliant, open sky + >= 3v forward clearance)
      if (
        team &&
        !diving &&
        team.ammo.hussar > 0 &&
        dist >= HUSSAR_MIN_DIST &&
        dist <= HUSSAR_MAX_DIST &&
        attackerOpenSky
      ) {
        const fwdOrigin: Vec3 = {
          x: active.pos.x,
          y: active.pos.y + 0.35,
          z: active.pos.z,
        };
        const fwdDir: Vec3 = { x: Math.sin(directYaw), y: 0, z: Math.cos(directYaw) };
        const fwdClear = !raycastVoxels(engine.grid, fwdOrigin, fwdDir, HUSSAR_FWD_CLEARANCE).hit;
        const launchSurfY = groundYAt(
          engine,
          active.pos.x + fwdDir.x * 2.0,
          active.pos.z + fwdDir.z * 2.0,
          getUnitFloorY(engine, active.pos) + PROBE_RISE,
        );
        if (fwdClear && launchSurfY > engine.waterLevel) {
          const hussarImpact = scoreExplosionImpact(
            engine,
            active,
            enemy.pos,
            WEAPONS.hussar.blastRadius,
            WEAPONS.hussar.maxDamage,
            false,
            'hussar',
            this.cachedFortBuildings,
          );
          if (hussarImpact.enemyDamage > 0 && hussarImpact.selfOrAllyPenalty <= 0) {
            let clusteredCount = 0;
            for (const u of engine.units) {
              if (!u.alive || u.frozen || u.teamIndex === active.teamIndex || u.id === enemy.id) continue;
              if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) {
                continue;
              }
              if (distance3(enemy.pos, u.pos) <= HUSSAR_CLUSTER_DIST) {
                clusteredCount++;
              }
            }
            const nearHazard = hasCliffOrWaterNear(engine, enemy.pos, 5);
            const hussarScore =
              terrainLosBlocked || clusteredCount > 0 || nearHazard
                ? clamp(
                    56 +
                      clusteredCount * 12 +
                      (nearHazard ? 6 : 0) +
                      (enemy.hp <= WEAPONS.hussar.maxDamage && enemy.hp >= 45 ? 5 : 0),
                    0,
                    75,
                  )
                : 41;
            tactical.push({
              weaponId: 'hussar',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: 0,
              preScored: hussarScore,
            });
          }
        }
      }

      // 3d. Ground Walkers: Woolly Ram, Babushka Walker, Bison Stampede (ammo-gated, water/wall-safe)
      if (
        team &&
        (team.ammo.ram > 0 || team.ammo.babushka > 0 || team.ammo.bison > 0) &&
        horizDist >= GROUND_CRITTER_MIN_DIST &&
        horizDist <= GROUND_CRITTER_MAX_DIST &&
        Math.abs(dy) <= GROUND_CRITTER_MAX_DY
      ) {
        const pathEval = evaluateGroundCritterPath(engine, active, enemy, horizDist);
        if (pathEval.valid) {
          const allyInCorridor = hasAllyOnCritterCorridor(engine, active, enemy, horizDist);

          if (team.ammo.ram > 0 && horizDist >= RAM_MIN_DIST) {
            const ramImpact = scoreExplosionImpact(
              engine,
              active,
              enemy.pos,
              WEAPONS.ram.blastRadius,
              WEAPONS.ram.maxDamage,
              false,
              'ram',
              this.cachedFortBuildings,
            );
            if (ramImpact.enemyDamage > 0 && ramImpact.selfOrAllyPenalty <= 0) {
              const distPenalty = Math.max(0, horizDist - 26) * 0.5;
              const ramScore = clamp(ramImpact.score * 0.56 - 4 - distPenalty, 0, 68);
              if (ramScore > 0) {
                tactical.push({
                  weaponId: 'ram',
                  targetUnitId: enemy.id,
                  aimYaw: directYaw,
                  aimPitch: 0,
                  power: 0,
                  fuseSeconds: 0,
                  preScored: ramScore,
                });
              }
            }
          }

          if (team.ammo.babushka > 0 && horizDist <= BABUSHKA_MAX_DIST && !allyInCorridor) {
            const babImpact = scoreExplosionImpact(
              engine,
              active,
              enemy.pos,
              WEAPONS.babushka.blastRadius,
              WEAPONS.babushka.maxDamage,
              false,
              'babushka',
              this.cachedFortBuildings,
            );
            if (babImpact.enemyDamage > 0 && babImpact.selfOrAllyPenalty <= 0) {
              const rangeBonus = horizDist <= 18 ? 3 : 0;
              const babScore = clamp(babImpact.score * 0.57 - 3 + rangeBonus, 0, 64);
              if (babScore > 0) {
                tactical.push({
                  weaponId: 'babushka',
                  targetUnitId: enemy.id,
                  aimYaw: directYaw,
                  aimPitch: 0,
                  power: 0,
                  fuseSeconds: 0,
                  preScored: babScore,
                });
              }
            }
          }

          if (
            team.ammo.bison > 0 &&
            horizDist >= BISON_MIN_DIST &&
            horizDist <= BISON_MAX_DIST &&
            pathEval.clearFront5v &&
            !allyInCorridor
          ) {
            const bisonImpact = scoreExplosionImpact(
              engine,
              active,
              enemy.pos,
              WEAPONS.bison.blastRadius,
              WEAPONS.bison.maxDamage,
              false,
              'bison',
              this.cachedFortBuildings,
            );
            if (bisonImpact.enemyDamage > 0 && bisonImpact.selfOrAllyPenalty <= 0) {
              const bisonScore = clamp(bisonImpact.score * 0.95 - 2, 0, 68);
              if (bisonScore > 0) {
                tactical.push({
                  weaponId: 'bison',
                  targetUnitId: enemy.id,
                  aimYaw: directYaw,
                  aimPitch: 0,
                  power: 0,
                  fuseSeconds: 0,
                  preScored: bisonScore,
                });
              }
            }
          }
        }
      }

      // 4. Covered or clustered: Airstrike
      if (team && team.ammo.airstrike > 0) {
        const nearbyEnemy = engine.units.find(
          (u) =>
            u.alive &&
            !u.frozen &&
            u.teamIndex !== active.teamIndex &&
            u.id !== enemy.id &&
            (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) &&
            distance3(enemy.pos, u.pos) <= 10,
        );
        const isCoveredOrClustered = Boolean(nearbyEnemy) || !hasClearLos || dist > 18;
        if (isCoveredOrClustered) {
          const targetCenter: Vec3 = nearbyEnemy
            ? {
                x: (enemy.pos.x + nearbyEnemy.pos.x) * 0.5,
                y: (enemy.pos.y + nearbyEnemy.pos.y) * 0.5,
                z: (enemy.pos.z + nearbyEnemy.pos.z) * 0.5,
              }
            : { ...enemy.pos };
          const sweepYaw = nearbyEnemy
            ? Math.atan2(nearbyEnemy.pos.x - enemy.pos.x, nearbyEnemy.pos.z - enemy.pos.z)
            : directYaw;

          // Compensate slightly for airstrike wind drift over ~1.9s drop
          const driftT = 1.9;
          const compTarget: Vec3 = {
            x: clamp(
              targetCenter.x - 0.5 * engine.wind.x * WEAPONS.airstrike.windFactor * driftT * driftT,
              4,
              engine.grid.sizeX - 4,
            ),
            y: targetCenter.y,
            z: clamp(
              targetCenter.z - 0.5 * engine.wind.z * WEAPONS.airstrike.windFactor * driftT * driftT,
              4,
              engine.grid.sizeZ - 4,
            ),
          };

          tactical.push({
            weaponId: 'airstrike',
            targetUnitId: enemy.id,
            aimYaw: directYaw,
            aimPitch: 0.2,
            power: 0,
            fuseSeconds: 0,
            airstrikeTarget: compTarget,
            airstrikeSweepYaw: sweepYaw,
          });
        }
      }

      // 4b. Clustered or un-roofed targets: Napalm Strike (wind-compensated)
      if (team && team.ammo.napalm_strike > 0 && !hasRoofOverhead(engine.grid, active.pos)) {
        const nearbyEnemy = engine.units.find(
          (u) =>
            u.alive &&
            !u.frozen &&
            u.teamIndex !== active.teamIndex &&
            u.id !== enemy.id &&
            (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) &&
            distance3(enemy.pos, u.pos) <= NAPALM_CLUSTER_DIST,
        );
        const enemyUnroofed = !hasRoofOverhead(engine.grid, enemy.pos);
        if (nearbyEnemy || (enemyUnroofed && (!hasClearLos || dist > 18))) {
          const targetCenter: Vec3 = nearbyEnemy
            ? {
                x: (enemy.pos.x + nearbyEnemy.pos.x) * 0.5,
                y: (enemy.pos.y + nearbyEnemy.pos.y) * 0.5,
                z: (enemy.pos.z + nearbyEnemy.pos.z) * 0.5,
              }
            : { ...enemy.pos };
          const sweepYaw = nearbyEnemy
            ? Math.atan2(nearbyEnemy.pos.x - enemy.pos.x, nearbyEnemy.pos.z - enemy.pos.z)
            : directYaw;

          // Compute exact drop duration from y = grid.sizeY - 2 with v0 = -6, g = 32
          const dropH = Math.max(4, engine.grid.sizeY - 2 - targetCenter.y);
          const driftT = (-6 + Math.sqrt(36 + 64 * dropH)) / 32;
          const wf = WEAPONS.napalm_strike.windFactor;
          const compTarget: Vec3 = {
            x: clamp(
              targetCenter.x - 0.5 * engine.wind.x * wf * driftT * driftT,
              4,
              engine.grid.sizeX - 4,
            ),
            y: targetCenter.y,
            z: clamp(
              targetCenter.z - 0.5 * engine.wind.z * wf * driftT * driftT,
              4,
              engine.grid.sizeZ - 4,
            ),
          };

          tactical.push({
            weaponId: 'napalm_strike',
            targetUnitId: enemy.id,
            aimYaw: directYaw,
            aimPitch: 0.2,
            power: 0,
            fuseSeconds: 0,
            airstrikeTarget: compTarget,
            airstrikeSweepYaw: sweepYaw,
          });
        }
      }

      // 5. High-arc Mortar (long-range or primary target)
      if (team && team.ammo.mortar > 0 && (horizDist > MORTAR_MIN_HORIZ_DIST || ti === 0)) {
        const mrtDef = WEAPONS.mortar;
        for (const pitchDeg of MORTAR_SAMPLE_PITCHES_DEG) {
          const pitchRad = pitchDeg * DEG_TO_RAD;
          const cosP = Math.max(0.2, Math.cos(pitchRad));
          for (const power of MORTAR_SAMPLE_POWERS) {
            const speed = mrtDef.minSpeed + (mrtDef.maxSpeed - mrtDef.minSpeed) * power;
            const estFlight = clamp(horizDist / (speed * cosP), 0.3, 5.2);
            const compX = enemy.pos.x - 0.5 * engine.wind.x * mrtDef.windFactor * estFlight * estFlight;
            const compZ = enemy.pos.z - 0.5 * engine.wind.z * mrtDef.windFactor * estFlight * estFlight;
            const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

            specialBallistic.push({
              weaponId: 'mortar',
              targetUnitId: enemy.id,
              aimYaw: yaw,
              aimPitch: pitchRad,
              power,
              fuseSeconds: 0,
            });
          }
        }
      }

      // 6. Clustered visible enemies (>= 1 other visible enemy within 8 voxels): Holy Hand Grenade & Banana Bomb
      if (team && (team.ammo.holy_grenade > 0 || team.ammo.banana > 0)) {
        const clusteredNearbyEnemy = engine.units.find(
          (u) =>
            u.alive &&
            !u.frozen &&
            u.teamIndex !== active.teamIndex &&
            u.id !== enemy.id &&
            (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) &&
            distance3(enemy.pos, u.pos) <= CLUSTER_EXPLOSIVE_NEARBY_DIST,
        );
        if (clusteredNearbyEnemy) {
          if (team.ammo.holy_grenade > 0) {
            for (const pitchDeg of SUPER_GRENADE_PITCHES_DEG) {
              const pitchRad = pitchDeg * DEG_TO_RAD;
              for (const power of SUPER_GRENADE_POWERS) {
                specialBallistic.push({
                  weaponId: 'holy_grenade',
                  targetUnitId: enemy.id,
                  aimYaw: directYaw,
                  aimPitch: pitchRad,
                  power,
                  fuseSeconds: WEAPONS.holy_grenade.defaultFuse,
                });
              }
            }
          }
          if (team.ammo.banana > 0) {
            for (const pitchDeg of SUPER_GRENADE_PITCHES_DEG) {
              const pitchRad = pitchDeg * DEG_TO_RAD;
              for (const power of SUPER_GRENADE_POWERS) {
                specialBallistic.push({
                  weaponId: 'banana',
                  targetUnitId: enemy.id,
                  aimYaw: directYaw,
                  aimPitch: pitchRad,
                  power,
                  fuseSeconds: WEAPONS.banana.defaultFuse,
                });
              }
            }
          }
        }
      }

      // 6b. Safe-range Wave 1 Throwables: Molotov, Mustard Gas, Sticky Clay (top target, reachable range)
      if (team && ti === 0 && horizDist <= THROWABLE_MAX_HORIZ_DIST) {
        if (team.ammo.molotov > 0 && dist >= HAZARD_THROWABLE_TARGET_MIN_DIST) {
          const molDef = WEAPONS.molotov;
          for (const pitchDeg of MOLOTOV_PITCHES_DEG) {
            const pitchRad = pitchDeg * DEG_TO_RAD;
            const cosP = Math.max(0.2, Math.cos(pitchRad));
            for (const power of MOLOTOV_POWERS) {
              const speed = molDef.minSpeed + (molDef.maxSpeed - molDef.minSpeed) * power;
              const estFlight = clamp(horizDist / (speed * cosP), 0.3, 3.8);
              const compX =
                enemy.pos.x - 0.5 * engine.wind.x * molDef.windFactor * estFlight * estFlight;
              const compZ =
                enemy.pos.z - 0.5 * engine.wind.z * molDef.windFactor * estFlight * estFlight;
              const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);
              specialBallistic.push({
                weaponId: 'molotov',
                targetUnitId: enemy.id,
                aimYaw: yaw,
                aimPitch: pitchRad,
                power,
                fuseSeconds: 0,
              });
            }
          }
        }

        if (team.ammo.mustard_gas > 0 && dist >= HAZARD_THROWABLE_TARGET_MIN_DIST) {
          const hasUnpoisonedInZone =
            !enemy.poisoned ||
            engine.units.some(
              (u) =>
                u.alive &&
                !u.frozen &&
                u.teamIndex !== active.teamIndex &&
                !u.poisoned &&
                (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) &&
                distance3(enemy.pos, u.pos) <= GAS_CLOUD_RADIUS,
            );
          if (hasUnpoisonedInZone) {
            for (const pitchDeg of MUSTARD_PITCHES_DEG) {
              const pitchRad = pitchDeg * DEG_TO_RAD;
              for (const power of MUSTARD_POWERS) {
                for (const fuse of MUSTARD_FUSES) {
                  specialBallistic.push({
                    weaponId: 'mustard_gas',
                    targetUnitId: enemy.id,
                    aimYaw: directYaw,
                    aimPitch: pitchRad,
                    power,
                    fuseSeconds: fuse,
                  });
                }
              }
            }
          }
        }

        if (team.ammo.sticky_clay > 0 && dist >= STICKY_CLAY_MIN_DIST) {
          const stkDef = WEAPONS.sticky_clay;
          for (const pitchDeg of STICKY_PITCHES_DEG) {
            const pitchRad = pitchDeg * DEG_TO_RAD;
            const cosP = Math.max(0.2, Math.cos(pitchRad));
            for (const power of STICKY_POWERS) {
              const speed = stkDef.minSpeed + (stkDef.maxSpeed - stkDef.minSpeed) * power;
              const estFlight = clamp(horizDist / (speed * cosP), 0.3, 4.0);
              const fuse = estFlight < 2.5 ? 2 : 3;
              specialBallistic.push({
                weaponId: 'sticky_clay',
                targetUnitId: enemy.id,
                aimYaw: directYaw,
                aimPitch: pitchRad,
                power,
                fuseSeconds: fuse,
              });
            }
          }
        }
      }

      // 7. Ballistic candidates: Bazooka (with wind lead)
      if (team && team.ammo.bazooka > 0) {
        const bazDef = WEAPONS.bazooka;
        for (const pitchDeg of SAMPLE_PITCHES_DEG) {
          const pitchRad = pitchDeg * DEG_TO_RAD;
          const cosP = Math.max(0.2, Math.cos(pitchRad));
          for (const power of SAMPLE_POWERS) {
            const speed = bazDef.minSpeed + (bazDef.maxSpeed - bazDef.minSpeed) * power;
            const estFlight = clamp(
              horizDist / (speed * cosP),
              0.15,
              engine.lowGravityActive ? 6.5 : 3.8,
            );
            const compX = enemy.pos.x - 0.5 * engine.wind.x * bazDef.windFactor * estFlight * estFlight;
            const compZ = enemy.pos.z - 0.5 * engine.wind.z * bazDef.windFactor * estFlight * estFlight;
            const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

            ballistic.push({
              weaponId: 'bazooka',
              targetUnitId: enemy.id,
              aimYaw: yaw,
              aimPitch: pitchRad,
              power,
              fuseSeconds: 0,
            });
          }
        }
      }

      // 8. Ballistic candidates: Grenade (no wind, bounces, fuses 2/3/4s)
      if (team && team.ammo.grenade > 0 && ti < 2) {
        const grnDef = WEAPONS.grenade;
        const fuseCount = targets.length === 1 ? 3 : ti === 0 ? 2 : 1;
        for (const pitchDeg of SAMPLE_PITCHES_DEG) {
          const pitchRad = pitchDeg * DEG_TO_RAD;
          const cosP = Math.max(0.2, Math.cos(pitchRad));
          for (const power of SAMPLE_POWERS) {
            const speed = grnDef.minSpeed + (grnDef.maxSpeed - grnDef.minSpeed) * power;
            const estFlight = clamp(horizDist / (speed * cosP), 1.5, 4.5);
            const fuses = pickNearestFuses(estFlight, fuseCount);
            for (const fuse of fuses) {
              ballistic.push({
                weaponId: 'grenade',
                targetUnitId: enemy.id,
                aimYaw: directYaw,
                aimPitch: pitchRad,
                power,
                fuseSeconds: fuse,
              });
            }
          }
        }
      }

      // 9. Ballistic candidates: Cluster Bomb (if ammo > 0)
      if (team && team.ammo.cluster > 0 && ti < 2) {
        const clsDef = WEAPONS.cluster;
        const pitches = ti === 0 ? ([30, 45, 60, 72] as const) : ([30, 45, 60] as const);
        for (const pitchDeg of pitches) {
          const pitchRad = pitchDeg * DEG_TO_RAD;
          const cosP = Math.max(0.2, Math.cos(pitchRad));
          for (const power of SAMPLE_POWERS) {
            const speed = clsDef.minSpeed + (clsDef.maxSpeed - clsDef.minSpeed) * power;
            const estFlight = clamp(horizDist / (speed * cosP), 1.5, 4.5);
            const [fuse] = pickNearestFuses(estFlight, 1);
            ballistic.push({
              weaponId: 'cluster',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: pitchRad,
              power,
              fuseSeconds: fuse,
            });
          }
        }
      }
    }

    // 10. Forts Mode siege targets (Fog-compliant exterior parapet aim points)
    if (team && buildings.length > 0) {
      const attackerOpenSky = !hasRoofOverhead(engine.grid, active.pos);
      const maxSiegeTargets = Math.min(2, buildings.length);

      for (let bi = 0; bi < maxSiegeTargets; bi++) {
        const sb = buildings[bi];
        const b = sb.building;
        const aimPos = sb.aimPoint;
        const dx = aimPos.x - active.pos.x;
        const dy = aimPos.y - active.pos.y;
        const dz = aimPos.z - active.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        const horizDist = Math.hypot(dx, dz);
        const directYaw = Math.atan2(dx, dz);

        // 10a. Hitscan LOS against exposed exterior masonry (Shotgun, SMG, Sniper)
        let hasClearBuildingLos = false;
        if (team.ammo.shotgun > 0 && dist < SHOTGUN_LOS_DIST && dist > 0.5) {
          const shotCand = this.evaluateBuildingHitscanCandidate(engine, active, sb, 'shotgun');
          if (shotCand) {
            hasClearBuildingLos = true;
            tactical.push(shotCand);
          }
        }
        if (team.ammo.smg > 0 && dist <= SMG_LOS_DIST && dist > 0.5) {
          const smgCand = this.evaluateBuildingHitscanCandidate(engine, active, sb, 'smg');
          if (smgCand) {
            hasClearBuildingLos = true;
            tactical.push(smgCand);
          }
        }
        if (team.ammo.sniper > 0 && dist >= 12 && dist <= SNIPER_MAX_DIST) {
          const sniperCand = this.evaluateBuildingHitscanCandidate(engine, active, sb, 'sniper');
          if (sniperCand) {
            hasClearBuildingLos = true;
            tactical.push(sniperCand);
          }
        }

        // 10b. Homing Missile & Carrier Falcon onto exposed building parapet
        const homingPos: Vec3 = {
          x: aimPos.x,
          y: Math.max(aimPos.y, b.bounds.maxY + 0.5),
          z: aimPos.z,
        };
        if (
          team.ammo.homing > 0 &&
          !hasClearBuildingLos &&
          attackerOpenSky &&
          !isHomingLaunchBlocked(engine, active, directYaw)
        ) {
          const homingImpact = scoreExplosionImpact(
            engine,
            active,
            homingPos,
            WEAPONS.homing.blastRadius,
            WEAPONS.homing.maxDamage,
            false,
            'homing',
            this.cachedFortBuildings,
          );
          const homingScore = homingImpact.score - HOMING_AMMO_PENALTY;
          if (homingImpact.enemyDamage > 0 && homingImpact.selfOrAllyPenalty <= 0 && homingScore > 0) {
            tactical.push({
              weaponId: 'homing',
              targetUnitId: '',
              aimYaw: directYaw,
              aimPitch: HOMING_LAUNCH_PITCH_RAD,
              power: HOMING_LAUNCH_POWER,
              fuseSeconds: 0,
              homingTarget: homingPos,
              preScored: homingScore,
            });
          }
        }

        if (team.ammo.falcon > 0 && dist >= FALCON_MIN_DIST && attackerOpenSky) {
          const launchOrigin: Vec3 = {
            x: active.pos.x,
            y: active.pos.y + 0.35,
            z: active.pos.z,
          };
          const climbDir = getAimDirection(directYaw, FALCON_CLIMB_PITCH_RAD);
          const horizDir: Vec3 = { x: Math.sin(directYaw), y: 0, z: Math.cos(directYaw) };
          const falconLaunchClear =
            !raycastVoxels(engine.grid, launchOrigin, horizDir, 2.2).hit &&
            !raycastVoxels(engine.grid, launchOrigin, climbDir, FALCON_CLIMB_CLEARANCE).hit;
          if (falconLaunchClear) {
            const falconImpact = scoreExplosionImpact(
              engine,
              active,
              homingPos,
              WEAPONS.falcon.blastRadius,
              WEAPONS.falcon.maxDamage,
              false,
              'falcon',
              this.cachedFortBuildings,
            );
            if (falconImpact.enemyDamage > 0 && falconImpact.selfOrAllyPenalty <= 0) {
              const falconScore = Math.max(0, falconImpact.score - FALCON_AMMO_PENALTY);
              if (falconScore > 0) {
                tactical.push({
                  weaponId: 'falcon',
                  targetUnitId: '',
                  aimYaw: directYaw,
                  aimPitch: 0,
                  power: 0,
                  fuseSeconds: 0,
                  homingTarget: homingPos,
                  preScored: falconScore,
                });
              }
            }
          }
        }

        // 10c. Airstrike & Napalm Strike across building roof
        const roofCenter: Vec3 = {
          x: (b.bounds.minX + b.bounds.maxX + 1) * 0.5,
          y: b.bounds.maxY + 1,
          z: (b.bounds.minZ + b.bounds.maxZ + 1) * 0.5,
        };
        if (team.ammo.airstrike > 0) {
          const driftT = 1.9;
          const compTarget: Vec3 = {
            x: clamp(
              roofCenter.x - 0.5 * engine.wind.x * WEAPONS.airstrike.windFactor * driftT * driftT,
              4,
              engine.grid.sizeX - 4,
            ),
            y: roofCenter.y,
            z: clamp(
              roofCenter.z - 0.5 * engine.wind.z * WEAPONS.airstrike.windFactor * driftT * driftT,
              4,
              engine.grid.sizeZ - 4,
            ),
          };
          tactical.push({
            weaponId: 'airstrike',
            targetUnitId: '',
            aimYaw: directYaw,
            aimPitch: 0.2,
            power: 0,
            fuseSeconds: 0,
            airstrikeTarget: compTarget,
            airstrikeSweepYaw: directYaw,
          });
        }

        if (team.ammo.napalm_strike > 0 && attackerOpenSky) {
          const dropH = Math.max(4, engine.grid.sizeY - 2 - roofCenter.y);
          const driftT = (-6 + Math.sqrt(36 + 64 * dropH)) / 32;
          const wf = WEAPONS.napalm_strike.windFactor;
          const compTarget: Vec3 = {
            x: clamp(
              roofCenter.x - 0.5 * engine.wind.x * wf * driftT * driftT,
              4,
              engine.grid.sizeX - 4,
            ),
            y: roofCenter.y,
            z: clamp(
              roofCenter.z - 0.5 * engine.wind.z * wf * driftT * driftT,
              4,
              engine.grid.sizeZ - 4,
            ),
          };
          tactical.push({
            weaponId: 'napalm_strike',
            targetUnitId: '',
            aimYaw: directYaw,
            aimPitch: 0.2,
            power: 0,
            fuseSeconds: 0,
            airstrikeTarget: compTarget,
            airstrikeSweepYaw: directYaw,
          });
        }

        // 10d. Mortar onto exterior parapet
        if (team.ammo.mortar > 0) {
          const mrtDef = WEAPONS.mortar;
          for (const pitchDeg of MORTAR_SAMPLE_PITCHES_DEG) {
            const pitchRad = pitchDeg * DEG_TO_RAD;
            const cosP = Math.max(0.2, Math.cos(pitchRad));
            for (const power of MORTAR_SAMPLE_POWERS) {
              const speed = mrtDef.minSpeed + (mrtDef.maxSpeed - mrtDef.minSpeed) * power;
              const estFlight = clamp(horizDist / (speed * cosP), 0.3, 5.2);
              const compX = aimPos.x - 0.5 * engine.wind.x * mrtDef.windFactor * estFlight * estFlight;
              const compZ = aimPos.z - 0.5 * engine.wind.z * mrtDef.windFactor * estFlight * estFlight;
              const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);
              specialBallistic.push({
                weaponId: 'mortar',
                targetUnitId: '',
                aimYaw: yaw,
                aimPitch: pitchRad,
                power,
                fuseSeconds: 0,
              });
            }
          }
        }

        // 10e. Holy Grenade / Banana Bomb for high-priority Wonders & Keeps within throw range
        if (
          bi === 0 &&
          horizDist <= THROWABLE_MAX_HORIZ_DIST &&
          (b.kind === 'wonder' || b.kind === 'keep')
        ) {
          if (team.ammo.holy_grenade > 0) {
            for (const pitchDeg of SUPER_GRENADE_PITCHES_DEG) {
              const pitchRad = pitchDeg * DEG_TO_RAD;
              for (const power of SUPER_GRENADE_POWERS) {
                specialBallistic.push({
                  weaponId: 'holy_grenade',
                  targetUnitId: '',
                  aimYaw: directYaw,
                  aimPitch: pitchRad,
                  power,
                  fuseSeconds: WEAPONS.holy_grenade.defaultFuse,
                });
              }
            }
          }
          if (team.ammo.banana > 0) {
            for (const pitchDeg of SUPER_GRENADE_PITCHES_DEG) {
              const pitchRad = pitchDeg * DEG_TO_RAD;
              for (const power of SUPER_GRENADE_POWERS) {
                specialBallistic.push({
                  weaponId: 'banana',
                  targetUnitId: '',
                  aimYaw: directYaw,
                  aimPitch: pitchRad,
                  power,
                  fuseSeconds: WEAPONS.banana.defaultFuse,
                });
              }
            }
          }
        }

        // 10f. Bazooka sweep onto exterior parapet (wind-compensated)
        if (team.ammo.bazooka > 0) {
          const bazDef = WEAPONS.bazooka;
          const pitches = bi === 0 ? SAMPLE_PITCHES_DEG : ([30, 45, 60] as const);
          const powers = bi === 0 ? SAMPLE_POWERS : ([0.45, 0.7, 0.95] as const);
          for (const pitchDeg of pitches) {
            const pitchRad = pitchDeg * DEG_TO_RAD;
            const cosP = Math.max(0.2, Math.cos(pitchRad));
            for (const power of powers) {
              const speed = bazDef.minSpeed + (bazDef.maxSpeed - bazDef.minSpeed) * power;
              const estFlight = clamp(
                horizDist / (speed * cosP),
                0.15,
                engine.lowGravityActive ? 6.5 : 3.8,
              );
              const compX = aimPos.x - 0.5 * engine.wind.x * bazDef.windFactor * estFlight * estFlight;
              const compZ = aimPos.z - 0.5 * engine.wind.z * bazDef.windFactor * estFlight * estFlight;
              const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);
              siegeBallistic.push({
                weaponId: 'bazooka',
                targetUnitId: '',
                aimYaw: yaw,
                aimPitch: pitchRad,
                power,
                fuseSeconds: 0,
              });
            }
          }
        }

        // 10g. Grenade & Cluster onto exterior parapet (when in throw range)
        if (bi === 0 && horizDist <= THROWABLE_MAX_HORIZ_DIST) {
          if (team.ammo.grenade > 0) {
            const grnDef = WEAPONS.grenade;
            for (const pitchDeg of [30, 45, 60] as const) {
              const pitchRad = pitchDeg * DEG_TO_RAD;
              const cosP = Math.max(0.2, Math.cos(pitchRad));
              for (const power of [0.45, 0.7, 0.95] as const) {
                const speed = grnDef.minSpeed + (grnDef.maxSpeed - grnDef.minSpeed) * power;
                const estFlight = clamp(horizDist / (speed * cosP), 1.5, 4.5);
                const [fuse] = pickNearestFuses(estFlight, 1);
                siegeBallistic.push({
                  weaponId: 'grenade',
                  targetUnitId: '',
                  aimYaw: directYaw,
                  aimPitch: pitchRad,
                  power,
                  fuseSeconds: fuse,
                });
              }
            }
          }
          if (team.ammo.cluster > 0) {
            const clsDef = WEAPONS.cluster;
            for (const pitchDeg of [30, 45, 60] as const) {
              const pitchRad = pitchDeg * DEG_TO_RAD;
              const cosP = Math.max(0.2, Math.cos(pitchRad));
              for (const power of [0.45, 0.7, 0.95] as const) {
                const speed = clsDef.minSpeed + (clsDef.maxSpeed - clsDef.minSpeed) * power;
                const estFlight = clamp(horizDist / (speed * cosP), 1.5, 4.5);
                const [fuse] = pickNearestFuses(estFlight, 1);
                siegeBallistic.push({
                  weaponId: 'cluster',
                  targetUnitId: '',
                  aimYaw: directYaw,
                  aimPitch: pitchRad,
                  power,
                  fuseSeconds: fuse,
                });
              }
            }
          }
        }
      }
    }

    if (siegeBallistic.length === 0) {
      return tactical.concat(specialBallistic, ballistic).slice(0, MAX_CANDIDATES);
    }
    return tactical.concat(specialBallistic, siegeBallistic, ballistic).slice(0, MAX_CANDIDATES);
  }

  private scoreBattleAxeCandidate(
    engine: MatchEngine,
    active: UnitState,
    aimYaw: number,
  ): number {
    const target = findNearestMeleeTarget(
      engine,
      active,
      aimYaw,
      AXE_RANGE,
      AXE_CONE_DOT,
      AXE_NEAR_DIST,
    );
    if (!target || target.frozen || target.teamIndex === active.teamIndex) {
      return 0;
    }
    if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, target)) {
      return 0;
    }

    const dmg = Math.max(1, Math.floor(target.hp / 2));
    let score = dmg;
    if (target.hp >= 65) {
      score += 10;
    }
    if (dmg >= target.hp) {
      score += 30;
    }
    if (hasCliffOrWaterInDir(engine, target.pos, Math.sin(aimYaw), Math.cos(aimYaw), 4)) {
      score += 12;
    }
    return score - 2;
  }

  private scorePokeCandidate(
    engine: MatchEngine,
    active: UnitState,
    aimYaw: number,
  ): number {
    const target = findNearestMeleeTarget(
      engine,
      active,
      aimYaw,
      POKE_RANGE,
      POKE_CONE_DOT,
      POKE_NEAR_DIST,
    );
    if (!target || target.frozen || target.teamIndex === active.teamIndex) {
      return 0;
    }
    if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, target)) {
      return 0;
    }

    const fwdX = Math.sin(aimYaw);
    const fwdZ = Math.cos(aimYaw);
    const targetFloor = getUnitFloorY(engine, target.pos);
    let hasWaterDrop = false;
    let hasCliffDrop = false;

    for (const d of [2.5, 3.5, 4.5]) {
      const px = target.pos.x + fwdX * d;
      const pz = target.pos.z + fwdZ * d;
      const offZ = !engine.grid.strip && (pz < 1 || pz >= engine.grid.sizeZ - 1);
      if (px < 1 || px >= engine.grid.sizeX - 1 || offZ) {
        hasWaterDrop = true;
        break;
      }
      const surfaceY = groundYAt(engine, px, pz, targetFloor + PROBE_RISE);
      if (surfaceY < 0 || surfaceY <= engine.waterLevel) {
        hasWaterDrop = true;
        break;
      }
      if (surfaceY < target.pos.y - 3) {
        hasCliffDrop = true;
      }
    }

    if (hasWaterDrop) return 82;
    if (hasCliffDrop) return 62;
    return 0;
  }

  private scoreUppercutCandidate(
    engine: MatchEngine,
    active: UnitState,
    aimYaw: number,
  ): number {
    const fwdX = Math.sin(aimYaw);
    const fwdZ = Math.cos(aimYaw);
    const refFloor = getUnitFloorY(engine, active.pos);

    // Do not uppercut if the forward self-leap would drop active unit off a cliff/into water
    if (!isTileDryAndSafe(engine, active.pos.x + fwdX * 3.0, active.pos.z + fwdZ * 3.0, refFloor)) {
      return 0;
    }

    const def = WEAPONS.uppercut;
    let score = 0;

    for (const target of engine.units) {
      if (!target.alive || target.frozen || target.id === active.id) continue;
      const dx = target.pos.x - active.pos.x;
      const dy = target.pos.y - active.pos.y;
      const dz = target.pos.z - active.pos.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist > UPPERCUT_RANGE_HORIZ) continue;
      if (dy < UPPERCUT_DY_MIN || dy > UPPERCUT_DY_MAX) continue;

      if (horizDist > UPPERCUT_NEAR_DIST) {
        const dot = (dx * fwdX + dz * fwdZ) / horizDist;
        if (dot < UPPERCUT_CONE_DOT) continue;
      }

      if (target.teamIndex !== active.teamIndex) {
        if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, target)) {
          continue;
        }
        score += def.maxDamage;
        if (target.hp <= def.maxDamage) {
          score += 30;
        }
        if (!hasRoofOverhead(engine.grid, target.pos)) {
          score += 8;
        }
        if (hasCliffOrWaterInDir(engine, target.pos, fwdX, fwdZ, 5)) {
          score += 38;
        } else if (hasCliffOrWaterNear(engine, target.pos, 5)) {
          score += 22;
        }
      } else {
        score -= 55;
      }
    }

    return score;
  }

  private scoreBatCandidate(
    engine: MatchEngine,
    active: UnitState,
    aimYaw: number,
    aimPitch: number,
  ): number {
    const aimDir = getAimDirection(aimYaw, aimPitch);
    let score = 0;

    for (const target of engine.units) {
      if (!target.alive || target.frozen || target.id === active.id) continue;
      const dx = target.pos.x - active.pos.x;
      const dy = target.pos.y - active.pos.y;
      const dz = target.pos.z - active.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > BAT_RANGE) continue;

      if (dist > 1e-6) {
        const dot = (dx * aimDir.x + dy * aimDir.y + dz * aimDir.z) / dist;
        if (dot <= BAT_CONE_DOT) continue;
      }

      if (target.teamIndex !== active.teamIndex) {
        if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, target)) {
          continue;
        }
        score += WEAPONS.bat.maxDamage;
        if (target.hp <= WEAPONS.bat.maxDamage) {
          score += 30;
        }
        if (hasCliffOrWaterInDir(engine, target.pos, aimDir.x, aimDir.z, 5)) {
          score += 45;
        } else if (hasCliffOrWaterNear(engine, target.pos, 5)) {
          score += 25;
        }
      } else {
        score -= 55;
      }
    }

    return score;
  }

  private evaluateShotgunCandidate(
    engine: MatchEngine,
    active: UnitState,
    enemy: UnitState,
  ): Candidate | null {
    const origin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const dx = enemy.pos.x - origin.x;
    const dy = enemy.pos.y - origin.y;
    const dz = enemy.pos.z - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 0.1 || dist >= SHOTGUN_LOS_DIST) return null;

    const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
    const aimYaw = Math.atan2(dir.x, dir.z);
    const aimPitch = Math.asin(clamp(dir.y, -1, 1));
    if (aimPitch < aimPitchMinFor(engine.grid.strip) || aimPitch > AIM_PITCH_MAX) return null;

    const voxelHit = raycastVoxels(engine.grid, origin, dir, SHOTGUN_LOS_DIST);
    const unitHit = raycastUnits(engine.units, origin, dir, SHOTGUN_LOS_DIST, active.id);
    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

    if (
      !hitUnitFirst ||
      !unitHit ||
      unitHit.unit.frozen ||
      unitHit.unit.teamIndex === active.teamIndex ||
      (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unitHit.unit))
    ) {
      return null;
    }

    const def = WEAPONS.shotgun;
    // Value Shotgun across its 2 shots per turn
    let score = def.maxDamage * 1.85;
    if (unitHit.unit.hp <= def.maxDamage * 2) {
      score += 25;
    }
    if (hasCliffOrWaterInDir(engine, unitHit.unit.pos, dir.x, dir.z, 5)) {
      score += 28;
    } else if (hasCliffOrWaterNear(engine, unitHit.unit.pos, 5)) {
      score += 18;
    }

    // Avoid point-blank self blast crater
    if (unitHit.distance < getExplosionDamageRadius(def.blastRadius) + 0.5) {
      score -= 40;
    }

    return {
      weaponId: 'shotgun',
      targetUnitId: unitHit.unit.id,
      aimYaw,
      aimPitch,
      power: 0,
      fuseSeconds: 0,
      preScored: score,
    };
  }

  private evaluateSmgCandidate(
    engine: MatchEngine,
    active: UnitState,
    enemy: UnitState,
  ): Candidate | null {
    const origin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const dx = enemy.pos.x - origin.x;
    const dy = enemy.pos.y - origin.y;
    const dz = enemy.pos.z - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 0.2 || dist > SMG_LOS_DIST) return null;

    const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
    const aimYaw = Math.atan2(dir.x, dir.z);
    const aimPitch = Math.asin(clamp(dir.y, -1, 1));
    if (aimPitch < aimPitchMinFor(engine.grid.strip) || aimPitch > AIM_PITCH_MAX) return null;

    const voxelHit = raycastVoxels(engine.grid, origin, dir, SMG_LOS_DIST);
    const unitHit = raycastUnits(engine.units, origin, dir, SMG_LOS_DIST, active.id);
    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

    if (
      !hitUnitFirst ||
      !unitHit ||
      unitHit.unit.frozen ||
      unitHit.unit.teamIndex === active.teamIndex ||
      (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unitHit.unit))
    ) {
      return null;
    }

    const def = WEAPONS.smg;
    // Expected ~6-8/10 bullet hits (30-40 dmg) depending on range
    const expectedHits = clamp(8 - Math.max(0, dist - 15) * 0.08, 6, 8);
    const expectedDamage = expectedHits * def.maxDamage;
    let score = expectedDamage;
    if (unitHit.unit.hp <= expectedDamage) {
      score += 25;
    }
    if (hasCliffOrWaterInDir(engine, unitHit.unit.pos, dir.x, dir.z, 5)) {
      score += 24;
    } else if (hasCliffOrWaterNear(engine, unitHit.unit.pos, 5)) {
      score += 14;
    }

    if (unitHit.distance < getExplosionDamageRadius(def.blastRadius) + 0.5) {
      score -= 35;
    }

    // Modest ammo conservation penalty so SMG competes naturally with Shotgun/Bazooka
    score -= 4;

    return {
      weaponId: 'smg',
      targetUnitId: unitHit.unit.id,
      aimYaw,
      aimPitch,
      power: 0,
      fuseSeconds: 0,
      preScored: score,
    };
  }

  private evaluateSniperCandidate(
    engine: MatchEngine,
    active: UnitState,
    enemy: UnitState,
  ): Candidate | null {
    const origin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const dx = enemy.pos.x - origin.x;
    const dy = enemy.pos.y - origin.y;
    const dz = enemy.pos.z - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 0.1 || dist >= SNIPER_RANGE) return null;

    const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
    const aimYaw = Math.atan2(dir.x, dir.z);
    const aimPitch = Math.asin(clamp(dir.y, -1, 1));
    if (aimPitch < aimPitchMinFor(engine.grid.strip) || aimPitch > AIM_PITCH_MAX) return null;

    const voxelHit = raycastVoxels(engine.grid, origin, dir, SNIPER_RANGE);
    const unitHit = raycastUnits(engine.units, origin, dir, SNIPER_RANGE, active.id);
    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

    if (
      !hitUnitFirst ||
      !unitHit ||
      unitHit.unit.frozen ||
      unitHit.unit.teamIndex === active.teamIndex ||
      (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unitHit.unit))
    ) {
      return null;
    }

    const def = WEAPONS.sniper;
    let score = def.maxDamage;
    if (unitHit.unit.hp <= def.maxDamage) {
      score += 30;
    }
    if (hasCliffOrWaterInDir(engine, unitHit.unit.pos, dir.x, dir.z, 5)) {
      score += 28;
    } else if (hasCliffOrWaterNear(engine, unitHit.unit.pos, 5)) {
      score += 18;
    }

    return {
      weaponId: 'sniper',
      targetUnitId: unitHit.unit.id,
      aimYaw,
      aimPitch,
      power: 0,
      fuseSeconds: 0,
      preScored: score,
    };
  }

  private evaluateBuildingHitscanCandidate(
    engine: MatchEngine,
    active: UnitState,
    sb: ScoredBuilding,
    weaponId: 'shotgun' | 'smg' | 'sniper',
  ): Candidate | null {
    const b = sb.building;
    const origin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const maxRange =
      weaponId === 'sniper'
        ? SNIPER_RANGE
        : weaponId === 'smg'
          ? SMG_LOS_DIST
          : SHOTGUN_LOS_DIST;
    const def = WEAPONS[weaponId];

    // Primary exposed exterior face point, plus upper crown fallback for stepped towers/Wonders
    const probePoints: Vec3[] = [sb.aimPoint];
    if (b.bounds.maxY - sb.aimPoint.y >= 2.5) {
      const cx = (b.bounds.minX + b.bounds.maxX + 1) * 0.5;
      const cz = (b.bounds.minZ + b.bounds.maxZ + 1) * 0.5;
      const crownY = b.bounds.maxY - 0.5;
      if (engine.grid.isSolid(cx, Math.floor(crownY), cz)) {
        probePoints.push({ x: cx, y: crownY, z: cz });
      }
    }

    for (const targetPt of probePoints) {
      const dx = targetPt.x - origin.x;
      const dy = targetPt.y - origin.y;
      const dz = targetPt.z - origin.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= 0.5 || dist >= maxRange) continue;

      const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
      const aimYaw = Math.atan2(dir.x, dir.z);
      const aimPitch = Math.asin(clamp(dir.y, -1, 1));
      if (aimPitch < aimPitchMinFor(engine.grid.strip) || aimPitch > AIM_PITCH_MAX) continue;

      const voxelHit = raycastVoxels(engine.grid, origin, dir, maxRange);
      const unitHit = raycastUnits(engine.units, origin, dir, maxRange, active.id);
      const hitUnitFirst =
        unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

      // Reject probe if an ally or Fog-visible enemy unit intercepts the ray ahead of the building
      if (
        hitUnitFirst &&
        unitHit &&
        (unitHit.unit.teamIndex === active.teamIndex ||
          !engine.fog.enabled ||
          engine.fog.isUnitVisibleToTeam(active.teamIndex, unitHit.unit))
      ) {
        continue;
      }

      if (!voxelHit.hit || !isVoxelInFortBounds(voxelHit.voxel, b.bounds)) {
        continue;
      }

      // Guard against point-blank self blast crater
      const splashRadius = getExplosionDamageRadius(def.blastRadius);
      const minSafeDist = splashRadius + 0.5;
      if (voxelHit.distance < minSafeDist) {
        continue;
      }

      // For splash hitscan weapons (shotgun/sniper), reject if any ally unit or friendly building is inside splash reach
      if (weaponId === 'shotgun' || weaponId === 'sniper') {
        const hitsAllySplash = engine.units.some(
          (u) =>
            u.alive &&
            u.teamIndex === active.teamIndex &&
            distanceToUnitCapsule(voxelHit.point, u) <= splashRadius,
        );
        if (hitsAllySplash) {
          continue;
        }
        const fortBuildings = this.cachedFortBuildings;
        if (fortBuildings && fortBuildings.length > 0) {
          const buildingSplashRadius = Math.max(
            splashRadius,
            def.blastRadius * FORT_EXPLOSION_REACH_MULT,
          );
          const hitsFriendlyBuilding = fortBuildings.some(
            (fb) =>
              fb.alive &&
              fb.teamIndex === active.teamIndex &&
              distancePointToFortBounds(voxelHit.point, fb.bounds) <= buildingSplashRadius,
          );
          if (hitsFriendlyBuilding) {
            continue;
          }
        }
      }

      let expectedDamage: number;
      let score: number;
      if (weaponId === 'shotgun') {
        expectedDamage = def.maxDamage * 1.85;
        score = expectedDamage * FORT_BUILDING_DAMAGE_WEIGHT + sb.bonus;
        if (def.maxDamage * 2 >= b.hp) {
          score += b.kind === 'keep' || b.kind === 'wonder' ? 60 : 35;
        }
      } else if (weaponId === 'sniper') {
        expectedDamage = def.maxDamage;
        score = expectedDamage * FORT_BUILDING_DAMAGE_WEIGHT + sb.bonus;
        if (def.maxDamage >= b.hp) {
          score += b.kind === 'keep' || b.kind === 'wonder' ? 60 : 35;
        }
      } else {
        const expectedHits = clamp(8 - Math.max(0, dist - 15) * 0.08, 6, 8);
        expectedDamage = expectedHits * def.maxDamage;
        score = expectedDamage * FORT_BUILDING_DAMAGE_WEIGHT + sb.bonus - 4;
        if (expectedDamage >= b.hp) {
          score += b.kind === 'keep' || b.kind === 'wonder' ? 60 : 35;
        }
      }

      return {
        weaponId,
        targetUnitId: '',
        aimYaw,
        aimPitch,
        power: 0,
        fuseSeconds: 0,
        preScored: score,
      };
    }

    return null;
  }

  private evaluateCandidate(engine: MatchEngine, active: UnitState, cand: Candidate): number {
    if (cand.preScored !== undefined) {
      return cand.preScored;
    }

    if (cand.weaponId === 'airstrike' && cand.airstrikeTarget) {
      return this.simulateAirstrikeCandidate(
        engine,
        active,
        cand.airstrikeTarget,
        cand.airstrikeSweepYaw ?? 0,
      );
    }

    if (cand.weaponId === 'napalm_strike' && cand.airstrikeTarget) {
      return this.simulateNapalmStrikeCandidate(
        engine,
        active,
        cand.airstrikeTarget,
        cand.airstrikeSweepYaw ?? 0,
      );
    }

    return this.simulateBallisticCandidate(engine, active, cand);
  }

  private simulateAirstrikeCandidate(
    engine: MatchEngine,
    active: UnitState,
    target: Vec3,
    sweepYaw: number,
  ): number {
    const def = WEAPONS.airstrike;
    const sx = Math.sin(sweepYaw);
    const sz = Math.cos(sweepYaw);
    const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;
    const maxSteps = Math.ceil(AIRSTRIKE_MAX_SIM_SECONDS / FIXED_DT);

    let totalEnemyScore = 0;
    let totalPenalty = 0;
    const seenBuildingBonus = this.cachedFortBuildings ? new Map<string, number>() : undefined;

    for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
      const offset = (i - half) * AIRSTRIKE_SPACING;
      const proj: ProjectileState = {
        id: 'sim_air',
        weaponId: 'airstrike',
        ownerId: active.id,
        pos: {
          x: target.x + sx * offset,
          y: engine.grid.sizeY + 11,
          z: target.z + sz * offset,
        },
        vel: { x: 0, y: AIRSTRIKE_DROP_SPEED, z: 0 },
        fuse: AIRSTRIKE_MAX_SIM_SECONDS,
        age: 0,
        bounces: false,
        bounceRestitution: 0,
        windFactor: def.windFactor,
        blastRadius: def.blastRadius,
        maxDamage: def.maxDamage,
        knockbackStrength: def.knockbackStrength,
      };

      let impactPos: Vec3 | null = null;
      for (let s = 0; s < maxSteps; s++) {
        const res = stepProjectile(engine.grid, engine.units, proj, engine.wind, engine.waterLevel, FIXED_DT);
        if (res.drowned) break;
        if (res.hit || proj.fuse <= 0) {
          impactPos = res.hitPoint ? { ...res.hitPoint } : { ...proj.pos };
          break;
        }
      }

      if (impactPos) {
        const impact = scoreExplosionImpact(
          engine,
          active,
          impactPos,
          def.blastRadius,
          def.maxDamage,
          false,
          'airstrike',
          this.cachedFortBuildings,
          seenBuildingBonus,
        );
        totalEnemyScore += impact.enemyDamage;
        totalPenalty += impact.selfOrAllyPenalty;
      }
    }

    // Weight friendly-fire penalty heavily and conserve limited airstrike ammo
    const net = totalEnemyScore * 0.75 - totalPenalty * 1.3 - 8;
    return totalEnemyScore > 0 && net >= 20 ? net : -Infinity;
  }

  private simulateNapalmStrikeCandidate(
    engine: MatchEngine,
    active: UnitState,
    target: Vec3,
    sweepYaw: number,
  ): number {
    const def = WEAPONS.napalm_strike;
    const sx = Math.sin(sweepYaw);
    const sz = Math.cos(sweepYaw);
    const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;
    const maxSteps = Math.ceil(AIRSTRIKE_MAX_SIM_SECONDS / FIXED_DT);

    let totalImpactEnemy = 0;
    let totalPenalty = 0;
    const enemyBurnHeat = new Map<string, number>();
    const seenBuildingBonus = this.cachedFortBuildings ? new Map<string, number>() : undefined;

    for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
      const offset = (i - half) * AIRSTRIKE_SPACING;
      const proj: ProjectileState = {
        id: 'sim_napalm',
        weaponId: 'napalm_strike',
        ownerId: active.id,
        pos: {
          x: target.x + sx * offset,
          y: engine.grid.sizeY - 2,
          z: target.z + sz * offset,
        },
        vel: { x: 0, y: AIRSTRIKE_DROP_SPEED, z: 0 },
        fuse: AIRSTRIKE_MAX_SIM_SECONDS,
        age: 0,
        bounces: false,
        bounceRestitution: 0,
        windFactor: def.windFactor,
        blastRadius: def.blastRadius,
        maxDamage: def.maxDamage,
        knockbackStrength: def.knockbackStrength,
      };

      let impactPos: Vec3 | null = null;
      for (let s = 0; s < maxSteps; s++) {
        const res = stepProjectile(engine.grid, engine.units, proj, engine.wind, engine.waterLevel, FIXED_DT);
        if (res.drowned) break;
        if (res.hit || proj.fuse <= 0) {
          impactPos = res.hitPoint ? { ...res.hitPoint } : { ...proj.pos };
          break;
        }
      }

      if (!impactPos) continue;

      const impact = scoreExplosionImpact(
        engine,
        active,
        impactPos,
        def.blastRadius,
        def.maxDamage,
        false,
        'napalm_strike',
        this.cachedFortBuildings,
        seenBuildingBonus,
      );
      totalImpactEnemy += impact.enemyDamage;
      totalPenalty += impact.selfOrAllyPenalty;

      for (const unit of engine.units) {
        if (!unit.alive || unit.frozen) continue;
        if (unit.teamIndex === active.teamIndex) {
          if (distance3(impactPos, unit.pos) < 6.0) {
            totalPenalty += unit.id === active.id ? 60 : 45;
          }
          continue;
        }
        if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unit)) {
          continue;
        }
        const d = distanceToUnitCapsule(impactPos, unit);
        if (d <= 4.5) {
          const heat = (1 - d / 4.5) * 18 + 8;
          const prev = enemyBurnHeat.get(unit.id) ?? 0;
          enemyBurnHeat.set(unit.id, Math.min(32, prev + heat));
        }
      }
    }

    const enemiesHit = enemyBurnHeat.size;
    if (enemiesHit === 0 && totalImpactEnemy <= 0) {
      return -Infinity;
    }

    let burnTotal = 0;
    for (const heat of enemyBurnHeat.values()) {
      burnTotal += heat;
    }

    const clusterBonus = enemiesHit >= 2 ? 22 * (enemiesHit - 1) : 0;
    const cappedImpact =
      seenBuildingBonus && seenBuildingBonus.size > 0
        ? totalImpactEnemy * 0.7
        : Math.min(totalImpactEnemy, Math.max(1, enemiesHit) * 22) * 0.7;
    const net = cappedImpact + burnTotal + clusterBonus - totalPenalty * 1.3 - 14;
    return net >= 20 ? net : -Infinity;
  }

  private simulateBallisticCandidate(
    engine: MatchEngine,
    active: UnitState,
    cand: Candidate,
  ): number {
    const impact = this.rolloutProjectileImpact(engine, active, cand);
    if (!impact) return -Infinity;
    const fortBuildings = this.cachedFortBuildings;

    if (cand.weaponId === 'cluster') {
      const spread = scoreExplosionImpact(
        engine,
        active,
        impact,
        5.5,
        44,
        false,
        'cluster',
        fortBuildings,
      );
      const selfDanger = scoreExplosionImpact(
        engine,
        active,
        impact,
        6.5,
        35,
        false,
        'cluster',
        fortBuildings,
      );
      const penalty = Math.max(spread.selfOrAllyPenalty, selfDanger.selfOrAllyPenalty);
      const net = spread.enemyDamage - penalty - 4;
      return spread.enemyDamage > 0 ? net : -Infinity;
    }

    if (cand.weaponId === 'mortar') {
      const def = WEAPONS.mortar;
      const scored = scoreExplosionImpact(
        engine,
        active,
        impact,
        def.blastRadius,
        def.maxDamage,
        false,
        'mortar',
        fortBuildings,
      );
      const shrapnelDanger = scoreExplosionImpact(
        engine,
        active,
        impact,
        6.0,
        28,
        false,
        'mortar',
        fortBuildings,
      );
      const penalty = Math.max(scored.selfOrAllyPenalty, shrapnelDanger.selfOrAllyPenalty);
      if (scored.enemyDamage <= 0) {
        if (shrapnelDanger.enemyDamage <= 0) return -Infinity;
        const spreadNet = shrapnelDanger.enemyDamage * 0.65 - penalty - 4;
        return spreadNet > 0 ? spreadNet : -Infinity;
      }
      return scored.enemyDamage + MORTAR_SHRAPNEL_BONUS - penalty - 13;
    }

    if (cand.weaponId === 'banana') {
      const spread = scoreExplosionImpact(
        engine,
        active,
        impact,
        6.5,
        75,
        false,
        'banana',
        fortBuildings,
      );
      const selfDanger = scoreExplosionImpact(
        engine,
        active,
        impact,
        8.0,
        50,
        false,
        'banana',
        fortBuildings,
      );
      const penalty = Math.max(spread.selfOrAllyPenalty, selfDanger.selfOrAllyPenalty);
      const net = spread.enemyDamage - penalty - 6;
      return spread.enemyDamage > 0 ? net : -Infinity;
    }

    if (cand.weaponId === 'holy_grenade') {
      const def = WEAPONS.holy_grenade;
      const scored = scoreExplosionImpact(
        engine,
        active,
        impact,
        def.blastRadius,
        def.maxDamage,
        false,
        'holy_grenade',
        fortBuildings,
      );
      return scored.enemyDamage > 0 ? scored.score - 6 : -Infinity;
    }

    if (cand.weaponId === 'molotov') {
      if (!isSafeHazardLanding(engine, active, impact)) {
        return -Infinity;
      }
      const def = WEAPONS.molotov;
      const direct = scoreExplosionImpact(
        engine,
        active,
        impact,
        def.blastRadius,
        def.maxDamage,
        false,
        'molotov',
        fortBuildings,
      );
      let burnScore = 0;
      let enemiesInFire = 0;
      let allySoftPenalty = 0;

      for (const unit of engine.units) {
        if (!unit.alive || unit.frozen) continue;
        if (unit.teamIndex === active.teamIndex) {
          if (distance3(impact, unit.pos) < 7.0) {
            allySoftPenalty += 20;
          }
          continue;
        }
        if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unit)) {
          continue;
        }
        const d = distanceToUnitCapsule(impact, unit);
        if (d <= FIRE_EMBER_ZONE_RADIUS) {
          const falloff = 1 - d / FIRE_EMBER_ZONE_RADIUS;
          burnScore += Math.round(24 * (0.4 + 0.6 * falloff));
          enemiesInFire++;
          if (hasCliffOrWaterNear(engine, unit.pos, 4)) {
            burnScore += 8;
          }
        }
      }

      if (enemiesInFire === 0 && direct.enemyDamage <= 0) {
        return -Infinity;
      }
      const multiBonus = enemiesInFire >= 2 ? (enemiesInFire - 1) * 14 : 0;
      const net =
        direct.enemyDamage + burnScore + multiBonus - direct.selfOrAllyPenalty - allySoftPenalty - 6;
      return net > 0 ? net : -Infinity;
    }

    if (cand.weaponId === 'mustard_gas') {
      if (!isSafeHazardLanding(engine, active, impact)) {
        return -Infinity;
      }
      let enemyScore = 0;
      let unpoisonedHit = 0;

      for (const unit of engine.units) {
        if (!unit.alive || unit.frozen) continue;
        const d = distanceToUnitCapsule(impact, unit);
        if (d > GAS_CLOUD_RADIUS) continue;

        if (unit.teamIndex === active.teamIndex) {
          return -Infinity;
        }
        if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unit)) {
          continue;
        }
        if (!unit.poisoned) {
          enemyScore += 36 + (unit.hp >= 40 ? 8 : 0);
          unpoisonedHit++;
        } else {
          enemyScore += 4;
        }
      }

      if (unpoisonedHit === 0) {
        return -Infinity;
      }
      const multiBonus = unpoisonedHit >= 2 ? (unpoisonedHit - 1) * 18 : 0;
      const net = enemyScore + multiBonus - 8;
      return net > 0 ? net : -Infinity;
    }

    if (cand.weaponId === 'sticky_clay') {
      const def = WEAPONS.sticky_clay;
      const scored = scoreExplosionImpact(
        engine,
        active,
        impact,
        def.blastRadius,
        def.maxDamage,
        false,
        'sticky_clay',
        fortBuildings,
      );
      if (scored.enemyDamage <= 0) return -Infinity;
      const steepBonus = isSteepTerrainAt(engine, impact) ? 10 : 0;
      const net = scored.score + steepBonus - 11;
      return net > 0 ? net : -Infinity;
    }

    const def = WEAPONS[cand.weaponId];
    const scored = scoreExplosionImpact(
      engine,
      active,
      impact,
      def.blastRadius,
      def.maxDamage,
      false,
      cand.weaponId,
      fortBuildings,
    );
    return scored.enemyDamage > 0 ? scored.score : -Infinity;
  }

  private rolloutProjectileImpact(
    engine: MatchEngine,
    active: UnitState,
    cand: Candidate,
  ): Vec3 | null {
    const def = WEAPONS[cand.weaponId];
    const aimDir = getAimDirection(cand.aimYaw, cand.aimPitch);
    const speed = def.minSpeed + (def.maxSpeed - def.minSpeed) * clamp(cand.power, 0, 1);

    const baseOrigin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const offsetOrigin: Vec3 = {
      x: baseOrigin.x + aimDir.x * 1.3,
      y: baseOrigin.y + aimDir.y * 1.3,
      z: baseOrigin.z + aimDir.z * 1.3,
    };
    const spawnPos = engine.grid.isSolid(offsetOrigin.x, offsetOrigin.y, offsetOrigin.z)
      ? { ...baseOrigin }
      : offsetOrigin;

    const fuse = def.hasFuse
      ? cand.fuseSeconds
      : cand.weaponId === 'torpedo' || cand.weaponId === 'depth_charge'
        ? SEA_SHOT_MAX_SIM_SECONDS
        : cand.weaponId === 'mortar'
          ? engine.lowGravityActive
            ? MORTAR_LOW_G_MAX_SIM_SECONDS
            : MORTAR_MAX_SIM_SECONDS
          : engine.lowGravityActive
            ? BAZOOKA_LOW_G_MAX_SIM_SECONDS
            : BAZOOKA_MAX_SIM_SECONDS;
    const proj: ProjectileState = {
      id: 'sim_proj',
      weaponId: cand.weaponId,
      ownerId: active.id,
      pos: spawnPos,
      vel: {
        x: aimDir.x * speed,
        y: aimDir.y * speed,
        z: aimDir.z * speed,
      },
      fuse,
      age: 0,
      bounces: def.bounces,
      bounceRestitution: def.bounceRestitution,
      skips: SKIPPING_WEAPONS.has(cand.weaponId) ? 0 : undefined,
      windFactor: def.windFactor,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
      gravityScale: engine.lowGravityActive ? LOW_GRAVITY_SCALE : 1.0,
    };

    const maxSteps = Math.ceil(DEFAULT_SAFETY_FUSE / FIXED_DT) + 2; // the fuse ends it sooner
    for (let s = 0; s < maxSteps; s++) {
      const res = stepProjectile(
        engine.grid,
        engine.units,
        proj,
        engine.wind,
        engine.waterLevel,
        FIXED_DT,
      );
      if (res.drowned) {
        return null;
      }
      // Skips take a shot past the time a plain one needs: let it fly on for as long as the real one.
      if (proj.skips && !def.hasFuse) proj.fuse = DEFAULT_SAFETY_FUSE - proj.age;

      if (proj.bounces) {
        if (res.hit) {
          proj.vel.x *= -0.35;
          proj.vel.z *= -0.35;
          proj.vel.y = Math.max(2, Math.abs(proj.vel.y) * 0.25);
        }
        if (proj.fuse <= 0) {
          return { ...proj.pos };
        }
      } else if (res.hit || proj.fuse <= 0) {
        return res.hitPoint ? { ...res.hitPoint } : { ...proj.pos };
      }
    }

    return null;
  }

  private tickThinking(engine: MatchEngine, active: UnitState): CpuCommand {
    this.thinkTicks++;

    const endIdx = Math.min(this.candidateQueue.length, this.queueCursor + this.rolloutsPerTick);
    for (let i = this.queueCursor; i < endIdx; i++) {
      const cand = this.candidateQueue[i];
      const score = this.evaluateCandidate(engine, active, cand);
      if (score > this.bestScore) {
        this.bestScore = score;
        this.bestCandidate = cand;
      }
      if (!isSelfCastUtilityWeapon(cand.weaponId) && score > this.bestOffensiveScore) {
        this.bestOffensiveScore = score;
        this.bestOffensiveCandidate = cand;
      }
    }
    this.queueCursor = endIdx;

    const done =
      this.queueCursor >= this.candidateQueue.length || this.thinkTicks >= this.maxThinkTicks;

    if (done) {
      this.finalizePlan(engine, active);
    }

    return makeIdleCommand();
  }

  private finalizePlan(engine: MatchEngine, active: UnitState): void {
    const difficulty: CpuDifficulty =
      engine.teams[active.teamIndex]?.cpuDifficulty ?? 'normal';
    const jitter = DIFFICULTY_JITTER[difficulty];

    let selected: Candidate | null =
      this.bestCandidate && this.bestScore > 0 ? this.bestCandidate : null;

    // Never pop Overcharge without a viable offensive follow-up, when defensive Freeze is preferred,
    // or when the best offensive move does not benefit from damageMultiplier (Poke, Tremor, Fallout Surge).
    if (selected && selected.weaponId === 'double_damage') {
      const defensiveFreezePreferred =
        this.canUseDefensiveFreeze(engine, active) &&
        this.bestOffensiveScore < DEFENSIVE_FREEZE_MIN_OFFENSIVE_SCORE;
      const bestOffWeapon = this.bestOffensiveCandidate?.weaponId;
      const nonDamagingFollowUp =
        bestOffWeapon === 'poke' ||
        bestOffWeapon === 'earthquake' ||
        bestOffWeapon === 'nuke';
      if (this.bestOffensiveScore <= 0 || defensiveFreezePreferred || nonDamagingFollowUp) {
        const lowGravCand = this.candidateQueue.find((c) => c.weaponId === 'low_gravity') ?? null;
        if (lowGravCand && !defensiveFreezePreferred) {
          selected = lowGravCand;
        } else if (defensiveFreezePreferred) {
          selected = this.candidateQueue.find((c) => c.weaponId === 'freeze') ?? null;
        } else if (this.bestOffensiveCandidate && this.bestOffensiveScore > 0) {
          selected = this.bestOffensiveCandidate;
        } else {
          selected = null;
        }
      }
    }

    // Prefer defensive Permafrost Shell over weak (< 55) offensive shots when eligible
    if (
      selected &&
      !isSelfCastUtilityWeapon(selected.weaponId) &&
      this.bestOffensiveScore < DEFENSIVE_FREEZE_MIN_OFFENSIVE_SCORE &&
      this.canUseDefensiveFreeze(engine, active)
    ) {
      const freezeCand = this.candidateQueue.find((c) => c.weaponId === 'freeze') ?? null;
      if (freezeCand) {
        selected = freezeCand;
      }
    }

    // Gun game holds one weapon. With no shot: close in on foot, throw it as near as it goes if the
    // target is about a throw away, else teleport to where it can be used.
    const gunStep = engine.teams[active.teamIndex]?.gunStep;
    if (!selected && gunStep !== undefined) {
      const weapon = GUN_LADDER[gunStep];
      const lobbed = LOBBED.includes(weapon);
      const enemy = this.topTargets[0]?.unit;
      const away = enemy ? Math.hypot(enemy.pos.x - active.pos.x, enemy.pos.z - active.pos.z) : Infinity;
      // closer than this, a thrown weapon catches the thrower
      const tooClose = lobbed && away < 12;
      if (enemy && !tooClose && this.walkToward(engine, active, enemy.pos)) return;
      if (lobbed && !tooClose && away <= 30) selected = this.buildSafeFallback(engine, active, weapon);
      if (!selected) {
        const spot = this.teleportSpot(engine, active, weapon);
        if (spot) return this.planTeleport(active, spot);
      }
    }

    if (!selected) {
      selected = this.buildSafeFallback(engine, active, gunStep === undefined ? 'bazooka' : GUN_LADDER[gunStep]);
    }

    // Gun game: nothing to do from here, so move; sitting still would be the same next turn
    if (!selected && gunStep !== undefined) {
      const spot = this.teleportToSearch(engine, active, this.searchTarget(engine, active));
      if (spot) return this.planTeleport(active, spot);
    }

    if (!selected && this.canUseDefensiveFreeze(engine, active)) {
      selected = {
        weaponId: 'freeze',
        targetUnitId: '',
        aimYaw: active.aimYaw,
        aimPitch: active.aimPitch,
        power: 0,
        fuseSeconds: 0,
        preScored: DEFENSIVE_FREEZE_SCORE,
      };
    }

    if (!selected) {
      this.chosenPlan = {
        weaponId: 'bazooka',
        targetUnitId: null,
        aimYaw: active.aimYaw,
        aimPitch: active.aimPitch,
        power: 0.5,
        fuseSeconds: WEAPONS.grenade.defaultFuse,
        skip: true,
      };
      this.stage = 'FIRING';
      return;
    }

    const angleJitterScale =
      selected.weaponId === 'sniper'
        ? 0.2
        : selected.weaponId === 'shotgun' || selected.weaponId === 'smg'
          ? 0.35
          : 1.0;
    // Side View has no yaw to miss by, so pitch and power carry 1.5x the spread instead.
    // The yaw roll is still drawn so both views use the same rng stream.
    const strip = engine.grid.strip;
    const sideScale = strip ? 1.5 : 1;
    const yawJitter = (this.rng() * 2 - 1) * jitter.angleRad * angleJitterScale;
    const pitchJitter = (this.rng() * 2 - 1) * jitter.angleRad * angleJitterScale * sideScale;
    const powerJitter = (this.rng() * 2 - 1) * jitter.power * sideScale;

    let aimYaw = strip ? selected.aimYaw : wrapAngle(selected.aimYaw + yawJitter);
    let aimPitch = clamp(selected.aimPitch + pitchJitter, aimPitchMinFor(engine.grid.strip), AIM_PITCH_MAX);
    const power = clamp(selected.power + powerJitter, 0.12, 0.98);

    // Prevent hitscan jitter from accidentally clipping the hilltop lip directly in front of the CPU
    if (
      selected.weaponId === 'shotgun' ||
      selected.weaponId === 'sniper' ||
      selected.weaponId === 'smg'
    ) {
      const origin: Vec3 = { x: active.pos.x, y: active.pos.y + 0.35, z: active.pos.z };
      const jitterDir = getAimDirection(aimYaw, aimPitch);
      const nearHit = raycastVoxels(engine.grid, origin, jitterDir, 3.5);
      if (nearHit.hit) {
        aimYaw = selected.aimYaw;
        aimPitch = selected.aimPitch;
      }
    }

    let airstrikeTarget = selected.airstrikeTarget ? { ...selected.airstrikeTarget } : undefined;
    if (airstrikeTarget) {
      airstrikeTarget = {
        x: clamp(airstrikeTarget.x + (this.rng() * 2 - 1) * jitter.airstrikeOffset, 4, engine.grid.sizeX - 4),
        y: airstrikeTarget.y,
        z: clamp(airstrikeTarget.z + (this.rng() * 2 - 1) * jitter.airstrikeOffset, 4, engine.grid.sizeZ - 4),
      };
    }

    this.chosenPlan = {
      weaponId: selected.weaponId,
      targetUnitId: selected.targetUnitId,
      aimYaw,
      aimPitch,
      power,
      fuseSeconds: selected.fuseSeconds || WEAPONS.grenade.defaultFuse,
      airstrikeTarget,
      airstrikeSweepYaw: selected.airstrikeSweepYaw,
      homingTarget: selected.homingTarget ? { ...selected.homingTarget } : undefined,
      superTarget: selected.superTarget ? { ...selected.superTarget } : undefined,
      skip: false,
    };

    // Super weapons fire straight away: no aim rotation, and no crate detour that could invalidate
    // the self/ally safety checks made from the current position.
    if (isSuperWeapon(this.chosenPlan.weaponId)) {
      this.stage = 'FIRING';
      this.firePulseSent = false;
      this.chargeReleased = false;
      return;
    }

    // Check if an uncollected crate is within 7 voxels along a safe path
    const canMoveForCrate =
      this.allowCrateMove &&
      this.chosenPlan.weaponId !== 'bat' &&
      this.chosenPlan.weaponId !== 'uppercut' &&
      this.chosenPlan.weaponId !== 'poke' &&
      this.chosenPlan.weaponId !== 'battle_axe' &&
      this.chosenPlan.weaponId !== 'dynamite' &&
      this.chosenPlan.weaponId !== 'freeze';
    if (canMoveForCrate) {
      const safeCrate = this.findSafeNearbyCrate(engine, active);
      if (safeCrate) {
        this.allowCrateMove = false;
        this.moveTarget = { ...safeCrate.pos };
        this.moveCrateId = safeCrate.id;
        this.moveStartPos = { ...active.pos };
        this.moveTicks = 0;
        this.brakingAfterMove = false;
        this.brakeTicks = 0;
        this.stage = 'MOVING';
        return;
      }
    }

    // Self-cast utilities (Overcharge, Lunar Boots, Permafrost Shell) activate immediately without aim rotation
    if (isSelfCastUtilityWeapon(this.chosenPlan.weaponId)) {
      this.stage = 'FIRING';
      this.firePulseSent = false;
      this.chargeReleased = false;
      return;
    }

    this.enterAimingStage(AIM_MIN_TICKS, AIM_MAX_TICKS);
  }

  /** Sets off toward `target`; `tickMoving` stops at water, cliffs and mines. Once a turn. */
  private walkToward(engine: MatchEngine, active: UnitState, target: Vec3): boolean {
    if (!this.allowCrateMove) return false;
    this.allowCrateMove = false;
    const dx = target.x - active.pos.x;
    const dz = target.z - active.pos.z;
    const far = Math.hypot(dx, dz);
    if (far <= 1.2 || !isStepDirectionSafe(engine, active.pos, dx / far, dz / far, true, active.vel)) return false;
    this.moveTarget = { ...target };
    this.moveCrateId = null;
    this.moveStartPos = { ...active.pos };
    this.moveTicks = 0;
    this.brakingAfterMove = false;
    this.brakeTicks = 0;
    this.stage = 'MOVING';
    return true;
  }

  private planTeleport(active: UnitState, spot: Vec3): void {
    this.chosenPlan = {
      weaponId: 'teleport',
      targetUnitId: null,
      aimYaw: active.aimYaw,
      aimPitch: active.aimPitch,
      power: 0,
      fuseSeconds: 0,
      teleportTo: spot,
      skip: false,
    };
    this.stage = 'FIRING';
  }

  /** Where `active` may teleport to: a free, mine-less place. */
  private landingAt(engine: MatchEngine, active: UnitState, spot: Vec3): Vec3 | null {
    const { valid, landingPos } = engine.validateTeleportTarget(spot, { x: 0, y: 1, z: 0 }, active.teamIndex);
    if (!valid || hasArmedMineNear(engine, landingPos, MINE_AVOID_DIST)) return null;
    // nor into a slot narrower than a ball, which the physics would throw straight back out of
    if (overlapsSolid(engine.grid, landingPos.x, landingPos.y + 1.05, landingPos.z, UNIT_COLLISION_RADIUS)) return null;
    // never onto a ball, nor back where it already stands
    if (engine.units.some((u) => u.alive && distance3(u.pos, landingPos) < 1.5)) return null;
    return landingPos;
  }

  /** A place from which the held weapon can be used on some enemy. */
  private teleportSpot(engine: MatchEngine, active: UnitState, weaponId: WeaponId): Vec3 | null {
    if (engine.teams[active.teamIndex].ammo.teleport <= 0) return null;
    const hitscan = weaponId === 'shotgun' || weaponId === 'sniper';
    const reaches =
      weaponId === 'bat' ? [2, 3]
      : weaponId === 'dynamite' ? [2.5, 3.5]
      : weaponId === 'shotgun' ? [8, 14, 4, 22]
      : weaponId === 'sniper' ? [12, 24, 6, 18, 32, 40]
      : [14, 21, 28];
    const headings = engine.grid.strip ? STRIP_HEADINGS : COMPASS_8;
    for (const { unit: enemy } of this.topTargets) {
      for (const d of reaches) {
        // not always the same side first: a spot that did not work out should not be picked for ever
        const first = Math.floor(this.rng() * headings.length);
        for (let i = 0; i < headings.length; i++) {
          const h = headings[(first + i) % headings.length];
          const x = enemy.pos.x + h.x * d;
          const z = enemy.pos.z + h.z * d;
          // beside the enemy's level, or up on whatever stands over it, for a line down
          let spot = { x, y: engine.grid.floorBelow(x, enemy.pos.y + 4, z) + 1, z };
          let landing = this.landingAt(engine, active, spot);
          if (hitscan && !(landing && this.clearLine(engine, active, landing, enemy))) {
            spot = { x, y: engine.grid.floorBelow(x, engine.grid.sizeY - 1, z) + 1, z };
            landing = this.landingAt(engine, active, spot);
          }
          if (!landing) continue;
          const away = distance3(landing, enemy.pos);
          if (weaponId === 'bat' && away > 3.8) continue;
          if (weaponId === 'dynamite' && (away > 4 || !hasSafeRetreatPath(engine, landing))) continue;
          if (hitscan && !this.clearLine(engine, active, landing, enemy)) continue;
          return spot;
        }
      }
    }
    return null;
  }

  /** Whether a shot from `from` would reach `enemy` before anything else. */
  private clearLine(engine: MatchEngine, active: UnitState, from: Vec3, enemy: UnitState): boolean {
    const eye = { x: from.x, y: from.y + 0.35, z: from.z };
    const to = { x: enemy.pos.x - eye.x, y: enemy.pos.y - eye.y, z: enemy.pos.z - eye.z };
    const far = Math.hypot(to.x, to.y, to.z);
    const dir = { x: to.x / far, y: to.y / far, z: to.z / far };
    if (raycastVoxels(engine.grid, eye, dir, far - 1).hit) return false;
    const first = raycastUnits(engine.units, eye, dir, far, active.id);
    return !first || first.unit.id === enemy.id;
  }

  /** Gun game under fog, with no enemy in sight: go and look, carrying only the one weapon. */
  private searchForEnemy(engine: MatchEngine, active: UnitState, weaponId: WeaponId): void {
    const target = this.searchTarget(engine, active);
    if (this.walkToward(engine, active, target)) return;
    const spot = this.teleportToSearch(engine, active, target);
    if (spot) return this.planTeleport(active, spot);
    const shot = this.buildSafeFallback(engine, active, weaponId, target);
    if (shot) {
      this.chosenPlan = { ...shot, targetUnitId: null, skip: false };
      this.enterAimingStage(AIM_MIN_TICKS, AIM_MAX_TICKS);
      return;
    }
    this.chosenPlan = null;
    this.stage = 'FIRING';
  }

  /** Where an enemy was last seen, else land far from your own balls, which is where beaten balls return. */
  private searchTarget(engine: MatchEngine, active: UnitState): Vec3 {
    const far = (p: Vec3) => Math.hypot(p.x - active.pos.x, p.z - active.pos.z);
    const seen = engine.fog
      .getLastKnownEnemyPositions(active.teamIndex, engine.units)
      .map((m) => m.pos)
      // in sight again and nobody there: that memory is stale
      .filter((p) => !engine.fog.isPointVisible(active.teamIndex, p))
      .sort((a, b) => far(a) - far(b))[0];
    if (seen) return seen;

    const { grid } = engine;
    const own = engine.units.filter((u) => u.alive && u.teamIndex === active.teamIndex);
    const cells: Array<{ pos: Vec3; room: number }> = [];
    const step = grid.strip ? 4 : 8;
    const zFirst = grid.strip ? Math.floor(grid.planeZ) : 10;
    const zEnd = grid.strip ? zFirst + 1 : grid.sizeZ - 10;
    for (let z = zFirst; z < zEnd; z += step) {
      for (let x = 10; x < grid.sizeX - 10; x += step) {
        const y = grid.getSurfaceY(x, z);
        if (y < engine.waterLevel + 1) continue;
        const pos = { x: x + 0.5, y: y + 1.5, z: grid.strip ? grid.planeZ : z + 0.5 };
        cells.push({ pos, room: Math.min(...own.map((u) => Math.hypot(u.pos.x - pos.x, u.pos.z - pos.z))) });
      }
    }
    const best = Math.max(0, ...cells.map((c) => c.room));
    const good = cells.filter((c) => c.room >= best * 0.75);
    return good[Math.floor(this.rng() * good.length)]?.pos ?? { ...active.pos };
  }

  /** The furthest place toward `target` that has been explored, if it is worth the turn. */
  private teleportToSearch(engine: MatchEngine, active: UnitState, target: Vec3): Vec3 | null {
    if (engine.teams[active.teamIndex].ammo.teleport <= 0) return null;
    const dx = target.x - active.pos.x;
    const dz = target.z - active.pos.z;
    const far = Math.hypot(dx, dz);
    if (far <= 10) return null;
    for (const part of [1, 0.85, 0.7, 0.55, 0.4, 0.3]) {
      for (const aside of engine.grid.strip ? [0] : [0, -8, 8]) {
        const x = active.pos.x + dx * part - (dz / far) * aside;
        const z = active.pos.z + dz * part + (dx / far) * aside;
        const spot = { x, y: engine.grid.floorBelow(x, engine.grid.sizeY - 1, z) + 1, z };
        const landing = this.landingAt(engine, active, spot);
        if (landing && far - Math.hypot(target.x - landing.x, target.z - landing.z) >= 10) return spot;
      }
    }
    return null;
  }

  /** The thrown or launched weapon's shot that lands nearest a target without hurting your own. */
  private buildSafeFallback(engine: MatchEngine, active: UnitState, weaponId: WeaponId, towards?: Vec3): Candidate | null {
    const team = engine.teams[active.teamIndex];
    if (!team || !LOBBED.includes(weaponId) || team.ammo[weaponId] <= 0) return null;
    const topEnemy = this.topTargets[0]?.unit;
    const topBuilding = this.topBuildings[0];
    const fallbackTargetPos: Vec3 | null =
      towards ??
      (topEnemy && topEnemy.alive
        ? topEnemy.pos
        : topBuilding
          ? topBuilding.aimPoint
          : null);
    if (!fallbackTargetPos) return null;
    const fallbackTargetId = topEnemy && topEnemy.alive ? topEnemy.id : '';

    const dx = fallbackTargetPos.x - active.pos.x;
    const dz = fallbackTargetPos.z - active.pos.z;
    const horizDist = Math.hypot(dx, dz);
    const def = WEAPONS[weaponId];

    let bestFallback: Candidate | null = null;
    let bestDistToEnemy = Infinity;

    for (const pitchDeg of [45, 60, 72, 30, 78]) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of [0.65, 0.85, 0.45, 0.95]) {
        const speed = def.minSpeed + (def.maxSpeed - def.minSpeed) * power;
        const estFlight = clamp(
          horizDist / (speed * cosP),
          0.2,
          engine.lowGravityActive ? 6.5 : 3.8,
        );
        const compX = fallbackTargetPos.x - 0.5 * engine.wind.x * def.windFactor * estFlight * estFlight;
        const compZ = fallbackTargetPos.z - 0.5 * engine.wind.z * def.windFactor * estFlight * estFlight;
        const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

        const cand: Candidate = {
          weaponId,
          targetUnitId: fallbackTargetId,
          aimYaw: yaw,
          aimPitch: pitchRad,
          power,
          fuseSeconds: def.defaultFuse,
        };

        const impact = this.rolloutProjectileImpact(engine, active, cand);
        if (!impact) {
          // Projectile flew into ocean — still safe (no self-damage), keep as distant fallback
          if (!bestFallback) {
            bestFallback = cand;
            bestDistToEnemy = 1000;
          }
          continue;
        }

        const evalImpact = scoreExplosionImpact(
          engine,
          active,
          impact,
          def.blastRadius,
          def.maxDamage,
          false,
          weaponId,
          this.cachedFortBuildings,
        );
        if (evalImpact.selfOrAllyPenalty > 0) {
          continue;
        }

        const distToTarget = distance3(impact, fallbackTargetPos);
        if (distToTarget < bestDistToEnemy) {
          bestDistToEnemy = distToTarget;
          bestFallback = cand;
        }
      }
    }

    return bestFallback;
  }

  private buildFogScoutPlan(engine: MatchEngine, active: UnitState): ChosenPlan | null {
    const team = engine.teams[active.teamIndex];
    if (!team || team.ammo.bazooka <= 0) return null;

    // 1. Prefer the nearest radar ping (approximate point, clamped inside the grid)
    let scoutTarget: Vec3 | null = null;
    const scan = engine.radarScan;
    if (scan && scan.pings.length > 0) {
      let bestPing = Infinity;
      for (const ping of scan.pings) {
        if (ping.distance >= bestPing) continue;
        bestPing = ping.distance;
        const x = clamp(scan.origin.x + Math.cos(ping.bearing) * ping.distance, 1, engine.grid.sizeX - 2);
        const z = clamp(scan.origin.z + Math.sin(ping.bearing) * ping.distance, 1, engine.grid.sizeZ - 2);
        scoutTarget = { x, y: engine.grid.getSurfaceY(x, z) + 1.5, z };
      }
    }

    // 2. Otherwise prefer remembered last-known enemy positions if any were spotted earlier
    const remembered = engine.fog.getLastKnownEnemyPositions(active.teamIndex, engine.units);
    if (!scoutTarget && remembered.length > 0) {
      let bestDist = Infinity;
      for (const mem of remembered) {
        const d = distance3(active.pos, mem.pos);
        if (d < bestDist) {
          bestDist = d;
          scoutTarget = mem.pos;
        }
      }
    }

    // 3. Otherwise probe the best unexplored dry landmass cell in mid/long range
    if (!scoutTarget) {
      let bestScore = -Infinity;
      // Side View: the plane's one row of cells.
      const strip = engine.grid.strip;
      const zFirst = strip ? Math.floor(engine.grid.planeZ) : 12;
      const zEnd = strip ? zFirst + 1 : engine.grid.sizeZ - 12;
      for (let z = zFirst; z < zEnd; z += 8) {
        for (let x = 12; x < engine.grid.sizeX - 12; x += 8) {
          if (engine.fog.getCellState(active.teamIndex, x, z) !== FOG_UNEXPLORED) continue;
          const sy = engine.grid.getSurfaceY(x, z);
          if (sy < engine.waterLevel + 1) continue;
          const dist = Math.hypot(x - active.pos.x, z - active.pos.z);
          if (dist < 14) continue;
          // Prefer unexplored islands in mid-range (26..64 voxels) + high ground
          const distScore = 60 - Math.abs(dist - 42);
          const score = distScore + sy * 0.6 + this.rng() * 12;
          if (score > bestScore) {
            bestScore = score;
            scoutTarget = { x: x + 0.5, y: sy + 1.5, z: strip ? engine.grid.planeZ : z + 0.5 };
          }
        }
      }
    }

    if (!scoutTarget) {
      return null;
    }

    const dx = scoutTarget.x - active.pos.x;
    const dz = scoutTarget.z - active.pos.z;
    const horizDist = Math.hypot(dx, dz);
    const bazDef = WEAPONS.bazooka;

    let bestCand: Candidate | null = null;
    let bestDist = Infinity;

    for (const pitchDeg of [45, 60, 35, 72]) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of [0.65, 0.85, 0.45, 0.95]) {
        const speed = bazDef.minSpeed + (bazDef.maxSpeed - bazDef.minSpeed) * power;
        const estFlight = clamp(horizDist / (speed * cosP), 0.3, 3.8);
        const compX = scoutTarget.x - 0.5 * engine.wind.x * estFlight * estFlight;
        const compZ = scoutTarget.z - 0.5 * engine.wind.z * estFlight * estFlight;
        const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

        const cand: Candidate = {
          weaponId: 'bazooka',
          targetUnitId: '',
          aimYaw: yaw,
          aimPitch: pitchRad,
          power,
          fuseSeconds: 0,
        };

        const impact = this.rolloutProjectileImpact(engine, active, cand);
        if (!impact) continue;

        const safety = scoreExplosionImpact(
          engine,
          active,
          impact,
          bazDef.blastRadius,
          bazDef.maxDamage,
          false,
          'bazooka',
          this.cachedFortBuildings,
        );
        if (safety.selfOrAllyPenalty > 0) continue;

        const d = distance3(impact, scoutTarget);
        if (d < bestDist) {
          bestDist = d;
          bestCand = cand;
        }
      }
    }

    if (!bestCand) {
      return null;
    }

    return {
      weaponId: 'bazooka',
      targetUnitId: null,
      aimYaw: bestCand.aimYaw,
      aimPitch: bestCand.aimPitch,
      power: bestCand.power,
      fuseSeconds: 0,
      skip: false,
    };
  }

  private findSafeNearbyCrate(engine: MatchEngine, active: UnitState): { id: string; pos: Vec3 } | null {
    let bestCrate: { id: string; pos: Vec3 } | null = null;
    let bestDist = CRATE_SEARCH_DIST;

    for (const crate of engine.crates) {
      if (crate.parachuting) continue;
      if (engine.fog.enabled && !engine.fog.isPointVisible(active.teamIndex, crate.pos)) {
        continue;
      }
      if (Math.abs(crate.pos.y - active.pos.y) > 2.5) continue;
      const dist = distance3(active.pos, crate.pos);
      if (dist > bestDist) continue;
      if (!isPathSafeForMove(engine, active.pos, crate.pos)) continue;

      bestDist = dist;
      bestCrate = { id: crate.id, pos: { ...crate.pos } };
    }

    return bestCrate;
  }

  private enterAimingStage(minTicks: number, maxTicks: number): void {
    this.stage = 'AIMING';
    this.aimTicks = 0;
    this.aimMinTicks = minTicks;
    this.aimMaxTicks = maxTicks;
    this.weaponSelectedForAim = false;
    this.firePulseSent = false;
    this.chargeReleased = false;
  }

  private tickMoving(engine: MatchEngine, active: UnitState): CpuCommand {
    if (this.brakingAfterMove) {
      this.brakeTicks++;
      const horizSpeed = Math.hypot(active.vel.x, active.vel.z);
      // On ice and oil a ball is still sliding after 10 ticks: wait for it, within reason.
      if (horizSpeed <= 0.5 || this.brakeTicks >= (horizSpeed > 1 ? 120 : 10)) {
        this.finishMoving(engine, active);
      }
      return makeIdleCommand();
    }

    this.moveTicks++;

    // a walk toward an enemy has no crate to lose
    const crateTaken = this.moveCrateId !== null && !engine.crates.some((c) => c.id === this.moveCrateId);

    if (!this.moveTarget || crateTaken || this.moveTicks > MAX_MOVE_TICKS) {
      this.beginPostMoveTransition(engine, active);
      return makeIdleCommand();
    }

    const dx = this.moveTarget.x - active.pos.x;
    const dz = this.moveTarget.z - active.pos.z;
    const horizDist = Math.hypot(dx, dz);

    if (horizDist <= 1.2) {
      this.beginPostMoveTransition(engine, active);
      return makeIdleCommand();
    }

    const dirX = dx / horizDist;
    const dirZ = dz / horizDist;

    // Re-check cliff/water and armed mine safety every tick
    if (!isStepDirectionSafe(engine, active.pos, dirX, dirZ, true, active.vel)) {
      this.beginPostMoveTransition(engine, active);
      return makeIdleCommand();
    }

    return {
      moveX: dirX,
      moveZ: dirZ,
      jump: false,
      aimDeltaYaw: 0,
      aimDeltaPitch: 0,
      fireHeld: false,
    };
  }

  private beginPostMoveTransition(engine: MatchEngine, active: UnitState): void {
    const movedDist = this.moveStartPos
      ? Math.hypot(active.pos.x - this.moveStartPos.x, active.pos.z - this.moveStartPos.z)
      : 0;
    const horizSpeed = Math.hypot(active.vel.x, active.vel.z);

    if (movedDist > 0.5 && horizSpeed > 0.5) {
      this.brakingAfterMove = true;
      this.brakeTicks = 0;
      return;
    }

    this.finishMoving(engine, active);
  }

  private finishMoving(engine: MatchEngine, active: UnitState): void {
    const movedDist = this.moveStartPos
      ? Math.hypot(active.pos.x - this.moveStartPos.x, active.pos.z - this.moveStartPos.z)
      : 0;

    this.moveTarget = null;
    this.moveCrateId = null;
    this.moveStartPos = null;
    this.brakingAfterMove = false;
    this.brakeTicks = 0;
    this.allowCrateMove = false;

    // a walk toward an enemy starts with no plan, so think even if it got nowhere
    if (movedDist > 0.5 || !this.chosenPlan) {
      // Re-run time-sliced THINKING from the settled post-move position (without re-entering MOVING)
      // so Shotgun LOS, ballistic clearance, and any newly collected crate ammo are evaluated accurately.
      this.startThinking(engine, active);
      return;
    }

    this.enterAimingStage(AIM_MIN_TICKS, AIM_MAX_TICKS);
  }

  private tickAiming(engine: MatchEngine, active: UnitState): CpuCommand {
    if (!this.chosenPlan || this.chosenPlan.skip) {
      this.stage = 'FIRING';
      return makeIdleCommand();
    }

    if (!this.weaponSelectedForAim) {
      engine.selectWeapon(this.chosenPlan.weaponId);
      if (
        (this.chosenPlan.weaponId === 'homing' || this.chosenPlan.weaponId === 'falcon') &&
        this.chosenPlan.homingTarget
      ) {
        engine.setHomingTarget(this.chosenPlan.homingTarget);
      }
      if (
        WEAPONS[this.chosenPlan.weaponId].hasFuse &&
        this.chosenPlan.weaponId !== 'holy_grenade'
      ) {
        engine.fuseSeconds = this.chosenPlan.fuseSeconds;
      }
      this.weaponSelectedForAim = true;
    }

    const strip = engine.grid.strip;
    const targetYaw = this.chosenPlan.aimYaw;
    // Side View ignores yaw input: turn round with one tick of walk input, on the first aim tick only.
    // `>= 0` matches snapYawToPlane, so a yaw with sin 0 still turns to +x.
    if (strip && this.aimTicks === 0 && snapYawToPlane(targetYaw) !== active.yaw) {
      this.aimTicks++;
      return { ...makeIdleCommand(), moveX: Math.sin(targetYaw) >= 0 ? 1 : -1, turnOnly: true };
    }

    this.aimTicks++;

    const targetPitch = clamp(this.chosenPlan.aimPitch, aimPitchMinFor(strip), AIM_PITCH_MAX);
    const yawDiff = strip ? 0 : wrapAngle(targetYaw - active.aimYaw);
    const pitchDiff = targetPitch - active.aimPitch;

    let yawStep: number;
    let pitchStep: number;

    if (this.aimTicks >= this.aimMaxTicks - 1) {
      yawStep = yawDiff;
      pitchStep = pitchDiff;
    } else {
      yawStep =
        Math.abs(yawDiff) < 0.01 ? yawDiff : clamp(yawDiff * 0.22, -0.14, 0.14);
      pitchStep =
        Math.abs(pitchDiff) < 0.01 ? pitchDiff : clamp(pitchDiff * 0.22, -0.1, 0.1);
    }

    const alignTol = this.chosenPlan.weaponId === 'sniper' ? 0.002 : 0.015;
    const aligned =
      Math.abs(yawDiff - yawStep) < alignTol && Math.abs(pitchDiff - pitchStep) < alignTol;
    if ((this.aimTicks >= this.aimMinTicks && aligned) || this.aimTicks >= this.aimMaxTicks) {
      yawStep = yawDiff;
      pitchStep = pitchDiff;
      this.stage = 'FIRING';
      this.firePulseSent = false;
      this.chargeReleased = false;
    }

    return {
      moveX: 0,
      moveZ: 0,
      jump: false,
      aimDeltaYaw: yawStep,
      aimDeltaPitch: pitchStep,
      fireHeld: false,
    };
  }

  private tickFiring(engine: MatchEngine, active: UnitState): CpuCommand {
    if (!this.chosenPlan || this.chosenPlan.skip) {
      return { ...makeIdleCommand(), triggerSkip: true };
    }

    const team = engine.teams[active.teamIndex];
    const weaponId = this.chosenPlan.weaponId;
    if (!team || team.ammo[weaponId] <= 0) {
      return { ...makeIdleCommand(), triggerSkip: true };
    }

    if (weaponId === 'teleport') {
      return { ...makeIdleCommand(), triggerTeleport: this.chosenPlan.teleportTo };
    }

    if (weaponId === 'airstrike' || weaponId === 'napalm_strike') {
      if (engine.selectedWeapon !== weaponId) {
        engine.selectWeapon(weaponId);
      }
      const target = this.chosenPlan.airstrikeTarget ?? { ...active.pos };
      const sweepYaw = this.chosenPlan.airstrikeSweepYaw ?? 0;
      return {
        ...makeIdleCommand(),
        triggerAirstrike: {
          target: { ...target },
          sweepYaw,
          weaponId,
        },
      };
    }

    if (isPlacementSuper(weaponId) && this.chosenPlan.superTarget) {
      if (engine.selectedWeapon !== weaponId) {
        engine.selectWeapon(weaponId);
      }
      this.lastSuperRoundByTeam.set(active.teamIndex, engine.roundNumber);
      return {
        ...makeIdleCommand(),
        triggerSuperStrike: { target: { ...this.chosenPlan.superTarget }, weaponId },
      };
    }

    if (engine.selectedWeapon !== weaponId) {
      engine.selectWeapon(weaponId);
    }

    if (weaponId === 'falcon' && this.chosenPlan.homingTarget) {
      engine.setHomingTarget(this.chosenPlan.homingTarget);
    }

    const def = WEAPONS[weaponId];

    if (def.chargeable) {
      if (this.chargeReleased) {
        return makeIdleCommand();
      }
      if (engine.isCharging && engine.chargeRatio >= this.chosenPlan.power) {
        this.chargeReleased = true;
        return { ...makeIdleCommand(), fireHeld: false };
      }
      return { ...makeIdleCommand(), fireHeld: true };
    }

    // Instant / pulse weapons: shotgun, dynamite, mine, bat, instant supers
    if (!this.firePulseSent) {
      this.firePulseSent = true;
      if (isSuperWeapon(weaponId)) {
        this.lastSuperRoundByTeam.set(active.teamIndex, engine.roundNumber);
      }
      return { ...makeIdleCommand(), fireHeld: true };
    }

    // If still in ACTING on the tick after a pulse (e.g. prevFireHeld was true), release to allow clean re-trigger
    this.firePulseSent = false;
    return { ...makeIdleCommand(), fireHeld: false };
  }

  private tickCritterControl(engine: MatchEngine): CpuCommand {
    const critter = engine.getControlledCritter();
    if (!critter) {
      this.lastCritterFireHeld = false;
      return makeIdleCommand();
    }

    const visibleEnemies: UnitState[] = [];
    const allies: UnitState[] = [];
    for (const unit of engine.units) {
      if (!unit.alive || unit.frozen) continue;
      if (unit.teamIndex === critter.ownerTeamIndex) {
        allies.push(unit);
      } else if (
        !engine.fog.enabled ||
        engine.fog.isUnitVisibleToTeam(critter.ownerTeamIndex, unit)
      ) {
        visibleEnemies.push(unit);
      }
    }

    if (critter.kind === 'ram') {
      let dEnemy = Infinity;
      for (const enemy of visibleEnemies) {
        const d = distance3(critter.pos, enemy.pos);
        if (d < dEnemy) dEnemy = d;
      }
      const wantDetonate =
        critter.age >= CRITTER_RAM_DETONATE_AGE &&
        dEnemy <= CRITTER_RAM_DETONATE_DIST &&
        isSafeToDetonateCritter(allies, critter.pos, critter.blastRadius);
      const fireHeld = wantDetonate && !this.lastCritterFireHeld;
      this.lastCritterFireHeld = fireHeld;
      return { ...makeIdleCommand(), fireHeld };
    }

    if (critter.kind === 'hussar') {
      if (!critter.flying) {
        const wantDeploy = critter.age >= CRITTER_HUSSAR_DEPLOY_AGE;
        const fireHeld = wantDeploy && !this.lastCritterFireHeld;
        this.lastCritterFireHeld = fireHeld;
        return { ...makeIdleCommand(), fireHeld };
      }

      const preferredId = this.chosenPlan?.targetUnitId ?? null;
      const preferredTarget = preferredId
        ? visibleEnemies.find((u) => u.id === preferredId) ?? null
        : null;
      let nearestEnemy: UnitState | null = null;
      let nearestEnemyDist = Infinity;
      for (const enemy of visibleEnemies) {
        const d = distance3(critter.pos, enemy.pos);
        if (d < nearestEnemyDist) {
          nearestEnemyDist = d;
          nearestEnemy = enemy;
        }
      }

      const target = preferredTarget ?? nearestEnemy;

      if (!target) {
        this.lastCritterFireHeld = false;
        return makeIdleCommand();
      }

      const dx = target.pos.x - critter.pos.x;
      const dy = target.pos.y - critter.pos.y;
      const dz = target.pos.z - critter.pos.z;
      const horiz = Math.hypot(dx, dz);
      const desiredYaw = Math.atan2(dx, dz);
      const desiredPitch = Math.atan2(dy, Math.max(0.001, horiz));
      const aimDeltaYaw = clamp(
        wrapAngle(desiredYaw - critter.yaw),
        -CRITTER_HUSSAR_MAX_YAW_STEP,
        CRITTER_HUSSAR_MAX_YAW_STEP,
      );
      const aimDeltaPitch = clamp(
        desiredPitch - critter.pitch,
        -CRITTER_HUSSAR_MAX_PITCH_STEP,
        CRITTER_HUSSAR_MAX_PITCH_STEP,
      );

      const targetDist = Math.min(distance3(critter.pos, target.pos), nearestEnemyDist);
      const wantDetonate =
        critter.flightAge >= CRITTER_HUSSAR_DETONATE_FLIGHT_AGE &&
        targetDist <= CRITTER_HUSSAR_DETONATE_DIST &&
        isSafeToDetonateCritter(allies, critter.pos, critter.blastRadius);
      const fireHeld = wantDetonate && !this.lastCritterFireHeld;
      this.lastCritterFireHeld = fireHeld;

      return {
        moveX: 0,
        moveZ: 0,
        jump: false,
        aimDeltaYaw,
        aimDeltaPitch,
        fireHeld,
      };
    }

    this.lastCritterFireHeld = false;
    return makeIdleCommand();
  }

  private prepareShotgunSecondShot(engine: MatchEngine, active: UnitState): void {
    this.shotgunSecondShotPrepared = true;
    const enemies = this.scoreEnemies(engine, active);
    const fortSnapshot = engine.forts;
    this.cachedFortBuildings = fortSnapshot ? fortSnapshot.buildings : undefined;
    const buildings = fortSnapshot
      ? this.collectVisibleEnemyBuildings(engine, active, fortSnapshot)
      : [];

    if (enemies.length === 0 && buildings.length === 0) {
      this.chosenPlan = {
        weaponId: 'shotgun',
        targetUnitId: null,
        aimYaw: active.aimYaw,
        aimPitch: active.aimPitch,
        power: 0,
        fuseSeconds: 0,
        skip: true,
      };
      this.stage = 'FIRING';
      return;
    }

    // Prefer highest-scored clear shotgun LOS target across enemy units and visible Fort buildings
    let chosen: Candidate | null = null;
    for (const entry of enemies) {
      const cand = this.evaluateShotgunCandidate(engine, active, entry.unit);
      if (cand && (!chosen || (cand.preScored ?? 0) > (chosen.preScored ?? 0))) {
        chosen = cand;
      }
    }
    for (const sb of buildings) {
      const cand = this.evaluateBuildingHitscanCandidate(engine, active, sb, 'shotgun');
      if (cand && (!chosen || (cand.preScored ?? 0) > (chosen.preScored ?? 0))) {
        chosen = cand;
      }
    }

    const fallbackPos: Vec3 = enemies[0]?.unit.pos ?? buildings[0].aimPoint;
    const targetUnit = chosen
      ? chosen.targetUnitId
        ? engine.units.find((u) => u.id === chosen.targetUnitId) ?? null
        : null
      : enemies[0]?.unit ?? null;
    const targetPos = targetUnit ? targetUnit.pos : fallbackPos;

    const originY = active.pos.y + 0.25;
    const dx = targetPos.x - active.pos.x;
    const dy = targetPos.y - originY;
    const dz = targetPos.z - active.pos.z;
    const horiz = Math.hypot(dx, dz);

    const baseYaw = chosen ? chosen.aimYaw : Math.atan2(dx, dz);
    const basePitch = chosen
      ? chosen.aimPitch
      : clamp(Math.atan2(dy, Math.max(0.05, horiz)), aimPitchMinFor(engine.grid.strip), AIM_PITCH_MAX);

    const difficulty: CpuDifficulty =
      engine.teams[active.teamIndex]?.cpuDifficulty ?? 'normal';
    const jitter = DIFFICULTY_JITTER[difficulty];

    this.chosenPlan = {
      weaponId: 'shotgun',
      targetUnitId: targetUnit ? targetUnit.id : null,
      aimYaw: wrapAngle(baseYaw + (this.rng() * 2 - 1) * jitter.angleRad),
      aimPitch: clamp(
        basePitch + (this.rng() * 2 - 1) * jitter.angleRad,
        aimPitchMinFor(engine.grid.strip),
        AIM_PITCH_MAX,
      ),
      power: 0,
      fuseSeconds: 0,
      skip: false,
    };

    this.enterAimingStage(SHOTGUN_SECOND_AIM_MIN_TICKS, SHOTGUN_SECOND_AIM_MAX_TICKS);
  }

  // ponytail: straight at the nearest dry land, jumping where stuck; needs a path search if balls drown below cliffs
  private wadeAshore(engine: MatchEngine, active: UnitState): CpuCommand {
    const { grid } = engine;
    let near = Infinity;
    let to = { x: 0, z: 0 };
    for (let z = grid.strip ? grid.planeZ : 0.5; z < (grid.strip ? grid.planeZ + 1 : grid.sizeZ); z += 3) {
      for (let x = 0.5; x < grid.sizeX; x += 3) {
        const d = Math.hypot(x - active.pos.x, z - active.pos.z);
        // land that goes down into the water, not a rock hanging over it
        if (d > 0.01 && d < near && grid.getSurfaceY(x, z) + 1 >= engine.waterLevel && grid.isSolid(x, engine.waterLevel - 1, z)) {
          near = d;
          to = { x: (x - active.pos.x) / d, z: (z - active.pos.z) / d };
        }
      }
    }
    const stuck = active.grounded && Math.hypot(active.vel.x, active.vel.z) < 1;
    return { ...makeIdleCommand(), moveX: to.x, moveZ: to.z, jump: stuck, reel: 1 };
  }

  private computeRetreatCommand(engine: MatchEngine): CpuCommand {
    const active = engine.getActiveUnit();
    if (!active || !active.alive) {
      return makeIdleCommand();
    }

    // Collect active hazards: fuse projectiles (dynamite/grenade/cluster) and triggered or nearby mines
    const hazards: Array<{ pos: Vec3; id: string; safeRadius: number }> = [];
    for (const proj of engine.projectiles) {
      hazards.push({
        pos: proj.pos,
        id: proj.id,
        safeRadius: Math.max(8.5, proj.blastRadius + 3.0),
      });
    }
    for (const mine of engine.mines) {
      if (mine.triggered || !mine.armed) {
        hazards.push({
          pos: mine.pos,
          id: mine.id,
          safeRadius: Math.max(6.5, WEAPONS.mine.blastRadius + 3.0),
        });
      }
    }

    if (hazards.length === 0) {
      return makeIdleCommand();
    }

    let nearest = hazards[0];
    let nearestDist = distance3(active.pos, nearest.pos);
    for (let i = 1; i < hazards.length; i++) {
      const d = distance3(active.pos, hazards[i].pos);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = hazards[i];
      }
    }

    // Already well outside hazard blast radius — stop safely to avoid wandering near edges
    if (nearestDist >= nearest.safeRadius + 2.5) {
      return makeIdleCommand();
    }

    // Sliding towards the sea or a drop: push back first, since a turn away would still carry the ball on.
    const { x: vx, z: vz } = active.vel;
    const speed = Math.hypot(vx, vz);
    if (speed > 0.5 && isSlippery(engine.grid, active.pos) && !isStepDirectionSafe(engine, active.pos, vx, vz, false, active.vel)) {
      return { ...makeIdleCommand(), moveX: -vx / speed, moveZ: -vz / speed };
    }

    const refFloor = getUnitFloorY(engine, active.pos);
    let bestDir: { x: number; z: number } | null = null;
    let bestScore = -Infinity;

    for (const { x: dx, z: dz } of engine.grid.strip ? STRIP_HEADINGS : COMPASS_16) {
      // Must have dry ground (surfaceY >= waterLevel + 1) and no sheer drop (> 4) at 1..2.6 voxels ahead
      if (!isStepDirectionSafe(engine, active.pos, dx, dz, false, active.vel)) {
        continue;
      }

      const probeX = active.pos.x + dx * 2.5;
      const probeZ = active.pos.z + dz * 2.5;
      const probeSurf = groundYAt(engine, probeX, probeZ, refFloor + PROBE_RISE);
      const probePos: Vec3 = { x: probeX, y: probeSurf + 1 + UNIT_COLLISION_RADIUS, z: probeZ };

      // Check armed/triggered OTHER mines so we don't run into another mine
      let minePenalty = 0;
      for (const mine of engine.mines) {
        if (mine.id === nearest.id) continue;
        if (!mine.armed && !mine.triggered) continue;
        const currMineDist = distance3(active.pos, mine.pos);
        const nextMineDist = distance3(probePos, mine.pos);
        if (nextMineDist < MINE_AVOID_DIST && nextMineDist < currMineDist) {
          minePenalty += 80;
        }
      }

      // Check wall climb obstruction at 1.2 voxels ahead
      const nearX = active.pos.x + dx * 1.2;
      const nearSurf = groundYAt(engine, nearX, active.pos.z + dz * 1.2, refFloor + PROBE_RISE);
      const wallPenalty = nearSurf - refFloor > 1 ? 25 : 0;

      // Primary reward: distance gained away from nearest active hazard
      const nextHazardDist = Math.hypot(probeX - nearest.pos.x, probeZ - nearest.pos.z);
      const currHazardDist = Math.hypot(
        active.pos.x - nearest.pos.x,
        active.pos.z - nearest.pos.z,
      );
      let score = (nextHazardDist - currHazardDist) * 18;

      // Bonus for open dry runway further ahead (4 and 6 voxels) so CPU picks inland routes over dead-end cliffs
      if (isTileDryAndSafe(engine, active.pos.x + dx * 4.0, active.pos.z + dz * 4.0, refFloor)) {
        score += 12;
      }
      if (isTileDryAndSafe(engine, active.pos.x + dx * 6.0, active.pos.z + dz * 6.0, refFloor)) {
        score += 8;
      }

      score -= minePenalty + wallPenalty;

      if (score > bestScore) {
        bestScore = score;
        bestDir = { x: dx, z: dz };
      }
    }

    if (!bestDir) {
      return makeIdleCommand();
    }

    return {
      moveX: bestDir.x,
      moveZ: bestDir.z,
      jump: false,
      aimDeltaYaw: 0,
      aimDeltaPitch: 0,
      fireHeld: false,
    };
  }
}
