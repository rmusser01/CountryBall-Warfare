/** The pen for side view maps drawn as a picture of solid cells, and the picture styles' first layouts. */
import { VoxelMaterial as M } from '../core/Types';
import { createNoise2D, createRng } from './Prng';
import { STRIP_SEA_MARGIN } from './StripPlane';

/** A cell of natural ground, to be given the biome's materials. Any other value is the material itself. */
export const GROUND = 255;

/** Floor to floor in a fort, and the steps of a stair between them. */
export const STOREY = 9;

export interface Canvas {
  W: number;
  H: number;
  water: number;
  /** `[y * W + x]`; 0 is air. */
  cells: Uint8Array;
  rng: () => number;
  /** 1D noise, -1 to 1, on its own lane. */
  n: (x: number, freq: number, lane: number) => number;
}

/** An empty picture. `name` keeps the random streams of different layouts apart. */
export function blank(name: string, W: number, H: number, water: number, seed: string): Canvas {
  const noise = createNoise2D(createRng(`${seed}:strip-shape:${name}`));
  return {
    W,
    H,
    water: Math.floor(water),
    cells: new Uint8Array(W * H),
    rng: createRng(`${seed}:strip-layout:${name}`),
    n: (x, freq, lane) => noise(x * freq, lane + 0.5),
  };
}

export const between = (c: Canvas, lo: number, hi: number): number => lo + c.rng() * (hi - lo);
export const whole = (c: Canvas, lo: number, hi: number): number => Math.floor(between(c, lo, hi + 1));

/** Fills x0..x1 by y0..y1 (inclusive), cut to the board. */
export function box(c: Canvas, m: number, x0: number, x1: number, y0: number, y1: number): void {
  const [from, to] = [Math.max(0, Math.round(x0)), Math.min(c.W - 1, Math.round(x1))];
  if (to < from) return;
  for (let y = Math.max(0, Math.round(y0)); y <= Math.min(c.H - 1, Math.round(y1)); y++) {
    c.cells.fill(m, y * c.W + from, y * c.W + to + 1);
  }
}

/** Cuts a profile down so that no neighbouring columns differ by more than 2, which a ball can jump. */
export function walkable(top: number[]): number[] {
  for (let x = 1; x < top.length; x++) top[x] = Math.min(top[x], top[x - 1] + 2);
  for (let x = top.length - 2; x >= 0; x--) top[x] = Math.min(top[x], top[x + 1] + 2);
  return top;
}

export interface Land {
  from: number;
  to: number;
  height: (x: number) => number;
}

/** Fills the seabed, and each piece of land rising out of it. Returns the top of every column. */
export function raise(c: Canvas, lands: Land[]): number[] {
  const bed = Math.max(2, c.water - 4);
  const top = new Array<number>(c.W).fill(bed);
  for (const { from, to, height } of lands) {
    for (let x = from; x <= to; x++) {
      const shore = Math.min(1, (Math.min(x - from, to - x) + 1) / 8);
      top[x] = Math.round(bed + (height(x) - bed) * shore);
    }
  }
  walkable(top);
  for (let x = 0; x < c.W; x++) box(c, GROUND, x, x, 0, top[x]);
  return top;
}

