/** The drawn side view maps: the picture styles, and every hand-made map that is picked by name. */
import { VoxelMaterial as M, type StripMapId, type StripStyleId } from '../core/Types';
import { STRIP_SEA_MARGIN } from './StripPlane';
import {
  between, blank, box, GROUND, grotto, islands, raise, shell, shuffled, stacks, STOREY, storeys,
  twinForts, walkable, wallMaterial, whole, type Canvas,
} from './StripShapes';

type Draw = (c: Canvas) => unknown;

const PICTURES: Record<StripMapId, Draw> & Partial<Record<StripStyleId, Draw>> = {
  stacks: (c) => stacks(c),
  islands: (c) => islands(c),
  grotto,
  twin_forts: twinForts,
  great_peak: greatPeak,
  valley,
  pit,
  tower,
  split_yard: splitYard,
  chambers,
  sinkhole,
  bridged_stacks: bridged,
  lone_giant: loneGiant,
  mainland,
  arches,
  shafts,
  great_hall: greatHall,
  flooded_grotto: flooded,
  keeps,
  bunkers,
  two_bays: twoBays,
  reef,
};

/** The Reef's columns of sea. Narrow enough on a large map for the balls to start on both shores. */
export const reefSea = (W: number): [number, number] => {
  const half = Math.min(Math.round(W * 0.22), 48);
  return [Math.floor(W / 2) - half, Math.floor(W / 2) + half];
};

/** The map's solid cells as a plane `[y * W + x]`, or null for a style that is a height profile instead. */
export function drawPicture(style: StripStyleId, W: number, H: number, water: number, seed: string): Uint8Array | null {
  const draw = PICTURES[style];
  if (!draw) return null;
  const c = blank(style, W, H, water, seed);
  draw(c);
  return c.cells;
}

const SHORES = (c: Canvas) => ({ from: STRIP_SEA_MARGIN, to: c.W - 1 - STRIP_SEA_MARGIN });
const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

/** A way through solid ground: `high` rows of air over a floor that runs from y0 at x0 to y1 at x1. */
function tunnel(c: Canvas, x0: number, y0: number, x1: number, y1: number, high = 7): void {
  if (x1 < x0) return tunnel(c, x1, y1, x0, y0, high);
  for (let x = Math.round(x0); x <= x1; x++) {
    const floor = Math.round(y0 + ((y1 - y0) * (x - x0)) / Math.max(1, x1 - x0));
    box(c, M.AIR, x, x, floor + 1, floor + high);
  }
}

/** A deck of rock from (x0, y0) to (x1, y1), bowed up by `rise` in the middle. */
function bridge(c: Canvas, x0: number, y0: number, x1: number, y1: number, rise: number, thick = 3): void {
  for (let x = Math.round(x0); x <= x1; x++) {
    const t = (x - x0) / Math.max(1, x1 - x0);
    const y = Math.round(y0 + (y1 - y0) * t + 4 * rise * t * (1 - t));
    box(c, GROUND, x, x, y - thick + 1 - Math.round(1.5 * Math.max(0, c.n(x, 0.25, 60))), y);
  }
}

// --- Spire field ---

/** One mountain in the middle, with a deep cave in each side of its foot. */
function greatPeak(c: Canvas): void {
  const { W, H, water, n } = c;
  const mid = W * between(c, 0.42, 0.58);
  const half = W * between(c, 0.27, 0.32);
  const top = raise(c, [{
    ...SHORES(c),
    height: (x) =>
      water + H * (0.13 + 0.05 * n(x, 0.03, 0) + 0.03 * n(x, 0.1, 1) + 0.54 * Math.max(0, 1 - Math.abs(x - mid) / half) ** 1.15),
  }]);
  const floor = water + Math.round(H * 0.15);
  let a = Math.round(mid);
  let b = a;
  while (a > STRIP_SEA_MARGIN && top[a] > floor) a--;
  while (b < W - STRIP_SEA_MARGIN && top[b] > floor) b++;
  const core = between(c, -0.1, 0.1) * (b - a) + (a + b) / 2;
  tunnel(c, a, floor, core - 7, floor, 8);
  tunnel(c, core + 7, floor, b, floor, 8);
}

