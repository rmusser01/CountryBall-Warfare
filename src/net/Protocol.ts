import { MAX_CUSTOM_FORT_SLOTS } from '../sim/editor/FortSlotGraph';
import { GUN_LADDER } from '../sim/game/GunGame';
import { isAmmoRules, isStartHp, type AmmoRules } from '../sim/game/Rules';
import { PHRASES } from './Phrases';
import { GAS_CLOUD_TURN_ENDS } from '../sim/game/HazardSystem';
import { CUSTOM_NATION_RE, MAX_BALL_NAME_LEN, ROSTER } from '../sim/game/Roster';
import { MAX_BALLS_PER_TEAM } from '../sim/game/TeamRules';
import { cleanSkins, isSkinId, type SkinId } from '../sim/game/Skins';
import {
  COUNTRY_MAP_IDS,
  GRAVE_STYLES,
  LOSER_SOUNDS,
  PROCEDURAL_PRESETS,
  VICTORY_SOUNDS,
  type ActiveToolState,
  type BiomeId,
  type BridgeShape,
  type ConstructibleFortKind,
  type CountryMapConfig,
  type CountryMapId,
  type CountryMapLayout,
  type CpuDifficulty,
  type CrateState,
  type CritterState,
  type CustomCountry,
  type DisasterState,
  type FireEmberState,
  type FortBounds,
  type FortBuildingKind,
  type FortBuildingState,
  type FortSlotDef,
  type FortSlotState,
  type FortStateView,
  type FortTemplateId,
  type GameMode,
  SEA_LABELS,
  type SeaDepth,
  type StripStyleChoice,
  type GasCloudState,
  type GraveStyle,
  type IslandPreset,
  type LoserSoundId,
  type MapSizeId,
  type MatchConfig,
  type MatchStats,
  type MineState,
  type ProjectileState,
  type RadarScan,
  type ResolvedCountryMap,
  type SimEvent,
  type SuperWeaponMode,
  type TeamMedia,
  type TurnPhase,
  type UnitState,
  type Vec3,
  type VictorySoundId,
  type WeaponId,
} from '../sim/game/Types';
import { cleanCustomNations } from './CountryLibraryFormat';
import { MAX_PLAYER_NAME_LEN, MAX_TEAM_NAME_LEN, sanitizeDisplayName } from './DisplayName';
import { LIBRARY_ID_RE } from './LibraryApi';
import { cleanMedia } from './TeamLibraryFormat';
import { POGO_HEIGHTS } from '../sim/game/Pogo';
import { isShoes } from '../sim/game/Shoes';
import { ROPE_LATCHES, WEAPONS } from '../sim/game/Weapons';
import { ROPE_MAX_PIVOTS } from '../sim/physics/RopePhysics';
import { MAX_SKIPS } from '../sim/physics/PhysicsStepper';

export { MAX_PLAYER_NAME_LEN, MAX_TEAM_NAME_LEN, sanitizeDisplayName };

export const MAX_WS_PAYLOAD_BYTES = 2_621_440;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
/** Sent to a connection whose seat was taken over by a newer one with the same token. */
export const REPLACED_CLOSE_REASON = 'replaced by reconnect';
export const VERSION_MISMATCH_MESSAGE =
  'A new version of CountryBall Warfare is available. Reload the page to play online.';

export function isBuildMismatch(clientBuildId: string | undefined, serverBuildId: string): boolean {
  if (clientBuildId === undefined) return serverBuildId !== 'dev';
  return clientBuildId !== 'dev' && serverBuildId !== 'dev' && clientBuildId !== serverBuildId;
}

export type RoomStatus = 'LOBBY' | 'PLAYING' | 'MATCH_OVER';

export interface WindState {
  x: number;
  z: number;
  strength: number;
  angle: number;
}

export interface CustomMapSummary {
  name: string;
  mapSize: MapSizeId;
  /** Set for side view maps. */
  view?: 'side';
  biome: BiomeId;
  waterLevel: number;
  spawnCount: number;
  byteSize: number;
  fortTeamCount?: number;
}

export interface RoomTeamSlotConfig {
  kind: 'human' | 'cpu';
  cpuDifficulty?: CpuDifficulty;
}

export interface RoomConfigPatch {
  gameMode?: GameMode;
  stripStyle?: StripStyleChoice;
  ropeAnchors?: boolean;
  sea?: SeaDepth;
  fortTemplate?: FortTemplateId;
  preset?: IslandPreset;
  countryMap?: CountryMapConfig;
  biome?: BiomeId;
  mapSize?: MapSizeId;
  seed?: string;
  turnSeconds?: number;
  retreatSeconds?: number;
  ballSelect?: boolean;
  gunGame?: boolean;
  startHp?: number;
  ammo?: AmmoRules;
  suddenDeathRound?: number;
  suddenDeathOneHp?: boolean;
  crateIntervalTurns?: number;
  fogOfWar?: boolean;
  fogVisionRadius?: number;
  superWeapons?: SuperWeaponMode;
  teamSlots?: RoomTeamSlotConfig[];
}

export interface RoomConfigSummary {
  gameMode: GameMode;
  stripStyle: StripStyleChoice;
  ropeAnchors: boolean;
  sea: SeaDepth;
  fortTemplate: FortTemplateId;
  preset: IslandPreset;
  countryMap?: CountryMapConfig;
  biome: BiomeId;
  mapSize: MapSizeId;
  seed: string;
  turnSeconds: number;
  retreatSeconds: number;
  ballSelect: boolean;
  gunGame: boolean;
  startHp: number;
  ammo: AmmoRules;
  suddenDeathRound: number;
  suddenDeathOneHp: boolean;
  crateIntervalTurns: number;
  fogOfWar: boolean;
  fogVisionRadius: number;
  superWeapons: SuperWeaponMode;
}

export interface RoomTeamSlotState {
  teamIndex: number;
  kind: 'human' | 'cpu';
  cpuDifficulty: CpuDifficulty;
  name: string;
  color: string;
  nations: string[];
  ballNames: string[];
  /** Parallel to `nations`; absent = all classic. */
  ballSkins?: SkinId[];
  graveStyle: GraveStyle;
  victorySound: VictorySoundId;
  loserSound: LoserSoundId;
  media: TeamMedia;
  customNations: Record<string, CustomCountry>;
  playerId: string | null;
  /** The seq of the last roster patch applied to this slot (0 before any). */
  rosterSeq?: number;
}

export interface TeamIdentityPatch {
  name: string;
  nations: string[];
  ballNames: string[];
  ballSkins: SkinId[];
  graveStyle: GraveStyle;
  victorySound: VictorySoundId;
  loserSound: LoserSoundId;
  removeMedia: (keyof TeamMedia)[];
  /** Sent with roster edits; the server echoes it as the slot's rosterSeq. */
  seq: number;
}

export interface RoomPlayerPublicState {
  playerId: string;
  name: string;
  teamIndex: number | null;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  graceEndsAt: number | null;
  cpuTakeover: boolean;
  pendingHumanReclaim: boolean;
  /** Looking on from outside: no team, cannot act. */
  watching?: boolean;
}

export interface RoomStatePayload {
  roomCode: string;
  status: RoomStatus;
  hostPlayerId: string;
  configSummary: RoomConfigSummary;
  customMapSummary: CustomMapSummary | null;
  teamSlots: RoomTeamSlotState[];
  players: RoomPlayerPublicState[];
}

export interface TeamSnapshot {
  index: number;
  name: string;
  color: string;
  isCpu: boolean;
  cpuDifficulty: CpuDifficulty;
  ammo: Partial<Record<WeaponId, number>>;
  /** null = hidden by fog (enemy team). */
  nextUnitCursor: number | null;
  /** null = hidden by fog (enemy team). */
  totalHp: number | null;
  /** Gun game only; no secret, so fog leaves it. */
  gunStep?: number;
}

export interface FilteredMatchSnapshot {
  phase: TurnPhase;
  roundNumber: number;
  turnCount: number;
  waterLevel: number;
  suddenDeathActive: boolean;
  wind: WindState;
  teams: TeamSnapshot[];
  units: UnitState[];
  projectiles: ProjectileState[];
  mines: MineState[];
  crates: CrateState[];
  fireEmbers: FireEmberState[];
  gasClouds: GasCloudState[];
  critters: CritterState[];
  disasters: DisasterState[];
  forts: FortStateView | null;
  activeTeamIndex: number;
  activeUnitId: string | null;
  turnTimer: number;
  retreatTimer: number;
  selectedWeapon: WeaponId;
  fuseSeconds: number;
  isCharging: boolean;
  chargeRatio: number;
  shotgunShotsLeft: number;
  ropeLatchesLeft: number;
  activeTool: ActiveToolState | null;
  jetpackUsedThisTurn: boolean;
  pogoUsedThisTurn: boolean;
  bridgeUsedThisTurn: boolean;
  parachuteUsedThisTurn: boolean;
  parachuteArmed: boolean;
  lowGravityActive: boolean;
  lowGravityUsedThisTurn: boolean;
  damageMultiplier: number;
  doubleDamageUsedThisTurn: boolean;
  homingTarget: Vec3 | null;
  /** null for non-active viewers and when no radar was used this turn. */
  radarScan: RadarScan | null;
  winnerTeamIndex: number | null;
  isDraw: boolean;
  stats: MatchStats;
}

export type MatchTerrainInit =
  | {
      kind: 'procedural';
      seed: string;
      preset: IslandPreset;
      biome: BiomeId;
      mapSize: MapSizeId;
      waterLevel: number;
      countryMap?: ResolvedCountryMap;
    }
  | {
      kind: 'rle';
      sizeX: number;
      sizeY: number;
      sizeZ: number;
      voxelsRle: string;
    };

export interface ClientInputPayload {
  seq: number;
  moveX: number;
  moveZ: number;
  jumpPressed: boolean;
  jumpHeld: boolean;
  firePressed: boolean;
  fireHeld: boolean;
  /** See `PlayerInput.releaseCharge`; only on the input where fire goes from held to released. */
  releaseCharge?: number;
  /** See `PlayerInput.reel`; held, like movement. */
  reel?: number;
  /** A press: `PlayerInput.backflip`. */
  backflipPressed?: boolean;
  /** With `jumpPressed`: `PlayerInput.longJump`. */
  longJumpPressed?: boolean;
  aimMode: 'absolute' | 'delta';
  aimYaw: number;
  aimPitch: number;
  /** See `PlayerInput.strafe`: movement is aim-relative (Behind/FPS cameras). */
  strafe?: boolean;
}

