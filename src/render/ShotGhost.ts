import * as THREE from 'three';
import type { MatchView, WeaponId } from '../sim/game/Types';
import { WEAPONS } from '../sim/game/Weapons';

export interface GhostView {
  phase: MatchView['phase'];
  turnCount: number;
  activeUnitId: string | null;
  projectiles: ReadonlyArray<{
    id: string;
    ownerId: string;
    weaponId: WeaponId;
    pos: { x: number; y: number; z: number };
  }>;
  isLocalPlayerControllingTurn(): boolean;
}

const MAX_DOTS = 240;
const DOT_SPACING = 1.2; // blocks between dots

function dotTexture(): THREE.DataTexture {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - 15.5, y - 15.5);
      if (r > 15) continue;
      data.set(r > 10 ? [25, 30, 55, 255] : [255, 205, 40, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The path each of your balls' last shot actually flew, drawn as a dotted line while that ball aims again.
 * Client only and only your own turns, so fog gives nothing away.
 */
export class ShotGhost {
  readonly points: THREE.Points;
  private readonly trails = new Map<string, { turn: number; shot: string | null; dots: number[] }>();
  private drawn: number[] | null = null;
  private drawnLength = -1;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_DOTS * 3), 3));
    // Gold dots with a dark rim: plain white squares were lost against the sky and the table.
    // A fixed size in pixels, so a dot by the FPS camera cannot cover the crosshair.
    const material = new THREE.PointsMaterial({
      map: dotTexture(),
      size: 11,
      sizeAttenuation: false,
      alphaTest: 0.5,
    });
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

  /** A ball used a weapon: unless it was a tool, its older path is no longer its last shot. */
  fired(unit: string, weapon: WeaponId, turn: number): void {
    if (WEAPONS[weapon].category !== 'utility') this.trailFor(unit, turn);
  }

  private trailFor(unit: string, turn: number): { turn: number; shot: string | null; dots: number[] } {
    let trail = this.trails.get(unit);
    if (!trail || trail.turn !== turn) {
      trail = { turn, shot: null, dots: [] };
      this.trails.set(unit, trail);
    }
    return trail;
  }

  reset(): void {
    this.trails.clear();
    this.drawn = null;
    this.points.visible = false;
  }

  /** Follows the first projectile the ball fires in a turn; clusters and later shots are left out. */
  private record(view: GhostView, unit: string): void {
    for (const p of view.projectiles) {
      // only what you aim and launch yourself: not bombs or meteors dropped from the sky
      if (p.ownerId !== unit || !WEAPONS[p.weaponId].chargeable) continue;
      const trail = this.trailFor(unit, view.turnCount);
      trail.shot ??= p.id;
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
