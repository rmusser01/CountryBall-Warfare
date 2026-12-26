import * as THREE from 'three';
import { getCustomFlag, getNationDef, isCustomNationId } from '../sim/game/Roster';
import { assetUrl } from '../net/TeamLibraryFormat';
import type { SkinId } from '../sim/game/Skins';
import { paintSkin } from './SkinArt';

const SPHERE_W = 512;
const SPHERE_H = 256;
const MINI_W = 64;
const MINI_H = 42;

const sphereTextureCache = new Map<string, THREE.CanvasTexture>();
const boxMaterialsCache = new Map<string, THREE.MeshToonMaterial[]>();
const flatTextureCache = new Map<string, THREE.CanvasTexture>();
const miniDataUrlCache = new Map<string, string>();

let sharedToonGradientMap: THREE.DataTexture | null = null;

/**
 * Shared 4-band cel-shading gradient map for countryball toon materials.
 * Cached once globally for the lifetime of the app.
 */
export function getToonGradientMap(): THREE.DataTexture {
  if (sharedToonGradientMap) {
    return sharedToonGradientMap;
  }
  const data = new Uint8Array([
    158, 158, 158, 255,
    212, 212, 212, 255,
    244, 244, 244, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedToonGradientMap = tex;
  return tex;
}

/** Deterministic FNV-1a string hash. */
function hashSeed(key: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Deterministic PRNG for repeatable MS-Paint hand-drawn wobble. */
function createRng(seedKey: string): () => number {
  let state = hashSeed(seedKey) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for FlagCanvas');
  }
  return { canvas, ctx };
}

function createFlagTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function randSigned(rng: () => number): number {
  return rng() * 2 - 1;
}

/**
 * Draw a slightly hand-drawn rectangle with deterministic MS-Paint edge wobble (±jitter px).
 */
function drawWobblyRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  rng: () => number,
  jitter = 1.5,
): void {
  const stepsX = Math.max(4, Math.min(20, Math.round(Math.abs(w) / 24)));
  const stepsY = Math.max(3, Math.min(16, Math.round(Math.abs(h) / 24)));
  const j = jitter;

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);

  // Top edge (left -> right)
  for (let i = 1; i < stepsX; i++) {
    const px = x + (w * i) / stepsX;
    const py = y + randSigned(rng) * j;
    ctx.lineTo(px, py);
  }
  ctx.lineTo(x + w, y);

  // Right edge (top -> bottom)
  for (let i = 1; i < stepsY; i++) {
    const px = x + w + randSigned(rng) * j;
    const py = y + (h * i) / stepsY;
    ctx.lineTo(px, py);
  }
  ctx.lineTo(x + w, y + h);

  // Bottom edge (right -> left)
  for (let i = stepsX - 1; i >= 1; i--) {
    const px = x + (w * i) / stepsX;
    const py = y + h + randSigned(rng) * j;
    ctx.lineTo(px, py);
  }
  ctx.lineTo(x, y + h);

  // Left edge (bottom -> top)
  for (let i = stepsY - 1; i >= 1; i--) {
    const px = x + randSigned(rng) * j;
    const py = y + (h * i) / stepsY;
    ctx.lineTo(px, py);
  }

  ctx.closePath();
  ctx.fill();
}

/**
 * Draw an angled hand-drawn stripe (great for Union Jack saltires and Nordic crosses).
 */
function drawWobblyStripe(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
  color: string,
  rng: () => number,
  jitter = 1.4,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return;

  const nx = (-dy / len) * (thickness * 0.5);
  const ny = (dx / len) * (thickness * 0.5);
  const steps = Math.max(4, Math.min(18, Math.round(len / 20)));

  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const w = i === 0 || i === steps ? 0 : randSigned(rng) * jitter;
    const px = x0 + dx * t + nx + (nx / (thickness * 0.5 || 1)) * w;
    const py = y0 + dy * t + ny + (ny / (thickness * 0.5 || 1)) * w;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const w = i === 0 || i === steps ? 0 : randSigned(rng) * jitter;
    const px = x0 + dx * t - nx + (nx / (thickness * 0.5 || 1)) * w;
    const py = y0 + dy * t - ny + (ny / (thickness * 0.5 || 1)) * w;
    ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function drawWobblyCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  rng: () => number,
  jitter = 1.2,
): void {
  const segments = 32;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const r = radius + randSigned(rng) * jitter;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function drawWobblyPolygon(
  ctx: CanvasRenderingContext2D,
  points: readonly (readonly [number, number])[],
  fillColor: string,
  rng: () => number,
  jitter = 1.2,
): void {
  if (points.length < 3) return;
  ctx.fillStyle = fillColor;
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % points.length];
    if (i === 0) {
      ctx.moveTo(x0, y0);
    }
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.min(10, Math.round(segLen / 22)));
    const nx = segLen > 0.01 ? -(y1 - y0) / segLen : 0;
    const ny = segLen > 0.01 ? (x1 - x0) / segLen : 0;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const offset = randSigned(rng) * jitter;
      ctx.lineTo(x0 + (x1 - x0) * t + nx * offset, y0 + (y1 - y0) * t + ny * offset);
    }
    ctx.lineTo(x1, y1);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Draw a crisp 11-point Canadian maple leaf silhouette centered at (cx, cy).
 */
