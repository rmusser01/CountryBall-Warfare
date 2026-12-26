import { describe, expect, it } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { raycastVoxels } from '../../src/sim/physics/VoxelRaycast';

const mk = () => new EditorSession({ starter: 'flat' } as never);
const Y = mk().grid.getSurfaceY(64, 64);
const ORIGIN = { x: 64.5, y: Y + 30, z: 84.5 };
const d = { x: 0, y: Y + 0.5 - ORIGIN.y, z: 64.5 - ORIGIN.z };
const len = Math.hypot(d.x, d.y, d.z);
const DIR = { x: d.x / len, y: d.y / len, z: d.z / len };

function pass(s: EditorSession, dabs: number): void {
  s.beginStroke();
  for (let i = 0; i < dabs; i++) {
    const hit = raycastVoxels(s.aimGrid, ORIGIN, DIR, 200);
    s.applyDab(s.brushCenter(hit.point, hit.normal), hit.normal, DIR, i === 0);
  }
  s.commitStroke();
}
const same = (a: EditorSession, b: EditorSession) =>
  Buffer.from(a.grid.rawData()).equals(Buffer.from(b.grid.rawData()));

describe('editor strokes aim at the stroke-start grid', () => {
  it('aimGrid lifecycle', () => {
    const s = mk();
    s.tool = 'add';
    s.radius = 2;
    expect(s.aimGrid).toBe(s.grid);
    s.beginStroke();
    const hit = raycastVoxels(s.aimGrid, ORIGIN, DIR, 200);
    s.applyDab(s.brushCenter(hit.point, hit.normal), hit.normal, DIR, true);
    expect(s.grid.getSurfaceY(64, 64)).toBeGreaterThan(Y);
    expect(s.aimGrid.getSurfaceY(64, 64)).toBe(Y);
    expect(s.aimGrid).not.toBe(s.grid);
    s.commitStroke();
    expect(s.aimGrid).toBe(s.grid);
    const raised = s.grid.getSurfaceY(64, 64);
    s.beginStroke();
    expect(s.aimGrid.getSurfaceY(64, 64)).toBe(raised);
  });

  it.each(['add', 'carve', 'tunnel'] as const)('one pass is one cut: %s', (tool) => {
    const A = mk();
    const B = mk();
    for (const s of [A, B]) {
      s.tool = tool;
      s.radius = 2;
      s.shape = 'sphere';
    }
    pass(A, 5);
    pass(B, 1);
    expect(same(A, B)).toBe(true);
    const before = A.grid.getSurfaceY(64, 64);
    pass(A, 1);
    expect(same(A, B)).toBe(false);
    if (tool === 'carve') expect(A.grid.getSurfaceY(64, 64)).toBeLessThan(before);
    if (tool === 'add') expect(A.grid.getSurfaceY(64, 64)).toBeGreaterThan(before);
  });

  it('brushCenter', () => {
    const s = mk();
    s.radius = 2;
    const p = { x: 10, y: 5, z: 10 };
    const n = { x: 0, y: 1, z: 0 };
    s.tool = 'add';
    expect(s.brushCenter(p, n).y).toBeCloseTo(5.9);
    s.tool = 'carve';
    expect(s.brushCenter(p, n).y).toBeCloseTo(4.3);
    s.tool = 'tunnel';
    expect(s.brushCenter(p, n)).toEqual(p);
    s.tool = 'raise';
    expect(s.brushCenter(p, n)).toEqual({ x: 10, y: s.grid.getSurfaceY(10, 10) + 1, z: 10 });
  });

  it('isEditableVoxelCoord', () => {
    const s = mk();
    for (const [x, y, z] of [[0, 5, 64], [127, 5, 64], [64, 5, 0], [64, 0, 64], [64, 62, 64]]) {
      expect(s.isEditableVoxelCoord(x, y, z)).toBe(false);
    }
    for (const [x, y, z] of [[1, 1, 1], [126, 61, 126], [64.9, 5.2, 64.1]]) {
      expect(s.isEditableVoxelCoord(x, y, z)).toBe(true);
    }
  });
});

