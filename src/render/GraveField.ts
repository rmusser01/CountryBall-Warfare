import * as THREE from 'three';
import type { Vec3 } from '../sim/game/Types';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { getToonGradientMap } from './FlagCanvas';

export const DEATH_EYES_SECONDS = 0.3; // ball shows X eyes, then poofs
export const GRAVE_DROP_SECONDS = 0.35; // grave falls in after the poof
export const GHOST_SECONDS = 1.3; // ghost rises after the thud; 0.3 + 0.35 + 1.3 <= DEATH_ANIM_SECONDS

const DROP_HEIGHT = 4;
const FALL_GRAVITY = 30;
const SINK_SPEED = 1;
const SINK_SECONDS = 1.5;
const KNOCK_PUSH = 2.0;
const KNOCK_MAX_TILT = 0.5;

/** Top face of the first solid voxel at or below `y` in the column, or null over void / water. */
export function findGraveRestY(
  grid: VoxelGrid,
  x: number,
  y: number,
  z: number,
  waterLevel: number,
): number | null {
  for (let vy = Math.floor(y); vy >= 1; vy--) {
    if (grid.isSolid(x, vy, z)) {
      const top = vy + 1;
      return top <= waterLevel ? null : top;
    }
  }
  return null;
}

interface Grave {
  obj: THREE.Group;
  restY: number;
  dropT: number | null; // non-null while the drop-in animation runs
  vy: number;
  sinkT: number | null; // non-null while sinking away
  sinkMat: THREE.MeshToonMaterial | null;
}

/** Decorative headstones for dead balls. Render-only: never touches the sim. */
export class GraveField {
  readonly root = new THREE.Group();
  private readonly slabGeo = new THREE.BoxGeometry(1.1, 0.9, 0.28).translate(0, 0.45, 0);
  private readonly capGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.28, 16, 1, false, -Math.PI / 2, Math.PI)
    .rotateX(-Math.PI / 2)
    .translate(0, 0.9, 0);
  private readonly mat = new THREE.MeshToonMaterial({ color: '#9aa0aa', gradientMap: getToonGradientMap() });
  private readonly graves = new Map<string, Grave>();

  constructor() {
    this.root.name = 'graves-root';
  }

  has(unitId: string): boolean {
    return this.graves.has(unitId);
  }

  add(unitId: string, pos: Vec3, grid: VoxelGrid, waterLevel: number, animate: boolean): boolean {
    if (this.graves.has(unitId)) return true;
    const restY = findGraveRestY(grid, pos.x, pos.y, pos.z, waterLevel);
    if (restY === null) return false;

    const obj = new THREE.Group();
    obj.name = 'grave';
    for (const geo of [this.slabGeo, this.capGeo]) {
      const mesh = new THREE.Mesh(geo, this.mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      obj.add(mesh);
    }
    obj.position.set(pos.x, animate ? restY + DROP_HEIGHT : restY, pos.z);
    this.root.add(obj);
    this.graves.set(unitId, { obj, restY, dropT: animate ? 0 : null, vy: 0, sinkT: null, sinkMat: null });
    return true;
  }

  knock(center: Vec3, radius: number): void {
    if (radius <= 0) return;
    for (const g of this.graves.values()) {
      const p = g.obj.position;
      const d = Math.hypot(p.x - center.x, p.y - center.y, p.z - center.z);
      if (d >= radius) continue;
      let dx = p.x - center.x;
      let dz = p.z - center.z;
      const h = Math.hypot(dx, dz);
      if (h < 1e-4) {
        const a = Math.random() * Math.PI * 2;
        dx = Math.cos(a);
        dz = Math.sin(a);
      } else {
        dx /= h;
        dz /= h;
      }
      const push = (1 - d / radius) * KNOCK_PUSH;
      p.x += dx * push;
      p.z += dz * push;
      // Tip the stone away from the blast
      const tilt = Math.random() * KNOCK_MAX_TILT;
      g.obj.rotation.x = dz * tilt;
      g.obj.rotation.z = -dx * tilt;
    }
  }

  update(dt: number, grid: VoxelGrid, waterLevel: number): { landed: { unitId: string; pos: Vec3 }[] } {
    const landed: { unitId: string; pos: Vec3 }[] = [];
    for (const [unitId, g] of this.graves) {
      const p = g.obj.position;

      if (g.dropT !== null) {
        g.dropT = Math.min(GRAVE_DROP_SECONDS, g.dropT + dt);
        const t = g.dropT / GRAVE_DROP_SECONDS;
        p.y = g.restY + DROP_HEIGHT * (1 - t * t);
        if (t >= 1) {
          g.dropT = null;
          landed.push({ unitId, pos: { x: p.x, y: p.y, z: p.z } });
        }
        continue;
      }

      if (g.sinkT !== null) {
        g.sinkT += dt;
        p.y -= SINK_SPEED * dt;
        g.sinkMat!.opacity = Math.max(0, 1 - g.sinkT / SINK_SECONDS);
        if (g.sinkT >= SINK_SECONDS) this.remove(unitId, g);
        continue;
      }

      const rest = findGraveRestY(grid, p.x, p.y, p.z, waterLevel);
      if (rest === null) {
        // Void or water: sink away on a private fading material
        g.sinkT = 0;
        g.sinkMat = this.mat.clone();
        g.sinkMat.transparent = true;
        for (const child of g.obj.children) (child as THREE.Mesh).material = g.sinkMat;
      } else if (rest < p.y) {
        g.vy += FALL_GRAVITY * dt;
        p.y = Math.max(rest, p.y - g.vy * dt);
        if (p.y === rest) g.vy = 0;
      } else {
        p.y = rest;
        g.vy = 0;
      }
    }
    return { landed };
  }

  clear(): void {
    for (const [unitId, g] of this.graves) this.remove(unitId, g);
  }

  dispose(): void {
    this.clear();
    this.slabGeo.dispose();
    this.capGeo.dispose();
    this.mat.dispose();
  }

  private remove(unitId: string, g: Grave): void {
    this.root.remove(g.obj);
    g.sinkMat?.dispose();
    this.graves.delete(unitId);
  }
}
