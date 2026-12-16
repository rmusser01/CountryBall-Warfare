import type { VoxelGrid } from '../voxel/VoxelGrid';
import type { FogOfWar } from './FogOfWar';

export const FIXED_DT = 1 / 60;
export const GRID_X = 128;
export const GRID_Y = 64;
export const GRID_Z = 128;
export const CHUNK_SIZE = 16;
export const INITIAL_WATER_LEVEL = 6.0;
export const UNIT_COLLISION_RADIUS = 1.2;
export const UNIT_START_HP = 100;
export const UNIT_MAX_HP = 150;
export const AIM_PITCH_MIN = -Math.PI / 4;
export const AIM_PITCH_MAX = (85 * Math.PI) / 180;

export const TEAM_COLORS = ['#e63946', '#3a86ff', '#ffb703', '#2ec4b6'] as const;
export type TeamColor = (typeof TEAM_COLORS)[number];

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export enum VoxelMaterial {
  AIR = 0,
  GRASS = 1,
  DIRT = 2,
  ROCK = 3,
  SAND = 4,
  SNOW = 5,
  CHARRED = 6,
  BEDROCK = 7,
}

export type IslandPreset = 'archipelago' | 'twin_peaks' | 'atoll' | 'fortress_mesa';
export type BiomeId = 'temperate' | 'alpine' | 'desert' | 'volcanic';
export type MapSizeId = 'small' | 'medium' | 'large';

export interface MapSizePreset {
  id: MapSizeId;
  label: string;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  initialWaterLevel: number;
  fogVisionScale: number;
  maxOrbitDistance: number;
  setupOrbitDistance: number;
}

export const MAP_SIZE_PRESETS: Record<MapSizeId, MapSizePreset> = {
  small: {
    id: 'small',
    label: 'Small (128)',
    sizeX: 128,
    sizeY: 64,
    sizeZ: 128,
    initialWaterLevel: 6.0,
    fogVisionScale: 1.0,
    maxOrbitDistance: 135,
    setupOrbitDistance: 92,
  },
  medium: {
    id: 'medium',
    label: 'Medium (192)',
    sizeX: 192,
    sizeY: 72,
    sizeZ: 192,
    initialWaterLevel: 7.0,
    fogVisionScale: 1.15,
    maxOrbitDistance: 195,
    setupOrbitDistance: 132,
  },
  large: {
    id: 'large',
    label: 'Large (256)',
    sizeX: 256,
    sizeY: 80,
    sizeZ: 256,
    initialWaterLevel: 8.0,
    fogVisionScale: 1.3,
    maxOrbitDistance: 260,
    setupOrbitDistance: 175,
  },
};

/**
 * Resolve a map size preset by ID, defaulting to 'small' when omitted.
 */
export function getMapSizePreset(id?: MapSizeId): MapSizePreset {
  return MAP_SIZE_PRESETS[id ?? 'small'] ?? MAP_SIZE_PRESETS.small;
}
export type CpuDifficulty = 'easy' | 'normal' | 'hard';
export type NationShape = 'sphere' | 'cube' | 'brick' | 'pennant' | 'slab';

export type AccessoryId =
  | 'none'
  | 'plunger'
  | 'sunglasses'
  | 'tophat_monocle'
  | 'beret'
  | 'pickelhaube'
  | 'ushanka'
  | 'headband'
  | 'chefhat'
  | 'coonskin'
  | 'viking';

export type QuipCategory = 'fire' | 'hurt' | 'drown' | 'victory' | 'crate';

export interface NationDef {
  id: string;
  name: string;
  shape: NationShape;
  accessory: AccessoryId;
  upsideDown?: boolean;
  capsuleRadius: number;
  capsuleHeight: number;
  quips: Record<QuipCategory, readonly string[]>;
}

export type WeaponCategory = 'artillery' | 'explosives' | 'precision' | 'utility';

export type WeaponId =
  | 'bazooka'
  | 'mortar'
  | 'homing'
  | 'airstrike'
  | 'napalm_strike'
  | 'grenade'
  | 'cluster'
  | 'banana'
  | 'holy_grenade'
  | 'poland_rocket'
  | 'molotov'
  | 'mustard_gas'
  | 'sticky_clay'
  | 'dynamite'
  | 'mine'
  | 'shotgun'
  | 'sniper'
  | 'smg'
  | 'bat'
  | 'uppercut'
  | 'poke'
  | 'battle_axe'
  | 'blowtorch'
  | 'drill'
  | 'jetpack'
  | 'teleport';

export interface WeaponDef {
  id: WeaponId;
  category: WeaponCategory;
  name: string;
  shortName: string;
  initialAmmo: number;
  blastRadius: number;
  maxDamage: number;
  knockbackStrength: number;
  windFactor: number;
  bounces: boolean;
  bounceRestitution: number;
  hasFuse: boolean;
  defaultFuse: number;
  chargeable: boolean;
  minSpeed: number;
  maxSpeed: number;
  shotsPerTurn: number;
  retreatSeconds: number;
  tip: string;
}