describe('held Raise', () => {
  const up = { x: 0, y: 1, z: 0 };
  const down = { x: 0, y: -1, z: 0 };
  const raiseSession = () => {
    const s = mk();
    s.tool = 'raise';
    s.radius = 1;
    return s;
  };
  const P = (x: number, z: number) => ({ x, y: Y + 1, z });

  it('rises 8 voxels per second regardless of frame rate', () => {
    const a = raiseSession();
    a.beginStroke();
    for (let i = 0; i < 64; i++) a.holdRaise(1 / 64, P(64.5, 64.5), up, down);
    expect(a.grid.getSurfaceY(64, 64)).toBe(Y + 8);
    const b = raiseSession();
    b.beginStroke();
    for (let i = 0; i < 4; i++) b.holdRaise(0.25, P(40.5, 40.5), up, down);
    expect(b.grid.getSurfaceY(40, 40)).toBe(Y + 8);
  });

  it('clamps a long frame to 0.25 s', () => {
    const s = raiseSession();
    s.beginStroke();
    s.holdRaise(5, P(64.5, 64.5), up, down);
    expect(s.grid.getSurfaceY(64, 64)).toBe(Y + 2);
  });

  it('does nothing after the stroke ends or with another tool', () => {
    const s = raiseSession();
    s.beginStroke();
    s.holdRaise(0.25, P(64.5, 64.5), up, down);
    s.commitStroke();
    const y = s.grid.getSurfaceY(64, 64);
    expect(s.holdRaise(1, P(64.5, 64.5), up, down)).toBe(0);
    expect(s.grid.getSurfaceY(64, 64)).toBe(y);
    const t = raiseSession();
    t.tool = 'add';
    t.beginStroke();
    expect(t.holdRaise(1, P(64.5, 64.5), up, down)).toBe(0);
  });

  it('is one undo step', () => {
    const s = raiseSession();
    s.beginStroke();
    for (let i = 0; i < 8; i++) s.holdRaise(0.125, P(64.5, 64.5), up, down);
    s.commitStroke();
    expect(s.grid.getSurfaceY(64, 64)).toBe(Y + 8);
    s.undo();
    expect(s.grid.getSurfaceY(64, 64)).toBe(Y);
  });
});

describe('hill tools', () => {
  const up = { x: 0, y: 1, z: 0 };
  const down = { x: 0, y: -1, z: 0 };
  const C = 64.5;
  /** Holds the button for `seconds` at the middle of the map. */
  const hold = (s: ReturnType<typeof mk>, tool: 'raise' | 'lower' | 'smooth', seconds: number) => {
    s.tool = tool;
    s.beginStroke();
    for (let i = 0; i < seconds * 32; i++) s.holdRaise(1 / 32, s.brushCenter({ x: C, y: Y + 1, z: C }, up), up, down);
    s.commitStroke();
  };
  const row = (s: ReturnType<typeof mk>) => Array.from({ length: 13 }, (_, i) => s.grid.getSurfaceY(64 + i, 64) - Y);
  const steepest = (h: number[]) => Math.max(...h.slice(1).map((v, i) => Math.abs(v - h[i])));

  it('a Sphere raises a round hill and lowers a round dip; a Cylinder keeps sheer sides', () => {
    const s = mk();
    s.radius = 10;
    hold(s, 'raise', 1);
    const hill = row(s);
    expect([hill[0], hill[10]]).toEqual([8, 0]);
    expect(hill).toEqual([...hill].sort((a, b) => b - a));
    expect(steepest(hill)).toBeLessThanOrEqual(2);

    const dip = mk();
    dip.radius = 10;
    hold(dip, 'lower', 0.5);
    expect(row(dip)[0]).toBe(-4);
    expect(steepest(row(dip))).toBeLessThanOrEqual(1);
    expect(dip.grid.get(64, Y - 4, 64)).toBe(VoxelMaterial.GRASS); // grass stays on top

    const mesa = mk();
    mesa.radius = 5;
    mesa.shape = 'cylinder';
    hold(mesa, 'raise', 1);
    expect(row(mesa).slice(3, 7)).toEqual([8, 8, 8, 0]);
  });

  it('Smooth wears a pillar down into a slope, and undo puts everything back', () => {
    const s = mk();
    const flat = s.grid.rawData().slice();
    s.radius = 4;
    s.shape = 'cube';
    hold(s, 'raise', 1);
    expect(steepest(row(s))).toBe(8);
    s.shape = 'sphere';
    s.radius = 10;
    hold(s, 'smooth', 3);
    const slope = row(s);
    expect(steepest(slope)).toBeLessThanOrEqual(1);
    expect(slope).toEqual([...slope].sort((a, b) => b - a)); // no bumps
    expect(s.grid.get(64, s.grid.getSurfaceY(64, 64), 64)).toBe(VoxelMaterial.GRASS);
    s.undo();
    s.undo();
    expect(Buffer.compare(s.grid.rawData(), flat)).toBe(0);
  });

  it('Smooth leaves flat ground alone, and Lower stops at the bottom of the map', () => {
    const s = mk();
    const flat = s.grid.rawData().slice();
    s.radius = 6;
    hold(s, 'smooth', 1);
    expect(Buffer.compare(s.grid.rawData(), flat)).toBe(0);
    hold(s, 'lower', 10);
    expect(s.grid.get(64, 0, 64)).toBe(VoxelMaterial.BEDROCK);
    expect(s.grid.getSurfaceY(64, 64)).toBe(0);
  });
});
