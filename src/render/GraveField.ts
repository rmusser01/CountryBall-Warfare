import * as THREE from 'three';
import type { GraveStyle, Vec3 } from '../sim/game/Types';
import { getNationDef } from '../sim/game/Roster';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { getFlatFlagTexture, getToonGradientMap } from './FlagCanvas';

export const DEATH_EYES_SECONDS = 0.3; // ball shows X eyes, then poofs
export const GRAVE_DROP_SECONDS = 0.35; // grave falls in after the poof
export const GHOST_SECONDS = 1.3; // ghost rises after the thud; 0.3 + 0.35 + 1.3 <= DEATH_ANIM_SECONDS

const DROP_HEIGHT = 4;
const FALL_GRAVITY = 30;
const SINK_SPEED = 1;
const SINK_SECONDS = 1.5;
const KNOCK_PUSH = 2.0;
const KNOCK_MAX_TILT = 0.5;
/** Picture board / uploaded-flag cloth while its picture loads. */
export const PICTURE_LOADING_COLOR = '#d9d4c7';

/** Texture repeat/offset showing the centre square of a w x h picture. */
export function squareCrop(w: number, h: number): { repeat: [number, number]; offset: [number, number] } {
  const x = Math.min(1, h / w);
  const y = Math.min(1, w / h);
  return { repeat: [x, y], offset: [(1 - x) / 2, (1 - y) / 2] };
}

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
  sinkMats: THREE.Material[]; // per-mesh fading clones, filled when sinking starts
  sinkSrc: THREE.Material[]; // the shared material each clone came from, to pick up a late picture
  seenBy: Set<number>; // hot-seat teams that have seen this grave's spot
  look: GraveLook; // kept to rebuild the grave if its picture turns out broken
}

export interface GraveLook {
  style: GraveStyle;
  nationId: string;
  /** Uploaded flag picture; replaces the country flag on flag graves. */
  flagUrl?: string;
  /** Uploaded grave picture; overrides `style`. */
  pictureUrl?: string;
}

const HALF = Math.PI / 2;

