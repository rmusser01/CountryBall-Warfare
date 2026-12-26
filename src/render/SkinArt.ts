/**
 * Skins painted in code over a finished flag. Positions are fractions of the canvas, so one painter
 * serves the sphere wrap, the box faces and the little roster flag. The flag must stay readable.
 */
import type { SkinId } from '../sim/game/Skins';

type Ctx = CanvasRenderingContext2D;

/** Repeatable 0..1 values, so a skin looks the same every time it is painted. */
function rng(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

function dot(ctx: Ctx, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function poly(ctx: Ctx, color: string, points: Array<[number, number]>): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fill();
}

/** A full-canvas wash that mixes with the flag instead of covering it. */
function wash(ctx: Ctx, w: number, h: number, mode: GlobalCompositeOperation, color: string): void {
  ctx.globalCompositeOperation = mode;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
}

const PAINTERS: Record<Exclude<SkinId, 'classic'>, (ctx: Ctx, w: number, h: number) => void> = {
  camo(ctx, w, h) {
    // One blotch per grid cell, nudged off centre, so the flag shows through evenly.
    const next = rng(7);
    const colors = ['rgba(70,92,40,0.72)', 'rgba(128,108,60,0.68)', 'rgba(34,42,24,0.68)'];
    for (let i = 0; i < 24; i++) {
      const x = (((i % 6) + 0.2 + next() * 0.6 + (Math.floor(i / 6) % 2) * 0.5) / 6) * w;
      const y = ((Math.floor(i / 6) + 0.2 + next() * 0.6) / 4) * h;
      const r = (0.027 + next() * 0.022) * w;
      for (let j = 0; j < 3; j++) {
        dot(ctx, x + (next() - 0.5) * r * 2.4, y + (next() - 0.5) * r, r * (0.55 + next() * 0.45), colors[i % 3]);
      }
    }
  },
  warpaint(ctx, w, h) {
    // Two cheek stripes under the eyes, with the same pair round the back.
    for (const cx of [0.5, 0]) {
      for (const [y, color] of [[0.6, '#c1121f'], [0.72, '#141414']] as const) {
        for (const at of cx === 0 ? [0, 1] : [cx]) {
          poly(ctx, color, [
            [(at - 0.17) * w, (y - 0.03) * h],
            [(at + 0.17) * w, (y + 0.02) * h],
            [(at + 0.17) * w, (y + 0.1) * h],
            [(at - 0.17) * w, (y + 0.045) * h],
          ]);
        }
      }
    }
  },
  frost(ctx, w, h) {
    wash(ctx, w, h, 'source-over', 'rgba(170,215,255,0.22)');
    const cap: Array<[number, number]> = [[0, 0], [w, 0]];
    for (let i = 16; i >= 0; i--) cap.push([(i / 16) * w, (i % 2 === 0 ? 0.2 : 0.31) * h]);
    poly(ctx, '#f4fbff', cap);
    const next = rng(11);
    for (let i = 0; i < 40; i++) dot(ctx, next() * w, (0.32 + next() * 0.65) * h, (0.004 + next() * 0.008) * w, '#ffffff');
  },
  tiger(ctx, w, h) {
    // Wedges reaching in from top and bottom leave the face clear.
    const next = rng(23);
    for (let i = 0; i < 9; i++) {
      const x = ((i + 0.5) / 9) * w;
      for (const [edge, dir] of [[0, 1], [h, -1]] as const) {
        const reach = (0.22 + next() * 0.18) * h;
        poly(ctx, 'rgba(20,14,8,0.9)', [
          [x - 0.035 * w, edge],
          [x + 0.035 * w, edge],
          [x + (next() - 0.5) * 0.08 * w, edge + dir * reach],
        ]);
      }
    }
  },
  midnight(ctx, w, h) {
    wash(ctx, w, h, 'multiply', '#5b6fd0');
    ctx.globalCompositeOperation = 'source-over';
    const next = rng(41);
    for (let i = 0; i < 46; i++) dot(ctx, next() * w, next() * h, (0.003 + next() * 0.007) * w, i % 5 === 0 ? '#ffe9a8' : '#ffffff');
  },
  golden(ctx, w, h) {
    // 'color' turns the flag's colours gold; 'multiply' then gilds its white parts too.
    wash(ctx, w, h, 'color', '#d4a017');
    wash(ctx, w, h, 'multiply', '#ffd766');
    wash(ctx, w, h, 'screen', '#7a5c00'); // lifts black and dark colours out of mud
    ctx.globalCompositeOperation = 'source-over';
    for (const [x, width] of [[0.2, 0.07], [0.32, 0.025], [0.72, 0.05]]) {
      poly(ctx, 'rgba(255,250,215,0.5)', [
        [(x + 0.16) * w, 0],
        [(x + 0.16 + width) * w, 0],
        [(x + width) * w, h],
        [x * w, h],
      ]);
    }
  },
};

export function paintSkin(ctx: Ctx, w: number, h: number, skin: SkinId): void {
  if (skin === 'classic') return;
  ctx.save();
  PAINTERS[skin](ctx, w, h);
  ctx.restore();
}
