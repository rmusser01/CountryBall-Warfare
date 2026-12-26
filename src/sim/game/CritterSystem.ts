import {
  type CritterKind,
  type CritterState,
  type MineState,
  type UnitState,
  type Vec3,
} from './Types';
import { WEAPONS } from './Weapons';
import { raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { holdOnPlane, planarDir } from '../voxel/StripPlane';

export const CRITTER_RADIUS = 0.85;
export const CRITTER_GRAVITY = 30;
export const CRITTER_OWNER_GRACE = 0.45;
export const CRITTER_ACTION_GRACE = 0.25;
export const CRITTER_WALL_COOLDOWN = 0.18;

export const RAM_SPEED = 9.0;
export const RAM_HOP_VY = 9.5;
export const RAM_HOP_INTERVAL = 0.55;
export const RAM_FUSE = 8.0;

export const HUSSAR_FLIGHT_SPEED = 18.0;
export const HUSSAR_FLIGHT_FUEL = 7.0;
export const HUSSAR_MAX_PITCH = (72 * Math.PI) / 180;
export const HUSSAR_CEILING_MARGIN = 10;

export const BABUSHKA_SPEED = 4.5;
export const BABUSHKA_FUSE = 5.5;

export const BISON_COUNT = 3;
export const BISON_STAGGER = 0.55;
export const BISON_SPEED = 11.5;
export const BISON_HOP_VY = 6.5;
export const BISON_FUSE = 6.0;

export const FALCON_SPEED = 18.0;
export const FALCON_CLEARANCE = 8.0;
export const FALCON_TURN_RATE = 4.2;
export const FALCON_FUSE = 10.0;
export const FALCON_PROXIMITY = 1.5;

export const CRITTER_CONTACT_RADIUS = 1.65;
export const CRITTER_MINE_TRIGGER_RADIUS = 1.4;

const CRITTER_SPAWN_FORWARD = 1.4;
const CRITTER_WATER_MARGIN = 0.15;
const CRITTER_OUT_OF_BOARD_MARGIN = 6;
const BISON_HOP_INTERVAL = 0.45;
const INITIAL_HOP_COOLDOWN = 0.2;
const HUSSAR_WING_DEPLOY_PITCH = 0.25;
const FALCON_INITIAL_PITCH = (60 * Math.PI) / 180;
const FALCON_DIVE_HORIZ_DIST = 10.0;
const FALCON_LOOKAHEAD_PROBES = [3, 7, 12] as const;

const MAX_SUBSTEP_DIST = 0.35;
const OVERLAP_EPS = 1e-3;
const GROUND_PROBE_DIST = 0.08;
const STEP_UP_MAX_HEIGHT = 1.15;

export interface CritterStepCallbacks {
  onExplode: (critter: CritterState) => void;
  onDrown: (critter: CritterState) => void;
  onHop: (critter: CritterState) => void;
  onWingDeploy: (critter: CritterState) => void;
  onSpawn: (critter: CritterState) => void;
  onMineTriggered: (mine: MineState) => void;
}

interface PendingCritterSpawn {
  kind: 'bison';
  ownerId: string;
  ownerTeamIndex: number;
  origin: Vec3;
  yaw: number;
  delay: number;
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

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 1e-8) {
    return { x: 0, y: 1, z: 0 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/** Horizontal unit heading for `yaw`; on a strip `grid` it is ±x. */
function heading(yaw: number, grid?: VoxelGrid): Vec3 {
  const h = { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
  return grid ? planarDir(grid, h) : h;
}

function getAimDirection(yaw: number, pitch: number, grid?: VoxelGrid): Vec3 {
  const h = heading(yaw, grid);
  const cosP = Math.cos(pitch);
  return {
    x: h.x * cosP,
    y: Math.sin(pitch),
    z: h.z * cosP,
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

function isCritterOutOfBoard(pos: Vec3, grid: VoxelGrid): boolean {
  return (
    pos.x < -CRITTER_OUT_OF_BOARD_MARGIN ||
    pos.x > grid.sizeX + CRITTER_OUT_OF_BOARD_MARGIN ||
    pos.z < -CRITTER_OUT_OF_BOARD_MARGIN ||
    pos.z > grid.sizeZ + CRITTER_OUT_OF_BOARD_MARGIN ||
    pos.y < -CRITTER_OUT_OF_BOARD_MARGIN
  );
}

function overlapsSolid(
  grid: VoxelGrid,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
): boolean {
  const effectiveR = Math.max(0, radius - OVERLAP_EPS);
  const rSq = effectiveR * effectiveR;

  const minX = Math.floor(cx - radius);
  const maxX = Math.floor(cx + radius);
  const minY = Math.floor(cy - radius);
  const maxY = Math.floor(cy + radius);
  const minZ = Math.floor(cz - radius);
  const maxZ = Math.floor(cz + radius);

  for (let iy = minY; iy <= maxY; iy++) {
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!grid.isSolid(ix, iy, iz)) continue;
        const qx = clamp(cx, ix, ix + 1);
        const qy = clamp(cy, iy, iy + 1);
        const qz = clamp(cz, iz, iz + 1);
        const dx = cx - qx;
        const dy = cy - qy;
        const dz = cz - qz;
        if (dx * dx + dy * dy + dz * dz < rSq) {
          return true;
        }
      }
    }
  }
  return false;
}

function tryStepUp(
  grid: VoxelGrid,
  pos: Vec3,
  targetX: number,
  targetZ: number,
  radius: number,
): boolean {
  const effectiveR = Math.max(0, radius - OVERLAP_EPS);
  const rSq = effectiveR * effectiveR;

  const minX = Math.floor(targetX - radius);
  const maxX = Math.floor(targetX + radius);
  const minY = Math.floor(pos.y - radius);
  const maxY = Math.floor(pos.y + radius);
  const minZ = Math.floor(targetZ - radius);
  const maxZ = Math.floor(targetZ + radius);

  let maxBlockY = -Infinity;
  let requiredClearanceY = pos.y;

  for (let iy = minY; iy <= maxY; iy++) {
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!grid.isSolid(ix, iy, iz)) continue;
        const qx = clamp(targetX, ix, ix + 1);
        const qy = clamp(pos.y, iy, iy + 1);
        const qz = clamp(targetZ, iz, iz + 1);
        const dx = targetX - qx;
        const dy = pos.y - qy;
        const dz = targetZ - qz;
        if (dx * dx + dy * dy + dz * dz < rSq) {
          if (iy > maxBlockY) maxBlockY = iy;
          const horizSq = dx * dx + dz * dz;
          const topY = iy + 1 + Math.sqrt(Math.max(0, radius * radius - horizSq));
          if (topY > requiredClearanceY) requiredClearanceY = topY;
        }
      }
    }
  }

  if (maxBlockY === -Infinity) return false;

  const fullTopY = maxBlockY + 1 + radius;
  if (fullTopY - pos.y > STEP_UP_MAX_HEIGHT || fullTopY <= pos.y) {
    return false;
  }

  const stepY = Math.min(fullTopY, Math.max(pos.y, requiredClearanceY + OVERLAP_EPS));
  if (overlapsSolid(grid, targetX, stepY, targetZ, radius)) {
    return false;
  }

  pos.x = targetX;
  pos.z = targetZ;
  pos.y = stepY;
  return true;
}