/** High at both ends and low between, under a natural bridge from height to height. */
function valley(c: Canvas): void {
  const { W, H, water, n } = c;
  const mid = W * between(c, 0.45, 0.55);
  const flat = W * between(c, 0.13, 0.17);
  const high = between(c, 0.42, 0.5);
  const top = raise(c, [{
    ...SHORES(c),
    height: (x) =>
      water + H * (0.1 + 0.03 * n(x, 0.05, 0) + (high - 0.1 + 0.05 * n(x, 0.04, 1)) * smooth((Math.abs(x - mid) - flat) / (W * 0.13))),
  }]);
  const y = Math.round(water + H * (high - 0.09));
  let a = Math.round(mid);
  let b = a;
  while (a > STRIP_SEA_MARGIN && top[a] < y) a--;
  while (b < W - STRIP_SEA_MARGIN && top[b] < y) b++;
  bridge(c, a - 2, y, b + 2, y, H * 0.05, 4);
}

// --- Construction site ---

/** A deep dig with stepped sides and steel beams across it. */
function pit(c: Canvas): void {
  const { W, H, water, n } = c;
  const mid = W * between(c, 0.44, 0.56);
  const half = W * between(c, 0.2, 0.24);
  const rim = Math.round(water + H * between(c, 0.36, 0.4));
  const bottom = water + 3;
  const top = raise(c, [{
    ...SHORES(c),
    height: (x) => {
      const into = half - Math.abs(x - mid);
      if (into < 0) return rim + 4 * n(x, 0.05, 0);
      const step = into % 11; // benches 7 wide, then a slope down to the next
      return Math.max(bottom, rim - 8 * Math.floor(into / 11) - Math.max(0, step - 7) * 2);
    },
  }]);
  for (const y of [rim, rim - 12]) {
    let a = Math.round(mid);
    let b = a;
    while (a > 0 && top[a] < y) a--;
    while (b < W - 1 && top[b] < y) b++;
    if (y === rim) box(c, M.STEEL, a, b, y - 1, y);
    else if (c.rng() < 0.5) box(c, M.STEEL, a, mid - 5, y, y); // a lower beam sticks out from one side
    else box(c, M.STEEL, mid + 5, b, y, y);
  }
}

/** A half-built block: concrete floors on a core, stairs between them, and only half a floor on top. */
function tower(c: Canvas): void {
  const { W, H, water, n } = c;
  const base = water + Math.round(H * between(c, 0.15, 0.18));
  const mid = Math.round(W * between(c, 0.4, 0.6));
  const half = Math.round(Math.max(22, W * 0.12));
  raise(c, [{ ...SHORES(c), height: (x) => (Math.abs(x - mid) < half + 4 ? base : base + 3.5 * n(x, 0.05, 0)) }]);
  const floors = W <= 192 ? 3 : 4;
  let up = c.rng() < 0.5 ? 1 : -1;
  for (let i = 1; i <= floors; i++) {
    const y = base + i * STOREY;
    const last = i === floors;
    const [a, b] = last ? (up === 1 ? [mid - half, mid + 6] : [mid - 6, mid + half]) : [mid - half, mid + half];
    box(c, M.CONCRETE, a, b, y - 1, y);
    for (const x of [a, mid, b - 1]) box(c, M.CONCRETE, x, x + 1, y - 3, y - 1); // the heads of the columns
    if (i > 1) box(c, M.CONCRETE, up === 1 ? a : b - 1, up === 1 ? a + 1 : b, y - STOREY + 1, y); // an end wall, behind the stair
    stair(c, up === 1 ? a + 5 : b - 5, y - STOREY, up);
    up = -up;
  }
}