function defaultPictureTexture(url: string, onLoad: () => void, onError: () => void): THREE.Texture {
  const tex = new THREE.TextureLoader().load(url, onLoad, undefined, onError);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function defaultFlagTexture(nationId: string): THREE.Texture | null {
  try {
    return getFlatFlagTexture(nationId);
  } catch {
    return null; // unknown nation, or no DOM (node tests)
  }
}

/** Decorative headstones for dead balls. Render-only: never touches the sim. */
export class GraveField {
  readonly root = new THREE.Group();
  private readonly geos = new Map<string, THREE.BufferGeometry>();
  private readonly flagMats = new Map<string, THREE.MeshToonMaterial>();
  private readonly flagTexture: (nationId: string) => THREE.Texture | null;
  private readonly pictureTexture: (url: string, onLoad: () => void, onError: () => void) => THREE.Texture;
  /** Textures made from asset URLs: owned here, disposed once in dispose(). */
  private readonly urlTextures = new Map<string, THREE.Texture>();
  private readonly failedUrls = new Set<string>();
  private readonly graves = new Map<string, Grave>();
  private readonly slabGeo = this.geo('slab', () =>
    new THREE.BoxGeometry(1.1, 0.9, 0.28).translate(0, 0.45, 0),
  );
  private readonly capGeo = this.geo('cap', () =>
    new THREE.CylinderGeometry(0.55, 0.55, 0.28, 16, 1, false, -HALF, Math.PI)
      .rotateX(-HALF)
      .translate(0, 0.9, 0),
  );
  private readonly mat = this.toon('#9aa0aa');
  private readonly woodMat = this.toon('#8b5a2b');
  private readonly moundMat = this.toon('#6b4a2b');
  private readonly oliveMat = this.toon('#5a6b3a');
  private readonly plainMats = [this.mat, this.woodMat, this.moundMat, this.oliveMat];

  constructor(
    opts: {
      flagTexture?: (nationId: string) => THREE.Texture | null;
      pictureTexture?: (url: string, onLoad: () => void, onError: () => void) => THREE.Texture;
    } = {},
  ) {
    this.root.name = 'graves-root';
    this.flagTexture = opts.flagTexture ?? defaultFlagTexture;
    this.pictureTexture = opts.pictureTexture ?? defaultPictureTexture;
  }

  /** The one material showing the picture at `url`: plain light colour until it has loaded. */
  private pictureMat(url: string): THREE.MeshToonMaterial {
    const key = `url:${url}`;
    const cached = this.flagMats.get(key);
    if (cached) return cached;
    const m = new THREE.MeshToonMaterial({
      color: PICTURE_LOADING_COLOR,
      side: THREE.DoubleSide,
      gradientMap: getToonGradientMap(),
    });
    this.flagMats.set(key, m);
    const tex: THREE.Texture = this.pictureTexture(
      url,
      () => {
        const { width, height } = tex.image as { width: number; height: number };
        const crop = squareCrop(width, height);
        tex.repeat.set(...crop.repeat);
        tex.offset.set(...crop.offset);
        m.color.set('#ffffff');
        m.map = tex;
        m.needsUpdate = true;
      },
      () => this.pictureFailed(url),
    );
    this.urlTextures.set(url, tex);
    return m;
  }

  /** Broken or missing picture: rebuild the standing graves that show it, without it. */
  private pictureFailed(url: string): void {
    this.failedUrls.add(url);
    for (const { obj, look, sinkT } of this.graves.values()) {
      if (sinkT !== null || (look.pictureUrl !== url && look.flagUrl !== url)) continue;
      obj.clear(); // meshes share geometry and materials, so there is nothing to dispose
      obj.userData.style = this.build(obj, look);
    }
  }

  /** Shared geometry, built once on first use and disposed only in dispose(). */
  private geo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.geos.get(key);
    if (!g) this.geos.set(key, (g = make()));
    return g;
  }

  private toon(color: string): THREE.MeshToonMaterial {
    return new THREE.MeshToonMaterial({
      color,
      gradientMap: getToonGradientMap(),
    });
  }

  private flagMat(map: THREE.Texture): THREE.MeshToonMaterial {
    let m = this.flagMats.get(map.uuid);
    if (!m) {
      m = new THREE.MeshToonMaterial({
        map,
        side: THREE.DoubleSide,
        gradientMap: getToonGradientMap(),
      });
      this.flagMats.set(map.uuid, m);
    }
    return m;
  }

  /** Fill `obj` with the style's meshes; returns the style actually built. */
  private build(obj: THREE.Group, look: GraveLook): GraveStyle | 'picture' {
    const part = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): void => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      obj.add(mesh);
    };
    const box = (w: number, h: number, d: number) =>
      this.geo(`box${w}x${h}x${d}`, () => new THREE.BoxGeometry(w, h, d));
    if (look.pictureUrl && !this.failedUrls.has(look.pictureUrl)) {
      part(box(0.12, 1.2, 0.12), this.woodMat, 0, 0.6);
      part(box(0.8, 0.8, 0.05), this.pictureMat(look.pictureUrl), 0, 1.0);
      return 'picture';
    }
    switch (look.style) {
      case 'cross':
        part(box(0.18, 1.3, 0.14), this.woodMat, 0, 0.65);
        part(box(0.8, 0.16, 0.14), this.woodMat, 0, 0.9);
        return 'cross';
      case 'flag': {
        const cloth = look.flagUrl && !this.failedUrls.has(look.flagUrl)
          ? this.pictureMat(look.flagUrl)
          : (() => {
              const tex = this.flagTexture(look.nationId);
              return tex && this.flagMat(tex);
            })();
        if (!cloth) break;
        part(
          this.geo('pole', () => new THREE.CylinderGeometry(0.04, 0.04, 1.6, 8)),
          this.mat,
          0,
          0.8,
        );
        part(
          this.geo('flag', () => new THREE.PlaneGeometry(0.75, 0.75)),
          cloth,
          0.4,
          1.6 - 0.375,
        );
        return 'flag';
      }
      case 'statue': {
        let sphere = true;
        try {
          sphere = getNationDef(look.nationId).shape === 'sphere';
        } catch {
          /* unknown nation: sphere */
        }
        part(box(0.9, 0.3, 0.9), this.mat, 0, 0.15);
        if (sphere)
          part(
            this.geo('statue', () => new THREE.SphereGeometry(0.45, 16, 12)),
            this.mat,
            0,
            0.75,
          );
        else part(box(0.8, 0.8, 0.8), this.mat, 0, 0.7);
        return 'statue';
      }
      case 'obelisk':
        part(
          this.geo('shaft', () => new THREE.CylinderGeometry(0.15, 0.3, 1.6, 4)),
          this.mat,
          0,
          0.8,
        );
        part(
          this.geo('tip', () => new THREE.CylinderGeometry(0, 0.15, 0.3, 4)),
          this.mat,
          0,
          1.75,
        );
        return 'obelisk';
      case 'helmet': {
        const half = (r: number, m: THREE.Material, y: number, sy: number) =>
          part(
            this.geo(`half${r}:${sy}`, () =>
              new THREE.SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, HALF).scale(1, sy, 1),
            ),
            m,
            0,
            y,
          );
        half(0.6, this.moundMat, 0, 0.35 / 0.6);
        half(0.32, this.oliveMat, 0.35, 1);
        part(
          this.geo('brim', () => new THREE.CylinderGeometry(0.42, 0.42, 0.04, 16)),
          this.oliveMat,
          0,
          0.37,
        );
        return 'helmet';
      }
    }
    part(this.slabGeo, this.mat);
    part(this.capGeo, this.mat);
    return 'headstone';
  }

  has(unitId: string): boolean {
    return this.graves.has(unitId);
  }

  add(
    unitId: string,
    pos: Vec3,
    grid: VoxelGrid,
    waterLevel: number,
    animate: boolean,
    look: GraveLook = { style: 'headstone', nationId: '' },
    viewer: number | null = null,
  ): boolean {
    if (this.graves.has(unitId)) return true;
    const restY = findGraveRestY(grid, pos.x, pos.y, pos.z, waterLevel);
    if (restY === null) return false;

    const obj = new THREE.Group();
    obj.name = 'grave';
    obj.userData.style = this.build(obj, look);
    obj.position.set(pos.x, animate ? restY + DROP_HEIGHT : restY, pos.z);
    this.root.add(obj);
    this.graves.set(unitId, {
      obj,
      restY,
      dropT: animate ? 0 : null,
      vy: 0,
      sinkT: null,
      sinkMats: [],
      sinkSrc: [],
      seenBy: new Set(viewer === null ? [] : [viewer]),
      look,
    });
    return true;
  }

  /** Shows each grave only to viewers who have seen its spot (a null viewer sees all). */
  syncVisibility(viewer: number | null, canSee: (pos: Vec3) => boolean): void {
    for (const g of this.graves.values()) {
      if (viewer !== null && canSee(g.obj.position)) g.seenBy.add(viewer);
      g.obj.visible = viewer === null || g.seenBy.has(viewer);
    }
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
        g.sinkMats.forEach((m, i) => {
          m.opacity = Math.max(0, 1 - g.sinkT! / SINK_SECONDS);
          const src = g.sinkSrc[i] as THREE.MeshToonMaterial;
          const c = m as THREE.MeshToonMaterial;
          if (c.map !== src.map) {
            c.map = src.map; // the picture loaded after the sink started
            c.color.copy(src.color);
            c.needsUpdate = true;
          }
        });
        if (g.sinkT >= SINK_SECONDS) this.remove(unitId, g);
        continue;
      }

      const rest = findGraveRestY(grid, p.x, p.y, p.z, waterLevel);
      if (rest === null) {
        // Void or water: sink away on private fading materials, one per mesh
        g.sinkT = 0;
        for (const child of g.obj.children as THREE.Mesh[]) {
          g.sinkSrc.push(child.material as THREE.Material);
          const m = (child.material as THREE.Material).clone();
          m.transparent = true;
          g.sinkMats.push(m);
          child.material = m;
        }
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
    for (const g of this.geos.values()) g.dispose();
    for (const m of [...this.plainMats, ...this.flagMats.values()]) m.dispose();
    for (const t of this.urlTextures.values()) t.dispose();
  }

  /** Takes one grave away: its ball is alive again (the practice range). */
  lift(unitId: string): void {
    const g = this.graves.get(unitId);
    if (g) this.remove(unitId, g);
  }

  private remove(unitId: string, g: Grave): void {
    this.root.remove(g.obj);
    for (const m of g.sinkMats) m.dispose();
    this.graves.delete(unitId);
  }
}