function resolveLandingY(
  grid: VoxelGrid,
  cx: number,
  prevY: number,
  nextY: number,
  cz: number,
  radius: number,
): number | null {
  const effectiveR = Math.max(0, radius - OVERLAP_EPS);
  const rSq = effectiveR * effectiveR;

  const minX = Math.floor(cx - radius);
  const maxX = Math.floor(cx + radius);
  const minY = Math.floor(nextY - radius);
  const maxY = Math.floor(nextY + radius);
  const minZ = Math.floor(cz - radius);
  const maxZ = Math.floor(cz + radius);

  let hitAny = false;
  let maxTopY = -Infinity;

  for (let iy = minY; iy <= maxY; iy++) {
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!grid.isSolid(ix, iy, iz)) continue;
        const qx = clamp(cx, ix, ix + 1);
        const qy = clamp(nextY, iy, iy + 1);
        const qz = clamp(cz, iz, iz + 1);
        const dx = cx - qx;
        const dy = nextY - qy;
        const dz = cz - qz;
        if (dx * dx + dy * dy + dz * dz < rSq) {
          hitAny = true;
          if (iy + 0.5 < prevY + 0.25) {
            const horizSq = dx * dx + dz * dz;
            const topY = iy + 1 + Math.sqrt(Math.max(0, radius * radius - horizSq));
            if (topY > maxTopY) maxTopY = topY;
          }
        }
      }
    }
  }

  if (!hitAny) return null;
  return maxTopY > -Infinity ? maxTopY : prevY;
}

