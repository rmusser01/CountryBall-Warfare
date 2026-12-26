import type { SkinId } from './Skins';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import type { AmmoRules } from './Rules';
import type { FogOfWar } from './FogOfWar';

import type { RopeLine } from '../physics/RopePhysics';

export const FIXED_DT = 1 / 60;
export const GRID_X = 128;
export const GRID_Y = 64;
export const GRID_Z = 128;
export const CHUNK_SIZE = 16;
export const INITIAL_WATER_LEVEL = 6.0;
/** Match balls are drawn and collide at this fraction of their nation's model size. */
export const BALL_SCALE = 0.75;
export const UNIT_COLLISION_RADIUS = 0.9; // 1.2 × BALL_SCALE
export const UNIT_START_HP = 100;
/** Turn end waits this long for the death animation; fixed under fog so timing never leaks hidden deaths. */
export const DEATH_ANIM_SECONDS = 2.0;
export const UNIT_MAX_HP = 150;

/** What a full health bar means for this ball: its starting health, kept as 2/3 of its cap. */
export const fullHp = (unit: { maxHp?: number }): number =>
  unit.maxHp ? Math.round((unit.maxHp * UNIT_START_HP) / UNIT_MAX_HP) : UNIT_START_HP;
export const AIM_PITCH_MIN = -Math.PI / 4;
export const AIM_PITCH_MAX = (85 * Math.PI) / 180;
/** The blowtorch climbs more steeply than it digs down. */
export const BLOWTORCH_PITCH_MIN = (-32 * Math.PI) / 180;
export const BLOWTORCH_PITCH_MAX = (60 * Math.PI) / 180;
/** Side View aims from −85° to +85°; 3D keeps AIM_PITCH_MIN. */
export const SIDE_AIM_PITCH_MIN = (-85 * Math.PI) / 180;

export function aimPitchMinFor(strip: boolean): number {
  return strip ? SIDE_AIM_PITCH_MIN : AIM_PITCH_MIN;
}

export const TEAM_COLORS = ['#e63946', '#3a86ff', '#ffb703', '#2ec4b6'] as const;
export type TeamColor = (typeof TEAM_COLORS)[number];

export const GRAVE_STYLES = ['headstone', 'cross', 'flag', 'statue', 'obelisk', 'helmet'] as const;
export type GraveStyle = (typeof GRAVE_STYLES)[number];
// All but the raspberry are files: public/sounds/<id>.mp3.
export const VICTORY_SOUNDS = [
  'fanfare', 'fanfare2', 'fanfare3', 'fanfare4',
  'cheer', 'cheer2', 'cheer3', 'cheer4',
  'airhorn', 'airhorn2', 'airhorn3', 'airhorn4', 'airhorn5',
] as const;
export type VictorySoundId = (typeof VICTORY_SOUNDS)[number];
export const LOSER_SOUNDS = [
  'trombone', 'trombone2', 'trombone3', 'trombone4', 'trombone5',
  'boo', 'boo2', 'boo3', 'boo4',
  'raspberry',
] as const;
export type LoserSoundId = (typeof LOSER_SOUNDS)[number];

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** A nation size at match scale, rounded to 3 decimals (1.2 × 0.75 is 0.8999… in floats). */
export function scaleBallSize(v: number): number {
  return Math.round(v * BALL_SCALE * 1000) / 1000;
}

/** Drowning keeps the full-size waterline: 1.2 above the feet, so shallows play as before. */
export function isUnderWaterline(pos: Vec3, waterLevel: number): boolean {
  return pos.y - UNIT_COLLISION_RADIUS + 1.2 < waterLevel;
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
  STEEL = 8,
  // Building materials for the map maker; they behave like rock in a match
  BRICK = 9,
  CONCRETE = 10,
  GLASS = 11,
  WOOD = 12,
  // Slippery ground (see the grip table in PhysicsStepper)
  ICE = 13,
  OIL = 14,
}

/** Highest valid voxel material id; decoders reject anything above. */
export const MAX_VOXEL_MATERIAL = VoxelMaterial.OIL;

