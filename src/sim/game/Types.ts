export * from '../core/Types';
import { stripBase } from '../core/Types';
import type {
  Vec3,
  IslandPreset,
  GameMode,
  FortTemplateId,
  FortSlotDef,
  FortStateView,
  BiomeId,
  MapSizeId,
  StripStyleChoice,
  SeaDepth,
  CountryMapConfig,
  CustomCountry,
  SuperWeaponMode,
  WeaponId,
  DisasterState,
  CritterState,
  TurnPhase,
  RadarScan,
  UnitState,
  ProjectileState,
  FireEmberState,
  GasCloudState,
  MineState,
  CrateState,
  TeamConfig,
  TeamState,
  CustomSpawnPin,
  MatchStats,
} from '../core/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import type { AmmoRules } from './Rules';
import type { FogOfWar } from './FogOfWar';
import type { RopeLine } from '../physics/RopePhysics';

/**
 * The sea a match's map is built with: the match rule, or deep on the Lagoon, which always is.
 * A saved map keeps the water its maker gave it.
 */
export function seaOf(m: Pick<MatchConfig, 'gameMode' | 'stripStyle' | 'sea' | 'customWaterLevel'>): SeaDepth {
  if (m.customWaterLevel !== undefined) return 'normal';
  return m.gameMode === 'side' && stripBase(m.stripStyle) === 'lagoon' ? 'deep' : (m.sea ?? 'normal');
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
