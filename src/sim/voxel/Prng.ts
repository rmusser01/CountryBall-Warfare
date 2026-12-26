/**
 * FNV-1a 32-bit string hash returning an unsigned 32-bit integer.
 */
export function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export type Rng = () => number;

/**
 * Deterministic Mulberry32 PRNG returning floats in `[0, 1)`.
 */
export function createRng(seed: string | number): () => number {
  let state = (typeof seed === 'string' ? hashSeed(seed) : seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

function buildPermutationTable(rng: () => number): Uint8Array {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    p[i] = i;
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255];
  }
  return perm;
}

const INV_SQRT2 = Math.SQRT1_2;
const GRAD2: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [INV_SQRT2, INV_SQRT2],
  [-INV_SQRT2, INV_SQRT2],
  [INV_SQRT2, -INV_SQRT2],
  [-INV_SQRT2, -INV_SQRT2],
];

/**
 * Seeded smooth 2D gradient noise returning values in `[-1, 1]`.
 */
export function createNoise2D(rng: () => number): (x: number, y: number) => number {
  const perm = buildPermutationTable(rng);

  return (x: number, y: number): number => {
    const xi = Math.floor(x) & 255;
    const yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);

    const u = fade(xf);
    const v = fade(yf);

    const aa = perm[perm[xi] + yi] & 7;
    const ab = perm[perm[xi] + yi + 1] & 7;
    const ba = perm[perm[xi + 1] + yi] & 7;
    const bb = perm[perm[xi + 1] + yi + 1] & 7;

    const gAA = GRAD2[aa];
    const gBA = GRAD2[ba];
    const gAB = GRAD2[ab];
    const gBB = GRAD2[bb];

    const x1 = lerp(gAA[0] * xf + gAA[1] * yf, gBA[0] * (xf - 1) + gBA[1] * yf, u);
    const x2 = lerp(
      gAB[0] * xf + gAB[1] * (yf - 1),
      gBB[0] * (xf - 1) + gBB[1] * (yf - 1),
      u,
    );

    const scaled = lerp(x1, x2, v) * Math.SQRT2;
    return scaled < -1 ? -1 : scaled > 1 ? 1 : scaled;
  };
}

const GRAD3: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];

function dot3(g: readonly [number, number, number], x: number, y: number, z: number): number {
  return g[0] * x + g[1] * y + g[2] * z;
}

/**
 * Seeded smooth 3D gradient noise returning values in `[-1, 1]`.
 */
export function createNoise3D(rng: () => number): (x: number, y: number, z: number) => number {
  const perm = buildPermutationTable(rng);

  return (x: number, y: number, z: number): number => {
    const xi = Math.floor(x) & 255;
    const yi = Math.floor(y) & 255;
    const zi = Math.floor(z) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const zf = z - Math.floor(z);

    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);

    const a = perm[xi] + yi;
    const aa = perm[a] + zi;
    const ab = perm[a + 1] + zi;
    const b = perm[xi + 1] + yi;
    const ba = perm[b] + zi;
    const bb = perm[b + 1] + zi;

    const g000 = GRAD3[perm[aa] % 12];
    const g100 = GRAD3[perm[ba] % 12];
    const g010 = GRAD3[perm[ab] % 12];
    const g110 = GRAD3[perm[bb] % 12];
    const g001 = GRAD3[perm[aa + 1] % 12];
    const g101 = GRAD3[perm[ba + 1] % 12];
    const g011 = GRAD3[perm[ab + 1] % 12];
    const g111 = GRAD3[perm[bb + 1] % 12];

    const x00 = lerp(dot3(g000, xf, yf, zf), dot3(g100, xf - 1, yf, zf), u);
    const x10 = lerp(dot3(g010, xf, yf - 1, zf), dot3(g110, xf - 1, yf - 1, zf), u);
    const x01 = lerp(dot3(g001, xf, yf, zf - 1), dot3(g101, xf - 1, yf, zf - 1), u);
    const x11 = lerp(dot3(g011, xf, yf - 1, zf - 1), dot3(g111, xf - 1, yf - 1, zf - 1), u);

    const y0 = lerp(x00, x10, v);
    const y1 = lerp(x01, x11, v);
    const val = lerp(y0, y1, w);
    return val < -1 ? -1 : val > 1 ? 1 : val;
  };
}
