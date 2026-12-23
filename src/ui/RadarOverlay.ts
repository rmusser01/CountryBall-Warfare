import * as THREE from 'three';
import type { MatchView, RadarScan, Vec3 } from '../sim/game/Types';

const EDGE_MARGIN_PX = 40;
const ARROW_HALF_W = 28;
const ARROW_HALF_H = 34;
const proj = new THREE.Vector3();

/** The scan is shown only to the viewer whose team is the active (scanning) team. */
export function visibleRadarScan(
  view: Pick<MatchView, 'radarScan' | 'activeTeamIndex' | 'teams'>,
  viewerTeam: number | null,
): RadarScan | null {
  // A CPU's scan must never show on a shared hot-seat screen (the viewer index follows the active team).
  if (view.teams[view.activeTeamIndex]?.isCpu) return null;
  return viewerTeam !== null && view.activeTeamIndex === viewerTeam ? view.radarScan : null;
}

/** Screen-edge anchor + CSS rotation (0 = right, 90 = down) for an off-screen world target. */
export function edgeArrow(
  target: Vec3,
  camera: THREE.Camera,
  width: number,
  height: number,
  margin: number,
): { x: number; y: number; angleDeg: number } {
  proj.set(target.x, target.y, target.z).project(camera);
  // Behind the camera the projection is mirrored through the centre.
  const sign = proj.z > 1 ? -1 : 1;
  const nx = proj.x * sign;
  const ny = proj.y * sign;
  let dx = nx * (width / 2);
  let dy = -ny * (height / 2);
  if (Math.hypot(nx, ny) < 1e-6) {
    dx = 0;
    dy = 1;
  }
  const hx = width / 2 - margin;
  const hy = height / 2 - margin;
  const t = Math.min(dx === 0 ? Infinity : hx / Math.abs(dx), dy === 0 ? Infinity : hy / Math.abs(dy));
  return {
    x: width / 2 + dx * t,
    y: height / 2 + dy * t,
    angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
}

/**
 * Pushes edge anchors apart along the margin-inset rectangle perimeter so badges never overlap.
 * Perimeter coordinate runs clockwise from the top-left corner. Results are in input order.
 */
export function spreadAlongEdge(
  anchors: { x: number; y: number }[],
  width: number,
  height: number,
  margin: number,
  gap = 64,
): { x: number; y: number }[] {
  const w = width - 2 * margin;
  const h = height - 2 * margin;
  const total = 2 * (w + h);
  const toS = (p: { x: number; y: number }): number => {
    const dTop = Math.abs(p.y - margin);
    const dRight = Math.abs(p.x - (width - margin));
    const dBottom = Math.abs(p.y - (height - margin));
    const dLeft = Math.abs(p.x - margin);
    const m = Math.min(dTop, dRight, dBottom, dLeft);
    if (m === dTop) return p.x - margin;
    if (m === dRight) return w + (p.y - margin);
    if (m === dBottom) return w + h + (width - margin - p.x);
    return 2 * w + h + (height - margin - p.y);
  };
  const fromS = (s0: number): { x: number; y: number } => {
    const s = ((s0 % total) + total) % total;
    if (s <= w) return { x: margin + s, y: margin };
    if (s <= w + h) return { x: width - margin, y: margin + (s - w) };
    if (s <= 2 * w + h) return { x: width - margin - (s - w - h), y: height - margin };
    return { x: margin, y: height - margin - (s - 2 * w - h) };
  };
  const n = anchors.length;
  const out: { x: number; y: number }[] = new Array(n);
  if (n < 2) return anchors.map((a) => fromS(toS(a)));
  gap = Math.min(gap, total / n);
  const order = anchors.map((a, i) => ({ i, s: toS(a) })).sort((a, b) => a.s - b.s);
  // Start the sweep just after the widest gap (wrap gap included) so crowding at the seam can't be missed.
  let start = 0;
  let widest = order[0].s + total - order[n - 1].s;
  for (let k = 1; k < n; k++) {
    if (order[k].s - order[k - 1].s > widest) {
      widest = order[k].s - order[k - 1].s;
      start = k;
    }
  }
  const seq = Array.from({ length: n }, (_, k) => {
    const o = order[(start + k) % n];
    return { i: o.i, s: o.s + (start + k >= n ? total : 0) };
  });
  for (let k = 1; k < n; k++) seq[k].s = Math.max(seq[k].s, seq[k - 1].s + gap);
  seq[n - 1].s = Math.min(seq[n - 1].s, seq[0].s + total - gap);
  for (let k = n - 2; k >= 1; k--) seq[k].s = Math.min(seq[k].s, seq[k + 1].s - gap);
  for (const o of seq) out[o.i] = fromS(o.s);
  return out;
}

export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Moves an edge arrow perpendicular to its edge until its box clears every HUD panel, then keeps it on screen. */
export function avoidPanels(
  p: { x: number; y: number },
  panels: readonly ScreenRect[],
  width: number,
  height: number,
  margin: number,
): { x: number; y: number } {
  // Nearest inset side, ties in spreadAlongEdge's order: top, right, bottom, left.
  const d = [p.y - margin, width - margin - p.x, height - margin - p.y, p.x - margin].map(Math.abs);
  const side = d.indexOf(Math.min(...d));
  let { x, y } = p;
  // A panel whose push would carry the arrow past the screen centre (a full-screen modal) is ignored, so the arrow stays at its edge.
  // The final clamp can still pull an arrow back over a panel; accepted (R5).
  const pushed = (q: ScreenRect) =>
    side === 0 ? q.bottom + ARROW_HALF_H : side === 1 ? q.left - ARROW_HALF_W : side === 2 ? q.top - ARROW_HALF_H : q.right + ARROW_HALF_W;
  const usable = panels.filter((q) =>
    side === 0 ? pushed(q) <= height / 2 : side === 1 ? pushed(q) >= width / 2 : side === 2 ? pushed(q) >= height / 2 : pushed(q) <= width / 2,
  );
  for (let n = 0; n < usable.length; n++) {
    const r = usable.find(
      (q) => x + ARROW_HALF_W > q.left && x - ARROW_HALF_W < q.right && y + ARROW_HALF_H > q.top && y - ARROW_HALF_H < q.bottom,
    );
    if (!r) break;
    if (side === 0) y = r.bottom + ARROW_HALF_H;
    else if (side === 1) x = r.left - ARROW_HALF_W;
    else if (side === 2) y = r.top - ARROW_HALF_H;
    else x = r.right + ARROW_HALF_W;
  }
  return {
    x: Math.min(Math.max(x, ARROW_HALF_W), width - ARROW_HALF_W),
    y: Math.min(Math.max(y, ARROW_HALF_H), height - ARROW_HALF_H),
  };
}

interface ArrowNodes {
  root: HTMLDivElement;
  glyph: HTMLDivElement;
  label: HTMLDivElement;
}

export class RadarOverlay {
  private readonly layer: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly arrows: ArrowNodes[] = [];
  private readonly target: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(parent: HTMLElement) {
    this.layer = document.createElement('div');
    this.layer.className = 'radar-layer';
    parent.appendChild(this.layer);
    this.hint = document.createElement('div');
    this.hint.className = 'radar-hint';
    this.hint.textContent = 'No hidden enemies';
    this.hint.style.display = 'none';
    this.layer.appendChild(this.hint);
  }

  update(
    scan: RadarScan | null,
    camera: THREE.Camera,
    width: number,
    height: number,
    panels: readonly ScreenRect[] = [],
  ): void {
    // Display only toggles so the CSS fade restarts on each empty scan.
    this.hint.style.display = scan && scan.pings.length === 0 ? '' : 'none';
    const pings = scan ? scan.pings : [];
    while (this.arrows.length < pings.length) this.arrows.push(this.makeArrow());
    const edges: ReturnType<typeof edgeArrow>[] = [];
    if (scan) {
      for (const p of pings) {
        this.target.x = scan.origin.x + Math.cos(p.bearing) * p.distance;
        this.target.y = scan.origin.y;
        this.target.z = scan.origin.z + Math.sin(p.bearing) * p.distance;
        edges.push(edgeArrow(this.target, camera, width, height, EDGE_MARGIN_PX));
      }
    }
    const spread = spreadAlongEdge(edges, width, height, EDGE_MARGIN_PX).map((q) =>
      avoidPanels(q, panels, width, height, EDGE_MARGIN_PX),
    );
    for (let i = 0; i < this.arrows.length; i++) {
      const a = this.arrows[i];
      if (!scan || i >= pings.length) {
        a.root.style.display = 'none';
        continue;
      }
      const p = pings[i];
      const e = edges[i];
      a.root.style.display = '';
      a.root.style.left = `${spread[i].x}px`;
      a.root.style.top = `${spread[i].y}px`;
      a.glyph.style.transform = `rotate(${e.angleDeg}deg)`;
      const text = `~${p.distance}m`;
      if (a.label.textContent !== text) a.label.textContent = text;
    }
  }

  private makeArrow(): ArrowNodes {
    const root = document.createElement('div');
    root.className = 'radar-arrow';
    const glyph = document.createElement('div');
    glyph.className = 'radar-glyph';
    glyph.textContent = '➤';
    const label = document.createElement('div');
    label.className = 'radar-distance';
    root.appendChild(glyph);
    root.appendChild(label);
    this.layer.appendChild(root);
    return { root, glyph, label };
  }

  clear(): void {
    this.hint.style.display = 'none';
    for (const a of this.arrows) this.layer.removeChild(a.root);
    this.arrows.length = 0;
  }

  dispose(): void {
    this.clear();
    this.layer.parentNode?.removeChild(this.layer);
  }
}