function resolveCeilingY(
  grid: VoxelGrid,
  cx: number,
  prevY: number,
  nextY: number,
  cz: number,
  radius: number,
): number | null {
  const effectiveR = Math.max(0, radius - OVERLAP_EPS);
  const rSq = effectiveR * effectiveR;

  const minX = Math.floor(cx - radius);
  const maxX = Math.floor(cx + radius);
  const minY = Math.floor(nextY - radius);
  const maxY = Math.floor(nextY + radius);
  const minZ = Math.floor(cz - radius);
  const maxZ = Math.floor(cz + radius);

  let hitAny = false;
  let minBottomY = Infinity;

  for (let iy = minY; iy <= maxY; iy++) {
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!grid.isSolid(ix, iy, iz)) continue;
        const qx = clamp(cx, ix, ix + 1);
        const qy = clamp(nextY, iy, iy + 1);
        const qz = clamp(cz, iz, iz + 1);
        const dx = cx - qx;
        const dy = nextY - qy;
        const dz = cz - qz;
        if (dx * dx + dy * dy + dz * dz < rSq) {
          hitAny = true;
          if (iy + 0.5 > prevY - 0.25) {
            const horizSq = dx * dx + dz * dz;
            const bottomY = iy - Math.sqrt(Math.max(0, radius * radius - horizSq));
            if (bottomY < minBottomY) minBottomY = bottomY;
          }
        }
      }
    }
  }

  if (!hitAny) return null;
  if (minBottomY < Infinity) {
    return Math.min(nextY, Math.max(prevY, minBottomY));
  }
  return prevY;
}

function computeSpawnPos(origin: Vec3, yaw: number, grid: VoxelGrid): Vec3 {
  const { x: fx, z: fz } = heading(yaw, grid);
  const midX = origin.x + fx * (CRITTER_SPAWN_FORWARD * 0.5);
  const midZ = origin.z + fz * (CRITTER_SPAWN_FORWARD * 0.5);
  const candX = origin.x + fx * CRITTER_SPAWN_FORWARD;
  const candZ = origin.z + fz * CRITTER_SPAWN_FORWARD;

  const blocked =
    grid.isSolid(midX, origin.y, midZ) ||
    grid.isSolid(candX, origin.y, candZ) ||
    overlapsSolid(grid, candX, origin.y, candZ, CRITTER_RADIUS * 0.7);

  if (!blocked) {
    return { x: candX, y: origin.y, z: candZ };
  }
  return { x: origin.x, y: origin.y, z: origin.z };
}

function getGroundSpeed(kind: CritterKind): number {
  switch (kind) {
    case 'babushka':
      return BABUSHKA_SPEED;
    case 'bison':
      return BISON_SPEED;
    case 'ram':
    case 'hussar':
    default:
      return RAM_SPEED;
  }
}

function getInitialFuse(kind: CritterKind): number {
  switch (kind) {
    case 'ram':
    case 'hussar':
      return RAM_FUSE;
    case 'babushka':
      return BABUSHKA_FUSE;
    case 'bison':
      return BISON_FUSE;
    case 'falcon':
      return FALCON_FUSE;
  }
}

/**
 * Pure-TS deterministic simulation module for Wave 2 walking, charging, and flying critters:
 * Woolly Ram, Winged Hussar, Babushka Walker, Bison Stampede, and Carrier Falcon.
 */
export class CritterSystem {
  readonly critters: CritterState[] = [];

  private readonly pendingSpawns: PendingCritterSpawn[] = [];
  private readonly falconStartY = new Map<string, number>();
  private nextIdCounter = 1;