/** A wooden stair, one storey up from the floor row `y`, through the slab above. Its back is steep. */
function stair(c: Canvas, foot: number, y: number, dir: number): void {
  [1, 2, 3, 4, 5, 6, 7, 8, STOREY, STOREY, 7, 5, 3, 1].forEach((high, i) => {
    const x = foot + dir * i;
    if (i >= 2) box(c, M.AIR, x, x, y + STOREY - 3, y + STOREY);
    box(c, M.WOOD, x, x, y + 1, y + high);
  });
}

/** Two yards at different heights with the sea between, and a crane bridge from shore to shore. */
function splitYard(c: Canvas): void {
  const { W, H, water, n } = c;
  const mid = Math.round(W * between(c, 0.42, 0.58));
  const gap = whole(c, 9, 12);
  const high = water + Math.round(H * between(c, 0.32, 0.38));
  const low = water + Math.round(H * 0.13);
  const highLeft = c.rng() < 0.5;
  // the low yard climbs to the bridge
  const yard = (left: boolean) => (x: number) =>
    left === highLeft ? high + 2 * n(x, 0.06, 0) : low + 2 * n(x, 0.06, 1) + (high - low) * smooth(1.6 - Math.abs(x - mid) / (gap + 16));
  const top = raise(c, [
    { from: STRIP_SEA_MARGIN, to: mid - gap, height: yard(true) },
    { from: mid + gap, to: W - 1 - STRIP_SEA_MARGIN, height: yard(false) },
  ]);
  const near = (from: number, to: number) => Math.max(...top.slice(from, to + 1));
  const y = Math.min(near(mid - gap - 24, mid), near(mid, mid + gap + 24)) - 1;
  let a = mid;
  let b = mid;
  while (top[a] < y) a--;
  while (top[b] < y) b++;
  box(c, M.STEEL, a - 2, b + 2, y - 1, y);
  for (let x = a; x <= b; x++) { // a truss under the deck
    const down = (x - a) % 12;
    const rod = y - 2 - (down < 6 ? down : 12 - down);
    if (top[x] < rod) box(c, M.STEEL, x, x, rod, rod);
    if (top[x] < y - 8) box(c, M.STEEL, x, x, y - 8, y - 8);
  }
}

// --- Cavern ---

/** Round caves on two levels, joined by tunnels to each other, to both shores and to the top. */
function chambers(c: Canvas): void {
  const { W, H, water, n } = c;
  const { from, to } = SHORES(c);
  const top = raise(c, [{ from, to, height: (x) => water + H * (0.6 + 0.06 * n(x, 0.025, 0) + 0.02 * n(x, 0.09, 1)) }]);
  const count = W <= 192 ? 3 : W <= 256 ? 4 : 5;
  const slot = (to - from) / count;
  const cave = (x: number, floor: number, rx: number, ry: number) => {
    for (let k = -rx; k <= rx; k++) {
      const h = ry * Math.sqrt(1 - (k / (rx + 1)) ** 2) + 1.5 * n(x + k, 0.2, 20);
      box(c, M.AIR, x + k, x + k, floor + 1 + Math.round(1.5 * n(x + k, 0.08, 21)), Math.min(top[Math.round(x + k)] - 4, floor + Math.max(5, h)));
    }
  };
  const lower = Array.from({ length: count }, (_, i) => ({
    x: Math.round(from + slot * (i + 0.5) + between(c, -4, 4)),
    y: water + whole(c, 3, 11),
  }));
  const upper = lower.slice(1).map((r, i) => ({ x: Math.round((r.x + lower[i].x) / 2), y: water + Math.round(H * between(c, 0.29, 0.33)) }));
  lower.forEach((r) => cave(r.x, r.y, whole(c, 11, 15), whole(c, 10, 13)));
  upper.forEach((r) => cave(r.x, r.y, whole(c, 11, 15), whole(c, 8, 11)));
  const shut = whole(c, 0, count - 2); // two neighbours with solid rock between: the way round is through the cave above
  lower.slice(1).forEach((r, i) => i !== shut && tunnel(c, lower[i].x, lower[i].y, r.x, r.y, 6));
  tunnel(c, from, water + 3, lower[0].x, lower[0].y);
  tunnel(c, lower[count - 1].x, lower[count - 1].y, to, water + 3);
  upper.forEach((r, i) => {
    const left = c.rng() < 0.5;
    if (left || i === shut) tunnel(c, lower[i].x, lower[i].y, r.x - 6, r.y);
    if (!left || i === shut) tunnel(c, lower[i + 1].x, lower[i + 1].y, r.x + 6, r.y);
    if (i !== 0 && i !== upper.length - 1) return;
    const out = i === 0 ? -1 : 1; // up and out to the surface
    const rise = top[r.x] + 2 - r.y;
    tunnel(c, r.x, r.y, r.x + out * rise * 1.3, r.y + rise, 8);
  });
}

