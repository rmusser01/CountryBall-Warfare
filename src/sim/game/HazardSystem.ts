import {
  VoxelMaterial,
  type FireEmberState,
  type GasCloudState,
  type MineState,
  type UnitState,
  type Vec3,
} from './Types';
import { isOutOfBoard } from '../physics/PhysicsStepper';
import type { VoxelGrid } from '../voxel/VoxelGrid';

export type Rng = () => number;

export const MAX_ACTIVE_FIRE_EMBERS = 36;
export const FIRE_EMBER_LIFETIME = 3.0;
export const FIRE_EMBER_GRAVITY = 28;
export const FIRE_EMBER_BURN_RADIUS = 1.65;
export const FIRE_EMBER_BURN_DAMAGE = 4;
export const FIRE_EMBER_BURN_COOLDOWN = 0.35;
export const FIRE_EMBER_SLIDE_KNOCKBACK = 6.5;
export const GAS_CLOUD_RADIUS = 5.5;
export const GAS_CLOUD_LIFETIME = 3.2;
export const POISON_TICK_DAMAGE = 5;
export const FIRE_MINE_TRIGGER_RADIUS = 1.2;

const EMBER_WIND_FACTOR = 0.25;
const EMBER_WATER_MARGIN = 0.15;
const EMBER_GROUND_SLIDE_DAMP = 3.5;
const EMBER_LAND_SLIDE_RETENTION = 0.65;
const EMBER_MAX_SUBSTEP_DIST = 0.35;
const EMBER_SURFACE_CLEARANCE = 0.1;
const EMBER_GROUND_PROBE = 0.2;
const EMBER_BURN_UPWARD_IMPULSE = 4.0;
const EMBER_LIFETIME_JITTER = 0.35;
const GAS_WIND_DRIFT_FACTOR = 0.12;
const POISON_HURT_TIMER = 0.6;

export interface HazardStepCallbacks {
  onFireDamage: (unit: UnitState, amount: number, emberPos: Vec3, ownerTeamIndex: number) => void;
  onGasPoison: (unit: UnitState, amount: number, cloudPos: Vec3, ownerTeamIndex: number) => void;
  onMineTriggered: (mine: MineState) => void;
}

function isScorchableMaterial(mat: VoxelMaterial): boolean {
  return (
    mat === VoxelMaterial.GRASS ||
    mat === VoxelMaterial.DIRT ||
    mat === VoxelMaterial.SAND ||
    mat === VoxelMaterial.SNOW
  );
}

/**
 * Pure-TS deterministic simulation module for persistent Wave 1 environmental hazards:
 * burning fire embers (Molotov / Napalm Strike) and lingering mustard gas clouds.
 */
export class HazardSystem {
  readonly fireEmbers: FireEmberState[] = [];
  readonly gasClouds: GasCloudState[] = [];

  private nextIdCounter = 1;
  private readonly unitBurnCooldowns = new Map<string, number>();

  /**
   * Spawn a radial burst of burning fire embers, enforcing `MAX_ACTIVE_FIRE_EMBERS` via FIFO eviction.
   */
  spawnFireBurst(center: Vec3, count: number, ownerTeamIndex: number, rng: Rng): void {
    const safeCount = Math.max(0, Math.floor(count));
    for (let i = 0; i < safeCount; i++) {
      while (this.fireEmbers.length >= MAX_ACTIVE_FIRE_EMBERS) {
        this.fireEmbers.shift();
      }

      const baseAngle = (i / Math.max(1, safeCount)) * Math.PI * 2;
      const angle = baseAngle + (rng() - 0.5) * 0.65;
      const horizSpeed = 4 + rng() * 7; // 4..11 v/s
      const vertSpeed = 4 + rng() * 5; // 4..9 v/s
      const life = FIRE_EMBER_LIFETIME + (rng() * 2 - 1) * EMBER_LIFETIME_JITTER; // 3.0 ± 0.35s

      this.fireEmbers.push({
        id: `ember_${this.nextIdCounter++}`,
        ownerTeamIndex,
        pos: { x: center.x, y: center.y, z: center.z },
        vel: {
          x: Math.cos(angle) * horizSpeed,
          y: vertSpeed,
          z: Math.sin(angle) * horizSpeed,
        },
        life,
        maxLife: life,
        grounded: false,
        lastScorchedKey: null,
        burnCooldowns: {},
      });
    }
  }