export type ClientActionPayload =
  | { kind: 'select_weapon'; weaponId: WeaponId }
  | { kind: 'cycle_weapon'; delta: -1 | 1 }
  | { kind: 'cycle_unit' }
  | { kind: 'phrase'; index: number }
  | { kind: 'cycle_fuse' }
  | { kind: 'skip_turn' }
  | { kind: 'cancel_charge' }
  | { kind: 'set_homing_target'; target: Vec3 }
  | { kind: 'clear_homing_target' }
  | { kind: 'detach_jetpack' }
  | { kind: 'detach_pogo' }
  | { kind: 'detach_parachute' }
  | { kind: 'place_bridge'; hitPoint: Vec3; yaw: number; shape: BridgeShape }
  | { kind: 'execute_teleport'; hitPoint: Vec3; hitNormal: Vec3 }
  | { kind: 'fire_airstrike'; target: Vec3; sweepYaw: number }
  | { kind: 'fire_napalm_strike'; target: Vec3; sweepYaw: number }
  | { kind: 'fire_super_strike'; target: Vec3 }
  | { kind: 'fort_build'; slotId: string; building: ConstructibleFortKind }
  | { kind: 'fort_upgrade'; buildingId: string }
  | { kind: 'fort_repair'; buildingId: string };

export type ClientMessage =
  | { type: 'create_room'; playerName: string; buildId?: string }
  | { type: 'join_room'; roomCode: string; playerName: string; reconnectToken?: string;
      /** Join a running match as a spectator. */
      watch?: boolean; buildId?: string }
  | { type: 'leave_room' }
  | ({ type: 'update_room_config' } & RoomConfigPatch)
  | { type: 'set_custom_map'; mapJson: string | null }
  | { type: 'select_team'; teamIndex: number }
  | ({ type: 'update_team_roster' } & Partial<TeamIdentityPatch>)
  | { type: 'load_library_team'; teamId: string }
  | { type: 'add_library_country'; countryId: string }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'kick_player'; playerId: string }
  | { type: 'start_match' }
  | { type: 'rematch' }
  | ({ type: 'input' } & ClientInputPayload)
  | ({ type: 'action' } & ClientActionPayload)
  | { type: 'ping'; clientTime: number };

export type ServerMessage =
  | {
      type: 'session_assigned';
      roomCode: string;
      playerId: string;
      reconnectToken: string;
      localTeamIndex: number | null;
    }
  | ({ type: 'room_state' } & RoomStatePayload)
  | {
      type: 'match_init';
      snapshotTick: number;
      localTeamIndex: number;
      config: MatchConfig;
      terrain: MatchTerrainInit;
      snapshot: FilteredMatchSnapshot;
      fogRle: string | null;
    }
  | {
      type: 'match_tick';
      tick: number;
      snapshot: FilteredMatchSnapshot;
      events: SimEvent[];
      voxelDeltas?: number[];
      fogRle?: string;
    }
  | { type: 'notice'; text: string; level: 'info' | 'warn' }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; clientTime: number };

const ROOM_CODE_CHARS = new Set(ROOM_CODE_ALPHABET);
const VALID_GAME_MODES = new Set<string>(['classic', 'forts', 'side']);
const VALID_STRIP_STYLES = new Set<string>(['random', 'spires', 'construction', 'cavern', 'lagoon']);
const VALID_FORT_TEMPLATES = new Set<string>([
  'twin_citadels',
  'siege_causeway',
  'highland_bastion',
]);
const VALID_FORT_BUILDING_KINDS = new Set<string>([
  'keep',
  'watchtower',
  'turret',
  'depot',
  'bunker',
  'bridge',
  'wonder',
]);
const VALID_CONSTRUCTIBLE_FORT_KINDS = new Set<string>([
  'watchtower',
  'turret',
  'depot',
  'bunker',
  'bridge',
  'wonder',
]);
const VALID_PRESETS = new Set<string>([...PROCEDURAL_PRESETS, 'country']);
const VALID_COUNTRY_MAP_IDS = new Set<string>(COUNTRY_MAP_IDS);
const VALID_COUNTRY_LAYOUTS = new Set<string>(['single', 'islands', 'joined']);
const VALID_BIOMES = new Set<string>(['temperate', 'alpine', 'desert', 'volcanic']);
const VALID_MAP_SIZES = new Set<string>(['small', 'medium', 'large']);
const VALID_DIFFICULTIES = new Set<string>(['easy', 'normal', 'hard']);
const VALID_SUPER_WEAPON_MODES = new Set<string>(['off', 'crates', 'sandbox']);
const VALID_ROOM_STATUSES = new Set<string>(['LOBBY', 'PLAYING', 'MATCH_OVER']);
const VALID_PHASES = new Set<string>([
  'CRATE_DROP',
  'TURN_INTRO',
  'ACTING',
  'RETREAT',
  'RESOLVING',
  'TURN_END',
  'MATCH_OVER',
]);
const VALID_EYE_STATES = new Set<string>(['idle', 'aiming', 'panic', 'hurt', 'dead']);
const VALID_WEAPON_IDS = new Set<string>(Object.keys(WEAPONS));
const VALID_NATION_IDS = new Set<string>(ROSTER.map((nation) => nation.id));
const VALID_SIM_EVENT_TYPES = new Set<string>([
  'EXPLOSION',
  'UNIT_DAMAGED',
  'UNIT_DROWNED',
  'WEAPON_FIRED',
  'SHOTGUN_TRACE',
  'BAT_SWING',
  'BOUNCE',
  'SPLASH',
  'JUMP',
  'MINE_TRIGGERED',
  'CRATE_COLLECTED',
  'SUDDEN_DEATH',
  'SPEECH',
  'TURN_STARTED',
  'MATCH_ENDED',
  'HOLY_CHOIR',
  'TOOL_TICK',
  'TELEPORT',
  'SNIPER_TRACE',
  'POLAND_ROCKET_APEX',
  'SMG_TRACE',
  'MELEE_STRIKE',
  'FIRE_SHATTER',
  'GAS_RELEASE',
  'FIRE_TICK',
  'POISON_TICK',
  'STICKY_ATTACH',
  'CRITTER_HOP',
  'CRITTER_WING_DEPLOY',
  'CRITTER_LAUNCH',
  'BRIDGE_PLACED',
  'CHUTE_DEPLOYED',
  'BUFF_ACTIVATED',
  'UNIT_THAWED',
  'DISASTER_WARNING',
  'OBELISK_SLAM',
  'EARTHQUAKE_TICK',
  'NUKE_DETONATED',
  'LASER_TICK',
  'BOMB_EMBEDDED',
  'FORT_BUILDING_BUILT',
  'FORT_BUILDING_REPAIRED',
  'FORT_BUILDING_DAMAGED',
  'FORT_BUILDING_COLLAPSED',
  'FORT_KEEP_DESTROYED',
  'FORT_TURRET_FIRE',
  'FORT_DEPOT_RESUPPLY',
  'FORT_WONDER_TICK',
]);
const VALID_CRITTER_KINDS = new Set<string>(['ram', 'hussar', 'babushka', 'bison', 'falcon']);
const VALID_DISASTER_KINDS = new Set<string>([
  'obelisk',
  'earthquake',
  'meteor_barrage',
  'orbital_laser',
  'bomb_500kg',
]);
const VALID_DISASTER_PHASES = new Set<string>([
  'lock',
  'beam',
  'beacon',
  'falling',
  'embedded',
  'quake',
  'barrage',
  'done',
]);
const VALID_BRIDGE_SHAPES = new Set<string>(['flat', 'ramp', 'wall']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isFiniteInRange(v: unknown, min: number, max: number): v is number {
  return isFiniteNumber(v) && v >= min && v <= max;
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return isFiniteNumber(v) && Number.isInteger(v) && v >= min && v <= max;
}

function isVec3(v: unknown): v is Vec3 {
  return isRecord(v) && isFiniteNumber(v.x) && isFiniteNumber(v.y) && isFiniteNumber(v.z);
}

function isGraveStyle(v: unknown): v is GraveStyle {
  return (GRAVE_STYLES as readonly unknown[]).includes(v);
}

function isVictorySound(v: unknown): v is VictorySoundId {
  return (VICTORY_SOUNDS as readonly unknown[]).includes(v);
}

function isLoserSound(v: unknown): v is LoserSoundId {
  return (LOSER_SOUNDS as readonly unknown[]).includes(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((item) => typeof item === 'string');
}

function isWeaponId(v: unknown): v is WeaponId {
  return typeof v === 'string' && VALID_WEAPON_IDS.has(v);
}

function isPreset(v: unknown): v is IslandPreset {
  return typeof v === 'string' && VALID_PRESETS.has(v);
}

function isCountryMapId(v: unknown): v is CountryMapId {
  return typeof v === 'string' && VALID_COUNTRY_MAP_IDS.has(v);
}

function isCountryMapLayout(v: unknown): v is CountryMapLayout {
  return typeof v === 'string' && VALID_COUNTRY_LAYOUTS.has(v);
}

export function parseCountryMapConfig(
  raw: unknown,
): { ok: true; value: CountryMapConfig } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'countryMap must be an object' };
  }
  if (!isCountryMapLayout(raw.layout)) {
    return { ok: false, error: 'Invalid countryMap layout' };
  }
  if (!Array.isArray(raw.countries) || !raw.countries.every(isCountryMapId)) {
    return { ok: false, error: 'Invalid countryMap countries' };
  }
  if (raw.useTeamCountries !== undefined && typeof raw.useTeamCountries !== 'boolean') {
    return { ok: false, error: 'Invalid countryMap useTeamCountries' };
  }

  const layout = raw.layout;
  const countries = raw.countries.slice();
  const useTeamCountries = raw.useTeamCountries === true;

  if (layout === 'single') {
    if (useTeamCountries) {
      return { ok: false, error: 'single countryMap layout cannot use team countries' };
    }
    if (countries.length !== 1) {
      return { ok: false, error: 'single countryMap layout requires exactly 1 country' };
    }
    return { ok: true, value: { layout, countries } };
  }

  if (useTeamCountries) {
    if (countries.length > 4) {
      return { ok: false, error: 'countryMap cannot have more than 4 countries' };
    }
    return { ok: true, value: { layout, countries, useTeamCountries: true } };
  }

  if (countries.length < 2 || countries.length > 4) {
    return { ok: false, error: `${layout} countryMap layout requires 2 to 4 countries` };
  }
  return { ok: true, value: { layout, countries } };
}

