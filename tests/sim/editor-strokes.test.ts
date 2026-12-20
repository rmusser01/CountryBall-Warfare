import { describe, expect, it } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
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
