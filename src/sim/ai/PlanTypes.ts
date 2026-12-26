// What the computer player's modules pass to each other: a command for a tick, a shot it is weighing
// or has settled on, the balls and buildings it has ranked, and what building the list of shots needs
// to know.
import type { MatchEngine } from '../game/MatchEngine';
import type { FortActionCommand, FortBuildingState, PlayerInput, UnitState, Vec3, WeaponId } from '../game/Types';

export type SuperStrikeWeaponId = 'obelisk' | 'orbital_laser' | 'bomb_500kg';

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

export interface Candidate {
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

/** The shot (or move) the planner has settled on. */
export interface ChosenPlan {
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

export interface ScoredEnemy {
  unit: UnitState;
  priority: number;
}

export interface ScoredBuilding {
  building: FortBuildingState;
  aimPoint: Vec3;
  priority: number;
  bonus: number;
}

export interface PlanContext {
  /** What the team can see (the view from `cpuViewOf`): don't go round it with `engineOf`. */
  engine: MatchEngine;
  active: UnitState;
  targets: ScoredEnemy[];
  buildings: readonly ScoredBuilding[];
  fortBuildings: readonly FortBuildingState[] | undefined;
  lastSuperRoundByTeam: ReadonlyMap<number, number>;
}

/** A ball the candidate sections are aiming at, and where it is from the ball of the turn. */
export interface CandidateTarget {
  enemy: UnitState;
  dy: number;
  dist: number;
  horizDist: number;
  directYaw: number;
  directPitch: number;
}

/** A building the siege sections are aiming at, and where its aim point is from the ball of the turn. */
export interface SiegeTarget {
  sb: ScoredBuilding;
  b: FortBuildingState;
  aimPos: Vec3;
  dist: number;
  horizDist: number;
  directYaw: number;
}

/** The candidates so far, in the lists they are put together from at the end. */
export interface CandidateLists {
  tactical: Candidate[];
  specialBallistic: Candidate[];
  siegeBallistic: Candidate[];
  ballistic: Candidate[];
}