/** The long tunnel, with its roof fallen in at the middle. */
function sinkhole(c: Canvas): void {
  const { W, H, water, n } = c;
  const { from, to } = SHORES(c);
  const mid = W * between(c, 0.42, 0.58);
  const half = W * between(c, 0.07, 0.1);
  const floor = (x: number) => Math.round(water + 4 + 2 * n(x, 0.04, 21));
  const top = raise(c, [{
    from,
    to,
    height: (x) => {
      const land = water + H * (0.44 + 0.06 * n(x, 0.025, 0) + 0.03 * n(x, 0.08, 1));
      return Math.abs(x - mid) <= half ? floor(x) + 3 * Math.max(0, n(x, 0.2, 3)) : land;
    },
  }]);
  for (let x = from; x <= to; x++) {
    const f = floor(x);
    const ceil = f + Math.round(9 + 2.5 * n(x, 0.06, 31) - 9 * Math.max(0, n(x, 0.25, 41) - 0.4));
    if (top[x] - ceil >= 4) box(c, M.AIR, x, x, f + 1, Math.max(f + 5, ceil));
    else if (Math.abs(x - mid) > half + 12 && top[x] > f) box(c, M.AIR, x, x, f + 1, top[x]); // the mouths on the shores
  }
  // a gallery over the tunnel on each side, open to the hole
  const y = Math.round(water + H * 0.3);
  for (const side of [-1, 1]) {
    const end = Math.round(mid + side * (half + W * between(c, 0.14, 0.2)));
    for (let x = Math.round(mid); side * (end - x) >= 0; x += side) {
      const f = y + Math.round(1.5 * n(x, 0.09, 51));
      if (top[x] > f) box(c, M.AIR, x, x, f + 1, top[x] - f >= 11 ? f + 6 + Math.round(1.5 * n(x, 0.15, 52)) : top[x]);
    }
  }
}

// --- Lagoon ---

/** Two bays, with an island between them. */
function twoBays(c: Canvas): void {
  const { W, H, water, n } = c;
  const h = (lane: number, share: number) => (x: number) => water + H * (share + 0.05 * n(x, 0.03, lane) + 0.02 * n(x, 0.09, lane + 5));
  const shift = between(c, -0.03, 0.03);
  const at = (t: number) => Math.round(W * (t + shift));
  raise(c, [
    { from: STRIP_SEA_MARGIN, to: at(0.25), height: h(0, 0.16) },
    { from: at(0.41), to: at(0.59), height: h(1, between(c, 0.2, 0.26)) },
    { from: at(0.75), to: W - 1 - STRIP_SEA_MARGIN, height: h(2, 0.16) },
  ]);
}

/** One bay full of rock pillars, drawn up to the surface here; `generateStrip` lowers them under it. */
function reef(c: Canvas): void {
  const { W, H, water, n } = c;
  const [a, b] = reefSea(W);
  const height = (x: number) => water + H * (0.17 + 0.06 * n(x, 0.03, 0) + 0.02 * n(x, 0.09, 1));
  raise(c, [{ from: STRIP_SEA_MARGIN, to: a, height }, { from: b, to: W - 1 - STRIP_SEA_MARGIN, height }]);
  for (let x = a + whole(c, 8, 11); x < b - 9; x += whole(c, 12, 17)) box(c, GROUND, x, x + whole(c, 2, 5), 0, water - 1);
}

