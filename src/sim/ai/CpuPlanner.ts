import { FOG_UNEXPLORED } from '../game/FogOfWar';
import { GUN_LADDER } from '../game/GunGame';
import type { MatchEngine } from '../game/MatchEngine';
import { isSubmerged } from '../physics/Shoes';
import { snapYawToPlane } from '../voxel/StripPlane';
import {
  AIM_PITCH_MAX,
  aimPitchMinFor,
  UNIT_COLLISION_RADIUS,
  type CpuDifficulty,
  type FortBuildingState,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../game/Types';
import { WEAPONS } from '../game/Weapons';
import { isSlippery, overlapsSolid } from '../physics/PhysicsStepper';
import { raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import { createRng } from '../voxel/Prng';
import { cpuViewOf, engineOf } from './CpuView';
import { clamp, distance3, getAimDirection } from '../core/math';
import type { SuperStrikeWeaponId, CpuCommand, Candidate, ScoredEnemy, ScoredBuilding } from './PlanTypes';
import {
  MINE_AVOID_DIST,
  PROBE_RISE,
  COMPASS_8,
  STRIP_HEADINGS,
  groundYAt,
  getUnitFloorY,
  isTileDryAndSafe,
  hasArmedMineNear,
  isStepDirectionSafe,
  isPathSafeForMove,
  hasSafeRetreatPath,
} from './Terrain';
import {
  decideFortAction,
  collectVisibleEnemyBuildings,
} from './FortActions';
import {
  scoreExplosionImpact,
  simulateAirstrikeCandidate,
  simulateNapalmStrikeCandidate,
  simulateBallisticCandidate,
  rolloutProjectileImpact,
} from './Rollouts';
import {
  scoreEnemies,
  evaluateShotgunCandidate,
  evaluateBuildingHitscanCandidate,
} from './ShotScoring';
import { buildCandidateQueue, ROLLOUTS_PER_TICK, MAX_THINK_TICKS, MAX_CANDIDATES } from './candidates';
import { DEG_TO_RAD } from './candidates/shared';
import { SUPER_WEAPON_IDS } from './candidates/supers';
import { canUseDefensiveFreeze, DEFENSIVE_FREEZE_SCORE } from './candidates/tactical';

export { computeBuildingExteriorAimPoint } from './FortActions';
export { groundYAt, hasCliffOrWaterNear, isStepDirectionSafe, isPathSafeForMove, getEdgeProximity } from './Terrain';
export type { CpuCommand } from './PlanTypes';

type PlannerStage = 'IDLE' | 'THINKING' | 'MOVING' | 'AIMING' | 'FIRING';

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

const MAX_MOVE_TICKS = 36;
const AIM_MIN_TICKS = 24;
const AIM_MAX_TICKS = 36;
const SHOTGUN_SECOND_AIM_MIN_TICKS = 14;
const SHOTGUN_SECOND_AIM_MAX_TICKS = 24;

/** Each rollout is checked against every living unit, so fewer rollouts per tick when crowded. */
export function cpuRolloutsPerTick(livingUnitCount: number): number {
  return Math.min(8, Math.max(2, Math.round(64 / Math.max(1, livingUnitCount))));
}

const SMG_RECOIL_COUNTER_PITCH = -0.004;
const CRITTER_RAM_DETONATE_AGE = 0.3;
const CRITTER_RAM_DETONATE_DIST = 3.8;
const CRITTER_HUSSAR_DEPLOY_AGE = 0.4;
const CRITTER_HUSSAR_DETONATE_FLIGHT_AGE = 0.3;
const CRITTER_HUSSAR_DETONATE_DIST = 3.2;
const CRITTER_HUSSAR_MAX_YAW_STEP = 0.055;
const CRITTER_HUSSAR_MAX_PITCH_STEP = 0.045;
const CRITTER_SAFE_ALLY_MAX_DIST = 4.5;
const CRITTER_SAFE_ALLY_RADIUS_FACTOR = 0.7;
const CRATE_SEARCH_DIST = 7;
const DEFENSIVE_FREEZE_MIN_OFFENSIVE_SCORE = 55;

function isSuperWeapon(weaponId: WeaponId): boolean {
  return SUPER_WEAPON_IDS.includes(weaponId);
}

function isPlacementSuper(weaponId: WeaponId): weaponId is SuperStrikeWeaponId {
  return weaponId === 'obelisk' || weaponId === 'orbital_laser' || weaponId === 'bomb_500kg';
}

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

// Not core/math wrapAngle: -π stays -π, NaN stays NaN, the rounding differs and ±Infinity never returns.
function wrapAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

const COMPASS_16 = Array.from({ length: 16 }, (_, i) => {
  const angle = (i * Math.PI * 2) / 16;
  return { x: Math.cos(angle), z: Math.sin(angle) };
});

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
    this.topTargets = scoreEnemies(engine, active);
    this.topBuildings = fortSnapshot
      ? collectVisibleEnemyBuildings(engine, active, fortSnapshot)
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
      if (canUseDefensiveFreeze(engine, active)) {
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

    this.candidateQueue = buildCandidateQueue({
      engine,
      active,
      targets: this.topTargets,
      buildings: this.topBuildings,
      fortBuildings: this.cachedFortBuildings,
      lastSuperRoundByTeam: this.lastSuperRoundByTeam,
    });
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
        const fortAction = decideFortAction(engine, active.teamIndex, forts);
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

  private evaluateCandidate(engine: MatchEngine, active: UnitState, cand: Candidate): number {
    if (cand.preScored !== undefined) {
      return cand.preScored;
    }

    if (cand.weaponId === 'airstrike' && cand.airstrikeTarget) {
      return simulateAirstrikeCandidate(
        engine,
        active,
        cand.airstrikeTarget,
        cand.airstrikeSweepYaw ?? 0,
        this.cachedFortBuildings,
      );
    }

    if (cand.weaponId === 'napalm_strike' && cand.airstrikeTarget) {
      return simulateNapalmStrikeCandidate(
        engine,
        active,
        cand.airstrikeTarget,
        cand.airstrikeSweepYaw ?? 0,
        this.cachedFortBuildings,
      );
    }

    return simulateBallisticCandidate(engine, active, cand, this.cachedFortBuildings);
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
        canUseDefensiveFreeze(engine, active) &&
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
      canUseDefensiveFreeze(engine, active)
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

    if (!selected && canUseDefensiveFreeze(engine, active)) {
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
            spot = { x, y: engine.grid.getSurfaceY(x, z) + 1, z };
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
        const spot = { x, y: engine.grid.getSurfaceY(x, z) + 1, z };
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

        const impact = rolloutProjectileImpact(engine, active, cand);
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

        const impact = rolloutProjectileImpact(engine, active, cand);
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
    const enemies = scoreEnemies(engine, active);
    const fortSnapshot = engine.forts;
    this.cachedFortBuildings = fortSnapshot ? fortSnapshot.buildings : undefined;
    const buildings = fortSnapshot
      ? collectVisibleEnemyBuildings(engine, active, fortSnapshot)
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
      const cand = evaluateShotgunCandidate(engine, active, entry.unit);
      if (cand && (!chosen || (cand.preScored ?? 0) > (chosen.preScored ?? 0))) {
        chosen = cand;
      }
    }
    for (const sb of buildings) {
      const cand = evaluateBuildingHitscanCandidate(engine, active, sb, 'shotgun', this.cachedFortBuildings);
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
