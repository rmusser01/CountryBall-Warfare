/**
 * Ready-made pieces for cities, suburbs and forts, built from boxes. A ball is about 2 blocks tall.
 * The front of each is its +z face: that is what shows when it is stamped flat on a side view map.
 */
import { VoxelMaterial as M } from '../game/Types';
import type { EditorObject } from './EditorObject';

export type ReadyGroup = 'City' | 'Suburb' | 'Fort';
export type ReadyObject = EditorObject & { group: ReadyGroup };

/** Fills x0..x1, y0..y1, z0..z1 (all inclusive) with one material; AIR carves. */
type Box = (m: M, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => void;

function build(group: ReadyGroup, id: string, name: string, w: number, h: number, d: number, draw: (box: Box) => void): ReadyObject {
  const voxels = new Uint8Array(w * h * d);
  draw((m, x0, x1, y0, y1, z0, z1) => {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) voxels.fill(m, (y * d + z) * w + x0, (y * d + z) * w + x1 + 1);
    }
  });
  return { id: `ready_${id}`, name, group, w, h, d, voxels };
}

/** Walls 2 thick from y0 to y1, empty inside. */
function walls(box: Box, m: M, w: number, d: number, y0: number, y1: number): void {
  box(m, 0, w - 1, y0, y1, 0, d - 1);
  box(M.AIR, 2, w - 3, y0, y1, 2, d - 3);
}

/**
 * Cuts x0..x1 by y0..y1 out of the front wall and puts wood behind it, in z and z + 1. Pressed flat
 * for a side view map, the opening shows that wood instead of more of the same wall.
 */
function opening(box: Box, d: number, x0: number, x1: number, y0: number, y1: number, z = 0): void {
  box(M.AIR, x0, x1, y0, y1, d - 2, d - 1);
  box(M.WOOD, x0, x1, y0, y1, z, z + 1);
}

/** A 4 wide, 6 high way in through the middle of the front wall. */
function door(box: Box, w: number, d: number): void {
  opening(box, d, w / 2 - 2, w / 2 + 1, 0, 5);
}

/** A window through the front and back walls, `wide` × 4 from (x, y). */
function windows(box: Box, d: number, x: number, y: number, wide = 4): void {
  for (const z of [0, d - 2]) box(M.GLASS, x, x + wide - 1, y, y + 3, z, z + 1);
}

/** Windows through both side walls. */
function sideWindows(box: Box, w: number, d: number, y: number): void {
  for (const x of [0, w - 2]) box(M.GLASS, x, x + 1, y, y + 3, d / 2 - 2, d / 2 + 1);
}

/** A pitched roof whose gable faces the front, rising a block for each block in from the eaves. */
function roof(box: Box, gable: M, w: number, d: number, y: number): void {
  for (let i = 0; i < w / 2; i++) {
    box(M.BRICK, i, w - 1 - i, y + i, y + i, 0, d - 1);
    if (i * 2 + 4 < w) {
      for (const z of [0, d - 2]) box(gable, i + 2, w - 3 - i, y + i, y + i, z, z + 1);
      box(M.AIR, i + 2, w - 3 - i, y + i, y + i, 2, d - 3);
    }
  }
}

/** Battlements along one edge: `wide` × 4 high teeth at each x0 (or z0, when `alongZ`). */
function teeth(box: Box, starts: number[], y: number, edge: number, alongZ = false, wide = 4): void {
  for (const s of starts) {
    if (alongZ) box(M.ROCK, edge, edge + 1, y, y + 3, s, s + wide - 1);
    else box(M.ROCK, s, s + wide - 1, y, y + 3, edge, edge + 1);
  }
}

const skyscraper = build('City', 'skyscraper', 'Skyscraper', 20, 60, 20, (box) => {
  walls(box, M.GLASS, 20, 20, 0, 57);
  for (let y = 7; y < 56; y += 8) box(M.CONCRETE, 0, 19, y, y, 0, 19);
  for (const x of [0, 18]) for (const z of [0, 18]) box(M.STEEL, x, x + 1, 0, 59, z, z + 1);
  box(M.CONCRETE, 0, 19, 57, 57, 0, 19);
  walls(box, M.CONCRETE, 20, 20, 58, 59);
  door(box, 20, 20);
});

const office = build('City', 'office', 'Office block', 32, 32, 20, (box) => {
  walls(box, M.CONCRETE, 32, 20, 0, 31);
  for (let y = 0; y < 32; y += 8) {
    for (const z of [0, 18]) box(M.GLASS, 2, 29, y + 3, y + 5, z, z + 1);
    for (const x of [0, 30]) box(M.GLASS, x, x + 1, y + 3, y + 5, 2, 17);
    for (const x of [9, 21]) box(M.CONCRETE, x, x + 1, y + 3, y + 5, 0, 19);
    box(M.AIR, 2, 29, y + 3, y + 5, 2, 17);
    box(M.CONCRETE, 0, 31, y + 7, y + 7, 0, 19);
  }
  door(box, 32, 20);
});

const apartments = build('City', 'apartments', 'Apartment block', 28, 40, 16, (box) => {
  walls(box, M.BRICK, 28, 16, 0, 39);
  for (let y = 0; y < 40; y += 8) {
    // the middle two windows of the ground floor make room for the door
    for (const x of y === 0 ? [3, 21] : [3, 9, 15, 21]) windows(box, 16, x, y + 2);
    sideWindows(box, 28, 16, y + 2);
    box(M.CONCRETE, 0, 27, y + 7, y + 7, 0, 15);
  }
  door(box, 28, 16);
});