  /**
   * Spawn a critter forward along `yaw` if unobstructed (else at `owner.pos`).
   * For `'bison'`, spawns Bison #1 immediately and queues 2 staggered spawns.
   */
  spawnCritter(
    kind: CritterKind,
    owner: UnitState,
    grid: VoxelGrid,
    yaw: number,
    targetPos?: Vec3,
  ): CritterState {
    const wrappedYaw = wrapAngle(yaw);
    const launchYaw =
      kind === 'falcon' &&
      targetPos &&
      Math.hypot(targetPos.x - owner.pos.x, targetPos.z - owner.pos.z) > 0.1
        ? wrapAngle(Math.atan2(targetPos.x - owner.pos.x, targetPos.z - owner.pos.z))
        : wrappedYaw;

    const critter = this.createCritter(
      kind,
      owner.id,
      owner.teamIndex,
      owner.pos,
      grid,
      launchYaw,
      targetPos,
    );
    this.critters.push(critter);

    if (kind === 'bison') {
      for (let i = 1; i < BISON_COUNT; i++) {
        this.pendingSpawns.push({
          kind: 'bison',
          ownerId: owner.id,
          ownerTeamIndex: owner.teamIndex,
          origin: { x: owner.pos.x, y: owner.pos.y, z: owner.pos.z },
          yaw: wrappedYaw,
          delay: BISON_STAGGER * i,
        });
      }
    }

    return critter;
  }

  /**
   * Apply live player control inputs to a controllable Woolly Ram or Winged Hussar.
   * Returns `true` if the critter detonated on this input.
   */
  applyControlInput(
    critterId: string,
    aimDeltaYaw: number,
    aimDeltaPitch: number,
    firePressed: boolean,
    callbacks: Pick<CritterStepCallbacks, 'onExplode' | 'onWingDeploy'>,
  ): boolean {
    const critter = this.getCritterById(critterId);
    if (!critter) return false;

    if (critter.kind === 'ram') {
      if (firePressed && critter.age >= CRITTER_ACTION_GRACE) {
        this.removeCritter(critter.id);
        callbacks.onExplode(critter);
        return true;
      }
      return false;
    }

    if (critter.kind === 'hussar') {
      if (!critter.flying) {
        if (firePressed && critter.age >= CRITTER_ACTION_GRACE) {
          critter.flying = true;
          critter.grounded = false;
          critter.flightAge = 0;
          critter.fuse = HUSSAR_FLIGHT_FUEL;
          critter.pitch = HUSSAR_WING_DEPLOY_PITCH;
          const dir = getAimDirection(critter.yaw, critter.pitch);
          critter.vel.x = dir.x * HUSSAR_FLIGHT_SPEED;
          critter.vel.y = dir.y * HUSSAR_FLIGHT_SPEED;
          critter.vel.z = dir.z * HUSSAR_FLIGHT_SPEED;
          callbacks.onWingDeploy(critter);
        }
        return false;
      }

      critter.yaw = wrapAngle(critter.yaw + aimDeltaYaw);
      critter.pitch = clamp(critter.pitch + aimDeltaPitch, -HUSSAR_MAX_PITCH, HUSSAR_MAX_PITCH);

      if (firePressed && critter.flightAge >= CRITTER_ACTION_GRACE) {
        this.removeCritter(critter.id);
        callbacks.onExplode(critter);
        return true;
      }
    }

    return false;
  }

  /**
   * Advance pending staggered spawns and all active critters by `dt`.
   */
  step(
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    mines: readonly MineState[],
    waterLevel: number,
    callbacks: CritterStepCallbacks,
  ): void {
    this.stepPendingSpawns(dt, grid, units, callbacks);

    const snapshot = [...this.critters];
    for (const critter of snapshot) {
      if (!this.critters.includes(critter)) continue;

      if (critter.kind === 'falcon') {
        this.stepFalcon(critter, dt, grid, units, mines, waterLevel, callbacks);
      } else if (critter.kind === 'hussar' && critter.flying) {
        this.stepFlyingHussar(critter, dt, grid, units, mines, waterLevel, callbacks);
      } else {
        this.stepGroundCritter(critter, dt, grid, units, mines, waterLevel, callbacks);
      }
    }
  }

  hasActiveCritters(): boolean {
    return this.critters.length > 0 || this.pendingSpawns.length > 0;
  }

  getCritterById(id: string): CritterState | null {
    for (const critter of this.critters) {
      if (critter.id === id) return critter;
    }
    return null;
  }

  getFocusPoint(): Vec3 | null {
    if (this.critters.length === 0) return null;
    const controlled = this.critters.find((c) => c.kind === 'ram' || c.kind === 'hussar');
    const target = controlled ?? this.critters[0];
    return { x: target.pos.x, y: target.pos.y, z: target.pos.z };
  }

  clear(): void {
    this.critters.length = 0;
    this.pendingSpawns.length = 0;
    this.falconStartY.clear();
    this.nextIdCounter = 1;
  }

