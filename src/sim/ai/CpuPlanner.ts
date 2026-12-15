import { FOG_UNEXPLORED } from '../game/FogOfWar';
import { MatchEngine } from '../game/MatchEngine';
import {
  AIM_PITCH_MAX,
  AIM_PITCH_MIN,
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  type CpuDifficulty,
  type PlayerInput,
  type ProjectileState,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../game/Types';
import { WEAPONS } from '../game/Weapons';
import { getExplosionDamageRadius } from '../physics/Explosion';
import { stepProjectile } from '../physics/PhysicsStepper';
import { distanceToUnitCapsule, raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import { createRng } from '../voxel/Prng';
import { hasRoofOverhead } from '../voxel/VoxelGrid';

export interface CpuCommand extends PlayerInput {
  triggerAirstrike?: { target: Vec3; sweepYaw: number };
  triggerSkip?: boolean;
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
  skip: boolean;
}

interface ScoredEnemy {
  unit: UnitState;
  priority: number;
}

const DEG_TO_RAD = Math.PI / 180;
const ROLLOUTS_PER_TICK = 8;
const MAX_THINK_TICKS = 20;
const MAX_CANDIDATES = MAX_THINK_TICKS * ROLLOUTS_PER_TICK;
const MAX_MOVE_TICKS = 36;
const AIM_MIN_TICKS = 24;
const AIM_MAX_TICKS = 36;
const SHOTGUN_SECOND_AIM_MIN_TICKS = 14;
const SHOTGUN_SECOND_AIM_MAX_TICKS = 24;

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
const SHOTGUN_LOS_DIST = 40;
const SNIPER_MIN_DIST = 36;
const SNIPER_MAX_DIST = 102;
const SNIPER_RANGE = 105;
const MORTAR_MIN_HORIZ_DIST = 42;
const MORTAR_SHRAPNEL_BONUS = 22;
const MORTAR_MAX_SIM_SECONDS = 6.0;
const HOMING_LAUNCH_PITCH_RAD = 62 * DEG_TO_RAD;
const HOMING_LAUNCH_POWER = 0.7;
const HOMING_AMMO_PENALTY = 6;
const CLUSTER_EXPLOSIVE_NEARBY_DIST = 8;
const CRATE_SEARCH_DIST = 7;
const MINE_AVOID_DIST = 4.5;
const CLIFF_DROP_LIMIT = 4;
const AIRSTRIKE_BOMB_COUNT = 5;
const AIRSTRIKE_SPACING = 3.8;
const AIRSTRIKE_DROP_SPEED = -6;
const BAZOOKA_MAX_SIM_SECONDS = 4.5;
const AIRSTRIKE_MAX_SIM_SECONDS = 5.0;
const DAMAGE_FALLOFF_FACTOR = 0.85;
const MIN_EXPLOSION_DAMAGE = 5;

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

function getUnitFloorY(engine: MatchEngine, pos: Vec3): number {
  const footY = Math.floor(pos.y - UNIT_COLLISION_RADIUS - 0.1);
  const surfY = engine.grid.getSurfaceY(pos.x, pos.z);
  if (surfY < 0) return footY;
  return Math.min(surfY, footY);
}

function isTileDryAndSafe(
  engine: MatchEngine,
  x: number,
  z: number,
  referenceFloorY: number,
): boolean {
  if (x < 2 || x >= engine.grid.sizeX - 2 || z < 2 || z >= engine.grid.sizeZ - 2) {
    return false;
  }
  const surfaceY = engine.grid.getSurfaceY(x, z);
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

function hasCliffOrWaterNear(engine: MatchEngine, pos: Vec3, radius = 5): boolean {
  const refFloor = getUnitFloorY(engine, pos);
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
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

function isStepDirectionSafe(
  engine: MatchEngine,
  fromPos: Vec3,
  dirX: number,
  dirZ: number,
  checkMines: boolean,
): boolean {
  const len = Math.hypot(dirX, dirZ);
  if (len <= 1e-6) return true;
  const nx = dirX / len;
  const nz = dirZ / len;
  const refFloor = getUnitFloorY(engine, fromPos);

  for (const dist of [1.0, 2.0, 2.6]) {
    const px = fromPos.x + nx * dist;
    const pz = fromPos.z + nz * dist;
    if (!isTileDryAndSafe(engine, px, pz, refFloor)) {
      return false;
    }
    if (checkMines) {
      const sy = engine.grid.getSurfaceY(px, pz);
      const probePos: Vec3 = { x: px, y: sy + 1 + UNIT_COLLISION_RADIUS, z: pz };
      if (hasArmedMineNear(engine, probePos, MINE_AVOID_DIST)) {
        return false;
      }
    }
  }
  return true;
}

function isPathSafeForMove(engine: MatchEngine, fromPos: Vec3, toPos: Vec3): boolean {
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
    const surfY = engine.grid.getSurfaceY(px, pz);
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
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    let safeSteps = 0;
    let prevFloor = refFloor;
    for (let step = 1; step <= 7; step++) {
      const px = origin.x + dx * step;
      const pz = origin.z + dz * step;
      if (!isTileDryAndSafe(engine, px, pz, prevFloor)) break;
      const sy = engine.grid.getSurfaceY(px, pz);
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

function scoreExplosionImpact(
  engine: MatchEngine,
  active: UnitState,
  impactPos: Vec3,
  radius: number,
  maxDamage: number,
  ignoreSelf = false,
): { score: number; enemyDamage: number; selfOrAllyPenalty: number } {
  let enemyScore = 0;
  let selfOrAllyPenalty = 0;

  const damageRadius = getExplosionDamageRadius(radius);
  if (damageRadius <= 0) {
    return { score: 0, enemyDamage: 0, selfOrAllyPenalty: 0 };
  }

  for (const unit of engine.units) {
    if (!unit.alive) continue;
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

  return {
    score: enemyScore - selfOrAllyPenalty,
    enemyDamage: enemyScore,
    selfOrAllyPenalty,
  };
}

function pickNearestFuses(estFlight: number, count: number): number[] {
  const sorted = [...SAMPLE_FUSES].sort(
    (a, b) => Math.abs(a - estFlight) - Math.abs(b - estFlight),
  );
  return sorted.slice(0, count);
}

/**
 * Time-sliced CPU AI planner that evaluates tactical & ballistic firing solutions
 * across ~15–20 ticks (8 rollouts per tick), visibly aims & charges, handles
 * Shotgun Shot 2, collects safe nearby crates, and retreats safely from hazards.
 */
export class CpuPlanner {
  private stage: PlannerStage = 'IDLE';
  private plannedTurnKey = '';
  private topTargets: ScoredEnemy[] = [];
  private candidateQueue: Candidate[] = [];
  private queueCursor = 0;
  private thinkTicks = 0;
  private bestCandidate: Candidate | null = null;
  private bestScore = -Infinity;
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
  private rng: () => number = createRng('cpu-default');

  isThinking(): boolean {
    return this.stage === 'THINKING';
  }

  resetForTurn(engine: MatchEngine): void {
    this.topTargets = [];
    this.candidateQueue = [];
    this.queueCursor = 0;
    this.thinkTicks = 0;
    this.bestCandidate = null;
    this.bestScore = -Infinity;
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
    this.topTargets = this.scoreEnemies(engine, active);
    this.candidateQueue = [];
    this.queueCursor = 0;
    this.thinkTicks = 0;
    this.bestCandidate = null;
    this.bestScore = -Infinity;
    this.chosenPlan = null;

    if (this.topTargets.length === 0) {
      const anyEnemyAlive = engine.units.some(
        (u) => u.alive && u.teamIndex !== active.teamIndex,
      );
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

    this.candidateQueue = this.buildCandidateQueue(engine, active, this.topTargets);
    this.stage = 'THINKING';
  }

  tick(engine: MatchEngine): CpuCommand {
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

    // Auto-initialize if a new turn started without explicit resetForTurn
    const turnKey = `${engine.turnCount}:${engine.activeUnitId ?? ''}`;
    if (this.stage === 'IDLE' || this.plannedTurnKey !== turnKey) {
      this.resetForTurn(engine);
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

  private scoreEnemies(engine: MatchEngine, active: UnitState): ScoredEnemy[] {
    const scored: ScoredEnemy[] = [];

    for (const enemy of engine.units) {
      if (!enemy.alive || enemy.teamIndex === active.teamIndex) continue;
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, enemy)) {
        continue;
      }

      let priority = 50 + (150 - enemy.hp) * 0.4;

      if (hasCliffOrWaterNear(engine, enemy.pos, 5)) {
        priority += 25;
      }

      for (const other of engine.units) {
        if (!other.alive || other.id === enemy.id) continue;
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
  ): Candidate[] {
    const team = engine.teams[active.teamIndex];
    const tactical: Candidate[] = [];
    const specialBallistic: Candidate[] = [];
    const ballistic: Candidate[] = [];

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
        AIM_PITCH_MIN,
        AIM_PITCH_MAX,
      );

      // 1. Point-blank: Baseball Bat & Dynamite
      if (dist < POINT_BLANK_DIST) {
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

        if (team && team.ammo.dynamite > 0 && hasSafeRetreatPath(engine, active.pos)) {
          const dynImpact = scoreExplosionImpact(
            engine,
            active,
            active.pos,
            WEAPONS.dynamite.blastRadius,
            WEAPONS.dynamite.maxDamage,
            true,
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

      // 2. Clear line-of-sight: Shotgun & Sniper Rifle
      let hasClearLos = false;
      if (dist < SHOTGUN_LOS_DIST && dist > 0.2) {
        const shotgunCand = this.evaluateShotgunCandidate(engine, active, enemy);
        if (shotgunCand) {
          hasClearLos = true;
          tactical.push(shotgunCand);
        }
      }

      if (team && team.ammo.sniper > 0 && dist >= SNIPER_MIN_DIST && dist <= SNIPER_MAX_DIST) {
        const sniperCand = this.evaluateSniperCandidate(engine, active, enemy);
        if (sniperCand) {
          hasClearLos = true;
          tactical.push(sniperCand);
        }
      }

      // 3. Covered target with clear sky: Homing Missile
      if (
        team &&
        team.ammo.homing > 0 &&
        !hasClearLos &&
        !hasRoofOverhead(engine.grid, active.pos) &&
        !hasRoofOverhead(engine.grid, enemy.pos)
      ) {
        const homingImpact = scoreExplosionImpact(
          engine,
          active,
          enemy.pos,
          WEAPONS.homing.blastRadius,
          WEAPONS.homing.maxDamage,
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

      // 4. Covered or clustered: Airstrike
      if (team && team.ammo.airstrike > 0) {
        const nearbyEnemy = engine.units.find(
          (u) =>
            u.alive &&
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

      // 7. Ballistic candidates: Bazooka (with wind lead)
      const bazDef = WEAPONS.bazooka;
      for (const pitchDeg of SAMPLE_PITCHES_DEG) {
        const pitchRad = pitchDeg * DEG_TO_RAD;
        const cosP = Math.max(0.2, Math.cos(pitchRad));
        for (const power of SAMPLE_POWERS) {
          const speed = bazDef.minSpeed + (bazDef.maxSpeed - bazDef.minSpeed) * power;
          const estFlight = clamp(horizDist / (speed * cosP), 0.15, 3.8);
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

      // 8. Ballistic candidates: Grenade (no wind, bounces, fuses 2/3/4s)
      if (ti < 2) {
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

    return tactical.concat(specialBallistic, ballistic).slice(0, MAX_CANDIDATES);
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
    if (aimPitch < AIM_PITCH_MIN || aimPitch > AIM_PITCH_MAX) return null;

    const voxelHit = raycastVoxels(engine.grid, origin, dir, SHOTGUN_LOS_DIST);
    const unitHit = raycastUnits(engine.units, origin, dir, SHOTGUN_LOS_DIST, active.id);
    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

    if (
      !hitUnitFirst ||
      !unitHit ||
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
    if (aimPitch < AIM_PITCH_MIN || aimPitch > AIM_PITCH_MAX) return null;

    const voxelHit = raycastVoxels(engine.grid, origin, dir, SNIPER_RANGE);
    const unitHit = raycastUnits(engine.units, origin, dir, SNIPER_RANGE, active.id);
    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

    if (
      !hitUnitFirst ||
      !unitHit ||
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
        const impact = scoreExplosionImpact(engine, active, impactPos, def.blastRadius, def.maxDamage);
        totalEnemyScore += impact.enemyDamage;
        totalPenalty += impact.selfOrAllyPenalty;
      }
    }

    // Weight friendly-fire penalty heavily and conserve limited airstrike ammo
    const net = totalEnemyScore * 0.75 - totalPenalty * 1.3 - 8;
    return totalEnemyScore > 0 && net >= 20 ? net : -Infinity;
  }

  private simulateBallisticCandidate(
    engine: MatchEngine,
    active: UnitState,
    cand: Candidate,
  ): number {
    const impact = this.rolloutProjectileImpact(engine, active, cand);
    if (!impact) return -Infinity;

    if (cand.weaponId === 'cluster') {
      const spread = scoreExplosionImpact(engine, active, impact, 5.5, 44);
      const selfDanger = scoreExplosionImpact(engine, active, impact, 6.5, 35);
      const penalty = Math.max(spread.selfOrAllyPenalty, selfDanger.selfOrAllyPenalty);
      const net = spread.enemyDamage - penalty - 4;
      return spread.enemyDamage > 0 ? net : -Infinity;
    }

    if (cand.weaponId === 'mortar') {
      const def = WEAPONS.mortar;
      const scored = scoreExplosionImpact(engine, active, impact, def.blastRadius, def.maxDamage);
      const shrapnelDanger = scoreExplosionImpact(engine, active, impact, 6.0, 28);
      const penalty = Math.max(scored.selfOrAllyPenalty, shrapnelDanger.selfOrAllyPenalty);
      if (scored.enemyDamage <= 0) {
        if (shrapnelDanger.enemyDamage <= 0) return -Infinity;
        const spreadNet = shrapnelDanger.enemyDamage * 0.65 - penalty - 4;
        return spreadNet > 0 ? spreadNet : -Infinity;
      }
      return scored.enemyDamage + MORTAR_SHRAPNEL_BONUS - penalty - 13;
    }

    if (cand.weaponId === 'banana') {
      const spread = scoreExplosionImpact(engine, active, impact, 6.5, 75);
      const selfDanger = scoreExplosionImpact(engine, active, impact, 8.0, 50);
      const penalty = Math.max(spread.selfOrAllyPenalty, selfDanger.selfOrAllyPenalty);
      const net = spread.enemyDamage - penalty - 6;
      return spread.enemyDamage > 0 ? net : -Infinity;
    }

    if (cand.weaponId === 'holy_grenade') {
      const def = WEAPONS.holy_grenade;
      const scored = scoreExplosionImpact(engine, active, impact, def.blastRadius, def.maxDamage);
      return scored.enemyDamage > 0 ? scored.score - 6 : -Infinity;
    }

    const def = WEAPONS[cand.weaponId];
    const scored = scoreExplosionImpact(engine, active, impact, def.blastRadius, def.maxDamage);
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
      : cand.weaponId === 'mortar'
        ? MORTAR_MAX_SIM_SECONDS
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
      windFactor: def.windFactor,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
    };

    const maxSteps = Math.ceil(fuse / FIXED_DT) + 2;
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

    const endIdx = Math.min(this.candidateQueue.length, this.queueCursor + ROLLOUTS_PER_TICK);
    for (let i = this.queueCursor; i < endIdx; i++) {
      const cand = this.candidateQueue[i];
      const score = this.evaluateCandidate(engine, active, cand);
      if (score > this.bestScore) {
        this.bestScore = score;
        this.bestCandidate = cand;
      }
    }
    this.queueCursor = endIdx;

    const done =
      this.queueCursor >= this.candidateQueue.length || this.thinkTicks >= MAX_THINK_TICKS;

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

    if (!selected) {
      selected = this.buildSafeFallbackBazooka(engine, active);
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
      selected.weaponId === 'sniper' ? 0.2 : selected.weaponId === 'shotgun' ? 0.35 : 1.0;
    const yawJitter = (this.rng() * 2 - 1) * jitter.angleRad * angleJitterScale;
    const pitchJitter = (this.rng() * 2 - 1) * jitter.angleRad * angleJitterScale;
    const powerJitter = (this.rng() * 2 - 1) * jitter.power;

    let aimYaw = wrapAngle(selected.aimYaw + yawJitter);
    let aimPitch = clamp(selected.aimPitch + pitchJitter, AIM_PITCH_MIN, AIM_PITCH_MAX);
    const power = clamp(selected.power + powerJitter, 0.12, 0.98);

    // Prevent hitscan jitter from accidentally clipping the hilltop lip directly in front of the CPU
    if (selected.weaponId === 'shotgun' || selected.weaponId === 'sniper') {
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
      skip: false,
    };

    // Check if an uncollected crate is within 7 voxels along a safe path
    const canMoveForCrate =
      this.allowCrateMove &&
      this.chosenPlan.weaponId !== 'bat' &&
      this.chosenPlan.weaponId !== 'dynamite';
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

    this.enterAimingStage(AIM_MIN_TICKS, AIM_MAX_TICKS);
  }

  private buildSafeFallbackBazooka(engine: MatchEngine, active: UnitState): Candidate | null {
    const topEnemy = this.topTargets[0]?.unit;
    if (!topEnemy || !topEnemy.alive) return null;

    const dx = topEnemy.pos.x - active.pos.x;
    const dz = topEnemy.pos.z - active.pos.z;
    const horizDist = Math.hypot(dx, dz);
    const bazDef = WEAPONS.bazooka;

    let bestFallback: Candidate | null = null;
    let bestDistToEnemy = Infinity;

    for (const pitchDeg of [45, 60, 72, 30, 78]) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of [0.65, 0.85, 0.45, 0.95]) {
        const speed = bazDef.minSpeed + (bazDef.maxSpeed - bazDef.minSpeed) * power;
        const estFlight = clamp(horizDist / (speed * cosP), 0.2, 3.8);
        const compX = topEnemy.pos.x - 0.5 * engine.wind.x * estFlight * estFlight;
        const compZ = topEnemy.pos.z - 0.5 * engine.wind.z * estFlight * estFlight;
        const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

        const cand: Candidate = {
          weaponId: 'bazooka',
          targetUnitId: topEnemy.id,
          aimYaw: yaw,
          aimPitch: pitchRad,
          power,
          fuseSeconds: 0,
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
          bazDef.blastRadius,
          bazDef.maxDamage,
        );
        if (evalImpact.selfOrAllyPenalty > 0) {
          continue;
        }

        const distToTarget = distance3(impact, topEnemy.pos);
        if (distToTarget < bestDistToEnemy) {
          bestDistToEnemy = distToTarget;
          bestFallback = cand;
        }
      }
    }

    return bestFallback;
  }

  private buildFogScoutPlan(engine: MatchEngine, active: UnitState): ChosenPlan | null {
    // 1. Prefer remembered last-known enemy positions if any were spotted earlier
    const remembered = engine.fog.getLastKnownEnemyPositions(active.teamIndex, engine.units);
    let scoutTarget: Vec3 | null = null;
    if (remembered.length > 0) {
      let bestDist = Infinity;
      for (const mem of remembered) {
        const d = distance3(active.pos, mem.pos);
        if (d < bestDist) {
          bestDist = d;
          scoutTarget = mem.pos;
        }
      }
    }

    // 2. Otherwise probe the best unexplored dry landmass cell in mid/long range
    if (!scoutTarget) {
      let bestScore = -Infinity;
      for (let z = 12; z < engine.grid.sizeZ - 12; z += 8) {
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
            scoutTarget = { x: x + 0.5, y: sy + 1.5, z: z + 0.5 };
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
      if (horizSpeed <= 0.5 || this.brakeTicks >= 10) {
        this.finishMoving(engine, active);
      }
      return makeIdleCommand();
    }

    this.moveTicks++;

    const crateStillExists =
      this.moveCrateId !== null && engine.crates.some((c) => c.id === this.moveCrateId);

    if (!this.moveTarget || !crateStillExists || this.moveTicks > MAX_MOVE_TICKS) {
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
    if (!isStepDirectionSafe(engine, active.pos, dirX, dirZ, true)) {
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

    if (movedDist > 0.5) {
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
      if (this.chosenPlan.weaponId === 'homing' && this.chosenPlan.homingTarget) {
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

    this.aimTicks++;

    const targetYaw = this.chosenPlan.aimYaw;
    const targetPitch = clamp(this.chosenPlan.aimPitch, AIM_PITCH_MIN, AIM_PITCH_MAX);
    const yawDiff = wrapAngle(targetYaw - active.aimYaw);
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

    if (weaponId === 'airstrike') {
      if (engine.selectedWeapon !== 'airstrike') {
        engine.selectWeapon('airstrike');
      }
      const target = this.chosenPlan.airstrikeTarget ?? { ...active.pos };
      const sweepYaw = this.chosenPlan.airstrikeSweepYaw ?? 0;
      return {
        ...makeIdleCommand(),
        triggerAirstrike: {
          target: { ...target },
          sweepYaw,
        },
      };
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

    // Instant / pulse weapons: shotgun, dynamite, mine, bat
    if (!this.firePulseSent) {
      this.firePulseSent = true;
      return { ...makeIdleCommand(), fireHeld: true };
    }

    // If still in ACTING on the tick after a pulse (e.g. prevFireHeld was true), release to allow clean re-trigger
    this.firePulseSent = false;
    return { ...makeIdleCommand(), fireHeld: false };
  }

  private prepareShotgunSecondShot(engine: MatchEngine, active: UnitState): void {
    this.shotgunSecondShotPrepared = true;
    const enemies = this.scoreEnemies(engine, active);
    if (enemies.length === 0) {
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

    // Prefer an enemy with clear shotgun LOS, otherwise aim at top priority alive enemy
    let chosen: Candidate | null = null;
    for (const entry of enemies) {
      const cand = this.evaluateShotgunCandidate(engine, active, entry.unit);
      if (cand) {
        chosen = cand;
        break;
      }
    }

    const target = chosen
      ? engine.units.find((u) => u.id === chosen.targetUnitId) ?? enemies[0].unit
      : enemies[0].unit;

    const originY = active.pos.y + 0.25;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - originY;
    const dz = target.pos.z - active.pos.z;
    const horiz = Math.hypot(dx, dz);

    const baseYaw = chosen ? chosen.aimYaw : Math.atan2(dx, dz);
    const basePitch = chosen
      ? chosen.aimPitch
      : clamp(Math.atan2(dy, Math.max(0.05, horiz)), AIM_PITCH_MIN, AIM_PITCH_MAX);

    const difficulty: CpuDifficulty =
      engine.teams[active.teamIndex]?.cpuDifficulty ?? 'normal';
    const jitter = DIFFICULTY_JITTER[difficulty];

    this.chosenPlan = {
      weaponId: 'shotgun',
      targetUnitId: target.id,
      aimYaw: wrapAngle(baseYaw + (this.rng() * 2 - 1) * jitter.angleRad),
      aimPitch: clamp(
        basePitch + (this.rng() * 2 - 1) * jitter.angleRad,
        AIM_PITCH_MIN,
        AIM_PITCH_MAX,
      ),
      power: 0,
      fuseSeconds: 0,
      skip: false,
    };

    this.enterAimingStage(SHOTGUN_SECOND_AIM_MIN_TICKS, SHOTGUN_SECOND_AIM_MAX_TICKS);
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

    const refFloor = getUnitFloorY(engine, active.pos);
    let bestDir: { x: number; z: number } | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < 16; i++) {
      const angle = (i * Math.PI * 2) / 16;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);

      // Must have dry ground (surfaceY >= waterLevel + 1) and no sheer drop (> 4) at 1..2.6 voxels ahead
      if (!isStepDirectionSafe(engine, active.pos, dx, dz, false)) {
        continue;
      }

      const probeX = active.pos.x + dx * 2.5;
      const probeZ = active.pos.z + dz * 2.5;
      const probeSurf = engine.grid.getSurfaceY(probeX, probeZ);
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
      const nearSurf = engine.grid.getSurfaceY(active.pos.x + dx * 1.2, active.pos.z + dz * 1.2);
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
