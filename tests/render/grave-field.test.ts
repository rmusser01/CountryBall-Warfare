import { describe, it, expect, vi } from 'vitest';
import {
  DEATH_EYES_SECONDS,
  GHOST_SECONDS,
  GRAVE_DROP_SECONDS,
  GraveField,
  PICTURE_LOADING_COLOR,
  findGraveRestY,
  squareCrop,
} from '../../src/render/GraveField';
import * as THREE from 'three';
import { ROSTER } from '../../src/sim/game/Roster';
import { DEATH_ANIM_SECONDS, GRAVE_STYLES, VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

/** Bedrock everywhere at y=0; solid y=0..surfaceY inside x,z in [10, 118]. */
function flatGrid(surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 10 && x <= 118 && z >= 10 && z <= 118) {
        for (let y = 1; y < surfaceY; y++) grid.set(x, y, z, VoxelMaterial.DIRT);
        grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

describe('GraveField', () => {
  it('the death timeline fits inside the sim death hold', () => {
    expect(DEATH_EYES_SECONDS + GRAVE_DROP_SECONDS + GHOST_SECONDS).toBeLessThanOrEqual(DEATH_ANIM_SECONDS);
  });

  it('findGraveRestY returns the top of the first solid voxel below', () => {
    const grid = flatGrid(16);
    expect(findGraveRestY(grid, 40.5, 20, 40.5, 6)).toBe(17);
  });

  it('findGraveRestY returns null over the void and at or below the water', () => {
    const grid = flatGrid(16);
    expect(findGraveRestY(grid, 2.5, 20, 2.5, 6)).toBeNull();
    expect(findGraveRestY(grid, 40.5, 20, 40.5, 17)).toBeNull();
  });

  it('adds an unanimated grave at rest height and never reports it as landed', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    expect(f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, false)).toBe(true);
    expect(f.has('t1_u0')).toBe(true);
    expect(f.update(0.1, grid, 6).landed).toHaveLength(0);
    expect(f.root.children[0].position.y).toBeCloseTo(17);
    f.dispose();
  });

  it('an animated grave lands once after GRAVE_DROP_SECONDS', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, true);
    expect(f.root.children[0].position.y).toBeCloseTo(21);
    let landed = 0;
    for (let i = 0; i < 60; i++) landed += f.update(1 / 60, grid, 6).landed.length;
    expect(landed).toBe(1);
    expect(f.root.children[0].position.y).toBeCloseTo(17);
    f.dispose();
  });

  it('falls when the ground is removed and sinks away under rising water', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, false);
    for (let y = 14; y <= 16; y++) grid.set(40, y, 40, VoxelMaterial.AIR);
    for (let i = 0; i < 60; i++) f.update(1 / 60, grid, 6);
    expect(f.root.children[0].position.y).toBeCloseTo(14);
    expect(f.has('t1_u0')).toBe(true);

    for (let i = 0; i < 120; i++) f.update(1 / 60, grid, 30);
    expect(f.has('t1_u0')).toBe(false);
    expect(f.root.children).toHaveLength(0);
    f.dispose();
  });

  it('knock pushes nearby graves outward and leaves far ones alone', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    f.add('near', { x: 41.5, y: 18, z: 40.5 }, grid, 6, false);
    f.add('far', { x: 60.5, y: 18, z: 40.5 }, grid, 6, false);
    const [near, far] = f.root.children;
    f.knock({ x: 40.5, y: 17, z: 40.5 }, 5);
    expect(near.position.x).toBeCloseTo(41.5 + 1.6);
    expect(near.position.z).toBeCloseTo(40.5);
    expect(Math.abs(near.rotation.x) + Math.abs(near.rotation.z)).toBeLessThanOrEqual(0.5 * Math.SQRT2);
    expect(far.position.x).toBeCloseTo(60.5);
    expect(far.position.z).toBeCloseTo(40.5);
    expect(far.rotation.x).toBe(0);
    expect(far.rotation.z).toBe(0);
    f.dispose();
  });

  it('returns false and adds nothing over the void', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    expect(f.add('t1_u0', { x: 2.5, y: 20, z: 2.5 }, grid, 6, true)).toBe(false);
    expect(f.has('t1_u0')).toBe(false);
    expect(f.root.children).toHaveLength(0);
    f.dispose();
  });

  it('clear removes every grave', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    f.add('a', { x: 40.5, y: 18, z: 40.5 }, grid, 6, true);
    f.add('b', { x: 50.5, y: 18, z: 40.5 }, grid, 6, false);
    f.clear();
    expect(f.has('a')).toBe(false);
    expect(f.root.children).toHaveLength(0);
    expect(f.update(1, grid, 6).landed).toHaveLength(0);
    f.dispose();
  });

  describe('styles', () => {
    const tex = new THREE.Texture();
    const mk = (t: THREE.Texture | null = tex) => new GraveField({ flagTexture: () => t });
    const P = { x: 40.5, y: 18, z: 40.5 };
    const meshes = (f: GraveField) => {
      const out: THREE.Mesh[] = [];
      f.root.children[0].traverse((o) => o instanceof THREE.Mesh && out.push(o));
      return out;
    };

    it('builds every grave style', () => {
      const grid = flatGrid(16);
      for (const style of GRAVE_STYLES) {
        const f = mk();
        expect(f.add('u', P, grid, 6, false, { style, nationId: 'reichtangle' })).toBe(true);
        expect(f.root.children[0].userData.style).toBe(style);
        const ms = meshes(f);
        expect(ms.length).toBeGreaterThanOrEqual(2);
        if (style === 'flag') {
          expect(ms.some((m) => (m.material as THREE.MeshToonMaterial).map === tex)).toBe(true);
        }
        f.dispose();
      }
    });

    it('flag grave falls back to a headstone without a texture', () => {
      const f = mk(null);
      f.add('u', P, flatGrid(16), 6, false, {
        style: 'flag',
        nationId: 'reichtangle',
      });
      expect(f.root.children[0].userData.style).toBe('headstone');
      f.dispose();
    });

    it('a statue of a cube nation is a cube', () => {
      const cube = ROSTER.find((n) => n.shape !== 'sphere')!;
      const f = mk();
      f.add('u', P, flatGrid(16), 6, false, {
        style: 'statue',
        nationId: cube.id,
      });
      expect(meshes(f).some((m) => m.geometry instanceof THREE.SphereGeometry)).toBe(false);
      f.dispose();
      const g = mk();
      g.add('u', P, flatGrid(16), 6, false, {
        style: 'statue',
        nationId: 'nope',
      });
      expect(meshes(g).some((m) => m.geometry instanceof THREE.SphereGeometry)).toBe(true);
      g.dispose();
    });

    it('sinking gives each mesh its own material and removal disposes it', () => {
      const f = mk();
      const grid = flatGrid(16);
      f.add('u', P, grid, 6, false, {
        style: 'cross',
        nationId: 'reichtangle',
      });
      const before = meshes(f).map((m) => m.material as THREE.Material);
      f.update(0.01, grid, 17); // water above ground: sink
      const after = meshes(f).map((m) => m.material as THREE.Material);
      expect(new Set(after).size).toBe(after.length);
      after.forEach((m, i) => expect(m).not.toBe(before[i]));
      const spies = after.map((m) => {
        let n = 0;
        m.addEventListener('dispose', () => n++);
        return () => n;
      });
      f.update(5, grid, 17);
      expect(f.has('u')).toBe(false);
      spies.forEach((n) => expect(n()).toBe(1));
      f.dispose();
    });

    it('adding many graves reuses the same geometries', () => {
      const f = mk();
      const grid = flatGrid(16);
      const geoSet = () => {
        const out = new Set<THREE.BufferGeometry>();
        f.root.traverse((o) => o instanceof THREE.Mesh && out.add(o.geometry));
        return out;
      };
      GRAVE_STYLES.forEach((style, i) => {
        f.add(`a${i}`, { x: 20.5 + i * 3, y: 18, z: 40.5 }, grid, 6, false, {
          style,
          nationId: 'reichtangle',
        });
      });
      const first = geoSet();
      GRAVE_STYLES.forEach((style, i) => {
        f.add(`b${i}`, { x: 20.5 + i * 3, y: 18, z: 50.5 }, grid, 6, false, {
          style,
          nationId: 'reichtangle',
        });
      });
      expect(geoSet()).toEqual(first);
      f.clear();
      f.add('c', P, grid, 6, false, { style: 'helmet', nationId: 'reichtangle' });
      for (const g of geoSet()) expect(first.has(g)).toBe(true);
      f.dispose();
    });

    it('dispose never disposes flag textures', () => {
      let n = 0;
      tex.addEventListener('dispose', () => n++);
      const f = mk();
      f.add('u', P, flatGrid(16), 6, false, {
        style: 'flag',
        nationId: 'reichtangle',
      });
      f.dispose();
      expect(n).toBe(0);
    });
  });

  describe('uploaded pictures', () => {
    const tex = () => {
      const t = new THREE.Texture();
      t.image = { width: 64, height: 64 };
      const spy = vi.spyOn(t, 'dispose');
      return { t, spy };
    };

    it('picture grave builds a post and board with the picture texture, disposed with the field', () => {
      const { t, spy } = tex();
      let load = () => {};
      const f = new GraveField({ pictureTexture: (_url, onLoad) => ((load = onLoad), t) });
      f.add('u', { x: 40.5, y: 18, z: 40.5 }, flatGrid(16), 6, false, {
        style: 'cross',
        nationId: 'poland',
        pictureUrl: '/api/library/assets/x.png',
      });
      const obj = f.root.children[0];
      expect(obj.userData.style).toBe('picture');
      load();
      const mats = (obj.children as THREE.Mesh[]).map((m) => m.material as THREE.MeshToonMaterial);
      expect(mats.some((m) => m.map === t && m.side === THREE.DoubleSide)).toBe(true);
      f.add('v', { x: 50.5, y: 18, z: 40.5 }, flatGrid(16), 6, false, {
        style: 'cross',
        nationId: 'poland',
        pictureUrl: '/api/library/assets/x.png',
      });
      f.dispose();
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('flag material is keyed by texture, not nation id', () => {
      const a = new THREE.Texture();
      const b = new THREE.Texture();
      let cur = a;
      const f = new GraveField({ flagTexture: () => cur });
      const used = () =>
        (f.root.children.at(-1)!.children as THREE.Mesh[]).map((m) => (m.material as THREE.MeshToonMaterial).map);
      const look = { style: 'flag' as const, nationId: 'c_x' };
      f.add('u1', { x: 40.5, y: 18, z: 40.5 }, flatGrid(16), 6, false, look);
      expect(used()).toContain(a);
      cur = b;
      f.add('u2', { x: 50.5, y: 18, z: 40.5 }, flatGrid(16), 6, false, look);
      expect(used()).toContain(b);
      expect(used()).not.toContain(a);
      f.dispose();
    });

    it('planted flag uses the team flag url when set', () => {
      const { t } = tex();
      const flagTexture = vi.fn(() => null);
      let load = () => {};
      const f = new GraveField({ flagTexture, pictureTexture: (_url, onLoad) => ((load = onLoad), t) });
      f.add('u', { x: 40.5, y: 18, z: 40.5 }, flatGrid(16), 6, false, {
        style: 'flag',
        nationId: 'poland',
        flagUrl: '/api/library/assets/f.png',
      });
      const obj = f.root.children[0];
      expect(obj.userData.style).toBe('flag');
      load();
      const mats = (obj.children as THREE.Mesh[]).map((m) => m.material as THREE.MeshToonMaterial);
      expect(mats.some((m) => m.map === t)).toBe(true);
      expect(flagTexture).not.toHaveBeenCalled();
      f.dispose();
    });

    /** Loader fake: keeps each url's texture and callbacks so a test can finish or fail the load. */
    const loader = (width = 64, height = 64) => {
      const loads = new Map<string, { t: THREE.Texture; onLoad: () => void; onError: () => void }>();
      const pictureTexture = vi.fn((url: string, onLoad: () => void, onError: () => void) => {
        const t = new THREE.Texture();
        t.image = { width, height };
        loads.set(url, { t, onLoad, onError });
        return t;
      });
      return { pictureTexture, at: (url: string) => loads.get(url)! };
    };
    const URL = '/api/library/assets/x.png';
    const AT = { x: 40.5, y: 18, z: 40.5 };
    const pictureLook = { style: 'cross' as const, nationId: 'poland', pictureUrl: URL };
    const materials = (obj: THREE.Object3D) =>
      (obj.children as THREE.Mesh[]).map((m) => m.material as THREE.MeshToonMaterial);
    const hex = (m: THREE.MeshToonMaterial) => `#${m.color.getHexString()}`;

    it('a picture grave shows a light board until its picture loads', () => {
      const { pictureTexture, at } = loader();
      const f = new GraveField({ pictureTexture });
      f.add('u', AT, flatGrid(16), 6, false, pictureLook);
      const obj = f.root.children[0];
      expect(obj.userData.style).toBe('picture');
      const board = materials(obj)[1];
      expect(board.map).toBeNull();
      expect(hex(board)).toBe(PICTURE_LOADING_COLOR);
      const version = board.version;
      at(URL).onLoad();
      expect(materials(obj)[1]).toBe(board);
      expect(board.map).toBe(at(URL).t);
      expect(hex(board)).toBe('#ffffff');
      expect(board.version).toBeGreaterThan(version); // shader recompiles with the map
      f.dispose();
    });

    it("a broken picture falls back to the team's built-in style and is not fetched again", () => {
      const { pictureTexture, at } = loader();
      const f = new GraveField({ pictureTexture });
      const grid = flatGrid(16);
      f.add('u', AT, grid, 6, false, pictureLook);
      const obj = f.root.children[0];
      const board = materials(obj)[1];
      at(URL).onError();
      expect(obj.userData.style).toBe('cross');
      expect(obj.children).toHaveLength(2);
      expect(materials(obj)).not.toContain(board);
      f.add('v', { x: 50.5, y: 18, z: 40.5 }, grid, 6, false, pictureLook);
      expect(f.root.children[1].userData.style).toBe('cross');
      expect(pictureTexture).toHaveBeenCalledTimes(1);
      f.dispose();
    });

    it('a broken uploaded flag falls back to the country flag', () => {
      const country = new THREE.Texture();
      const { pictureTexture, at } = loader();
      const f = new GraveField({ flagTexture: () => country, pictureTexture });
      f.add('u', AT, flatGrid(16), 6, false, { style: 'flag', nationId: 'poland', flagUrl: URL });
      const obj = f.root.children[0];
      const cloth = materials(obj)[1];
      expect(cloth.map).toBeNull();
      expect(hex(cloth)).toBe(PICTURE_LOADING_COLOR);
      at(URL).onError();
      expect(obj.userData.style).toBe('flag');
      expect(materials(obj)[1].map).toBe(country);
      f.dispose();
    });

    it('a non-square picture is centre-cropped', () => {
      const { pictureTexture, at } = loader(200, 100);
      const f = new GraveField({ pictureTexture });
      f.add('u', AT, flatGrid(16), 6, false, pictureLook);
      at(URL).onLoad();
      expect(at(URL).t.repeat.x).toBe(0.5);
      expect(at(URL).t.offset.x).toBe(0.25);
      expect(squareCrop(200, 100)).toEqual({ repeat: [0.5, 1], offset: [0.25, 0] });
      expect(squareCrop(100, 200)).toEqual({ repeat: [1, 0.5], offset: [0, 0.25] });
      expect(squareCrop(64, 64)).toEqual({ repeat: [1, 1], offset: [0, 0] });
      f.dispose();
    });

    it('a grave sinking before its picture loads gets the picture', () => {
      const { pictureTexture, at } = loader();
      const f = new GraveField({ pictureTexture });
      const grid = flatGrid(16);
      f.add('u', AT, grid, 6, false, pictureLook);
      const obj = f.root.children[0];
      f.update(0.01, grid, 17); // water above ground: sink on clones
      const board = materials(obj)[1];
      expect(board.map).toBeNull();
      at(URL).onLoad();
      f.update(0.01, grid, 17);
      expect(materials(obj)[1]).toBe(board);
      expect(board.map).toBe(at(URL).t);
      expect(hex(board)).toBe('#ffffff');
      f.dispose();
    });

    it('one texture gives one flag material', () => {
      const a = new THREE.Texture();
      const f = new GraveField({ flagTexture: () => a });
      const look = { style: 'flag' as const, nationId: 'c_x' };
      f.add('u1', { x: 40.5, y: 18, z: 40.5 }, flatGrid(16), 6, false, look);
      f.add('u2', { x: 50.5, y: 18, z: 40.5 }, flatGrid(16), 6, false, look);
      const cloth = (i: number) => materials(f.root.children[i]).find((m) => m.map === a);
      expect(cloth(0)).toBeDefined();
      expect(cloth(0)).toBe(cloth(1));
      f.dispose();
    });

    it('half-sphere geometry keys include the height scale', () => {
      // No built-in style reuses a radius with another height, so check the cache keys.
      const f = new GraveField();
      f.add('u', AT, flatGrid(16), 6, false, { style: 'helmet', nationId: 'poland' });
      const keys = [...(f as unknown as { geos: Map<string, unknown> }).geos.keys()].filter((k) => k.startsWith('half'));
      expect(keys.length).toBeGreaterThan(0);
      keys.forEach((k) => expect(k).toMatch(/^half[\d.]+:[\d.]+$/));
      f.dispose();
    });

    it('a sinking grave is not rebuilt when its picture fails', () => {
      const { pictureTexture, at } = loader();
      const f = new GraveField({ pictureTexture });
      const grid = flatGrid(16);
      f.add('sinks', AT, grid, 6, false, pictureLook);
      f.add('stands', { x: 50.5, y: 18, z: 40.5 }, grid, 6, false, pictureLook);
      const [sinks, stands] = f.root.children;
      for (let y = 1; y <= 16; y++) grid.set(40, y, 40, VoxelMaterial.AIR);
      f.update(0.01, grid, 6);
      const before = [...sinks.children];
      at(URL).onError();
      expect(sinks.userData.style).toBe('picture');
      expect(sinks.children).toEqual(before);
      expect(stands.userData.style).toBe('cross');
      f.update(5, grid, 6);
      expect(f.has('sinks')).toBe(false);
      f.dispose();
    });
  });

it('a grave shows only to teams that have seen its spot', () => { // Review Focus 2
  const f = new GraveField(); const grid = flatGrid(16);
  f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, false);
  const g = () => f.root.children[0]; const seen: Array<{ x: number; y: number; z: number }> = [];
  f.syncVisibility(0, (p) => (seen.push({ x: p.x, y: p.y, z: p.z }), true)); expect(g().visible).toBe(true);
  expect(seen[0]).toEqual({ x: 40.5, y: 17, z: 40.5 });
  f.syncVisibility(1, () => false); expect(g().visible).toBe(false);
  f.syncVisibility(2, () => false); expect(g().visible).toBe(false);
  f.syncVisibility(0, () => false); expect(g().visible).toBe(true);
  f.syncVisibility(1, () => true); expect(g().visible).toBe(true);
  f.syncVisibility(null, () => false); expect(g().visible).toBe(true);
  // the team that watched its own ball die keeps the grave even though dead balls give no vision
  f.add('t1_u1', { x: 60.5, y: 18, z: 60.5 }, grid, 6, false, undefined, 1);
  f.syncVisibility(1, () => false); expect(f.root.children[1].visible).toBe(true);
  f.syncVisibility(0, () => false); expect(f.root.children[1].visible).toBe(false);
  f.dispose();
});
});