export function parseResolvedCountryMap(
  raw: unknown,
): { ok: true; value: ResolvedCountryMap } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Resolved countryMap must be an object' };
  }
  if (!isCountryMapLayout(raw.layout)) {
    return { ok: false, error: 'Invalid resolved countryMap layout' };
  }
  if (!Array.isArray(raw.countries) || !raw.countries.every(isCountryMapId)) {
    return { ok: false, error: 'Invalid resolved countryMap countries' };
  }

  const layout = raw.layout;
  const countries = raw.countries.slice();
  if (layout === 'single') {
    if (countries.length !== 1) {
      return { ok: false, error: 'Resolved single countryMap requires exactly 1 country' };
    }
  } else if (countries.length < 2 || countries.length > 4) {
    return { ok: false, error: `Resolved ${layout} countryMap requires 2 to 4 countries` };
  }

  return { ok: true, value: { layout, countries } };
}

function isBiome(v: unknown): v is BiomeId {
  return typeof v === 'string' && VALID_BIOMES.has(v);
}

function isMapSize(v: unknown): v is MapSizeId {
  return typeof v === 'string' && VALID_MAP_SIZES.has(v);
}

function isCpuDifficulty(v: unknown): v is CpuDifficulty {
  return typeof v === 'string' && VALID_DIFFICULTIES.has(v);
}

function isSuperWeaponMode(v: unknown): v is SuperWeaponMode {
  return typeof v === 'string' && VALID_SUPER_WEAPON_MODES.has(v);
}

function isGameMode(v: unknown): v is GameMode {
  return typeof v === 'string' && VALID_GAME_MODES.has(v);
}

function isStripStyle(v: unknown): v is StripStyleChoice {
  return typeof v === 'string' && VALID_STRIP_STYLES.has(v);
}

function isSeaDepth(v: unknown): v is SeaDepth {
  return typeof v === 'string' && Object.hasOwn(SEA_LABELS, v);
}

function isFortTemplate(v: unknown): v is FortTemplateId {
  return typeof v === 'string' && VALID_FORT_TEMPLATES.has(v);
}

function isFortBuildingKind(v: unknown): v is FortBuildingKind {
  return typeof v === 'string' && VALID_FORT_BUILDING_KINDS.has(v);
}

function isConstructibleFortKind(v: unknown): v is ConstructibleFortKind {
  return typeof v === 'string' && VALID_CONSTRUCTIBLE_FORT_KINDS.has(v);
}

function isNonEmptyBoundedId(v: unknown, maxLen = 64): v is string {
  return typeof v === 'string' && v.length <= maxLen && v.trim().length > 0;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Check that `code` is an exact 6-character uppercase room code from `ROOM_CODE_ALPHABET`.
 */
export function isValidRoomCode(code: unknown): code is string {
  if (typeof code !== 'string' || code.length !== ROOM_CODE_LENGTH) return false;
  for (let i = 0; i < code.length; i++) {
    if (!ROOM_CODE_CHARS.has(code[i])) return false;
  }
  return true;
}

function parseRawEnvelope(
  raw: string,
): { ok: true; obj: Record<string, unknown> & { type: string } } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Payload must be a string' };
  }
  if (raw.length > MAX_WS_PAYLOAD_BYTES) {
    return { ok: false, error: 'Payload exceeds max WebSocket size' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Malformed JSON' };
  }
  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return { ok: false, error: 'Message must be an object with a string type' };
  }
  return { ok: true, obj: parsed as Record<string, unknown> & { type: string } };
}

function parseRoomConfigPatch(
  obj: Record<string, unknown>,
): { ok: true; patch: RoomConfigPatch } | { ok: false; error: string } {
  const patch: RoomConfigPatch = {};

  if (obj.gameMode !== undefined) {
    if (!isGameMode(obj.gameMode)) return { ok: false, error: 'Invalid gameMode' };
    patch.gameMode = obj.gameMode;
  }
  if (obj.stripStyle !== undefined) {
    if (!isStripStyle(obj.stripStyle)) return { ok: false, error: 'Invalid stripStyle' };
    patch.stripStyle = obj.stripStyle;
  }

  if (obj.ropeAnchors !== undefined) {
    if (typeof obj.ropeAnchors !== 'boolean') {
      return { ok: false, error: 'Invalid ropeAnchors' };
    }
    patch.ropeAnchors = obj.ropeAnchors;
  }
  if (obj.sea !== undefined) {
    if (!isSeaDepth(obj.sea)) return { ok: false, error: 'Invalid sea' };
    patch.sea = obj.sea;
  }
  if (obj.fortTemplate !== undefined) {
    if (!isFortTemplate(obj.fortTemplate)) return { ok: false, error: 'Invalid fortTemplate' };
    patch.fortTemplate = obj.fortTemplate;
  }
  if (obj.preset !== undefined) {
    if (!isPreset(obj.preset)) return { ok: false, error: 'Invalid preset' };
    patch.preset = obj.preset;
  }
  if (obj.countryMap !== undefined) {
    const res = parseCountryMapConfig(obj.countryMap);
    if (!res.ok) return res;
    patch.countryMap = res.value;
  }
  if (obj.biome !== undefined) {
    if (!isBiome(obj.biome)) return { ok: false, error: 'Invalid biome' };
    patch.biome = obj.biome;
  }
  if (obj.mapSize !== undefined) {
    if (!isMapSize(obj.mapSize)) return { ok: false, error: 'Invalid mapSize' };
    patch.mapSize = obj.mapSize;
  }
  if (obj.seed !== undefined) {
    if (typeof obj.seed !== 'string' || obj.seed.length > 64) {
      return { ok: false, error: 'Invalid seed' };
    }
    patch.seed = obj.seed;
  }
  if (obj.turnSeconds !== undefined) {
    if (!isFiniteInRange(obj.turnSeconds, 10, 120)) {
      return { ok: false, error: 'Invalid turnSeconds' };
    }
    patch.turnSeconds = obj.turnSeconds;
  }
  if (obj.retreatSeconds !== undefined) {
    if (!isFiniteInRange(obj.retreatSeconds, 0, 10)) {
      return { ok: false, error: 'Invalid retreatSeconds' };
    }
    patch.retreatSeconds = obj.retreatSeconds;
  }
  if (obj.ballSelect !== undefined) {
    if (typeof obj.ballSelect !== 'boolean') {
      return { ok: false, error: 'Invalid ballSelect' };
    }
    patch.ballSelect = obj.ballSelect;
  }

  if (obj.gunGame !== undefined) {
    if (typeof obj.gunGame !== 'boolean') {
      return { ok: false, error: 'Invalid gunGame' };
    }
    patch.gunGame = obj.gunGame;
  }
  if (obj.startHp !== undefined) {
    if (!isStartHp(obj.startHp)) return { ok: false, error: 'Invalid startHp' };
    patch.startHp = obj.startHp;
  }
  if (obj.ammo !== undefined) {
    if (!isAmmoRules(obj.ammo)) return { ok: false, error: 'Invalid ammo' };
    patch.ammo = obj.ammo;
  }
  if (obj.suddenDeathRound !== undefined) {
    if (!isIntInRange(obj.suddenDeathRound, 0, 50)) {
      return { ok: false, error: 'Invalid suddenDeathRound' };
    }
    patch.suddenDeathRound = obj.suddenDeathRound;
  }
  if (obj.suddenDeathOneHp !== undefined) {
    if (typeof obj.suddenDeathOneHp !== 'boolean') {
      return { ok: false, error: 'Invalid suddenDeathOneHp' };
    }
    patch.suddenDeathOneHp = obj.suddenDeathOneHp;
  }
  if (obj.crateIntervalTurns !== undefined) {
    if (!isIntInRange(obj.crateIntervalTurns, 0, 20)) {
      return { ok: false, error: 'Invalid crateIntervalTurns' };
    }
    patch.crateIntervalTurns = obj.crateIntervalTurns;
  }
  if (obj.fogOfWar !== undefined) {
    if (typeof obj.fogOfWar !== 'boolean') {
      return { ok: false, error: 'Invalid fogOfWar' };
    }
    patch.fogOfWar = obj.fogOfWar;
  }
  if (obj.fogVisionRadius !== undefined) {
    if (!isFiniteInRange(obj.fogVisionRadius, 10, 96)) {
      return { ok: false, error: 'Invalid fogVisionRadius' };
    }
    patch.fogVisionRadius = obj.fogVisionRadius;
  }
  if (obj.superWeapons !== undefined) {
    if (!isSuperWeaponMode(obj.superWeapons)) {
      return { ok: false, error: 'Invalid superWeapons' };
    }
    patch.superWeapons = obj.superWeapons;
  }
  if (obj.teamSlots !== undefined) {
    if (!Array.isArray(obj.teamSlots) || obj.teamSlots.length < 2 || obj.teamSlots.length > 4) {
      return { ok: false, error: 'Invalid teamSlots length' };
    }
    const slots: RoomTeamSlotConfig[] = [];
    for (const rawSlot of obj.teamSlots) {
      if (!isRecord(rawSlot) || (rawSlot.kind !== 'human' && rawSlot.kind !== 'cpu')) {
        return { ok: false, error: 'Invalid teamSlot kind' };
      }
      if (rawSlot.cpuDifficulty !== undefined && !isCpuDifficulty(rawSlot.cpuDifficulty)) {
        return { ok: false, error: 'Invalid teamSlot cpuDifficulty' };
      }
      slots.push(
        rawSlot.cpuDifficulty !== undefined
          ? { kind: rawSlot.kind, cpuDifficulty: rawSlot.cpuDifficulty }
          : { kind: rawSlot.kind },
      );
    }
    patch.teamSlots = slots;
  }

  return { ok: true, patch };
}