// --- Sea stacks ---

/** Stacks high and low by turns, most neighbours joined by a bridge of rock. */
function bridged(c: Canvas): void {
  const count = c.W <= 192 ? 3 : c.W <= 256 ? 4 : 5;
  const odd = whole(c, 0, 1);
  const caps = stacks(c, Array.from({ length: count }, (_, i) => ({
    mid: (i + 0.5) / count,
    h: i % 2 === odd ? between(c, 0.66, 0.76) : between(c, 0.48, 0.56),
  })));
  const open = count > 3 ? whole(c, 0, count - 2) : -1; // the pair left apart
  for (let i = 1; i < count; i++) {
    const [p, q] = [caps[i - 1], caps[i]];
    if (i - 1 !== open && q.from > p.to) bridge(c, p.to - 1, p.right, q.from + 1, q.left, between(c, 0, 3));
  }
}

/** One huge stack among small ones. */
function loneGiant(c: Canvas): void {
  const giant = { mid: between(c, 0.42, 0.58), h: 0.8, big: 2 };
  const beside = c.W <= 192 ? [0.12, 0.88] : [0.08, 0.22, 0.78, 0.92];
  stacks(c, [giant, ...beside.map((mid) => ({ mid, h: between(c, 0.42, 0.54), big: 0.8 }))]);
}

// --- Split islands ---

/** One big island with a cave, between two islets. */
function mainland(c: Canvas): void {
  islands(c, [{ weight: 0.55, h: between(c, 0.1, 0.13) }, { weight: 2, h: 0.4 }, { weight: 0.55, h: between(c, 0.1, 0.13) }]);
}

/** Islands joined by arches of rock over the water. */
function arches(c: Canvas): void {
  const count = c.W <= 192 ? 3 : 4;
  const heights = shuffled(c, [0.2, 0.28, 0.16, 0.24].slice(0, count));
  const { lands, top } = islands(c, heights.map((h) => ({ weight: 1, h })));
  for (let i = 1; i < lands.length; i++) {
    const [a, b] = [lands[i - 1].to - 9, lands[i].from + 9];
    bridge(c, a, top[a], b, top[b], between(c, 9, 13), 4);
  }
}

// --- Grotto ---

/** Roof with hanging rock; `hang` rows of it at x. */
function roof(c: Canvas, hang: (x: number) => number = () => 0): void {
  for (let x = 0; x < c.W; x++) {
    const spike = Math.max(0, c.n(x, 0.22, 3) - 0.35) * 9;
    box(c, GROUND, x, x, c.H - 8 - 3 * c.n(x, 0.05, 2) - spike - hang(x), c.H - 1);
  }
}

const fill = (c: Canvas, floor: number[]) => floor.forEach((y, x) => box(c, GROUND, x, x, 0, y));

