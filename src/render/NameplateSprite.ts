import * as THREE from 'three';
import { UNIT_START_HP } from '../sim/game/Types';

const PLATE_WIDTH = 256;
const PLATE_HEIGHT = 96;
const SPRITE_WORLD_WIDTH = 4.8;
const SPRITE_WORLD_HEIGHT = 1.8;

/** Plates are never shorter than this many CSS px on screen. */
export const NAMEPLATE_MIN_PX = 40;

/** Scale factor (>= 1) that keeps a plate at least NAMEPLATE_MIN_PX tall at `distance`. */
export function nameplateScale(distance: number, fovDeg: number, viewportPx: number): number {
  const worldPerPx = (2 * distance * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, viewportPx);
  return Math.max(1, (NAMEPLATE_MIN_PX * worldPerPx) / SPRITE_WORLD_HEIGHT);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export interface HealthBarLayout {
  scale: number;
  fill: number;
  ghost: number;
  ticks: number[];
  critical: boolean;
}

// Not core/math clamp(v, 0, 1): this turns -0 into 0.
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Pure bar geometry (fractions of bar width); no DOM/three usage. */
export function healthBarLayout(hp: number, ghostHp: number, full = UNIT_START_HP): HealthBarLayout {
  const scale = Math.max(full, hp, ghostHp);
  const ticks: number[] = [];
  for (let v = 10; v < scale; v += 10) ticks.push(v / scale);
  return {
    scale,
    fill: clamp01(hp / scale),
    ghost: clamp01(Math.max(hp, ghostHp) / scale),
    ticks,
    critical: hp > 0 && hp < 25,
  };
}

const FLASH_S = 0.15;
const HOLD_S = 1.0;
const SHRINK_S = 0.3;
const BAR_X = 10;
const BAR_W = 170;
const BAR_Y = 52;
const BAR_H = 24;

/**
 * Billboarded 256×96 canvas sprite displaying a countryball's crisp outlined name,
 * HP readout, and team-color pill. Re-bakes (and strictly disposes the previous
 * CanvasTexture) only when Math.round(hp) or isActive changes.
 */
export class NameplateSprite {
  readonly sprite: THREE.Sprite;

  private readonly unitName: string;
  private readonly teamColor: string;
  private readonly material: THREE.SpriteMaterial;
  private texture: THREE.CanvasTexture | null;

  private lastHp: number;
  private lastPending = 0;
  private lastActive: boolean;
  private ghostStart = 0;
  private dropAt = -Infinity;
  private animating = false;
  private disposed = false;

  constructor(name: string, hp: number, teamColor: string, private readonly full = UNIT_START_HP) {
    this.unitName = name;
    this.teamColor = teamColor;
    this.lastHp = Math.round(hp);
    this.lastActive = false;

    this.texture = this.bakeTexture(this.lastHp, this.lastHp, false, this.lastActive);
    this.material = new THREE.SpriteMaterial({
      map: this.texture,
      transparent: true,
      depthWrite: false,
    });

    this.sprite = new THREE.Sprite(this.material);
    this.sprite.name = `nameplate-${name}`;
    this.sprite.center.set(0.5, 0);
    this.setScale(1);
  }

  setScale(k: number): void {
    this.sprite.scale.set(SPRITE_WORLD_WIDTH * k, SPRITE_WORLD_HEIGHT * k, 1);
  }

  private bakeTexture(
    roundedHp: number,
    ghostHp: number,
    flash: boolean,
    isActive: boolean,
    pending = 0,
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = PLATE_WIDTH;
    canvas.height = PLATE_HEIGHT;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context for NameplateSprite');
    }

    ctx.clearRect(0, 0, PLATE_WIDTH, PLATE_HEIGHT);

    // Crisp outlined unit name along top half
    const displayName =
      this.unitName.length > 14 ? `${this.unitName.slice(0, 13)}…` : this.unitName;
    ctx.font = '900 28px "Trebuchet MS", "Arial Black", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#141414';
    ctx.strokeText(displayName, PLATE_WIDTH * 0.5, 26);
    ctx.fillStyle = isActive ? '#fff4b8' : '#ffffff';
    ctx.fillText(displayName, PLATE_WIDTH * 0.5, 26);

    // Ticked health bar with white flash / yellow ghost for the lost chunk
    const L = healthBarLayout(roundedHp, ghostHp, this.full);
    if (isActive) {
      drawRoundedRectPath(ctx, BAR_X - 4, BAR_Y - 4, BAR_W + 8, BAR_H + 8, 12);
      ctx.fillStyle = '#ffd166';
      ctx.fill();
    }
    drawRoundedRectPath(ctx, BAR_X, BAR_Y, BAR_W, BAR_H, 8);
    ctx.fillStyle = '#2a2a2a';
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = flash ? '#ffffff' : '#ffd166';
    ctx.fillRect(BAR_X, BAR_Y, BAR_W * L.ghost, BAR_H);
    ctx.fillStyle = L.critical || (pending > 0 && roundedHp - pending < 25) ? '#ff2d2d' : this.teamColor;
    ctx.fillRect(BAR_X, BAR_Y, BAR_W * L.fill, BAR_H);
    if (pending > 0) {
      // Paler end of the bar: what comes off when the turn settles
      const kept = clamp01((roundedHp - pending) / L.scale);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.fillRect(BAR_X + BAR_W * kept, BAR_Y, BAR_W * (L.fill - kept), BAR_H);
    }
    ctx.fillStyle = 'rgba(20, 20, 20, 0.6)';
    for (const t of L.ticks) ctx.fillRect(BAR_X + BAR_W * t - 1, BAR_Y, 2, BAR_H);
    ctx.restore();
    drawRoundedRectPath(ctx, BAR_X, BAR_Y, BAR_W, BAR_H, 8);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#141414';
    ctx.stroke();

    // Outlined HP number right of the bar
    // The ghost value, so the number counts down with the bar
    const hpLabel = `${Math.max(0, Math.ceil(ghostHp))}`;
    ctx.font = '900 26px "Trebuchet MS", "Arial Black", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#141414';
    ctx.strokeText(hpLabel, BAR_X + BAR_W + 10, BAR_Y + BAR_H * 0.5 + 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(hpLabel, BAR_X + BAR_W + 10, BAR_Y + BAR_H * 0.5 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Re-bake on HP/active change, and every frame only while the flash/ghost
   * animation runs. Disposes the replaced CanvasTexture immediately.
   */
  update(hp: number, isActive: boolean, now: number, pending = 0): void {
    if (this.disposed) return;

    const roundedHp = Math.round(hp);
    const roundedPending = Math.round(pending);
    const changed =
      roundedHp !== this.lastHp || roundedPending !== this.lastPending || isActive !== this.lastActive;
    if (roundedHp < this.lastHp) {
      // keep the highest ghost if a previous drop is still animating
      this.ghostStart = this.animating ? Math.max(this.ghostStart, this.lastHp) : this.lastHp;
      this.dropAt = now;
    }
    this.lastHp = roundedHp;
    this.lastActive = isActive;
    this.lastPending = roundedPending;

    const age = now - this.dropAt;
    const animNow = this.ghostStart > roundedHp && age < FLASH_S + HOLD_S + SHRINK_S;
    if (!changed && !animNow && !this.animating) return;
    this.animating = animNow;

    let ghostHp = roundedHp;
    if (animNow) {
      const shrink = clamp01((age - FLASH_S - HOLD_S) / SHRINK_S);
      ghostHp = roundedHp + (this.ghostStart - roundedHp) * (1 - shrink);
    }

    const previousTexture = this.texture;
    const flash = animNow && age < FLASH_S;
    const nextTexture = this.bakeTexture(roundedHp, ghostHp, flash, isActive, roundedPending);
    this.texture = nextTexture;
    this.material.map = nextTexture;
    this.material.needsUpdate = true;

    if (previousTexture) {
      previousTexture.dispose();
    }
  }

  /**
   * Dispose the active CanvasTexture and SpriteMaterial cleanly.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.texture) {
      this.texture.dispose();
      this.texture = null;
    }
    this.material.map = null;
    this.material.dispose();
  }
}