  private createCritter(
    kind: CritterKind,
    ownerId: string,
    ownerTeamIndex: number,
    origin: Vec3,
    grid: VoxelGrid,
    yaw: number,
    targetPos?: Vec3,
  ): CritterState {
    const def = WEAPONS[kind];
    const id = `critter_${this.nextIdCounter++}`;
    const pos = computeSpawnPos(origin, yaw, grid);
    const isFalcon = kind === 'falcon';
    const pitch = isFalcon ? FALCON_INITIAL_PITCH : 0;

    let vel: Vec3;
    if (isFalcon) {
      const dir = getAimDirection(yaw, pitch, grid);
      vel = {
        x: dir.x * FALCON_SPEED,
        y: dir.y * FALCON_SPEED,
        z: dir.z * FALCON_SPEED,
      };
      this.falconStartY.set(id, pos.y);
    } else {
      const speed = getGroundSpeed(kind);
      const h = heading(yaw, grid);
      vel = {
        x: h.x * speed,
        y: 0,
        z: h.z * speed,
      };
    }

    return {
      id,
      kind,
      ownerId,
      ownerTeamIndex,
      pos,
      vel,
      yaw,
      pitch,
      age: 0,
      fuse: getInitialFuse(kind),
      grounded: false,
      flying: isFalcon,
      flightAge: 0,
      hopCooldown: kind === 'babushka' || isFalcon ? 0 : INITIAL_HOP_COOLDOWN,
      wallBounceCooldown: 0,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
      ...(isFalcon
        ? {
            targetPos: targetPos ? { x: targetPos.x, y: targetPos.y, z: targetPos.z } : undefined,
            falconPhase: 'climb' as const,
          }
        : {}),
    };
  }

  private removeCritter(id: string): void {
    const idx = this.critters.findIndex((c) => c.id === id);
    if (idx !== -1) {
      this.critters.splice(idx, 1);
    }
    this.falconStartY.delete(id);
  }

  private stepPendingSpawns(
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    callbacks: CritterStepCallbacks,
  ): void {
    if (this.pendingSpawns.length === 0) return;

    const aliveOwners = new Set<string>();
    for (const unit of units) {
      if (unit.alive) aliveOwners.add(unit.id);
    }

    let writeIdx = 0;
    for (let i = 0; i < this.pendingSpawns.length; i++) {
      const pending = this.pendingSpawns[i];
      if (!aliveOwners.has(pending.ownerId)) {
        // Owner died mid-wave -> cancel remaining pending spawns cleanly
        continue;
      }

      pending.delay -= dt;
      if (pending.delay <= 0) {
        const bison = this.createCritter(
          pending.kind,
          pending.ownerId,
          pending.ownerTeamIndex,
          pending.origin,
          grid,
          pending.yaw,
        );
        this.critters.push(bison);
        callbacks.onSpawn(bison);
        continue;
      }

      this.pendingSpawns[writeIdx++] = pending;
    }

    this.pendingSpawns.length = writeIdx;
  }

  private triggerNearbyMines(
    pos: Vec3,
    mines: readonly MineState[],
    callbacks: CritterStepCallbacks,
  ): void {
    for (const mine of mines) {
      if (!mine.armed || mine.triggered) continue;
      if (distance3(pos, mine.pos) <= CRITTER_MINE_TRIGGER_RADIUS) {
        mine.triggered = true;
        callbacks.onMineTriggered(mine);
      }
    }
  }

  private hasContactUnit(critter: CritterState, units: readonly UnitState[]): boolean {
    for (const unit of units) {
      if (!unit.alive) continue;
      if (unit.id === critter.ownerId && critter.age < CRITTER_OWNER_GRACE) continue;
      if (distance3(critter.pos, unit.pos) <= CRITTER_CONTACT_RADIUS) {
        return true;
      }
    }
    return false;
  }