export type ActiveToolState =
  | {
      kind: 'blowtorch';
      timeLeft: number;
      maxTime: number;
      distSinceCarve: number;
      burnCooldowns: Record<string, number>;
    }
  | {
      kind: 'drill';
      timeLeft: number;
      maxTime: number;
      distSinceCarve: number;
    }
  | {
      kind: 'jetpack';
      fuel: number;
      maxFuel: number;
      thrusting: boolean;
    }
  | {
      kind: 'smg';
      shotsRemaining: number;
      shotCooldown: number;
      shotsFired: number;
    };

export type TurnPhase =
  | 'CRATE_DROP'
  | 'TURN_INTRO'
  | 'ACTING'
  | 'RETREAT'
  | 'RESOLVING'
  | 'TURN_END'
  | 'MATCH_OVER';

export type EyeState = 'idle' | 'aiming' | 'panic' | 'hurt' | 'dead';

export interface PlayerInput {
  moveX: number;
  moveZ: number;
  jump: boolean;
  aimDeltaYaw: number;
  aimDeltaPitch: number;
  fireHeld: boolean;
}

export interface UnitState {
  id: string;
  teamIndex: number;
  nationId: string;
  name: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  poisoned: boolean;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  aimYaw: number;
  aimPitch: number;
  grounded: boolean;
  settled: boolean;
  sleepTimer: number;
  fallStartY: number;
  eyeState: EyeState;
  hurtTimer: number;
  capsuleRadius: number;
  capsuleHeight: number;
}

export interface ProjectileState {
  id: string;
  weaponId: WeaponId;
  ownerId: string;
  pos: Vec3;
  vel: Vec3;
  fuse: number;
  age: number;
  bounces: boolean;
  bounceRestitution?: number;
  windFactor: number;
  blastRadius: number;
  maxDamage: number;
  knockbackStrength?: number;
  isClusterParent?: boolean;
  isBomblet?: boolean;
  isMortarParent?: boolean;
  isBananaParent?: boolean;
  isHolyGrenade?: boolean;
  holySinging?: boolean;
  homingTarget?: Vec3;
  homingElapsed?: number;
  polandPhase?: 'climb' | 'dive';
  polandTarget?: Vec3;
  polandSpinPhase?: number;
  gravityScale?: number;
  stuck?: boolean;
  stuckVoxel?: Vec3;
  isMolotov?: boolean;
  isNapalmCanister?: boolean;
  isMustardGas?: boolean;
  isStickyClay?: boolean;
}

export interface FireEmberState {
  id: string;
  ownerTeamIndex: number;
  pos: Vec3;
  vel: Vec3;
  life: number;
  maxLife: number;
  grounded: boolean;
  lastScorchedKey: string | null;
  burnCooldowns: Record<string, number>;
}

export interface GasCloudState {
  id: string;
  ownerTeamIndex: number;
  pos: Vec3;
  radius: number;
  life: number;
  maxLife: number;
  affectedUnitIds: string[];
}

export interface MineState {
  id: string;
  ownerId: string;
  pos: Vec3;
  vel: Vec3;
  armed: boolean;
  armTimer: number;
  triggered: boolean;
  fuseTimer: number;
  grounded: boolean;
}

export interface CrateState {
  id: string;
  kind: 'health' | 'weapon';
  weaponId?: WeaponId;
  pos: Vec3;
  vel: Vec3;
  parachuting: boolean;
  grounded: boolean;
}

export interface TeamConfig {
  name: string;
  color: string;
  isCpu: boolean;
  cpuDifficulty: CpuDifficulty;
  nations: string[];
}

export interface TeamState {
  index: number;
  name: string;
  color: string;
  isCpu: boolean;
  cpuDifficulty: CpuDifficulty;
  ammo: Record<WeaponId, number>;
  nextUnitCursor: number;
}

export interface CustomSpawnPin {
  id: string;
  x: number;
  y: number;
  z: number;
  teamIndex: number | null;
}

export interface MatchConfig {
  seed: string;
  preset: IslandPreset;
  biome: BiomeId;
  mapSize?: MapSizeId;
  customWaterLevel?: number;
  customSpawns?: CustomSpawnPin[];
  customMapId?: string;
  customMapName?: string;
  turnSeconds: number;
  suddenDeathRound: number;
  suddenDeathOneHp: boolean;
  crateIntervalTurns: number;
  fogOfWar?: boolean;
  fogVisionRadius?: number;
  teams: TeamConfig[];
}

export interface MatchStats {
  totalDamageByTeam: number[];
  biggestSingleHit: { unitName: string; damage: number };
  drownings: number;
  shotsFired: number;
  cratesCollected: number;
}