function parseClientAction(
  obj: Record<string, unknown>,
): { ok: true; action: ClientActionPayload } | { ok: false; error: string } {
  switch (obj.kind) {
    case 'select_weapon':
      if (!isWeaponId(obj.weaponId)) return { ok: false, error: 'Unknown weaponId' };
      return { ok: true, action: { kind: 'select_weapon', weaponId: obj.weaponId } };
    case 'cycle_weapon':
      if (obj.delta !== -1 && obj.delta !== 1) return { ok: false, error: 'Invalid cycle delta' };
      return { ok: true, action: { kind: 'cycle_weapon', delta: obj.delta } };
    case 'cycle_unit':
      return { ok: true, action: { kind: 'cycle_unit' } };
    case 'phrase':
      if (!Number.isInteger(obj.index) || (obj.index as number) < 0 || (obj.index as number) >= PHRASES.length) {
        return { ok: false, error: 'Unknown phrase' };
      }
      return { ok: true, action: { kind: 'phrase', index: obj.index as number } };
    case 'cycle_fuse':
      return { ok: true, action: { kind: 'cycle_fuse' } };
    case 'skip_turn':
      return { ok: true, action: { kind: 'skip_turn' } };
    case 'cancel_charge':
      return { ok: true, action: { kind: 'cancel_charge' } };
    case 'set_homing_target':
      if (!isVec3(obj.target)) return { ok: false, error: 'Invalid homing target' };
      return { ok: true, action: { kind: 'set_homing_target', target: obj.target } };
    case 'clear_homing_target':
      return { ok: true, action: { kind: 'clear_homing_target' } };
    case 'detach_jetpack':
      return { ok: true, action: { kind: 'detach_jetpack' } };
    case 'detach_pogo':
      return { ok: true, action: { kind: 'detach_pogo' } };
    case 'detach_parachute':
      return { ok: true, action: { kind: 'detach_parachute' } };
    case 'place_bridge':
      if (
        !isVec3(obj.hitPoint) ||
        !isFiniteNumber(obj.yaw) ||
        Math.abs(obj.yaw) > 100 ||
        typeof obj.shape !== 'string' ||
        !VALID_BRIDGE_SHAPES.has(obj.shape)
      ) {
        return { ok: false, error: 'Invalid bridge placement' };
      }
      return {
        ok: true,
        action: {
          kind: 'place_bridge',
          hitPoint: obj.hitPoint,
          yaw: obj.yaw,
          shape: obj.shape as BridgeShape,
        },
      };
    case 'execute_teleport':
      if (!isVec3(obj.hitPoint) || !isVec3(obj.hitNormal)) {
        return { ok: false, error: 'Invalid teleport coordinates' };
      }
      return {
        ok: true,
        action: { kind: 'execute_teleport', hitPoint: obj.hitPoint, hitNormal: obj.hitNormal },
      };
    case 'fire_airstrike':
      if (!isVec3(obj.target) || !isFiniteNumber(obj.sweepYaw) || Math.abs(obj.sweepYaw) > 100) {
        return { ok: false, error: 'Invalid airstrike parameters' };
      }
      return {
        ok: true,
        action: { kind: 'fire_airstrike', target: obj.target, sweepYaw: obj.sweepYaw },
      };
    case 'fire_napalm_strike':
      if (!isVec3(obj.target) || !isFiniteNumber(obj.sweepYaw) || Math.abs(obj.sweepYaw) > 100) {
        return { ok: false, error: 'Invalid napalm strike parameters' };
      }
      return {
        ok: true,
        action: { kind: 'fire_napalm_strike', target: obj.target, sweepYaw: obj.sweepYaw },
      };
    case 'fire_super_strike':
      if (!isVec3(obj.target)) {
        return { ok: false, error: 'Invalid super strike parameters' };
      }
      return {
        ok: true,
        action: { kind: 'fire_super_strike', target: obj.target },
      };
    case 'fort_build':
      if (!isNonEmptyBoundedId(obj.slotId, 64) || !isConstructibleFortKind(obj.building)) {
        return { ok: false, error: 'Invalid fort_build parameters' };
      }
      return {
        ok: true,
        action: { kind: 'fort_build', slotId: obj.slotId, building: obj.building },
      };
    case 'fort_upgrade':
      if (!isNonEmptyBoundedId(obj.buildingId, 64)) {
        return { ok: false, error: 'Invalid fort_upgrade parameters' };
      }
      return {
        ok: true,
        action: { kind: 'fort_upgrade', buildingId: obj.buildingId },
      };
    case 'fort_repair':
      if (!isNonEmptyBoundedId(obj.buildingId, 64)) {
        return { ok: false, error: 'Invalid fort_repair parameters' };
      }
      return {
        ok: true,
        action: { kind: 'fort_repair', buildingId: obj.buildingId },
      };
    default:
      return { ok: false, error: 'Unknown action kind' };
  }
}

function isOptionalBuildId(v: unknown): v is string | undefined {
  return v === undefined || (typeof v === 'string' && v.length >= 1 && v.length <= 64);
}

/**
 * Parse and strictly validate an incoming client WebSocket JSON frame.
 */
export function parseClientMessage(
  raw: string,
): { ok: true; msg: ClientMessage } | { ok: false; error: string } {
  const env = parseRawEnvelope(raw);
  if (!env.ok) return env;
  const obj = env.obj;

  switch (obj.type) {
    case 'create_room': {
      if (typeof obj.playerName !== 'string') {
        return { ok: false, error: 'playerName must be a string' };
      }
      if (!isOptionalBuildId(obj.buildId)) {
        return { ok: false, error: 'Invalid buildId' };
      }
      return {
        ok: true,
        msg: {
          type: 'create_room',
          playerName: sanitizeDisplayName(obj.playerName, 'Player', MAX_PLAYER_NAME_LEN),
          ...(obj.buildId !== undefined && { buildId: obj.buildId }),
        },
      };
    }

    case 'join_room': {
      if (typeof obj.roomCode !== 'string') {
        return { ok: false, error: 'roomCode must be a string' };
      }
      const roomCode = obj.roomCode.trim().toUpperCase();
      if (!isValidRoomCode(roomCode)) {
        return { ok: false, error: 'Invalid roomCode' };
      }
      if (typeof obj.playerName !== 'string') {
        return { ok: false, error: 'playerName must be a string' };
      }
      if (
        obj.reconnectToken !== undefined &&
        (typeof obj.reconnectToken !== 'string' ||
          obj.reconnectToken.length === 0 ||
          obj.reconnectToken.length > 256)
      ) {
        return { ok: false, error: 'Invalid reconnectToken' };
      }
      if (!isOptionalBuildId(obj.buildId)) {
        return { ok: false, error: 'Invalid buildId' };
      }
      const playerName = sanitizeDisplayName(obj.playerName, 'Player', MAX_PLAYER_NAME_LEN);
      return {
        ok: true,
        msg: {
          type: 'join_room',
          roomCode,
          playerName,
          ...(obj.reconnectToken !== undefined && { reconnectToken: obj.reconnectToken }),
          ...(obj.watch === true && { watch: true }),
          ...(obj.buildId !== undefined && { buildId: obj.buildId }),
        },
      };
    }

    case 'leave_room':
      return { ok: true, msg: { type: 'leave_room' } };

    case 'update_room_config': {
      const patchRes = parseRoomConfigPatch(obj);
      if (!patchRes.ok) return patchRes;
      return { ok: true, msg: { type: 'update_room_config', ...patchRes.patch } };
    }

    case 'set_custom_map': {
      if (obj.mapJson !== null && typeof obj.mapJson !== 'string') {
        return { ok: false, error: 'mapJson must be a string or null' };
      }
      return { ok: true, msg: { type: 'set_custom_map', mapJson: obj.mapJson } };
    }

    case 'select_team': {
      if (!isIntInRange(obj.teamIndex, 0, 3)) {
        return { ok: false, error: 'Invalid teamIndex' };
      }
      return { ok: true, msg: { type: 'select_team', teamIndex: obj.teamIndex } };
    }

    case 'update_team_roster': {
      const msg: { type: 'update_team_roster' } & Partial<TeamIdentityPatch> = {
        type: 'update_team_roster',
      };
      if (obj.name !== undefined) {
        if (typeof obj.name !== 'string') return { ok: false, error: 'Invalid team name' };
        msg.name = sanitizeDisplayName(obj.name, 'Team', MAX_TEAM_NAME_LEN);
      }
      if (obj.nations !== undefined) {
        if (
          !Array.isArray(obj.nations) ||
          obj.nations.length < 1 ||
          obj.nations.length > MAX_BALLS_PER_TEAM ||
          !obj.nations.every((id) => typeof id === 'string' && (VALID_NATION_IDS.has(id) || CUSTOM_NATION_RE.test(id)))
        ) {
          return { ok: false, error: 'Invalid nations list' };
        }
        msg.nations = obj.nations as string[];
      }
      if (obj.ballNames !== undefined) {
        if (
          !Array.isArray(obj.ballNames) ||
          obj.ballNames.length > MAX_BALLS_PER_TEAM ||
          !obj.ballNames.every((n) => typeof n === 'string')
        ) {
          return { ok: false, error: 'Invalid ball names' };
        }
        msg.ballNames = (obj.ballNames as string[]).map((n) =>
          sanitizeDisplayName(n, '', MAX_BALL_NAME_LEN),
        );
      }
      if (obj.ballSkins !== undefined) {
        if (!Array.isArray(obj.ballSkins) || obj.ballSkins.length > MAX_BALLS_PER_TEAM || !obj.ballSkins.every(isSkinId)) {
          return { ok: false, error: 'Invalid ball skins' };
        }
        msg.ballSkins = obj.ballSkins;
      }
      if (obj.graveStyle !== undefined) {
        if (!isGraveStyle(obj.graveStyle)) return { ok: false, error: 'Invalid grave style' };
        msg.graveStyle = obj.graveStyle;
      }
      if (obj.victorySound !== undefined) {
        if (!isVictorySound(obj.victorySound)) return { ok: false, error: 'Invalid victory sound' };
        msg.victorySound = obj.victorySound;
      }
      if (obj.loserSound !== undefined) {
        if (!isLoserSound(obj.loserSound)) return { ok: false, error: 'Invalid loser sound' };
        msg.loserSound = obj.loserSound;
      }
      if (obj.removeMedia !== undefined) {
        const keys: (keyof TeamMedia)[] = ['flag', 'grave', 'victory', 'loser'];
        const r = obj.removeMedia;
        if (!Array.isArray(r) || r.length > keys.length || !r.every((k) => keys.includes(k as keyof TeamMedia))) {
          return { ok: false, error: 'Invalid removeMedia' };
        }
        msg.removeMedia = [...new Set(r as (keyof TeamMedia)[])];
      }
      if (obj.seq !== undefined) {
        if (!isIntInRange(obj.seq, 0, Number.MAX_SAFE_INTEGER)) return { ok: false, error: 'Invalid seq' };
        msg.seq = obj.seq;
      }
      return { ok: true, msg };
    }

    case 'load_library_team': {
      if (typeof obj.teamId !== 'string' || !LIBRARY_ID_RE.test(obj.teamId)) {
        return { ok: false, error: 'Invalid teamId' };
      }
      return { ok: true, msg: { type: 'load_library_team', teamId: obj.teamId } };
    }

    case 'add_library_country': {
      if (typeof obj.countryId !== 'string' || !LIBRARY_ID_RE.test(obj.countryId)) {
        return { ok: false, error: 'Invalid countryId' };
      }
      return { ok: true, msg: { type: 'add_library_country', countryId: obj.countryId } };
    }

    case 'set_ready': {
      if (typeof obj.ready !== 'boolean') return { ok: false, error: 'ready must be boolean' };
      return { ok: true, msg: { type: 'set_ready', ready: obj.ready } };
    }

    case 'kick_player': {
      if (
        typeof obj.playerId !== 'string' ||
        obj.playerId.trim().length === 0 ||
        obj.playerId.length > 128
      ) {
        return { ok: false, error: 'Invalid playerId' };
      }
      return { ok: true, msg: { type: 'kick_player', playerId: obj.playerId } };
    }

    case 'start_match':
      return { ok: true, msg: { type: 'start_match' } };

    case 'rematch':
      return { ok: true, msg: { type: 'rematch' } };

    case 'input': {
      if (
        !isIntInRange(obj.seq, 0, Number.MAX_SAFE_INTEGER) ||
        !isFiniteNumber(obj.moveX) ||
        !isFiniteNumber(obj.moveZ) ||
        typeof obj.jumpPressed !== 'boolean' ||
        typeof obj.jumpHeld !== 'boolean' ||
        typeof obj.firePressed !== 'boolean' ||
        typeof obj.fireHeld !== 'boolean' ||
        (obj.aimMode !== 'absolute' && obj.aimMode !== 'delta') ||
        !isFiniteNumber(obj.aimYaw) ||
        Math.abs(obj.aimYaw) > 100 ||
        !isFiniteNumber(obj.aimPitch) ||
        Math.abs(obj.aimPitch) > 100 ||
        (obj.strafe !== undefined && typeof obj.strafe !== 'boolean') ||
        (obj.releaseCharge !== undefined && !isFiniteInRange(obj.releaseCharge, 0, 1)) ||
        (obj.reel !== undefined && !isFiniteInRange(obj.reel, -1, 1)) ||
        (obj.backflipPressed !== undefined && typeof obj.backflipPressed !== 'boolean') ||
        (obj.longJumpPressed !== undefined && typeof obj.longJumpPressed !== 'boolean')
      ) {
        return { ok: false, error: 'Invalid input payload' };
      }
      return {
        ok: true,
        msg: {
          type: 'input',
          seq: obj.seq,
          moveX: clamp(obj.moveX, -1, 1),
          moveZ: clamp(obj.moveZ, -1, 1),
          jumpPressed: obj.jumpPressed,
          jumpHeld: obj.jumpHeld,
          firePressed: obj.firePressed,
          fireHeld: obj.fireHeld,
          aimMode: obj.aimMode,
          aimYaw: obj.aimYaw,
          aimPitch: obj.aimPitch,
          strafe: obj.strafe === true,
          reel: obj.reel ?? 0,
          backflipPressed: obj.backflipPressed === true,
          longJumpPressed: obj.longJumpPressed === true,
          ...(obj.releaseCharge !== undefined && { releaseCharge: obj.releaseCharge }),
        },
      };
    }

    case 'action': {
      const actionRes = parseClientAction(obj);
      if (!actionRes.ok) return actionRes;
      return { ok: true, msg: { type: 'action', ...actionRes.action } };
    }

    case 'ping': {
      if (!isFiniteNumber(obj.clientTime)) {
        return { ok: false, error: 'Invalid clientTime' };
      }
      return { ok: true, msg: { type: 'ping', clientTime: obj.clientTime } };
    }

    default:
      return { ok: false, error: `Unknown client message type: ${obj.type}` };
  }
}

