import * as THREE from 'three';
import type { MatchView } from '../sim/game/Types';

export interface GhostView {
  phase: MatchView['phase'];
  turnCount: number;
  activeUnitId: string | null;
  projectiles: ReadonlyArray<{ id: string; ownerId: string; pos: { x: number; y: number; z: number } }>;
  isLocalPlayerControllingTurn(): boolean;
}

const MAX_DOTS = 240;
const DOT_SPACING = 1.2; // blocks between dots

/**
 * The path each of your balls' last shot actually flew, drawn faintly while that ball aims again.
 * Client only and only your own turns, so fog gives nothing away.
 */
export class ShotGhost {
  readonly points: THREE.Points;
  private readonly trails = new Map<string, { turn: number; shot: string; dots: number[] }>();
  private drawn: number[] | null = null;
  private drawnLength = -1;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_DOTS * 3), 3));
    const material = new THREE.PointsMaterial({ color: 0xffffff, size: 0.45, transparent: true, opacity: 0.45 });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false; // the buffer changes under the cached bounds
    this.points.visible = false;
  }

  update(view: GhostView, enabled: boolean): void {
    const unit = view.activeUnitId;
    if (unit && view.isLocalPlayerControllingTurn()) this.record(view, unit);
    const trail = unit ? this.trails.get(unit) : undefined;
    const show =
      enabled && view.phase === 'ACTING' && view.isLocalPlayerControllingTurn() &&
      trail !== undefined && trail.turn !== view.turnCount;
    this.points.visible = show;
    if (show) this.draw(trail.dots);
  }

  reset(): void {
    this.trails.clear();
    this.drawn = null;
    this.points.visible = false;
  }

  /** Follows the first projectile the ball fires in a turn; clusters and later shots are left out. */
  private record(view: GhostView, unit: string): void {
    for (const p of view.projectiles) {
      if (p.ownerId !== unit) continue;
      let trail = this.trails.get(unit);
      if (!trail || trail.turn !== view.turnCount) {
        trail = { turn: view.turnCount, shot: p.id, dots: [] };
        this.trails.set(unit, trail);
      }
      if (p.id !== trail.shot || trail.dots.length >= MAX_DOTS * 3) continue;
      const d = trail.dots;
      const n = d.length;
      if (n && Math.hypot(p.pos.x - d[n - 3], p.pos.y - d[n - 2], p.pos.z - d[n - 1]) < DOT_SPACING) continue;
      d.push(p.pos.x, p.pos.y, p.pos.z);
    }
  }

  private draw(dots: number[]): void {
    if (dots === this.drawn && dots.length === this.drawnLength) return;
    this.drawn = dots;
    this.drawnLength = dots.length;
    const position = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    position.array.set(dots);
    position.needsUpdate = true;
    this.points.geometry.setDrawRange(0, dots.length / 3);
  }
}