  /**
   * Spawn a lingering mustard gas cloud centered at `center`.
   */
  spawnGasCloud(center: Vec3, ownerTeamIndex: number): void {
    this.gasClouds.push({
      id: `gas_${this.nextIdCounter++}`,
      ownerTeamIndex,
      pos: { x: center.x, y: center.y, z: center.z },
      radius: GAS_CLOUD_RADIUS,
      life: GAS_CLOUD_LIFETIME,
      maxLife: GAS_CLOUD_LIFETIME,
      affectedUnitIds: [],
    });
  }

  /**
   * Advance all active fire embers and gas clouds by `dt`.
   */
  step(
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    mines: readonly MineState[],
    waterLevel: number,
    wind: { x: number; z: number },
    callbacks: HazardStepCallbacks,
  ): void {
    this.stepFireEmbers(dt, grid, units, mines, waterLevel, wind, callbacks);
    this.stepGasClouds(dt, units, wind, callbacks);
  }

  /**
   * Apply end-of-turn poison ticks (-5 HP, strictly floored at 1 HP) to all alive poisoned units.
   */
  applyTurnEndPoisonTicks(
    units: readonly UnitState[],
    onPoisonTick: (unit: UnitState, damage: number) => void,
  ): void {
    for (const unit of units) {
      if (!unit.alive || unit.frozen || !unit.poisoned) continue;
      const dmg = Math.min(POISON_TICK_DAMAGE, Math.max(0, unit.hp - 1));
      if (dmg > 0) {
        unit.hp -= dmg;
        unit.hurtTimer = POISON_HURT_TIMER;
        onPoisonTick(unit, dmg);
      }
    }
  }

  hasActiveHazards(): boolean {
    return this.fireEmbers.length > 0 || this.gasClouds.length > 0;
  }