export type ProceduralPreset =
  | 'shattered_archipelago'
  | 'fjord_strait'
  | 'alpine_ridge'
  | 'canyon_mesa'
  | 'peninsula_bay';

export const PROCEDURAL_PRESETS: readonly ProceduralPreset[] = [
  'shattered_archipelago',
  'fjord_strait',
  'alpine_ridge',
  'canyon_mesa',
  'peninsula_bay',
] as const;

export type IslandPreset = ProceduralPreset | 'country';
export const DEFAULT_ISLAND_PRESET: IslandPreset = 'shattered_archipelago';

export type GameMode = 'classic' | 'forts' | 'side';
export type FortTemplateId = 'twin_citadels' | 'siege_causeway' | 'highland_bastion';
export type FortBuildingKind = 'keep' | 'watchtower' | 'turret' | 'depot' | 'bunker' | 'bridge' | 'wonder';
export type ConstructibleFortKind = Exclude<FortBuildingKind, 'keep'>;

export interface FortSlotDef {
  id: string;
  x: number;
  y: number;
  z: number;
  /** `null` denotes a neutral contested slot. */
  ownerTeamIndex: number | null;
  isKeep: boolean;
  neighbors: string[];
  bridgeTargetSlotId?: string;
}

export interface FortSlotState extends FortSlotDef {
  ruinCooldown: number;
  destroyed: boolean;
  buildingId: string | null;
  connectedTeams: number[];
}

export interface FortBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface FortBuildingState {
  id: string;
  slotId: string;
  kind: FortBuildingKind;
  teamIndex: number;
  level: 1 | 2;
  hp: number;
  maxHp: number;
  pos: Vec3;
  bounds: FortBounds;
  foundationRatio: number;
  structureRatio: number;
  isolated: boolean;
  alive: boolean;
}

export interface FortStateView {
  slots: readonly FortSlotState[];
  buildings: readonly FortBuildingState[];
  fortActionUsedThisTurn: boolean;
  repairCooldownByTeam: readonly number[];
  wonderTurnsLeftByTeam: ReadonlyArray<number | null>;
  unlockedTiersByTeam: ReadonlyArray<readonly string[]>;
}

export type FortActionCommand =
  | { action: 'build'; slotId: string; building: ConstructibleFortKind }
  | { action: 'upgrade'; buildingId: string }
  | { action: 'repair'; buildingId: string };
export type BiomeId = 'temperate' | 'alpine' | 'desert' | 'volcanic';
export type MapSizeId = 'small' | 'medium' | 'large';
export type StripStyleId = 'spires' | 'construction' | 'cavern' | 'stacks' | 'islands' | 'grotto' | 'twin_forts' | 'lagoon';
export type StripStyleChoice = StripStyleId | 'random';
export const STRIP_STYLE_LABELS: Record<StripStyleChoice, string> = {
  random: 'Random',
  spires: 'Spire field',
  construction: 'Construction site',
  cavern: 'Cavern',
  stacks: 'Sea stacks',
  islands: 'Split islands',
  grotto: 'Grotto',
  twin_forts: 'Twin forts',
  lagoon: 'Lagoon',
};
export const INSIDE_MAP_HINT = 'Inside a cave: the roof is solid, so no airstrikes or other weapons from the sky.';
/** How deep the water of a map built from a seed is. Random: 3 to 15 blocks, for each sea and lake on its own. */
export type SeaDepth = 'random' | 'normal' | 'deep';
export const SEA_LABELS: Record<SeaDepth, string> = { random: 'Random', normal: 'Normal', deep: 'Deep' };

export const COUNTRY_MAP_IDS = [
  'poland',
  'usa',
  'uk',
  'france',
  'germany',
  'russia',
  'japan',
  'italy',
  'brazil',
  'canada',
  'sweden',
  'ukraine',
  'israel',
  'kazakhstan',
  'nepal',
  'spain',
  'mexico',
  'netherlands',
  'switzerland',
  'greece',
  'turkey',
  'egypt',
  'india',
  'australia',
  'south_korea',
] as const;

