import * as THREE from 'three';

const PLATE_WIDTH = 256;
const PLATE_HEIGHT = 96;
const SPRITE_WORLD_WIDTH = 4.8;
const SPRITE_WORLD_HEIGHT = 1.8;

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
  private lastActive: boolean;
  private disposed = false;

  constructor(name: string, hp: number, teamColor: string) {
    this.unitName = name;
    this.teamColor = teamColor;
    this.lastHp = Math.round(hp);
    this.lastActive = false;

    this.texture = this.bakeTexture(this.lastHp, this.lastActive);
    this.material = new THREE.SpriteMaterial({
      map: this.texture,
      transparent: true,
      depthWrite: false,
    });

    this.sprite = new THREE.Sprite(this.material);
    this.sprite.name = `nameplate-${name}`;
    this.sprite.scale.set(SPRITE_WORLD_WIDTH, SPRITE_WORLD_HEIGHT, 1);
  }

  private bakeTexture(roundedHp: number, isActive: boolean): THREE.CanvasTexture {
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

    // Team-color HP pill along bottom half
    const pillW = isActive ? 140 : 126;
    const pillH = 38;
    const pillX = (PLATE_WIDTH - pillW) * 0.5;
    const pillY = 49;

    // Active highlight halo
    if (isActive) {
      drawRoundedRectPath(ctx, pillX - 4, pillY - 4, pillW + 8, pillH + 8, 22);
      ctx.fillStyle = '#ffd166';
      ctx.fill();
    }

    // Pill fill & thick ink border
    drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 19);
    ctx.fillStyle = this.teamColor;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#141414';
    ctx.stroke();

    // Subtle top sheen inside pill
    drawRoundedRectPath(ctx, pillX + 6, pillY + 4, pillW - 12, 10, 5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fill();

    // Outlined HP number
    const hpLabel = `${Math.max(0, roundedHp)} HP`;
    ctx.font = '900 22px "Trebuchet MS", "Arial Black", system-ui, sans-serif';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#141414';
    ctx.strokeText(hpLabel, PLATE_WIDTH * 0.5, pillY + pillH * 0.5 + 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(hpLabel, PLATE_WIDTH * 0.5, pillY + pillH * 0.5 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Re-bake the nameplate canvas texture ONLY when Math.round(hp) or isActive changes,
   * disposing the replaced CanvasTexture immediately to prevent GPU leaks.
   */
  update(hp: number, isActive: boolean): void {
    if (this.disposed) return;

    const roundedHp = Math.round(hp);
    if (roundedHp === this.lastHp && isActive === this.lastActive) {
      return;
    }

    this.lastHp = roundedHp;
    this.lastActive = isActive;

    const previousTexture = this.texture;
    const nextTexture = this.bakeTexture(roundedHp, isActive);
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