  getFocusCentroid(): Vec3 | null {
    const total = this.fireEmbers.length + this.gasClouds.length;
    if (total === 0) return null;

    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const ember of this.fireEmbers) {
      sx += ember.pos.x;
      sy += ember.pos.y;
      sz += ember.pos.z;
    }
    for (const cloud of this.gasClouds) {
      sx += cloud.pos.x;
      sy += cloud.pos.y;
      sz += cloud.pos.z;
    }
    return { x: sx / total, y: sy / total, z: sz / total };
  }

  clear(): void {
    this.fireEmbers.length = 0;
    this.gasClouds.length = 0;
    this.unitBurnCooldowns.clear();
    this.nextIdCounter = 1;
  }

  private stepFireEmbers(
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    mines: readonly MineState[],
    waterLevel: number,
    wind: { x: number; z: number },
    callbacks: HazardStepCallbacks,
  ): void {
    // Decrement shared per-unit burn cooldowns once per step so overlapping embers cannot stack
    for (const [unitId, cooldown] of this.unitBurnCooldowns) {
      const remaining = cooldown - dt;
      if (remaining <= 0) {
        this.unitBurnCooldowns.delete(unitId);
      } else {
        this.unitBurnCooldowns.set(unitId, remaining);
      }
    }

    let writeIdx = 0;

    for (let i = 0; i < this.fireEmbers.length; i++) {
      const ember = this.fireEmbers[i];
      ember.life -= dt;
      if (ember.life <= 0) {
        continue;
      }

      if (ember.pos.y <= waterLevel + EMBER_WATER_MARGIN || isOutOfBoard(ember.pos, grid)) {
        continue;
      }

      if (ember.grounded) {
        // Re-check ground support in case terrain was carved or ember slid off a ledge
        if (!grid.isSolid(ember.pos.x, ember.pos.y - EMBER_GROUND_PROBE, ember.pos.z)) {
          ember.grounded = false;
        }
      }

      let extinguished = false;

      if (ember.grounded) {
        const damp = Math.exp(-EMBER_GROUND_SLIDE_DAMP * dt);
        ember.vel.x *= damp;
        ember.vel.z *= damp;
        ember.vel.y = 0;

        const nextX = ember.pos.x + ember.vel.x * dt;
        if (!grid.isSolid(nextX, ember.pos.y, ember.pos.z)) {
          ember.pos.x = nextX;
        } else {
          ember.vel.x = 0;
        }

        const nextZ = ember.pos.z + ember.vel.z * dt;
        if (!grid.isSolid(ember.pos.x, ember.pos.y, nextZ)) {
          ember.pos.z = nextZ;
        } else {
          ember.vel.z = 0;
        }

        if (!grid.isSolid(ember.pos.x, ember.pos.y - EMBER_GROUND_PROBE, ember.pos.z)) {
          ember.grounded = false;
        }

        if (ember.pos.y <= waterLevel + EMBER_WATER_MARGIN || isOutOfBoard(ember.pos, grid)) {
          extinguished = true;
        }
      } else {
        ember.vel.y -= FIRE_EMBER_GRAVITY * dt;
        ember.vel.x += wind.x * EMBER_WIND_FACTOR * dt;
        ember.vel.z += wind.z * EMBER_WIND_FACTOR * dt;

        const speed = Math.hypot(ember.vel.x, ember.vel.y, ember.vel.z);
        const steps = Math.max(1, Math.ceil((speed * dt) / EMBER_MAX_SUBSTEP_DIST));
        const subDt = dt / steps;

        for (let s = 0; s < steps; s++) {
          const nextX = ember.pos.x + ember.vel.x * subDt;
          if (!grid.isSolid(nextX, ember.pos.y, ember.pos.z)) {
            ember.pos.x = nextX;
          } else {
            ember.vel.x *= -0.25;
          }

          const nextZ = ember.pos.z + ember.vel.z * subDt;
          if (!grid.isSolid(ember.pos.x, ember.pos.y, nextZ)) {
            ember.pos.z = nextZ;
          } else {
            ember.vel.z *= -0.25;
          }

          const nextY = ember.pos.y + ember.vel.y * subDt;
          if (ember.vel.y <= 0 && grid.isSolid(ember.pos.x, nextY - EMBER_SURFACE_CLEARANCE, ember.pos.z)) {
            ember.pos.y = Math.floor(nextY - EMBER_SURFACE_CLEARANCE) + 1 + EMBER_SURFACE_CLEARANCE;
            ember.vel.y = 0;
            ember.vel.x *= EMBER_LAND_SLIDE_RETENTION;
            ember.vel.z *= EMBER_LAND_SLIDE_RETENTION;
            ember.grounded = true;
            break;
          } else if (ember.vel.y > 0 && grid.isSolid(ember.pos.x, nextY + EMBER_SURFACE_CLEARANCE, ember.pos.z)) {
            ember.vel.y = 0;
          } else {
            ember.pos.y = nextY;
          }

          if (ember.pos.y <= waterLevel + EMBER_WATER_MARGIN || isOutOfBoard(ember.pos, grid)) {
            extinguished = true;
            break;
          }
        }
      }

      if (extinguished) {
        continue;
      }

      // Single scorch per distinct (ix, iz) surface cell directly beneath a grounded ember
      if (ember.grounded) {
        const ix = Math.floor(ember.pos.x);
        const iy = Math.floor(ember.pos.y - EMBER_GROUND_PROBE);
        const iz = Math.floor(ember.pos.z);
        const cellKey = `${ix},${iz}`;
        if (ember.lastScorchedKey !== cellKey) {
          ember.lastScorchedKey = cellKey;
          const mat = grid.get(ix, iy, iz);
          if (isScorchableMaterial(mat)) {
            grid.set(ix, iy, iz, VoxelMaterial.CHARRED);
          }
        }
      }

      // Burn nearby alive units (cooldown enforced per unit across all active embers)
      for (const unit of units) {
        if (!unit.alive || unit.frozen) continue;
        if ((this.unitBurnCooldowns.get(unit.id) ?? 0) > 0) continue;

        const dx = unit.pos.x - ember.pos.x;
        const dy = unit.pos.y - ember.pos.y;
        const dz = unit.pos.z - ember.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > FIRE_EMBER_BURN_RADIUS) continue;

        this.unitBurnCooldowns.set(unit.id, FIRE_EMBER_BURN_COOLDOWN);
        ember.burnCooldowns[unit.id] = FIRE_EMBER_BURN_COOLDOWN;

        const hDist = Math.hypot(dx, dz);
        let nx = 1;
        let nz = 0;
        if (hDist > 1e-4) {
          nx = dx / hDist;
          nz = dz / hDist;
        } else {
          const emberSpeedH = Math.hypot(ember.vel.x, ember.vel.z);
          if (emberSpeedH > 1e-4) {
            nx = ember.vel.x / emberSpeedH;
            nz = ember.vel.z / emberSpeedH;
          }
        }

        unit.vel.x += nx * FIRE_EMBER_SLIDE_KNOCKBACK;
        unit.vel.z += nz * FIRE_EMBER_SLIDE_KNOCKBACK;
        unit.vel.y += EMBER_BURN_UPWARD_IMPULSE;
        unit.grounded = false;
        unit.settled = false;
        unit.sleepTimer = 0;
        unit.fallStartY = unit.pos.y;

        callbacks.onFireDamage(unit, FIRE_EMBER_BURN_DAMAGE, { ...ember.pos }, ember.ownerTeamIndex);
      }

      // Trigger armed, untriggered mines within radius
      for (const mine of mines) {
        if (!mine.armed || mine.triggered) continue;
        const dist = Math.hypot(
          mine.pos.x - ember.pos.x,
          mine.pos.y - ember.pos.y,
          mine.pos.z - ember.pos.z,
        );
        if (dist <= FIRE_MINE_TRIGGER_RADIUS) {
          mine.triggered = true;
          callbacks.onMineTriggered(mine);
        }
      }

      this.fireEmbers[writeIdx++] = ember;
    }

    this.fireEmbers.length = writeIdx;
  }

  private stepGasClouds(
    dt: number,
    units: readonly UnitState[],
    wind: { x: number; z: number },
    callbacks: HazardStepCallbacks,
  ): void {
    let writeIdx = 0;

    for (let i = 0; i < this.gasClouds.length; i++) {
      const cloud = this.gasClouds[i];
      cloud.life -= dt;
      if (cloud.life <= 0) {
        continue;
      }

      cloud.pos.x += wind.x * GAS_WIND_DRIFT_FACTOR * dt;
      cloud.pos.z += wind.z * GAS_WIND_DRIFT_FACTOR * dt;

      for (const unit of units) {
        if (!unit.alive || unit.frozen) continue;
        const dist = Math.hypot(
          unit.pos.x - cloud.pos.x,
          unit.pos.y - cloud.pos.y,
          unit.pos.z - cloud.pos.z,
        );
        if (dist <= cloud.radius && !cloud.affectedUnitIds.includes(unit.id)) {
          cloud.affectedUnitIds.push(unit.id);
          unit.poisoned = true;
          const dmg = Math.min(POISON_TICK_DAMAGE, Math.max(0, unit.hp - 1));
          callbacks.onGasPoison(unit, dmg, { ...cloud.pos }, cloud.ownerTeamIndex);
        }
      }

      this.gasClouds[writeIdx++] = cloud;
    }

    this.gasClouds.length = writeIdx;
  }
}