export type CountryMapId = (typeof COUNTRY_MAP_IDS)[number];

export type CountryMapLayout = 'single' | 'islands' | 'joined';

export interface CountryMapConfig {
  /** 'single' = 1 full-size country; 'islands' = 2–4 separated across straits; 'joined' = 2–4 welded into one landmass. */
  layout: CountryMapLayout;
  /** Explicit country list (1 for 'single', 2–4 for 'islands'/'joined'). Duplicates allowed (e.g., mirror islands). */
  countries: CountryMapId[];
  /** When true (only valid for 'islands' | 'joined'), auto-derives 2–4 countries from participating teams' rosters. */
  useTeamCountries?: boolean;
}

/** Concrete, resolved form passed into generateIsland and MatchTerrainInit (never ambiguous). */
export interface ResolvedCountryMap {
  layout: CountryMapLayout;
  countries: CountryMapId[];
}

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
 * Side View strip sizes (width x height x 8 deep). The setup turntable (44° FOV) frames the whole strip broadside
 * at 16:9; the max orbit keeps the 3D presets' ~1.48 ratio. In a match the side camera sets its own zoom
 * limits from the strip width and screen shape (HybridCamera.setSideBoard).
 */
export const STRIP_SIZE_PRESETS: Record<MapSizeId, MapSizePreset> = {
  small: { id: 'small', label: 'Small (192)', sizeX: 192, sizeY: 72, sizeZ: 8, initialWaterLevel: 6.0, fogVisionScale: 1.0, maxOrbitDistance: 200, setupOrbitDistance: 135 },
  medium: { id: 'medium', label: 'Medium (256)', sizeX: 256, sizeY: 80, sizeZ: 8, initialWaterLevel: 7.0, fogVisionScale: 1.15, maxOrbitDistance: 265, setupOrbitDistance: 180 },
  large: { id: 'large', label: 'Large (352)', sizeX: 352, sizeY: 96, sizeZ: 8, initialWaterLevel: 8.0, fogVisionScale: 1.3, maxOrbitDistance: 365, setupOrbitDistance: 245 },
};

/** A deep or random sea: the ordinary map this many blocks higher, on a board with this much more room for it. */
export const DEEP_SEA_LIFT = 12;
export const DEEP_SEA_ROOM = 16; // whole mesh chunks, so more than the lift

/** The size preset for a match: strip sizes in Side View, the 3D presets otherwise. */
export function getBoardPreset(mode: GameMode | undefined, size?: MapSizeId, sea: SeaDepth = 'normal'): MapSizePreset {
  const preset = mode === 'side' ? (STRIP_SIZE_PRESETS[size ?? 'small'] ?? STRIP_SIZE_PRESETS.small) : getMapSizePreset(size);
  return sea !== 'normal'
    ? { ...preset, sizeY: preset.sizeY + DEEP_SEA_ROOM, initialWaterLevel: preset.initialWaterLevel + DEEP_SEA_LIFT }
    : preset;
}

/**
 * The sea a match's map is built with: the match rule, or deep on the Lagoon, which always is.
 * A saved map keeps the water its maker gave it.
 */
export function seaOf(m: Pick<MatchConfig, 'gameMode' | 'stripStyle' | 'sea' | 'customWaterLevel'>): SeaDepth {
  if (m.customWaterLevel !== undefined) return 'normal';
  return m.gameMode === 'side' && m.stripStyle === 'lagoon' ? 'deep' : (m.sea ?? 'normal');
}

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
  | 'viking'
  | 'montera'
  | 'sombrero'
  | 'tulip_clogs'
  | 'army_knife'
  | 'laurel'
  | 'fez'
  | 'nemes'
  | 'cricket_bat'
  | 'cork_hat'
  | 'headset';

export type QuipCategory = 'fire' | 'hurt' | 'drown' | 'victory' | 'crate';

/** A player-made country: always a sphere, 1.2 / 2.4 capsule. Blank quip categories use generic lines. */
export interface CustomCountry {
  name: string;
  flag?: string;
  accessory: AccessoryId;
  quips: Partial<Record<QuipCategory, string[]>>;
}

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

