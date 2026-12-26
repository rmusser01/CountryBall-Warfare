import { CUSTOM_WATER_MAX, CUSTOM_WATER_MIN } from '../core/Types';
import { UNLIMITED } from './Rules';
import { recomputeFortSlotNeighbors, validateCustomFortSlots } from '../voxel/FortSlotGraph';
import { applyExplosion } from '../physics/Explosion';
import { addPendingDamage, effectiveHp } from '../physics/Damage';
import { applyKnockback, isSlippery, MOVE_SPEED, rangedPush, stepFallingObject, stepProjectile, stepUnitMovement } from '../physics/PhysicsStepper';
import { raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import { resolveCountryMap } from '../voxel/CountryShapes';
import {
  collectTeamSpawnAnchors,
  generateFortArena,
  type StrongholdSpec,
} from '../voxel/FortMapGenerator';
import { generateIsland } from '../voxel/IslandGenerator';
import { createRng } from '../voxel/Prng';
import { rangeSpots } from './Practice';
import { findSpawnPoints, inlandSpotTiers, standingSpots } from '../voxel/SpawnValidator';
import { GUN_LADDER, gunAmmo, scoreTurn } from './GunGame';
import { generateStrip, resolveStripStyle } from '../voxel/StripGenerator';
import { VoxelGrid } from '../voxel/VoxelGrid';
import { stampBridgeVoxels, validateBridgePlacement } from './BridgeBuilder';
import { CritterSystem, type CritterStepCallbacks } from './CritterSystem';
import { DisasterSystem, type DisasterCallbacks } from './DisasterSystem';
import { DEFAULT_FOG_VISION_RADIUS, FogOfWar } from './FogOfWar';
import { FORT_MAX_COLLAPSE_QUEUE, FortSystem, type FortDamageResult } from './FortSystem';
import { bounceSpeed, landsOn, nextBounce, POGO_STEER_RATE, STOMP_LIFT, stompDamage } from './Pogo';
import { backflip, climbLeap, held, ignoresKeys, startLeap, startLongJump, steerLeap, type Leap } from './Leap';
import { GAS_CLOUD_RADIUS, HazardSystem, type HazardStepCallbacks } from './HazardSystem';
import { scanRadar } from './Radar';
import { drowns, isShoes, isSubmerged, SHOES, shoeTurns, swims, wears } from '../physics/Shoes';
import { ballNames, pickQuip, resolveNation } from './Roster';
import { attachRope, findRopeHold, ledgeAbove, stepRope } from '../physics/RopePhysics';
import { holdOnPlane, planarDir, snapYawToPlane, STRIP_SEA_MARGIN } from '../voxel/StripPlane';
import {
  AIM_PITCH_MAX,
  BLOWTORCH_PITCH_MAX,
  BLOWTORCH_PITCH_MIN,
  aimPitchMinFor,
  FIXED_DT,
  getBoardPreset,
  seaOf,
  type StripStyleId,
  INITIAL_WATER_LEVEL,
  scaleBallSize,
  UNIT_COLLISION_RADIUS,
  UNIT_MAX_HP,
  UNIT_START_HP,
  DEATH_ANIM_SECONDS,
  VoxelMaterial,
  type ActiveToolState,
  type BridgeShape,
  type ConstructibleFortKind,
  type CrateState,
  type CritterState,
  type CustomSpawnPin,
  type DisasterKind,
  type DisasterState,
  type FireEmberState,
  type FortSlotDef,
  type FortStateView,
  type GasCloudState,
  type MapSizeId,
  type MatchConfig,
  type MatchStats,
  type MatchView,
  type MineState,
  type PlayerInput,
  type ProjectileState,
  type RadarScan,
  type QuipCategory,
  type ResolvedCountryMap,
  type ShoeId,
  type SimEvent,
  type TeamState,
  type TurnPhase,
  type UnitState,
  type Vec3,
  type WeaponId,
  fullHp,
} from './Types';
import { TORPEDO_SPEED } from '../physics/PhysicsStepper';
import { createFortsTeamAmmo, createInitialTeamAmmo, GUNS, SKY_WEAPONS, SUPER_WEAPONS, WEAPON_ORDER, RETREAT_TIMING, ROPE_LATCHES, ROPE_REST_SECONDS, SKIPPING_WEAPONS, UNDERWATER_WEAPONS, WEAPONS } from './Weapons';

const TURN_INTRO_DURATION = 1.2;
const TURN_END_DURATION = 1.2;
export const CHARGE_DURATION = 1.1;
/** Online: a client-reported release charge counts only within this much hold time of the server's. */
export const CHARGE_REPORT_WINDOW_SECONDS = 0.08;
const EARLY_JUMP_SECONDS = 0.15;
const SHOTGUN_RANGE = GUNS.shotgun.range;
const SHOTGUN_LIFT = 0.35;
const BAT_RANGE = 4.4;
const BAT_CONE_DOT = 0.1;
const BAT_LIFT = 0.5;
const CRATE_PICKUP_DIST = 2.2;
const CRATE_HEALTH_AMOUNT = 25;
const CRATE_DROP_HEIGHT = 18;
const CRATE_PARACHUTE_SPEED = 12;
const CRATE_DROP_TIMEOUT = 2.5;
const CRATE_RADIUS = 0.85;
const CRATE_BLAST_RADIUS = 3.0;
const CRATE_BLAST_DAMAGE = 25;
const CRATE_BLAST_KNOCKBACK = 18;
const MAX_CRATES = 4;
const MINE_RADIUS = 0.55;
const MINE_TRIGGER_DIST = 3.2;
const MINE_ARM_TIME = 3.0;
const MINE_FUSE_TIME = 1.5;
const DYNAMITE_RADIUS = 0.45;
const AIRSTRIKE_BOMB_COUNT = 5;
const AIRSTRIKE_SPACING = 3.8;
const AIRSTRIKE_DROP_SPEED = -6;
const CLUSTER_BOMBLET_COUNT = 5;
const CLUSTER_BOMBLET_RADIUS = 2.6;
const CLUSTER_BOMBLET_DAMAGE = 20;
const CLUSTER_BOMBLET_KNOCKBACK = 18;
const RESOLVING_SAFETY_TIMEOUT = 15.0;
const SUDDEN_DEATH_WATER_STEP = 2.5;
export const DEFAULT_SAFETY_FUSE = 12.0;
/** Seconds a Depth Charge let go under water waits on the bottom, as long as its retreat. */
const DEPTH_CHARGE_WAIT = WEAPONS.depth_charge.retreatSeconds;
const MAX_WIND_STRENGTH = 10.0;
const CHAIN_REACTION_PADDING = 1.0;

const BLOWTORCH_DURATION = 2.6;
const BLOWTORCH_SPEED = 6.5;
const BLOWTORCH_RADIUS = 2.0;
const BLOWTORCH_CARVE_STEP = 0.75;
const BLOWTORCH_BURN_RANGE = 3.0;
const BLOWTORCH_BURN_COOLDOWN = 0.55;
const BLOWTORCH_NOZZLE_OFFSET = 1.15;
const BLOWTORCH_TURN_RATE = 1.8;

const DRILL_DURATION = 2.6;
const DRILL_SPEED = 5.5;
const DRILL_RADIUS = 2.2;
const DRILL_CARVE_STEP = 0.75;
const FORT_DIG_TOOL_VOXEL_DAMAGE = 6;

const JETPACK_MAX_FUEL = 4.5;
const JETPACK_THRUST_ACCEL = 48; // offsets GRAVITY=32 for crisp +16 upward climb
const JETPACK_MAX_UP_SPEED = 11.5;
const JETPACK_STEER_SPEED = 11.5;

const SNIPER_RANGE = GUNS.sniper.range;
const MORTAR_SHRAPNEL_COUNT = 4;
const MORTAR_SHRAPNEL_RADIUS = 2.4;
const MORTAR_SHRAPNEL_DAMAGE = 18;
const MORTAR_SHRAPNEL_KNOCKBACK = 15;
const BANANA_MINI_COUNT = 6;
const BANANA_MINI_RADIUS = 3.8;
const BANANA_MINI_DAMAGE = 40;
const BANANA_MINI_KNOCKBACK = 26;
const HOLY_CHOIR_DURATION = 1.4;
export const HOMING_CLIMB_SECONDS = 0.35;
/** Projectiles spawn this far along the aim from the aim origin, which sits this high above the unit. */
export const MUZZLE_OFFSET = 1.3;
export const AIM_ORIGIN_HEIGHT = 0.35;
const HOMING_MAX_STEER_SECONDS = 3.5;
const HOMING_TURN_RATE = 4.5;
const HOMING_PROXIMITY_DETONATE = 1.4;
const POLAND_CLIMB_SECONDS = 1.1;
const POLAND_DIVE_SPEED = 52;

const SMG_SHOT_COUNT = 10;
const SMG_SHOT_INTERVAL = 0.08;
const SMG_RANGE = GUNS.smg.range;
const SMG_SPREAD_RAD = 0.032;
export const SMG_RECOIL_PITCH = 0.014;

const UPPERCUT_CARVE_RADIUS = 2.2;
const UPPERCUT_RANGE_HORIZ = 2.8;
const UPPERCUT_NEAR_DIST = 1.6;
const UPPERCUT_DY_MIN = -1.5;
const UPPERCUT_DY_MAX = 3.2;
const UPPERCUT_CONE_DOT = 0.05;
const UPPERCUT_SELF_LIFT = 13.0;
const UPPERCUT_SELF_FWD = 3.0;

const POKE_RANGE = 2.6;
const POKE_CONE_DOT = 0.15;
const POKE_NEAR_DIST = 1.2;

const AXE_RANGE = 2.7;
const AXE_CONE_DOT = 0.1;
const AXE_NEAR_DIST = 1.2;

const STICKY_SURFACE_OFFSET = 0.28;
const MOLOTOV_EMBER_COUNT = 12;
const NAPALM_EMBER_COUNT = 6;

const LOW_GRAVITY_SCALE = 0.48;
const PARACHUTE_MAX_FALL_SPEED = 2.5;
const PARACHUTE_STEER_SPEED = 5.5;
const PARACHUTE_WIND_FACTOR = 0.45;
const PARACHUTE_AUTO_DEPLOY_VY = -2.5;

const SUPER_WEAPON_CRATE_CHANCE = 0.06;
const NUKE_RADIATION_DAMAGE = 5;
const NUKE_WATER_RISE = 3.5;
const MAX_WATER_LEVEL_RATIO = 0.6;
const METEOR_BLAST_RADIUS = 4.5;
const METEOR_DAMAGE = 45;
const METEOR_KNOCKBACK = 24;
const METEOR_EMBER_COUNT = 2;

export const CRATE_WEAPON_POOL: readonly WeaponId[] = [
  'cluster',
  'mortar',
  'homing',
  'falcon',
  'airstrike',
  'napalm_strike',
  'sniper',
  'smg',
  'battle_axe',
  'banana',
  'holy_grenade',
  'poland_rocket',
  'molotov',
  'mustard_gas',
  'sticky_clay',
  'torpedo',
  'depth_charge',
  'ram',
  'hussar',
  'babushka',
  'bison',
  'dynamite',
  'mine',
  'blowtorch',
  'drill',
  'jetpack',
  'pogo',
  'teleport',
  'girder',
  'parachute',
  'freeze',
  'low_gravity',
  'double_damage',
  'radar',
  ...SHOES,
];

/** Fog-off matches never roll radar, so existing seeds draw identical crates. */
export const CRATE_WEAPON_POOL_NO_FOG: readonly WeaponId[] = CRATE_WEAPON_POOL.filter((w) => w !== 'radar');

interface PendingExplosion {
  pos: Vec3;
  radius: number;
  maxDamage: number;
  knockback: number;
  attackerTeamIndex: number | null;
  source: string;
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

function scale3(v: Vec3, k: number): Vec3 {
  return { x: v.x * k, y: v.y * k, z: v.z * k };
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 1e-8) {
    return { x: 0, y: 1, z: 0 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function getAimDirection(yaw: number, pitch: number): Vec3 {
  const cosP = Math.cos(pitch);
  return {
    x: Math.sin(yaw) * cosP,
    y: Math.sin(pitch),
    z: Math.cos(yaw) * cosP,
  };
}

function distance3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function rotateDirectionToward(curDir: Vec3, targetDir: Vec3, maxAngle: number): Vec3 {
  const dot = clamp(
    curDir.x * targetDir.x + curDir.y * targetDir.y + curDir.z * targetDir.z,
    -1,
    1,
  );
  const angle = Math.acos(dot);
  if (angle <= maxAngle || angle < 1e-6) {
    return targetDir;
  }
  if (angle < Math.PI - 1e-4) {
    const sinA = Math.sin(angle);
    const w0 = Math.sin(angle - maxAngle) / sinA;
    const w1 = Math.sin(maxAngle) / sinA;
    return normalize3({
      x: curDir.x * w0 + targetDir.x * w1,
      y: curDir.y * w0 + targetDir.y * w1,
      z: curDir.z * w0 + targetDir.z * w1,
    });
  }
  const ref = Math.abs(curDir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const ortho = normalize3({
    x: curDir.y * ref.z - curDir.z * ref.y,
    y: curDir.z * ref.x - curDir.x * ref.z,
    z: curDir.x * ref.y - curDir.y * ref.x,
  });
  const c = Math.cos(maxAngle);
  const s = Math.sin(maxAngle);
  return normalize3({
    x: curDir.x * c + ortho.x * s,
    y: curDir.y * c + ortho.y * s,
    z: curDir.z * c + ortho.z * s,
  });
}

/**
 * Authoritative pure-TypeScript match simulation engine.
 * Drives the full turn state machine, all 26 weapons & tools, hazards, mines, crates, wind, and Sudden Death.
 */
export class MatchEngine implements MatchView {
  readonly grid: VoxelGrid;
  readonly config: MatchConfig;
  readonly fog: FogOfWar;
  readonly resolvedCountryMap: ResolvedCountryMap | null;
  private readonly countryOwnerMask: Int8Array | null;

  phase: TurnPhase = 'TURN_INTRO';
  roundNumber = 1;
  turnCount = 0;
  waterLevel = INITIAL_WATER_LEVEL;
  wind: { x: number; z: number; strength: number; angle: number } = {
    x: 0,
    z: 0,
    strength: 0,
    angle: 0,
  };

  teams: TeamState[] = [];
  units: UnitState[] = [];
  projectiles: ProjectileState[] = [];
  mines: MineState[] = [];
  crates: CrateState[] = [];

  activeTeamIndex = 0;
  activeUnitId: string | null = null;
  selectedWeapon: WeaponId = 'bazooka';
  /** Each team's weapon when its last turn ended, so one team's pick never carries to another. */
  private readonly lastWeaponByTeam = new Map<number, WeaponId>();
  private readonly homeSpots = new Map<string, Vec3>();
  private practiceWater = 0;
  /** Gun game is off in Forts and on the practice range. */
  private readonly gunGame: boolean;
  /** Gun game: who was standing as the turn began, to see whom the turn beat. */
  private aliveAtTurnStart = new Set<string>();
  fuseSeconds: number = WEAPONS.grenade.defaultFuse;
  turnTimer: number;
  retreatTimer = 0;
  phaseTimer = TURN_INTRO_DURATION;
  private deathHoldTimer = 0;
  chargeRatio = 0;
  isCharging = false;
  shotgunShotsLeft: number = WEAPONS.shotgun.shotsPerTurn;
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
  /** The active ball's jump in flight; null on the ground, when knocked or with a tool out. */
  private leap: Leap | null = null;
  radarScan: RadarScan | null = null;
  homingTarget: Vec3 | null = null;
  suddenDeathActive = false;
  winnerTeamIndex: number | null = null;
  isDraw = false;
  stats: MatchStats;

  private readonly rng: () => number;
  private readonly events: SimEvent[] = [];
  private readonly hazards = new HazardSystem();
  private readonly critters = new CritterSystem();
  private readonly critterCallbacks: CritterStepCallbacks = {
    onExplode: (critter) => {
      this.triggerExplosion(
        critter.pos,
        critter.blastRadius,
        critter.maxDamage,
        critter.knockbackStrength,
        critter.ownerTeamIndex,
        critter.kind,
      );
    },
    onDrown: (critter) => {
      this.events.push({
        type: 'SPLASH',
        pos: { x: critter.pos.x, y: this.waterLevel, z: critter.pos.z },
      });
    },
    onHop: (critter) => {
      this.events.push({
        type: 'CRITTER_HOP',
        kind: critter.kind,
        pos: { ...critter.pos },
      });
    },
    onWingDeploy: (critter) => {
      this.events.push({
        type: 'CRITTER_WING_DEPLOY',
        critterId: critter.id,
        pos: { ...critter.pos },
      });
    },
    onSpawn: (critter) => {
      this.events.push({
        type: 'CRITTER_LAUNCH',
        kind: critter.kind,
        pos: { ...critter.pos },
      });
    },
    onMineTriggered: (mine) => {
      mine.fuseTimer = MINE_FUSE_TIME;
      this.resolveIdleTimer = 0;
      this.events.push({
        type: 'MINE_TRIGGERED',
        mineId: mine.id,
        pos: { ...mine.pos },
      });
    },
  };
  private readonly disasters = new DisasterSystem();
  private readonly disasterCallbacks: DisasterCallbacks = {
    explode: (pos, radius, maxDamage, knockback, ownerTeamIndex, source, remainingDamage) => {
      this.triggerExplosion(pos, radius, maxDamage, knockback, ownerTeamIndex, source, remainingDamage);
    },
    directDamage: (unit, amount, ownerTeamIndex, source) => {
      this.resolveIdleTimer = 0;
      this.applyDirectDamage(unit, amount, ownerTeamIndex, source);
    },
    spawnMeteor: (origin, vel, ownerId) => {
      this.resolveIdleTimer = 0;
      this.addProjectile({
        id: this.nextId('meteor'),
        weaponId: 'meteor_barrage',
        ownerId,
        pos: { ...origin },
        vel: { ...vel },
        fuse: DEFAULT_SAFETY_FUSE,
        age: 0,
        bounces: false,
        bounceRestitution: 0,
        windFactor: 0,
        blastRadius: METEOR_BLAST_RADIUS,
        maxDamage: METEOR_DAMAGE,
        knockbackStrength: METEOR_KNOCKBACK,
        // DisasterSystem aims meteors in a straight line; gravity would make them land short.
        gravityScale: 0,
        isMeteor: true,
      });
    },
    emit: (ev) => {
      this.resolveIdleTimer = 0;
      this.events.push(ev);
    },
    isProtectedVoxel: (x, y, z) =>
      this.fortSystem ? this.fortSystem.isProtectedKeepVoxel(x, y, z) : false,
    onLaserCarve: (pos, radius, damage, ownerTeamIndex) => {
      if (!this.fortSystem) return;
      const effectiveDamage = Math.round(damage * this.damageMultiplier);
      const res = this.fortSystem.onExplosion(pos, radius, effectiveDamage, 'orbital_laser', this.grid);
      this.processFortDamageResult(res, ownerTeamIndex);
    },
  };
  private readonly fortSystem: FortSystem | null = null;
  private nextEntitySeq = 1;
  private prevFireHeld = false;
  private chargeSuppressed = false;
  private prevJump = false;
  /** Set on letting go of the rope: that Space press doesn't also hop or flip. */
  private jumpSuppressed = false;
  /** Seconds a jump pressed in the air still counts: landing within them hops. */
  private earlyJump = 0;
  private earlyLong = false;
  /** Off the rope and not landed yet: in 3D, movement keys don't turn the aim. */
  private ropeFlight = false;
  ropeLatchesLeft = ROPE_LATCHES;
  private shotgunPendingSecondShot = false;
  private activeUnitDamagedThisTurn = false;
  private turnSkippedThisTurn = false;
  private retreatTaken = false;
  /** The torch drives the ball only while its flame is cutting; otherwise the ball walks and falls. */
  private torchCutting = false;
  /** The turn's ball has moved, jumped, fired or used gear, so the team can no longer pick another. */
  private unitCommitted = false;
  private shotsAtTurnStart = 0;
  private shotLanded = false;
  private actingHp = 0;
  private retreatLength = 0;
  private turnActingUnitId: string | null = null;
  stripStyle: StripStyleId | null = null;
  private fortCollapseDepth = 0;
  private resolveIdleTimer = 0;
  /** Whether the map started with ice on it: ice shoes are only given out where they do something. */
  private hasIce = false;
  /** An inside map: see `SKY_WEAPONS`. */
  private roofed = false;

  constructor(
    config: MatchConfig,
    existingGrid?: VoxelGrid,
    existingOwnerMask?: Int8Array | null,
  ) {
    this.config = config;
    this.turnTimer = config.turnSeconds;
    this.rng = createRng(`${config.seed}:match`);
    const isFortsMode = config.gameMode === 'forts';
    const isSideMode = config.gameMode === 'side';
    this.resolvedCountryMap =
      !isFortsMode && !isSideMode && config.preset === 'country'
        ? resolveCountryMap(config.countryMap, config.teams, config.seed)
        : null;

    const effectiveMapSize: MapSizeId | undefined = isFortsMode
      ? (config.mapSize ?? 'medium')
      : config.mapSize;
    const sea = seaOf(config);
    const mapPreset = getBoardPreset(config.gameMode, effectiveMapSize, sea);

    let fortTeamSpawnAnchors: readonly Vec3[][] | undefined;
    let honorCustomSpawns = true;

    if (isFortsMode) {
      this.countryOwnerMask = null;
      const customWaterLevel =
        config.customWaterLevel !== undefined && Number.isFinite(config.customWaterLevel)
          ? clamp(config.customWaterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
          : config.mapSize
            ? mapPreset.initialWaterLevel
            : INITIAL_WATER_LEVEL;

      const customValidation =
        existingGrid && config.customFortSlots && config.customFortSlots.length > 0
          ? validateCustomFortSlots(config.customFortSlots, existingGrid, customWaterLevel)
          : null;

      if (
        existingGrid &&
        config.customFortSlots &&
        customValidation &&
        customValidation.ready &&
        customValidation.teamCount >= config.teams.length
      ) {
        this.grid = existingGrid;
        this.waterLevel = customWaterLevel;

        const filteredRaw = config.customFortSlots.filter(
          (s) => s.ownerTeamIndex === null || s.ownerTeamIndex < config.teams.length,
        );
        const activeIds = new Set(filteredRaw.map((s) => s.id));
        const activeSlots: FortSlotDef[] = filteredRaw.map((s) => {
          const clone: FortSlotDef = {
            id: s.id,
            x: s.x,
            y: s.y,
            z: s.z,
            ownerTeamIndex: s.ownerTeamIndex,
            isKeep: s.isKeep,
            neighbors: [],
          };
          if (!s.isKeep && s.bridgeTargetSlotId && activeIds.has(s.bridgeTargetSlotId)) {
            clone.bridgeTargetSlotId = s.bridgeTargetSlotId;
          }
          return clone;
        });
        recomputeFortSlotNeighbors(activeSlots, this.grid, this.waterLevel);

        this.fortSystem = new FortSystem(activeSlots, config.teams.length);
        this.fortSystem.initializeKeeps(this.grid, this.waterLevel);

        const activeKeeps = activeSlots.filter((s) => s.isKeep);
        const slotScale = this.grid.sizeX >= 256 ? 1.65 : this.grid.sizeX >= 192 ? 1.32 : 1.0;
        const plateauRadius = 22 * (this.grid.sizeX / 128);
        const anchorsByTeam: Vec3[][] = [];
        for (let t = 0; t < config.teams.length; t++) {
          const keepSlot = activeKeeps.find((s) => s.ownerTeamIndex === t);
          if (!keepSlot) {
            anchorsByTeam.push([]);
            continue;
          }
          const teamSlots = activeSlots.filter((s) => s.ownerTeamIndex === t);
          const dx = this.grid.sizeX * 0.5 - keepSlot.x;
          const dz = this.grid.sizeZ * 0.5 - keepSlot.z;
          const len = Math.hypot(dx, dz);
          const fwdX = len > 1e-3 ? dx / len : 1;
          const fwdZ = len > 1e-3 ? dz / len : 0;
          const sh: StrongholdSpec = {
            teamIndex: t,
            centerX: keepSlot.x + fwdX * 9 * slotScale,
            centerZ: keepSlot.z + fwdZ * 9 * slotScale,
            fwdX,
            fwdZ,
            rightX: -fwdZ,
            rightZ: fwdX,
            plateauRadius,
            keepTopY: keepSlot.y - 1,
          };
          const rawAnchors = collectTeamSpawnAnchors(
            this.grid,
            sh,
            keepSlot,
            teamSlots,
            slotScale,
            this.waterLevel,
          );
          anchorsByTeam.push(
            rawAnchors.filter(
              (pt) => !this.isInsideKeepSpawnExclusion(Math.floor(pt.x), Math.floor(pt.z)),
            ),
          );
        }
        fortTeamSpawnAnchors = anchorsByTeam;
      } else {
        const arena = generateFortArena(
          config.seed,
          config.fortTemplate ?? 'twin_citadels',
          config.biome,
          mapPreset.id,
          config.teams.length,
          config.ropeAnchors,
          sea,
        );
        this.grid = arena.grid;
        this.waterLevel =
          config.customWaterLevel !== undefined && Number.isFinite(config.customWaterLevel)
            ? clamp(config.customWaterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
            : arena.waterLevel;
        this.fortSystem = new FortSystem(arena.slots, config.teams.length);
        this.fortSystem.initializeKeeps(this.grid, this.waterLevel);
        fortTeamSpawnAnchors = arena.teamSpawnAnchors;
        if (existingGrid) {
          honorCustomSpawns = false;
        }
      }
    } else if (isSideMode) {
      this.countryOwnerMask = null;
      if (existingGrid?.strip) {
        // A saved side view map
        this.grid = existingGrid;
        this.waterLevel =
          config.customWaterLevel !== undefined && Number.isFinite(config.customWaterLevel)
            ? clamp(config.customWaterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
            : mapPreset.initialWaterLevel;
      } else {
        // Built here; a passed 3D grid is ignored, and its pins with it
        if (existingGrid) honorCustomSpawns = false;
        this.waterLevel = mapPreset.initialWaterLevel;
        this.stripStyle = resolveStripStyle(config.stripStyle, config.seed);
        this.grid = new VoxelGrid(mapPreset.sizeX, mapPreset.sizeY, mapPreset.sizeZ, { strip: true });
        generateStrip(this.grid, {
          seed: config.seed,
          style: this.stripStyle,
          biome: config.biome,
          waterLevel: this.waterLevel,
          ropeAnchors: config.ropeAnchors,
          sea,
        });
      }
    } else {
      this.waterLevel =
        config.customWaterLevel !== undefined && Number.isFinite(config.customWaterLevel)
          ? clamp(config.customWaterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
          : existingGrid
            ? config.mapSize || sea !== 'normal'
              ? mapPreset.initialWaterLevel
              : INITIAL_WATER_LEVEL
            : mapPreset.initialWaterLevel;

      if (existingGrid) {
        this.grid = existingGrid;
        this.countryOwnerMask =
          existingOwnerMask && existingOwnerMask.length === existingGrid.sizeX * existingGrid.sizeZ
            ? existingOwnerMask
            : null;
      } else {
        this.grid = new VoxelGrid(mapPreset.sizeX, mapPreset.sizeY, mapPreset.sizeZ);
        const genResult = generateIsland(this.grid, {
          seed: config.seed,
          preset: config.preset,
          biome: config.biome,
          waterLevel: this.waterLevel,
          countryMap: this.resolvedCountryMap ?? undefined,
          ropeAnchors: config.ropeAnchors,
          sea,
        });
        this.countryOwnerMask = genResult.countryOwnerMask;
      }
    }

    this.gunGame = Boolean(config.gunGame) && !isFortsMode && !config.practice;
    const ammoRules = this.gunGame ? [] : (Object.entries(config.ammo ?? {}) as Array<[WeaponId, number]>);
    this.teams = config.teams.map((tc, index) => ({
      index,
      name: tc.name,
      color: tc.color,
      isCpu: tc.isCpu,
      cpuDifficulty: tc.cpuDifficulty,
      ammo: isFortsMode
        ? createFortsTeamAmmo(this.config.superWeapons ?? 'crates')
        : createInitialTeamAmmo(this.config.superWeapons ?? 'crates'),
      nextUnitCursor: 0,
    }));
    if (this.gunGame) {
      for (const t of this.teams) Object.assign(t, { gunStep: 0, ammo: gunAmmo(0, t.ammo) });
    }
    this.hasIce = this.grid.rawData().includes(VoxelMaterial.ICE);
    this.roofed = this.grid.roofed;
    for (const t of this.teams) {
      if (!this.hasIce) t.ammo.ice_shoes = 0;
      for (const [id, n] of ammoRules) t.ammo[id] = n === UNLIMITED ? Infinity : n;
      if (this.roofed) for (const id of SKY_WEAPONS) t.ammo[id] = 0;
    }

    if (!config.fogOfWar) {
      for (const t of this.teams) t.ammo.radar = 0;
    }

    this.stats = {
      totalDamageByTeam: this.teams.map(() => 0),
      biggestSingleHit: { unitName: '', damage: 0 },
      drownings: 0,
      shotsFired: 0,
      cratesCollected: 0,
    };

    this.spawnInitialUnits(fortTeamSpawnAnchors, honorCustomSpawns);
    if (this.gunGame) for (const u of this.units) this.homeSpots.set(u.id, { ...u.pos });
    if (config.practice) this.layOutRange();
    this.practiceWater = this.waterLevel;
    this.fog = new FogOfWar(
      this.teams.length,
      Boolean(config.fogOfWar),
      (config.fogVisionRadius ?? DEFAULT_FOG_VISION_RADIUS) * mapPreset.fogVisionScale,
      this.grid.sizeX,
      this.grid.sizeZ,
    );
    this.updateFog(0);
    this.rollWind();

    const aliveTeams = this.getAliveTeamIndices();
    if (aliveTeams.length <= 1) {
      this.checkMatchOver();
    } else {
      this.activeTeamIndex = aliveTeams[0];
      this.activeUnitId = this.pickNextAliveUnit(this.activeTeamIndex);
      this.selectTurnWeapon('bazooka');
      this.beginTurnIntro();
    }
  }

  private nextId(prefix: string): string {
    const id = `${prefix}_${this.nextEntitySeq}`;
    this.nextEntitySeq++;
    return id;
  }

  /** The one way a projectile enters the match. Side View pins it to the plane from its spawn tick. */
  private addProjectile(p: ProjectileState): void {
    holdOnPlane(this.grid, p.pos, p.vel);
    this.projectiles.push(p);
  }

  /** Side View: a client target moved onto the centre plane. Off strips it is returned untouched. */
  private onPlane(v: Vec3): Vec3 {
    return this.grid.strip ? { ...v, z: this.grid.planeZ } : v;
  }

  private isInsideKeepSpawnExclusion(gx: number, gz: number): boolean {
    if (!this.fortSystem) return false;
    for (const s of this.fortSystem.getSnapshot().slots) {
      if (!s.isKeep) continue;
      if (Math.max(Math.abs(gx - s.x), Math.abs(gz - s.z)) < 8) {
        return true;
      }
    }
    return false;
  }

  private validateCustomSpawnPin(pin: CustomSpawnPin): Vec3 | null {
    if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y) || !Number.isFinite(pin.z)) {
      return null;
    }
    const gx = Math.floor(pin.x);
    const gy = Math.round(pin.y);
    const gz = Math.floor(pin.z);

    if (gx < 2 || gx > this.grid.sizeX - 3 || gz < 2 || gz > this.grid.sizeZ - 3) {
      return null;
    }
    if (this.isInsideKeepSpawnExclusion(gx, gz)) {
      return null;
    }
    if (gy < this.waterLevel + 0.5 || gy + 3 >= this.grid.sizeY) {
      return null;
    }
    if (!this.grid.isSolid(gx, gy - 1, gz)) {
      return null;
    }
    for (let dy = 0; dy < 3; dy++) {
      if (this.grid.get(gx, gy + dy, gz) !== VoxelMaterial.AIR) {
        return null;
      }
    }

    return { x: gx + 0.5, y: gy, z: this.grid.strip ? this.grid.planeZ : gz + 0.5 };
  }

  private spawnInitialUnits(
    fortTeamSpawnAnchors?: readonly Vec3[][],
    honorCustomSpawns = true,
  ): void {
    const interleavedSlots: Array<{ teamIndex: number; nationId: string; slot: number }> = [];
    let maxTeamSize = 0;
    for (const tc of this.config.teams) {
      if (tc.nations.length > maxTeamSize) maxTeamSize = tc.nations.length;
    }

    for (let slot = 0; slot < maxTeamSize; slot++) {
      for (let teamIndex = 0; teamIndex < this.config.teams.length; teamIndex++) {
        const nations = this.config.teams[teamIndex].nations;
        if (slot < nations.length) {
          interleavedSlots.push({ teamIndex, nationId: nations[slot], slot });
        }
      }
    }

    const totalUnits = interleavedSlots.length;
    const assignedPoints: Array<Vec3 | null> = new Array(totalUnits).fill(null);
    const assignedCustomPoints: Vec3[] = [];

    const rawCustomSpawns = honorCustomSpawns ? this.config.customSpawns : undefined;
    if (rawCustomSpawns && rawCustomSpawns.length > 0) {
      const validPins: Array<{ pos: Vec3; teamIndex: number | null }> = [];
      for (const pin of rawCustomSpawns) {
        const pos = this.validateCustomSpawnPin(pin);
        if (pos) {
          validPins.push({ pos, teamIndex: pin.teamIndex });
        }
      }

      const pinUsed = new Uint8Array(validPins.length);

      // Assign team-matched pins first
      for (let i = 0; i < totalUnits; i++) {
        const teamIndex = interleavedSlots[i].teamIndex;
        for (let p = 0; p < validPins.length; p++) {
          if (pinUsed[p] === 0 && validPins[p].teamIndex === teamIndex) {
            pinUsed[p] = 1;
            assignedPoints[i] = validPins[p].pos;
            assignedCustomPoints.push(validPins[p].pos);
            break;
          }
        }
      }

      // Then assign Any-Team pins (teamIndex === null)
      for (let i = 0; i < totalUnits; i++) {
        if (assignedPoints[i] !== null) continue;
        for (let p = 0; p < validPins.length; p++) {
          if (pinUsed[p] === 0 && validPins[p].teamIndex === null) {
            pinUsed[p] = 1;
            assignedPoints[i] = validPins[p].pos;
            assignedCustomPoints.push(validPins[p].pos);
            break;
          }
        }
      }
    }

    const minCustomSpacing = 4;
    const occupiedPoints: Vec3[] = [...assignedCustomPoints];

    if (fortTeamSpawnAnchors && fortTeamSpawnAnchors.length > 0) {
      const anchorCursorByTeam = new Array(this.config.teams.length).fill(0);
      for (let i = 0; i < totalUnits; i++) {
        if (assignedPoints[i] !== null) continue;
        const entry = interleavedSlots[i];
        const anchors = fortTeamSpawnAnchors[entry.teamIndex];
        if (!anchors) continue;

        while (anchorCursorByTeam[entry.teamIndex] < anchors.length) {
          const cand = anchors[anchorCursorByTeam[entry.teamIndex]++];
          let tooClose = false;
          for (const cp of occupiedPoints) {
            if (Math.hypot(cand.x - cp.x, cand.z - cp.z) < 2.2) {
              tooClose = true;
              break;
            }
          }
          if (!tooClose) {
            const anchor = { ...cand };
            assignedPoints[i] = anchor;
            occupiedPoints.push(anchor);
            break;
          }
        }
      }
    }

    const useHomelandSpawns =
      this.config.preset === 'country' &&
      this.config.countryMap?.useTeamCountries === true &&
      this.resolvedCountryMap?.layout === 'islands' &&
      this.countryOwnerMask !== null &&
      this.resolvedCountryMap.countries.length === this.teams.length;

    if (useHomelandSpawns && this.countryOwnerMask !== null) {
      for (let t = 0; t < this.teams.length; t++) {
        const teamSlots: number[] = [];
        for (let i = 0; i < totalUnits; i++) {
          if (interleavedSlots[i].teamIndex === t && assignedPoints[i] === null) {
            teamSlots.push(i);
          }
        }
        if (teamSlots.length === 0) continue;

        const requestCount =
          assignedCustomPoints.length > 0 ? teamSlots.length + 8 : teamSlots.length;
        const teamCandidates = findSpawnPoints(
          this.grid,
          requestCount,
          this.waterLevel,
          this.rng,
          { ownerMask: this.countryOwnerMask, requiredOwner: t },
          true,
        );

        let candIdx = 0;
        for (const slotIdx of teamSlots) {
          let picked: Vec3 | null = null;
          while (candIdx < teamCandidates.length) {
            const cand = teamCandidates[candIdx++];
            let tooClose = false;
            for (const cp of assignedCustomPoints) {
              if (Math.hypot(cand.x - cp.x, cand.z - cp.z) < minCustomSpacing) {
                tooClose = true;
                break;
              }
            }
            if (!tooClose) {
              picked = cand;
              break;
            }
          }
          if (picked !== null) {
            assignedPoints[slotIdx] = picked;
            occupiedPoints.push(picked);
          }
        }
      }
    }

    const hasUnassigned = assignedPoints.some((p) => p === null);
    if (hasUnassigned) {
      const requestCount = occupiedPoints.length > 0 ? totalUnits + 8 : totalUnits;
      const autoCandidates = findSpawnPoints(this.grid, requestCount, this.waterLevel, this.rng, undefined, true);

      let candidateIdx = 0;
      for (let i = 0; i < totalUnits; i++) {
        if (assignedPoints[i] !== null) continue;

        let picked: Vec3 | null = null;
        while (candidateIdx < autoCandidates.length) {
          const cand = autoCandidates[candidateIdx++];
          if (this.isInsideKeepSpawnExclusion(Math.floor(cand.x), Math.floor(cand.z))) {
            continue;
          }
          let tooClose = false;
          for (const cp of occupiedPoints) {
            if (Math.hypot(cand.x - cp.x, cand.z - cp.z) < minCustomSpacing) {
              tooClose = true;
              break;
            }
          }
          if (!tooClose) {
            picked = cand;
            break;
          }
        }

        assignedPoints[i] = picked ?? this.fallbackSpawnPoint(i);
      }
    }

    const centerX = this.grid.sizeX * 0.5;
    const centerZ = this.grid.sizeZ * 0.5;
    const namesByTeam = this.config.teams.map((team) => ballNames(team.nations, team.ballNames, this.config.customNations ?? {}));

    for (let i = 0; i < totalUnits; i++) {
      const entry = interleavedSlots[i];
      const nation = resolveNation(entry.nationId, this.config.customNations ?? {});
      const sp = assignedPoints[i] ?? this.fallbackSpawnPoint(i);
      const skin = this.config.teams[entry.teamIndex]?.ballSkins?.[entry.slot];
      const pos: Vec3 = {
        x: sp.x,
        y: sp.y + UNIT_COLLISION_RADIUS,
        z: sp.z,
      };
      const facingYaw = Math.atan2(centerX - pos.x, centerZ - pos.z);

      this.units.push({
        id: `t${entry.teamIndex}_u${entry.slot}`,
        teamIndex: entry.teamIndex,
        nationId: nation.id,
        ...(skin && skin !== 'classic' && { skin }),
        name: namesByTeam[entry.teamIndex][entry.slot],
        hp: this.config.startHp ?? UNIT_START_HP,
        maxHp: Math.round(((this.config.startHp ?? UNIT_START_HP) * UNIT_MAX_HP) / UNIT_START_HP),
        alive: true,
        poisoned: false,
        frozen: false,
        pos,
        vel: { x: 0, y: 0, z: 0 },
        yaw: facingYaw,
        aimYaw: facingYaw,
        aimPitch: 0,
        grounded: true,
        settled: true,
        sleepTimer: 0,
        fallStartY: pos.y,
        eyeState: 'idle',
        hurtTimer: 0,
        capsuleRadius: scaleBallSize(nation.capsuleRadius),
        capsuleHeight: scaleBallSize(nation.capsuleHeight),
      });
    }
  }

  private fallbackSpawnPoint(index: number): Vec3 {
    if (this.grid.strip) {
      const lo = STRIP_SEA_MARGIN;
      const hi = this.grid.sizeX - STRIP_SEA_MARGIN - 1;
      const x = clamp(Math.floor(this.grid.sizeX * 0.5) + ((index % 9) - 4) * 4, lo, hi);
      const sy = Math.max(Math.ceil(this.waterLevel + 2), this.grid.getSurfaceY(x, this.grid.planeZ));
      return { x: x + 0.5, y: sy + 1, z: this.grid.planeZ };
    }
    const x = clamp(Math.floor(this.grid.sizeX * 0.5) + ((index % 5) - 2) * 4, 8, this.grid.sizeX - 9);
    const z = clamp(Math.floor(this.grid.sizeZ * 0.5) + (Math.floor(index / 5) - 1) * 4, 8, this.grid.sizeZ - 9);
    const sy = Math.max(Math.ceil(this.waterLevel + 2), this.grid.getSurfaceY(x, z));
    return { x: x + 0.5, y: sy + 1, z: z + 0.5 };
  }

  /** Practice: stands you and the targets at their ranges and remembers where. */
  private layOutRange(): void {
    const spots = rangeSpots(this.grid, this.waterLevel);
    this.units.forEach((u, i) => {
      if (spots.length >= this.units.length) u.pos = { ...spots[i] };
      this.homeSpots.set(u.id, { ...u.pos });
    });
    const me = this.units[0];
    const target = this.units[2] ?? this.units[1];
    if (me && target) me.yaw = me.aimYaw = Math.atan2(target.pos.x - me.pos.x, target.pos.z - me.pos.z);
  }

  /** Practice only: `fraction` of the strongest wind, blowing toward `angle` (radians from +x). */
  setPracticeWind(fraction: number, angle: number): void {
    if (!this.config.practice) return;
    const strength = Math.max(0, Math.min(1, fraction)) * MAX_WIND_STRENGTH;
    const to = this.grid.strip ? (Math.cos(angle) < 0 ? Math.PI : 0) : angle;
    this.wind = {
      x: Math.cos(to) * strength,
      z: this.grid.strip ? 0 : Math.sin(to) * strength,
      strength,
      angle: to,
    };
  }

  /** A beaten ball stands again, whole, at `pos`. */
  private putBack(unit: UnitState, pos: Vec3): void {
    Object.assign(unit, {
      alive: true,
      hp: fullHp(unit),
      pendingDamage: 0,
      poisoned: false,
      frozen: false,
      pos: { ...pos },
      vel: { x: 0, y: 0, z: 0 },
      grounded: false,
      settled: false,
      moveState: 'normal',
      eyeState: 'normal',
      shoes: undefined,
      hurtTimer: 0,
      fallStartY: pos.y,
    });
  }

  /** Gun game: the team's beaten balls return, on dry ground well inland and as far from enemies as there is. */
  private returnBeatenBalls(teamIndex: number): void {
    const back = this.units.filter((u) => !u.alive && u.teamIndex === teamIndex);
    if (back.length === 0) return;
    const apart = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
    // one look over the map for the whole team: it is the slow part, on a server shared by every room
    const tiers = inlandSpotTiers(this.grid, this.waterLevel);
    for (const unit of back) {
      const living = this.units.filter((u) => u.alive);
      const enemies = living.filter((u) => u.teamIndex !== teamIndex);
      const room = (s: Vec3) => Math.min(1e6, ...enemies.map((u) => apart(u.pos, s)));
      let best: Vec3 | undefined;
      // far enough apart that one blast takes one ball, else merely not on top of each other
      for (const gap of [10, 3]) {
        for (const tier of tiers) {
          if (best) break;
          let most = -1;
          for (const s of tier) {
            const far = room(s);
            if (far <= most || !living.every((u) => apart(u.pos, s) > gap)) continue;
            if (!this.mines.every((m) => apart(m.pos, s) > 5)) continue;
            [best, most] = [s, far];
          }
        }
      }
      this.putBack(unit, best ?? tiers[tiers.length - 1][0] ?? this.homeSpots.get(unit.id)!);
    }
  }

  /** Gun game: moves the team that just played up or down. True when that won it the match. */
  private scoreGunTurn(): boolean {
    const team = this.teams[this.activeTeamIndex];
    const beaten = this.units.filter((u) => !u.alive && this.aliveAtTurnStart.has(u.id));
    const { step, won } = scoreTurn(
      team.gunStep!,
      beaten.some((u) => u.teamIndex !== team.index),
      beaten.some((u) => u.teamIndex === team.index),
    );
    if (won) {
      this.endMatch(team.index);
      return true;
    }
    team.ammo[GUN_LADDER[team.gunStep!]] = 0;
    team.ammo[GUN_LADDER[step]] = Infinity;
    team.gunStep = step;
    return false;
  }

  /** Practice: everyone is made whole and whoever was beaten is put back on the range. */
  private restockPractice(): void {
    this.waterLevel = this.practiceWater; // drains whatever a nuke flooded
    let spots: Vec3[] | undefined;
    for (const unit of this.units) {
      unit.hp = fullHp(unit);
      unit.pendingDamage = 0;
      unit.poisoned = false;
      unit.frozen = false;
      if (unit.alive) continue;
      const home = this.homeSpots.get(unit.id)!;
      // floorBelow, not the column's top: a rock overhead is not where it stood
      const floor = this.grid.floorBelow(home.x, home.y, home.z);
      let pos: Vec3 = { x: home.x, y: floor + 1, z: home.z };
      if (floor + 1 <= this.waterLevel + 1) {
        // its ground is gone: the nearest place nobody else is standing
        const from = (s: Vec3) => Math.hypot(s.x - home.x, s.z - home.z);
        spots ??= standingSpots(this.grid, this.waterLevel);
        pos = spots
          .filter((s) => this.units.every((u) => !u.alive || Math.hypot(u.pos.x - s.x, u.pos.z - s.z) > 3))
          .sort((a, b) => from(a) - from(b))[0] ?? home;
      }
      this.putBack(unit, pos);
    }
  }

  private rollWind(): void {
    if (this.config.practice) return; // the player sets it
    if (this.grid.strip) {
      const sign = this.rng() < 0.5 ? -1 : 1;
      const strength = this.rng() * MAX_WIND_STRENGTH;
      this.wind = { x: sign * strength, z: 0, strength, angle: sign < 0 ? Math.PI : 0 };
      return;
    }
    const angle = this.rng() * Math.PI * 2;
    const strength = this.rng() * MAX_WIND_STRENGTH;
    this.wind = {
      x: Math.cos(angle) * strength,
      z: Math.sin(angle) * strength,
      strength,
      angle,
    };
  }

  private pickNextAliveUnit(teamIndex: number): string | null {
    const team = this.teams[teamIndex];
    if (!team) return null;
    const teamUnits = this.units.filter((u) => u.teamIndex === teamIndex);
    if (teamUnits.length === 0) return null;

    for (let offset = 0; offset < teamUnits.length; offset++) {
      const idx = (team.nextUnitCursor + offset) % teamUnits.length;
      if (teamUnits[idx].alive) {
        team.nextUnitCursor = (idx + 1) % teamUnits.length;
        return teamUnits[idx].id;
      }
    }
    return null;
  }

  private beginTurnIntro(): void {
    this.phase = 'TURN_INTRO';
    this.aliveAtTurnStart = new Set(this.units.filter((u) => u.alive).map((u) => u.id));
    // no pause to announce whose turn it is on a practice range: it is always yours
    this.phaseTimer = this.config.practice ? 0 : TURN_INTRO_DURATION;
    this.isCharging = false;
    this.chargeRatio = 0;
    this.shotgunPendingSecondShot = false;
    this.activeUnitDamagedThisTurn = false;
    this.turnSkippedThisTurn = false;
    this.turnActingUnitId = this.activeUnitId;
    this.retreatTaken = false;
    this.shotLanded = false;
    this.unitCommitted = false;
    this.shotsAtTurnStart = this.stats.shotsFired;
    const starting = this.getActiveUnit();
    this.actingHp = starting ? effectiveHp(starting) : 0;
    this.chargeSuppressed = false;
    this.activeTool = null;
    this.leap = null;
    this.jumpSuppressed = false;
    this.ropeFlight = false;
    this.ropeLatchesLeft = ROPE_LATCHES;
    this.jetpackUsedThisTurn = false;
    this.pogoUsedThisTurn = false;
    this.bridgeUsedThisTurn = false;
    this.parachuteUsedThisTurn = false;
    this.parachuteArmed = false;
    this.lowGravityActive = false;
    this.lowGravityUsedThisTurn = false;
    this.damageMultiplier = 1;
    this.doubleDamageUsedThisTurn = false;
    this.homingTarget = null;

    for (const u of this.units) {
      if (u.alive && u.teamIndex === this.activeTeamIndex && u.frozen) {
        u.frozen = false;
        this.events.push({
          type: 'UNIT_THAWED',
          unitId: u.id,
          pos: { ...u.pos },
        });
      }
    }

    if (this.activeUnitId) {
      this.events.push({
        type: 'TURN_STARTED',
        teamIndex: this.activeTeamIndex,
        unitId: this.activeUnitId,
        roundNumber: this.roundNumber,
      });
    }
  }

  private enterActing(resetTurnTimer: boolean): void {
    this.phase = 'ACTING';
    this.isCharging = false;
    this.chargeRatio = 0;
    this.chargeSuppressed = false;

    if (resetTurnTimer) {
      this.turnTimer = this.config.turnSeconds;
      this.shotgunShotsLeft = WEAPONS.shotgun.shotsPerTurn;
      this.shotgunPendingSecondShot = false;
    }
  }

  private enterRetreat(seconds: number): void {
    this.phase = 'RETREAT';
    this.retreatTaken = true;
    this.retreatTimer = seconds;
    this.retreatLength = seconds;
    this.isCharging = false;
    this.chargeRatio = 0;
    this.activeTool = null;
  }

  /** Any HP lost by the ball whose turn it is ends its movement for the turn. */
  private noteActingDamage(): void {
    if (!this.config.retreatSeconds) return;
    const unit = this.units.find((u) => u.id === this.turnActingUnitId);
    if (!unit) return;
    const hp = effectiveHp(unit);
    if (!unit.alive || hp < this.actingHp) this.activeUnitDamagedThisTurn = true;
    this.actingHp = hp;
  }

  /** Something a CPU ball should run from: a shot or triggered mine close by. Turret shells come later. */
  private cpuThreatened(): boolean {
    const unit = this.getActiveUnit();
    if (!unit) return false;
    return (
      this.mines.some((m) => m.triggered) ||
      this.projectiles.some(
        (p) => !p.isTurretShell && distance3(p.pos, unit.pos) < Math.max(8.5, p.blastRadius + 3),
      )
    );
  }

  private attackRetreatSeconds(): number {
    const own = WEAPONS[this.selectedWeapon].retreatSeconds;
    // CPU balls only need the setting while something threatens them.
    if (this.teams[this.activeTeamIndex]?.isCpu && !this.cpuThreatened()) return own;
    return Math.max(own, this.config.retreatSeconds ?? 0);
  }

  /** A mine tripped mid-attack still owes the attack's window; tripped before one, it is just the fuse. */
  private mineRetreatSeconds(attacking: boolean): number {
    if (!attacking || !this.config.retreatSeconds) return MINE_FUSE_TIME;
    return Math.max(MINE_FUSE_TIME, this.attackRetreatSeconds());
  }

  private canRetreat(): boolean {
    this.noteActingDamage();
    return (
      Boolean(this.config.retreatSeconds) &&
      RETREAT_TIMING[this.selectedWeapon] !== undefined &&
      !this.retreatTaken &&
      !this.activeUnitDamagedThisTurn &&
      !(this.shotgunPendingSecondShot && this.turnTimer > 0) &&
      Boolean(this.getActiveUnit()?.alive) &&
      this.contestedTeamCount() > 1 &&
      this.attackRetreatSeconds() > 0
    );
  }

  private enterResolving(): void {
    if (RETREAT_TIMING[this.selectedWeapon] === 'fire' && this.canRetreat()) {
      this.enterRetreat(this.attackRetreatSeconds());
      return;
    }
    this.phase = 'RESOLVING';
    this.isCharging = false;
    this.chargeRatio = 0;
    this.activeTool = null;
    this.leap = null; // nothing steps it from here, so it would resume later
    this.resolveIdleTimer = 0;
  }

  /**
   * The turn ends without an attack: no retreat and no turret shot. A ball still in the air lands first,
   * and one sliding on ice or oil stops first, so a fall counts in this turn.
   */
  private endTurnIdle(active: UnitState | null): void {
    this.retreatTaken = true;
    this.turnSkippedThisTurn = true;
    const moving = active?.alive && !active.settled && (!active.grounded || isSlippery(this.grid, active.pos, active.shoes));
    if (moving) this.enterResolving();
    else this.enterTurnEnd();
  }

  private enterTurnEnd(): void {
    // Before the poison ticks, so their 1 HP floor is measured from what the hits left.
    this.settleDamage();
    this.phase = 'TURN_END';
    this.lastWeaponByTeam.set(this.activeTeamIndex, this.selectedWeapon);
    // Fog on: fixed length every turn so timing never reveals a hidden death.
    this.phaseTimer = this.config.fogOfWar ? DEATH_ANIM_SECONDS : TURN_END_DURATION;
    this.isCharging = false;
    this.chargeRatio = 0;
    this.activeTool = null;
    this.shotgunPendingSecondShot = false;
    this.lowGravityActive = false;
    this.damageMultiplier = 1;
    this.parachuteArmed = false;
    this.radarScan = null;
    this.wearShoes();

    this.hazards.applyTurnEndPoisonTicks(this.units, (unit, damage, cloudCredit) => {
      const owner = cloudCredit?.ownerTeamIndex ?? -1;
      if (cloudCredit && owner >= 0 && owner < this.stats.totalDamageByTeam.length && owner !== unit.teamIndex) {
        this.stats.totalDamageByTeam[owner] += cloudCredit.damage;
      }
      unit.eyeState = 'hurt';
      this.events.push({
        type: 'UNIT_DAMAGED',
        unitId: unit.id,
        pos: { ...unit.pos },
        damage,
        killed: false,
        source: 'poison',
      });
      this.events.push({
        type: 'POISON_TICK',
        unitId: unit.id,
        pos: { ...unit.pos },
        amount: damage,
      });
    });
  }

  /** The end of the ball's own turn: its shoes have a turn less in them. When they run out, it must be ashore. */
  private wearShoes(): void {
    const active = this.getActiveUnit();
    if (!active?.alive || !active.shoes || --active.shoes.turns > 0) return;
    if (isSubmerged(active, this.waterLevel)) this.drownUnit(active);
    active.shoes = undefined;
  }

  /** What a weapon crate can hold in this match. */
  private crateWeaponPool(): WeaponId[] {
    const pool = this.config.fogOfWar ? CRATE_WEAPON_POOL : CRATE_WEAPON_POOL_NO_FOG;
    return this.usable(pool.filter((w) => w !== 'ice_shoes' || this.hasIce));
  }

  private usable(weapons: readonly WeaponId[]): WeaponId[] {
    return weapons.filter((w) => !this.roofed || !SKY_WEAPONS.has(w));
  }

  private isActiveUnderWater(): boolean {
    const active = this.getActiveUnit();
    return Boolean(active && isSubmerged(active, this.waterLevel));
  }

  /** Few weapons and no gear work under water: the one place every way to fire asks. */
  private weaponsBlocked(): boolean {
    return this.isActiveUnderWater() && !UNDERWATER_WEAPONS.has(this.selectedWeapon);
  }

  private isWeaponSwitchLocked(): boolean {
    if (
      this.phase === 'RETREAT' ||
      this.phase === 'RESOLVING' ||
      this.phase === 'TURN_END' ||
      this.phase === 'CRATE_DROP' ||
      this.phase === 'MATCH_OVER'
    ) {
      return true;
    }
    if (this.isCharging) return true;
    if (this.activeTool !== null) return true;
    if (
      this.phase === 'ACTING' &&
      this.selectedWeapon === 'shotgun' &&
      this.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn
    ) {
      return true;
    }
    return false;
  }

  private isSpentFreeActionWeapon(weapon: WeaponId): boolean {
    if (weapon === 'jetpack' && this.jetpackUsedThisTurn && this.activeTool?.kind !== 'jetpack') {
      return true;
    }
    if (weapon === 'pogo' && this.pogoUsedThisTurn) return true;
    if (weapon === 'girder' && this.bridgeUsedThisTurn) return true;
    if (weapon === 'parachute' && this.parachuteUsedThisTurn) return true;
    if (weapon === 'low_gravity' && this.lowGravityUsedThisTurn) return true;
    if (weapon === 'double_damage' && this.doubleDamageUsedThisTurn) return true;
    if (weapon === 'radar' && this.radarScan !== null) return true;
    return this.getActiveUnit()?.shoes?.kind === weapon; // already on
  }

  /** The team's last weapon, unless it is empty or doesn't work where the ball is. */
  private selectTurnWeapon(preferred: WeaponId): void {
    const team = this.teams[this.activeTeamIndex];
    this.selectedWeapon = preferred;
    if (!team || (team.ammo[preferred] > 0 && !this.weaponsBlocked())) return;
    if (this.isActiveUnderWater()) this.selectedWeapon = [...UNDERWATER_WEAPONS].find((w) => team.ammo[w] > 0) ?? preferred;
    else this.selectPostFreeActionWeapon(team);
  }

  private selectPostFreeActionWeapon(team: TeamState): void {
    if (team.ammo.bazooka > 0) {
      this.selectedWeapon = 'bazooka';
      this.parachuteArmed = false;
      return;
    }
    for (const candidate of WEAPON_ORDER) {
      if (this.isSpentFreeActionWeapon(candidate)) continue;
      if (team.ammo[candidate] > 0) {
        this.selectedWeapon = candidate;
        if (candidate !== 'parachute') {
          this.parachuteArmed = false;
        }
        return;
      }
    }
  }

  selectWeapon(weapon: WeaponId): void {
    if (this.isWeaponSwitchLocked()) return;
    if (this.isSpentFreeActionWeapon(weapon)) return;
    const team = this.teams[this.activeTeamIndex];
    if (!team || team.ammo[weapon] <= 0) return;
    this.selectedWeapon = weapon;
    if (weapon !== 'parachute') {
      this.parachuteArmed = false;
    }
  }

  /** Ball Select: hands the turn to the team's next living ball, before the turn's ball has acted. */
  cycleUnit(): boolean {
    const acted =
      this.unitCommitted ||
      this.isCharging ||
      this.activeTool !== null ||
      this.stats.shotsFired !== this.shotsAtTurnStart ||
      this.isActiveUnderWater() || // its air runs out by turns, so its turn can't be skipped past
      this.forts?.fortActionUsedThisTurn;
    if (!this.config.ballSelect || this.phase !== 'ACTING' || acted) return false;

    const team = this.units.filter((u) => u.teamIndex === this.activeTeamIndex);
    const from = team.findIndex((u) => u.id === this.activeUnitId);
    for (let i = 1; i < team.length; i++) {
      const next = team[(from + i) % team.length];
      if (!next.alive) continue;
      // The turn order is left alone: the pick is for this turn only.
      this.activeUnitId = next.id;
      this.turnActingUnitId = next.id;
      this.actingHp = effectiveHp(next);
      if (this.weaponsBlocked()) this.selectTurnWeapon(this.selectedWeapon); // this ball is under water
      return true;
    }
    return false;
  }

  cycleWeapon(delta: number): void {
    if (this.isWeaponSwitchLocked() || delta === 0) return;
    const team = this.teams[this.activeTeamIndex];
    if (!team) return;

    const step = delta > 0 ? 1 : -1;
    const len = WEAPON_ORDER.length;
    const startIdx = WEAPON_ORDER.indexOf(this.selectedWeapon);
    const baseIdx = startIdx >= 0 ? startIdx : 0;

    for (let i = 1; i <= len; i++) {
      const nextIdx = (baseIdx + step * i + len * 10) % len;
      const candidate = WEAPON_ORDER[nextIdx];
      if (this.isSpentFreeActionWeapon(candidate)) {
        continue;
      }
      if (team.ammo[candidate] > 0) {
        this.selectedWeapon = candidate;
        if (candidate !== 'parachute') {
          this.parachuteArmed = false;
        }
        return;
      }
    }
  }

  cycleFuse(): void {
    if (this.phase === 'MATCH_OVER') return;
    this.fuseSeconds = (this.fuseSeconds % 5) + 1;
  }

  /** Skips the turn, or after the attack ends the retreat as if its time had run out. */
  skipTurn(): void {
    if (this.phase === 'RETREAT') this.retreatTimer = 0;
    if (this.phase !== 'ACTING' && this.phase !== 'TURN_INTRO') return;
    if (
      this.activeTool?.kind === 'critter_control' ||
      this.activeTool?.kind === 'smg' ||
      this.activeTool?.kind === 'parachute' ||
      this.critters.hasActiveCritters()
    ) {
      return;
    }
    this.cancelCharge();
    const active = this.getActiveUnit();
    if (active) this.endRope(active);
    this.activeTool = null;
    this.shotgunPendingSecondShot = false;
    this.endTurnIdle(active);
  }

  cancelCharge(): void {
    if (this.isCharging) {
      this.isCharging = false;
      this.chargeRatio = 0;
      if (this.prevFireHeld) {
        this.chargeSuppressed = true;
      }
    }
  }

  setHomingTarget(target: Vec3): boolean {
    if (this.phase !== 'ACTING' || this.activeTool !== null) return false;
    if (this.selectedWeapon !== 'homing' && this.selectedWeapon !== 'falcon') return false;
    if (
      !Number.isFinite(target.x) ||
      !Number.isFinite(target.y) ||
      !Number.isFinite(target.z) ||
      target.x < 0 ||
      target.x >= this.grid.sizeX ||
      target.z < 0 ||
      target.z >= this.grid.sizeZ
    ) {
      return false;
    }
    const { x, y, z } = this.onPlane(target);
    this.homingTarget = { x, y, z };
    return true;
  }

  clearHomingTarget(): void {
    this.homingTarget = null;
  }

  /** Lets go of the rope without a key press. False if none is out. */
  releaseRope(): boolean {
    const active = this.getActiveUnit();
    if (!active || this.activeTool?.kind !== 'rope') return false;
    this.endRope(active);
    return true;
  }

  /** The one way off the rope. Call it before entering another phase, which drops the tool without it. */
  private endRope(active: UnitState): void {
    const tool = this.activeTool;
    if (tool?.kind !== 'rope') return;
    // A ball skimming the ground would otherwise be treated as walking and lose its speed.
    if (!tool.standing) active.grounded = false;
    this.activeTool = null;
    this.leap = null;
    this.ropeFlight = true;
    this.jumpSuppressed = true;
    this.chargeSuppressed = true;
  }

  /** Whether movement keys may turn the active ball's facing and aim. */
  private keysTurnAim(unit: UnitState): boolean {
    return !ignoresKeys(this.leap, unit) && (Boolean(this.grid.strip) || !this.ropeFlight);
  }

  detachJetpack(): boolean {
    if (this.phase !== 'ACTING' || this.activeTool?.kind !== 'jetpack') {
      return false;
    }
    this.activeTool = null;
    if (this.prevFireHeld) {
      this.chargeSuppressed = true;
    }
    const team = this.teams[this.activeTeamIndex];
    if (team && this.selectedWeapon === 'jetpack') {
      this.selectTurnWeapon('bazooka');
    }
    return true;
  }

  /** Gets off the Pogo Stick with the shot still to come. False if not on one. */
  detachPogo(): boolean {
    if (this.phase !== 'ACTING' || this.activeTool?.kind !== 'pogo') return false;
    this.activeTool = null;
    this.jumpSuppressed = true;
    if (this.prevFireHeld) this.chargeSuppressed = true;
    this.selectTurnWeapon('bazooka');
    return true;
  }

  detachParachute(): boolean {
    if (this.phase !== 'ACTING' || this.activeTool?.kind !== 'parachute') {
      return false;
    }
    this.activeTool = null;
    this.parachuteUsedThisTurn = true;
    if (this.prevFireHeld) {
      this.chargeSuppressed = true;
    }
    const active = this.getActiveUnit();
    if (active) {
      active.fallStartY = active.pos.y;
    }
    const team = this.teams[this.activeTeamIndex];
    if (team) {
      this.selectPostFreeActionWeapon(team);
    }
    return true;
  }

  placeSteelBridge(hitPoint: Vec3, yaw: number, shape: BridgeShape): boolean {
    if (
      this.phase !== 'ACTING' ||
      this.selectedWeapon !== 'girder' ||
      this.activeTool !== null ||
      this.weaponsBlocked() ||
      this.bridgeUsedThisTurn
    ) {
      return false;
    }
    if (
      !Number.isFinite(hitPoint.x) ||
      !Number.isFinite(hitPoint.y) ||
      !Number.isFinite(hitPoint.z) ||
      !Number.isFinite(yaw)
    ) {
      return false;
    }
    const active = this.getActiveUnit();
    const team = this.teams[this.activeTeamIndex];
    if (!active || !active.alive || !team || team.ammo.girder <= 0) {
      return false;
    }
    if (this.grid.strip) {
      // Bridge yaw 0 lays the span along +x (BridgeBuilder's frame), so Side View keeps 0 or π.
      hitPoint = this.onPlane(hitPoint);
      yaw = Math.cos(yaw) >= 0 ? 0 : Math.PI;
    }

    const check = validateBridgePlacement(
      hitPoint,
      yaw,
      shape,
      this.grid,
      this.waterLevel,
      this.units,
      this.fog,
      active.teamIndex,
    );
    if (!check.valid) return false;

    if (Number.isFinite(team.ammo.girder)) {
      team.ammo.girder--;
    }
    const voxelCount = stampBridgeVoxels(this.grid, check.voxels);
    this.bridgeUsedThisTurn = true;
    this.unitCommitted = true;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'girder',
      pos: { ...active.pos },
    });
    this.events.push({
      type: 'BRIDGE_PLACED',
      pos: { ...hitPoint },
      yaw,
      shape,
      voxelCount,
    });
    this.emitQuip(active, 'fire');
    this.selectPostFreeActionWeapon(team);
    return true;
  }

  validateTeleportTarget(
    hitPoint: Vec3,
    hitNormal: Vec3,
    viewerTeam: number | null,
  ): { valid: boolean; landingPos: Vec3 } {
    const gx = Math.floor(hitPoint.x);
    const gy = Math.round(hitPoint.y);
    const gz = Math.floor(this.grid.strip ? this.grid.planeZ : hitPoint.z);
    const landingPos: Vec3 = {
      x: gx + 0.5,
      y: gy + UNIT_COLLISION_RADIUS,
      z: this.grid.strip ? this.grid.planeZ : gz + 0.5,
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

  executeTeleport(hitPoint: Vec3, hitNormal: Vec3): boolean {
    if (this.phase !== 'ACTING' || this.selectedWeapon !== 'teleport' || this.activeTool !== null || this.weaponsBlocked()) {
      return false;
    }
    const active = this.getActiveUnit();
    const team = this.teams[this.activeTeamIndex];
    if (!active || !active.alive || !team || team.ammo.teleport <= 0) {
      return false;
    }
    const check = this.validateTeleportTarget(hitPoint, hitNormal, active.teamIndex);
    if (!check.valid) return false;

    if (Number.isFinite(team.ammo.teleport)) {
      team.ammo.teleport--;
    }

    const from = { ...active.pos };
    active.pos = { ...check.landingPos };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    active.settled = true;
    active.fallStartY = active.pos.y;

    this.unitCommitted = true;
    this.events.push({
      type: 'TELEPORT',
      unitId: active.id,
      from,
      to: { ...active.pos },
    });
    this.emitQuip(active, 'fire');
    this.enterTurnEnd();
    return true;
  }

  fireAirstrike(target: Vec3, sweepYaw: number): boolean {
    if (this.phase !== 'ACTING' || this.activeTool !== null || this.weaponsBlocked()) return false;
    if (this.selectedWeapon !== 'airstrike') return false;
    if (
      !Number.isFinite(target.x) ||
      !Number.isFinite(target.y) ||
      !Number.isFinite(target.z) ||
      !Number.isFinite(sweepYaw) ||
      target.x < 0 ||
      target.x >= this.grid.sizeX ||
      target.z < 0 ||
      target.z >= this.grid.sizeZ
    ) {
      return false;
    }

    const active = this.getActiveUnit();
    const team = this.teams[this.activeTeamIndex];
    if (!active || !active.alive || !team || team.ammo.airstrike <= 0) {
      return false;
    }

    team.ammo.airstrike--;
    const def = WEAPONS.airstrike;
    if (this.grid.strip) sweepYaw = snapYawToPlane(sweepYaw);
    const sx = Math.sin(sweepYaw);
    const sz = Math.cos(sweepYaw);
    const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;

    for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
      const offset = (i - half) * AIRSTRIKE_SPACING;
      this.addProjectile({
        id: this.nextId('air'),
        weaponId: 'airstrike',
        ownerId: active.id,
        pos: {
          x: target.x + sx * offset,
          y: this.grid.sizeY + 11,
          z: target.z + sz * offset,
        },
        vel: { x: 0, y: AIRSTRIKE_DROP_SPEED, z: 0 },
        fuse: DEFAULT_SAFETY_FUSE,
        age: 0,
        bounces: false,
        bounceRestitution: 0,
        windFactor: def.windFactor,
        blastRadius: def.blastRadius,
        maxDamage: def.maxDamage,
        knockbackStrength: def.knockbackStrength,
      });
    }

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'airstrike',
      pos: { ...active.pos },
    });
    this.emitQuip(active, 'fire');
    this.enterResolving();
    return true;
  }

  fireNapalmStrike(target: Vec3, sweepYaw: number): boolean {
    if (this.phase !== 'ACTING' || this.activeTool !== null || this.weaponsBlocked()) return false;
    if (this.selectedWeapon !== 'napalm_strike') return false;
    if (
      !Number.isFinite(target.x) ||
      !Number.isFinite(target.y) ||
      !Number.isFinite(target.z) ||
      !Number.isFinite(sweepYaw) ||
      target.x < 0 ||
      target.x >= this.grid.sizeX ||
      target.z < 0 ||
      target.z >= this.grid.sizeZ
    ) {
      return false;
    }

    const active = this.getActiveUnit();
    const team = this.teams[this.activeTeamIndex];
    if (!active || !active.alive || !team || team.ammo.napalm_strike <= 0) {
      return false;
    }

    if (Number.isFinite(team.ammo.napalm_strike)) {
      team.ammo.napalm_strike--;
    }
    const def = WEAPONS.napalm_strike;
    if (this.grid.strip) sweepYaw = snapYawToPlane(sweepYaw);
    const sx = Math.sin(sweepYaw);
    const sz = Math.cos(sweepYaw);
    const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;

    for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
      const offset = (i - half) * AIRSTRIKE_SPACING;
      this.addProjectile({
        id: this.nextId('napalm'),
        weaponId: 'napalm_strike',
        ownerId: active.id,
        pos: {
          x: target.x + sx * offset,
          y: this.grid.sizeY - 2,
          z: target.z + sz * offset,
        },
        vel: { x: 0, y: AIRSTRIKE_DROP_SPEED, z: 0 },
        fuse: DEFAULT_SAFETY_FUSE,
        age: 0,
        bounces: false,
        bounceRestitution: 0,
        windFactor: def.windFactor,
        blastRadius: def.blastRadius,
        maxDamage: def.maxDamage,
        knockbackStrength: def.knockbackStrength,
        isNapalmCanister: true,
      });
    }

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'napalm_strike',
      pos: { ...active.pos },
    });
    this.emitQuip(active, 'fire');
    this.enterResolving();
    return true;
  }

  /** Tabletop-click super strike (Marble Obelisk, Orbital Laser, 500KG Bomb). Unexplored targets are allowed. */
  fireSuperStrike(target: Vec3): boolean {
    if (this.phase !== 'ACTING' || this.activeTool !== null || this.weaponsBlocked()) return false;
    const weapon = this.selectedWeapon;
    if (weapon !== 'obelisk' && weapon !== 'orbital_laser' && weapon !== 'bomb_500kg') return false;
    if (
      !Number.isFinite(target.x) ||
      !Number.isFinite(target.y) ||
      !Number.isFinite(target.z) ||
      target.x < 0 ||
      target.x >= this.grid.sizeX ||
      target.z < 0 ||
      target.z >= this.grid.sizeZ ||
      target.y < 0 ||
      target.y > this.grid.sizeY + 24
    ) {
      return false;
    }

    const active = this.getActiveUnit();
    const team = this.teams[this.activeTeamIndex];
    if (!active || !active.alive || !team || team.ammo[weapon] <= 0) {
      return false;
    }

    if (Number.isFinite(team.ammo[weapon])) {
      team.ammo[weapon]--;
    }
    this.launchDisaster(weapon, active, target);
    return true;
  }

  /**
   * Raise the ocean, drowning units and sinking mines/crates below it. When `cap` is given the level is
   * clamped to it (never lowered); sudden death rises uncapped so long matches still end.
   */
  raiseWaterLevel(delta: number, cap?: number): void {
    const raised = this.waterLevel + delta;
    this.waterLevel = cap === undefined ? raised : Math.max(this.waterLevel, Math.min(raised, cap));

    // Simultaneous drowning check across all alive units
    for (const unit of this.units) {
      if (!unit.alive) continue;
      if (drowns(unit, this.waterLevel)) {
        this.drownUnit(unit);
      }
    }

    // Remove submerged mines and crates
    for (let i = this.mines.length - 1; i >= 0; i--) {
      if (this.mines[i].pos.y < this.waterLevel) {
        this.events.push({ type: 'SPLASH', pos: { ...this.mines[i].pos } });
        this.mines.splice(i, 1);
      }
    }
    for (let i = this.crates.length - 1; i >= 0; i--) {
      if (this.crates[i].pos.y < this.waterLevel) {
        this.events.push({ type: 'SPLASH', pos: { ...this.crates[i].pos } });
        this.crates.splice(i, 1);
      }
    }
  }

  get forts(): FortStateView | null {
    return this.fortSystem ? this.fortSystem.getSnapshot() : null;
  }

  getFortFocusPoint(): Vec3 | null {
    return this.fortSystem ? this.fortSystem.getFocusPoint() : null;
  }

  fortActionBuild(slotId: string, kind: ConstructibleFortKind): boolean {
    const ctx = this.canExecuteFortAction();
    if (!ctx || !this.fortSystem) return false;
    const res = this.fortSystem.buildOnSlot(
      slotId,
      kind,
      this.activeTeamIndex,
      this.grid,
      this.units,
      this.waterLevel,
      this.rng,
      ctx.team.ammo,
      this.config.superWeapons ?? 'crates',
      this.fog.enabled,
    );
    if (!res.ok) return false;
    if (res.events.length > 0) {
      this.events.push(...res.events);
    }
    this.updateFog(0);
    return true;
  }

  fortActionUpgrade(buildingId: string): boolean {
    const ctx = this.canExecuteFortAction();
    if (!ctx || !this.fortSystem) return false;
    const res = this.fortSystem.upgradeBuilding(
      buildingId,
      this.activeTeamIndex,
      this.grid,
      this.units,
      this.waterLevel,
      ctx.team.ammo,
      this.fog.enabled,
    );
    if (!res.ok) return false;
    if (res.events.length > 0) {
      this.events.push(...res.events);
    }
    this.updateFog(0);
    return true;
  }

  fortActionRepair(buildingId: string): boolean {
    const ctx = this.canExecuteFortAction();
    if (!ctx || !this.fortSystem) return false;
    const res = this.fortSystem.repairBuilding(
      buildingId,
      this.activeTeamIndex,
      this.grid,
      this.suddenDeathActive,
    );
    if (!res.ok) return false;
    if (res.events.length > 0) {
      this.events.push(...res.events);
    }
    this.updateFog(0);
    return true;
  }

  private canExecuteFortAction(): { active: UnitState; team: TeamState } | null {
    if (!this.fortSystem) return null;
    if (this.phase !== 'ACTING') return null;
    if (this.isCharging || this.activeTool !== null) return null;
    if (
      this.selectedWeapon === 'shotgun' &&
      this.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn
    ) {
      return null;
    }
    const active = this.getActiveUnit();
    const team = this.teams[this.activeTeamIndex];
    if (!active || !active.alive || !team) return null;
    return { active, team };
  }

  private updateFog(dt: number): void {
    const extraSources = this.fortSystem
      ? this.fortSystem.getExtraVisionSources(this.fog.getBaseVisionRadius(), this.waterLevel)
      : [];
    this.fog.update(
      this.units,
      this.projectiles,
      this.waterLevel,
      dt,
      this.critters.critters,
      extraSources,
    );
  }

  private getProtectedKeepVoxelPredicate():
    | ((x: number, y: number, z: number) => boolean)
    | undefined {
    return this.fortSystem
      ? (x: number, y: number, z: number) => this.fortSystem!.isProtectedKeepVoxel(x, y, z)
      : undefined;
  }

  private processFortDamageResult(
    res: FortDamageResult,
    ownerTeamIndex: number | null,
  ): void {
    if (res.events.length > 0) {
      this.events.push(...res.events);
    }

    for (const defeatedTeam of res.destroyedKeepTeams) {
      this.eliminateTeamUnitsFromKeepCollapse(defeatedTeam);
    }

    if (res.collapses.length > 0 && this.fortCollapseDepth < FORT_MAX_COLLAPSE_QUEUE) {
      this.fortCollapseDepth++;
      try {
        for (const collapse of res.collapses) {
          this.triggerExplosion(
            collapse.pos,
            collapse.radius,
            collapse.maxDamage,
            collapse.knockback,
            ownerTeamIndex,
            'fort_collapse',
          );
        }
      } finally {
        this.fortCollapseDepth--;
      }
    }

    if (res.collapses.length > 0 || res.destroyedKeepTeams.length > 0) {
      this.updateFog(0);
    }
  }

  private eliminateTeamUnitsFromKeepCollapse(teamIndex: number): void {
    for (const unit of this.units) {
      if (!unit.alive || unit.teamIndex !== teamIndex) continue;
      const dmg = unit.hp;
      unit.pendingDamage = 0;
      unit.hp = 0;
      unit.alive = false;
      unit.frozen = false;
      unit.settled = true;
      unit.moveState = 'normal';
      unit.vel = { x: 0, y: 0, z: 0 };
      unit.eyeState = 'dead';
      this.deathHoldTimer = DEATH_ANIM_SECONDS;
      if (unit.id === this.activeUnitId) {
        this.activeUnitDamagedThisTurn = true;
      }
      this.events.push({
        type: 'UNIT_DAMAGED',
        unitId: unit.id,
        pos: { ...unit.pos },
        damage: dmg,
        killed: true,
        source: 'fort_keep_collapse',
      });
    }
  }

  private reconcileFortTerrain(ownerTeamIndex: number | null): void {
    if (!this.fortSystem) return;
    const res = this.fortSystem.reconcileTerrain(this.grid);
    this.processFortDamageResult(res, ownerTeamIndex);
  }

  get activeDisasters(): readonly DisasterState[] {
    return this.disasters.disasters;
  }

  getDisasterFocusPoint(): Vec3 | null {
    return this.disasters.getFocusPoint(this.grid);
  }

  get fireEmbers(): readonly FireEmberState[] {
    return this.hazards.fireEmbers;
  }

  get gasClouds(): readonly GasCloudState[] {
    return this.hazards.gasClouds;
  }

  getHazardFocusPoint(): Vec3 | null {
    return this.hazards.getFocusCentroid();
  }

  get activeCritters(): readonly CritterState[] {
    return this.critters.critters;
  }

  getControlledCritter(): CritterState | null {
    if (this.activeTool?.kind !== 'critter_control') return null;
    return this.critters.getCritterById(this.activeTool.critterId);
  }

  getCritterFocusPoint(): Vec3 | null {
    const controlled = this.getControlledCritter();
    if (controlled) {
      return { x: controlled.pos.x, y: controlled.pos.y, z: controlled.pos.z };
    }
    return this.critters.getFocusPoint();
  }

  drainEvents(): SimEvent[] {
    if (this.events.length === 0) return [];
    const drained = this.events.slice();
    this.events.length = 0;
    return drained;
  }

  getActiveUnit(): UnitState | null {
    if (!this.activeUnitId) return null;
    return this.units.find((u) => u.id === this.activeUnitId) ?? null;
  }

  getTeamTotalHp(teamIndex: number): number {
    let total = 0;
    for (const u of this.units) {
      if (u.alive && u.teamIndex === teamIndex) {
        total += u.hp;
      }
    }
    return total;
  }

  getAliveTeamIndices(): number[] {
    const alive: number[] = [];
    for (const team of this.teams) {
      if (this.units.some((u) => u.alive && u.teamIndex === team.index)) {
        alive.push(team.index);
      }
    }
    return alive;
  }

  getViewerTeamIndex(): number | null {
    return this.fog.getViewerTeamIndex(this.teams, this.activeTeamIndex, this.phase);
  }

  getLocalTeamIndex(): number | null {
    return null;
  }

  isLocalPlayerControllingTurn(): boolean {
    const activeTeam = this.teams[this.activeTeamIndex];
    return Boolean(activeTeam && !activeTeam.isCpu);
  }

  /** Sets the active unit's aim yaw/pitch during ACTING or RETREAT (excluding smg/drill). */
  setActiveAim(yaw: number, pitch: number): void {
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    if (this.phase !== 'ACTING' && this.phase !== 'RETREAT') return;
    if (this.activeTool?.kind === 'smg' || this.activeTool?.kind === 'drill') return;

    const active = this.getActiveUnit();
    if (!active || !active.alive) return;

    // Side View ignores client yaw: the unit turns round only by walking.
    const wrappedYaw = this.grid.strip ? snapYawToPlane(active.yaw) : wrapAngle(yaw);
    active.aimYaw = wrappedYaw;
    active.yaw = wrappedYaw;
    const minPitch =
      this.activeTool?.kind === 'blowtorch' ? BLOWTORCH_PITCH_MIN : aimPitchMinFor(this.grid.strip);
    const maxPitch = this.activeTool?.kind === 'blowtorch' ? BLOWTORCH_PITCH_MAX : AIM_PITCH_MAX;
    active.aimPitch = clamp(pitch, minPitch, maxPitch);
  }

  step(input: PlayerInput, dt: number = FIXED_DT): void {
    if (this.phase === 'MATCH_OVER' || dt <= 0) {
      return;
    }

    // Practice: the tools that don't end a turn come back once you're done with them.
    if (this.config.practice && !this.activeTool) {
      this.ropeLatchesLeft = ROPE_LATCHES;
      this.jetpackUsedThisTurn = this.pogoUsedThisTurn = this.parachuteUsedThisTurn = this.bridgeUsedThisTurn = false;
    }
    if (this.grid.strip && input.moveZ !== 0) input = { ...input, moveZ: 0 };
    this.deathHoldTimer = Math.max(0, this.deathHoldTimer - dt);
    this.earlyJump = Math.max(0, this.earlyJump - dt);

    if (!input.fireHeld) {
      this.chargeSuppressed = false;
    }
    const spaceHeld = input.jump || Boolean(input.backflip);
    if (!spaceHeld) this.jumpSuppressed = false;
    else if (this.jumpSuppressed) input = { ...input, jump: false, backflip: false };

    switch (this.phase) {
      case 'CRATE_DROP':
        this.stepCrateDrop(dt);
        break;
      case 'TURN_INTRO':
        this.stepTurnIntro(dt);
        break;
      case 'ACTING':
        this.stepActing(input, dt);
        break;
      case 'RETREAT':
        this.stepRetreat(input, dt);
        break;
      case 'RESOLVING':
        this.stepResolving(dt);
        break;
      case 'TURN_END':
        this.stepTurnEnd(dt);
        break;
    }

    this.hazards.stepGasClouds(dt, this.units, this.wind, this.hazardCallbacks());
    this.noteActingDamage();

    this.updateUnitEyes(dt);
    this.updateFog(dt);
    if (this.ropeFlight && this.activeTool?.kind !== 'rope' && (this.getActiveUnit()?.grounded || this.isActiveUnderWater())) this.ropeFlight = false;
    this.prevFireHeld = input.fireHeld;
    this.prevJump = spaceHeld;
  }

  private stepCrateDrop(dt: number): void {
    this.phaseTimer -= dt;
    let anyParachuting = false;

    for (let i = this.crates.length - 1; i >= 0; i--) {
      const crate = this.crates[i];
      if (!crate.parachuting) continue;

      crate.vel.x = 0;
      crate.vel.y = -CRATE_PARACHUTE_SPEED;
      crate.vel.z = 0;
      crate.pos.y -= CRATE_PARACHUTE_SPEED * dt;

      if (crate.pos.y < this.waterLevel) {
        this.events.push({ type: 'SPLASH', pos: { ...crate.pos } });
        this.crates.splice(i, 1);
        continue;
      }

      const surfaceY = this.grid.getSurfaceY(crate.pos.x, crate.pos.z);
      const landingCenterY = surfaceY >= 0 ? surfaceY + 1 + CRATE_RADIUS : -Infinity;

      if (
        (surfaceY >= 0 && crate.pos.y <= landingCenterY) ||
        this.grid.isSolid(crate.pos.x, crate.pos.y - CRATE_RADIUS, crate.pos.z)
      ) {
        if (surfaceY >= 0) {
          crate.pos.y = landingCenterY;
        }
        crate.vel.y = 0;
        crate.parachuting = false;
        crate.grounded = true;
      } else {
        anyParachuting = true;
      }
    }

    this.stepAllUnits({ x: 0, z: 0 }, false, dt);

    if (!anyParachuting || this.phaseTimer <= 0) {
      for (let i = this.crates.length - 1; i >= 0; i--) {
        const crate = this.crates[i];
        if (!crate.parachuting) continue;
        const surfaceY = this.grid.getSurfaceY(crate.pos.x, crate.pos.z);
        crate.parachuting = false;
        crate.vel = { x: 0, y: 0, z: 0 };
        if (surfaceY >= 0 && surfaceY + 1 >= this.waterLevel) {
          crate.pos.y = surfaceY + 1 + CRATE_RADIUS;
          crate.grounded = true;
        } else {
          this.events.push({ type: 'SPLASH', pos: { ...crate.pos } });
          this.crates.splice(i, 1);
        }
      }
      this.beginTurnIntro();
    }
  }

  private stepTurnIntro(dt: number): void {
    this.phaseTimer -= dt;
    this.stepAllUnits({ x: 0, z: 0 }, false, dt);
    this.stepMines(dt, false);
    this.stepCrates(dt);

    const active = this.getActiveUnit();
    if (!active || !active.alive) {
      this.enterTurnEnd();
      return;
    }

    if (this.phaseTimer <= 0) {
      this.enterActing(true);
    }
  }

  private stepActing(input: PlayerInput, dt: number): void {
    const active = this.getActiveUnit();
    if (!active || !active.alive) {
      if (active) this.endRope(active);
      this.activeTool = null;
      if (this.critters.hasActiveCritters()) {
        this.enterResolving();
      } else {
        this.enterTurnEnd();
      }
      return;
    }

    if (input.moveX !== 0 || input.moveZ !== 0 || input.jump || input.backflip || input.fireHeld) {
      this.unitCommitted = true;
    }

    if (!this.config.practice && this.activeTool?.kind !== 'smg' && this.activeTool?.kind !== 'critter_control') {
      this.turnTimer = Math.max(0, this.turnTimer - dt);
    }

    const spacePressed = (input.jump || Boolean(input.backflip)) && !this.prevJump;
    if (this.activeTool?.kind === 'rope' && (spacePressed || (input.fireHeld && !this.prevFireHeld))) {
      // Let go, and fly on in this same tick without the press doing anything else.
      this.endRope(active);
      input = { ...input, jump: false, backflip: false, fireHeld: false };
    }

    if (this.activeTool !== null && this.isActiveUnderWater()) {
      const { kind } = this.activeTool;
      this.endRope(active);
      this.detachJetpack();
      this.detachParachute();
      if (kind === 'blowtorch' || kind === 'drill') {
        // It was this turn's attack.
        this.activeTool = null;
        this.enterRetreat(this.attackRetreatSeconds());
        return;
      }
    }

    if (this.activeTool !== null) {
      this.leap = null;
      this.stepActiveTool(active, input, dt);
      return;
    }

    // Aiming & motion heading
    this.applyUnitLookAndHeading(active, input, dt, !this.isCharging && this.keysTurnAim(active));

    // Step movement (hold still while charging a shot)
    const activeHpBefore = effectiveHp(active);
    const unitStep = this.stepLeaping(active, input, dt);

    // Step crates & pickups
    this.stepCrates(dt);
    this.checkCratePickups();

    // Step mines (gravity, water splash, proximity trigger)
    const mineTriggered = this.stepMines(dt, true);

    const activeDamaged = unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
    if (activeDamaged) {
      this.activeUnitDamagedThisTurn = true;
      this.shotgunPendingSecondShot = false;
      this.cancelCharge();
      this.enterResolving();
      return;
    }

    if (mineTriggered) {
      this.shotgunPendingSecondShot = false;
      this.cancelCharge();
      this.enterRetreat(this.mineRetreatSeconds(this.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn));
      return;
    }

    // Turn timer expiry
    if (this.turnTimer <= 0) {
      if (this.isCharging) {
        this.releaseChargedWeapon(active);
      } else {
        this.shotgunPendingSecondShot = false;
        const shellFired = this.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn;
        if (shellFired && this.config.retreatSeconds) this.enterResolving();
        else this.endTurnIdle(active);
      }
      return;
    }

    // Armed Glide Chute auto-deploy when falling off a ledge
    const team = this.teams[this.activeTeamIndex];
    if (
      this.parachuteArmed &&
      this.selectedWeapon === 'parachute' &&
      !this.parachuteUsedThisTurn &&
      !this.weaponsBlocked() &&
      !active.grounded &&
      active.vel.y < PARACHUTE_AUTO_DEPLOY_VY &&
      team &&
      team.ammo.parachute > 0
    ) {
      this.deployParachute(active, team);
      return;
    }

    // Weapon charging & firing
    this.handleActingWeaponInput(active, input, dt);
  }

  private deployParachute(active: UnitState, team: TeamState): void {
    if (Number.isFinite(team.ammo.parachute)) {
      team.ammo.parachute--;
    }
    this.parachuteArmed = false;
    this.activeTool = { kind: 'parachute' };
    active.vel.y = Math.max(active.vel.y, -PARACHUTE_MAX_FALL_SPEED);
    active.fallStartY = active.pos.y;
    this.unitCommitted = true;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'parachute',
      pos: { ...active.pos },
    });
    this.events.push({
      type: 'CHUTE_DEPLOYED',
      unitId: active.id,
      pos: { ...active.pos },
    });
  }

  private applyUnitLookAndHeading(
    unit: UnitState,
    input: PlayerInput,
    dt: number,
    allowMoveHeading: boolean,
  ): void {
    if (this.grid.strip) {
      // Side View: walking turns the unit straight round to ±x; yaw input and strafe are ignored.
      const walking = allowMoveHeading && Math.abs(input.moveX) > 0.01;
      unit.yaw = snapYawToPlane(walking ? Math.atan2(input.moveX, 0) : unit.yaw);
      unit.aimYaw = unit.yaw;
    } else {
      if (allowMoveHeading && !input.strafe && Math.hypot(input.moveX, input.moveZ) > 0.01) {
        const targetYaw = Math.atan2(input.moveX, input.moveZ);
        const blend = Math.min(1, 12 * dt);
        unit.yaw = wrapAngle(unit.yaw + wrapAngle(targetYaw - unit.yaw) * blend);
        unit.aimYaw = wrapAngle(unit.aimYaw + wrapAngle(targetYaw - unit.aimYaw) * blend);
      }

      if (input.aimDeltaYaw !== 0) {
        unit.aimYaw = wrapAngle(unit.aimYaw + input.aimDeltaYaw);
        unit.yaw = unit.aimYaw;
      }
    }

    const minPitch = aimPitchMinFor(this.grid.strip);
    if (input.aimDeltaPitch !== 0) {
      unit.aimPitch = clamp(unit.aimPitch + input.aimDeltaPitch, minPitch, AIM_PITCH_MAX);
    } else {
      unit.aimPitch = clamp(unit.aimPitch, minPitch, AIM_PITCH_MAX);
    }
  }

  private putOnShoes(active: UnitState, team: TeamState, kind: ShoeId): void {
    if (active.shoes?.kind === kind) return;
    team.ammo[kind]--; // Infinity stays Infinity
    active.shoes = { kind, turns: shoeTurns(kind) };
    this.unitCommitted = true;
    this.events.push({ type: 'WEAPON_FIRED', unitId: active.id, weaponId: kind, pos: { ...active.pos } });
    this.events.push({ type: 'BUFF_ACTIVATED', kind: 'shoes', unitId: active.id, teamIndex: this.activeTeamIndex, pos: { ...active.pos } });
    this.chargeSuppressed = true;
    this.selectPostFreeActionWeapon(team);
  }

  private handleActingWeaponInput(active: UnitState, input: PlayerInput, dt: number): void {
    const team = this.teams[this.activeTeamIndex];
    if (!team) return;

    if (this.weaponsBlocked()) {
      this.cancelCharge();
      return;
    }

    const weaponId = this.selectedWeapon;
    const def = WEAPONS[weaponId];
    const shotgunPaidBurstContinuation =
      weaponId === 'shotgun' &&
      this.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn &&
      this.shotgunShotsLeft > 0;
    if (team.ammo[weaponId] <= 0 && !shotgunPaidBurstContinuation) return;

    const firePressed = input.fireHeld && !this.prevFireHeld;

    // Under water a ball just lets a Depth Charge go; a throw it was charging as it fell in is off.
    const dropping = weaponId === 'depth_charge' && this.isActiveUnderWater();
    if (dropping) this.cancelCharge();
    if (def.chargeable && !dropping) {
      if (input.fireHeld && !this.chargeSuppressed) {
        this.isCharging = true;
        this.chargeRatio = Math.min(1, this.chargeRatio + dt / CHARGE_DURATION);
      } else if (this.isCharging && !input.fireHeld) {
        const reported = input.releaseCharge;
        // Window is in seconds of hold time, so scale the ratio gap by the charge duration.
        if (
          reported !== undefined &&
          Math.abs(reported - this.chargeRatio) * CHARGE_DURATION <= CHARGE_REPORT_WINDOW_SECONDS
        ) {
          this.chargeRatio = reported;
        }
        this.releaseChargedWeapon(active);
      }
      return;
    }

    if (!firePressed) return;
    if (isShoes(weaponId)) {
      this.putOnShoes(active, team, weaponId);
      return;
    }

    switch (weaponId) {
      case 'shotgun':
        this.fireShotgun(active, team);
        break;
      case 'dynamite':
        this.dropDynamite(active, team);
        break;
      case 'mine':
        this.dropMine(active, team);
        break;
      case 'bat':
        this.swingBat(active);
        break;
      case 'uppercut':
        this.performUppercut(active, team);
        break;
      case 'poke':
        this.performPoke(active);
        break;
      case 'battle_axe':
        this.performBattleAxe(active, team);
        break;
      case 'smg':
        if (Number.isFinite(team.ammo.smg)) {
          team.ammo.smg--;
        }
        this.activeTool = {
          kind: 'smg',
          shotsRemaining: SMG_SHOT_COUNT,
          shotCooldown: 0,
          shotsFired: 0,
        };
        this.stats.shotsFired++;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'smg',
          pos: { ...active.pos },
        });
        this.emitQuip(active, 'fire');
        break;
      case 'blowtorch':
        if (Number.isFinite(team.ammo.blowtorch)) {
          team.ammo.blowtorch--;
        }
        active.aimPitch = clamp(active.aimPitch, BLOWTORCH_PITCH_MIN, BLOWTORCH_PITCH_MAX);
        this.torchCutting = true;
        this.activeTool = {
          kind: 'blowtorch',
          timeLeft: BLOWTORCH_DURATION,
          maxTime: BLOWTORCH_DURATION,
          distSinceCarve: BLOWTORCH_CARVE_STEP,
          burnCooldowns: {},
        };
        this.stats.shotsFired++;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'blowtorch',
          pos: { ...active.pos },
        });
        this.emitQuip(active, 'fire');
        break;
      case 'drill':
        if (Number.isFinite(team.ammo.drill)) {
          team.ammo.drill--;
        }
        this.activeTool = {
          kind: 'drill',
          timeLeft: DRILL_DURATION,
          maxTime: DRILL_DURATION,
          distSinceCarve: DRILL_CARVE_STEP,
        };
        this.stats.shotsFired++;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'drill',
          pos: { ...active.pos },
        });
        this.emitQuip(active, 'fire');
        break;
      case 'jetpack':
        if (this.jetpackUsedThisTurn) break;
        if (Number.isFinite(team.ammo.jetpack)) {
          team.ammo.jetpack--;
        }
        this.jetpackUsedThisTurn = true;
        this.activeTool = {
          kind: 'jetpack',
          fuel: JETPACK_MAX_FUEL,
          maxFuel: JETPACK_MAX_FUEL,
          thrusting: true,
        };
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'jetpack',
          pos: { ...active.pos },
        });
        break;
      case 'pogo':
        if (this.pogoUsedThisTurn) break;
        if (Number.isFinite(team.ammo.pogo)) team.ammo.pogo--;
        this.pogoUsedThisTurn = true;
        this.activeTool = { kind: 'pogo', bounce: 0, topY: active.pos.y };
        this.events.push({ type: 'WEAPON_FIRED', unitId: active.id, weaponId: 'pogo', pos: { ...active.pos } });
        if (active.grounded) this.bouncePogo(active, this.activeTool, 0);
        break;
      case 'rope':
        this.fireRope(active);
        break;
      case 'teleport':
        // Fired explicitly via executeTeleport(hitPoint, hitNormal)
        break;
      case 'girder':
        // Fired explicitly via placeSteelBridge(hitPoint, yaw, shape)
        break;
      case 'parachute':
        if (this.parachuteUsedThisTurn || team.ammo.parachute <= 0) break;
        if (!active.grounded) {
          this.deployParachute(active, team);
        } else {
          this.parachuteArmed = !this.parachuteArmed;
        }
        break;
      case 'freeze':
        if (Number.isFinite(team.ammo.freeze)) {
          team.ammo.freeze--;
        }
        for (const u of this.units) {
          if (u.alive && u.teamIndex === this.activeTeamIndex) {
            u.frozen = true;
          }
        }
        this.unitCommitted = true;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'freeze',
          pos: { ...active.pos },
        });
        this.events.push({
          type: 'BUFF_ACTIVATED',
          kind: 'freeze',
          unitId: active.id,
          teamIndex: this.activeTeamIndex,
          pos: { ...active.pos },
        });
        this.emitQuip(active, 'fire');
        this.endTurnIdle(active);
        break;
      case 'low_gravity':
        if (this.lowGravityUsedThisTurn) break;
        if (Number.isFinite(team.ammo.low_gravity)) {
          team.ammo.low_gravity--;
        }
        this.lowGravityActive = true;
        this.lowGravityUsedThisTurn = true;
        this.unitCommitted = true;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'low_gravity',
          pos: { ...active.pos },
        });
        this.events.push({
          type: 'BUFF_ACTIVATED',
          kind: 'low_gravity',
          unitId: active.id,
          teamIndex: this.activeTeamIndex,
          pos: { ...active.pos },
        });
        this.chargeSuppressed = true;
        this.selectPostFreeActionWeapon(team);
        break;
      case 'double_damage':
        if (this.doubleDamageUsedThisTurn) break;
        if (Number.isFinite(team.ammo.double_damage)) {
          team.ammo.double_damage--;
        }
        this.damageMultiplier = 2;
        this.doubleDamageUsedThisTurn = true;
        this.unitCommitted = true;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'double_damage',
          pos: { ...active.pos },
        });
        this.events.push({
          type: 'BUFF_ACTIVATED',
          kind: 'double_damage',
          unitId: active.id,
          teamIndex: this.activeTeamIndex,
          pos: { ...active.pos },
        });
        this.chargeSuppressed = true;
        this.selectPostFreeActionWeapon(team);
        break;
      case 'radar':
        if (this.radarScan) break;
        this.radarScan = scanRadar(active.pos, active.teamIndex, this.units, this.fog, this.rng);
        // owner 2A: an empty scan keeps the charge
        if (this.radarScan.pings.length > 0 && Number.isFinite(team.ammo.radar)) {
          team.ammo.radar--;
        }
        this.unitCommitted = true;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'radar',
          pos: { ...active.pos },
        });
        this.events.push({
          type: 'BUFF_ACTIVATED',
          kind: 'radar',
          unitId: active.id,
          teamIndex: this.activeTeamIndex,
          pos: { ...active.pos },
        });
        this.chargeSuppressed = true;
        this.selectPostFreeActionWeapon(team);
        break;
      case 'airstrike':
        // Fired explicitly via fireAirstrike(target, sweepYaw)
        break;
      case 'napalm_strike':
        // Fired explicitly via fireNapalmStrike(target, sweepYaw)
        break;
      case 'bazooka':
      case 'mortar':
      case 'homing':
      case 'grenade':
      case 'cluster':
      case 'banana':
      case 'holy_grenade':
      case 'poland_rocket':
      case 'molotov':
      case 'mustard_gas':
      case 'sticky_clay':
        // Handled in chargeable branch above
        break;
      case 'torpedo':
      case 'depth_charge':
        this.releaseChargedWeapon(active);
        break;
      case 'sniper':
        this.fireSniper(active, team);
        break;
      case 'ram':
      case 'hussar': {
        if (Number.isFinite(team.ammo[weaponId])) {
          team.ammo[weaponId]--;
        }
        const critter = this.critters.spawnCritter(weaponId, active, this.grid, active.aimYaw);
        this.activeTool = {
          kind: 'critter_control',
          critterId: critter.id,
          critterKind: weaponId,
        };
        this.stats.shotsFired++;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId,
          pos: { ...active.pos },
        });
        this.events.push({
          type: 'CRITTER_LAUNCH',
          kind: weaponId,
          pos: { ...critter.pos },
        });
        this.emitQuip(active, 'fire');
        this.updateFog(0);
        break;
      }
      case 'babushka':
      case 'bison': {
        if (Number.isFinite(team.ammo[weaponId])) {
          team.ammo[weaponId]--;
        }
        const critter = this.critters.spawnCritter(weaponId, active, this.grid, active.aimYaw);
        this.stats.shotsFired++;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId,
          pos: { ...active.pos },
        });
        this.events.push({
          type: 'CRITTER_LAUNCH',
          kind: weaponId,
          pos: { ...critter.pos },
        });
        this.emitQuip(active, 'fire');
        this.enterResolving();
        break;
      }
      case 'falcon': {
        if (this.homingTarget === null) {
          return;
        }
        if (Number.isFinite(team.ammo.falcon)) {
          team.ammo.falcon--;
        }
        const lockedTarget = { ...this.homingTarget };
        this.homingTarget = null;
        const critter = this.critters.spawnCritter(
          'falcon',
          active,
          this.grid,
          active.aimYaw,
          lockedTarget,
        );
        this.stats.shotsFired++;
        this.events.push({
          type: 'WEAPON_FIRED',
          unitId: active.id,
          weaponId: 'falcon',
          pos: { ...active.pos },
        });
        this.events.push({
          type: 'CRITTER_LAUNCH',
          kind: 'falcon',
          pos: { ...critter.pos },
        });
        this.emitQuip(active, 'fire');
        this.enterResolving();
        break;
      }
      case 'earthquake':
      case 'meteor_barrage':
        if (Number.isFinite(team.ammo[weaponId])) {
          team.ammo[weaponId]--;
        }
        this.launchDisaster(weaponId, active, {
          x: this.grid.sizeX / 2,
          y: this.waterLevel,
          z: this.grid.sizeZ / 2,
        });
        break;
      case 'nuke':
        this.fireFalloutSurge(active, team);
        break;
      case 'obelisk':
      case 'orbital_laser':
      case 'bomb_500kg':
        // Fired explicitly via fireSuperStrike(target)
        break;
    }
  }

  private launchDisaster(kind: DisasterKind, active: UnitState, target: Vec3): void {
    target = this.onPlane(target);
    this.disasters.start(kind, active, target, this.grid, this.waterLevel, this.rng);
    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: kind,
      pos: { ...active.pos },
    });
    this.events.push({
      type: 'DISASTER_WARNING',
      kind,
      pos: { ...target },
      ownerTeamIndex: active.teamIndex,
    });
    this.emitQuip(active, 'fire');
    this.enterResolving();
  }

  /** Fallout Surge: radiation + poison on unfrozen enemies (never lethal), then the ocean rises. */
  private fireFalloutSurge(active: UnitState, team: TeamState): void {
    if (Number.isFinite(team.ammo.nuke)) {
      team.ammo.nuke--;
    }
    for (const unit of this.units) {
      if (!unit.alive || unit.frozen || unit.teamIndex === active.teamIndex) continue;
      unit.poisoned = true;
      const radiation = Math.min(NUKE_RADIATION_DAMAGE, Math.max(0, effectiveHp(unit) - 1));
      this.applyDirectDamage(unit, radiation, active.teamIndex, 'poison');
    }
    this.raiseWaterLevel(NUKE_WATER_RISE, this.grid.sizeY * MAX_WATER_LEVEL_RATIO);

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'nuke',
      pos: { ...active.pos },
    });
    this.events.push({
      type: 'NUKE_DETONATED',
      waterLevel: this.waterLevel,
      teamIndex: active.teamIndex,
    });
    if (active.alive) {
      this.emitQuip(active, 'fire');
    }
    this.enterResolving();
  }

  private stepActiveTool(active: UnitState, input: PlayerInput, dt: number): void {
    const tool = this.activeTool;
    if (!tool) return;

    switch (tool.kind) {
      case 'blowtorch':
        this.stepBlowtorch(active, tool, input, dt);
        break;
      case 'drill':
        this.stepDrill(active, tool, input, dt);
        break;
      case 'jetpack':
        this.stepJetpack(active, tool, input, dt);
        break;
      case 'smg':
        this.stepSmg(active, tool, input, dt);
        break;
      case 'critter_control':
        this.stepCritterControl(active, tool, input, dt);
        break;
      case 'parachute':
        this.stepParachute(active, input, dt);
        break;
      case 'pogo':
        this.stepPogo(active, tool, input, dt);
        break;
      case 'rope':
        this.stepRopeTool(active, tool, input, dt);
        break;
    }
  }

  private stepParachute(active: UnitState, input: PlayerInput, dt: number): void {
    this.applyUnitLookAndHeading(active, input, dt, false);

    const moveMag = Math.hypot(input.moveX, input.moveZ);
    const moveDirX = moveMag > 0.01 ? input.moveX / moveMag : 0;
    const moveDirZ = moveMag > 0.01 ? input.moveZ / moveMag : 0;
    const targetVx = moveDirX * PARACHUTE_STEER_SPEED + this.wind.x * PARACHUTE_WIND_FACTOR;
    const targetVz = moveDirZ * PARACHUTE_STEER_SPEED + this.wind.z * PARACHUTE_WIND_FACTOR;
    const blend = Math.min(1, 8 * dt);
    active.vel.x += (targetVx - active.vel.x) * blend;
    active.vel.z += (targetVz - active.vel.z) * blend;
    active.settled = false;
    active.sleepTimer = 0;

    if (active.vel.y < -PARACHUTE_MAX_FALL_SPEED) {
      active.vel.y = -PARACHUTE_MAX_FALL_SPEED;
    }
    active.fallStartY = active.pos.y;

    const activeHpBefore = effectiveHp(active);
    const unitStep = this.stepAllUnits({ x: 0, z: 0 }, false, dt);

    if (active.alive) {
      if (active.vel.y < -PARACHUTE_MAX_FALL_SPEED) {
        active.vel.y = -PARACHUTE_MAX_FALL_SPEED;
      }
      active.fallStartY = active.pos.y;
    }

    this.stepCrates(dt);
    this.checkCratePickups();
    const mineTriggered = this.stepMines(dt, true);

    const activeDamaged = unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
    if (activeDamaged) {
      this.activeTool = null;
      this.parachuteUsedThisTurn = true;
      this.activeUnitDamagedThisTurn = true;
      this.enterResolving();
      return;
    }

    if (mineTriggered) {
      this.activeTool = null;
      this.parachuteUsedThisTurn = true;
      this.enterRetreat(MINE_FUSE_TIME);
      return;
    }

    if (active.grounded) {
      this.activeTool = null;
      this.parachuteUsedThisTurn = true;
      active.fallStartY = active.pos.y;
      if (input.fireHeld) {
        this.chargeSuppressed = true;
      }
      const team = this.teams[this.activeTeamIndex];
      if (team) {
        this.selectPostFreeActionWeapon(team);
      }
      return;
    }

    if (this.turnTimer <= 0) {
      this.activeTool = null;
      this.parachuteUsedThisTurn = true;
      this.endTurnIdle(active);
    }
  }

  private stepCritterControl(
    active: UnitState,
    tool: Extract<ActiveToolState, { kind: 'critter_control' }>,
    input: PlayerInput,
    dt: number,
  ): void {
    const activeHpBefore = effectiveHp(active);
    const unitStep = this.stepAllUnits({ x: 0, z: 0 }, false, dt);
    this.stepCrates(dt);
    this.checkCratePickups();
    this.stepMines(dt, true);
    this.stepHazards(dt);

    const activeDamagedBeforeControl =
      unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
    if (activeDamagedBeforeControl) {
      this.activeTool = null;
      this.activeUnitDamagedThisTurn = true;
      this.enterResolving();
      return;
    }

    const firePressed = input.fireHeld && !this.prevFireHeld;
    this.critters.applyControlInput(
      tool.critterId,
      this.grid.strip ? 0 : input.aimDeltaYaw,
      input.aimDeltaPitch,
      firePressed,
      this.critterCallbacks,
    );
    this.stepCritters(dt);

    const activeDamagedAfterControl = effectiveHp(active) < activeHpBefore || !active.alive;
    if (activeDamagedAfterControl) {
      this.activeUnitDamagedThisTurn = true;
    }

    if (this.critters.getCritterById(tool.critterId) === null || activeDamagedAfterControl) {
      this.activeTool = null;
      this.enterResolving();
    }
  }

  private stepSmg(
    active: UnitState,
    tool: Extract<ActiveToolState, { kind: 'smg' }>,
    input: PlayerInput,
    dt: number,
  ): void {
    this.applyUnitLookAndHeading(active, input, dt, false);

    const activeHpBefore = effectiveHp(active);
    const unitStep = this.stepAllUnits({ x: 0, z: 0 }, false, dt);
    this.stepCrates(dt);
    this.checkCratePickups();
    this.stepMines(dt, true);

    const activeDamaged = unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
    if (activeDamaged) {
      this.activeTool = null;
      this.activeUnitDamagedThisTurn = true;
      this.enterResolving();
      return;
    }

    const def = WEAPONS.smg;
    tool.shotCooldown -= dt;
    while (tool.shotsRemaining > 0 && tool.shotCooldown <= 0) {
      const origin: Vec3 = {
        x: active.pos.x,
        y: active.pos.y + 0.35,
        z: active.pos.z,
      };
      const jitterYaw = (this.rng() * 2 - 1) * SMG_SPREAD_RAD;
      const jitterPitch = (this.rng() * 2 - 1) * SMG_SPREAD_RAD;
      // Side View: the yaw jitter would drift the ray off the plane and miss balls it visibly crosses.
      const shotDir = planarDir(
        this.grid,
        getAimDirection(
          active.aimYaw + jitterYaw,
          clamp(active.aimPitch + jitterPitch, aimPitchMinFor(this.grid.strip), AIM_PITCH_MAX),
        ),
      );

      const voxelHit = raycastVoxels(this.grid, origin, shotDir, SMG_RANGE);
      const unitHit = raycastUnits(this.units, origin, shotDir, SMG_RANGE, active.id);

      const hitUnitFirst =
        unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);
      const traceEnd = hitUnitFirst && unitHit ? unitHit.point : voxelHit.point;

      this.events.push({
        type: 'SMG_TRACE',
        from: { ...origin },
        to: { ...traceEnd },
      });

      if (hitUnitFirst && unitHit) {
        this.applyDirectDamage(unitHit.unit, def.maxDamage, active.teamIndex, 'smg');
        if (!unitHit.unit.frozen) {
          const kbDir = normalize3({ x: shotDir.x, y: shotDir.y + 0.25, z: shotDir.z });
          applyKnockback(unitHit.unit, scale3(kbDir, rangedPush(this.grid, def.knockbackStrength)));
        }
        this.triggerChainReactions(unitHit.point, def.blastRadius, active.teamIndex);
      } else if (voxelHit.hit) {
        this.grid.carveCrater(
          voxelHit.point,
          def.blastRadius,
          this.getProtectedKeepVoxelPredicate(),
        );
        if (this.fortSystem) {
          const dmg = Math.round(def.maxDamage * this.damageMultiplier);
          const fortRes = this.fortSystem.onVoxelDamage(voxelHit.voxel, dmg, 'smg', this.grid);
          this.processFortDamageResult(fortRes, active.teamIndex);
        }
        this.revealExplosionToTeams(voxelHit.point, def.blastRadius, active.teamIndex);
        this.triggerChainReactions(voxelHit.point, def.blastRadius, active.teamIndex);
      }

      active.aimPitch = clamp(
        active.aimPitch + SMG_RECOIL_PITCH,
        aimPitchMinFor(this.grid.strip),
        AIM_PITCH_MAX,
      );
      tool.shotsRemaining--;
      tool.shotsFired++;
      tool.shotCooldown += SMG_SHOT_INTERVAL;

      if (!active.alive || effectiveHp(active) < activeHpBefore) {
        this.activeTool = null;
        this.activeUnitDamagedThisTurn = true;
        this.enterResolving();
        return;
      }
    }

    if (tool.shotsRemaining <= 0) {
      this.activeTool = null;
      this.enterResolving();
    }
  }

  private stepBlowtorch(
    active: UnitState,
    tool: Extract<ActiveToolState, { kind: 'blowtorch' }>,
    input: PlayerInput,
    dt: number,
  ): void {
    // Early stop on second edge-triggered fire press
    if (input.fireHeld && !this.prevFireHeld) {
      this.activeTool = null;
      this.enterRetreat(this.attackRetreatSeconds());
      return;
    }

    // Steer yaw via aimDeltaYaw + lateral input projected onto aimYaw's right vector (-cos(yaw), sin(yaw)); clamp pitch to the torch's own limits
    const rightDot =
      -Math.cos(active.aimYaw) * input.moveX + Math.sin(active.aimYaw) * input.moveZ;
    const steerYaw = input.aimDeltaYaw - rightDot * BLOWTORCH_TURN_RATE * dt;
    if (this.grid.strip) {
      // Side View: A/D turns the torch round to tunnel that way.
      if (input.moveX !== 0) {
        active.yaw = active.aimYaw = snapYawToPlane(input.moveX * (Math.PI / 2));
      }
    } else if (steerYaw !== 0) {
      active.aimYaw = wrapAngle(active.aimYaw + steerYaw);
      active.yaw = active.aimYaw;
    }
    active.aimPitch = clamp(
      active.aimPitch + input.aimDeltaPitch,
      BLOWTORCH_PITCH_MIN,
      BLOWTORCH_PITCH_MAX,
    );

    const dir = getAimDirection(active.aimYaw, active.aimPitch);
    const stepDist = BLOWTORCH_SPEED * dt;

    // While cutting, drive along the carved centerline (overriding gravity so uphill tunnels climb smoothly)
    if (this.torchCutting) {
      active.pos.x = clamp(active.pos.x + dir.x * stepDist, 2, this.grid.sizeX - 3);
      active.pos.y = clamp(
        active.pos.y + dir.y * stepDist,
        1 + UNIT_COLLISION_RADIUS,
        this.grid.sizeY - 2,
      );
      active.pos.z = clamp(active.pos.z + dir.z * stepDist, 2, this.grid.sizeZ - 3);
      active.vel = { x: 0, y: 0, z: 0 };
      active.fallStartY = active.pos.y;
      active.grounded = true;
      active.settled = false;
      active.sleepTimer = 0;
    }

    const activeHpBefore = effectiveHp(active);

    // Carve R=2.0 every 0.75 voxels ahead of the nozzle
    tool.distSinceCarve += stepDist;
    while (tool.distSinceCarve >= BLOWTORCH_CARVE_STEP) {
      tool.distSinceCarve -= BLOWTORCH_CARVE_STEP;
      const nozzleCenter: Vec3 = {
        x: active.pos.x + dir.x * BLOWTORCH_NOZZLE_OFFSET,
        y: active.pos.y + dir.y * BLOWTORCH_NOZZLE_OFFSET,
        z: active.pos.z + dir.z * BLOWTORCH_NOZZLE_OFFSET,
      };
      const { carvedCount } = this.grid.carveCrater(nozzleCenter, BLOWTORCH_RADIUS);

      if (this.fortSystem && carvedCount > 0) {
        const dmg = Math.max(1, Math.round(FORT_DIG_TOOL_VOXEL_DAMAGE * this.damageMultiplier));
        const fortRes = this.fortSystem.onVoxelDamage(nozzleCenter, dmg, 'blowtorch', this.grid);
        this.processFortDamageResult(fortRes, active.teamIndex);
        if (!active.alive || effectiveHp(active) < activeHpBefore) {
          this.activeUnitDamagedThisTurn = true;
          this.activeTool = null;
          this.enterResolving();
          return;
        }
      }

      // Nothing to bite: stop driving and let the ball walk and fall with the flame still lit
      if (carvedCount === 0 && this.torchCutting) {
        active.vel = { x: dir.x * BLOWTORCH_SPEED, y: 0, z: dir.z * BLOWTORCH_SPEED };
        active.fallStartY = active.pos.y;
      }
      // A falling ball cannot catch itself on the flame: it takes hold again only once landed
      this.torchCutting = carvedCount > 0 && (this.torchCutting || active.grounded);
    }

    // Offensive roast on nearby units with per-unit cooldown
    for (const id of Object.keys(tool.burnCooldowns)) {
      tool.burnCooldowns[id] = Math.max(0, tool.burnCooldowns[id] - dt);
    }
    for (const target of this.units) {
      if (!target.alive || target.id === active.id) continue;
      const dx = target.pos.x - active.pos.x;
      const dy = target.pos.y - active.pos.y;
      const dz = target.pos.z - active.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > BLOWTORCH_BURN_RANGE) continue;

      if (dist > 1e-6) {
        const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
        if (dot <= 0.35) continue;
      }
      if ((tool.burnCooldowns[target.id] ?? 0) > 0) continue;

      this.applyDirectDamage(target, WEAPONS.blowtorch.maxDamage, active.teamIndex, 'blowtorch');
      if (!target.frozen) {
        const pushDir = normalize3({ x: dir.x, y: dir.y + 0.35, z: dir.z });
        applyKnockback(target, scale3(pushDir, WEAPONS.blowtorch.knockbackStrength));
      }
      tool.burnCooldowns[target.id] = BLOWTORCH_BURN_COOLDOWN;
    }

    this.events.push({
      type: 'TOOL_TICK',
      tool: 'blowtorch',
      unitId: active.id,
      pos: { ...active.pos },
      dir: { ...dir },
      active: true,
    });

    if (this.torchCutting) {
      this.stepAllUnits({ x: 0, z: 0 }, false, dt, true);
    } else {
      this.stepAllUnits({ x: dir.x, z: dir.z }, false, dt);
    }
    this.stepCrates(dt);
    this.checkCratePickups();
    const mineTriggered = this.stepMines(dt, true);

    if (active.alive && drowns(active, this.waterLevel)) {
      this.activeTool = null;
      this.drownUnit(active);
      this.enterResolving();
      return;
    }

    if (effectiveHp(active) < activeHpBefore || !active.alive) {
      this.activeUnitDamagedThisTurn = true;
      this.activeTool = null;
      this.enterResolving();
      return;
    }

    if (mineTriggered) {
      this.activeTool = null;
      this.enterRetreat(this.mineRetreatSeconds(true));
      return;
    }

    tool.timeLeft = Math.max(0, tool.timeLeft - dt);
    if (tool.timeLeft <= 0) {
      this.activeTool = null;
      this.enterRetreat(this.attackRetreatSeconds());
      return;
    }

    if (this.turnTimer <= 0) {
      this.activeTool = null;
      // A ball burning out in the open may be falling: the next turn waits for the landing.
      if (this.config.retreatSeconds || !active.grounded) this.enterResolving();
      else this.enterTurnEnd();
    }
  }

  private stepDrill(
    active: UnitState,
    tool: Extract<ActiveToolState, { kind: 'drill' }>,
    input: PlayerInput,
    dt: number,
  ): void {
    // Early stop on second edge-triggered fire press
    if (input.fireHeld && !this.prevFireHeld) {
      this.activeTool = null;
      this.enterRetreat(this.attackRetreatSeconds());
      return;
    }

    const stepDist = DRILL_SPEED * dt;
    active.pos.y -= stepDist;
    active.vel = { x: 0, y: 0, z: 0 };
    active.fallStartY = active.pos.y;
    active.grounded = true;
    active.settled = false;
    active.sleepTimer = 0;

    // Safety auto-stop at bedrock or water buffer
    const minSafeY = Math.max(1 + UNIT_COLLISION_RADIUS, this.waterLevel + 1.5);
    if (active.pos.y <= minSafeY) {
      active.pos.y = minSafeY;
      active.fallStartY = active.pos.y;
      this.activeTool = null;
      this.enterRetreat(this.attackRetreatSeconds());
      return;
    }

    const activeHpBefore = effectiveHp(active);

    tool.distSinceCarve += stepDist;
    while (tool.distSinceCarve >= DRILL_CARVE_STEP) {
      tool.distSinceCarve -= DRILL_CARVE_STEP;
      const keepFloorY = Math.ceil(this.waterLevel - 2.1);
      const minCarveCenterY = keepFloorY + 0.5 + DRILL_RADIUS + 0.05;
      const carveCenter: Vec3 = {
        x: active.pos.x,
        y: Math.max(active.pos.y - 0.6, minCarveCenterY),
        z: active.pos.z,
      };
      const { carvedCount } = this.grid.carveCrater(carveCenter, DRILL_RADIUS);

      if (this.fortSystem && carvedCount > 0) {
        const dmg = Math.max(1, Math.round(FORT_DIG_TOOL_VOXEL_DAMAGE * this.damageMultiplier));
        const fortRes = this.fortSystem.onVoxelDamage(carveCenter, dmg, 'drill', this.grid);
        this.processFortDamageResult(fortRes, active.teamIndex);
        if (!active.alive || effectiveHp(active) < activeHpBefore) {
          this.activeUnitDamagedThisTurn = true;
          this.activeTool = null;
          this.enterResolving();
          return;
        }
      }

      // Open-air arch breakout check
      if (carvedCount === 0) {
        const footY = active.pos.y - UNIT_COLLISION_RADIUS;
        const solidBelow1 = this.grid.isSolid(active.pos.x, footY - 0.6, active.pos.z);
        const solidBelow2 = this.grid.isSolid(active.pos.x, footY - 1.5, active.pos.z);
        if (!solidBelow1 && !solidBelow2) {
          this.activeTool = null;
          active.grounded = false;
          active.settled = false;
          active.fallStartY = active.pos.y;
          this.enterResolving();
          return;
        }
      }
    }

    this.events.push({
      type: 'TOOL_TICK',
      tool: 'drill',
      unitId: active.id,
      pos: { ...active.pos },
      dir: { x: 0, y: -1, z: 0 },
      active: true,
    });

    this.stepAllUnits({ x: 0, z: 0 }, false, dt, true);
    this.stepCrates(dt);
    this.checkCratePickups();
    const mineTriggered = this.stepMines(dt, true);

    if (effectiveHp(active) < activeHpBefore || !active.alive) {
      this.activeUnitDamagedThisTurn = true;
      this.activeTool = null;
      this.enterResolving();
      return;
    }

    if (mineTriggered) {
      this.activeTool = null;
      this.enterRetreat(this.mineRetreatSeconds(true));
      return;
    }

    tool.timeLeft = Math.max(0, tool.timeLeft - dt);
    if (tool.timeLeft <= 0) {
      this.activeTool = null;
      this.enterRetreat(this.attackRetreatSeconds());
      return;
    }

    if (this.turnTimer <= 0) {
      this.activeTool = null;
      if (this.config.retreatSeconds) this.enterResolving();
      else this.enterTurnEnd();
    }
  }

  private stepJetpack(
    active: UnitState,
    tool: Extract<ActiveToolState, { kind: 'jetpack' }>,
    input: PlayerInput,
    dt: number,
  ): void {
    this.applyUnitLookAndHeading(active, input, dt, this.keysTurnAim(active));

    const thrusting = (input.fireHeld || input.jump) && tool.fuel > 0;
    tool.thrusting = thrusting;

    if (thrusting) {
      tool.fuel = Math.max(0, tool.fuel - dt);
      active.vel.y = Math.min(JETPACK_MAX_UP_SPEED, active.vel.y + JETPACK_THRUST_ACCEL * dt);
      active.grounded = false;
      active.settled = false;
      active.sleepTimer = 0;
    }

    // Horizontal flight steering
    const moveMag = Math.hypot(input.moveX, input.moveZ);
    if (moveMag > 0.01) {
      const targetVx = (input.moveX / moveMag) * JETPACK_STEER_SPEED;
      const targetVz = (input.moveZ / moveMag) * JETPACK_STEER_SPEED;
      const blend = Math.min(1, 10 * dt);
      active.vel.x += (targetVx - active.vel.x) * blend;
      active.vel.z += (targetVz - active.vel.z) * blend;
      active.settled = false;
      active.sleepTimer = 0;
    } else if (!active.grounded) {
      const airDamp = Math.exp(-2.5 * dt);
      active.vel.x *= airDamp;
      active.vel.z *= airDamp;
    }

    // Soft-landing protection whenever descending gently or climbing
    if (active.vel.y >= -4) {
      active.fallStartY = active.pos.y;
    }

    const activeHpBefore = effectiveHp(active);
    const unitStep = this.stepAllUnits({ x: 0, z: 0 }, false, dt);

    if (active.alive && active.vel.y >= -4) {
      active.fallStartY = active.pos.y;
    }

    this.stepCrates(dt);
    this.checkCratePickups();
    const mineTriggered = this.stepMines(dt, true);

    this.events.push({
      type: 'TOOL_TICK',
      tool: 'jetpack',
      unitId: active.id,
      pos: { ...active.pos },
      dir: getAimDirection(active.aimYaw, active.aimPitch),
      active: tool.thrusting,
    });

    const activeDamaged = unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
    if (activeDamaged) {
      this.activeUnitDamagedThisTurn = true;
      this.activeTool = null;
      this.enterResolving();
      return;
    }

    if (mineTriggered) {
      this.activeTool = null;
      this.enterRetreat(MINE_FUSE_TIME);
      return;
    }

    if (tool.fuel <= 0) {
      this.detachJetpack();
      if (input.fireHeld) {
        this.chargeSuppressed = true;
      }
      return;
    }

    if (this.turnTimer <= 0) {
      this.activeTool = null;
      this.endTurnIdle(active);
    }
  }

  private bouncePogo(
    active: UnitState,
    tool: Extract<ActiveToolState, { kind: 'pogo' }>,
    bounce: number,
  ): void {
    tool.bounce = bounce;
    tool.topY = active.pos.y;
    active.vel.y = bounceSpeed(bounce);
    active.grounded = false;
    active.settled = false;
    active.sleepTimer = 0;
    active.fallStartY = active.pos.y;
    this.events.push({ type: 'JUMP', pos: { ...active.pos }, pogo: bounce });
  }

  private stepPogo(
    active: UnitState,
    tool: Extract<ActiveToolState, { kind: 'pogo' }>,
    input: PlayerInput,
    dt: number,
  ): void {
    this.applyUnitLookAndHeading(active, input, dt, this.keysTurnAim(active));

    const mag = Math.max(1e-6, Math.hypot(input.moveX, input.moveZ));
    const speed = mag > 0.01 ? MOVE_SPEED : 0;
    const blend = Math.min(1, POGO_STEER_RATE * dt);
    active.vel.x += ((input.moveX / mag) * speed - active.vel.x) * blend;
    active.vel.z += ((input.moveZ / mag) * speed - active.vel.z) * blend;

    // The spring takes every landing, so a fall only counts once the ball is off the stick.
    active.fallStartY = active.pos.y;
    const hpBefore = effectiveHp(active);
    const unitStep = this.stepAllUnits({ x: 0, z: 0 }, false, dt);
    active.fallStartY = active.pos.y;
    tool.topY = Math.max(tool.topY, active.pos.y);

    this.stepCrates(dt);
    this.checkCratePickups();
    const mineTriggered = this.stepMines(dt, true);

    if (unitStep.activeDamaged || effectiveHp(active) < hpBefore || !active.alive) {
      this.activeUnitDamagedThisTurn = true;
      this.activeTool = null;
      this.enterResolving();
      return;
    }

    const under = active.vel.y < 0 ? this.ballUnder(active) : null;
    const stomped = under !== null && under.teamIndex !== active.teamIndex;
    if (stomped) this.stomp(active, under, tool);
    else if (active.grounded || under) this.bouncePogo(active, tool, nextBounce(tool.bounce, input.jump));

    if (mineTriggered) {
      this.activeTool = null;
      this.enterRetreat(this.mineRetreatSeconds(stomped));
    } else if (stomped) {
      this.activeTool = null;
      this.enterResolving();
    } else if (this.turnTimer <= 0) {
      this.activeTool = null;
      this.endTurnIdle(active);
    }
  }

  /** The nearest ball the falling active one has come down on, if any. */
  private ballUnder(active: UnitState): UnitState | null {
    let best: UnitState | null = null;
    for (const u of this.units) {
      if (!u.alive || u === active || !landsOn(active.pos, u.pos)) continue;
      if (!best || distance3(active.pos, u.pos) < distance3(active.pos, best.pos)) best = u;
    }
    return best;
  }

  private stomp(active: UnitState, foe: UnitState, tool: Extract<ActiveToolState, { kind: 'pogo' }>): void {
    const def = WEAPONS.pogo;
    this.applyDirectDamage(foe, stompDamage(tool.topY - foe.pos.y, def.maxDamage), active.teamIndex, 'pogo');
    // Away from the rider, or the way the rider faces when it came down dead centre.
    let away = { x: foe.pos.x - active.pos.x, z: foe.pos.z - active.pos.z };
    if (Math.hypot(away.x, away.z) < 0.05) away = { x: Math.sin(active.yaw), z: Math.cos(active.yaw) };
    const flat = Math.hypot(away.x, away.z);
    const dir = normalize3({ x: away.x / flat, y: STOMP_LIFT, z: away.z / flat });
    if (!foe.frozen) applyKnockback(foe, scale3(dir, def.knockbackStrength));

    this.bouncePogo(active, tool, 0);
    this.stats.shotsFired++;
    this.events.push({
      type: 'MELEE_STRIKE',
      kind: 'stomp',
      unitId: active.id,
      pos: { ...foe.pos },
      dir,
      hitUnitId: foe.id,
    });
    this.emitQuip(active, 'fire');
  }

  private fireRope(active: UnitState): void {
    if (this.ropeLatchesLeft <= 0) return;
    // The only event: anything at the anchor would give away a hidden ball's rope.
    this.events.push({ type: 'WEAPON_FIRED', unitId: active.id, weaponId: 'rope', pos: { ...active.pos } });
    const hold = findRopeHold(this.grid, active);
    if (!hold) return;
    this.ropeLatchesLeft--;
    this.activeTool = {
      kind: 'rope',
      swung: false,
      standing: active.grounded,
      restTime: 0,
      ...attachRope(hold, active),
    };
  }

  private stepRopeTool(
    active: UnitState,
    tool: Extract<ActiveToolState, { kind: 'rope' }>,
    input: PlayerInput,
    dt: number,
  ): void {
    // Walking with the rope attached turns the ball as ever; swinging in 3D doesn't.
    this.applyUnitLookAndHeading(active, input, dt, Boolean(this.grid.strip) || tool.standing);

    const activeHpBefore = effectiveHp(active);
    this.stepAllUnits({ x: 0, z: 0 }, false, dt, true);
    const keys = { x: input.moveX, z: input.moveZ };
    const gravityScale = this.lowGravityActive ? LOW_GRAVITY_SCALE : 1.0;
    const { drowned, standing } = stepRope(
      this.grid,
      active,
      tool,
      keys,
      input.reel ?? 0,
      this.waterLevel,
      dt,
      gravityScale,
    );
    if (drowned) this.drownUnit(active);

    this.stepCrates(dt);
    this.checkCratePickups();
    const mineTriggered = this.stepMines(dt, true);

    if (!active.alive || effectiveHp(active) < activeHpBefore) {
      this.activeUnitDamagedThisTurn = true;
      this.endRope(active);
      this.enterResolving();
      return;
    }

    if (mineTriggered) {
      this.endRope(active);
      this.enterRetreat(this.mineRetreatSeconds(false));
      return;
    }

    tool.standing = standing;
    if (!standing) tool.swung = true;
    const reel = input.reel ?? 0;
    const ledge = reel > 0 ? ledgeAbove(this.grid, tool, active.pos) : null;
    if (ledge) {
      this.endRope(active);
      active.grounded = false;
      this.leap = climbLeap(active, ledge, gravityScale);
      this.events.push({ type: 'JUMP', pos: { ...active.pos } });
    }
    const still = standing && !held(keys) && reel === 0 && Math.hypot(active.vel.x, active.vel.y, active.vel.z) < 0.5;
    tool.restTime = tool.swung && still ? tool.restTime + dt : 0;
    if (tool.restTime >= ROPE_REST_SECONDS) this.endRope(active);

    if (this.turnTimer <= 0) {
      this.endRope(active);
      this.endTurnIdle(active);
    }
  }

  private releaseChargedWeapon(active: UnitState): void {
    const team = this.teams[this.activeTeamIndex];
    const weaponId = this.selectedWeapon;
    const def = WEAPONS[weaponId];
    if (!team || team.ammo[weaponId] <= 0) {
      this.isCharging = false;
      this.chargeRatio = 0;
      return;
    }

    if (Number.isFinite(team.ammo[weaponId])) {
      team.ammo[weaponId]--;
    }
    if (def.chargeable) active.lastShotPower = clamp(this.chargeRatio, 0, 1);

    if (weaponId === 'poland_rocket') {
      const dist = def.minSpeed + (def.maxSpeed - def.minSpeed) * clamp(this.chargeRatio, 0, 1);
      const wobbleX = (this.rng() * 2 - 1) * 3;
      const wobbleZ = (this.rng() * 2 - 1) * 3;
      const targetX = clamp(
        active.pos.x + Math.sin(active.aimYaw) * dist + wobbleX,
        4,
        this.grid.sizeX - 5,
      );
      const targetZ = clamp(
        active.pos.z + Math.cos(active.aimYaw) * dist + wobbleZ,
        4,
        this.grid.sizeZ - 5,
      );
      const surfaceY = this.grid.getSurfaceY(targetX, targetZ);
      const targetY = surfaceY >= 0 ? surfaceY + 1 : this.waterLevel;
      const spawnPos: Vec3 = {
        x: active.pos.x,
        y: active.pos.y + 1.2,
        z: active.pos.z,
      };

      this.addProjectile({
        id: this.nextId('proj'),
        weaponId,
        ownerId: active.id,
        pos: spawnPos,
        vel: { x: 0, y: 26, z: 0 },
        fuse: DEFAULT_SAFETY_FUSE,
        age: 0,
        bounces: false,
        bounceRestitution: 0,
        windFactor: 0,
        blastRadius: def.blastRadius,
        maxDamage: def.maxDamage,
        knockbackStrength: def.knockbackStrength,
        polandPhase: 'climb',
        polandTarget: { x: targetX, y: targetY, z: targetZ },
        polandSpinPhase: 0,
        gravityScale: 0,
        skips: 0,
      });

      this.isCharging = false;
      this.chargeRatio = 0;
      this.stats.shotsFired++;
      this.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId,
        pos: { ...spawnPos },
      });
      this.events.push({
        type: 'SPEECH',
        unitId: active.id,
        text: 'POLAN CAN INTO SPACE?!',
        teamColor: team.color,
      });
      this.enterResolving();
      return;
    }

    const aimDir = getAimDirection(active.aimYaw, active.aimPitch);
    const under = this.isActiveUnderWater();
    const dropped = under && weaponId === 'depth_charge';
    const speed = dropped ? 0 : under ? TORPEDO_SPEED : def.minSpeed + (def.maxSpeed - def.minSpeed) * clamp(this.chargeRatio, 0, 1);

    const baseOrigin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + AIM_ORIGIN_HEIGHT,
      z: active.pos.z,
    };
    const offsetOrigin: Vec3 = dropped
      ? { ...active.pos, y: active.pos.y - UNIT_COLLISION_RADIUS - 0.4 }
      : {
          x: baseOrigin.x + aimDir.x * MUZZLE_OFFSET,
          y: baseOrigin.y + aimDir.y * MUZZLE_OFFSET,
          z: baseOrigin.z + aimDir.z * MUZZLE_OFFSET,
        };
    if (under) {
      // the tube stays in the water
      baseOrigin.y = Math.min(baseOrigin.y, this.waterLevel - 0.4);
      offsetOrigin.y = Math.min(offsetOrigin.y, this.waterLevel - 0.4);
    }
    const spawnPos = this.grid.isSolid(offsetOrigin.x, offsetOrigin.y, offsetOrigin.z)
      ? baseOrigin
      : offsetOrigin;

    const isHoly = weaponId === 'holy_grenade';
    const fuse = isHoly ? def.defaultFuse : def.hasFuse ? this.fuseSeconds : DEFAULT_SAFETY_FUSE;
    const homingTarget =
      weaponId === 'homing' && this.homingTarget ? { ...this.homingTarget } : undefined;
    if (weaponId === 'homing') {
      this.homingTarget = null;
    }

    this.addProjectile({
      id: this.nextId('proj'),
      weaponId,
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
      skips: SKIPPING_WEAPONS.has(weaponId) ? 0 : undefined,
      windFactor: def.windFactor,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
      isClusterParent: weaponId === 'cluster',
      isMortarParent: weaponId === 'mortar',
      isBananaParent: weaponId === 'banana',
      isHolyGrenade: isHoly || undefined,
      holySinging: isHoly ? false : undefined,
      homingTarget,
      homingElapsed: weaponId === 'homing' ? 0 : undefined,
      gravityScale: under ? 0 : this.lowGravityActive ? LOW_GRAVITY_SCALE : undefined,
      isMolotov: weaponId === 'molotov' || undefined,
      isMustardGas: weaponId === 'mustard_gas' || undefined,
      isStickyClay: weaponId === 'sticky_clay' || undefined,
    });

    this.isCharging = false;
    this.chargeRatio = 0;
    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId,
      pos: { ...spawnPos },
    });
    this.emitQuip(active, 'fire');
    if (weaponId === 'depth_charge') this.enterRetreat(this.attackRetreatSeconds()); // it sinks for a while
    else this.enterResolving();
  }

  private fireSniper(active: UnitState, team: TeamState): void {
    const def = WEAPONS.sniper;
    if (Number.isFinite(team.ammo.sniper)) {
      team.ammo.sniper--;
    }

    const origin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const dir = getAimDirection(active.aimYaw, active.aimPitch);
    const voxelHit = raycastVoxels(this.grid, origin, dir, SNIPER_RANGE);
    const unitHit = raycastUnits(this.units, origin, dir, SNIPER_RANGE, active.id);

    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);
    const traceEnd = hitUnitFirst && unitHit ? unitHit.point : voxelHit.point;

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'sniper',
      pos: { ...origin },
    });
    this.events.push({
      type: 'SNIPER_TRACE',
      from: { ...origin },
      to: { ...traceEnd },
    });
    this.emitQuip(active, 'fire');

    if (hitUnitFirst && unitHit) {
      this.applyDirectDamage(unitHit.unit, def.maxDamage, active.teamIndex, 'sniper');
      if (!unitHit.unit.frozen) {
        const kbDir = normalize3({ x: dir.x, y: dir.y + SHOTGUN_LIFT, z: dir.z });
        applyKnockback(unitHit.unit, scale3(kbDir, rangedPush(this.grid, def.knockbackStrength)));
      }

      const { rubble } = this.grid.carveCrater(
        unitHit.point,
        def.blastRadius,
        this.getProtectedKeepVoxelPredicate(),
      );
      this.reconcileFortTerrain(active.teamIndex);
      this.revealExplosionToTeams(unitHit.point, def.blastRadius, active.teamIndex);
      this.events.push({
        type: 'EXPLOSION',
        pos: { ...unitHit.point },
        radius: def.blastRadius,
        maxDamage: Math.round(def.maxDamage * this.damageMultiplier),
        rubble,
      });
      this.triggerChainReactions(unitHit.point, def.blastRadius, active.teamIndex);
    } else if (voxelHit.hit) {
      this.triggerExplosion(
        voxelHit.point,
        def.blastRadius,
        def.maxDamage,
        def.knockbackStrength,
        active.teamIndex,
        'sniper',
      );
    }

    this.enterResolving();
  }

  private fireShotgun(active: UnitState, team: TeamState): void {
    const def = WEAPONS.shotgun;
    if (
      this.shotgunShotsLeft === WEAPONS.shotgun.shotsPerTurn &&
      Number.isFinite(team.ammo.shotgun)
    ) {
      team.ammo.shotgun--;
    }
    const origin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const dir = getAimDirection(active.aimYaw, active.aimPitch);
    const voxelHit = raycastVoxels(this.grid, origin, dir, SHOTGUN_RANGE);
    const unitHit = raycastUnits(this.units, origin, dir, SHOTGUN_RANGE, active.id);

    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);
    const traceEnd = hitUnitFirst && unitHit ? unitHit.point : voxelHit.point;

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'shotgun',
      pos: { ...origin },
    });
    this.events.push({
      type: 'SHOTGUN_TRACE',
      from: { ...origin },
      to: { ...traceEnd },
    });
    if (this.shotgunShotsLeft === WEAPONS.shotgun.shotsPerTurn) {
      this.emitQuip(active, 'fire');
    }

    const activeHpBefore = effectiveHp(active);

    if (hitUnitFirst && unitHit) {
      this.applyDirectDamage(unitHit.unit, def.maxDamage, active.teamIndex, 'shotgun');
      if (!unitHit.unit.frozen) {
        const kbDir = normalize3({ x: dir.x, y: dir.y + SHOTGUN_LIFT, z: dir.z });
        applyKnockback(unitHit.unit, scale3(kbDir, rangedPush(this.grid, def.knockbackStrength)));
      }

      const { rubble } = this.grid.carveCrater(
        unitHit.point,
        def.blastRadius,
        this.getProtectedKeepVoxelPredicate(),
      );
      this.reconcileFortTerrain(active.teamIndex);
      this.revealExplosionToTeams(unitHit.point, def.blastRadius, active.teamIndex);
      this.events.push({
        type: 'EXPLOSION',
        pos: { ...unitHit.point },
        radius: def.blastRadius,
        maxDamage: Math.round(def.maxDamage * this.damageMultiplier),
        rubble,
      });
      this.triggerChainReactions(unitHit.point, def.blastRadius, active.teamIndex);
    } else if (voxelHit.hit) {
      this.triggerExplosion(
        voxelHit.point,
        def.blastRadius,
        def.maxDamage,
        def.knockbackStrength,
        active.teamIndex,
        'shotgun',
      );
    }

    this.shotgunShotsLeft = Math.max(0, this.shotgunShotsLeft - 1);
    const selfDamaged = effectiveHp(active) < activeHpBefore || !active.alive;
    if (selfDamaged) {
      this.activeUnitDamagedThisTurn = true;
    }

    if (this.shotgunShotsLeft === 1 && !selfDamaged) {
      this.selectedWeapon = 'shotgun';
      this.shotgunPendingSecondShot = true;
    } else {
      this.shotgunPendingSecondShot = false;
    }

    this.enterResolving();
  }

  private dropDynamite(active: UnitState, team: TeamState): void {
    const def = WEAPONS.dynamite;
    if (Number.isFinite(team.ammo.dynamite)) {
      team.ammo.dynamite--;
    }

    const dropPos: Vec3 = {
      x: active.pos.x,
      y: Math.max(this.waterLevel + 0.5, active.pos.y - UNIT_COLLISION_RADIUS + DYNAMITE_RADIUS),
      z: active.pos.z,
    };

    this.addProjectile({
      id: this.nextId('dyn'),
      weaponId: 'dynamite',
      ownerId: active.id,
      pos: dropPos,
      vel: { x: 0, y: 0, z: 0 },
      fuse: def.defaultFuse,
      age: 0,
      bounces: false,
      bounceRestitution: 0,
      windFactor: 0,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
    });

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'dynamite',
      pos: { ...dropPos },
    });
    this.emitQuip(active, 'fire');
    this.enterRetreat(this.attackRetreatSeconds());
  }

  private dropMine(active: UnitState, team: TeamState): void {
    if (Number.isFinite(team.ammo.mine)) {
      team.ammo.mine--;
    }

    const dropPos: Vec3 = {
      x: active.pos.x,
      y: Math.max(this.waterLevel + 0.5, active.pos.y - UNIT_COLLISION_RADIUS + MINE_RADIUS),
      z: active.pos.z,
    };

    this.mines.push({
      id: this.nextId('mine'),
      ownerId: active.id,
      pos: dropPos,
      vel: { x: 0, y: 0, z: 0 },
      armed: false,
      armTimer: MINE_ARM_TIME,
      triggered: false,
      fuseTimer: MINE_FUSE_TIME,
      grounded: false,
    });

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'mine',
      pos: { ...dropPos },
    });
    this.emitQuip(active, 'fire');
    this.enterRetreat(this.attackRetreatSeconds());
  }

  private swingBat(active: UnitState): void {
    const def = WEAPONS.bat;
    const aimDir = getAimDirection(active.aimYaw, active.aimPitch);
    const launchDir = normalize3({ x: aimDir.x, y: aimDir.y + BAT_LIFT, z: aimDir.z });

    for (const target of this.units) {
      if (!target.alive || target.id === active.id) continue;
      const dx = target.pos.x - active.pos.x;
      const dy = target.pos.y - active.pos.y;
      const dz = target.pos.z - active.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > BAT_RANGE) continue;

      if (dist > 1e-6) {
        const dot = (dx * aimDir.x + dy * aimDir.y + dz * aimDir.z) / dist;
        if (dot <= BAT_CONE_DOT) continue;
      }

      this.applyDirectDamage(target, def.maxDamage, active.teamIndex, 'bat');
      if (!target.frozen) {
        applyKnockback(target, scale3(launchDir, def.knockbackStrength));
      }
    }

    if (this.fortSystem) {
      const origin: Vec3 = { x: active.pos.x, y: active.pos.y + 0.35, z: active.pos.z };
      const voxelHit = raycastVoxels(this.grid, origin, aimDir, BAT_RANGE);
      if (voxelHit.hit) {
        const dmg = Math.round(def.maxDamage * this.damageMultiplier);
        const fortRes = this.fortSystem.onVoxelDamage(voxelHit.voxel, dmg, 'bat', this.grid);
        this.processFortDamageResult(fortRes, active.teamIndex);
      }
    }

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'bat',
      pos: { ...active.pos },
    });
    this.events.push({
      type: 'BAT_SWING',
      pos: { ...active.pos },
      dir: { ...aimDir },
    });
    this.emitQuip(active, 'fire');
    this.enterResolving();
  }

  private performUppercut(active: UnitState, team: TeamState): void {
    const def = WEAPONS.uppercut;
    if (Number.isFinite(team.ammo.uppercut)) {
      team.ammo.uppercut--;
    }
    const fwd: Vec3 = {
      x: Math.sin(active.aimYaw),
      y: 0,
      z: Math.cos(active.aimYaw),
    };

    const carvePos: Vec3 = {
      x: active.pos.x + fwd.x * 0.6,
      y: active.pos.y + 2.0,
      z: active.pos.z + fwd.z * 0.6,
    };
    this.grid.carveCrater(
      carvePos,
      UPPERCUT_CARVE_RADIUS,
      this.getProtectedKeepVoxelPredicate(),
    );
    if (this.fortSystem) {
      const dmg = Math.round(def.maxDamage * this.damageMultiplier);
      const fortRes = this.fortSystem.onExplosion(
        carvePos,
        UPPERCUT_CARVE_RADIUS,
        dmg,
        'uppercut',
        this.grid,
      );
      this.processFortDamageResult(fortRes, active.teamIndex);
    }
    this.revealExplosionToTeams(carvePos, UPPERCUT_CARVE_RADIUS, active.teamIndex);

    active.vel.x += fwd.x * UPPERCUT_SELF_FWD;
    active.vel.y = UPPERCUT_SELF_LIFT;
    active.vel.z += fwd.z * UPPERCUT_SELF_FWD;
    active.grounded = false;
    active.settled = false;
    active.sleepTimer = 0;
    active.fallStartY = active.pos.y;

    const launchDir = normalize3({ x: fwd.x * 0.55, y: 0.85, z: fwd.z * 0.55 });
    let firstHitUnitId: string | undefined;

    for (const target of this.units) {
      if (!target.alive || target.id === active.id) continue;
      const dx = target.pos.x - active.pos.x;
      const dy = target.pos.y - active.pos.y;
      const dz = target.pos.z - active.pos.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist > UPPERCUT_RANGE_HORIZ) continue;
      if (dy < UPPERCUT_DY_MIN || dy > UPPERCUT_DY_MAX) continue;

      if (horizDist > UPPERCUT_NEAR_DIST) {
        const dot = (dx * fwd.x + dz * fwd.z) / horizDist;
        if (dot < UPPERCUT_CONE_DOT) continue;
      }

      if (firstHitUnitId === undefined) {
        firstHitUnitId = target.id;
      }
      this.applyDirectDamage(target, def.maxDamage, active.teamIndex, 'uppercut');
      if (!target.frozen) {
        applyKnockback(target, scale3(launchDir, def.knockbackStrength));
      }
    }

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'uppercut',
      pos: { ...active.pos },
    });
    this.events.push({
      type: 'MELEE_STRIKE',
      kind: 'uppercut',
      unitId: active.id,
      pos: { ...active.pos },
      dir: { ...fwd },
      hitUnitId: firstHitUnitId,
    });
    this.emitQuip(active, 'fire');
    this.enterResolving();
  }

  private findNearestFrontUnit(
    active: UnitState,
    fwd: Vec3,
    maxDist: number,
    minDot: number,
    nearDist: number,
  ): UnitState | null {
    let best: UnitState | null = null;
    let bestDist = maxDist;

    for (const target of this.units) {
      if (!target.alive || target.id === active.id) continue;
      const dx = target.pos.x - active.pos.x;
      const dy = target.pos.y - active.pos.y;
      const dz = target.pos.z - active.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > bestDist) continue;

      if (dist > nearDist) {
        const dot = (dx * fwd.x + dz * fwd.z) / dist;
        if (dot < minDot) continue;
      }

      best = target;
      bestDist = dist;
    }

    return best;
  }

  private performPoke(active: UnitState): void {
    const def = WEAPONS.poke;
    const fwd: Vec3 = {
      x: Math.sin(active.aimYaw),
      y: 0,
      z: Math.cos(active.aimYaw),
    };
    const target = this.findNearestFrontUnit(active, fwd, POKE_RANGE, POKE_CONE_DOT, POKE_NEAR_DIST);

    if (target && !target.frozen) {
      const pushDir = normalize3({ x: fwd.x, y: 0.25, z: fwd.z });
      applyKnockback(target, scale3(pushDir, def.knockbackStrength));
    }

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'poke',
      pos: { ...active.pos },
    });
    this.events.push({
      type: 'MELEE_STRIKE',
      kind: 'poke',
      unitId: active.id,
      pos: { ...active.pos },
      dir: { ...fwd },
      hitUnitId: target?.id,
    });
    this.emitQuip(active, 'fire');
    this.enterResolving();
  }

  private performBattleAxe(active: UnitState, team: TeamState): void {
    const def = WEAPONS.battle_axe;
    if (Number.isFinite(team.ammo.battle_axe)) {
      team.ammo.battle_axe--;
    }

    const fwd: Vec3 = {
      x: Math.sin(active.aimYaw),
      y: 0,
      z: Math.cos(active.aimYaw),
    };
    const target = this.findNearestFrontUnit(active, fwd, AXE_RANGE, AXE_CONE_DOT, AXE_NEAR_DIST);

    if (target) {
      const dmg = Math.max(1, Math.floor(effectiveHp(target) / 2));
      this.applyDirectDamage(target, dmg, active.teamIndex, 'battle_axe');
      if (!target.frozen) {
        const kbDir = normalize3({ x: fwd.x, y: 0.3, z: fwd.z });
        applyKnockback(target, scale3(kbDir, def.knockbackStrength));
      }
    }

    if (this.fortSystem) {
      const origin: Vec3 = { x: active.pos.x, y: active.pos.y + 0.35, z: active.pos.z };
      const voxelHit = raycastVoxels(this.grid, origin, fwd, AXE_RANGE);
      if (voxelHit.hit) {
        const dmg = Math.round(def.maxDamage * this.damageMultiplier);
        const fortRes = this.fortSystem.onVoxelDamage(voxelHit.voxel, dmg, 'battle_axe', this.grid);
        this.processFortDamageResult(fortRes, active.teamIndex);
      }
    }

    this.stats.shotsFired++;
    this.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId: 'battle_axe',
      pos: { ...active.pos },
    });
    this.events.push({
      type: 'MELEE_STRIKE',
      kind: 'battle_axe',
      unitId: active.id,
      pos: { ...active.pos },
      dir: { ...fwd },
      hitUnitId: target?.id,
    });
    this.emitQuip(active, 'fire');
    this.enterResolving();
  }

  private stepRetreat(input: PlayerInput, dt: number): void {
    const active = this.getActiveUnit();
    this.retreatTimer = Math.max(0, this.retreatTimer - dt);

    const activeHpBefore = active ? effectiveHp(active) : 0;
    if (active && active.alive) {
      this.applyUnitLookAndHeading(active, input, dt, this.keysTurnAim(active));
    }

    const unitStep = this.stepLeaping(active, input, dt);
    this.stepProjectiles(dt);
    this.stepHazards(dt);
    this.stepMines(dt, true);
    this.stepCrates(dt);
    this.checkCratePickups();

    const activeDamaged =
      !active || !active.alive || unitStep.activeDamaged || effectiveHp(active) < activeHpBefore;

    if (activeDamaged) {
      this.activeUnitDamagedThisTurn = true;
      this.retreatTimer = 0;
      this.enterResolving();
      return;
    }

    // With the setting on, don't sit out a window nobody can use: the match is decided, or a CPU
    // ball is clear (after whatever time the weapon itself always gave it).
    const cpuClear =
      Boolean(this.teams[this.activeTeamIndex]?.isCpu) &&
      this.retreatLength - this.retreatTimer >= WEAPONS[this.selectedWeapon].retreatSeconds &&
      !this.cpuThreatened();
    const over =
      Boolean(this.config.retreatSeconds) && (this.contestedTeamCount() <= 1 || cpuClear);

    if (this.retreatTimer <= 0 || over) {
      this.enterResolving();
    }
  }

  private stepResolving(dt: number): void {
    this.resolveIdleTimer += dt;

    this.stepDisasters(dt);
    this.stepProjectiles(dt);
    this.stepCritters(dt);
    this.stepHazards(dt);
    this.stepMines(dt, true);
    this.stepCrates(dt);
    this.stepAllUnits({ x: 0, z: 0 }, false, dt);
    this.checkCratePickups();

    if (this.shotLanded && RETREAT_TIMING[this.selectedWeapon] === 'land' && this.canRetreat()) {
      this.enterRetreat(this.attackRetreatSeconds());
      return;
    }

    if (this.resolveIdleTimer >= RESOLVING_SAFETY_TIMEOUT) {
      this.forceSettleResolving();
      this.finishResolving();
      return;
    }

    let overwatchActive = false;
    if (
      this.fortSystem &&
      !this.canRetreat() &&
      this.projectiles.length === 0 &&
      !this.disasters.hasActiveDisasters() &&
      !this.critters.hasActiveCritters() &&
      this.contestedTeamCount() > 1
    ) {
      const actingUnit = this.turnActingUnitId
        ? (this.units.find((u) => u.id === this.turnActingUnitId) ?? null)
        : this.getActiveUnit();
      const pendingSecondShotgunShot =
        this.shotgunPendingSecondShot &&
        Boolean(actingUnit?.alive) &&
        !this.activeUnitDamagedThisTurn &&
        this.turnTimer > 0;
      if (!pendingSecondShotgunShot) {
        const ow = this.fortSystem.stepOverwatch(
          dt,
          this.activeTeamIndex,
          actingUnit,
          this.turnSkippedThisTurn,
          this.grid,
          this.units,
          this.fog,
        );
        if (ow.events.length > 0) {
          this.events.push(...ow.events);
        }
        if (ow.active) {
          overwatchActive = true;
          this.resolveIdleTimer = 0;
        }
        if (ow.firedShell) {
          const shell = ow.firedShell;
          this.addProjectile({
            id: this.nextId('turret'),
            weaponId: 'mortar',
            ownerId: '',
            ownerTeamIndex: shell.ownerTeamIndex,
            isTurretShell: true,
            pos: { ...shell.origin },
            vel: { ...shell.vel },
            fuse: DEFAULT_SAFETY_FUSE,
            age: 0,
            bounces: false,
            bounceRestitution: 0,
            windFactor: 0,
            blastRadius: shell.blastRadius,
            maxDamage: shell.maxDamage,
            knockbackStrength: shell.knockback,
          });
          this.resolveIdleTimer = 0;
        }
      }
    }

    const noProjectiles = this.projectiles.length === 0;
    const noActiveDisasters = !this.disasters.hasActiveDisasters();
    const noActiveCritters = !this.critters.hasActiveCritters();
    const noActiveHazards = !this.hazards.hasActiveHazards();
    const noTriggeredMines = this.mines.every((m) => !m.triggered);
    const allUnitsSettled = this.units.every((u) => !u.alive || u.settled);
    const allMinesGrounded = this.mines.every((m) => m.grounded);
    const allCratesGrounded = this.crates.every((c) => !c.parachuting && c.grounded);

    if (
      !overwatchActive &&
      noProjectiles &&
      noActiveDisasters &&
      noActiveCritters &&
      noActiveHazards &&
      noTriggeredMines &&
      allUnitsSettled &&
      allMinesGrounded &&
      allCratesGrounded
    ) {
      this.finishResolving();
    }
  }

  private stepDisasters(dt: number): void {
    if (!this.disasters.hasActiveDisasters()) return;
    this.disasters.step(
      dt,
      this.grid,
      this.units,
      this.waterLevel,
      this.rng,
      this.damageMultiplier,
      this.disasterCallbacks,
    );
  }

  private stepCritters(dt: number): void {
    if (!this.critters.hasActiveCritters()) return;
    this.critters.step(
      dt,
      this.grid,
      this.units,
      this.mines,
      this.waterLevel,
      this.critterCallbacks,
    );
  }

  private stepHazards(dt: number): void {
    if (this.hazards.fireEmbers.length === 0) return;
    this.hazards.step(dt, this.grid, this.units, this.mines, this.waterLevel, this.wind, this.hazardCallbacks());
  }

  private hazardCallbacks(): HazardStepCallbacks {
    return {
      onFireDamage: (unit, amount, _emberPos, ownerTeamIndex) => {
        if (!unit.alive || unit.frozen) return;
        this.applyDirectDamage(
          unit,
          amount,
          ownerTeamIndex >= 0 ? ownerTeamIndex : null,
          'fire',
        );
        this.events.push({
          type: 'FIRE_TICK',
          unitId: unit.id,
          pos: { ...unit.pos },
          amount: Math.round(amount * this.damageMultiplier),
        });
      },
      onGasPoison: (unit, amount) => {
        if (!unit.alive || unit.frozen) return;
        this.events.push({
          type: 'POISON_TICK',
          unitId: unit.id,
          pos: { ...unit.pos },
          amount,
        });
      },
      onMineTriggered: (mine) => {
        mine.fuseTimer = MINE_FUSE_TIME;
        this.resolveIdleTimer = 0;
        this.events.push({
          type: 'MINE_TRIGGERED',
          mineId: mine.id,
          pos: { ...mine.pos },
        });
      },
    };
  }

  private forceSettleResolving(): void {
    // Force-clear any stuck projectiles, active critters, active hazards, and triggered mines so turns never soft-lock
    this.projectiles.length = 0;
    this.disasters.clear();
    this.critters.clear();
    this.hazards.settleForTimeout();
    this.fortSystem?.resetTurnOverwatch();
    for (let i = this.mines.length - 1; i >= 0; i--) {
      if (this.mines[i].triggered) {
        this.mines.splice(i, 1);
      } else {
        this.mines[i].vel = { x: 0, y: 0, z: 0 };
        this.mines[i].grounded = true;
      }
    }
    for (const crate of this.crates) {
      crate.parachuting = false;
      crate.vel = { x: 0, y: 0, z: 0 };
      crate.grounded = true;
    }
    for (const unit of this.units) {
      if (!unit.alive) continue;
      unit.vel = { x: 0, y: 0, z: 0 };
      unit.settled = true;
      unit.moveState = 'normal';
    }
  }

  private finishResolving(): void {
    const active = this.getActiveUnit();
    if (
      this.shotgunPendingSecondShot &&
      this.contestedTeamCount() > 1 &&
      active &&
      active.alive &&
      !this.activeUnitDamagedThisTurn &&
      this.turnTimer > 0
    ) {
      this.shotgunPendingSecondShot = false;
      this.selectedWeapon = 'shotgun';
      this.enterActing(false);
      return;
    }

    this.shotgunPendingSecondShot = false;
    if (this.canRetreat()) {
      this.enterRetreat(this.attackRetreatSeconds());
      return;
    }
    this.enterTurnEnd();
  }

  private stepTurnEnd(dt: number): void {
    this.phaseTimer -= dt;
    this.stepAllUnits({ x: 0, z: 0 }, false, dt);
    this.stepMines(dt, false);
    this.stepCrates(dt);
    this.settleDamage(); // a ball hurt during TURN_END itself (a fall, a mine)

    if (this.phaseTimer > 0 || (!this.config.fogOfWar && this.deathHoldTimer > 0)) return;

    if (this.gunGame && this.scoreGunTurn()) return;
    if (this.checkMatchOver()) return;

    const prevTeamIndex = this.activeTeamIndex;
    // in gun game a team with nobody standing still plays: its balls are about to return
    const playing = () => (this.gunGame ? this.teams.map((t) => t.index) : this.getAliveTeamIndices());
    const aliveTeams = playing();
    let nextTeamIndex = aliveTeams.find((idx) => idx > prevTeamIndex);
    if (nextTeamIndex === undefined) {
      nextTeamIndex = aliveTeams[0];
    }

    if (this.config.practice) {
      this.restockPractice();
      nextTeamIndex = 0;
    }

    this.activeTeamIndex = nextTeamIndex;

    // Round wrap detection works even after Team 0 is eliminated
    if (nextTeamIndex <= prevTeamIndex) {
      this.roundNumber++;
      if (
        !this.gunGame &&
        this.config.suddenDeathRound > 0 &&
        this.roundNumber >= this.config.suddenDeathRound
      ) {
        this.applySuddenDeathStep();
        if (this.checkMatchOver()) return;
      }

      if (this.fortSystem) {
        const roundFortRes = this.fortSystem.onRoundStart(this.grid, this.suddenDeathActive);
        this.processFortDamageResult(roundFortRes, null);
        if (this.checkMatchOver()) return;
      }

      // If the chosen next team drowned during Sudden Death or lost its Keep, advance to next surviving team
      const remainingTeams = playing();
      if (!remainingTeams.includes(this.activeTeamIndex)) {
        const fallback = remainingTeams.find((idx) => idx > prevTeamIndex);
        this.activeTeamIndex = fallback !== undefined ? fallback : remainingTeams[0];
      }
    }

    if (this.fortSystem) {
      const nextTeam = this.teams[this.activeTeamIndex];
      if (nextTeam) {
        const turnFortRes = this.fortSystem.onTurnStart(
          this.activeTeamIndex,
          this.rng,
          nextTeam.ammo,
        );
        if (turnFortRes.events.length > 0) {
          this.events.push(...turnFortRes.events);
        }
        if (turnFortRes.wonderWinnerTeamIndex !== null) {
          this.activeTool = null;
          this.winnerTeamIndex = turnFortRes.wonderWinnerTeamIndex;
          this.isDraw = false;
          this.phase = 'MATCH_OVER';
          this.events.push({
            type: 'MATCH_ENDED',
            winnerTeamIndex: this.winnerTeamIndex,
            isDraw: false,
          });
          const victor = this.units.find(
            (u) => u.alive && u.teamIndex === this.winnerTeamIndex,
          );
          if (victor) {
            this.emitQuip(victor, 'victory');
          }
          return;
        }
      }
    }

    this.turnCount++;
    this.rollWind();
    if (this.gunGame) this.returnBeatenBalls(this.activeTeamIndex);
    this.activeUnitId = this.pickNextAliveUnit(this.activeTeamIndex);
    const step = this.teams[this.activeTeamIndex]?.gunStep;
    const last = this.lastWeaponByTeam.get(this.activeTeamIndex) ?? 'bazooka';
    this.selectTurnWeapon(step === undefined ? last : GUN_LADDER[step]);
    this.activeUnitDamagedThisTurn = false;

    if (
      this.config.crateIntervalTurns > 0 &&
      this.turnCount % this.config.crateIntervalTurns === 0 &&
      this.crates.length < MAX_CRATES
    ) {
      if (this.spawnParachuteCrate()) {
        this.phase = 'CRATE_DROP';
        this.phaseTimer = CRATE_DROP_TIMEOUT;
        return;
      }
    }

    this.beginTurnIntro();
  }

  private applySuddenDeathStep(): void {
    const firstTrigger = !this.suddenDeathActive;
    if (firstTrigger) {
      this.suddenDeathActive = true;
      if (this.config.suddenDeathOneHp) {
        for (const unit of this.units) {
          if (unit.alive) {
            unit.hp = Math.min(unit.hp, 1);
          }
        }
      }
    }

    // Announce first (with the resulting level) so SUDDEN_DEATH precedes this step's drowning events.
    this.events.push({
      type: 'SUDDEN_DEATH',
      waterLevel: this.waterLevel + SUDDEN_DEATH_WATER_STEP,
      firstTrigger,
    });
    this.raiseWaterLevel(SUDDEN_DEATH_WATER_STEP);
  }

  private spawnParachuteCrate(): boolean {
    let spots = findSpawnPoints(this.grid, this.grid.strip ? 24 : 1, this.waterLevel, this.rng);
    if (spots.length === 0) return false;
    if (this.grid.strip) {
      // Open sky only: nothing solid above the landing spot. Else drop on the highest column.
      const g = this.grid;
      const open = spots.filter((s) => g.getSurfaceY(Math.floor(s.x), g.planeZ) === Math.floor(s.y) - 1);
      if (open.length > 0) spots = open;
      else {
        const row = Math.floor(g.planeZ) * g.sizeX;
        let bestX = 0;
        let bestY = -Infinity;
        for (let x = 0; x < g.sizeX; x++) {
          const y = g.getSurfaceY(x, g.planeZ);
          if (!g.structureColumns?.[row + x] && y > bestY) [bestX, bestY] = [x, y];
        }
        spots = [{ x: bestX + 0.5, y: g.getSurfaceY(bestX, g.planeZ) + 1, z: g.planeZ }];
      }
    }
    const sp = spots[0];
    let dropY = sp.y + CRATE_DROP_HEIGHT;
    if (this.roofed) {
      // lowered from the roof, however near it is
      dropY = sp.y + CRATE_RADIUS;
      while (dropY < sp.y + CRATE_DROP_HEIGHT && !this.grid.isSolid(sp.x, dropY + 2, sp.z)) dropY++;
    }

    const isHealth = this.gunGame || this.rng() < 0.5; // a weapon crate would break the ladder
    let weaponId: WeaponId | undefined;
    if (!isHealth) {
      const superMode = this.config.superWeapons ?? 'crates';
      const pool = this.crateWeaponPool();
      const supers = this.usable(SUPER_WEAPONS);
      weaponId =
        superMode !== 'off' && this.rng() < SUPER_WEAPON_CRATE_CHANCE
          ? supers[Math.floor(this.rng() * supers.length)]
          : pool[Math.floor(this.rng() * pool.length)];
    }

    this.crates.push({
      id: this.nextId('crate'),
      kind: isHealth ? 'health' : 'weapon',
      weaponId,
      pos: { x: sp.x, y: dropY, z: sp.z },
      vel: { x: 0, y: -CRATE_PARACHUTE_SPEED, z: 0 },
      parachuting: true,
      grounded: false,
    });

    return true;
  }

  /** Teams with a ball the turn's hits have not already beaten. */
  private contestedTeamCount(): number {
    return new Set(this.units.filter((u) => u.alive && effectiveHp(u) > 0).map((u) => u.teamIndex)).size;
  }

  private checkMatchOver(): boolean {
    this.settleDamage(); // sudden death and fort collapses can hurt between turns
    const aliveTeams = this.getAliveTeamIndices();
    // gun game is won on the ladder, never by clearing the field
    if (this.config.practice || this.gunGame || aliveTeams.length > 1) return false;
    this.endMatch(aliveTeams[0] ?? null);
    return true;
  }

  private endMatch(winner: number | null): void {
    this.activeTool = null;
    this.phase = 'MATCH_OVER';
    this.winnerTeamIndex = winner;
    this.isDraw = winner === null;
    this.events.push({ type: 'MATCH_ENDED', winnerTeamIndex: winner, isDraw: this.isDraw });
    const victor = this.units.find((u) => u.alive && u.teamIndex === winner);
    if (victor) this.emitQuip(victor, 'victory');
  }

  /** `stepAllUnits` with the player's keys, plus the active ball's hop and backflip. */
  private stepLeaping(
    active: UnitState | null | undefined,
    input: PlayerInput,
    dt: number,
  ): { activeDamaged: boolean } {
    const keys = input.turnOnly ? { x: 0, z: 0 } : { x: input.moveX, z: input.moveZ };
    // Hold still while charging a shot.
    let move = this.isCharging ? { x: 0, z: 0 } : keys;
    let jump = !this.isCharging && input.jump;
    let flip = !this.isCharging && Boolean(input.backflip);
    if (active?.alive && swims(active, this.waterLevel)) {
      this.leap = null;
      return this.stepAllUnits(move, false, dt, false, this.isCharging ? 0 : clamp(input.reel ?? 0, -1, 1));
    }
    if (!active?.alive) return this.stepAllUnits(move, jump, dt);

    if (active.moveState === 'knocked') this.leap = null;
    else if (this.leap?.long) {
      const long = this.leap.long;
      if (active.grounded) long.landed = true;
      // Timed from touchdown, so a step down on the way doesn't cut it short.
      if (long.landed) long.skid -= dt;
      if (long.skid <= 0) this.leap = null;
    } else if (active.grounded) {
      // On a ledge just climbed the leap stays until the swing key is let go: see `ignoresKeys`.
      if (!(this.leap?.spot && this.leap.ignoreHeld && held(keys))) this.leap = null;
    }
    // Nothing starts during a skid.
    if (this.leap?.long?.landed) jump = flip = false;
    let long = jump && Boolean(input.longJump);
    // A backflip press with no hop left to turn is an ordinary jump press.
    if (flip && (!this.leap || this.leap.flipped || this.leap.long)) {
      jump = true;
      flip = input.jump; // unless the hop it turns starts in this very step
    }
    if (jump && !active.grounded && active.moveState !== 'knocked') {
      // Online the button can stay down a tick longer than the long-jump flag does.
      this.earlyLong = long || (this.earlyJump > 0 && this.earlyLong);
      this.earlyJump = EARLY_JUMP_SECONDS;
    }
    if (active.grounded && !this.leap?.long) {
      if (this.earlyJump > 0 && !this.isCharging) {
        jump = true;
        long ||= this.earlyLong;
      }
      this.earlyJump = 0;
    }
    let longVy: number | null = null;
    if (jump && active.grounded && active.moveState !== 'knocked') {
      if (long && held(move)) {
        const start = startLongJump(active, move);
        this.leap = start.leap;
        longVy = start.vy;
      } else {
        this.leap = startLeap(active, move);
        if (long) flip = true; // Shift+Space standing still
      }
    }

    if (this.leap) {
      const { ignoreHeld } = this.leap;
      move = steerLeap(this.leap, active, move);
      // Charging zeroes the movement; that isn't the player letting go of the key.
      if (this.isCharging) this.leap.ignoreHeld = ignoreHeld;
    }
    const result = this.stepAllUnits(move, jump, dt);

    // Climbing shoes: a wall that takes most of a long jump's speed ends it, so the held key can climb.
    const flying = this.leap?.long;
    if (
      flying &&
      !flying.landed &&
      wears(active, 'climbing_shoes') &&
      Math.hypot(active.vel.x, active.vel.z) < 0.75 * flying.speed
    ) {
      this.leap = null;
    }

    // After the step, which has just given an ordinary jump's speed.
    if (longVy !== null && !active.grounded) active.vel.y = longVy;
    // The hop onto a ledge ends where it lands: against a wall, what is left of its push would fling the ball off.
    if (this.leap?.spot && active.grounded && active.moveState !== 'knocked') active.vel.x = active.vel.z = 0;
    // After the step, so a take-off and a flip in the same tick don't overwrite each other.
    if (flip && this.leap && !this.leap.long && !active.grounded && active.moveState !== 'knocked') {
      const gravityScale = this.lowGravityActive ? LOW_GRAVITY_SCALE : 1.0;
      if (backflip(this.leap, active, held(keys), gravityScale)) {
        this.events.push({ type: 'JUMP', pos: { ...active.pos }, flipUnitId: active.id });
      }
    }
    return result;
  }

  private stepAllUnits(
    activeMoveDir: { x: number; z: number },
    activeJump: boolean,
    dt: number,
    skipActiveUnit = false,
    activeUp = 0,
  ): { activeDamaged: boolean } {
    let activeDamaged = false;

    for (const unit of this.units) {
      if (!unit.alive) continue;
      const isActive = unit.id === this.activeUnitId;
      if (skipActiveUnit && isActive) continue;
      const moveDir = isActive ? activeMoveDir : { x: 0, z: 0 };
      const jump = isActive ? activeJump : false;
      const gravityScale = this.lowGravityActive ? LOW_GRAVITY_SCALE : 1.0;

      const res = stepUnitMovement(
        this.grid,
        unit,
        moveDir,
        jump,
        this.waterLevel,
        dt,
        gravityScale,
        isActive && this.activeTool === null,
        isActive ? activeUp : 0,
      );

      if (res.jumped) {
        this.events.push({ type: 'JUMP', pos: { ...unit.pos } });
      }

      if (res.drowned) {
        this.drownUnit(unit);
        if (isActive) activeDamaged = true;
        continue;
      }

      if (res.fallDamage > 0) {
        unit.hurtTimer = 1.0;
        unit.eyeState = 'hurt';
        if (res.fallDamage > this.stats.biggestSingleHit.damage) {
          this.stats.biggestSingleHit = { unitName: unit.name, damage: res.fallDamage };
        }
        this.events.push({
          type: 'UNIT_DAMAGED',
          unitId: unit.id,
          pos: { ...unit.pos },
          damage: res.fallDamage,
          killed: false,
          source: 'fall',
        });
        this.emitQuip(unit, 'hurt');
        if (isActive) activeDamaged = true;
      }
    }

    return { activeDamaged };
  }

  private drownUnit(unit: UnitState): void {
    unit.pendingDamage = 0;
    unit.hp = 0;
    unit.alive = false;
    unit.frozen = false;
    unit.shoes = undefined;
    unit.settled = true;
    unit.moveState = 'normal';
    unit.grounded = false;
    unit.vel = { x: 0, y: 0, z: 0 };
    unit.eyeState = 'dead';
    this.deathHoldTimer = DEATH_ANIM_SECONDS;
    this.stats.drownings++;

    this.events.push({
      type: 'UNIT_DROWNED',
      unitId: unit.id,
      pos: { ...unit.pos },
    });
    this.events.push({
      type: 'SPLASH',
      pos: { x: unit.pos.x, y: this.waterLevel, z: unit.pos.z },
    });
    this.emitQuip(unit, 'drown');
    if (unit.id === this.activeUnitId) {
      this.activeUnitDamagedThisTurn = true;
    }
  }

  private stepProjectiles(dt: number): void {
    if (this.projectiles.length === 0) return;

    const remaining: ProjectileState[] = [];
    const newlySpawned: ProjectileState[] = [];

    for (const proj of this.projectiles) {
      if (proj.isStickyClay && proj.stuck) {
        if (
          proj.stuckVoxel &&
          !this.grid.isSolid(proj.stuckVoxel.x, proj.stuckVoxel.y, proj.stuckVoxel.z)
        ) {
          proj.stuck = false;
          proj.stuckVoxel = undefined;
        } else {
          proj.age += dt;
          proj.fuse -= dt;
          if (proj.fuse <= 0) {
            this.detonateProjectile(proj, newlySpawned);
            continue;
          }
          remaining.push(proj);
          continue;
        }
      }

      if (proj.weaponId === 'dynamite') {
        proj.age += dt;
        proj.fuse -= dt;
        const fall = stepFallingObject(
          this.grid,
          proj.pos,
          proj.vel,
          DYNAMITE_RADIUS,
          this.waterLevel,
          dt,
        );
        if (fall.drowned) {
          this.events.push({ type: 'SPLASH', pos: { ...proj.pos } });
          continue;
        }
        if (proj.fuse <= 0) {
          this.detonateProjectile(proj, newlySpawned);
          continue;
        }
        remaining.push(proj);
        continue;
      }

      // Homing Missile active guidance
      if (proj.weaponId === 'homing' && proj.homingTarget && proj.age >= HOMING_CLIMB_SECONDS) {
        proj.homingElapsed = (proj.homingElapsed ?? 0) + dt;
        if (proj.homingElapsed <= HOMING_MAX_STEER_SECONDS) {
          if (distance3(proj.pos, proj.homingTarget) <= HOMING_PROXIMITY_DETONATE) {
            this.detonateProjectile(proj, newlySpawned);
            continue;
          }
          const toTarget = normalize3({
            x: proj.homingTarget.x - proj.pos.x,
            y: proj.homingTarget.y - proj.pos.y,
            z: proj.homingTarget.z - proj.pos.z,
          });
          const curSpeed = Math.max(24, Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z));
          const curDir = normalize3(proj.vel);
          const nextDir = rotateDirectionToward(curDir, toTarget, HOMING_TURN_RATE * dt);
          proj.vel.x = nextDir.x * curSpeed;
          proj.vel.y = nextDir.y * curSpeed;
          proj.vel.z = nextDir.z * curSpeed;
          proj.gravityScale = 0.08;
        } else {
          proj.gravityScale = this.lowGravityActive ? LOW_GRAVITY_SCALE : 1;
        }
      }

      // Poland Space Rocket corkscrew climb -> apex sputter -> nose-dive
      if (proj.weaponId === 'poland_rocket' && proj.polandPhase === 'climb') {
        if (proj.age >= POLAND_CLIMB_SECONDS) {
          proj.polandPhase = 'dive';
          this.events.push({
            type: 'POLAND_ROCKET_APEX',
            pos: { ...proj.pos },
            ownerId: proj.ownerId,
          });
          const owner = this.units.find((u) => u.id === proj.ownerId);
          const ownerTeam = owner ? this.teams[owner.teamIndex] : undefined;
          this.events.push({
            type: 'SPEECH',
            unitId: proj.ownerId,
            text: 'oh kurwa...',
            teamColor: ownerTeam ? ownerTeam.color : '#ffffff',
          });
          if (proj.polandTarget) {
            const sy = this.grid.getSurfaceY(proj.polandTarget.x, proj.polandTarget.z);
            const aimTarget: Vec3 = {
              x: proj.polandTarget.x,
              y: sy >= 0 ? sy + 1 : this.waterLevel,
              z: proj.polandTarget.z,
            };
            const diveDir = normalize3({
              x: aimTarget.x - proj.pos.x,
              y: aimTarget.y - proj.pos.y,
              z: aimTarget.z - proj.pos.z,
            });
            proj.vel.x = diveDir.x * POLAND_DIVE_SPEED;
            proj.vel.y = diveDir.y * POLAND_DIVE_SPEED;
            proj.vel.z = diveDir.z * POLAND_DIVE_SPEED;
          }
          proj.gravityScale = 0.25;
        } else {
          proj.gravityScale = 0;
          proj.polandSpinPhase = (proj.polandSpinPhase ?? 0) + dt * 16;
          proj.vel.x = Math.cos(proj.polandSpinPhase) * 3.5;
          proj.vel.y = 26;
          proj.vel.z = Math.sin(proj.polandSpinPhase) * 3.5;
        }
      }

      const skips = proj.skips;
      const dry = proj.pos.y >= this.waterLevel;
      const res = stepProjectile(this.grid, this.units, proj, this.wind, this.waterLevel, dt);
      if (proj.skips !== skips) {
        this.events.push({ type: 'SPLASH', pos: { x: proj.pos.x, y: this.waterLevel, z: proj.pos.z }, skip: proj.skips });
      } else if (dry && !res.drowned && proj.pos.y < this.waterLevel) {
        this.events.push({ type: 'SPLASH', pos: { ...proj.pos, y: this.waterLevel } }); // a Torpedo or Depth Charge goes on down
      }
      if (res.hit || res.bounced || res.drowned || proj.rolling) this.shotLanded = true;
      if (res.bounced) {
        this.events.push({ type: 'BOUNCE', pos: { ...proj.pos } });
      }
      if (res.drowned) {
        this.events.push({ type: 'SPLASH', pos: { ...proj.pos } });
        continue;
      }

      // Post-step proximity detonate for actively homing missile
      if (
        proj.weaponId === 'homing' &&
        proj.homingTarget &&
        proj.age >= HOMING_CLIMB_SECONDS &&
        (proj.homingElapsed ?? 0) <= HOMING_MAX_STEER_SECONDS &&
        distance3(proj.pos, proj.homingTarget) <= HOMING_PROXIMITY_DETONATE
      ) {
        this.detonateProjectile(proj, newlySpawned);
        continue;
      }

      if (proj.isStickyClay) {
        if (res.hit && res.hitUnitId) {
          this.detonateProjectile(proj, newlySpawned);
          continue;
        }
        if (res.hit && res.hitPoint) {
          const n = res.normal ?? { x: 0, y: 1, z: 0 };
          proj.pos = {
            x: res.hitPoint.x + n.x * STICKY_SURFACE_OFFSET,
            y: res.hitPoint.y + n.y * STICKY_SURFACE_OFFSET,
            z: res.hitPoint.z + n.z * STICKY_SURFACE_OFFSET,
          };
          proj.vel = { x: 0, y: 0, z: 0 };
          proj.stuck = true;
          proj.stuckVoxel = res.hitVoxel ? { ...res.hitVoxel } : undefined;
          this.events.push({ type: 'STICKY_ATTACH', pos: { ...proj.pos } });
          if (proj.fuse <= 0) {
            this.detonateProjectile(proj, newlySpawned);
            continue;
          }
          remaining.push(proj);
          continue;
        }
        if (proj.fuse <= 0) {
          this.detonateProjectile(proj, newlySpawned);
          continue;
        }
        remaining.push(proj);
        continue;
      }

      if (proj.bounces) {
        // Timed bouncing explosives (grenade, cluster, banana, holy grenade) wait for fuse; deflect gently off units
        if (res.hit) {
          proj.vel.x *= -0.35;
          proj.vel.z *= -0.35;
          proj.vel.y = Math.max(2, Math.abs(proj.vel.y) * 0.25);

          // Nudge projectile clear of the hit unit's capsule surface to prevent consecutive-tick BOUNCE spam
          if (res.hitUnitId) {
            const hitUnit = this.units.find((u) => u.id === res.hitUnitId);
            if (hitUnit) {
              const dx = proj.pos.x - hitUnit.pos.x;
              const dz = proj.pos.z - hitUnit.pos.z;
              const hDist = Math.hypot(dx, dz);
              if (hDist > 1e-4) {
                const nx = dx / hDist;
                const nz = dz / hDist;
                proj.pos.x += nx * 0.14;
                proj.pos.z += nz * 0.14;
              } else {
                proj.pos.y += 0.14;
              }
            }
          }

          this.events.push({ type: 'BOUNCE', pos: { ...proj.pos } });
        }

        if (proj.isHolyGrenade && !proj.holySinging) {
          const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
          const settled =
            speed < 1.2 && this.grid.isSolid(proj.pos.x, proj.pos.y - 0.5, proj.pos.z);
          if (settled || proj.fuse <= HOLY_CHOIR_DURATION) {
            proj.holySinging = true;
            proj.fuse = HOLY_CHOIR_DURATION;
            this.events.push({ type: 'HOLY_CHOIR', pos: { ...proj.pos } });
            this.resolveIdleTimer = 0;
          }
        }

        if (proj.fuse <= 0) {
          this.detonateProjectile(proj, newlySpawned);
          continue;
        }
      } else if (proj.weaponId === 'depth_charge' && proj.gravityScale === 0 && proj.age < DEPTH_CHARGE_WAIT && res.hit && !res.hitUnitId) {
        // let go by a ball at the bottom: it lies there until that ball has had time to get away
      } else if (res.hit || proj.fuse <= 0) {
        this.detonateProjectile(proj, newlySpawned);
        continue;
      }

      remaining.push(proj);
    }

    this.projectiles = remaining;
    // Side View: the hold keeps each fragment's 3D x speed, so a full-circle split fans along the strip.
    for (const p of newlySpawned) this.addProjectile(p);
  }

  private detonateProjectile(proj: ProjectileState, newlySpawned: ProjectileState[]): void {
    this.shotLanded = true;
    const owner = this.units.find((u) => u.id === proj.ownerId);
    const attackerTeam =
      proj.ownerTeamIndex !== undefined ? proj.ownerTeamIndex : owner ? owner.teamIndex : null;
    const ownerTeamIndex = attackerTeam ?? -1;

    if (proj.isMolotov) {
      this.events.push({
        type: 'FIRE_SHATTER',
        pos: { ...proj.pos },
        count: MOLOTOV_EMBER_COUNT,
      });
      this.hazards.spawnFireBurst(proj.pos, MOLOTOV_EMBER_COUNT, ownerTeamIndex, this.rng, this.grid);
      this.triggerExplosion(proj.pos, 1.8, 10, 10, attackerTeam, 'molotov');
      return;
    }

    if (proj.isNapalmCanister) {
      this.events.push({
        type: 'FIRE_SHATTER',
        pos: { ...proj.pos },
        count: NAPALM_EMBER_COUNT,
      });
      this.hazards.spawnFireBurst(proj.pos, NAPALM_EMBER_COUNT, ownerTeamIndex, this.rng, this.grid);
      this.triggerExplosion(proj.pos, 2.0, 12, 10, attackerTeam, 'napalm_strike');
      return;
    }

    if (proj.isMeteor) {
      this.triggerExplosion(
        proj.pos,
        METEOR_BLAST_RADIUS,
        METEOR_DAMAGE,
        METEOR_KNOCKBACK,
        attackerTeam,
        'meteor_barrage',
      );
      this.hazards.spawnFireBurst(proj.pos, METEOR_EMBER_COUNT, ownerTeamIndex, this.rng, this.grid);
      return;
    }

    if (proj.isMustardGas) {
      this.events.push({
        type: 'GAS_RELEASE',
        pos: { ...proj.pos },
        radius: GAS_CLOUD_RADIUS,
      });
      this.hazards.spawnGasCloud(proj.pos, ownerTeamIndex);
      this.revealExplosionToTeams(proj.pos, GAS_CLOUD_RADIUS, attackerTeam);
      this.resolveIdleTimer = 0;
      return;
    }

    const knockback = proj.knockbackStrength ?? WEAPONS[proj.weaponId].knockbackStrength;

    this.triggerExplosion(
      proj.pos,
      proj.blastRadius,
      proj.maxDamage,
      knockback,
      attackerTeam,
      proj.isTurretShell ? 'fort_turret' : proj.weaponId,
    );

    if (proj.isClusterParent) {
      const baseAngle = this.rng() * Math.PI * 2;
      for (let i = 0; i < CLUSTER_BOMBLET_COUNT; i++) {
        const azimuth =
          baseAngle + (i * Math.PI * 2) / CLUSTER_BOMBLET_COUNT + (this.rng() - 0.5) * 0.25;
        const pitchDeg = 50 + this.rng() * 25;
        const pitch = (pitchDeg * Math.PI) / 180;
        const speed = 11 + this.rng() * 4;
        const cosP = Math.cos(pitch);

        newlySpawned.push({
          id: this.nextId('bomblet'),
          weaponId: 'cluster',
          ownerId: proj.ownerId,
          pos: { x: proj.pos.x, y: proj.pos.y + 0.8, z: proj.pos.z },
          vel: {
            x: Math.cos(azimuth) * cosP * speed,
            y: Math.sin(pitch) * speed,
            z: Math.sin(azimuth) * cosP * speed,
          },
          fuse: DEFAULT_SAFETY_FUSE,
          age: 0,
          bounces: false,
          bounceRestitution: 0,
          windFactor: 0,
          blastRadius: CLUSTER_BOMBLET_RADIUS,
          maxDamage: CLUSTER_BOMBLET_DAMAGE,
          knockbackStrength: CLUSTER_BOMBLET_KNOCKBACK,
          isBomblet: true,
        });
      }
      this.resolveIdleTimer = 0;
    }

    if (proj.isMortarParent) {
      const baseAngle = this.rng() * Math.PI * 2;
      for (let i = 0; i < MORTAR_SHRAPNEL_COUNT; i++) {
        const azimuth =
          baseAngle + (i * Math.PI * 2) / MORTAR_SHRAPNEL_COUNT + (this.rng() - 0.5) * 0.2;
        const pitchDeg = 55 + this.rng() * 17;
        const pitch = (pitchDeg * Math.PI) / 180;
        const speed = 10 + this.rng() * 4;
        const cosP = Math.cos(pitch);

        newlySpawned.push({
          id: this.nextId('shrapnel'),
          weaponId: 'mortar',
          ownerId: proj.ownerId,
          pos: { x: proj.pos.x, y: proj.pos.y + 0.8, z: proj.pos.z },
          vel: {
            x: Math.cos(azimuth) * cosP * speed,
            y: Math.sin(pitch) * speed,
            z: Math.sin(azimuth) * cosP * speed,
          },
          fuse: DEFAULT_SAFETY_FUSE,
          age: 0,
          bounces: false,
          bounceRestitution: 0,
          windFactor: 0,
          blastRadius: MORTAR_SHRAPNEL_RADIUS,
          maxDamage: MORTAR_SHRAPNEL_DAMAGE,
          knockbackStrength: MORTAR_SHRAPNEL_KNOCKBACK,
          isBomblet: true,
        });
      }
      this.resolveIdleTimer = 0;
    }

    if (proj.isBananaParent) {
      const baseAngle = this.rng() * Math.PI * 2;
      for (let i = 0; i < BANANA_MINI_COUNT; i++) {
        const azimuth =
          baseAngle + (i * Math.PI * 2) / BANANA_MINI_COUNT + (this.rng() - 0.5) * 0.2;
        const pitchDeg = 48 + this.rng() * 22;
        const pitch = (pitchDeg * Math.PI) / 180;
        const speed = 11 + this.rng() * 5;
        const cosP = Math.cos(pitch);

        newlySpawned.push({
          id: this.nextId('minibanana'),
          weaponId: 'banana',
          ownerId: proj.ownerId,
          pos: { x: proj.pos.x, y: proj.pos.y + 0.8, z: proj.pos.z },
          vel: {
            x: Math.cos(azimuth) * cosP * speed,
            y: Math.sin(pitch) * speed,
            z: Math.sin(azimuth) * cosP * speed,
          },
          fuse: 0.6 + i * 0.14,
          age: 0,
          bounces: true,
          bounceRestitution: 0.78,
          windFactor: 0,
          blastRadius: BANANA_MINI_RADIUS,
          maxDamage: BANANA_MINI_DAMAGE,
          knockbackStrength: BANANA_MINI_KNOCKBACK,
          isBomblet: true,
        });
      }
      this.resolveIdleTimer = 0;
    }
  }

  private stepMines(dt: number, allowTriggerAndDetonate: boolean): boolean {
    let triggeredAny = false;
    const toDetonate: MineState[] = [];

    for (let i = this.mines.length - 1; i >= 0; i--) {
      const mine = this.mines[i];
      const fall = stepFallingObject(
        this.grid,
        mine.pos,
        mine.vel,
        MINE_RADIUS,
        this.waterLevel,
        dt,
      );
      mine.grounded = fall.grounded;

      if (fall.drowned) {
        this.events.push({ type: 'SPLASH', pos: { ...mine.pos } });
        this.mines.splice(i, 1);
        continue;
      }

      if (!mine.armed) {
        mine.armTimer = Math.max(0, mine.armTimer - dt);
        if (mine.armTimer <= 0) {
          mine.armed = true;
        }
      }

      if (!allowTriggerAndDetonate) continue;

      if (mine.armed && !mine.triggered) {
        const nearUnit = this.units.some(
          (u) => u.alive && distance3(u.pos, mine.pos) <= MINE_TRIGGER_DIST,
        );
        if (nearUnit) {
          mine.triggered = true;
          mine.fuseTimer = MINE_FUSE_TIME;
          triggeredAny = true;
          this.resolveIdleTimer = 0;
          this.events.push({
            type: 'MINE_TRIGGERED',
            mineId: mine.id,
            pos: { ...mine.pos },
          });
        }
      }

      if (mine.triggered) {
        mine.fuseTimer -= dt;
        if (mine.fuseTimer <= 0) {
          toDetonate.push(mine);
          this.mines.splice(i, 1);
        }
      }
    }

    for (const mine of toDetonate) {
      const owner = this.units.find((u) => u.id === mine.ownerId);
      const attackerTeam = owner ? owner.teamIndex : null;
      this.triggerExplosion(
        mine.pos,
        WEAPONS.mine.blastRadius,
        WEAPONS.mine.maxDamage,
        WEAPONS.mine.knockbackStrength,
        attackerTeam,
        'mine',
      );
    }

    return triggeredAny;
  }

  private stepCrates(dt: number): void {
    for (let i = this.crates.length - 1; i >= 0; i--) {
      const crate = this.crates[i];
      if (crate.parachuting) continue;

      const fall = stepFallingObject(
        this.grid,
        crate.pos,
        crate.vel,
        CRATE_RADIUS,
        this.waterLevel,
        dt,
      );
      crate.grounded = fall.grounded;

      if (fall.drowned) {
        this.events.push({ type: 'SPLASH', pos: { ...crate.pos } });
        this.crates.splice(i, 1);
      }
    }
  }

  private checkCratePickups(): void {
    for (let i = this.crates.length - 1; i >= 0; i--) {
      const crate = this.crates[i];
      if (crate.parachuting) continue;

      let collector: UnitState | null = null;
      let bestDist = CRATE_PICKUP_DIST;
      for (const unit of this.units) {
        if (!unit.alive) continue;
        const dist = distance3(unit.pos, crate.pos);
        if (dist <= bestDist) {
          bestDist = dist;
          collector = unit;
        }
      }

      if (!collector) continue;

      this.crates.splice(i, 1);
      this.stats.cratesCollected++;

      if (crate.kind === 'health') {
        collector.hp = Math.min(collector.maxHp, collector.hp + CRATE_HEALTH_AMOUNT);
        collector.poisoned = false;
      } else if (crate.weaponId) {
        const team = this.teams[collector.teamIndex];
        if (team && Number.isFinite(team.ammo[crate.weaponId])) {
          team.ammo[crate.weaponId] += 1;
        }
      }

      this.events.push({
        type: 'CRATE_COLLECTED',
        unitId: collector.id,
        pos: { ...crate.pos },
        kind: crate.kind,
        weaponId: crate.weaponId,
      });
      this.emitQuip(collector, 'crate');
    }
  }

  private triggerExplosion(
    center: Vec3,
    radius: number,
    maxDamage: number,
    knockback: number,
    attackerTeamIndex: number | null,
    source: string,
    remainingDamage?: Record<string, number>,
  ): void {
    const queue: PendingExplosion[] = [
      { pos: { ...center }, radius, maxDamage, knockback, attackerTeamIndex, source },
    ];
    // Per-unit caps (post-multiplier) apply to the primary blast only, never to chain reactions.
    let caps = remainingDamage;

    while (queue.length > 0) {
      const current = queue.shift()!;
      this.resolveIdleTimer = 0;

      const applyActiveMult =
        current.source !== 'fort_collapse' && current.source !== 'fort_turret';
      const mult = applyActiveMult ? this.damageMultiplier : 1;
      const effectiveMaxDamage = current.maxDamage > 0 ? Math.round(current.maxDamage * mult) : 0;

      const { rubble, hits } = applyExplosion(
        this.grid,
        this.units,
        current.pos,
        current.radius,
        effectiveMaxDamage,
        current.knockback,
        caps,
        this.fortSystem
          ? {
              isProtectedVoxel: (x, y, z) => this.fortSystem!.isProtectedKeepVoxel(x, y, z),
              getDamageMultiplier: (u) => this.fortSystem!.getBunkerDamageMultiplier(u, this.grid),
            }
          : undefined,
      );
      caps = undefined;

      this.revealExplosionToTeams(current.pos, current.radius, current.attackerTeamIndex);

      this.events.push({
        type: 'EXPLOSION',
        pos: { ...current.pos },
        radius: current.radius,
        maxDamage: effectiveMaxDamage,
        rubble,
      });

      for (const hit of hits) {
        const unit = this.units.find((u) => u.id === hit.unitId);
        if (!unit || hit.damage <= 0) continue;
        this.recordDamageOutcome(unit, hit.damage, current.attackerTeamIndex, current.source);
      }

      if (this.fortSystem) {
        const fortRes = this.fortSystem.onExplosion(
          current.pos,
          current.radius,
          effectiveMaxDamage,
          current.source,
          this.grid,
        );
        this.processFortDamageResult(fortRes, current.attackerTeamIndex);
      }

      this.collectChainReactions(current.pos, current.radius, current.attackerTeamIndex, queue);
    }
  }

  private triggerChainReactions(
    center: Vec3,
    radius: number,
    attackerTeamIndex: number | null,
  ): void {
    const queue: PendingExplosion[] = [];
    this.collectChainReactions(center, radius, attackerTeamIndex, queue);
    for (const next of queue) {
      this.triggerExplosion(
        next.pos,
        next.radius,
        next.maxDamage,
        next.knockback,
        next.attackerTeamIndex,
        next.source,
      );
    }
  }

  private revealExplosionToTeams(
    pos: Vec3,
    radius: number,
    attackerTeamIndex: number | null,
  ): void {
    if (!this.fog.enabled) return;
    const revealRadius = Math.max(12, radius * 2.2);
    if (attackerTeamIndex !== null) {
      this.fog.addTemporaryReveal(attackerTeamIndex, pos, revealRadius);
    }
    for (const team of this.teams) {
      if (team.index === attackerTeamIndex) continue;
      if (this.fog.isNearVisibleArea(team.index, pos, 16)) {
        this.fog.addTemporaryReveal(team.index, pos, Math.max(10, radius * 1.8));
      }
    }
  }

  private collectChainReactions(
    center: Vec3,
    radius: number,
    attackerTeamIndex: number | null,
    queue: PendingExplosion[],
  ): void {
    const triggerRadius = radius + CHAIN_REACTION_PADDING;

    for (let i = this.mines.length - 1; i >= 0; i--) {
      const mine = this.mines[i];
      if (distance3(mine.pos, center) <= triggerRadius) {
        this.mines.splice(i, 1);
        queue.push({
          pos: { ...mine.pos },
          radius: WEAPONS.mine.blastRadius,
          maxDamage: WEAPONS.mine.maxDamage,
          knockback: WEAPONS.mine.knockbackStrength,
          attackerTeamIndex,
          source: 'mine',
        });
      }
    }

    for (let i = this.crates.length - 1; i >= 0; i--) {
      const crate = this.crates[i];
      if (distance3(crate.pos, center) <= triggerRadius) {
        this.crates.splice(i, 1);
        queue.push({
          pos: { ...crate.pos },
          radius: CRATE_BLAST_RADIUS,
          maxDamage: CRATE_BLAST_DAMAGE,
          knockback: CRATE_BLAST_KNOCKBACK,
          attackerTeamIndex,
          source: 'crate',
        });
      }
    }
  }

  private applyDirectDamage(
    unit: UnitState,
    damage: number,
    attackerTeamIndex: number | null,
    source: string,
  ): void {
    if (!unit.alive || unit.frozen || damage <= 0) return;
    let scaledDamage =
      source !== 'fall' && source !== 'poison'
        ? Math.round(damage * this.damageMultiplier)
        : damage;
    if (this.fortSystem && source !== 'poison' && source !== 'fall') {
      const bunkerMult = this.fortSystem.getBunkerDamageMultiplier(unit, this.grid);
      if (bunkerMult !== 1) {
        scaledDamage = Math.max(1, Math.round(scaledDamage * bunkerMult));
      }
    }
    if (scaledDamage <= 0) return;
    const lost = addPendingDamage(unit, scaledDamage);
    if (lost > 0) this.recordDamageOutcome(unit, lost, attackerTeamIndex, source);
  }

  /** Takes off what the turn's hits recorded, all at once; balls that reach zero die now. */
  private settleDamage(): void {
    for (const unit of this.units) {
      const pending = unit.pendingDamage;
      if (!pending) continue;
      unit.pendingDamage = 0;
      if (!unit.alive) continue;
      unit.hp = Math.max(0, unit.hp - pending);
      if (unit.hp > 0) continue;
      unit.alive = false;
      unit.frozen = false;
      unit.settled = true;
      unit.moveState = 'normal';
      unit.vel = { x: 0, y: 0, z: 0 };
      unit.eyeState = 'dead';
      this.deathHoldTimer = DEATH_ANIM_SECONDS;
      // The hit already showed its number, so this one only reports the death.
      this.events.push({
        type: 'UNIT_DAMAGED',
        unitId: unit.id,
        pos: { ...unit.pos },
        damage: 0,
        killed: true,
        source: 'settle',
      });
    }
  }

  private recordDamageOutcome(
    unit: UnitState,
    damage: number,
    attackerTeamIndex: number | null,
    source: string,
  ): void {
    unit.hurtTimer = 1.0;
    unit.eyeState = 'hurt';

    if (
      attackerTeamIndex !== null &&
      attackerTeamIndex >= 0 &&
      attackerTeamIndex < this.stats.totalDamageByTeam.length &&
      attackerTeamIndex !== unit.teamIndex
    ) {
      this.stats.totalDamageByTeam[attackerTeamIndex] += damage;
    }

    if (damage > this.stats.biggestSingleHit.damage) {
      this.stats.biggestSingleHit = { unitName: unit.name, damage };
    }

    if (unit.id === this.activeUnitId) {
      this.activeUnitDamagedThisTurn = true;
    }

    this.events.push({
      type: 'UNIT_DAMAGED',
      unitId: unit.id,
      pos: { ...unit.pos },
      damage,
      killed: false,
      source,
    });
    this.emitQuip(unit, 'hurt');
  }

  private emitQuip(unit: UnitState, category: QuipCategory): void {
    const team = this.teams[unit.teamIndex];
    const text = pickQuip(unit.nationId, category, this.rng, this.config.customNations ?? {});
    this.events.push({
      type: 'SPEECH',
      unitId: unit.id,
      text,
      teamColor: team ? team.color : '#ffffff',
    });
  }

  private updateUnitEyes(dt: number): void {
    const dangerZones = this.disasters.getDangerZones();
    for (const unit of this.units) {
      if (!unit.alive) {
        unit.eyeState = 'dead';
        continue;
      }

      if (unit.hurtTimer > 0) {
        unit.hurtTimer = Math.max(0, unit.hurtTimer - dt);
        unit.eyeState = 'hurt';
        continue;
      }

      const fallingFast = !unit.grounded && unit.vel.y < -8;
      const nearWater = unit.pos.y < this.waterLevel + 3;
      const nearDanger =
        this.mines.some((m) => m.triggered && distance3(m.pos, unit.pos) < 6) ||
        this.projectiles.some((p) => distance3(p.pos, unit.pos) < 6) ||
        dangerZones.some(
          (z) =>
            (z.horizontal
              ? Math.hypot(z.pos.x - unit.pos.x, z.pos.z - unit.pos.z)
              : distance3(z.pos, unit.pos)) <= z.radius,
        );

      if (fallingFast || nearWater || nearDanger) {
        unit.eyeState = 'panic';
        continue;
      }

      if (
        unit.id === this.activeUnitId &&
        this.phase === 'ACTING' &&
        (this.isCharging ||
          this.selectedWeapon === 'shotgun' ||
          this.selectedWeapon === 'sniper' ||
          this.selectedWeapon === 'smg' ||
          this.selectedWeapon === 'bazooka')
      ) {
        unit.eyeState = 'aiming';
        continue;
      }

      unit.eyeState = 'idle';
    }
  }
}
