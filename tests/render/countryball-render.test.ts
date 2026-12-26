import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { assetUrl } from '../../src/net/TeamLibraryFormat';
import * as THREE from 'three';
import { ROSTER, getNationDef, registerCustomNations, clearCustomNations } from '../../src/sim/game/Roster';
import { BALL_SCALE, EyeState, scaleBallSize, UNIT_COLLISION_RADIUS, UnitState } from '../../src/sim/game/Types';
import {
  getBoxFlagMaterials,
  getFlagPalette,
  getFlatFlagTexture,
  getMiniFlagDataUrl,
  getSphereFlagTexture,
  getToonGradientMap,
} from '../../src/render/FlagCanvas';
import {
  BALL_MODEL_RADIUS,
  CountryballMesh,
  createBeveledBoxGeometry,
  createSmoothOutlineMesh,
} from '../../src/render/CountryballMesh';
import { NameplateSprite } from '../../src/render/NameplateSprite';
import { SKIN_IDS } from '../../src/sim/game/Skins';

interface RecordedCanvasOp {
  op: string;
  fillStyle?: string;
  args: unknown[];
}

interface MockCanvasElement {
  width: number;
  height: number;
  ops: RecordedCanvasOp[];
  getContext(kind: string): CanvasRenderingContext2D | null;
  toDataURL(type?: string): string;
}