export type WeaponCategory = 'artillery' | 'explosives' | 'precision' | 'utility' | 'super';
export type SuperWeaponMode = 'off' | 'crates' | 'sandbox';
export type BridgeShape = 'flat' | 'ramp' | 'wall';

export type WeaponId =
  | 'bazooka'
  | 'mortar'
  | 'homing'
  | 'falcon'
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
  | 'ram'
  | 'hussar'
  | 'babushka'
  | 'bison'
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
  | 'pogo'
  | 'rope'
  | 'teleport'
  | 'girder'
  | 'parachute'
  | 'freeze'
  | 'low_gravity'
  | 'double_damage'
  | 'radar'
  | 'running_shoes'
  | 'ice_shoes'
  | 'water_shoes'
  | 'climbing_shoes'
  | 'scuba'
  | 'torpedo'
  | 'depth_charge'
  | 'obelisk'
  | 'earthquake'
  | 'nuke'
  | 'meteor_barrage'
  | 'orbital_laser'
  | 'bomb_500kg';

export type DisasterKind = 'obelisk' | 'earthquake' | 'meteor_barrage' | 'orbital_laser' | 'bomb_500kg';

export interface DisasterState {
  id: string;
  kind: DisasterKind;
  ownerId: string;
  ownerTeamIndex: number;
  phase: 'lock' | 'beam' | 'beacon' | 'falling' | 'embedded' | 'quake' | 'barrage' | 'done';
  /** Seconds remaining in the current phase. */
  timer: number;
  age: number;
  /** Placement target (or island center for instant kinds). Laser: `y` becomes the beam top on beam start. */
  target: Vec3;
  /** Current falling object / beam head position (meteor barrage: island center focus point). */
  pos: Vec3;
  /** Falling velocity (meteor barrage: unit horizontal back-offset direction of the fixed azimuth). */
  vel: Vec3;
  /** Obelisk slams remaining. */
  slamsLeft: number;
  /** Earthquake jolt / laser carve / meteor launch interval countdown. */
  tickTimer: number;
  /** Meteor barrage launches remaining. */
  meteorsLeft: number;
  /** Meteor barrage dry-land targets, launched in order. */
  meteorTargets: Vec3[];
  /** Per-unit remaining post-multiplier damage cap (lazily `cap × damageMultiplier`). */
  remainingCap: Record<string, number>;
  /** Laser per-unit burn cooldowns (seconds). */
  burnCooldowns: Record<string, number>;
  /** Laser descent floor `max(1, floor(waterLevel) - 1)`. */
  carveFloorY: number;
}

export type CritterKind = 'ram' | 'hussar' | 'babushka' | 'bison' | 'falcon';

export interface CritterState {
  id: string;
  kind: CritterKind;
  ownerId: string;
  ownerTeamIndex: number;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  age: number;
  fuse: number;
  grounded: boolean;
  flying: boolean;
  flightAge: number;
  hopCooldown: number;
  wallBounceCooldown: number;
  blastRadius: number;
  maxDamage: number;
  knockbackStrength: number;
  targetPos?: Vec3;
  falconPhase?: 'climb' | 'cruise' | 'dive';
}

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
    }
  | {
      kind: 'critter_control';
      critterId: string;
      critterKind: 'ram' | 'hussar';
    }
  | { kind: 'parachute' }
  /** `bounce` indexes POGO_HEIGHTS; `topY` is the highest the ball has been since its last bounce. */
  | { kind: 'pogo'; bounce: number; topY: number }
  | ({
      kind: 'rope';
      /** Set by the first tick off the ground; only then can resting let go. */
      swung: boolean;
      /** Whether the last tick was a walking one. */
      standing: boolean;
      restTime: number;
    } & RopeLine);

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
  /** Second quick press of jump: turns the hop in flight into a backflip, else the same as `jump`. */
  backflip?: boolean;
  /** With `jump` (Shift+Space): a long jump while walking, a backflip while standing. */
  longJump?: boolean;
  /** Rope: above zero reels in, below zero pays out. Swimming: up and down. */
  reel?: number;
  aimDeltaYaw: number;
  aimDeltaPitch: number;
  fireHeld: boolean;
  /** Online only: charge ratio the player held, sent on the release input; the engine range-checks it. */
  releaseCharge?: number;
  /**
   * Movement is relative to the unit's own aim (Behind/FPS cameras): move without
   * auto-turning to face the movement direction, or strafing feeds back into a spin.
   */
  strafe?: boolean;
  /** Side View: `moveX` turns the ball to that side without walking it (the CPU lining up a shot). */
  turnOnly?: boolean;
}

