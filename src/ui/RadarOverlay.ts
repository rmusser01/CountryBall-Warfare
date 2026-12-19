import * as THREE from 'three';
import type { MatchView, RadarScan, Vec3 } from '../sim/game/Types';

const EDGE_MARGIN_PX = 40;
const proj = new THREE.Vector3();

/** The scan is shown only to the viewer whose team is the active (scanning) team. */
export function visibleRadarScan(
  view: Pick<MatchView, 'radarScan' | 'activeTeamIndex'>,
  viewerTeam: number | null,
): RadarScan | null {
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

interface ArrowNodes {
  root: HTMLDivElement;
  glyph: HTMLDivElement;
  label: HTMLDivElement;
}

export class RadarOverlay {
  private readonly layer: HTMLDivElement;
  private readonly arrows: ArrowNodes[] = [];
  private readonly target: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(parent: HTMLElement) {
    this.layer = document.createElement('div');
    this.layer.className = 'radar-layer';
    parent.appendChild(this.layer);
  }

  update(scan: RadarScan | null, camera: THREE.Camera, width: number, height: number): void {
    const pings = scan ? scan.pings : [];
    while (this.arrows.length < pings.length) this.arrows.push(this.makeArrow());
    for (let i = 0; i < this.arrows.length; i++) {
      const a = this.arrows[i];
      if (!scan || i >= pings.length) {
        a.root.style.display = 'none';
        continue;
      }
      const p = pings[i];
      this.target.x = scan.origin.x + Math.cos(p.bearing) * p.distance;
      this.target.y = scan.origin.y;
      this.target.z = scan.origin.z + Math.sin(p.bearing) * p.distance;
      const e = edgeArrow(this.target, camera, width, height, EDGE_MARGIN_PX);
      a.root.style.display = '';
      a.root.style.left = `${e.x}px`;
      a.root.style.top = `${e.y}px`;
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
    for (const a of this.arrows) this.layer.removeChild(a.root);
    this.arrows.length = 0;
  }

  dispose(): void {
    this.clear();
    this.layer.parentNode?.removeChild(this.layer);
  }
}