function validateRoomStatePayload(obj: Record<string, unknown>): obj is Record<string, unknown> &
  RoomStatePayload {
  if (!isValidRoomCode(obj.roomCode)) return false;
  if (typeof obj.status !== 'string' || !VALID_ROOM_STATUSES.has(obj.status)) return false;
  if (typeof obj.hostPlayerId !== 'string' || obj.hostPlayerId.length === 0) return false;

  const cfg = obj.configSummary;
  if (
    !isRecord(cfg) ||
    !isGameMode(cfg.gameMode) ||
    !isStripStyle(cfg.stripStyle) ||
    typeof cfg.ropeAnchors !== 'boolean' ||
    !isSeaDepth(cfg.sea) ||
    !isFortTemplate(cfg.fortTemplate) ||
    !isPreset(cfg.preset) ||
    !isBiome(cfg.biome) ||
    !isMapSize(cfg.mapSize) ||
    typeof cfg.seed !== 'string' ||
    !isFiniteNumber(cfg.turnSeconds) ||
    !isFiniteNumber(cfg.retreatSeconds) ||
    typeof cfg.ballSelect !== 'boolean' ||
    typeof cfg.gunGame !== 'boolean' ||
    !isStartHp(cfg.startHp) ||
    !isAmmoRules(cfg.ammo) ||
    !isFiniteNumber(cfg.suddenDeathRound) ||
    typeof cfg.suddenDeathOneHp !== 'boolean' ||
    !isFiniteNumber(cfg.crateIntervalTurns) ||
    typeof cfg.fogOfWar !== 'boolean' ||
    !isFiniteNumber(cfg.fogVisionRadius) ||
    !isSuperWeaponMode(cfg.superWeapons)
  ) {
    return false;
  }
  if (cfg.countryMap !== undefined) {
    const res = parseCountryMapConfig(cfg.countryMap);
    if (!res.ok) return false;
    cfg.countryMap = res.value;
  }

  if (obj.customMapSummary !== null) {
    const map = obj.customMapSummary;
    if (
      !isRecord(map) ||
      typeof map.name !== 'string' ||
      !isMapSize(map.mapSize) ||
      !isBiome(map.biome) ||
      !isFiniteNumber(map.waterLevel) ||
      !isFiniteNumber(map.spawnCount) ||
      !isFiniteNumber(map.byteSize) ||
      (map.view !== undefined && map.view !== 'side') ||
      (map.fortTeamCount !== undefined && !isIntInRange(map.fortTeamCount, 0, 4))
    ) {
      return false;
    }
  }

  if (!Array.isArray(obj.teamSlots) || obj.teamSlots.length < 2 || obj.teamSlots.length > 4) {
    return false;
  }
  for (const slot of obj.teamSlots) {
    if (
      !isRecord(slot) ||
      !isIntInRange(slot.teamIndex, 0, 3) ||
      (slot.kind !== 'human' && slot.kind !== 'cpu') ||
      !isCpuDifficulty(slot.cpuDifficulty) ||
      typeof slot.name !== 'string' ||
      typeof slot.color !== 'string' ||
      !isStringArray(slot.nations) ||
      !isStringArray(slot.ballNames) ||
      !isGraveStyle(slot.graveStyle) ||
      !isVictorySound(slot.victorySound) ||
      !isLoserSound(slot.loserSound) ||
      (slot.playerId !== null && typeof slot.playerId !== 'string') ||
      (slot.rosterSeq !== undefined && !isIntInRange(slot.rosterSeq, 0, Number.MAX_SAFE_INTEGER))
    ) {
      return false;
    }
    slot.rosterSeq ??= 0;
    if (slot.ballSkins !== undefined) slot.ballSkins = cleanSkins(slot.ballSkins);
    // Older servers send no media; unchecked values are dropped.
    slot.media = cleanMedia(slot.media);
    slot.customNations = cleanCustomNations(slot.customNations, slot.nations as string[]);
  }

  if (!Array.isArray(obj.players)) return false;
  for (const player of obj.players) {
    if (
      !isRecord(player) ||
      typeof player.playerId !== 'string' ||
      typeof player.name !== 'string' ||
      (player.teamIndex !== null && !isIntInRange(player.teamIndex, 0, 3)) ||
      typeof player.isHost !== 'boolean' ||
      typeof player.ready !== 'boolean' ||
      typeof player.connected !== 'boolean' ||
      (player.graceEndsAt !== null && !isFiniteNumber(player.graceEndsAt)) ||
      typeof player.cpuTakeover !== 'boolean' ||
      typeof player.pendingHumanReclaim !== 'boolean'
    ) {
      return false;
    }
  }

  return true;
}

