import type { DisasterKind, DisasterState, SimEvent, UnitState, Vec3 } from './Types';
import { getExplosionDamageRadius } from '../physics/Explosion';
import { applyKnockback } from '../physics/PhysicsStepper';
import { distanceToUnitCapsule, raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import { findSpawnPoints } from '../voxel/SpawnValidator';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { planarDir } from '../voxel/StripPlane';
import type { Rng } from '../voxel/Prng';

// Marble Obelisk
export const OBELISK_FALL_SPEED = 30;
export const OBELISK_REBOUND_VY = 14;
export const OBELISK_MAX_SLAMS = 6;
export const OBELISK_CAP = 95;
export const OBELISK_RADIUS = 6.0;
export const OBELISK_DAMAGE = 75;
export const OBELISK_KNOCKBACK = 30;
export const OBELISK_GRAVITY = 32;
export const OBELISK_CONTACT_RADIUS = 1.5;
export const OBELISK_DANGER_RADIUS = 8;

// Tectonic Tremor
export const EARTHQUAKE_DURATION = 3.0;
export const EARTHQUAKE_TICK = 0.15;
export const EARTHQUAKE_JOLT_MIN = 5;
export const EARTHQUAKE_JOLT_MAX = 9;
export const EARTHQUAKE_JOLT_VY = 3.5;

// Meteor Barrage
export const METEOR_INTERVAL = 0.24;
export const METEOR_SPEED = 38;
export const METEOR_COUNTS = { small: 10, medium: 13, large: 16 } as const;
export const METEOR_BACK_OFFSET = 26;
export const METEOR_SPAWN_HEIGHT = 18;
export const METEOR_FILL_ATTEMPTS = 64;

// Orbital Laser
export const LASER_LOCK = 1.1;
export const LASER_BEAM = 2.0;
export const LASER_STEP = 0.12;
export const LASER_STEP_DROP = 2;
export const LASER_RADIUS = 3.6;
export const LASER_BURN = 12;
export const LASER_BURN_COOLDOWN = 0.3;
export const LASER_CAP = 85;
export const LASER_KNOCKBACK = 14;
export const LASER_DANGER_RADIUS = 8;

// 500KG Bomb
export const BOMB_BEACON = 0.45;
export const BOMB_DIVE_ANGLE = (70 * Math.PI) / 180;
export const BOMB_SPEED = 55;
export const BOMB_EMBED = 0.75;
export const BOMB_DANGER_RADIUS = 14;
export const BOMB_RADIUS = 10.0;
export const BOMB_DAMAGE = 100;
export const BOMB_KNOCKBACK = 48;
export const BOMB_START_ABOVE = 20;

const EPS = 1e-9;
const FOCUS_HEIGHT_ABOVE_WATER = 12;
const FALL_OUT_Y = -2;
const OBELISK_FOOTPRINT: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export interface DisasterCallbacks {
  /** Detonate an explosion (engine applies the damage multiplier); `remainingDamage` holds post-multiplier caps. */
  explode(
    pos: Vec3,
    radius: number,
    maxDamage: number,
    knockback: number,
    ownerTeamIndex: number,
    source: string,
    remainingDamage?: Record<string, number>,
  ): void;
  /** Apply direct damage; `amount` is the base (pre-multiplier) value. */
  directDamage(unit: UnitState, amount: number, ownerTeamIndex: number, source: string): void;
  spawnMeteor(origin: Vec3, vel: Vec3, ownerId: string): void;
  emit(ev: SimEvent): void;
  /** Optional predicate preventing explosion/beam carving of protected voxels (e.g. Keep core plinth). */
  isProtectedVoxel?: (x: number, y: number, z: number) => boolean;
  /** Optional hook notified right after an Orbital Laser disc carve so structures take damage & reconcile. */
  onLaserCarve?: (pos: Vec3, radius: number, damage: number, ownerTeamIndex: number) => void;
}

export interface DisasterDangerZone {
  pos: Vec3;
  radius: number;
  /** When true, only horizontal (x/z) distance counts (laser column). */
  horizontal?: boolean;
}

function mapSizeMeteorCount(grid: VoxelGrid): number {
  if (grid.sizeX <= 128) return METEOR_COUNTS.small;
  if (grid.sizeX <= 192) return METEOR_COUNTS.medium;
  return METEOR_COUNTS.large;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function aimVelocity(from: Vec3, to: Vec3, speed: number): Vec3 {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (len <= 1e-9) return { x: 0, y: -speed, z: 0 };
  return { x: (dx / len) * speed, y: (dy / len) * speed, z: (dz / len) * speed };
}

/**
 * Pure-TS deterministic simulation of Wave 4 multi-stage super-weapon disasters:
 * Marble Obelisk, Tectonic Tremor, Meteor Barrage, Orbital Laser and 500KG Bomb.
 * Damage, meteors and events are routed through `DisasterCallbacks` so MatchEngine
 * keeps single ownership of damage accounting, fog reveals and projectile physics.
 */
export class DisasterSystem {
  readonly disasters: DisasterState[] = [];
  private nextId = 1;

  /**
   * Begin a disaster. `DISASTER_WARNING` is emitted by the caller (MatchEngine), since
   * `start` has no callbacks. Only `meteor_barrage` consumes RNG here.
   */
  start(
    kind: DisasterKind,
    owner: UnitState,
    target: Vec3,
    grid: VoxelGrid,
    waterLevel: number,
    rng: Rng,
  ): DisasterState {
    const d: DisasterState = {
      id: `disaster_${this.nextId++}`,
      kind,
      ownerId: owner.id,
      ownerTeamIndex: owner.teamIndex,
      phase: 'done',
      timer: 0,
      age: 0,
      target: { ...target },
      pos: { ...target },
      vel: { x: 0, y: 0, z: 0 },
      slamsLeft: 0,
      tickTimer: 0,
      meteorsLeft: 0,
      meteorTargets: [],
      remainingCap: {},
      burnCooldowns: {},
      carveFloorY: 0,
    };

    switch (kind) {
      case 'obelisk':
        d.phase = 'falling';
        d.pos = { x: target.x, y: grid.sizeY - 2, z: target.z };
        d.vel = { x: 0, y: -OBELISK_FALL_SPEED, z: 0 };
        d.slamsLeft = OBELISK_MAX_SLAMS;
        break;
      case 'earthquake':
        d.phase = 'quake';
        d.timer = EARTHQUAKE_DURATION;
        break;
      case 'meteor_barrage': {
        d.phase = 'barrage';
        d.pos = { x: grid.sizeX / 2, y: waterLevel + FOCUS_HEIGHT_ABOVE_WATER, z: grid.sizeZ / 2 };
        d.meteorTargets = this.pickMeteorTargets(grid, waterLevel, rng);
        d.meteorsLeft = d.meteorTargets.length;
        const azimuth = rng() * Math.PI * 2;
        d.vel = planarDir(grid, { x: Math.cos(azimuth), y: 0, z: Math.sin(azimuth) });
        break;
      }
      case 'orbital_laser':
        d.phase = 'lock';
        d.timer = LASER_LOCK;
        break;
      case 'bomb_500kg':
        d.phase = 'beacon';
        d.timer = BOMB_BEACON;
        break;
    }
    // Side View: every strike lands on the strip's centre plane, whatever z it was aimed at.
    if (grid.strip) d.pos.z = d.target.z = grid.planeZ;

    this.disasters.push(d);
    return d;
  }

  step(
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    waterLevel: number,
    rng: Rng,
    damageMultiplier: number,
    callbacks: DisasterCallbacks,
  ): void {
    for (const d of this.disasters) {
      if (d.phase === 'done') continue;
      d.age += dt;
      switch (d.kind) {
        case 'obelisk':
          this.stepObelisk(d, dt, grid, units, waterLevel, damageMultiplier, callbacks);
          break;
        case 'earthquake':
          this.stepEarthquake(d, dt, grid, units, rng, callbacks);
          break;
        case 'meteor_barrage':
          this.stepMeteors(d, dt, grid, callbacks);
          break;
        case 'orbital_laser':
          this.stepLaser(d, dt, grid, units, waterLevel, damageMultiplier, callbacks);
          break;
        case 'bomb_500kg':
          this.stepBomb(d, dt, grid, units, waterLevel, rng, callbacks);
          break;
      }
    }

    for (let i = this.disasters.length - 1; i >= 0; i--) {
      if (this.disasters[i].phase === 'done') this.disasters.splice(i, 1);
    }
  }

  hasActiveDisasters(): boolean {
    return this.disasters.some((d) => d.phase !== 'done');
  }

  /** Camera focus: latest active disaster; earthquake → none, meteor barrage → island center. */
  getFocusPoint(grid: VoxelGrid): Vec3 | null {
    for (let i = this.disasters.length - 1; i >= 0; i--) {
      const d = this.disasters[i];
      if (d.phase === 'done' || d.kind === 'earthquake') continue;
      if (d.kind === 'meteor_barrage') {
        return { x: grid.sizeX / 2, y: d.pos.y, z: grid.sizeZ / 2 };
      }
      return { ...d.pos };
    }
    return null;
  }

  /**
   * Panic-eye proximity zones (§5.2): falling/embedded 500KG (falling uses the aim point),
   * laser column during lock/beam (horizontal only), falling obelisk.
   */
  getDangerZones(): DisasterDangerZone[] {
    const zones: DisasterDangerZone[] = [];
    for (const d of this.disasters) {
      if (d.kind === 'bomb_500kg') {
        if (d.phase === 'falling') zones.push({ pos: { ...d.target }, radius: BOMB_DANGER_RADIUS });
        else if (d.phase === 'embedded') zones.push({ pos: { ...d.pos }, radius: BOMB_DANGER_RADIUS });
      } else if (d.kind === 'orbital_laser' && (d.phase === 'lock' || d.phase === 'beam')) {
        zones.push({ pos: { ...d.pos }, radius: LASER_DANGER_RADIUS, horizontal: true });
      } else if (d.kind === 'obelisk' && d.phase === 'falling') {
        zones.push({ pos: { ...d.pos }, radius: OBELISK_DANGER_RADIUS });
      }
    }
    return zones;
  }

  clear(): void {
    this.disasters.length = 0;
  }

  // ---------------------------------------------------------------------------
  // Marble Obelisk
  // ---------------------------------------------------------------------------

  private stepObelisk(
    d: DisasterState,
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    waterLevel: number,
    damageMultiplier: number,
    callbacks: DisasterCallbacks,
  ): void {
    // Constant initial drop; gravity only between slams.
    if (d.slamsLeft < OBELISK_MAX_SLAMS) d.vel.y -= OBELISK_GRAVITY * dt;
    const y0 = d.pos.y;
    const y1 = y0 + d.vel.y * dt;

    if (d.vel.y >= 0) {
      d.pos.y = y1;
      return;
    }

    let impactY: number | null = null;
    for (let iy = Math.floor(y0); iy >= Math.floor(y1); iy--) {
      if (this.obeliskFootprintSolid(grid, d.pos.x, iy, d.pos.z)) {
        impactY = Math.min(y0, iy + 1);
        break;
      }
    }
    if (impactY === null) {
      const probe = { x: d.pos.x, y: y1, z: d.pos.z };
      const contact = units.some(
        (u) => u.alive && distanceToUnitCapsule(probe, u) <= OBELISK_CONTACT_RADIUS,
      );
      if (contact) impactY = y1;
    }

    if (impactY === null) {
      d.pos.y = y1;
      if (d.pos.y < FALL_OUT_Y) d.phase = 'done';
      return;
    }

    d.pos.y = impactY;
    if (impactY < waterLevel) {
      callbacks.emit({ type: 'SPLASH', pos: { ...d.pos } });
      d.phase = 'done';
      return;
    }

    this.initCaps(d, units, d.pos, getExplosionDamageRadius(OBELISK_RADIUS), OBELISK_CAP, damageMultiplier);
    callbacks.explode(
      { ...d.pos },
      OBELISK_RADIUS,
      OBELISK_DAMAGE,
      OBELISK_KNOCKBACK,
      d.ownerTeamIndex,
      'obelisk',
      d.remainingCap,
    );
    callbacks.emit({ type: 'OBELISK_SLAM', pos: { ...d.pos } });
    d.slamsLeft--;
    d.vel.y = OBELISK_REBOUND_VY;
    if (d.slamsLeft <= 0 || impactY <= 2) d.phase = 'done';
  }

  private obeliskFootprintSolid(grid: VoxelGrid, x: number, iy: number, z: number): boolean {
    return OBELISK_FOOTPRINT.some(([ox, oz]) => grid.isSolid(x + ox, iy, z + oz));
  }

  // ---------------------------------------------------------------------------
  // Tectonic Tremor
  // ---------------------------------------------------------------------------

  private stepEarthquake(
    d: DisasterState,
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    rng: Rng,
    callbacks: DisasterCallbacks,
  ): void {
    d.timer -= dt;
    d.tickTimer -= dt;
    if (d.tickTimer <= EPS) {
      d.tickTimer += EARTHQUAKE_TICK;
      for (const u of units) {
        if (!u.alive || u.frozen) continue;
        const angle = rng() * Math.PI * 2;
        const mag = EARTHQUAKE_JOLT_MIN + rng() * (EARTHQUAKE_JOLT_MAX - EARTHQUAKE_JOLT_MIN);
        const jolt = planarDir(grid, { x: Math.cos(angle), y: 0, z: Math.sin(angle) });
        // A tremor shakes, it doesn't knock: 20 jolts that each started a skid would add up to over
        // 100 blocks, so the quake pushes directly and leaves moveState alone.
        u.vel.x += jolt.x * mag;
        u.vel.z += jolt.z * mag;
        u.vel.y += EARTHQUAKE_JOLT_VY;
        u.settled = false;
        u.sleepTimer = 0;
        u.grounded = false;
        u.fallStartY = u.pos.y;
      }
      callbacks.emit({ type: 'EARTHQUAKE_TICK', intensity: 1 });
    }
    if (d.timer <= EPS) d.phase = 'done';
  }

  // ---------------------------------------------------------------------------
  // Meteor Barrage
  // ---------------------------------------------------------------------------

  private pickMeteorTargets(grid: VoxelGrid, waterLevel: number, rng: Rng): Vec3[] {
    const count = mapSizeMeteorCount(grid);
    const targets = findSpawnPoints(grid, count, waterLevel, rng).slice(0, count);
    const missing = count - targets.length;
    for (let i = 0; i < missing; i++) {
      for (let attempt = 0; attempt < METEOR_FILL_ATTEMPTS; attempt++) {
        const x = 2 + Math.floor(rng() * Math.max(1, grid.sizeX - 4));
        const z = 2 + Math.floor(rng() * Math.max(1, grid.sizeZ - 4));
        const sy = grid.getSurfaceY(x, z);
        if (sy >= waterLevel + 1) {
          targets.push({ x: x + 0.5, y: sy + 1, z: grid.strip ? grid.planeZ : z + 0.5 });
          break;
        }
      }
    }
    return targets;
  }

  private stepMeteors(d: DisasterState, dt: number, grid: VoxelGrid, callbacks: DisasterCallbacks): void {
    if (d.meteorsLeft <= 0) {
      d.phase = 'done';
      return;
    }
    d.tickTimer -= dt;
    if (d.tickTimer > EPS) return;
    d.tickTimer += METEOR_INTERVAL;

    const target = d.meteorTargets[d.meteorTargets.length - d.meteorsLeft];
    const origin = {
      x: clamp(target.x + d.vel.x * METEOR_BACK_OFFSET, 0.5, grid.sizeX - 0.5),
      y: grid.sizeY + METEOR_SPAWN_HEIGHT,
      z: clamp(target.z + d.vel.z * METEOR_BACK_OFFSET, 0.5, grid.sizeZ - 0.5),
    };
    callbacks.spawnMeteor(origin, aimVelocity(origin, target, METEOR_SPEED), d.ownerId);
    d.meteorsLeft--;
    if (d.meteorsLeft <= 0) d.phase = 'done';
  }

  // ---------------------------------------------------------------------------
  // Orbital Laser
  // ---------------------------------------------------------------------------

  private stepLaser(
    d: DisasterState,
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    waterLevel: number,
    damageMultiplier: number,
    callbacks: DisasterCallbacks,
  ): void {
    d.timer -= dt;
    if (d.phase === 'lock') {
      if (d.timer <= EPS) {
        d.phase = 'beam';
        d.timer = LASER_BEAM;
        d.tickTimer = 0;
        d.pos.y = grid.getSurfaceY(d.target.x, d.target.z) + 0.5;
        d.target.y = d.pos.y; // beam top for LASER_TICK / burn band
        d.carveFloorY = Math.max(1, Math.floor(waterLevel) - 1);
      }
      return;
    }

    // Beam: stepped carving toward the water-line floor.
    d.tickTimer -= dt;
    if (d.tickTimer <= EPS && d.pos.y > d.carveFloorY) {
      d.tickTimer += LASER_STEP;
      const carveAt = { x: d.target.x, y: d.pos.y, z: d.target.z };
      grid.carveCrater(carveAt, LASER_RADIUS, callbacks.isProtectedVoxel);
      callbacks.onLaserCarve?.(carveAt, LASER_RADIUS, LASER_BURN, d.ownerTeamIndex);
      d.pos.y -= LASER_STEP_DROP;
      callbacks.emit({ type: 'LASER_TICK', pos: carveAt, topY: d.target.y });
    }

    for (const id of Object.keys(d.burnCooldowns)) d.burnCooldowns[id] -= dt;
    this.burnColumn(d, units, damageMultiplier, callbacks);

    if (d.timer <= EPS) d.phase = 'done';
  }

  private burnColumn(
    d: DisasterState,
    units: readonly UnitState[],
    damageMultiplier: number,
    callbacks: DisasterCallbacks,
  ): void {
    const minY = d.carveFloorY - 1;
    const maxY = d.target.y + 4;
    for (const u of units) {
      if (!u.alive || u.frozen) continue;
      const dx = u.pos.x - d.target.x;
      const dz = u.pos.z - d.target.z;
      const horiz = Math.hypot(dx, dz);
      if (horiz > LASER_RADIUS || u.pos.y < minY || u.pos.y > maxY) continue;
      if ((d.burnCooldowns[u.id] ?? 0) > EPS) continue;
      d.burnCooldowns[u.id] = LASER_BURN_COOLDOWN;

      if (!(u.id in d.remainingCap)) d.remainingCap[u.id] = LASER_CAP * damageMultiplier;
      const mult = damageMultiplier > 0 ? damageMultiplier : 1;
      const amount = Math.min(LASER_BURN, Math.max(0, d.remainingCap[u.id]) / mult);
      if (amount > 0) {
        callbacks.directDamage(u, amount, d.ownerTeamIndex, 'orbital_laser');
        d.remainingCap[u.id] -= amount * mult;
      }

      const nx = horiz > 1e-6 ? dx / horiz : 1;
      const nz = horiz > 1e-6 ? dz / horiz : 0;
      applyKnockback(u, { x: nx * LASER_KNOCKBACK, y: 0, z: nz * LASER_KNOCKBACK });
    }
  }

  // ---------------------------------------------------------------------------
  // 500KG Bomb
  // ---------------------------------------------------------------------------

  private stepBomb(
    d: DisasterState,
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    waterLevel: number,
    rng: Rng,
    callbacks: DisasterCallbacks,
  ): void {
    if (d.phase === 'beacon') {
      d.timer -= dt;
      if (d.timer <= EPS) this.beginBombDive(d, grid, rng);
      return;
    }

    if (d.phase === 'embedded') {
      d.timer -= dt;
      if (d.timer <= EPS) {
        callbacks.explode({ ...d.pos }, BOMB_RADIUS, BOMB_DAMAGE, BOMB_KNOCKBACK, d.ownerTeamIndex, 'bomb_500kg');
        d.phase = 'done';
      }
      return;
    }

    // Falling: swept voxel + unit raycasts, water check along the segment.
    const speed = Math.hypot(d.vel.x, d.vel.y, d.vel.z);
    const travel = speed * dt;
    const voxelHit = raycastVoxels(grid, d.pos, d.vel, travel);
    const unitHit = raycastUnits(units, d.pos, d.vel, travel);
    let hitDist = voxelHit.hit ? voxelHit.distance : Infinity;
    if (unitHit && unitHit.distance < hitDist) hitDist = unitHit.distance;

    const dirY = speed > 0 ? d.vel.y / speed : 0;
    let waterDist = Infinity;
    if (d.pos.y < waterLevel) waterDist = 0;
    else if (dirY < 0) waterDist = (d.pos.y - waterLevel) / -dirY;

    const advance = (dist: number): void => {
      const k = speed > 0 ? dist / speed : 0;
      d.pos = { x: d.pos.x + d.vel.x * k, y: d.pos.y + d.vel.y * k, z: d.pos.z + d.vel.z * k };
    };

    if (waterDist <= travel && waterDist < hitDist) {
      advance(waterDist);
      callbacks.emit({ type: 'SPLASH', pos: { ...d.pos } });
      d.phase = 'done';
      return;
    }

    if (hitDist <= travel) {
      advance(hitDist);
      d.vel = { x: 0, y: 0, z: 0 };
      d.phase = 'embedded';
      d.timer = BOMB_EMBED;
      callbacks.emit({ type: 'BOMB_EMBEDDED', pos: { ...d.pos } });
      return;
    }

    advance(travel);
    if (d.pos.y < FALL_OUT_Y) d.phase = 'done';
  }

  private beginBombDive(d: DisasterState, grid: VoxelGrid, rng: Rng): void {
    const startY = grid.sizeY + BOMB_START_ABOVE;
    const yaw = rng() * Math.PI * 2;
    const from = planarDir(grid, { x: Math.cos(yaw), y: 0, z: Math.sin(yaw) });
    const back = Math.max(0, startY - d.target.y) / Math.tan(BOMB_DIVE_ANGLE);
    d.pos = {
      x: clamp(d.target.x + from.x * back, 2, grid.sizeX - 3),
      y: startY,
      z: clamp(d.target.z + from.z * back, 2, grid.sizeZ - 3),
    };
    d.vel = aimVelocity(d.pos, d.target, BOMB_SPEED);
    d.phase = 'falling';
  }

  private initCaps(
    d: DisasterState,
    units: readonly UnitState[],
    center: Vec3,
    damageRadius: number,
    cap: number,
    damageMultiplier: number,
  ): void {
    for (const u of units) {
      if (!u.alive || u.frozen || u.id in d.remainingCap) continue;
      if (distanceToUnitCapsule(center, u) <= damageRadius) {
        d.remainingCap[u.id] = cap * damageMultiplier;
      }
    }
  }
}