  private stepGroundCritter(
    critter: CritterState,
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    mines: readonly MineState[],
    waterLevel: number,
    callbacks: CritterStepCallbacks,
  ): void {
    critter.age += dt;
    critter.fuse -= dt;
    if (critter.grounded) {
      critter.hopCooldown = Math.max(0, critter.hopCooldown - dt);
    }
    critter.wallBounceCooldown = Math.max(0, critter.wallBounceCooldown - dt);

    if (critter.pos.y <= waterLevel + CRITTER_WATER_MARGIN || isCritterOutOfBoard(critter.pos, grid)) {
      this.removeCritter(critter.id);
      callbacks.onDrown(critter);
      return;
    }

    const forwardSpeed = getGroundSpeed(critter.kind);

    // Periodic grounded hops
    if (critter.grounded && critter.hopCooldown <= 0) {
      if (critter.kind === 'ram' || critter.kind === 'hussar') {
        critter.vel.y = RAM_HOP_VY;
        critter.grounded = false;
        critter.hopCooldown = RAM_HOP_INTERVAL;
        callbacks.onHop(critter);
      } else if (critter.kind === 'bison') {
        critter.vel.y = BISON_HOP_VY;
        critter.grounded = false;
        critter.hopCooldown = BISON_HOP_INTERVAL;
        callbacks.onHop(critter);
      }
    }

    const h = heading(critter.yaw, grid);
    critter.vel.x = h.x * forwardSpeed;
    critter.vel.z = h.z * forwardSpeed;
    critter.vel.y -= CRITTER_GRAVITY * dt;
    holdOnPlane(grid, critter.pos, critter.vel);

    const speed = Math.hypot(critter.vel.x, critter.vel.y, critter.vel.z);
    const steps = Math.max(1, Math.ceil((speed * dt) / MAX_SUBSTEP_DIST));
    const subDt = dt / steps;

    for (let s = 0; s < steps; s++) {
      const dx = critter.vel.x * subDt;
      const dz = critter.vel.z * subDt;
      if (dx !== 0 || dz !== 0) {
        const nextX = critter.pos.x + dx;
        const nextZ = critter.pos.z + dz;
        if (!overlapsSolid(grid, nextX, critter.pos.y, nextZ, CRITTER_RADIUS)) {
          critter.pos.x = nextX;
          critter.pos.z = nextZ;
        } else if (!tryStepUp(grid, critter.pos, nextX, nextZ, CRITTER_RADIUS)) {
          // Steep wall hit
          if (critter.kind === 'bison') {
            this.removeCritter(critter.id);
            callbacks.onExplode(critter);
            return;
          }
          if (critter.wallBounceCooldown <= 0) {
            critter.yaw = wrapAngle(critter.yaw + Math.PI);
            critter.wallBounceCooldown = CRITTER_WALL_COOLDOWN;
            const back = heading(critter.yaw, grid);
            critter.vel.x = back.x * forwardSpeed;
            critter.vel.z = back.z * forwardSpeed;
          }
        }
      }

      const prevY = critter.pos.y;
      const nextY = prevY + critter.vel.y * subDt;

      if (critter.vel.y <= 0) {
        const floorY = resolveLandingY(
          grid,
          critter.pos.x,
          prevY,
          nextY,
          critter.pos.z,
          CRITTER_RADIUS,
        );
        if (floorY !== null) {
          critter.pos.y = floorY;
          critter.vel.y = 0;
          critter.grounded = true;
        } else {
          critter.pos.y = nextY;
          critter.grounded = overlapsSolid(
            grid,
            critter.pos.x,
            critter.pos.y - GROUND_PROBE_DIST,
            critter.pos.z,
            CRITTER_RADIUS,
          );
        }
      } else {
        const ceilY = resolveCeilingY(
          grid,
          critter.pos.x,
          prevY,
          nextY,
          critter.pos.z,
          CRITTER_RADIUS,
        );
        if (ceilY !== null) {
          critter.pos.y = ceilY;
          critter.vel.y = 0;
        } else {
          critter.pos.y = nextY;
        }
        critter.grounded = false;
      }

      if (
        critter.pos.y <= waterLevel + CRITTER_WATER_MARGIN ||
        isCritterOutOfBoard(critter.pos, grid)
      ) {
        this.removeCritter(critter.id);
        callbacks.onDrown(critter);
        return;
      }

      this.triggerNearbyMines(critter.pos, mines, callbacks);

      if (
        (critter.kind === 'babushka' || critter.kind === 'bison') &&
        this.hasContactUnit(critter, units)
      ) {
        this.removeCritter(critter.id);
        callbacks.onExplode(critter);
        return;
      }
    }

    if (critter.fuse <= 0) {
      this.removeCritter(critter.id);
      callbacks.onExplode(critter);
    }
  }