function validateMatchConfig(raw: unknown): raw is MatchConfig {
  if (
    !isRecord(raw) ||
    typeof raw.seed !== 'string' ||
    !isPreset(raw.preset) ||
    !isBiome(raw.biome) ||
    !isFiniteNumber(raw.turnSeconds) ||
    !isFiniteNumber(raw.suddenDeathRound) ||
    typeof raw.suddenDeathOneHp !== 'boolean' ||
    !isFiniteNumber(raw.crateIntervalTurns) ||
    !Array.isArray(raw.teams) ||
    raw.teams.length < 2 ||
    raw.teams.length > 4
  ) {
    return false;
  }
  if (raw.retreatSeconds !== undefined && !isFiniteNumber(raw.retreatSeconds)) return false;
  if (raw.ballSelect !== undefined && typeof raw.ballSelect !== 'boolean') return false;
  if (raw.gunGame !== undefined && typeof raw.gunGame !== 'boolean') return false;
  if (raw.startHp !== undefined && !isStartHp(raw.startHp)) return false;
  if (raw.ammo !== undefined && !isAmmoRules(raw.ammo)) return false;
  if (raw.gameMode !== undefined && !isGameMode(raw.gameMode)) return false;
  if (raw.stripStyle !== undefined && !isStripStyle(raw.stripStyle)) return false;
  if (raw.ropeAnchors !== undefined && typeof raw.ropeAnchors !== 'boolean') return false;
  if (raw.sea !== undefined && !isSeaDepth(raw.sea)) return false;
  if (raw.fortTemplate !== undefined && !isFortTemplate(raw.fortTemplate)) return false;
  if (raw.countryMap !== undefined) {
    const res = parseCountryMapConfig(raw.countryMap);
    if (!res.ok) return false;
    raw.countryMap = res.value;
  }
  if (raw.mapSize !== undefined && !isMapSize(raw.mapSize)) return false;
  if (raw.customWaterLevel !== undefined && !isFiniteNumber(raw.customWaterLevel)) return false;
  if (raw.customMapId !== undefined && typeof raw.customMapId !== 'string') return false;
  if (raw.customMapName !== undefined && typeof raw.customMapName !== 'string') return false;
  if (raw.fogOfWar !== undefined && typeof raw.fogOfWar !== 'boolean') return false;
  if (raw.fogVisionRadius !== undefined && !isFiniteNumber(raw.fogVisionRadius)) return false;
  if (raw.superWeapons !== undefined && !isSuperWeaponMode(raw.superWeapons)) return false;
  if (raw.customSpawns !== undefined) {
    if (!Array.isArray(raw.customSpawns)) return false;
    for (const sp of raw.customSpawns) {
      if (
        !isRecord(sp) ||
        typeof sp.id !== 'string' ||
        !isFiniteNumber(sp.x) ||
        !isFiniteNumber(sp.y) ||
        !isFiniteNumber(sp.z) ||
        (sp.teamIndex !== null && !isIntInRange(sp.teamIndex, 0, 3))
      ) {
        return false;
      }
    }
  }
  if (raw.customFortSlots !== undefined) {
    if (
      !Array.isArray(raw.customFortSlots) ||
      raw.customFortSlots.length > MAX_CUSTOM_FORT_SLOTS ||
      !raw.customFortSlots.every(validateFortSlotDef)
    ) {
      return false;
    }
  }
  for (const team of raw.teams) {
    if (
      !isRecord(team) ||
      typeof team.name !== 'string' ||
      typeof team.color !== 'string' ||
      typeof team.isCpu !== 'boolean' ||
      !isCpuDifficulty(team.cpuDifficulty) ||
      !isStringArray(team.nations) ||
      (team.ballNames !== undefined && !isStringArray(team.ballNames)) ||
      (team.ballSkins !== undefined && !(Array.isArray(team.ballSkins) && team.ballSkins.every(isSkinId))) ||
      (team.graveStyle !== undefined && !isGraveStyle(team.graveStyle)) ||
      (team.victorySound !== undefined && !isVictorySound(team.victorySound)) ||
      (team.loserSound !== undefined && !isLoserSound(team.loserSound))
    ) {
      return false;
    }
    // Lenient: bad media never refuses a match, it just falls back to the built-ins.
    team.media = cleanMedia(team.media);
  }
  const used = (raw.teams as { nations: string[] }[]).flatMap((t) => t.nations);
  raw.customNations = cleanCustomNations(raw.customNations, used);
  return true;
}

function validateTerrainInit(raw: unknown): raw is MatchTerrainInit {
  if (!isRecord(raw) || typeof raw.kind !== 'string') return false;
  if (raw.kind === 'procedural') {
    if (
      typeof raw.seed !== 'string' ||
      !isPreset(raw.preset) ||
      !isBiome(raw.biome) ||
      !isMapSize(raw.mapSize) ||
      !isFiniteNumber(raw.waterLevel)
    ) {
      return false;
    }
    if (raw.preset === 'country') {
      const res = parseResolvedCountryMap(raw.countryMap);
      if (!res.ok) return false;
      raw.countryMap = res.value;
    } else if (raw.countryMap !== undefined) {
      const res = parseResolvedCountryMap(raw.countryMap);
      if (!res.ok) return false;
      raw.countryMap = res.value;
    }
    return true;
  }
  if (raw.kind === 'rle') {
    return (
      isIntInRange(raw.sizeX, 1, 1024) &&
      isIntInRange(raw.sizeY, 1, 1024) &&
      isIntInRange(raw.sizeZ, 1, 1024) &&
      typeof raw.voxelsRle === 'string'
    );
  }
  return false;
}

function normalizeTeamAmmo(raw: unknown): Partial<Record<WeaponId, number>> | null {
  if (!isRecord(raw)) return null;
  const normalized: Partial<Record<WeaponId, number>> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!isWeaponId(key)) return null;
    if (val === null) {
      // JSON.stringify(Infinity) produces null; restore Infinity on receive.
      normalized[key] = Infinity;
    } else if (isFiniteNumber(val) && val >= 0) {
      normalized[key] = val;
    } else {
      return null;
    }
  }
  return normalized;
}

function validateUnitState(raw: unknown): raw is UnitState {
  return (
    isRecord(raw) &&
    typeof raw.id === 'string' &&
    isIntInRange(raw.teamIndex, 0, 3) &&
    typeof raw.nationId === 'string' &&
    typeof raw.name === 'string' &&
    isFiniteNumber(raw.hp) &&
    raw.hp >= 0 &&
    (raw.pendingDamage === undefined ||
      (isFiniteNumber(raw.pendingDamage) && raw.pendingDamage >= 0)) &&
    isFiniteNumber(raw.maxHp) &&
    typeof raw.alive === 'boolean' &&
    typeof raw.poisoned === 'boolean' &&
    typeof raw.frozen === 'boolean' &&
    isVec3(raw.pos) &&
    isVec3(raw.vel) &&
    isFiniteNumber(raw.yaw) &&
    isFiniteNumber(raw.aimYaw) &&
    isFiniteNumber(raw.aimPitch) &&
    typeof raw.grounded === 'boolean' &&
    typeof raw.settled === 'boolean' &&
    isFiniteNumber(raw.sleepTimer) &&
    isFiniteNumber(raw.fallStartY) &&
    (raw.moveState === undefined || raw.moveState === 'normal' || raw.moveState === 'knocked') &&
    (raw.shoes === undefined ||
      (isRecord(raw.shoes) &&
        isWeaponId(raw.shoes.kind) &&
        isShoes(raw.shoes.kind) &&
        isIntInRange(raw.shoes.turns, 1, 9))) &&
    (raw.lastShotPower === undefined ||
      (isFiniteNumber(raw.lastShotPower) && raw.lastShotPower >= 0 && raw.lastShotPower <= 1)) &&
    typeof raw.eyeState === 'string' &&
    VALID_EYE_STATES.has(raw.eyeState) &&
    isFiniteNumber(raw.hurtTimer) &&
    isFiniteNumber(raw.capsuleRadius) &&
    isFiniteNumber(raw.capsuleHeight)
  );
}

function validateProjectileState(raw: unknown): raw is ProjectileState {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    !isWeaponId(raw.weaponId) ||
    typeof raw.ownerId !== 'string' ||
    !isVec3(raw.pos) ||
    !isVec3(raw.vel) ||
    !isFiniteNumber(raw.fuse) ||
    !isFiniteNumber(raw.age) ||
    typeof raw.bounces !== 'boolean' ||
    !isFiniteNumber(raw.windFactor) ||
    !isFiniteNumber(raw.blastRadius) ||
    !isFiniteNumber(raw.maxDamage)
  ) {
    return false;
  }
  if (raw.homingTarget !== undefined && !isVec3(raw.homingTarget)) return false;
  if (raw.polandTarget !== undefined && !isVec3(raw.polandTarget)) return false;
  if (raw.stuckVoxel !== undefined && !isVec3(raw.stuckVoxel)) return false;
  if (raw.isTurretShell !== undefined && typeof raw.isTurretShell !== 'boolean') return false;
  if (raw.skips !== undefined && !isIntInRange(raw.skips, 0, MAX_SKIPS)) return false;
  if (raw.ownerTeamIndex !== undefined && !isIntInRange(raw.ownerTeamIndex, 0, 3)) return false;
  return true;
}

function validateMineState(raw: unknown): raw is MineState {
  return (
    isRecord(raw) &&
    typeof raw.id === 'string' &&
    typeof raw.ownerId === 'string' &&
    isVec3(raw.pos) &&
    isVec3(raw.vel) &&
    typeof raw.armed === 'boolean' &&
    isFiniteNumber(raw.armTimer) &&
    typeof raw.triggered === 'boolean' &&
    isFiniteNumber(raw.fuseTimer) &&
    typeof raw.grounded === 'boolean'
  );
}

function validateCrateState(raw: unknown): raw is CrateState {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    (raw.kind !== 'health' && raw.kind !== 'weapon') ||
    !isVec3(raw.pos) ||
    !isVec3(raw.vel) ||
    typeof raw.parachuting !== 'boolean' ||
    typeof raw.grounded !== 'boolean'
  ) {
    return false;
  }
  if (raw.weaponId !== undefined && !isWeaponId(raw.weaponId)) return false;
  return true;
}

function validateFireEmberState(raw: unknown): raw is FireEmberState {
  return (
    isRecord(raw) &&
    typeof raw.id === 'string' &&
    isIntInRange(raw.ownerTeamIndex, 0, 3) &&
    isVec3(raw.pos) &&
    isVec3(raw.vel) &&
    isFiniteNumber(raw.life) &&
    isFiniteNumber(raw.maxLife) &&
    typeof raw.grounded === 'boolean' &&
    (raw.lastScorchedKey === null || typeof raw.lastScorchedKey === 'string') &&
    isRecord(raw.burnCooldowns)
  );
}

function validateGasCloudState(raw: unknown): raw is GasCloudState {
  return (
    isRecord(raw) &&
    typeof raw.id === 'string' &&
    isIntInRange(raw.ownerTeamIndex, 0, 3) &&
    isVec3(raw.pos) &&
    isFiniteNumber(raw.radius) &&
    isFiniteNumber(raw.life) &&
    isFiniteNumber(raw.maxLife) &&
    isStringArray(raw.affectedUnitIds) &&
    isIntInRange(raw.turnEndsLeft, 0, GAS_CLOUD_TURN_ENDS)
  );
}

function validateCritterState(raw: unknown): raw is CritterState {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    typeof raw.kind !== 'string' ||
    !VALID_CRITTER_KINDS.has(raw.kind) ||
    typeof raw.ownerId !== 'string' ||
    !isIntInRange(raw.ownerTeamIndex, 0, 3) ||
    !isVec3(raw.pos) ||
    !isVec3(raw.vel) ||
    !isFiniteNumber(raw.yaw) ||
    !isFiniteNumber(raw.pitch) ||
    !isFiniteNumber(raw.age) ||
    !isFiniteNumber(raw.fuse) ||
    typeof raw.grounded !== 'boolean' ||
    typeof raw.flying !== 'boolean' ||
    !isFiniteNumber(raw.flightAge) ||
    !isFiniteNumber(raw.hopCooldown) ||
    !isFiniteNumber(raw.wallBounceCooldown) ||
    !isFiniteNumber(raw.blastRadius) ||
    !isFiniteNumber(raw.maxDamage) ||
    !isFiniteNumber(raw.knockbackStrength)
  ) {
    return false;
  }
  if (raw.targetPos !== undefined && !isVec3(raw.targetPos)) return false;
  if (
    raw.falconPhase !== undefined &&
    raw.falconPhase !== 'climb' &&
    raw.falconPhase !== 'cruise' &&
    raw.falconPhase !== 'dive'
  ) {
    return false;
  }
  return true;
}