export type SimEvent =
  | { type: 'EXPLOSION'; pos: Vec3; radius: number; maxDamage: number; rubble: Vec3[] }
  | { type: 'UNIT_DAMAGED'; unitId: string; pos: Vec3; damage: number; killed: boolean; source: string }
  | { type: 'UNIT_DROWNED'; unitId: string; pos: Vec3 }
  | { type: 'WEAPON_FIRED'; unitId: string; weaponId: WeaponId; pos: Vec3 }
  | { type: 'SHOTGUN_TRACE'; from: Vec3; to: Vec3 }
  | { type: 'BAT_SWING'; pos: Vec3; dir: Vec3 }
  | { type: 'BOUNCE'; pos: Vec3 }
  | { type: 'SPLASH'; pos: Vec3 }
  | { type: 'JUMP'; pos: Vec3 }
  | { type: 'MINE_TRIGGERED'; mineId: string; pos: Vec3 }
  | { type: 'CRATE_COLLECTED'; unitId: string; pos: Vec3; kind: 'health' | 'weapon'; weaponId?: WeaponId }
  | { type: 'SUDDEN_DEATH'; waterLevel: number; firstTrigger: boolean }
  | { type: 'SPEECH'; unitId: string; text: string; teamColor: string }
  | { type: 'TURN_STARTED'; teamIndex: number; unitId: string; roundNumber: number }
  | { type: 'MATCH_ENDED'; winnerTeamIndex: number | null; isDraw: boolean }
  | { type: 'HOLY_CHOIR'; pos: Vec3 }
  | { type: 'TOOL_TICK'; tool: 'blowtorch' | 'drill' | 'jetpack'; unitId: string; pos: Vec3; dir: Vec3; active: boolean }
  | { type: 'TELEPORT'; unitId: string; from: Vec3; to: Vec3 }
  | { type: 'SNIPER_TRACE'; from: Vec3; to: Vec3 }
  | { type: 'POLAND_ROCKET_APEX'; pos: Vec3; ownerId: string }
  | { type: 'SMG_TRACE'; from: Vec3; to: Vec3 }
  | { type: 'MELEE_STRIKE'; kind: 'uppercut' | 'poke' | 'battle_axe'; unitId: string; pos: Vec3; dir: Vec3; hitUnitId?: string }
  | { type: 'FIRE_SHATTER'; pos: Vec3; count: number }
  | { type: 'GAS_RELEASE'; pos: Vec3; radius: number }
  | { type: 'FIRE_TICK'; unitId: string; pos: Vec3; amount: number }
  | { type: 'POISON_TICK'; unitId: string; pos: Vec3; amount: number }
  | { type: 'STICKY_ATTACH'; pos: Vec3 };

/**
 * Read-only view of match state consumed by rendering, camera, and HUD layers
 * (implemented by both local `MatchEngine` and networked `RemoteMatchView`).
 */
export interface MatchView {
  readonly config: MatchConfig;
  readonly grid: VoxelGrid;
  readonly fog: FogOfWar;
  readonly phase: TurnPhase;
  readonly roundNumber: number;
  readonly turnCount: number;
  readonly waterLevel: number;
  readonly suddenDeathActive: boolean;
  readonly wind: {
    readonly x: number;
    readonly z: number;
    readonly strength: number;
    readonly angle: number;
  };
  readonly teams: readonly TeamState[];
  readonly units: readonly UnitState[];
  readonly projectiles: readonly ProjectileState[];
  readonly mines: readonly MineState[];
  readonly crates: readonly CrateState[];
  readonly fireEmbers: readonly FireEmberState[];
  readonly gasClouds: readonly GasCloudState[];
  readonly activeTeamIndex: number;
  readonly activeUnitId: string | null;
  readonly turnTimer: number;
  readonly retreatTimer: number;
  readonly selectedWeapon: WeaponId;
  readonly fuseSeconds: number;
  readonly isCharging: boolean;
  readonly chargeRatio: number;
  readonly shotgunShotsLeft: number;
  readonly activeTool: ActiveToolState | null;
  readonly jetpackUsedThisTurn: boolean;
  readonly homingTarget: Vec3 | null;
  readonly winnerTeamIndex: number | null;
  readonly isDraw: boolean;
  readonly stats: MatchStats;
  getActiveUnit(): UnitState | null;
  getTeamTotalHp(teamIndex: number): number;
  getViewerTeamIndex(): number | null;
  getHazardFocusPoint(): Vec3 | null;
  validateTeleportTarget(
    hitPoint: Vec3,
    hitNormal: Vec3,
    viewerTeam: number | null,
  ): { valid: boolean; landingPos: Vec3 };
  getLocalTeamIndex(): number | null;
  isLocalPlayerControllingTurn(): boolean;
}