const house = build('Suburb', 'house', 'Small house', 16, 16, 14, (box) => {
  walls(box, M.CONCRETE, 16, 14, 0, 7);
  roof(box, M.CONCRETE, 16, 14, 8);
  for (const x of [2, 11]) windows(box, 14, x, 2, 3);
  sideWindows(box, 16, 14, 2);
  door(box, 16, 14);
});

const twoStorey = build('Suburb', 'two_storey', 'Two-storey house', 20, 26, 16, (box) => {
  walls(box, M.WOOD, 20, 16, 0, 15);
  box(M.WOOD, 0, 19, 7, 7, 0, 15);
  roof(box, M.WOOD, 20, 16, 16);
  for (const x of [3, 13]) windows(box, 16, x, 2);
  for (const x of [3, 8, 13]) windows(box, 16, x, 10);
  sideWindows(box, 20, 16, 2);
  sideWindows(box, 20, 16, 10);
  door(box, 20, 16);
});

const garage = build('Suburb', 'garage', 'Garage', 16, 10, 16, (box) => {
  walls(box, M.BRICK, 16, 16, 0, 7);
  box(M.CONCRETE, 0, 15, 8, 9, 0, 15);
  opening(box, 16, 3, 12, 0, 5);
  sideWindows(box, 16, 16, 2);
});

const tree = build('Suburb', 'tree', 'Tree', 14, 22, 14, (box) => {
  for (let y = 8; y < 22; y++) {
    for (let z = 0; z < 14; z++) {
      for (let x = 0; x < 14; x++) {
        if ((x - 6.5) ** 2 + (y - 14.5) ** 2 + (z - 6.5) ** 2 <= 7.3 ** 2) box(M.GRASS, x, x, y, y, z, z);
      }
    }
  }
  box(M.WOOD, 5, 8, 0, 11, 5, 8);
});

const fence = build('Suburb', 'fence', 'Fence', 24, 6, 2, (box) => {
  for (const x of [0, 7, 15, 22]) box(M.WOOD, x, x + 1, 0, 5, 0, 1);
  for (const y of [2, 4]) box(M.WOOD, 0, 23, y, y, 0, 1);
});

const wall = build('Fort', 'wall', 'Wall section', 24, 16, 4, (box) => {
  box(M.ROCK, 0, 23, 0, 11, 0, 3);
  teeth(box, [0, 7, 13, 20], 12, 2);
});

const tower = build('Fort', 'tower', 'Corner tower', 16, 30, 16, (box) => {
  walls(box, M.ROCK, 16, 16, 0, 25);
  for (const y of [7, 15]) box(M.WOOD, 2, 13, y, y, 2, 13);
  box(M.ROCK, 0, 15, 24, 25, 0, 15);
  for (const z of [0, 14]) teeth(box, [0, 6, 12], 26, z);
  for (const x of [0, 14]) teeth(box, [0, 6, 12], 26, x, true);
  for (const y of [10, 18]) opening(box, 16, 7, 8, y, y + 3);
  door(box, 16, 16);
});

const gatehouse = build('Fort', 'gatehouse', 'Gatehouse', 28, 24, 12, (box) => {
  box(M.ROCK, 0, 27, 0, 17, 0, 11);
  for (const x of [0, 20]) box(M.ROCK, x, x + 7, 18, 19, 0, 11);
  for (const x of [0, 20]) {
    for (const z of [0, 10]) teeth(box, [x, x + 5], 20, z, false, 3);
  }
  for (const z of [0, 10]) box(M.ROCK, 11, 16, 18, 19, z, z + 1);
  box(M.AIR, 10, 17, 0, 9, 0, 11); // the gateway, right through
  // the gatehouse is solid, so these are niches: the wood is at the back of each
  for (const x of [3, 23]) opening(box, 12, x, x + 1, 10, 13, 8);
});

const keep = build('Fort', 'keep', 'Castle keep', 40, 36, 40, (box) => {
  walls(box, M.ROCK, 40, 40, 0, 25);
  for (const y of [8, 17]) box(M.WOOD, 2, 37, y, y, 2, 37);
  box(M.ROCK, 0, 39, 26, 27, 0, 39);
  for (const z of [0, 38]) teeth(box, [12, 18, 24], 28, z);
  for (const x of [0, 38]) teeth(box, [12, 18, 24], 28, x, true);
  for (const x of [0, 30]) {
    for (const z of [0, 30]) {
      box(M.ROCK, x, x + 9, 0, 31, z, z + 9);
      for (const edge of [z, z + 8]) teeth(box, [x, x + 6], 32, edge);
      for (const edge of [x, x + 8]) teeth(box, [z, z + 6], 32, edge, true);
    }
  }
  for (const x of [13, 25]) opening(box, 40, x, x + 1, 12, 15);
  door(box, 40, 40);
});

export const READY_MADE: readonly ReadyObject[] = [
  skyscraper,
  office,
  apartments,
  house,
  twoStorey,
  garage,
  tree,
  fence,
  wall,
  tower,
  gatehouse,
  keep,
];