function validateDisasterState(raw: unknown): raw is DisasterState {
  return (
    isRecord(raw) &&
    typeof raw.id === 'string' &&
    typeof raw.kind === 'string' &&
    VALID_DISASTER_KINDS.has(raw.kind) &&
    typeof raw.ownerId === 'string' &&
    isIntInRange(raw.ownerTeamIndex, 0, 3) &&
    typeof raw.phase === 'string' &&
    VALID_DISASTER_PHASES.has(raw.phase) &&
    isFiniteNumber(raw.timer) &&
    isFiniteNumber(raw.age) &&
    isVec3(raw.target) &&
    isVec3(raw.pos) &&
    isVec3(raw.vel) &&
    isFiniteNumber(raw.slamsLeft) &&
    isFiniteNumber(raw.tickTimer) &&
    isFiniteNumber(raw.meteorsLeft) &&
    Array.isArray(raw.meteorTargets) &&
    raw.meteorTargets.every(isVec3) &&
    isRecord(raw.remainingCap) &&
    isRecord(raw.burnCooldowns) &&
    isFiniteNumber(raw.carveFloorY)
  );
}

function validateActiveToolState(raw: unknown): raw is ActiveToolState {
  if (!isRecord(raw) || typeof raw.kind !== 'string') return false;
  switch (raw.kind) {
    case 'blowtorch':
      return (
        isFiniteNumber(raw.timeLeft) &&
        isFiniteNumber(raw.maxTime) &&
        isFiniteNumber(raw.distSinceCarve) &&
        isRecord(raw.burnCooldowns)
      );
    case 'drill':
      return (
        isFiniteNumber(raw.timeLeft) &&
        isFiniteNumber(raw.maxTime) &&
        isFiniteNumber(raw.distSinceCarve)
      );
    case 'jetpack':
      return (
        isFiniteNumber(raw.fuel) &&
        isFiniteNumber(raw.maxFuel) &&
        typeof raw.thrusting === 'boolean'
      );
    case 'smg':
      return (
        isFiniteNumber(raw.shotsRemaining) &&
        isFiniteNumber(raw.shotCooldown) &&
        isFiniteNumber(raw.shotsFired)
      );
    case 'critter_control':
      return (
        typeof raw.critterId === 'string' &&
        (raw.critterKind === 'ram' || raw.critterKind === 'hussar')
      );
    case 'parachute':
      return true;
    case 'pogo':
      return isIntInRange(raw.bounce, 0, POGO_HEIGHTS.length - 1) && isFiniteNumber(raw.topY);
    case 'rope':
      return (
        typeof raw.swung === 'boolean' &&
        typeof raw.standing === 'boolean' &&
        isFiniteNumber(raw.restTime) &&
        Array.isArray(raw.pivots) &&
        raw.pivots.length >= 1 &&
        raw.pivots.length <= ROPE_MAX_PIVOTS &&
        raw.pivots.every(isVec3) &&
        isFiniteNumber(raw.length) &&
        isFiniteNumber(raw.pull) &&
        typeof raw.reeling === 'boolean'
      );
    default:
      return false;
  }
}

function validateRadarScan(raw: unknown): boolean {
  return (
    isRecord(raw) &&
    isVec3(raw.origin) &&
    Array.isArray(raw.pings) &&
    raw.pings.length <= 64 &&
    raw.pings.every((p) => isRecord(p) && isFiniteNumber(p.bearing) && isFiniteNumber(p.distance) && p.distance >= 0)
  );
}

function validateFortBounds(raw: unknown): raw is FortBounds {
  return (
    isRecord(raw) &&
    isFiniteNumber(raw.minX) &&
    isFiniteNumber(raw.minY) &&
    isFiniteNumber(raw.minZ) &&
    isFiniteNumber(raw.maxX) &&
    isFiniteNumber(raw.maxY) &&
    isFiniteNumber(raw.maxZ)
  );
}

function validateFortSlotDef(raw: unknown): raw is FortSlotDef {
  return (
    isRecord(raw) &&
    isNonEmptyBoundedId(raw.id, 64) &&
    isFiniteNumber(raw.x) &&
    isFiniteNumber(raw.y) &&
    isFiniteNumber(raw.z) &&
    (raw.ownerTeamIndex === null || isIntInRange(raw.ownerTeamIndex, 0, 3)) &&
    typeof raw.isKeep === 'boolean' &&
    isStringArray(raw.neighbors) &&
    raw.neighbors.length <= MAX_CUSTOM_FORT_SLOTS &&
    raw.neighbors.every((n) => isNonEmptyBoundedId(n, 64)) &&
    (raw.bridgeTargetSlotId === undefined || isNonEmptyBoundedId(raw.bridgeTargetSlotId, 64))
  );
}

function validateFortSlotState(raw: unknown): raw is FortSlotState {
  return (
    isRecord(raw) &&
    isNonEmptyBoundedId(raw.id, 64) &&
    isFiniteNumber(raw.x) &&
    isFiniteNumber(raw.y) &&
    isFiniteNumber(raw.z) &&
    (raw.ownerTeamIndex === null || isIntInRange(raw.ownerTeamIndex, 0, 3)) &&
    typeof raw.isKeep === 'boolean' &&
    isStringArray(raw.neighbors) &&
    (raw.bridgeTargetSlotId === undefined || isNonEmptyBoundedId(raw.bridgeTargetSlotId, 64)) &&
    isIntInRange(raw.ruinCooldown, 0, 100) &&
    typeof raw.destroyed === 'boolean' &&
    (raw.buildingId === null || isNonEmptyBoundedId(raw.buildingId, 64)) &&
    Array.isArray(raw.connectedTeams) &&
    raw.connectedTeams.length <= 4 &&
    raw.connectedTeams.every((t) => isIntInRange(t, 0, 3))
  );
}

function validateFortBuildingState(raw: unknown): raw is FortBuildingState {
  return (
    isRecord(raw) &&
    isNonEmptyBoundedId(raw.id, 64) &&
    isNonEmptyBoundedId(raw.slotId, 64) &&
    isFortBuildingKind(raw.kind) &&
    isIntInRange(raw.teamIndex, 0, 3) &&
    (raw.level === 1 || raw.level === 2) &&
    isFiniteNumber(raw.hp) &&
    raw.hp >= 0 &&
    isFiniteNumber(raw.maxHp) &&
    raw.maxHp > 0 &&
    isVec3(raw.pos) &&
    validateFortBounds(raw.bounds) &&
    isFiniteInRange(raw.foundationRatio, 0, 1) &&
    isFiniteInRange(raw.structureRatio, 0, 1) &&
    typeof raw.isolated === 'boolean' &&
    typeof raw.alive === 'boolean'
  );
}

function validateFortStateView(raw: unknown): raw is FortStateView {
  return (
    isRecord(raw) &&
    Array.isArray(raw.slots) &&
    raw.slots.length <= 128 &&
    raw.slots.every(validateFortSlotState) &&
    Array.isArray(raw.buildings) &&
    raw.buildings.length <= 512 &&
    raw.buildings.every(validateFortBuildingState) &&
    typeof raw.fortActionUsedThisTurn === 'boolean' &&
    Array.isArray(raw.repairCooldownByTeam) &&
    raw.repairCooldownByTeam.length <= 4 &&
    raw.repairCooldownByTeam.every((n) => isIntInRange(n, -1, 100)) &&
    Array.isArray(raw.wonderTurnsLeftByTeam) &&
    raw.wonderTurnsLeftByTeam.length <= 4 &&
    raw.wonderTurnsLeftByTeam.every((n) => n === null || isIntInRange(n, 0, 100)) &&
    Array.isArray(raw.unlockedTiersByTeam) &&
    raw.unlockedTiersByTeam.length <= 4 &&
    raw.unlockedTiersByTeam.every(
      (arr) =>
        Array.isArray(arr) &&
        arr.length <= 32 &&
        arr.every((s) => typeof s === 'string' && s.length <= 64),
    )
  );
}