function drawMapleLeaf(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
): void {
  // Normalized silhouette vertices in [-1, 1] space
  const pts: readonly (readonly [number, number])[] = [
    [0.0, -0.96],
    [0.16, -0.62],
    [0.34, -0.68],
    [0.26, -0.26],
    [0.54, -0.44],
    [0.56, -0.24],
    [0.86, -0.28],
    [0.72, -0.02],
    [0.84, 0.14],
    [0.44, 0.36],
    [0.48, 0.52],
    [0.08, 0.44],
    [0.07, 0.88],
    [-0.07, 0.88],
    [-0.08, 0.44],
    [-0.48, 0.52],
    [-0.44, 0.36],
    [-0.84, 0.14],
    [-0.72, -0.02],
    [-0.86, -0.28],
    [-0.56, -0.24],
    [-0.54, -0.44],
    [-0.26, -0.26],
    [-0.34, -0.68],
    [-0.16, -0.62],
  ];

  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const px = cx + pts[i][0] * size;
    const py = cy + pts[i][1] * size;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Draw a 6-pointed hollow blue Star of David (two overlapping equilateral triangles).
 */
function drawStarOfDavid(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  lineWidth: number,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'miter';

  for (const offsetAngle of [-Math.PI / 2, Math.PI / 2]) {
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = offsetAngle + (i * Math.PI * 2) / 3;
      const px = cx + Math.cos(a) * radius;
      const py = cy + Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }
}

/**
 * Draw a multi-ray sun disc (for Kazakhstan and Nepal).
 */
function drawRayedSun(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  coreR: number,
  outerR: number,
  rays: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < rays * 2; i++) {
    const angle = (i * Math.PI) / rays - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : coreR;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 0.96, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draw Nepal's iconic white crescent moon + mini upper sun-burst emblem.
 */
function drawNepalMoon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
): void {
  ctx.save();
  // Outer crescent arc via two overlapping circles drawn with paths
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0.12 * Math.PI, 0.88 * Math.PI, false);
  ctx.arc(cx, cy - r * 0.34, r * 0.88, 0.82 * Math.PI, 0.18 * Math.PI, true);
  ctx.closePath();
  ctx.fill();

  // Small star/sun peeking inside crescent bowl
  drawRayedSun(ctx, cx, cy + r * 0.08, r * 0.32, r * 0.56, 8, color);
  ctx.restore();
}

/**
 * Draw Kazakhstan's soaring golden steppe eagle silhouette below the sun.
 */
function drawSteppeEagle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  // Head & body crest
  ctx.moveTo(cx, cy - scale * 0.18);
  // Right sweeping wing
  ctx.bezierCurveTo(
    cx + scale * 0.35,
    cy - scale * 0.12,
    cx + scale * 0.72,
    cy - scale * 0.38,
    cx + scale * 1.02,
    cy - scale * 0.52,
  );
  ctx.bezierCurveTo(
    cx + scale * 0.86,
    cy - scale * 0.06,
    cx + scale * 0.58,
    cy + scale * 0.14,
    cx + scale * 0.16,
    cy + scale * 0.14,
  );
  // Tail fan
  ctx.lineTo(cx + scale * 0.22, cy + scale * 0.42);
  ctx.lineTo(cx, cy + scale * 0.32);
  ctx.lineTo(cx - scale * 0.22, cy + scale * 0.42);
  // Left sweeping wing
  ctx.lineTo(cx - scale * 0.16, cy + scale * 0.14);
  ctx.bezierCurveTo(
    cx - scale * 0.58,
    cy + scale * 0.14,
    cx - scale * 0.86,
    cy - scale * 0.06,
    cx - scale * 1.02,
    cy - scale * 0.52,
  );
  ctx.bezierCurveTo(
    cx - scale * 0.72,
    cy - scale * 0.38,
    cx - scale * 0.35,
    cy - scale * 0.12,
    cx,
    cy - scale * 0.18,
  );
  ctx.closePath();
  ctx.fill();
}

/**
 * Draw Kazakhstan's vertical golden ornamental band (koshkar-muiz stylized motif).
 */
function drawKazakhOrnament(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  const cx = x + w * 0.5;
  const motifCount = Math.max(4, Math.round(h / (w * 1.15)));
  const step = h / motifCount;

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.5, w * 0.14);

  // Thin vertical framing rails
  ctx.fillRect(x + w * 0.08, y + h * 0.04, Math.max(1.5, w * 0.09), h * 0.92);
  ctx.fillRect(x + w * 0.83, y + h * 0.04, Math.max(1.5, w * 0.09), h * 0.92);

  // Repeating horn/diamond scrollwork
  for (let i = 0; i < motifCount; i++) {
    const my = y + step * (i + 0.5);
    const r = Math.min(w * 0.3, step * 0.36);

    ctx.beginPath();
    ctx.moveTo(cx, my - r);
    ctx.lineTo(cx + r, my);
    ctx.lineTo(cx, my + r);
    ctx.lineTo(cx - r, my);
    ctx.closePath();
    ctx.stroke();

    // Small center diamond dot
    ctx.beginPath();
    ctx.arc(cx, my, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Draw a wobbly n-pointed star centred at (cx, cy); the first point is straight up.
 */
function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  points: number,
  color: string,
  rng: () => number,
  jitter = 0.6,
): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  drawWobblyPolygon(ctx, pts, color, rng, jitter);
}

/** Wobbly filled oval (polygon, so recorded coordinates stay in canvas space). */
function drawWobblyOval(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  rng: () => number,
  jitter = 0.8,
): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  drawWobblyPolygon(ctx, pts, color, rng, jitter);
}

/** Filled wobbly half disc (a = start angle, covers 180 degrees). */
function drawWobblyHalfDisc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  a: number,
  color: string,
  rng: () => number,
  jitter: number,
): void {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 12; i++) {
    const t = a + (i / 12) * Math.PI;
    pts.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]);
  }
  drawWobblyPolygon(ctx, pts, color, rng, jitter);
}

/**
 * Stylised eagle of total height H centred at (cx, cy): an oval (Mexico) or shield (Egypt) body plus two wing triangles.
 */