  private stepFlyingHussar(
    critter: CritterState,
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    mines: readonly MineState[],
    waterLevel: number,
    callbacks: CritterStepCallbacks,
  ): void {
    critter.age += dt;
    critter.flightAge += dt;
    critter.fuse -= dt;

    const ceilingY = grid.sizeY + HUSSAR_CEILING_MARGIN;
    if (critter.pos.y >= ceilingY && critter.pitch > 0) {
      critter.pos.y = ceilingY;
      critter.pitch = 0;
    }

    const dir = getAimDirection(critter.yaw, critter.pitch, grid);
    critter.vel.x = dir.x * HUSSAR_FLIGHT_SPEED;
    critter.vel.y = dir.y * HUSSAR_FLIGHT_SPEED;
    critter.vel.z = dir.z * HUSSAR_FLIGHT_SPEED;
    holdOnPlane(grid, critter.pos, critter.vel);

    const segLen = HUSSAR_FLIGHT_SPEED * dt;
    const ignoreUnitId = critter.age < CRITTER_OWNER_GRACE ? critter.ownerId : undefined;

    if (segLen > 1e-9) {
      const voxelHit = raycastVoxels(grid, critter.pos, dir, segLen);
      const unitHit = raycastUnits(units, critter.pos, dir, segLen, ignoreUnitId);
      const hitUnitFirst =
        unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

      if (hitUnitFirst && unitHit) {
        critter.pos = { ...unitHit.point };
        this.removeCritter(critter.id);
        if (critter.pos.y <= waterLevel + CRITTER_WATER_MARGIN) {
          callbacks.onDrown(critter);
        } else {
          callbacks.onExplode(critter);
        }
        return;
      }

      if (voxelHit.hit) {
        critter.pos = { ...voxelHit.point };
        this.removeCritter(critter.id);
        if (critter.pos.y <= waterLevel + CRITTER_WATER_MARGIN) {
          callbacks.onDrown(critter);
        } else {
          callbacks.onExplode(critter);
        }
        return;
      }

      critter.pos.x += dir.x * segLen;
      critter.pos.y += dir.y * segLen;
      critter.pos.z += dir.z * segLen;
    }

    if (critter.pos.y > ceilingY) {
      critter.pos.y = ceilingY;
      if (critter.pitch > 0) {
        critter.pitch = 0;
      }
    }

    this.triggerNearbyMines(critter.pos, mines, callbacks);

    if (
      critter.pos.y <= waterLevel + CRITTER_WATER_MARGIN ||
      isCritterOutOfBoard(critter.pos, grid)
    ) {
      this.removeCritter(critter.id);
      callbacks.onDrown(critter);
      return;
    }

    if (critter.fuse <= 0) {
      this.removeCritter(critter.id);
      callbacks.onExplode(critter);
    }
  }