/** Tall chambers side by side at different heights, joined by a door below or a window above, by turns. */
function shafts(c: Canvas): void {
  const { W, H, water, n } = c;
  const count = W <= 192 ? 4 : W <= 256 ? 5 : 6;
  const slot = W / count;
  const wet = whole(c, 0, count - 1);
  const level = Array.from({ length: count }, () => water + whole(c, 4, Math.round(H * 0.2)));
  const floor = walkable(Array.from({ length: W }, (_, x) => {
    const i = Math.min(count - 1, Math.floor(x / slot));
    if (i === wet && Math.abs(x - slot * (i + 0.5)) <= 7) return Math.max(2, water - 4);
    return Math.round(level[i] + 2 * n(x, 0.08, 0));
  }));
  fill(c, floor);
  roof(c);
  const odd = whole(c, 0, 1);
  for (let i = 1; i < count; i++) {
    const x = Math.round(slot * i + between(c, -4, 4));
    for (let y = 0; y < H; y++) box(c, GROUND, x - 4 + 1.5 * n(y, 0.12, 10 + i), x + 4 + 1.5 * n(y, 0.12, 20 + i), y, y);
    if (i % 2 === odd) {
      for (let k = x - 7; k <= x + 7; k++) box(c, M.AIR, k, k, floor[k] + 1, floor[k] + 8);
      continue;
    }
    // a window with a sill on both sides, which is also a ledge
    const sill = Math.round(Math.max(floor[x] + 16, H * between(c, 0.44, 0.64)));
    box(c, GROUND, x - 12, x + 12, sill - 2, sill);
    box(c, M.AIR, x - 7, x + 7, sill + 1, sill + 8);
  }
  shell(c);
}

/** One high hall with terraces up both walls, a pool in the middle and rock hanging over it. */
function greatHall(c: Canvas): void {
  const { W, H, water, n } = c;
  const mid = W * between(c, 0.46, 0.54);
  const pool = whole(c, 8, 12);
  const deep = W * between(c, 0.09, 0.11); // a terrace and the slope to the next
  const reach = W * 0.4;
  const floor = walkable(Array.from({ length: W }, (_, x) => {
    const out = Math.abs(x - mid);
    if (out <= pool) return Math.max(2, water - 4);
    const up = Math.max(0, (out - (reach - 3 * deep)) / deep);
    const rise = Math.min(3, Math.floor(up) + smooth(((up % 1) - 0.65) / 0.35));
    return Math.round(water + H * (0.08 + 0.14 * rise) + 1.6 * n(x, 0.07, 0));
  }));
  fill(c, floor);
  const count = W <= 192 ? 2 : 3;
  const teeth = Array.from({ length: count }, (_, i) => ({
    x: mid + W * 0.34 * ((i + 0.5) / count - 0.5) + between(c, -5, 5),
    half: between(c, 7, 12),
    long: H * between(c, 0.18, 0.36),
  }));
  roof(c, (x) => Math.max(0, ...teeth.map((t) => t.long * (1 - Math.abs(x - t.x) / t.half))));
  shell(c);
}

/** Mostly water, with rock islands, some with a second deck, and ledges along both walls. */
function flooded(c: Canvas): void {
  const { W, H, water, n } = c;
  const count = W <= 192 ? 3 : W <= 256 ? 4 : 5;
  const slot = (W - 24) / count;
  const isles = Array.from({ length: count }, (_, i) => ({
    x: 12 + slot * (i + 0.5) + between(c, -4, 4),
    half: slot * between(c, 0.31, 0.37),
    h: water + H * between(c, 0.08, 0.2),
  }));
  const bed = Math.max(2, water - 4);
  const floor = walkable(Array.from({ length: W }, (_, x) => {
    let y = bed;
    for (const s of isles) {
      const inland = s.half - Math.abs(x - s.x);
      if (inland >= 0) y = Math.round(bed + (s.h + 2 * n(x, 0.08, 0) - bed) * Math.min(1, (inland + 1) / 6));
    }
    return y;
  }));
  fill(c, floor);
  roof(c);
  isles.forEach((s, i) => {
    if (i % 2 === 1 && c.rng() < 0.4) return;
    const y = Math.round(s.h + between(c, 15, 19)); // a deck hung from the roof at one end
    const half = Math.round(between(c, 9, 14));
    for (let x = Math.round(s.x) - half; x <= s.x + half; x++) box(c, GROUND, x, x, y - 2 - 2 * Math.abs(n(x, 0.2, 30 + i)), y + Math.round(n(x, 0.1, 40 + i)));
    const at = s.x + (c.rng() < 0.5 ? -1 : 1) * (half - 2);
    for (let k = y; k < H; k++) box(c, GROUND, at - 2 + n(k, 0.15, 50 + i), at + 2 + n(k, 0.15, 55 + i), k, k);
  });
  for (const left of [true, false]) {
    const start = Math.round(H * between(c, 0.3, 0.38));
    for (const y of [start, start + whole(c, 15, 18)]) {
      const long = whole(c, 20, 28);
      box(c, GROUND, left ? 0 : W - long, left ? long : W - 1, y - 2, y);
    }
  }
  shell(c);
}

