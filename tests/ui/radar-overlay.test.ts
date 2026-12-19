import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { edgeArrow, spreadAlongEdge, visibleRadarScan } from '../../src/ui/RadarOverlay';

const W = 1600;
const H = 1000;
const M = 40;

function cam(): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(44, 16 / 10);
  c.position.set(0, 0, 0);
  c.lookAt(0, 0, -1);
  c.updateMatrixWorld(true);
  c.updateProjectionMatrix();
  return c;
}

describe('edgeArrow', () => {
  const c = cam();
  it('far right target lands on right edge pointing right', () => {
    const a = edgeArrow({ x: 100, y: 0, z: -10 }, c, W, H, M);
    expect(a.x).toBeCloseTo(W - M, 0);
    expect(Math.abs(a.angleDeg)).toBeLessThan(15);
  });
  it('target straight behind lands on bottom edge pointing down', () => {
    const a = edgeArrow({ x: 0, y: 0, z: 50 }, c, W, H, M);
    expect(a.y).toBeCloseTo(H - M, 0);
    expect(a.angleDeg).toBeCloseTo(90, 0);
  });
  it('behind-right target is not mirrored left', () => {
    const a = edgeArrow({ x: 30, y: 0, z: 50 }, c, W, H, M);
    expect(a.x).toBeGreaterThan(W / 2);
  });
  it('always stays inside the margin rectangle', () => {
    for (const t of [
      { x: 100, y: 0, z: -10 }, { x: -80, y: 20, z: -5 }, { x: 0, y: 0, z: 50 },
      { x: 30, y: 0, z: 50 }, { x: -5, y: -40, z: -100 }, { x: 0, y: 0, z: -100 },
    ]) {
      const a = edgeArrow(t, c, W, H, M);
      expect(a.x).toBeGreaterThanOrEqual(M - 1e-6);
      expect(a.x).toBeLessThanOrEqual(W - M + 1e-6);
      expect(a.y).toBeGreaterThanOrEqual(M - 1e-6);
      expect(a.y).toBeLessThanOrEqual(H - M + 1e-6);
    }
  });
});

describe('visibleRadarScan', () => {
  const scan = { origin: { x: 0, y: 0, z: 0 }, pings: [] };
  const teams = [{ isCpu: false }, { isCpu: false }, { isCpu: true }] as never;
  it('shows only to the active team viewer', () => {
    expect(visibleRadarScan({ radarScan: scan, activeTeamIndex: 0, teams }, 0)).toBe(scan);
    expect(visibleRadarScan({ radarScan: scan, activeTeamIndex: 1, teams }, 0)).toBeNull();
    expect(visibleRadarScan({ radarScan: scan, activeTeamIndex: 0, teams }, null)).toBeNull();
  });
  it('hides a CPU team scan even when the viewer index matches the active team', () => {
    expect(visibleRadarScan({ radarScan: scan, activeTeamIndex: 2, teams }, 2)).toBeNull();
  });
});

describe('spreadAlongEdge', () => {
  const inside = (p: { x: number; y: number }) => {
    expect(p.x).toBeGreaterThanOrEqual(M - 1e-6);
    expect(p.x).toBeLessThanOrEqual(W - M + 1e-6);
    expect(p.y).toBeGreaterThanOrEqual(M - 1e-6);
    expect(p.y).toBeLessThanOrEqual(H - M + 1e-6);
  };
  it('pushes crowded anchors on the left edge at least 64 px apart', () => {
    const out = spreadAlongEdge([{ x: M, y: 500 }, { x: M, y: 510 }], W, H, M);
    expect(Math.abs(out[0].y - out[1].y)).toBeGreaterThanOrEqual(64 - 1e-6);
    out.forEach(inside);
  });
  it('leaves well-separated anchors unchanged, in input order', () => {
    const a = [{ x: W - M, y: 300 }, { x: M, y: 700 }];
    const out = spreadAlongEdge(a, W, H, M);
    expect(out[0].x).toBeCloseTo(a[0].x);
    expect(out[0].y).toBeCloseTo(a[0].y);
    expect(out[1].x).toBeCloseTo(a[1].x);
    expect(out[1].y).toBeCloseTo(a[1].y);
  });
});