function createMockCanvasElement(): MockCanvasElement {
  const ops: RecordedCanvasOp[] = [];
  const state = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineJoin: 'miter',
    font: '10px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  };

  const ctx = {
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v: string) {
      state.fillStyle = v;
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v: string) {
      state.strokeStyle = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(v: number) {
      state.lineWidth = v;
    },
    get lineJoin() {
      return state.lineJoin;
    },
    set lineJoin(v: string) {
      state.lineJoin = v;
    },
    get font() {
      return state.font;
    },
    set font(v: string) {
      state.font = v;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(v: string) {
      state.textAlign = v;
    },
    get textBaseline() {
      return state.textBaseline;
    },
    set textBaseline(v: string) {
      state.textBaseline = v;
    },
    clearRect: (...args: unknown[]) => ops.push({ op: 'clearRect', args }),
    fillRect: (...args: unknown[]) => ops.push({ op: 'fillRect', fillStyle: state.fillStyle, args }),
    beginPath: () => ops.push({ op: 'beginPath', args: [] }),
    closePath: () => ops.push({ op: 'closePath', args: [] }),
    moveTo: (...args: unknown[]) => ops.push({ op: 'moveTo', args }),
    lineTo: (...args: unknown[]) => ops.push({ op: 'lineTo', args }),
    quadraticCurveTo: (...args: unknown[]) => ops.push({ op: 'quadraticCurveTo', args }),
    bezierCurveTo: (...args: unknown[]) => ops.push({ op: 'bezierCurveTo', args }),
    arc: (...args: unknown[]) => ops.push({ op: 'arc', args }),
    fill: () => ops.push({ op: 'fill', fillStyle: state.fillStyle, args: [] }),
    stroke: () => ops.push({ op: 'stroke', fillStyle: state.strokeStyle, args: [] }),
    clip: () => ops.push({ op: 'clip', args: [] }),
    save: () => ops.push({ op: 'save', args: [] }),
    restore: () => ops.push({ op: 'restore', args: [] }),
    translate: (...args: unknown[]) => ops.push({ op: 'translate', args }),
    rotate: (...args: unknown[]) => ops.push({ op: 'rotate', args }),
    fillText: (...args: unknown[]) => ops.push({ op: 'fillText', fillStyle: state.fillStyle, args }),
    strokeText: (...args: unknown[]) => ops.push({ op: 'strokeText', fillStyle: state.strokeStyle, args }),
    drawImage: (...args: unknown[]) => ops.push({ op: 'drawImage', args }),
  } as unknown as CanvasRenderingContext2D;

  const canvas: MockCanvasElement = {
    width: 0,
    height: 0,
    ops,
    getContext(kind: string) {
      return kind === '2d' ? ctx : null;
    },
    toDataURL(type = 'image/png') {
      return `data:${type};base64,MOCK_${canvas.width}x${canvas.height}_${ops.length}`;
    },
  };
  return canvas;
}

function makeUnitState(nationId: string, overrides: Partial<UnitState> = {}): UnitState {
  return {
    id: `unit-${nationId}`,
    teamIndex: 0,
    nationId,
    name: nationId,
    hp: 100,
    maxHp: 100,
    alive: true,
    poisoned: false,
    frozen: false,
    pos: { x: 40, y: 20, z: 40 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0.6,
    aimYaw: 0.6,
    aimPitch: 0.25,
    grounded: true,
    settled: true,
    sleepTimer: 0,
    fallStartY: 20,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    ...overrides,
  };
}

let createdCanvases: MockCanvasElement[] = [];
const originalDocument = globalThis.document;

beforeAll(() => {
  createdCanvases = [];
  (globalThis as unknown as { document: unknown }).document = {
    createElement(tag: string) {
      if (tag === 'canvas') {
        const c = createMockCanvasElement();
        createdCanvases.push(c);
        return c;
      }
      throw new Error(`Unexpected tag: ${tag}`);
    },
  };
});

afterAll(() => {
  (globalThis as unknown as { document: unknown }).document = originalDocument;
});

describe('FlagCanvas', () => {
  it('getFlagPalette returns [] without getImageData, else distinct colors most frequent first', () => {
    expect(getFlagPalette('poland')).toEqual([]);

    const canvas = getFlatFlagTexture('poland').image as HTMLCanvasElement;
    const ctx = canvas.getContext('2d') as unknown as Record<string, unknown>;
    ctx.getImageData = (_x: number, y: number) => ({
      data: y < canvas.height / 2 ? [255, 255, 255, 255] : [220, 20, 60, 255],
    });
    expect(getFlagPalette('poland')).toEqual(['#dc143c', '#ffffff']);
    expect(getFlagPalette('poland', 1)).toEqual(['#dc143c']);
    delete ctx.getImageData;
  });

  it('globally caches sphere, box, flat, and mini flags for all 26 nations with SRGBColorSpace', () => {
    expect(ROSTER).toHaveLength(26);

    for (const nation of ROSTER) {
      const tex1 = getSphereFlagTexture(nation.id);
      const tex2 = getSphereFlagTexture(nation.id);
      expect(tex1).toBe(tex2);
      expect(tex1.colorSpace).toBe(THREE.SRGBColorSpace);

      const url1 = getMiniFlagDataUrl(nation.id);
      const url2 = getMiniFlagDataUrl(nation.id);
      expect(url1).toBe(url2);
      expect(url1.startsWith('data:image/png;base64,')).toBe(true);
    }

    for (const boxId of ['israel', 'kazakhstan', 'reichtangle']) {
      const mats1 = getBoxFlagMaterials(boxId);
      const mats2 = getBoxFlagMaterials(boxId);
      expect(mats1).toBe(mats2);
      expect(mats1).toHaveLength(6);
      for (const m of mats1) {
        expect(m).toBeInstanceOf(THREE.MeshToonMaterial);
        expect(m.map?.colorSpace).toBe(THREE.SRGBColorSpace);
      }
    }

    const nepalFlat1 = getFlatFlagTexture('nepal');
    const nepalFlat2 = getFlatFlagTexture('nepal');
    expect(nepalFlat1).toBe(nepalFlat2);
    expect(nepalFlat1.colorSpace).toBe(THREE.SRGBColorSpace);

    expect(() => getSphereFlagTexture('atlantis')).toThrow();
  });

  const fills = (canvas: unknown) =>
    new Set((canvas as MockCanvasElement).ops.filter((o) => o.op === 'fill' || o.op === 'fillRect').map((o) => o.fillStyle));

  it('every nation draws a real flag in every mode (two or more colours, never the grey fallback)', () => {
    for (const nation of ROSTER) {
      for (const tex of [getSphereFlagTexture(nation.id), getFlatFlagTexture(nation.id)]) {
        const used = fills(tex.image);
        expect(used.size, nation.id).toBeGreaterThanOrEqual(2);
        expect(used.has('#dddddd'), nation.id).toBe(false);
      }
    }
  });

  it('mexico mini flag draws an emblem colour Italy does not use', () => {
    getMiniFlagDataUrl('mexico'); // mini canvases are cached and not kept on a texture: find it among createdCanvases
    const mini = createdCanvases.find((c) => c.width === 64 && c.height === 42 && fills(c).has('#006847'));
    expect(mini).toBeDefined();
    expect(fills(mini).has('#8c5a2b')).toBe(true); // eagle brown; Italy's flag never uses it
  });

  // x-extent of every path (and fillRect) painted in `color`, by fill or stroke
  const emblemXs = (canvas: unknown, color: string): number[] => {
    const xs: number[] = [];
    let path: number[] = [];
    for (const o of (canvas as MockCanvasElement).ops) {
      const a = o.args as number[];
      if (o.op === 'beginPath') path = [];
      else if (o.op === 'moveTo' || o.op === 'lineTo') path.push(a[0]);
      else if (o.op === 'arc') path.push(a[0] - a[2], a[0] + a[2]);
      else if ((o.op === 'fill' || o.op === 'stroke') && o.fillStyle === color) xs.push(...path);
      else if (o.op === 'fillRect' && o.fillStyle === color) xs.push(a[0], a[0] + a[2]);
    }
    return xs;
  };

  it('sphere-mode emblems are centred on the front half', () => {
    const cases: [string, string][] = [
      ['switzerland', '#ffffff'], ['turkey', '#ffffff'], ['india', '#000080'], ['south_korea', '#cd2e3a'], ['mexico', '#8c5a2b'],
    ];
    for (const [id, color] of cases) {
      const xs = emblemXs(getSphereFlagTexture(id).image, color);
      expect(xs.length, id).toBeGreaterThan(0);
      expect(Math.min(...xs), id).toBeGreaterThanOrEqual(0.25 * 512);
      expect(Math.max(...xs), id).toBeLessThanOrEqual(0.75 * 512);
    }
  });

  it('draws Poland strictly upside-down canon (red #dc143c on top half, white #f8f8f8 bottom)', () => {
    const polandTex = getSphereFlagTexture('poland');
    const canvas = polandTex.image as unknown as MockCanvasElement;
    expect(canvas.width).toBe(512);
    expect(canvas.height).toBe(256);

    // Background fill is white, then red wobbly rect is drawn across top half (y <= 130)
    const bgFill = canvas.ops.find((o) => o.op === 'fillRect');
    expect(bgFill?.fillStyle).toBe('#f8f8f8');

    const redFillIdx = canvas.ops.findIndex((o) => o.op === 'fill' && o.fillStyle === '#dc143c');
    expect(redFillIdx).toBeGreaterThan(0);

    // Verify all y coordinates of the red polygon stay in the top half (y <= height/2 + jitter)
    const moveAndLines = canvas.ops
      .slice(0, redFillIdx)
      .filter((o) => o.op === 'moveTo' || o.op === 'lineTo');
    expect(moveAndLines.length).toBeGreaterThan(4);
    for (const step of moveAndLines) {
      const y = step.args[1] as number;
      expect(y).toBeLessThanOrEqual(132);
    }
  });
});

describe('Smooth-normal beveled outlines', () => {
  it('extrudes beveled boxes with zero split corners across coincident vertices', () => {
    const beveled = createBeveledBoxGeometry(1.9, 1.9, 1.9, 0.1);
    expect(beveled.groups).toHaveLength(6);

    const thickness = 0.08;
    const outline = createSmoothOutlineMesh(beveled, thickness);
    const srcPos = beveled.getAttribute('position') as THREE.BufferAttribute;
    const outPos = outline.geometry.getAttribute('position') as THREE.BufferAttribute;
    expect(outPos.count).toBe(srcPos.count);

    // Group vertices that shared an identical position in the source geometry
    const groups = new Map<string, number[]>();
    for (let i = 0; i < srcPos.count; i++) {
      const key = `${Math.round(srcPos.getX(i) * 1000)},${Math.round(srcPos.getY(i) * 1000)},${Math.round(srcPos.getZ(i) * 1000)}`;
      let list = groups.get(key);
      if (!list) {
        list = [];
        groups.set(key, list);
      }
      list.push(i);
    }

    // Verify every coincident vertex group remains 100% coincident after smooth-normal extrusion
    let multiVertexGroups = 0;
    for (const indices of groups.values()) {
      if (indices.length > 1) {
        multiVertexGroups++;
        const refX = outPos.getX(indices[0]);
        const refY = outPos.getY(indices[0]);
        const refZ = outPos.getZ(indices[0]);
        for (const idx of indices) {
          expect(outPos.getX(idx)).toBeCloseTo(refX, 5);
          expect(outPos.getY(idx)).toBeCloseTo(refY, 5);
          expect(outPos.getZ(idx)).toBeCloseTo(refZ, 5);
        }
      }
      // Verify outward displacement magnitude equals thickness
      const i0 = indices[0];
      const dx = outPos.getX(i0) - srcPos.getX(i0);
      const dy = outPos.getY(i0) - srcPos.getY(i0);
      const dz = outPos.getZ(i0) - srcPos.getZ(i0);
      expect(Math.hypot(dx, dy, dz)).toBeCloseTo(thickness, 4);
    }
    expect(multiVertexGroups).toBeGreaterThan(20);

    beveled.dispose();
    outline.geometry.dispose();
    (outline.material as THREE.Material).dispose();
  });

  it('extrudes Nepal double-pennant ExtrudeGeometry with zero split corners', () => {
    const nepal = new CountryballMesh('nepal', '#e63946');
    const body = nepal.root.getObjectByName('countryball-body') as THREE.Mesh;
    const outline = body.getObjectByName('ink-outline') as THREE.Mesh;
    expect(body).toBeDefined();
    expect(outline).toBeDefined();

    const srcPos = body.geometry.getAttribute('position') as THREE.BufferAttribute;
    const outPos = outline.geometry.getAttribute('position') as THREE.BufferAttribute;
    expect(outPos.count).toBe(srcPos.count);

    const groups = new Map<string, number[]>();
    for (let i = 0; i < srcPos.count; i++) {
      const key = `${Math.round(srcPos.getX(i) * 1000)},${Math.round(srcPos.getY(i) * 1000)},${Math.round(srcPos.getZ(i) * 1000)}`;
      let list = groups.get(key);
      if (!list) {
        list = [];
        groups.set(key, list);
      }
      list.push(i);
    }

    let sharedCount = 0;
    for (const indices of groups.values()) {
      if (indices.length > 1) {
        sharedCount++;
        const refX = outPos.getX(indices[0]);
        const refY = outPos.getY(indices[0]);
        const refZ = outPos.getZ(indices[0]);
        for (const idx of indices) {
          expect(outPos.getX(idx)).toBeCloseTo(refX, 4);
          expect(outPos.getY(idx)).toBeCloseTo(refY, 4);
          expect(outPos.getZ(idx)).toBeCloseTo(refZ, 4);
        }
      }
    }
    expect(sharedCount).toBeGreaterThan(10);

    nepal.dispose();
  });
});

const NEW_IDS = ['spain', 'mexico', 'netherlands', 'switzerland', 'greece', 'turkey', 'egypt', 'india', 'australia', 'south_korea'];

describe('CountryballMesh', () => {
  it('builds a named prop for each new nation, and the prop fades with the ball', () => {
    for (const id of NEW_IDS) {
      const nation = getNationDef(id);
      const mesh = new CountryballMesh(id, '#e63946');
      const prop = mesh.root.getObjectByName(`acc-${nation.accessory}`);
      expect(prop, id).toBeDefined();
      const mats: THREE.Material[] = [];
      prop!.traverse((o) => { if ((o as THREE.Mesh).isMesh) mats.push((o as THREE.Mesh).material as THREE.Material); });
      expect(mats.length, id).toBeGreaterThan(0);
      mesh.sync(makeUnitState(id), false, 0, 0.35);
      for (const m of mats) expect(m.opacity, id).toBeLessThanOrEqual(0.36);
      mesh.dispose();
    }
  });

  it('new props stay below the top hat and never block the eyes', () => {
    const uk = new CountryballMesh('uk', '#e63946');
    uk.root.updateMatrixWorld(true);
    const hatTop = new THREE.Box3().setFromObject(uk.root.getObjectByName('acc-tophat')!).max.y;
    uk.dispose();
    const ray = new THREE.Raycaster();
    const dirs = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.57, 0.82)]; // front, 35° above
    for (const id of NEW_IDS) {
      const mesh = new CountryballMesh(id, '#e63946');
      mesh.root.updateMatrixWorld(true);
      const prop = mesh.root.getObjectByName(`acc-${getNationDef(id).accessory}`)!;
      expect(new THREE.Box3().setFromObject(prop).max.y, id).toBeLessThanOrEqual(hatTop + 0.05);
      for (const x of [-0.36, 0.36]) {
        const eye = prop.parent!.localToWorld(new THREE.Vector3(x, 1.35, 1.18));
        for (const dir of dirs) {
          ray.set(eye.clone().addScaledVector(dir, 10), dir.clone().negate());
          const blocking = ray.intersectObject(prop, true).filter((h) => h.distance < 10 - 0.23);
          expect(blocking, `${id} eye ${x} from ${dir.y > 0 ? 'above' : 'front'}`).toHaveLength(0);
        }
      }
      mesh.dispose();
    }
  });

  it('a match ball is drawn 0.75 size with its feet on the collision sphere', () => {
    const mesh = new CountryballMesh('poland', '#ffffff', BALL_SCALE);
    expect(mesh.root.scale.x).toBe(0.75);
    const body = mesh.root.getObjectByName('body-group')!;
    expect(mesh.root.scale.y * -body.position.y).toBeCloseTo(UNIT_COLLISION_RADIUS, 9);
    mesh.dispose();
  });

  it('a setup preview ball stays full size', () => {
    const mesh = new CountryballMesh('poland', '#ffffff');
    expect(mesh.root.scale.x).toBe(1);
    mesh.dispose();
  });

  it('constructs all 26 nations, syncs all EyeStates/opacity/alive, and preserves shared flag textures on dispose', () => {
    const toonGrad = getToonGradientMap();
    const gradDisposeSpy = vi.spyOn(toonGrad, 'dispose');

    const eyeStates: EyeState[] = ['idle', 'aiming', 'panic', 'hurt', 'dead'];

    for (const nation of ROSTER) {
      const mesh = new CountryballMesh(nation.id, '#e63946', BALL_SCALE);
      const unit = makeUnitState(nation.id, {
        capsuleRadius: scaleBallSize(nation.capsuleRadius),
        capsuleHeight: scaleBallSize(nation.capsuleHeight),
      });

      // Verify special canon elements
      if (nation.id === 'israel') {
        expect(mesh.root.getObjectByName('israel-hypercube-aura')).toBeDefined();
      }
      if (nation.id === 'nepal') {
        expect(mesh.root.getObjectByName('nepal-teeth')).toBeDefined();
      }

      // Sync across all eye states, active/inactive, moving/airborne, and opacity fade
      for (let i = 0; i < eyeStates.length; i++) {
        unit.eyeState = eyeStates[i];
        unit.vel.x = i % 2 === 0 ? 4.0 : 0;
        unit.grounded = i !== 2;
        mesh.sync(unit, i === 0, i * 0.8 + 0.1, i === 3 ? 0.35 : 1.0);
        expect(mesh.root.visible).toBe(true);
      }

      // Active diamond toggles cleanly and stays >= 1.6 voxels above nameplate sprite (world units)
      mesh.sync(unit, true, 0, 1.0);
      const activeIndicator = mesh.root.getObjectByName('active-diamond-indicator');
      expect(activeIndicator?.visible).toBe(true);
      const diamondWorldY = () => mesh.root.scale.y * activeIndicator!.position.y;
      const nameplateWorldY = unit.capsuleHeight - UNIT_COLLISION_RADIUS + 1.15;
      expect(diamondWorldY() - nameplateWorldY).toBeGreaterThanOrEqual(1.6);
      const unlifted = diamondWorldY();
      mesh.setIndicatorLift(1.8 * (2.4 - 1));
      mesh.sync(unit, true, 0, 1.0);
      expect(diamondWorldY() - unlifted).toBeCloseTo(1.8 * 1.4, 5);
      mesh.setIndicatorLift(0);
      mesh.sync(unit, false, 1.6, 1.0);
      expect(activeIndicator?.visible).toBe(false);

      // Feet ground ring aligned with UNIT_COLLISION_RADIUS (world units)
      const ring = mesh.root.getObjectByName('team-ground-ring');
      expect(ring).toBeDefined();
      expect(mesh.root.scale.y * ring!.position.y).toBeCloseTo(-UNIT_COLLISION_RADIUS + 0.06 * BALL_SCALE, 5);

      // Hides cleanly when !unit.alive
      mesh.sync({ ...unit, alive: false }, false, 2.0, 1.0);
      expect(mesh.root.visible).toBe(false);

      // Spy on shared cached flag texture(s) to guarantee dispose() NEVER disposes them
      const textureSpies: ReturnType<typeof vi.spyOn>[] = [];
      if (nation.shape === 'sphere') {
        textureSpies.push(vi.spyOn(getSphereFlagTexture(nation.id), 'dispose'));
      } else if (nation.shape === 'pennant') {
        textureSpies.push(vi.spyOn(getFlatFlagTexture(nation.id), 'dispose'));
      } else {
        for (const m of getBoxFlagMaterials(nation.id)) {
          if (m.map) {
            textureSpies.push(vi.spyOn(m.map, 'dispose'));
          }
        }
      }

      mesh.dispose();
      // Double-dispose is safe
      mesh.dispose();

      for (const spy of textureSpies) {
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
      }
    }

    expect(gradDisposeSpy).not.toHaveBeenCalled();
    gradDisposeSpy.mockRestore();
  });

  it('fades opacity per-instance on duplicate box nations without affecting each other', () => {
    const israelA = new CountryballMesh('israel', '#e63946');
    const israelB = new CountryballMesh('israel', '#3a86ff');

    const unitA = makeUnitState('israel', { id: 'israel-a' });
    const unitB = makeUnitState('israel', { id: 'israel-b' });

    israelA.sync(unitA, true, 1.0, 0.25);
    israelB.sync(unitB, false, 1.0, 1.0);

    const bodyA = israelA.root.getObjectByName('countryball-body') as THREE.Mesh;
    const bodyB = israelB.root.getObjectByName('countryball-body') as THREE.Mesh;
    const matsA = bodyA.material as THREE.MeshToonMaterial[];
    const matsB = bodyB.material as THREE.MeshToonMaterial[];

    expect(matsA[0]).not.toBe(matsB[0]);
    expect(matsA[0].map).toBe(matsB[0].map); // Shared cached CanvasTexture!
    expect(matsA[0].opacity).toBeCloseTo(0.25, 3);
    expect(matsB[0].opacity).toBeCloseTo(1.0, 3);

    israelA.dispose();
    israelB.dispose();
  });

  it('displays poison-indicator and green emissive tint when poisoned, hides when false or hideActiveIndicators is true, and disposes cleanly', () => {
    const mesh = new CountryballMesh('poland', '#e63946');
    const poisonIndicator = mesh.root.getObjectByName('poison-indicator');
    expect(poisonIndicator).toBeDefined();
    expect(poisonIndicator!.visible).toBe(false);

    const body = mesh.root.getObjectByName('countryball-body') as THREE.Mesh;
    const bodyMat = body.material as THREE.MeshToonMaterial;

    // Healthy unit -> hidden & black emissive
    const healthy = makeUnitState('poland', { poisoned: false, alive: true });
    mesh.sync(healthy, false, 1.0, 1.0, false);
    expect(poisonIndicator!.visible).toBe(false);
    expect(bodyMat.emissive.getHex()).toBe(0x000000);

    // Poisoned unit -> indicator visible & subtle green emissive tint
    const poisoned = makeUnitState('poland', { poisoned: true, alive: true });
    mesh.sync(poisoned, false, 1.5, 1.0, false);
    expect(poisonIndicator!.visible).toBe(true);
    expect(bodyMat.emissive.getHex()).toBe(0x1c5e1c);

    // hideActiveIndicators = true -> hides poison indicator
    mesh.sync(poisoned, true, 2.0, 1.0, true);
    expect(poisonIndicator!.visible).toBe(false);

    // Recovering / !poisoned resets emissive back to black
    mesh.sync(healthy, false, 2.5, 1.0, false);
    expect(poisonIndicator!.visible).toBe(false);
    expect(bodyMat.emissive.getHex()).toBe(0x000000);

    // Dead poisoned unit hides cleanly
    mesh.sync({ ...poisoned, alive: false }, false, 3.0, 1.0, false);
    expect(mesh.root.visible).toBe(false);
    expect(poisonIndicator!.visible).toBe(false);

    expect(() => mesh.dispose()).not.toThrow();
    expect(() => mesh.dispose()).not.toThrow();
  });

  it('displays ice-shell when frozen and overcharge-aura / lowg-aura via activeBuffs, respects FPS hiding, and disposes cleanly', () => {
    const mesh = new CountryballMesh('poland', '#e63946');
    const iceShell = mesh.root.getObjectByName('ice-shell') as THREE.Group;
    const overchargeAura = mesh.root.getObjectByName('overcharge-aura') as THREE.Mesh;
    const lowgAura = mesh.root.getObjectByName('lowg-aura') as THREE.Mesh;

    expect(iceShell).toBeDefined();
    expect(overchargeAura).toBeDefined();
    expect(lowgAura).toBeDefined();

    expect(iceShell.visible).toBe(false);
    expect(overchargeAura.visible).toBe(false);
    expect(lowgAura.visible).toBe(false);

    // Verify ice-shell translucent cyan standard material + edges outline
    const iceCubeMesh = iceShell.children.find((c) => c instanceof THREE.Mesh) as THREE.Mesh;
    const iceEdges = iceShell.children.find((c) => c instanceof THREE.LineSegments) as THREE.LineSegments;
    expect(iceCubeMesh).toBeDefined();
    expect(iceEdges).toBeDefined();
    const iceMat = iceCubeMesh.material as THREE.MeshStandardMaterial;
    expect(iceMat.color.getHexString()).toBe('a5f3fc');
    expect(iceMat.transparent).toBe(true);
    expect(iceMat.opacity).toBeCloseTo(0.42, 3);
    expect(iceMat.roughness).toBeCloseTo(0.15, 3);
    expect(iceMat.depthWrite).toBe(false);

    const overchargeMat = overchargeAura.material as THREE.MeshBasicMaterial;
    expect(overchargeMat.color.getHexString()).toBe('facc15');
    expect(overchargeMat.opacity).toBeCloseTo(0.85, 3);

    const lowgMat = lowgAura.material as THREE.MeshBasicMaterial;
    expect(lowgMat.color.getHexString()).toBe('38bdf8');
    expect(lowgMat.opacity).toBeCloseTo(0.8, 3);

    // Frozen unit (even when inactive) shows ice-shell
    const frozenUnit = makeUnitState('poland', { frozen: true, alive: true });
    mesh.sync(frozenUnit, false, 1.0, 1.0, false);
    expect(iceShell.visible).toBe(true);
    expect(overchargeAura.visible).toBe(false);
    expect(lowgAura.visible).toBe(false);

    // hideActiveIndicator = true hides ice-shell
    mesh.sync(frozenUnit, true, 1.2, 1.0, true);
    expect(iceShell.visible).toBe(false);

    // fullyHiddenForFps (opacity <= 0.01) hides ice-shell
    mesh.sync(frozenUnit, true, 1.3, 0.0, false);
    expect(iceShell.visible).toBe(false);

    // Unfrozen unit hides ice-shell
    const normalUnit = makeUnitState('poland', { frozen: false, alive: true });
    mesh.sync(normalUnit, true, 1.5, 1.0, false);
    expect(iceShell.visible).toBe(false);

    // Active unit with overcharge & lowGravity buffs shows both auras and animates them
    mesh.sync(normalUnit, true, 0.4, 1.0, false, { overcharge: true, lowGravity: true });
    expect(overchargeAura.visible).toBe(true);
    expect(lowgAura.visible).toBe(true);
    expect(lowgAura.position.y).toBeCloseTo(-0.95 + Math.sin(0.4 * 4.2) * 0.12, 2);

    // Inactive unit does NOT show active-unit buffs
    mesh.sync(normalUnit, false, 0.6, 1.0, false, { overcharge: true, lowGravity: true });
    expect(overchargeAura.visible).toBe(false);
    expect(lowgAura.visible).toBe(false);

    // FPS hiding hides both buff auras
    mesh.sync(normalUnit, true, 0.8, 1.0, true, { overcharge: true, lowGravity: true });
    expect(overchargeAura.visible).toBe(false);
    expect(lowgAura.visible).toBe(false);

    mesh.sync(normalUnit, true, 0.9, 0.0, false, { overcharge: true, lowGravity: true });
    expect(overchargeAura.visible).toBe(false);
    expect(lowgAura.visible).toBe(false);

    // Dead unit hides all 3 indicators
    mesh.sync({ ...frozenUnit, alive: false }, true, 1.0, 1.0, false, { overcharge: true, lowGravity: true });
    expect(iceShell.visible).toBe(false);
    expect(overchargeAura.visible).toBe(false);
    expect(lowgAura.visible).toBe(false);

    // Spy on geometry & material disposal of all 3 new visuals
    const spies = [
      vi.spyOn(iceCubeMesh.geometry, 'dispose'),
      vi.spyOn(iceMat, 'dispose'),
      vi.spyOn(iceEdges.geometry, 'dispose'),
      vi.spyOn(iceEdges.material as THREE.Material, 'dispose'),
      vi.spyOn(overchargeAura.geometry, 'dispose'),
      vi.spyOn(overchargeMat, 'dispose'),
      vi.spyOn(lowgAura.geometry, 'dispose'),
      vi.spyOn(lowgMat, 'dispose'),
    ];

    expect(() => mesh.dispose()).not.toThrow();
    expect(() => mesh.dispose()).not.toThrow();
    for (const spy of spies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });
});

describe('NameplateSprite', () => {
  it('only re-bakes and disposes previous CanvasTexture when Math.round(hp) or isActive changes', () => {
    const plate = new NameplateSprite('Poland', 100, '#e63946');
    const mat = plate.sprite.material as THREE.SpriteMaterial;
    const initialTex = mat.map as THREE.CanvasTexture;
    expect(initialTex).toBeInstanceOf(THREE.CanvasTexture);
    expect(initialTex.colorSpace).toBe(THREE.SRGBColorSpace);

    const initialDisposeSpy = vi.spyOn(initialTex, 'dispose');

    // Fractional HP change that rounds to same integer (100) and same isActive (false) -> NO re-bake!
    plate.update(100.3, false, 0);
    plate.update(99.7, false, 0);
    expect(mat.map).toBe(initialTex);
    expect(initialDisposeSpy).not.toHaveBeenCalled();

    // Changing isActive -> re-bakes and disposes previous texture
    plate.update(100, true, 0);
    const activeTex = mat.map as THREE.CanvasTexture;
    expect(activeTex).not.toBe(initialTex);
    expect(initialDisposeSpy).toHaveBeenCalledTimes(1);

    // Changing rounded HP -> re-bakes and disposes previous texture
    const activeDisposeSpy = vi.spyOn(activeTex, 'dispose');
    plate.update(74.6, true, 0);
    const hurtTex = mat.map as THREE.CanvasTexture;
    expect(hurtTex).not.toBe(activeTex);
    expect(activeDisposeSpy).toHaveBeenCalledTimes(1);

    // Dispose cleans up final texture and SpriteMaterial
    const hurtDisposeSpy = vi.spyOn(hurtTex, 'dispose');
    const matDisposeSpy = vi.spyOn(mat, 'dispose');
    plate.dispose();
    expect(hurtDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
    expect(mat.map).toBeNull();

    // Safe no-op after dispose
    plate.update(50, false, 0);
    plate.dispose();
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
  });
});

describe('custom country flags', () => {
  const flag = 'a'.repeat(64) + '.png';
  const def = { name: 'Atl', flag, accessory: 'fez' as const, quips: {} };
  afterEach(() => clearCustomNations());

  it('getters work without Image (node) and key caches on the flag', () => {
    registerCustomNations({ c_atl: def });
    const flagged = getSphereFlagTexture('c_atl');
    expect(() => getFlatFlagTexture('c_atl')).not.toThrow();
    expect(() => getFlagPalette('c_atl')).not.toThrow();
    expect(getMiniFlagDataUrl('c_atl')).toBe(assetUrl(flag));
    registerCustomNations({ c_atl: { ...def, flag: undefined } });
    expect(getMiniFlagDataUrl('c_atl')).toMatch(/^data:/);
    expect(getSphereFlagTexture('c_atl')).not.toBe(flagged);
  });

  it('a custom flag repaints when its image loads', () => {
    const images: Array<{ onload?: () => void; src?: string }> = [];
    vi.stubGlobal('Image', function (this: object) {
      images.push(this);
    });
    try {
      const fresh = 'b'.repeat(64) + '.png'; // a flag no earlier test cached
      registerCustomNations({ c_atl: { ...def, flag: fresh } });
      const tex = getSphereFlagTexture('c_atl');
      expect(images).toHaveLength(1);
      expect(images[0].src).toBe(assetUrl(fresh));
      const version = tex.version;
      images[0].onload!();
      expect(tex.version).toBeGreaterThan(version);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('unknown custom id gets a placeholder', () => {
    expect(() => getSphereFlagTexture('c_missing')).not.toThrow();
    expect(() => getMiniFlagDataUrl('c_missing')).not.toThrow();
    expect(() => new CountryballMesh('c_missing', '#e63946').dispose()).not.toThrow();
  });

  it('builds a sphere ball for a custom id', () => {
    registerCustomNations({ c_atl: def });
    const mesh = new CountryballMesh('c_atl', '#e63946');
    expect(mesh.root.getObjectByName('countryball-body')).toBeDefined();
    mesh.dispose();
  });
});

describe('CountryballMesh facing flip', () => {
  it('eases the drawn yaw over several frames after a +pi/2 to -pi/2 snap', () => {
    const mesh = new CountryballMesh('poland', '#ffffff', BALL_SCALE);
    mesh.sync(makeUnitState('poland', { yaw: Math.PI / 2 }), false, 0, 1);
    const body = mesh.root.getObjectByName('body-group')!;
    const start = body.rotation.y;
    mesh.sync(makeUnitState('poland', { yaw: -Math.PI / 2 }), false, 0.016, 1);
    const first = body.rotation.y;
    expect(first).not.toBeCloseTo(-Math.PI / 2, 1);
    expect(first).not.toBeCloseTo(start, 3);
    for (let i = 0; i < 3; i++) mesh.sync(makeUnitState('poland', { yaw: -Math.PI / 2 }), false, 0.016 * (i + 2), 1);
    expect(body.rotation.y).not.toBeCloseTo(-Math.PI / 2, 1);
    mesh.dispose();
  });
});

describe('CountryballMesh backflip', () => {
  it('playBackflip turns the ball once backwards and ends upright', () => {
    const mesh = new CountryballMesh('poland', '#ffffff', BALL_SCALE);
    // Facing +x, so "behind" is -x.
    const unit = makeUnitState('poland', { yaw: Math.PI / 2, grounded: false });
    const body = mesh.root.getObjectByName('body-group')!;
    const R = BALL_MODEL_RADIUS;
    /** A point of the body, in world space. */
    const at = (y: number) => {
      mesh.root.updateMatrixWorld(true);
      return body.localToWorld(new THREE.Vector3(0, y, 0));
    };
    const expectCentred = () => {
      const c = at(R);
      expect(c.x).toBeCloseTo(unit.pos.x, 4);
      expect(c.y).toBeCloseTo(unit.pos.y, 4);
      expect(c.z).toBeCloseTo(unit.pos.z, 4);
    };

    mesh.sync(unit, false, 10);
    mesh.playBackflip();
    mesh.sync(unit, false, 10);
    expect(body.rotation.x).toBeCloseTo(0, 5);

    mesh.sync(unit, false, 10.225); // quarter turn: the top points backwards
    expectCentred();
    expect(at(2 * R).x).toBeLessThan(unit.pos.x - 0.3);
    expect(at(2 * R).y).toBeCloseTo(unit.pos.y, 4);

    mesh.sync(unit, false, 10.45); // half: upside down, wherever the frames fell
    expectCentred();
    expect(body.rotation.x).toBeCloseTo(-Math.PI, 5);
    expect(at(2 * R).y).toBeLessThan(unit.pos.y);

    // A second call while turning starts over.
    mesh.playBackflip();
    mesh.sync(unit, false, 10.5);
    expect(body.rotation.x).toBeCloseTo(0, 5);

    // Landing early doesn't cut it short.
    const landed = { ...unit, grounded: true };
    mesh.sync(landed, false, 10.95);
    expect(body.rotation.x).toBeCloseTo(-Math.PI, 5);

    mesh.sync(landed, false, 11.6);
    expect(body.rotation.x).toBeCloseTo(0, 5);
    expect(body.position.x).toBe(0);
    expect(body.position.y).toBeCloseTo(-R, 5);
    expect(body.position.z).toBe(0);
    mesh.dispose();
  });
});

describe('ball skins', () => {
  const opsOf = (tex: THREE.Texture) => (tex.image as unknown as MockCanvasElement).ops;
  const skinned = SKIN_IDS.filter((s) => s !== 'classic');

  it('paints each skin over the flag, on its own cached texture', () => {
    const classic = getSphereFlagTexture('france');
    const plain = opsOf(classic).length;
    const painted = new Set<string>();
    for (const skin of skinned) {
      const tex = getSphereFlagTexture('france', skin);
      expect(tex).not.toBe(classic);
      expect(getSphereFlagTexture('france', skin)).toBe(tex);
      expect(opsOf(tex).length).toBeGreaterThan(plain);
      painted.add(JSON.stringify(opsOf(tex).slice(plain)));
    }
    expect(painted.size).toBe(skinned.length);
    expect(opsOf(classic)).toHaveLength(plain);
    expect(getSphereFlagTexture('france', 'classic')).toBe(classic);
  });

  it('dresses sphere, box and flat balls', () => {
    const bodyMaps = (nation: string, skin?: 'tiger') => {
      const mesh = new CountryballMesh(nation, '#fff', 1, skin);
      const body = mesh.root.getObjectByName('countryball-body') as THREE.Mesh;
      const mats = (Array.isArray(body.material) ? body.material : [body.material]) as THREE.MeshToonMaterial[];
      return mats.map((m) => m.map).filter((m) => m !== null); // Nepal's edge has no picture
    };
    expect(bodyMaps('france', 'tiger')).toEqual([getSphereFlagTexture('france', 'tiger')]);
    for (const nation of ['israel', 'kazakhstan', 'reichtangle', 'nepal']) {
      const plain = bodyMaps(nation);
      bodyMaps(nation, 'tiger').forEach((map, i) => expect(map).not.toBe(plain[i]));
    }
  });

  it('shows the skin on the little flag too', () => {
    expect(getMiniFlagDataUrl('france', 'frost')).not.toBe(getMiniFlagDataUrl('france'));
  });

  it('paints over an uploaded flag once it loads', () => {
    const images: Array<{ onload?: () => void }> = [];
    vi.stubGlobal('Image', function (this: object) {
      images.push(this);
    });
    try {
      registerCustomNations({ c_skin: { name: 'Skinland', flag: 'c'.repeat(64) + '.png', accessory: 'none', quips: {} } });
      const ops = opsOf(getSphereFlagTexture('c_skin', 'camo'));
      images[0].onload!();
      const at = ops.findIndex((o) => o.op === 'drawImage');
      expect(ops.slice(at + 1).some((o) => o.op === 'arc')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      clearCustomNations();
    }
  });
});

describe('CountryballMesh shoes', () => {
  it('shows the pair the ball has on at its feet, each in its own colour, a snorkel only with water shoes and a tank only with scuba gear', () => {
    const mesh = new CountryballMesh('poland', '#ffffff', BALL_SCALE);
    const colours = new Set<number>();
    const visible = (name: string) => {
      const o = mesh.root.getObjectByName(name);
      return Boolean(o?.visible);
    };
    // The country editor's preview never calls sync.
    for (const name of ['shoes', 'snorkel', 'spikes', 'tank']) expect(visible(name), name).toBe(false);
    mesh.sync(makeUnitState('poland'), false, 0, 1);
    expect(visible('shoes')).toBe(false);
    for (const kind of ['running_shoes', 'ice_shoes', 'water_shoes', 'climbing_shoes', 'scuba'] as const) {
      mesh.sync(makeUnitState('poland', { shoes: { kind, turns: 2 } }), false, 0, 1);
      expect(visible('shoes'), kind).toBe(true);
      expect(visible('snorkel'), kind).toBe(kind === 'water_shoes');
      expect(visible('spikes'), kind).toBe(kind === 'ice_shoes');
      expect(visible('tank'), kind).toBe(kind === 'scuba');
      const shoe = mesh.root.getObjectByName('shoe') as THREE.Mesh;
      colours.add((shoe.material as THREE.MeshStandardMaterial).color.getHex());
      mesh.root.updateMatrixWorld(true);
      const body = mesh.root.getObjectByName('body-group')!;
      const box = new THREE.Box3().setFromObject(mesh.root.getObjectByName('shoes')!);
      const feet = body.localToWorld(new THREE.Vector3(0, 0, 0)).y;
      expect(Math.abs(box.min.y - feet), kind).toBeLessThan(0.15);
      expect(box.max.y - feet, kind).toBeLessThan(0.8);
    }
    expect(colours.size).toBe(5);
    mesh.sync(makeUnitState('poland'), false, 0, 1);
    expect(visible('shoes')).toBe(false);
    expect(visible('snorkel')).toBe(false);
    expect(visible('tank')).toBe(false);
    mesh.dispose();
  });
});