  private stepFalcon(
    critter: CritterState,
    dt: number,
    grid: VoxelGrid,
    units: readonly UnitState[],
    mines: readonly MineState[],
    waterLevel: number,
    callbacks: CritterStepCallbacks,
  ): void {
    critter.age += dt;
    critter.fuse -= dt;

    const maxFlightY = grid.sizeY + HUSSAR_CEILING_MARGIN - 2;

    if (critter.targetPos) {
      const target = critter.targetPos;
      const horizDx = target.x - critter.pos.x;
      const horizDz = target.z - critter.pos.z;
      const horizDist = Math.hypot(horizDx, horizDz);

      const curDir = normalize3(
        Math.hypot(critter.vel.x, critter.vel.y, critter.vel.z) > 1e-4
          ? critter.vel
          : getAimDirection(critter.yaw, critter.pitch, grid),
      );

      let phase = critter.falconPhase ?? 'climb';
      const localSurfaceY = Math.max(waterLevel, grid.getSurfaceY(critter.pos.x, critter.pos.z) + 1);
      const startY = this.falconStartY.get(critter.id) ?? critter.pos.y;

      if (phase === 'climb') {
        const climbTargetY = Math.min(
          maxFlightY,
          Math.max(startY + FALCON_CLEARANCE, localSurfaceY + FALCON_CLEARANCE),
        );
        if (horizDist <= FALCON_DIVE_HORIZ_DIST && critter.pos.y >= localSurfaceY + 4) {
          phase = 'dive';
        } else if (critter.pos.y >= climbTargetY) {
          phase = 'cruise';
        }
      }

      if (phase === 'cruise' && horizDist <= FALCON_DIVE_HORIZ_DIST) {
        phase = 'dive';
      }

      critter.falconPhase = phase;

      let desiredDir: Vec3;
      let maxTurnAngle = FALCON_TURN_RATE * dt;

      if (phase === 'climb') {
        const climbYaw = horizDist > 0.1 ? Math.atan2(horizDx, horizDz) : critter.yaw;
        desiredDir = getAimDirection(climbYaw, FALCON_INITIAL_PITCH, grid);
      } else if (phase === 'cruise') {
        const hx = horizDist > 1e-4 ? horizDx / horizDist : Math.sin(critter.yaw);
        const hz = horizDist > 1e-4 ? horizDz / horizDist : Math.cos(critter.yaw);

        let maxAheadSurfaceY = localSurfaceY;
        for (const probeDist of FALCON_LOOKAHEAD_PROBES) {
          const sy = grid.getSurfaceY(
            critter.pos.x + hx * probeDist,
            critter.pos.z + hz * probeDist,
          );
          if (sy >= 0) {
            maxAheadSurfaceY = Math.max(maxAheadSurfaceY, sy + 1);
          }
        }

        const desiredY = Math.min(
          maxFlightY,
          Math.max(target.y + FALCON_CLEARANCE, maxAheadSurfaceY + FALCON_CLEARANCE),
        );
        const lookAhead = Math.min(8, Math.max(2, horizDist));
        desiredDir = normalize3({
          x: hx * lookAhead,
          y: desiredY - critter.pos.y,
          z: hz * lookAhead,
        });
      } else {
        desiredDir = normalize3({
          x: target.x - critter.pos.x,
          y: target.y - critter.pos.y,
          z: target.z - critter.pos.z,
        });
        maxTurnAngle = FALCON_TURN_RATE * 1.6 * dt;
      }

      const nextDir = planarDir(grid, rotateDirectionToward(curDir, desiredDir, maxTurnAngle));
      critter.vel.x = nextDir.x * FALCON_SPEED;
      critter.vel.y = nextDir.y * FALCON_SPEED;
      critter.vel.z = nextDir.z * FALCON_SPEED;
      critter.yaw = wrapAngle(Math.atan2(nextDir.x, nextDir.z));
      critter.pitch = Math.asin(clamp(nextDir.y, -1, 1));
    } else {
      const dir = getAimDirection(critter.yaw, critter.pitch, grid);
      critter.vel.x = dir.x * FALCON_SPEED;
      critter.vel.y = dir.y * FALCON_SPEED;
      critter.vel.z = dir.z * FALCON_SPEED;
    }
    holdOnPlane(grid, critter.pos, critter.vel);

    const dir = normalize3(critter.vel);
    const segLen = FALCON_SPEED * dt;
    const ignoreUnitId = critter.age < CRITTER_OWNER_GRACE ? critter.ownerId : undefined;

    if (segLen > 1e-9) {
      const voxelHit = raycastVoxels(grid, critter.pos, dir, segLen);
      const unitHit = raycastUnits(units, critter.pos, dir, segLen, ignoreUnitId);
      const hitUnitFirst =
        unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

      if (hitUnitFirst && unitHit) {
        critter.pos = { ...unitHit.point };
        this.removeCritter(critter.id);
        if (critter.pos.y <= waterLevel + CRITTER_WATER_MARGIN) {
          callbacks.onDrown(critter);
        } else {
          callbacks.onExplode(critter);
        }
        return;
      }

      if (voxelHit.hit) {
        critter.pos = { ...voxelHit.point };
        this.removeCritter(critter.id);
        if (critter.pos.y <= waterLevel + CRITTER_WATER_MARGIN) {
          callbacks.onDrown(critter);
        } else {
          callbacks.onExplode(critter);
        }
        return;
      }

      critter.pos.x += dir.x * segLen;
      critter.pos.y += dir.y * segLen;
      critter.pos.z += dir.z * segLen;
    }

    this.triggerNearbyMines(critter.pos, mines, callbacks);

    if (
      critter.pos.y <= waterLevel + CRITTER_WATER_MARGIN ||
      isCritterOutOfBoard(critter.pos, grid)
    ) {
      this.removeCritter(critter.id);
      callbacks.onDrown(critter);
      return;
    }

    if (critter.targetPos && distance3(critter.pos, critter.targetPos) <= FALCON_PROXIMITY) {
      this.removeCritter(critter.id);
      callbacks.onExplode(critter);
      return;
    }

    if (critter.fuse <= 0) {
      this.removeCritter(critter.id);
      callbacks.onExplode(critter);
    }
  }
}