export function shuffled<T>(c: Canvas, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(c.rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** `mid`: 0 to 1 along the land. `h`: the cap's height as a share of the board's. `big` widens cap and stem. */
export interface Pillar {
  mid: number;
  h: number;
  big?: number;
}

export interface Cap {
  from: number;
  to: number;
  left: number;
  right: number;
}

/** One low island with top-heavy pillars of different heights. Returns their caps: ends, and the height at each. */
export function stacks(c: Canvas, given?: Pillar[]): Cap[] {
  const { W, H, water, n } = c;
  const from = STRIP_SEA_MARGIN;
  const to = W - 1 - STRIP_SEA_MARGIN;
  const top = raise(c, [{ from, to, height: (x) => water + H * (0.13 + 0.05 * n(x, 0.03, 0) + 0.02 * n(x, 0.09, 1)) }]);

  const count = W <= 192 ? 3 : W <= 256 ? 4 : 5;
  const pillars =
    given ??
    shuffled(c, Array.from({ length: count }, (_, i) => 0.5 + (0.33 * i) / (count - 1))).map((h, i) => ({
      mid: (i + 0.5) / count,
      h,
    }));
  return pillars.map(({ mid: at, h, big = 1 }: Pillar, i) => {
    const mid = Math.round(from + (to - from + 1) * at + between(c, -4, 4));
    const cap = Math.round(H * h + between(c, -2, 2));
    const reach = [Math.round(big * whole(c, 8, 17)), Math.round(big * whole(c, 8, 17))]; // left and right
    const stem = Math.round(big * whole(c, 4, 5));
    const slope = between(c, -0.12, 0.12);
    const capAt = (x: number) => cap + Math.round((x - mid) * slope + 1.6 * n(x, 0.12, 10 + i));
    for (let x = mid - reach[0]; x <= mid + reach[1]; x++) {
      const out = Math.abs(x - mid) / reach[x < mid ? 0 : 1];
      const y = capAt(x);
      box(c, GROUND, x, x, y - 3 - Math.round(10 * (1 - out) ** 0.7 + 1.5 * n(x, 0.3, 20 + i)), y);
    }
    const foot = top[mid];
    for (let y = foot - 2; y < cap - 4; y++) {
      const flare = Math.max(0, 5 - (y - foot)) * 0.6;
      const half = stem + flare;
      box(c, GROUND, mid - half + 2.5 * n(y, 0.12, 30 + i), mid + half + 2.5 * n(y, 0.12, 40 + i), y, y);
    }
    // ledges up the sides, so the climb has places to rest
    let side = c.rng() < 0.5 ? 1 : -1;
    for (let y = foot + whole(c, 11, 13); y < cap - 16; y += whole(c, 9, 11)) {
      const end = mid + side * (stem + whole(c, 7, 9));
      box(c, GROUND, Math.min(mid, end), Math.max(mid, end), y - 2, y);
      side = -side;
    }
    const [a, b] = [mid - reach[0], mid + reach[1]];
    return { from: a, to: b, left: capAt(a), right: capAt(b) };
  });
}

/** Two to four islands of different heights with open water between them; the tall ones have a cave. */
export function islands(c: Canvas, given?: Array<{ weight: number; h: number }>): { lands: Land[]; top: number[] } {
  const { W, H, water, n } = c;
  const count = given?.length ?? (W <= 192 ? whole(c, 2, 3) : whole(c, 3, 4));
  const gaps = Array.from({ length: count - 1 }, () => whole(c, 11, 18));
  const weights = Array.from({ length: count }, (_, i) => (given?.[i].weight ?? 1) * between(c, 0.8, 1.2));
  const room = W - 2 * STRIP_SEA_MARGIN - gaps.reduce((a, b) => a + b, 0);
  const share = room / weights.reduce((a, b) => a + b, 0);
  const heights = given?.map((g) => g.h) ?? shuffled(c, [0.13, 0.4, 0.22, 0.32].slice(0, count));
  let from = STRIP_SEA_MARGIN;
  const lands = heights.map((h, i): Land => {
    const to = Math.round(from + weights[i] * share) - 1;
    const land = { from, to, height: (x: number) => water + H * (h + 0.06 * n(x, 0.04, i) + 0.025 * n(x, 0.12, 9)) };
    from = to + 1 + (gaps[i] ?? 0);
    return land;
  });
  const top = raise(c, lands);
  lands.forEach((land, i) => {
    if (heights[i] < 0.3) return;
    const deep = Math.round((land.to - land.from) * between(c, 0.5, 0.65));
    const left = c.rng() < 0.5; // the shore it opens on
    for (let k = 0; k <= deep; k++) {
      const x = left ? land.from + k : land.to - k;
      const floor = Math.round(water + 4 + 1.5 * n(x, 0.06, 50 + i));
      if (top[x] - floor >= 11) box(c, M.AIR, x, x, floor + 1, floor + Math.min(7, 3 + deep - k));
      else if (top[x] > floor) box(c, M.AIR, x, x, floor + 1, top[x]); // roof too thin: a mouth open to the sky
    }
  });
  return { lands, top };
}

/** Closed rock all round, a cave floor with a pool, and an upper deck broken in the middle. */
export function grotto(c: Canvas): void {
  const { W, H, water, n } = c;
  const mid = W / 2;
  const deckY = Math.round(H * between(c, 0.48, 0.53));
  const mesa = c.rng() < 0.5; // a hill in the middle, else rock hanging from the roof
  const pool = Math.round(W * (mesa ? (c.rng() < 0.5 ? 0.3 : 0.7) : between(c, 0.44, 0.56)));
  const poolHalf = whole(c, 7, 10);
  const near = (x: number, half: number) => Math.max(0, 1 - Math.abs(x - mid) / half);

  const floor = walkable(
    Array.from({ length: W }, (_, x) => {
      if (Math.abs(x - pool) <= poolHalf) return Math.max(2, water - 4);
      const h = water + H * (0.1 + 0.05 * n(x, 0.035, 0) + 0.02 * n(x, 0.1, 1));
      return Math.round(Math.min(h, deckY - 17) + (mesa ? H * 0.24 * Math.min(1, 1.6 * near(x, W * 0.11)) : 0));
    }),
  );
  for (let x = 0; x < W; x++) {
    const spike = Math.max(0, n(x, 0.22, 3) - 0.35) * 9;
    const hang = mesa ? 0 : H * 0.2 * near(x, W * 0.07);
    box(c, GROUND, x, x, 0, floor[x]);
    box(c, GROUND, x, x, H - 8 - 3 * n(x, 0.05, 2) - spike - hang, H - 1);
  }

  const deck = walkable(Array.from({ length: W }, (_, x) => Math.round(deckY + 3 * n(x, 0.05, 4))));
  const spans: Array<[number, number]> = [
    [0, Math.round(W * between(c, 0.32, 0.39))],
    [Math.round(W * between(c, 0.61, 0.68)), W - 1],
  ];
  for (const [a, b] of spans) {
    // a way through, clear of the walls and of the deck's tip
    const hole = Math.round(a + (b - a) * (a === 0 ? between(c, 0.5, 0.65) : between(c, 0.35, 0.5)));
    for (let x = a; x <= b; x++) {
      if (Math.abs(x - hole) <= 4) continue;
      const tip = Math.min(1, (a === 0 ? b - x : x - a) / 10);
      box(c, GROUND, x, x, deck[x] - 2 - Math.round(4 * tip + 1.5 * n(x, 0.25, 5)), deck[x]);
    }
  }

  shell(c);
}

/** An inside map's thick side walls, and the shell round it that nothing can break. */
export function shell(c: Canvas): void {
  const { W, H, n } = c;
  for (let y = 0; y < H; y++) {
    box(c, GROUND, 0, 8 + 3 * n(y, 0.12, 6), y, y);
    box(c, GROUND, W - 9 - 3 * n(y, 0.12, 7), W - 1, y, y);
  }
  box(c, M.BEDROCK, 0, W - 1, H - 1, H - 1);
  box(c, M.BEDROCK, 0, 0, 0, H - 1);
  box(c, M.BEDROCK, W - 1, W - 1, 0, H - 1);
}

/** The left half of two mirrored bases over open water; `generateStrip` mirrors it once it is coloured. */
export function twinForts(c: Canvas): void {
  const { W, H, water, n } = c;
  const base = water + 13 + whole(c, 0, Math.round(H * 0.06)); // room for a cellar above the sea
  let x0 = Math.round(W * between(c, 0.12, 0.14));
  let x1 = Math.round(W * between(c, 0.35, 0.37));
  const islet = whole(c, 6, 9);
  raise(c, [
    {
      from: STRIP_SEA_MARGIN,
      to: Math.round(W * 0.42),
      height: (x) => (x >= x0 - 3 && x <= x1 + 3 ? base : base - 2 + 3 * n(x, 0.1, 0)),
    },
    { from: Math.round(W / 2) - islet, to: Math.round(W / 2) + islet, height: () => water + 4 },
  ]);

  const wall = wallMaterial(c);
  const above = W <= 192 ? 2 : whole(c, 2, 3);
  const top = storeys(c, { x0, x1, base, above, wall, taper: 3 });
  ({ x0, x1 } = top);
  const floor = top.roof;
  // on the roof, a bastion in jumpable steps facing the enemy, and battlements behind
  const steps = whole(c, 2, 3);
  for (let i = 0; i < steps; i++) box(c, wall, x1 - 3 * (steps - i) + 1, x1, floor + 1, floor + 2 * (i + 1));
  for (let x = x0; x <= x0 + 6; x += 5) box(c, wall, x, x + 1, floor + 1, floor + 2);
}

export const wallMaterial = (c: Canvas): number => [M.BRICK, M.CONCRETE, M.ROCK][whole(c, 0, 2)];

/**
 * A building of rooms joined by stairs: a cellar under the ground row `base`, then `above` storeys, each up to
 * `taper` narrower at both ends. Returns the ends of the top one, and the row a ball stands on up there.
 */
export function storeys(
  c: Canvas,
  o: { x0: number; x1: number; base: number; above: number; wall: number; taper: number },
): { x0: number; x1: number; roof: number } {
  const { base, above, wall } = o;
  let { x0, x1 } = o;
  const swap = c.rng() < 0.5;
  let floor = base - STOREY; // the solid row a ball stands on; the first storey is the cellar
  for (let s = 0; s <= above; s++) {
    const roof = floor + STOREY;
    box(c, wall, x0, x1, s === 0 ? floor - 1 : floor + 1, roof);
    box(c, M.AIR, x0 + 3, x1 - 3, floor + 1, roof - 2);
    if (s === 1) for (const x of [x0, x1 - 2]) box(c, M.AIR, x, x + 2, floor + 1, floor + 5); // doors
    if (s > 1) box(c, M.AIR, x1 - 2, x1, floor + 2, floor + 5); // a window on the enemy
    // a stair up through the roof, with a steep back so that neither side of the room is a trap;
    // left and right by turns, so that no stair stands on the opening of the one below
    const run = (s % 2 === 0) === swap ? 1 : -1; // up from the wall towards the middle of the room
    const foot = run === 1 ? x0 + whole(c, 4, 5) : x1 - whole(c, 4, 5);
    [1, 2, 3, 4, 5, 6, 7, 8, STOREY, STOREY, 7, 5, 3, 1].forEach((high, i) => {
      const x = foot + run * i;
      if (i >= 2) box(c, M.AIR, x, x, roof - 1, roof); // head room for a ball, which is over 2 wide
      box(c, M.WOOD, x, x, floor + 1, floor + high);
    });
    floor = roof;
    if (s === 0 || s === above) continue;
    if (o.taper === 0) continue;
    x0 += whole(c, 1, o.taper);
    x1 -= whole(c, 1, o.taper);
  }
  return { x0, x1, roof: floor };
}