function validateSnapshot(raw: unknown): raw is FilteredMatchSnapshot {
  if (
    !isRecord(raw) ||
    typeof raw.phase !== 'string' ||
    !VALID_PHASES.has(raw.phase) ||
    !isFiniteNumber(raw.roundNumber) ||
    !isFiniteNumber(raw.turnCount) ||
    !isFiniteNumber(raw.waterLevel) ||
    typeof raw.suddenDeathActive !== 'boolean' ||
    !isRecord(raw.wind) ||
    !isFiniteNumber(raw.wind.x) ||
    !isFiniteNumber(raw.wind.z) ||
    !isFiniteNumber(raw.wind.strength) ||
    !isFiniteNumber(raw.wind.angle) ||
    !Array.isArray(raw.teams) ||
    !Array.isArray(raw.units) ||
    !Array.isArray(raw.projectiles) ||
    !Array.isArray(raw.mines) ||
    !Array.isArray(raw.crates) ||
    !Array.isArray(raw.fireEmbers) ||
    !Array.isArray(raw.gasClouds) ||
    !Array.isArray(raw.critters) ||
    !Array.isArray(raw.disasters) ||
    (raw.forts !== null && !validateFortStateView(raw.forts)) ||
    !isIntInRange(raw.activeTeamIndex, 0, 3) ||
    (raw.activeUnitId !== null && typeof raw.activeUnitId !== 'string') ||
    !isFiniteNumber(raw.turnTimer) ||
    !isFiniteNumber(raw.retreatTimer) ||
    !isWeaponId(raw.selectedWeapon) ||
    !isFiniteNumber(raw.fuseSeconds) ||
    typeof raw.isCharging !== 'boolean' ||
    !isFiniteNumber(raw.chargeRatio) ||
    !isFiniteNumber(raw.shotgunShotsLeft) ||
    !isIntInRange(raw.ropeLatchesLeft, 0, ROPE_LATCHES) ||
    (raw.activeTool !== null && !validateActiveToolState(raw.activeTool)) ||
    typeof raw.jetpackUsedThisTurn !== 'boolean' ||
    typeof raw.pogoUsedThisTurn !== 'boolean' ||
    typeof raw.bridgeUsedThisTurn !== 'boolean' ||
    typeof raw.parachuteUsedThisTurn !== 'boolean' ||
    typeof raw.parachuteArmed !== 'boolean' ||
    typeof raw.lowGravityActive !== 'boolean' ||
    typeof raw.lowGravityUsedThisTurn !== 'boolean' ||
    !isFiniteInRange(raw.damageMultiplier, 1, 4) ||
    typeof raw.doubleDamageUsedThisTurn !== 'boolean' ||
    (raw.homingTarget !== null && !isVec3(raw.homingTarget)) ||
    (raw.radarScan !== null && !validateRadarScan(raw.radarScan)) ||
    (raw.winnerTeamIndex !== null && !isIntInRange(raw.winnerTeamIndex, 0, 3)) ||
    typeof raw.isDraw !== 'boolean'
  ) {
    return false;
  }

  for (const team of raw.teams) {
    if (
      !isRecord(team) ||
      !isIntInRange(team.index, 0, 3) ||
      typeof team.name !== 'string' ||
      typeof team.color !== 'string' ||
      typeof team.isCpu !== 'boolean' ||
      !isCpuDifficulty(team.cpuDifficulty) ||
      (team.nextUnitCursor !== null && !isFiniteNumber(team.nextUnitCursor)) ||
      (team.totalHp !== null && !isFiniteNumber(team.totalHp)) ||
      (team.gunStep !== undefined && !isIntInRange(team.gunStep, 0, GUN_LADDER.length - 1))
    ) {
      return false;
    }
    const normalizedAmmo = normalizeTeamAmmo(team.ammo);
    if (!normalizedAmmo) return false;
    team.ammo = normalizedAmmo;
  }

  if (
    !raw.units.every(validateUnitState) ||
    !raw.projectiles.every(validateProjectileState) ||
    !raw.mines.every(validateMineState) ||
    !raw.crates.every(validateCrateState) ||
    !raw.fireEmbers.every(validateFireEmberState) ||
    !raw.gasClouds.every(validateGasCloudState) ||
    !raw.critters.every(validateCritterState) ||
    !raw.disasters.every(validateDisasterState)
  ) {
    return false;
  }

  const stats = raw.stats;
  if (
    !isRecord(stats) ||
    !Array.isArray(stats.totalDamageByTeam) ||
    !stats.totalDamageByTeam.every(isFiniteNumber) ||
    !isRecord(stats.biggestSingleHit) ||
    typeof stats.biggestSingleHit.unitName !== 'string' ||
    !isFiniteNumber(stats.biggestSingleHit.damage) ||
    !isFiniteNumber(stats.drownings) ||
    !isFiniteNumber(stats.shotsFired) ||
    !isFiniteNumber(stats.cratesCollected)
  ) {
    return false;
  }

  return true;
}

function validateSimEvent(raw: unknown): raw is SimEvent {
  if (!isRecord(raw) || typeof raw.type !== 'string' || !VALID_SIM_EVENT_TYPES.has(raw.type)) {
    return false;
  }
  if (raw.pos !== undefined && !isVec3(raw.pos)) return false;
  if (raw.from !== undefined && !isVec3(raw.from)) return false;
  if (raw.to !== undefined && !isVec3(raw.to)) return false;
  if (raw.dir !== undefined && !isVec3(raw.dir)) return false;
  if (raw.rubble !== undefined && (!Array.isArray(raw.rubble) || !raw.rubble.every(isVec3))) {
    return false;
  }
  switch (raw.type) {
    case 'SPLASH':
      return isVec3(raw.pos) && (raw.skip === undefined || isIntInRange(raw.skip, 1, MAX_SKIPS));
    case 'DISASTER_WARNING':
      return (
        typeof raw.kind === 'string' &&
        VALID_DISASTER_KINDS.has(raw.kind) &&
        isVec3(raw.pos) &&
        isIntInRange(raw.ownerTeamIndex, 0, 3)
      );
    case 'OBELISK_SLAM':
    case 'BOMB_EMBEDDED':
      return isVec3(raw.pos);
    case 'EARTHQUAKE_TICK':
      return isFiniteNumber(raw.intensity);
    case 'NUKE_DETONATED':
      return isFiniteNumber(raw.waterLevel) && isIntInRange(raw.teamIndex, 0, 3);
    case 'LASER_TICK':
      return isVec3(raw.pos) && isFiniteNumber(raw.topY);
    case 'FORT_BUILDING_BUILT':
      return (
        isNonEmptyBoundedId(raw.buildingId, 64) &&
        isNonEmptyBoundedId(raw.slotId, 64) &&
        isFortBuildingKind(raw.kind) &&
        isIntInRange(raw.teamIndex, 0, 3) &&
        (raw.level === 1 || raw.level === 2) &&
        isVec3(raw.pos)
      );
    case 'FORT_BUILDING_REPAIRED':
      return (
        isNonEmptyBoundedId(raw.buildingId, 64) &&
        isIntInRange(raw.teamIndex, 0, 3) &&
        isFiniteNumber(raw.hpRestored) &&
        raw.hpRestored >= 0 &&
        isVec3(raw.pos)
      );
    case 'FORT_BUILDING_DAMAGED':
      return (
        isNonEmptyBoundedId(raw.buildingId, 64) &&
        isIntInRange(raw.teamIndex, 0, 3) &&
        isFiniteNumber(raw.damage) &&
        raw.damage >= 0 &&
        isFiniteNumber(raw.hp) &&
        isFiniteNumber(raw.maxHp) &&
        raw.maxHp > 0 &&
        isVec3(raw.pos)
      );
    case 'FORT_BUILDING_COLLAPSED':
      return (
        isNonEmptyBoundedId(raw.buildingId, 64) &&
        isNonEmptyBoundedId(raw.slotId, 64) &&
        isFortBuildingKind(raw.kind) &&
        isIntInRange(raw.teamIndex, 0, 3) &&
        isVec3(raw.pos)
      );
    case 'FORT_KEEP_DESTROYED':
      return isIntInRange(raw.teamIndex, 0, 3) && isVec3(raw.pos);
    case 'FORT_TURRET_FIRE':
      return (
        isNonEmptyBoundedId(raw.buildingId, 64) &&
        isIntInRange(raw.teamIndex, 0, 3) &&
        isVec3(raw.from) &&
        isVec3(raw.targetPos)
      );
    case 'FORT_DEPOT_RESUPPLY':
      return (
        isIntInRange(raw.teamIndex, 0, 3) &&
        Array.isArray(raw.weaponIds) &&
        raw.weaponIds.every(isWeaponId) &&
        isVec3(raw.pos)
      );
    case 'FORT_WONDER_TICK':
      return (
        isIntInRange(raw.teamIndex, 0, 3) &&
        isIntInRange(raw.turnsLeft, 0, 100) &&
        isVec3(raw.pos)
      );
    default:
      return true;
  }
}

/**
 * Parse and validate an incoming server WebSocket JSON frame.
 */
export function parseServerMessage(
  raw: string,
): { ok: true; msg: ServerMessage } | { ok: false; error: string } {
  const env = parseRawEnvelope(raw);
  if (!env.ok) return env;
  const obj = env.obj;

  switch (obj.type) {
    case 'session_assigned': {
      if (
        !isValidRoomCode(obj.roomCode) ||
        typeof obj.playerId !== 'string' ||
        obj.playerId.length === 0 ||
        typeof obj.reconnectToken !== 'string' ||
        obj.reconnectToken.length === 0 ||
        (obj.localTeamIndex !== null && !isIntInRange(obj.localTeamIndex, 0, 3))
      ) {
        return { ok: false, error: 'Invalid session_assigned payload' };
      }
      return { ok: true, msg: obj as unknown as ServerMessage };
    }

    case 'room_state': {
      if (!validateRoomStatePayload(obj)) {
        return { ok: false, error: 'Invalid room_state payload' };
      }
      return { ok: true, msg: obj as unknown as ServerMessage };
    }

    case 'match_init': {
      if (
        !isIntInRange(obj.snapshotTick, 0, Number.MAX_SAFE_INTEGER) ||
        !isIntInRange(obj.localTeamIndex, -1, 3) || // -1: watching
        !validateMatchConfig(obj.config) ||
        !validateTerrainInit(obj.terrain) ||
        !validateSnapshot(obj.snapshot) ||
        (obj.fogRle !== null && typeof obj.fogRle !== 'string')
      ) {
        return { ok: false, error: 'Invalid match_init payload' };
      }
      return { ok: true, msg: obj as unknown as ServerMessage };
    }

    case 'match_tick': {
      if (
        !isIntInRange(obj.tick, 0, Number.MAX_SAFE_INTEGER) ||
        !validateSnapshot(obj.snapshot) ||
        !Array.isArray(obj.events) ||
        !obj.events.every(validateSimEvent)
      ) {
        return { ok: false, error: 'Invalid match_tick payload' };
      }
      if (obj.voxelDeltas !== undefined) {
        if (
          !Array.isArray(obj.voxelDeltas) ||
          obj.voxelDeltas.length % 2 !== 0 ||
          !obj.voxelDeltas.every((n) => isIntInRange(n, 0, Number.MAX_SAFE_INTEGER))
        ) {
          return { ok: false, error: 'Invalid voxelDeltas' };
        }
      }
      if (obj.fogRle !== undefined && typeof obj.fogRle !== 'string') {
        return { ok: false, error: 'Invalid fogRle' };
      }
      return { ok: true, msg: obj as unknown as ServerMessage };
    }

    case 'notice': {
      if (typeof obj.text !== 'string' || (obj.level !== 'info' && obj.level !== 'warn')) {
        return { ok: false, error: 'Invalid notice payload' };
      }
      return { ok: true, msg: { type: 'notice', text: obj.text, level: obj.level } };
    }

    case 'error': {
      if (
        typeof obj.code !== 'string' ||
        obj.code.length === 0 ||
        typeof obj.message !== 'string'
      ) {
        return { ok: false, error: 'Invalid error payload' };
      }
      return { ok: true, msg: { type: 'error', code: obj.code, message: obj.message } };
    }

    case 'pong': {
      if (!isFiniteNumber(obj.clientTime)) {
        return { ok: false, error: 'Invalid pong payload' };
      }
      return { ok: true, msg: { type: 'pong', clientTime: obj.clientTime } };
    }

    default:
      return { ok: false, error: `Unknown server message type: ${obj.type}` };
  }
}