/** Vague hint of a hidden enemy: bearing (radians, atan2(dz, dx), jittered) and rounded distance. */
export interface RadarPing {
  bearing: number;
  distance: number;
}

export interface RadarScan {
  origin: Vec3;
  pings: RadarPing[];
}

export type ShoeId = Extract<WeaponId, 'running_shoes' | 'ice_shoes' | 'water_shoes' | 'climbing_shoes' | 'scuba'>;

export interface UnitState {
  id: string;
  teamIndex: number;
  nationId: string;
  /** Absent for the plain flag. */
  skin?: SkinId;
  name: string;
  hp: number;
  /** Hits this turn that come off `hp` when it settles; see game/Damage.ts. */
  pendingDamage?: number;
  maxHp: number;
  alive: boolean;
  poisoned: boolean;
  frozen: boolean;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  aimYaw: number;
  aimPitch: number;
  grounded: boolean;
  settled: boolean;
  sleepTimer: number;
  fallStartY: number;
  /** 'knocked' from a knock until the ball settles: it skids and ignores walk input. Undefined means 'normal'. */
  moveState?: 'normal' | 'knocked';
  /** The pair the ball has on, and how many of its own turns are left in them. See game/Shoes.ts. */
  shoes?: { kind: ShoeId; turns: number };
  /** Charge ratio (0-1) of this unit's last charged shot; persists across turns. Undefined until it fires one. */
  lastShotPower?: number;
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
  /** Skips off the water so far. Absent: this shot never skips. */
  skips?: number;
  /** A bouncing projectile resting or rolling on the ground rather than in flight. */
  rolling?: boolean;
  /** Grid index of the block last touched while rolling; `contactNormal` belongs to it. */
  contactVoxel?: number;
  /** Smoothed ground normal at `contactVoxel`, reused until the contact block changes. */
  contactNormal?: Vec3;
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
  isMeteor?: boolean;
  isTurretShell?: boolean;
  ownerTeamIndex?: number;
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
  /** Turn ends left before the cloud disappears. */
  turnEndsLeft: number;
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

/** Library asset ids (`<sha256 hex>.png|.wav`); inert data, the sim never reads it. */
export interface TeamMedia {
  flag?: string;
  grave?: string;
  victory?: string;
  loser?: string;
}

export interface TeamConfig {
  name: string;
  color: string;
  isCpu: boolean;
  cpuDifficulty: CpuDifficulty;
  nations: string[];
  /** Parallel to `nations`; '' or missing = the country's default name. */
  ballNames?: string[];
  /** Parallel to `nations`; 'classic' or missing = the plain flag. */
  ballSkins?: SkinId[];
  graveStyle?: GraveStyle;
  victorySound?: VictorySoundId;
  loserSound?: LoserSoundId;
  media?: TeamMedia;
}

export interface TeamState {
  index: number;
  name: string;
  color: string;
  isCpu: boolean;
  cpuDifficulty: CpuDifficulty;
  ammo: Record<WeaponId, number>;
  /** -1 on a fogged client means unknown (enemy team); the sim never produces -1. */
  nextUnitCursor: number;
  /** Gun game: how far up the ladder the team is. Absent otherwise. */
  gunStep?: number;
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
  gameMode?: GameMode;
  fortTemplate?: FortTemplateId;
  mapSize?: MapSizeId;
  stripStyle?: StripStyleChoice;
  /** Side View: floating rocks so that all walkable ground has something to rope to. Absent = off. */
  ropeAnchors?: boolean;
  /** The sea of a map built from a seed. Absent = normal. See `seaOf`. */
  sea?: SeaDepth;
  countryMap?: CountryMapConfig;
  customWaterLevel?: number;
  customSpawns?: CustomSpawnPin[];
  customFortSlots?: FortSlotDef[];
  customMapId?: string;
  customMapName?: string;
  turnSeconds: number;
  /** Seconds to move after attacking; absent or 0 is off. */
  retreatSeconds?: number;
  /** The team may pick which ball to use, until it moves or attacks; absent is off. */
  ballSelect?: boolean;
  /** Gun game: teams climb a weapon ladder by beating balls, and beaten balls come back. */
  gunGame?: boolean;
  /** Health every ball starts on; absent is `UNIT_START_HP`. */
  startHp?: number;
  /** Ammo that differs from each weapon's usual count; `-1` is unlimited. */
  ammo?: AmmoRules;
  suddenDeathRound: number;
  suddenDeathOneHp: boolean;
  crateIntervalTurns: number;
  fogOfWar?: boolean;
  fogVisionRadius?: number;
  superWeapons?: SuperWeaponMode;
  customNations?: Record<string, CustomCountry>;
  /** Practice range: no clock or win, the turn stays with team 0 and beaten balls come back. */
  practice?: boolean;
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
  /** `skip`: a shot's 1st to 4th skip off the water, rather than something sinking. */
  | { type: 'SPLASH'; pos: Vec3; skip?: number }
  /** `pogo`: a Pogo Stick bounce, by its place in POGO_HEIGHTS. */
  | { type: 'JUMP'; pos: Vec3; flipUnitId?: string; pogo?: number }
  | { type: 'MINE_TRIGGERED'; mineId: string; pos: Vec3 }
  | { type: 'CRATE_COLLECTED'; unitId: string; pos: Vec3; kind: 'health' | 'weapon'; weaponId?: WeaponId }
  | { type: 'SUDDEN_DEATH'; waterLevel: number; firstTrigger: boolean }
  /** `phrase`: said by a player (online), so a client can mute it. */
  | { type: 'SPEECH'; unitId: string; text: string; teamColor: string; phrase?: boolean }
  | { type: 'TURN_STARTED'; teamIndex: number; unitId: string; roundNumber: number }
  | { type: 'MATCH_ENDED'; winnerTeamIndex: number | null; isDraw: boolean }
  | { type: 'HOLY_CHOIR'; pos: Vec3 }
  | { type: 'TOOL_TICK'; tool: 'blowtorch' | 'drill' | 'jetpack'; unitId: string; pos: Vec3; dir: Vec3; active: boolean }
  | { type: 'TELEPORT'; unitId: string; from: Vec3; to: Vec3 }
  | { type: 'SNIPER_TRACE'; from: Vec3; to: Vec3 }
  | { type: 'POLAND_ROCKET_APEX'; pos: Vec3; ownerId: string }
  | { type: 'SMG_TRACE'; from: Vec3; to: Vec3 }
  | { type: 'MELEE_STRIKE'; kind: 'uppercut' | 'poke' | 'battle_axe' | 'stomp'; unitId: string; pos: Vec3; dir: Vec3; hitUnitId?: string }
  | { type: 'FIRE_SHATTER'; pos: Vec3; count: number }
  | { type: 'GAS_RELEASE'; pos: Vec3; radius: number }
  | { type: 'FIRE_TICK'; unitId: string; pos: Vec3; amount: number }
  | { type: 'POISON_TICK'; unitId: string; pos: Vec3; amount: number }
  | { type: 'STICKY_ATTACH'; pos: Vec3 }
  | { type: 'CRITTER_HOP'; kind: CritterKind; pos: Vec3 }
  | { type: 'CRITTER_WING_DEPLOY'; critterId: string; pos: Vec3 }
  | { type: 'CRITTER_LAUNCH'; kind: CritterKind; pos: Vec3 }
  | { type: 'BRIDGE_PLACED'; pos: Vec3; yaw: number; shape: BridgeShape; voxelCount: number }
  | { type: 'CHUTE_DEPLOYED'; unitId: string; pos: Vec3 }
  | { type: 'BUFF_ACTIVATED'; kind: 'freeze' | 'low_gravity' | 'double_damage' | 'radar' | 'shoes'; unitId: string; teamIndex: number; pos: Vec3 }
  | { type: 'UNIT_THAWED'; unitId: string; pos: Vec3 }
  | { type: 'DISASTER_WARNING'; kind: DisasterKind; pos: Vec3; ownerTeamIndex: number }
  | { type: 'OBELISK_SLAM'; pos: Vec3 }
  | { type: 'EARTHQUAKE_TICK'; intensity: number }
  | { type: 'NUKE_DETONATED'; waterLevel: number; teamIndex: number }
  | { type: 'LASER_TICK'; pos: Vec3; topY: number }
  | { type: 'BOMB_EMBEDDED'; pos: Vec3 }
  | { type: 'FORT_BUILDING_BUILT'; buildingId: string; slotId: string; kind: FortBuildingKind; teamIndex: number; level: 1 | 2; pos: Vec3 }
  | { type: 'FORT_BUILDING_REPAIRED'; buildingId: string; teamIndex: number; hpRestored: number; pos: Vec3 }
  | { type: 'FORT_BUILDING_DAMAGED'; buildingId: string; teamIndex: number; damage: number; hp: number; maxHp: number; pos: Vec3 }
  | { type: 'FORT_BUILDING_COLLAPSED'; buildingId: string; slotId: string; kind: FortBuildingKind; teamIndex: number; pos: Vec3 }
  | { type: 'FORT_KEEP_DESTROYED'; teamIndex: number; pos: Vec3 }
  | { type: 'FORT_TURRET_FIRE'; buildingId: string; teamIndex: number; from: Vec3; targetPos: Vec3 }
  | { type: 'FORT_DEPOT_RESUPPLY'; teamIndex: number; weaponIds: WeaponId[]; pos: Vec3 }
  | { type: 'FORT_WONDER_TICK'; teamIndex: number; turnsLeft: number; pos: Vec3 };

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
  readonly activeCritters: readonly CritterState[];
  readonly activeDisasters: readonly DisasterState[];
  readonly forts: FortStateView | null;
  readonly activeTeamIndex: number;
  readonly activeUnitId: string | null;
  readonly turnTimer: number;
  readonly retreatTimer: number;
  readonly selectedWeapon: WeaponId;
  readonly fuseSeconds: number;
  readonly isCharging: boolean;
  readonly chargeRatio: number;
  readonly shotgunShotsLeft: number;
  readonly ropeLatchesLeft: number;
  readonly activeTool: ActiveToolState | null;
  readonly jetpackUsedThisTurn: boolean;
  readonly pogoUsedThisTurn: boolean;
  readonly bridgeUsedThisTurn: boolean;
  readonly parachuteUsedThisTurn: boolean;
  readonly parachuteArmed: boolean;
  readonly lowGravityActive: boolean;
  readonly lowGravityUsedThisTurn: boolean;
  readonly damageMultiplier: number;
  readonly doubleDamageUsedThisTurn: boolean;
  readonly radarScan: RadarScan | null;
  readonly homingTarget: Vec3 | null;
  readonly winnerTeamIndex: number | null;
  readonly isDraw: boolean;
  readonly stats: MatchStats;
  getActiveUnit(): UnitState | null;
  getTeamTotalHp(teamIndex: number): number;
  getViewerTeamIndex(): number | null;
  getHazardFocusPoint(): Vec3 | null;
  getControlledCritter(): CritterState | null;
  getCritterFocusPoint(): Vec3 | null;
  getDisasterFocusPoint(): Vec3 | null;
  getFortFocusPoint(): Vec3 | null;
  validateTeleportTarget(
    hitPoint: Vec3,
    hitNormal: Vec3,
    viewerTeam: number | null,
  ): { valid: boolean; landingPos: Vec3 };
  getLocalTeamIndex(): number | null;
  isLocalPlayerControllingTurn(): boolean;
}
