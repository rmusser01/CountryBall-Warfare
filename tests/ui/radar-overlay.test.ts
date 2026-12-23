import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { avoidPanels, edgeArrow, spreadAlongEdge, visibleRadarScan } from '../../src/ui/RadarOverlay';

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

describe('spreadAlongEdge ring', () => {
  // Ring distance between two points on the inset perimeter, measured both ways round.
  const ringD = (w: number, h: number, m: number, W2: number, H2: number) => {
    const tot = 2 * (w + h);
    const toS = (p: { x: number; y: number }) => {
      if (Math.abs(p.y - m) < 1e-6) return p.x - m;
      if (Math.abs(p.x - (W2 - m)) < 1e-6) return w + (p.y - m);
      if (Math.abs(p.y - (H2 - m)) < 1e-6) return w + h + (W2 - m - p.x);
      return 2 * w + h + (H2 - m - p.y);
    };
    return (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const d = Math.abs(toS(a) - toS(b));
      return Math.min(d, tot - d);
    };
  };
  it('arrows straddling the top-left corner keep the gap', () => {
    const out = spreadAlongEdge([{ x: M + 5, y: M }, { x: M, y: M + 5 }], W, H, M);
    expect(ringD(W - 2 * M, H - 2 * M, M, W, H)(out[0], out[1])).toBeGreaterThanOrEqual(64 - 1e-9);
  });
  it('the wrap gap holds too', () => {
    const out = spreadAlongEdge([{ x: 0, y: 0 }, { x: 100, y: 3 }, { x: 100, y: 4 }], 100, 50, 0, 99);
    const d = ringD(100, 50, 0, 100, 50);
    for (let k = 0; k < 3; k++) expect(d(out[k], out[(k + 1) % 3])).toBeGreaterThanOrEqual(99 - 1e-9);
  });
  it('too many arrows shrink the gap evenly', () => {
    const anchors = Array.from({ length: 6 }, (_, i) => ({ x: 100, y: 10 + i }));
    const out = spreadAlongEdge(anchors, 100, 50, 0, 99); // 6 * 99 > 300
    const d = ringD(100, 50, 0, 100, 50);
    for (let k = 0; k < 6; k++) expect(d(out[k], out[(k + 1) % 6])).toBeCloseTo(50, 5);
  });
  it('zero and one anchor return as given', () => {
    expect(spreadAlongEdge([], W, H, M)).toEqual([]);
    expect(spreadAlongEdge([{ x: W - M, y: 300 }], W, H, M)).toEqual([{ x: W - M, y: 300 }]);
  });
});

describe('avoidPanels', () => {
  const team = { left: 14, top: 400, right: 254, bottom: 986 };
  it('left arrow clears the team panel', () =>
    expect(avoidPanels({ x: M, y: 600 }, [team], W, H, M)).toEqual({ x: 282, y: 600 }));
  it('top arrow clears the timer', () =>
    expect(avoidPanels({ x: 800, y: M }, [{ left: 700, top: 12, right: 900, bottom: 110 }], W, H, M)).toEqual({ x: 800, y: 144 }));
  it('clears stacked panels', () =>
    expect(
      avoidPanels({ x: W - M, y: 300 }, [{ left: 1400, top: 14, right: 1586, bottom: 330 }, { left: 1300, top: 250, right: 1586, bottom: 420 }], W, H, M),
    ).toEqual({ x: 1272, y: 300 }));
  it('leaves a clear arrow alone', () => expect(avoidPanels({ x: M, y: 200 }, [team], W, H, M)).toEqual({ x: M, y: 200 }));
  it('a bottom sheet shorter than half the screen still lifts a bottom arrow above it', () =>
    expect(avoidPanels({ x: 800, y: H - M }, [{ left: 0, top: 700, right: 1600, bottom: 1000 }], W, H, M)).toEqual({ x: 800, y: 666 }));
  it('a full-screen modal does not push an arrow across the screen', () =>
    expect(avoidPanels({ x: 800, y: M }, [{ left: 160, top: 36, right: 1440, bottom: 986 }], W, H, M)).toEqual({ x: 800, y: M }));
});