function drawEagle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  H: number,
  color: string,
  body: 'oval' | 'shield',
  rng: () => number,
  jitter: number,
): void {
  for (const s of [-1, 1]) {
    drawWobblyPolygon(
      ctx,
      [
        [cx + s * 0.15 * H, cy - 0.2 * H],
        [cx + s * 0.5 * H, cy - 0.45 * H],
        [cx + s * 0.22 * H, cy + 0.15 * H],
      ],
      color,
      rng,
      jitter,
    );
  }
  if (body === 'oval') {
    drawWobblyOval(ctx, cx, cy + 0.05 * H, 0.2 * H, 0.32 * H, color, rng, jitter);
  } else {
    drawWobblyPolygon(
      ctx,
      [
        [cx - 0.2 * H, cy - 0.25 * H],
        [cx + 0.2 * H, cy - 0.25 * H],
        [cx + 0.2 * H, cy + 0.1 * H],
        [cx, cy + 0.45 * H],
        [cx - 0.2 * H, cy + 0.1 * H],
      ],
      color,
      rng,
      jitter,
    );
  }
  drawWobblyCircle(ctx, cx, cy - 0.33 * H, 0.1 * H, color, rng, jitter * 0.5);
}

/**
 * Flat Union Jack filling the rectangle (x, y, w, h), clipped to it (the diagonals run edge to edge).
 */
function drawUnionJackFlat(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rng: () => number,
  jitter: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.clip();
  drawWobblyStripe(ctx, x, y, x + w, y + h, h * 0.19, '#ffffff', rng, jitter);
  drawWobblyStripe(ctx, x + w, y, x, y + h, h * 0.19, '#ffffff', rng, jitter);
  drawWobblyStripe(ctx, x, y, x + w, y + h, h * 0.08, '#c8102e', rng, jitter * 0.7);
  drawWobblyStripe(ctx, x + w, y, x, y + h, h * 0.08, '#c8102e', rng, jitter * 0.7);
  drawWobblyRect(ctx, x, y + h * 0.35, w, h * 0.3, '#ffffff', rng, jitter);
  drawWobblyRect(ctx, x + w * 0.39, y, w * 0.22, h, '#ffffff', rng, jitter);
  drawWobblyRect(ctx, x, y + h * 0.41, w, h * 0.18, '#c8102e', rng, jitter * 0.7);
  drawWobblyRect(ctx, x + w * 0.43, y, w * 0.14, h, '#c8102e', rng, jitter * 0.7);
  ctx.restore();
}

/**
 * Seamless 3D sphere vertical tricolor helper:
 * Front face is centered at x = W * 0.5 (covering [W*0.25 .. W*0.75]),
 * so leftColor occupies left side, centerColor occupies front & back centers, rightColor occupies right side.
 */
function drawSphereVerticalTricolor(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  leftColor: string,
  centerColor: string,
  rightColor: string,
  rng: () => number,
  jitter: number,
  centerHalfFrac = 0.085,
): void {
  ctx.fillStyle = centerColor;
  ctx.fillRect(0, 0, w, h);

  const frontCenter = w * 0.5;
  const halfC = w * centerHalfFrac;
  const leftStart = w * 0.085;
  const leftEnd = frontCenter - halfC;
  const rightStart = frontCenter + halfC;
  const rightEnd = w - w * 0.085;

  drawWobblyRect(ctx, leftStart, 0, leftEnd - leftStart, h, leftColor, rng, jitter);
  drawWobblyRect(ctx, rightStart, 0, rightEnd - rightStart, h, rightColor, rng, jitter);
}

/**
 * Draw any nation's flag in either equirectangular sphere mode (front center at x = w/2)
 * or standard flat rectangular aspect mode (mini badges / box front faces).
 */