// --- Twin forts: the left half only, as in `twinForts` ---

/** The narrowest building whose stairs, left and right by turns, stay clear of each other. */
const MIN_ROOMS = 40;

/** A tall straight tower behind a courtyard and a curtain wall. */
function keeps(c: Canvas): void {
  const { W, H, water, n } = c;
  const base = water + 13 + whole(c, 0, Math.round(H * 0.05));
  const x0 = Math.round(W * between(c, 0.11, 0.13));
  const x1 = x0 + MIN_ROOMS + whole(c, 0, 3);
  const land = Math.round(W * 0.43);
  raise(c, [
    { from: STRIP_SEA_MARGIN - 1, to: land, height: (x) => (x >= x0 - 3 ? base : base - 2 + 3 * n(x, 0.1, 0)) },
    { from: Math.round(W / 2) - 5, to: Math.round(W / 2) + 5, height: () => water + 4 },
  ]);
  const wall = wallMaterial(c);
  const top = storeys(c, { x0, x1, base, above: W <= 192 ? 3 : 4, wall, taper: 0 });
  const roofed = (x: number) => c.cells.subarray(top.roof * W + x - 3, top.roof * W + x + 5).every((m) => m !== 0);
  for (let x = top.x0; x <= top.x1; x += 7) {
    if (x === top.x0 || roofed(x)) box(c, wall, x, x + 1, top.roof + 1, top.roof + 2); // battlements, clear of the stairwell
  }
  // the curtain wall, with steps up from the courtyard and steeper ones on the enemy's side
  const cx = land - 9;
  const high = W <= 192 ? 6 : 2 * whole(c, 4, 5);
  box(c, wall, cx - 2, cx + 2, base - 2, base + high);
  for (let i = 1; i < high / 2; i++) {
    box(c, wall, cx - 2 - 2 * i, cx - 1 - 2 * i, base - 1, base + high - 2 * i);
    box(c, wall, cx + 2 + i, cx + 2 + i, base - 1, base + high - 2 * i);
  }
  box(c, wall, cx + 1, cx + 2, base + high + 1, base + high + 2);
}

/** Low rooms dug into a hill, with a door on the enemy's side and earth on top. */
function bunkers(c: Canvas): void {
  const { W, H, water, n } = c;
  const x0 = Math.round(W * between(c, 0.13, 0.15));
  const x1 = Math.max(x0 + MIN_ROOMS, Math.round(W * between(c, 0.33, 0.35)));
  const base = water + 4 + STOREY; // the upper room's floor row
  const crown = base + STOREY;
  const land = Math.round(W * 0.43);
  raise(c, [
    {
      from: STRIP_SEA_MARGIN,
      to: land,
      height: (x) => (x >= x0 - 2 && x <= x1 + 2 ? crown : crown - 0.7 * Math.min(Math.abs(x - x0 + 2), Math.abs(x - x1 - 2)) + 2 * n(x, 0.1, 0) + H * 0.02),
    },
    { from: Math.round(W / 2) - 6, to: Math.round(W / 2) + 6, height: () => water + 4 },
  ]);
  const wall = wallMaterial(c);
  const top = storeys(c, { x0, x1, base, above: 1, wall, taper: 0 });
  for (let x = x0; x <= x1; x++) if (c.cells[crown * W + x] === wall) box(c, GROUND, x, x, crown, crown);
  tunnel(c, x1 - 2, base, land, base, 5);
  box(c, wall, x1 - 4, x1 + 1, top.roof + 1, top.roof + 2); // a parapet towards the enemy
}