function drawFlagArt(
  ctx: CanvasRenderingContext2D,
  nationId: string,
  w: number,
  h: number,
  mode: 'sphere' | 'flat' | 'mini',
): void {
  const rng = createRng(`${nationId}:${mode}:${w}x${h}`);
  const scale = w / SPHERE_W;
  const jitter = mode === 'mini' ? 0.35 : Math.max(0.9, 1.5 * scale);

  switch (nationId) {
    case 'poland': {
      // /r/polandball canon: UPSIDE-DOWN! RED on top, WHITE on bottom!
      ctx.fillStyle = '#f8f8f8';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, -2, w + 4, h * 0.5 + 2, '#dc143c', rng, jitter);
      break;
    }

    case 'usa': {
      // 13 alternating red & white stripes
      ctx.fillStyle = '#f8f8f8';
      ctx.fillRect(0, 0, w, h);
      const stripeCount = 13;
      const stripeH = h / stripeCount;
      for (let i = 0; i < stripeCount; i += 2) {
        drawWobblyRect(ctx, -2, i * stripeH, w + 4, stripeH + 0.5, '#b22234', rng, jitter * 0.7);
      }

      // Navy canton: equatorial-safe on front-left for spheres, classic top-left for flat/mini
      const cantonX = mode === 'sphere' ? w * 0.31 : 0;
      const cantonY = mode === 'sphere' ? h * 0.21 : 0;
      const cantonW = mode === 'sphere' ? w * 0.195 : w * 0.44;
      const cantonH = mode === 'sphere' ? h * 0.32 : stripeH * 7;
      drawWobblyRect(ctx, cantonX, cantonY, cantonW, cantonH, '#3c3b6e', rng, jitter * 0.8);

      // Crisp white star dots in staggered rows
      ctx.fillStyle = '#ffffff';
      const rows = mode === 'mini' ? 4 : 5;
      const cols = mode === 'mini' ? 5 : 6;
      const starR = Math.max(1.1, Math.min(cantonW, cantonH) * (mode === 'mini' ? 0.065 : 0.042));
      for (let r = 0; r < rows; r++) {
        const isOffset = r % 2 === 1;
        const count = isOffset ? cols - 1 : cols;
        const sy = cantonY + ((r + 0.7) / (rows + 0.4)) * cantonH;
        for (let c = 0; c < count; c++) {
          const sx =
            cantonX + ((c + (isOffset ? 1.1 : 0.6)) / (cols + 0.2)) * cantonW;
          ctx.beginPath();
          ctx.arc(sx, sy, starR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }

    case 'uk': {
      // Royal blue field
      ctx.fillStyle = '#012169';
      ctx.fillRect(0, 0, w, h);

      if (mode === 'sphere') {
        // Equatorial-safe Union Jack centered on front (w*0.5, h*0.5)
        // plus horizontal wraparound band so sides/back stay authentic
        const cx = w * 0.5;
        const cy = h * 0.5;
        const spanX = w * 0.24;
        const spanY = h * 0.34;

        // White diagonals (front hemisphere)
        drawWobblyStripe(ctx, cx - spanX, cy - spanY, cx + spanX, cy + spanY, h * 0.11, '#ffffff', rng, jitter);
        drawWobblyStripe(ctx, cx + spanX, cy - spanY, cx - spanX, cy + spanY, h * 0.11, '#ffffff', rng, jitter);
        // Red diagonals
        drawWobblyStripe(ctx, cx - spanX, cy - spanY, cx + spanX, cy + spanY, h * 0.045, '#c8102e', rng, jitter * 0.8);
        drawWobblyStripe(ctx, cx + spanX, cy - spanY, cx - spanX, cy + spanY, h * 0.045, '#c8102e', rng, jitter * 0.8);

        // White fimbriation for St George's cross (horizontal equator + front/back meridians)
        drawWobblyRect(ctx, -2, cy - h * 0.11, w + 4, h * 0.22, '#ffffff', rng, jitter);
        drawWobblyRect(ctx, cx - w * 0.055, 0, w * 0.11, h, '#ffffff', rng, jitter);
        drawWobblyRect(ctx, 0, 0, w * 0.055, h, '#ffffff', rng, jitter);
        drawWobblyRect(ctx, w - w * 0.055, 0, w * 0.055, h, '#ffffff', rng, jitter);

        // Red St George's cross
        drawWobblyRect(ctx, -2, cy - h * 0.065, w + 4, h * 0.13, '#c8102e', rng, jitter * 0.8);
        drawWobblyRect(ctx, cx - w * 0.032, 0, w * 0.064, h, '#c8102e', rng, jitter * 0.8);
        drawWobblyRect(ctx, 0, 0, w * 0.032, h, '#c8102e', rng, jitter * 0.8);
        drawWobblyRect(ctx, w - w * 0.032, 0, w * 0.032, h, '#c8102e', rng, jitter * 0.8);
      } else {
        drawUnionJackFlat(ctx, 0, 0, w, h, rng, jitter);
      }
      break;
    }

    case 'france': {
      if (mode === 'sphere') {
        drawSphereVerticalTricolor(ctx, w, h, '#002395', '#f8f8f8', '#ed2939', rng, jitter);
      } else {
        ctx.fillStyle = '#f8f8f8';
        ctx.fillRect(0, 0, w, h);
        drawWobblyRect(ctx, 0, 0, w / 3, h, '#002395', rng, jitter);
        drawWobblyRect(ctx, (w * 2) / 3, 0, w / 3 + 1, h, '#ed2939', rng, jitter);
      }
      break;
    }

    case 'germany': {
      ctx.fillStyle = '#dd0000';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, -2, w + 4, h / 3 + 2, '#181818', rng, jitter);
      drawWobblyRect(ctx, -2, (h * 2) / 3, w + 4, h / 3 + 3, '#ffce00', rng, jitter);
      break;
    }

    case 'russia': {
      ctx.fillStyle = '#0039a6';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, -2, w + 4, h / 3 + 2, '#f8f8f8', rng, jitter);
      drawWobblyRect(ctx, -2, (h * 2) / 3, w + 4, h / 3 + 3, '#d52b1e', rng, jitter);
      break;
    }

    case 'japan': {
      ctx.fillStyle = '#f8f8f8';
      ctx.fillRect(0, 0, w, h);
      const radius = mode === 'sphere' ? h * 0.21 : h * 0.29;
      drawWobblyCircle(ctx, w * 0.5, h * 0.5, radius, '#bc002d', rng, jitter);
      break;
    }

    case 'italy': {
      if (mode === 'sphere') {
        drawSphereVerticalTricolor(ctx, w, h, '#009246', '#f8f8f8', '#ce2b37', rng, jitter);
      } else {
        ctx.fillStyle = '#f8f8f8';
        ctx.fillRect(0, 0, w, h);
        drawWobblyRect(ctx, 0, 0, w / 3, h, '#009246', rng, jitter);
        drawWobblyRect(ctx, (w * 2) / 3, 0, w / 3 + 1, h, '#ce2b37', rng, jitter);
      }
      break;
    }

    case 'brazil': {
      ctx.fillStyle = '#009c3b';
      ctx.fillRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.5;
      const dx = mode === 'sphere' ? w * 0.18 : w * 0.38;
      const dy = mode === 'sphere' ? h * 0.28 : h * 0.38;
      drawWobblyPolygon(
        ctx,
        [
          [cx, cy - dy],
          [cx + dx, cy],
          [cx, cy + dy],
          [cx - dx, cy],
        ],
        '#ffdf00',
        rng,
        jitter,
      );

      const globeR = mode === 'sphere' ? h * 0.165 : h * 0.22;
      drawWobblyCircle(ctx, cx, cy, globeR, '#002776', rng, jitter * 0.7);

      // Curved white "ORDEM" equatorial band clipped inside globe
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, globeR * 0.96, 0, Math.PI * 2);
      ctx.clip();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, globeR * 0.22);
      ctx.beginPath();
      ctx.arc(cx - globeR * 0.2, cy + globeR * 1.18, globeR * 1.45, Math.PI * 1.24, Math.PI * 1.82);
      ctx.stroke();

      if (mode !== 'mini') {
        ctx.fillStyle = '#007a33';
        ctx.font = `bold ${Math.max(7, Math.round(globeR * 0.19))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.save();
        ctx.translate(cx, cy - globeR * 0.04);
        ctx.rotate(0.16);
        ctx.fillText('ORDEM', 0, 0);
        ctx.restore();
      }

      // Tiny white Southern Cross star dots
      ctx.fillStyle = '#ffffff';
      const dotR = Math.max(0.8, globeR * 0.045);
      const stars: readonly (readonly [number, number])[] = [
        [-0.35, 0.28],
        [0.0, 0.36],
        [0.32, 0.24],
        [0.14, 0.52],
        [-0.18, 0.56],
      ];
      for (const [sx, sy] of stars) {
        ctx.beginPath();
        ctx.arc(cx + sx * globeR, cy + sy * globeR, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }

    case 'canada': {
      if (mode === 'sphere') {
        drawSphereVerticalTricolor(ctx, w, h, '#d80621', '#f8f8f8', '#d80621', rng, jitter, 0.115);
      } else {
        ctx.fillStyle = '#f8f8f8';
        ctx.fillRect(0, 0, w, h);
        drawWobblyRect(ctx, 0, 0, w * 0.25, h, '#d80621', rng, jitter);
        drawWobblyRect(ctx, w * 0.75, 0, w * 0.25 + 1, h, '#d80621', rng, jitter);
      }
      const leafSize = mode === 'sphere' ? h * 0.2 : h * 0.34;
      drawMapleLeaf(ctx, w * 0.5, h * 0.5, leafSize, '#d80621');
      break;
    }

    case 'sweden': {
      ctx.fillStyle = '#006aa7';
      ctx.fillRect(0, 0, w, h);
      const bandH = h * (mode === 'sphere' ? 0.15 : 0.2);
      const bandW = mode === 'sphere' ? w * 0.068 : w * 0.13;
      const vertX = mode === 'sphere' ? w * 0.425 : w * 0.31;
      drawWobblyRect(ctx, -2, h * 0.5 - bandH * 0.5, w + 4, bandH, '#fecc02', rng, jitter);
      drawWobblyRect(ctx, vertX, -2, bandW, h + 4, '#fecc02', rng, jitter);
      break;
    }

    case 'ukraine': {
      ctx.fillStyle = '#ffd500';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, -2, w + 4, h * 0.5 + 2, '#005bbb', rng, jitter);
      break;
    }

    case 'israel': {
      ctx.fillStyle = '#f8f8f8';
      ctx.fillRect(0, 0, w, h);
      const stripeY1 = h * 0.11;
      const stripeY2 = h * 0.76;
      const stripeH = h * 0.13;
      drawWobblyRect(ctx, -2, stripeY1, w + 4, stripeH, '#0038b8', rng, jitter);
      drawWobblyRect(ctx, -2, stripeY2, w + 4, stripeH, '#0038b8', rng, jitter);
      const starR = Math.min(w, h) * (mode === 'sphere' ? 0.2 : 0.24);
      const lw = Math.max(1.8, starR * 0.17);
      drawStarOfDavid(ctx, w * 0.5, h * 0.5, starR, '#0038b8', lw);
      break;
    }

    case 'kazakhstan': {
      ctx.fillStyle = '#00afca';
      ctx.fillRect(0, 0, w, h);

      // Left vertical gold ornament
      const ornX = mode === 'sphere' ? w * 0.28 : w * 0.055;
      const ornW = mode === 'sphere' ? w * 0.045 : w * 0.11;
      drawKazakhOrnament(ctx, ornX, h * 0.06, ornW, h * 0.88, '#fec50c');

      // Golden sun with rays & soaring steppe eagle
      const cx = mode === 'sphere' ? w * 0.51 : w * 0.55;
      const sunY = h * 0.43;
      const sunCore = Math.min(w, h) * (mode === 'sphere' ? 0.11 : 0.14);
      drawRayedSun(ctx, cx, sunY, sunCore, sunCore * 1.55, mode === 'mini' ? 12 : 24, '#fec50c');
      drawSteppeEagle(ctx, cx, h * 0.7, sunCore * 2.1, '#fec50c');
      break;
    }

    case 'nepal': {
      if (mode === 'mini') {
        // Draw authentic double-pennant silhouette on transparent badge background
        ctx.clearRect(0, 0, w, h);
        const padX = w * 0.14;
        const padY = h * 0.06;
        const pw = w - padX * 2;
        const ph = h - padY * 2;

        const outer: readonly (readonly [number, number])[] = [
          [padX, padY + ph],
          [padX + pw, padY + ph],
          [padX + pw * 0.45, padY + ph * 0.51],
          [padX + pw * 0.9, padY + ph * 0.51],
          [padX, padY],
        ];
        drawWobblyPolygon(ctx, outer, '#003893', rng, 0.3);

        const inset = Math.max(2.2, w * 0.045);
        const inner: readonly (readonly [number, number])[] = [
          [padX + inset, padY + ph - inset],
          [padX + pw - inset * 1.8, padY + ph - inset],
          [padX + pw * 0.45 - inset * 0.6, padY + ph * 0.51 - inset * 0.4],
          [padX + pw * 0.9 - inset * 2.2, padY + ph * 0.51 - inset * 0.4],
          [padX + inset, padY + inset * 1.5],
        ];
        drawWobblyPolygon(ctx, inner, '#dc143c', rng, 0.3);

        drawNepalMoon(ctx, padX + pw * 0.27, padY + ph * 0.36, ph * 0.11, '#ffffff');
        drawRayedSun(ctx, padX + pw * 0.28, padY + ph * 0.76, ph * 0.09, ph * 0.15, 12, '#ffffff');
      } else {
        // Full normalized double-pennant texture aligned 1:1 with CountryballMesh Nepal ExtrudeGeometry UVs:
        // Pennant vertices in normalized UV:
        // P0=(0,1), P1=(1,1), P2=(0.45,0.513), P3=(0.90,0.513), P4=(0,0)
        ctx.fillStyle = '#003893';
        ctx.fillRect(0, 0, w, h);

        const m = Math.min(w, h) * 0.048;
        const crimsonPoly: readonly (readonly [number, number])[] = [
          [m, h - m],
          [w - m * 2.2, h - m],
          [w * 0.45 - m * 0.8, h * 0.513 - m * 0.6],
          [w * 0.9 - m * 2.4, h * 0.513 - m * 0.6],
          [m, m * 1.7],
        ];
        drawWobblyPolygon(ctx, crimsonPoly, '#dc143c', rng, jitter);

        drawNepalMoon(ctx, w * 0.25, h * 0.36, Math.min(w, h) * 0.095, '#ffffff');
        drawRayedSun(
          ctx,
          w * 0.27,
          h * 0.76,
          Math.min(w, h) * 0.082,
          Math.min(w, h) * 0.14,
          12,
          '#ffffff',
        );
      }
      break;
    }

    case 'reichtangle': {
      ctx.fillStyle = '#f5f5f5';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, -2, w + 4, h / 3 + 2, '#141414', rng, jitter);
      drawWobblyRect(ctx, -2, (h * 2) / 3, w + 4, h / 3 + 3, '#cc0000', rng, jitter);
      break;
    }

    case 'spain': {
      ctx.fillStyle = '#c60b1e';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, h * 0.25, w + 4, h * 0.5, '#ffc400', rng, jitter);
      break;
    }

    case 'mexico': {
      if (mode === 'sphere') {
        drawSphereVerticalTricolor(ctx, w, h, '#006847', '#f8f8f8', '#ce1126', rng, jitter);
      } else {
        ctx.fillStyle = '#f8f8f8';
        ctx.fillRect(0, 0, w, h);
        drawWobblyRect(ctx, 0, 0, w / 3, h, '#006847', rng, jitter);
        drawWobblyRect(ctx, (w * 2) / 3, 0, w / 3 + 1, h, '#ce1126', rng, jitter);
      }
      const H = h * (mode === 'sphere' ? 0.24 : 0.3);
      const cx = w * 0.5;
      const cy = h * 0.5;
      ctx.strokeStyle = '#3a7d22';
      ctx.lineWidth = Math.max(1, H * 0.1);
      ctx.beginPath();
      ctx.arc(cx, cy + 0.05 * H, 0.5 * H, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
      drawEagle(ctx, cx, cy, H, '#8c5a2b', 'oval', rng, jitter * 0.5);
      break;
    }

    case 'netherlands': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, -2, w + 4, h / 3 + 2, '#ae1c28', rng, jitter);
      drawWobblyRect(ctx, -2, (h * 2) / 3, w + 4, h / 3 + 3, '#21468b', rng, jitter);
      break;
    }

    case 'switzerland': {
      ctx.fillStyle = '#da291c';
      ctx.fillRect(0, 0, w, h);
      const arm = h * 0.6;
      const thick = h * 0.19;
      drawWobblyRect(ctx, w * 0.5 - arm / 2, h * 0.5 - thick / 2, arm, thick, '#ffffff', rng, jitter * 0.6);
      drawWobblyRect(ctx, w * 0.5 - thick / 2, h * 0.5 - arm / 2, thick, arm, '#ffffff', rng, jitter * 0.6);
      break;
    }

    case 'greece': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      const sh = h / 9;
      for (let i = 0; i < 9; i += 2) {
        drawWobblyRect(ctx, -2, i * sh, w + 4, sh + 0.5, '#0d5eaf', rng, jitter * 0.7);
      }
      const cantonX = mode === 'sphere' ? w * 0.31 : 0;
      const cantonY = mode === 'sphere' ? h * 0.21 : 0;
      const cantonW = mode === 'sphere' ? w * 0.195 : sh * 5;
      const cantonH = mode === 'sphere' ? h * 0.32 : sh * 5;
      drawWobblyRect(ctx, cantonX, cantonY, cantonW, cantonH, '#0d5eaf', rng, jitter * 0.8);
      const bar = Math.min(cantonW, cantonH) * 0.2;
      drawWobblyRect(ctx, cantonX, cantonY + cantonH / 2 - bar / 2, cantonW, bar, '#ffffff', rng, jitter * 0.5);
      drawWobblyRect(ctx, cantonX + cantonW / 2 - bar / 2, cantonY, bar, cantonH, '#ffffff', rng, jitter * 0.5);
      break;
    }

    case 'turkey': {
      ctx.fillStyle = '#e30a17';
      ctx.fillRect(0, 0, w, h);
      const r = h * 0.25;
      const cx = w * (mode === 'sphere' ? 0.48 : 0.4);
      const cy = h * 0.5;
      drawWobblyCircle(ctx, cx, cy, r, '#ffffff', rng, jitter * 0.7);
      drawWobblyCircle(ctx, cx + r * 0.25, cy, r * 0.8, '#e30a17', rng, jitter * 0.7);
      drawStar(ctx, cx + r * 0.95, cy, r * 0.36, r * 0.14, 5, '#ffffff', rng, jitter * 0.4);
      break;
    }

    case 'egypt': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, -2, w + 4, h / 3 + 2, '#ce1126', rng, jitter);
      drawWobblyRect(ctx, -2, (h * 2) / 3, w + 4, h / 3 + 3, '#000000', rng, jitter);
      drawEagle(ctx, w * 0.5, h * 0.5, h * 0.28, '#c09300', 'shield', rng, jitter * 0.5);
      break;
    }

    case 'india': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      drawWobblyRect(ctx, -2, -2, w + 4, h / 3 + 2, '#ff9933', rng, jitter);
      drawWobblyRect(ctx, -2, (h * 2) / 3, w + 4, h / 3 + 3, '#138808', rng, jitter);
      const cx = w * 0.5;
      const cy = h * 0.5;
      const r = h * 0.13;
      ctx.strokeStyle = '#000080';
      ctx.lineWidth = Math.max(1, h * 0.02);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      const spokes = mode === 'mini' ? 12 : 24;
      for (let i = 0; i < spokes; i++) {
        const a = (i / spokes) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        ctx.stroke();
      }
      drawWobblyCircle(ctx, cx, cy, r * 0.2, '#000080', rng, jitter * 0.3);
      break;
    }

    case 'australia': {
      // Drawn upright, then the whole picture is turned 180 degrees (ball and prop are not rotated)
      ctx.save();
      ctx.translate(w, h);
      ctx.rotate(Math.PI);
      ctx.fillStyle = '#012169';
      ctx.fillRect(0, 0, w, h);

      const cantonX = mode === 'sphere' ? w * 0.31 : 0;
      const cantonY = mode === 'sphere' ? h * 0.21 : 0;
      const cantonW = mode === 'sphere' ? w * 0.195 : w * 0.5;
      const cantonH = mode === 'sphere' ? h * 0.32 : h * 0.5;
      drawUnionJackFlat(ctx, cantonX, cantonY, cantonW, cantonH, rng, jitter * 0.8);

      // Commonwealth star under the canton
      drawStar(ctx, cantonX + cantonW / 2, h * 0.76, h * 0.11, h * 0.045, 7, '#ffffff', rng, jitter * 0.4);

      // Southern Cross on the right half
      const crossX = w * (mode === 'sphere' ? 0.62 : 0.75);
      const crossY = h * 0.5;
      const big = h * 0.075;
      const crux: readonly (readonly [number, number])[] = [
        [0, -0.3],
        [0, 0.3],
        [-0.17, -0.02],
        [0.17, -0.1],
      ];
      for (const [dx, dy] of crux) {
        drawStar(ctx, crossX + dx * h, crossY + dy * h, big, big * 0.4, 7, '#ffffff', rng, jitter * 0.3);
      }
      drawStar(ctx, crossX + 0.1 * h, crossY + 0.08 * h, big * 0.5, big * 0.2, 5, '#ffffff', rng, jitter * 0.2);
      ctx.restore();
      break;
    }

    case 'south_korea': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      const cx = w * 0.5;
      const cy = h * 0.5;
      const R = h * 0.2;
      const j = jitter * 0.5;
      drawWobblyHalfDisc(ctx, cx, cy, R, Math.PI, '#cd2e3a', rng, j);
      drawWobblyHalfDisc(ctx, cx, cy, R, 0, '#0047a0', rng, j);
      drawWobblyCircle(ctx, cx - R / 2, cy, R / 2, '#cd2e3a', rng, j);
      drawWobblyCircle(ctx, cx + R / 2, cy, R / 2, '#0047a0', rng, j);

      // Trigrams: [split?] per bar, outer bar first
      const trigrams: readonly (readonly [number, number, readonly boolean[]])[] = [
        [-1, -1, [false, false, false]], // top-left ☰
        [1, -1, [true, false, true]], // top-right ☵
        [-1, 1, [false, true, false]], // bottom-left ☲
        [1, 1, [true, true, true]], // bottom-right ☷
      ];
      const len = h * 0.17;
      const thick = Math.max(1.2, h * 0.035);
      const gap = thick * 0.7;
      const gapLen = len * 0.2;
      for (const [sx, sy, split] of trigrams) {
        const ux = -sx * 0.38;
        const uy = -sy * 0.26;
        ctx.save();
        ctx.translate(cx + sx * 0.38 * h, cy + sy * 0.26 * h);
        ctx.rotate(Math.atan2(-ux, uy));
        for (let b = 0; b < 3; b++) {
          const by = (b - 1) * (thick + gap) - thick / 2;
          if (split[b] && mode !== 'mini') {
            const half = (len - gapLen) / 2;
            drawWobblyRect(ctx, -len / 2, by, half, thick, '#000000', rng, j * 0.5);
            drawWobblyRect(ctx, gapLen / 2, by, half, thick, '#000000', rng, j * 0.5);
          } else {
            drawWobblyRect(ctx, -len / 2, by, len, thick, '#000000', rng, j * 0.5);
          }
        }
        ctx.restore();
      }
      break;
    }

    default: {
      // Safe fallback for any unexpected ID
      ctx.fillStyle = '#dddddd';
      ctx.fillRect(0, 0, w, h);
      break;
    }
  }
}

/** Cache key: custom ids include their flag asset so a changed flag redraws. */
function cacheKey(nationId: string, skin: SkinId = 'classic'): string {
  const flag = isCustomNationId(nationId) ? `${nationId}|${getCustomFlag(nationId) ?? ''}` : nationId;
  return skin === 'classic' ? flag : `${flag}#${skin}`;
}

/**
 * Draw the grey placeholder, then (browser only) overlay the uploaded flag once it loads.
 * Errors keep the placeholder.
 */
function drawCustomFlag(
  ctx: CanvasRenderingContext2D,
  nationId: string,
  w: number,
  h: number,
  mode: 'sphere' | 'flat',
  tex: () => THREE.CanvasTexture,
  skin: SkinId,
): void {
  drawFlagArt(ctx, nationId, w, h, mode);
  paintSkin(ctx, w, h, skin);
  const flag = getCustomFlag(nationId);
  if (!flag || typeof Image === 'undefined') return;
  const img = new Image();
  img.onload = () => {
    ctx.drawImage(img, 0, 0, w, h);
    paintSkin(ctx, w, h, skin);
    tex().needsUpdate = true;
  };
  img.src = assetUrl(flag);
}

/**
 * Globally cached 512×256 equatorial-safe MS-Paint CanvasTexture for spherical countryballs.
 */
export function getSphereFlagTexture(nationId: string, skin: SkinId = 'classic'): THREE.CanvasTexture {
  getNationDef(nationId);
  const key = cacheKey(nationId, skin);
  const cached = sphereTextureCache.get(key);
  if (cached) {
    return cached;
  }

  const { canvas, ctx } = createCanvas(SPHERE_W, SPHERE_H);
  const tex = createFlagTexture(canvas);
  drawCustomFlag(ctx, nationId, SPHERE_W, SPHERE_H, 'sphere', () => tex, skin);
  tex.needsUpdate = true;
  sphereTextureCache.set(key, tex);
  return tex;
}

/**
 * Globally cached flat front/back CanvasTexture (512×512) for flat/extruded shapes like Nepal.
 */
export function getFlatFlagTexture(nationId: string, skin: SkinId = 'classic'): THREE.CanvasTexture {
  getNationDef(nationId);
  const key = cacheKey(nationId, skin);
  const cached = flatTextureCache.get(key);
  if (cached) {
    return cached;
  }

  const size = 512;
  const { canvas, ctx } = createCanvas(size, size);
  const tex = createFlagTexture(canvas);
  drawCustomFlag(ctx, nationId, size, size, 'flat', () => tex, skin);
  tex.needsUpdate = true;
  flatTextureCache.set(key, tex);
  return tex;
}

/**
 * Up to `max` distinct `#rrggbb` colors sampled on a 4×3 grid of the flat flag, most frequent first.
 * Returns [] when canvas pixels are unavailable (no 2D context / getImageData).
 */
export function getFlagPalette(nationId: string, max = 3): string[] {
  const canvas = getFlatFlagTexture(nationId).image as HTMLCanvasElement;
  const ctx = canvas.getContext?.('2d');
  if (!ctx || typeof ctx.getImageData !== 'function') return [];

  const counts = new Map<string, number>();
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < 4; i++) {
      const [r, g, b] = ctx.getImageData(
        Math.floor(((i + 0.5) / 4) * canvas.width),
        Math.floor(((j + 0.5) / 3) * canvas.height),
        1,
        1,
      ).data;
      const hex = `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([hex]) => hex);
}

function makeSolidFaceTexture(color: string, key: string, skin: SkinId): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(64, 64);
  const rng = createRng(`solid:${key}`);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 64, 64);
  // Subtle hand-painted border warmth
  drawWobblyRect(ctx, 1, 1, 62, 62, color, rng, 0.5);
  paintSkin(ctx, 64, 64, skin);
  return createFlagTexture(canvas);
}

/**
 * Globally cached 6-face MeshToonMaterial[] ([+X, -X, +Y, -Y, +Z, -Z]) for box-based canon shapes
 * (Israel cube, Kazakhstan brick, Reichtangle tall slab).
 */
export function getBoxFlagMaterials(nationId: string, skin: SkinId = 'classic'): THREE.MeshToonMaterial[] {
  getNationDef(nationId);
  const key = cacheKey(nationId, skin);
  const cached = boxMaterialsCache.get(key);
  if (cached) {
    return cached;
  }

  const gradientMap = getToonGradientMap();
  const toToon = (map: THREE.CanvasTexture): THREE.MeshToonMaterial =>
    new THREE.MeshToonMaterial({ map, gradientMap });

  let materials: THREE.MeshToonMaterial[];

  if (nationId === 'israel') {
    const { canvas: sideCanvas, ctx: sideCtx } = createCanvas(256, 256);
    drawFlagArt(sideCtx, 'israel', 256, 256, 'flat');
    paintSkin(sideCtx, 256, 256, skin);
    const sideTex = createFlagTexture(sideCanvas);
    const capTex = makeSolidFaceTexture('#f8f8f8', 'israel-cap', skin);

    // BoxGeometry material group order: [+X, -X, +Y, -Y, +Z, -Z]
    materials = [
      toToon(sideTex),
      toToon(sideTex),
      toToon(capTex),
      toToon(capTex),
      toToon(sideTex),
      toToon(sideTex),
    ];
  } else if (nationId === 'kazakhstan') {
    const { canvas: frontCanvas, ctx: frontCtx } = createCanvas(512, 256);
    drawFlagArt(frontCtx, 'kazakhstan', 512, 256, 'flat');
    paintSkin(frontCtx, 512, 256, skin);
    const frontTex = createFlagTexture(frontCanvas);

    // Side faces carry sky-blue field with golden ornament strip
    const { canvas: sideCanvas, ctx: sideCtx } = createCanvas(256, 256);
    sideCtx.fillStyle = '#00afca';
    sideCtx.fillRect(0, 0, 256, 256);
    drawKazakhOrnament(sideCtx, 96, 16, 64, 224, '#fec50c');
    paintSkin(sideCtx, 256, 256, skin);
    const sideTex = createFlagTexture(sideCanvas);

    const capTex = makeSolidFaceTexture('#00afca', 'kazakhstan-cap', skin);

    materials = [
      toToon(sideTex),
      toToon(sideTex),
      toToon(capTex),
      toToon(capTex),
      toToon(frontTex),
      toToon(frontTex),
    ];
  } else if (nationId === 'reichtangle') {
    const { canvas: wallCanvas, ctx: wallCtx } = createCanvas(256, 512);
    drawFlagArt(wallCtx, 'reichtangle', 256, 512, 'flat');
    paintSkin(wallCtx, 256, 512, skin);
    const wallTex = createFlagTexture(wallCanvas);

    const topTex = makeSolidFaceTexture('#141414', 'reichtangle-top', skin);
    const bottomTex = makeSolidFaceTexture('#cc0000', 'reichtangle-bottom', skin);

    materials = [
      toToon(wallTex),
      toToon(wallTex),
      toToon(topTex),
      toToon(bottomTex),
      toToon(wallTex),
      toToon(wallTex),
    ];
  } else {
    const flatTex = getFlatFlagTexture(nationId, skin);
    materials = [
      toToon(flatTex),
      toToon(flatTex),
      toToon(flatTex),
      toToon(flatTex),
      toToon(flatTex),
      toToon(flatTex),
    ];
  }

  boxMaterialsCache.set(key, materials);
  return materials;
}

/**
 * Globally cached 64×42 PNG data URL for Setup UI nation badges.
 */
export function getMiniFlagDataUrl(nationId: string, skin: SkinId = 'classic'): string {
  getNationDef(nationId);
  const flag = getCustomFlag(nationId);
  if (flag) return assetUrl(flag); // an uploaded picture is shown as it is
  const key = cacheKey(nationId, skin);
  const cached = miniDataUrlCache.get(key);
  if (cached) {
    return cached;
  }

  const { canvas, ctx } = createCanvas(MINI_W, MINI_H);
  drawFlagArt(ctx, nationId, MINI_W, MINI_H, 'mini');
  paintSkin(ctx, MINI_W, MINI_H, skin);
  const url = canvas.toDataURL('image/png');
  miniDataUrlCache.set(key, url);
  return url;
}
