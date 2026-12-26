/** A saved object: a small block of voxels that can be stamped onto any map. */
import { VoxelMaterial, type Vec3 } from '../game/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { decodeBase64, decodeVoxelsRle, encodeBase64, encodeVoxelsRle } from './CustomMapFormat';
import type { BoxRange } from './EditorSession';

export const MAX_OBJECT_SPAN = 64;
export const MAX_OBJECT_BYTES = 200 * 1024;
const MAX_OBJECT_HEIGHT = 128;

/** `voxels` index: `(y * d + z) * w + x`; AIR is empty. */
export interface ObjectShape {
  w: number;
  h: number;
  d: number;
  voxels: Uint8Array;
}

export interface EditorObject extends ObjectShape {
  id: string;
  name: string;
}

export interface StoredObject {
  v: 1;
  id: string;
  name: string;
  w: number;
  h: number;
  d: number;
  rle: string;
}

/** `shape` as a side view map takes it: each (x, y) keeps its block nearest the camera (+z), `depth` deep. */
export function flattenShape<T extends ObjectShape>(shape: T, depth: number): T {
  const { w, h, d } = shape;
  const voxels = new Uint8Array(w * h * depth);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let z = d - 1;
      while (z > 0 && shape.voxels[(y * d + z) * w + x] === VoxelMaterial.AIR) z--;
      const material = shape.voxels[(y * d + z) * w + x];
      for (let k = 0; k < depth; k++) voxels[(y * depth + k) * w + x] = material;
    }
  }
  return { ...shape, d: depth, voxels };
}

/**
 * The solid cells inside `range`'s x/z rectangle, from `range.min.y` up to the ceiling
 * (`range.max.y` is ignored; `top` bounds the height), trimmed to their bounds. `at` is the
 * shape's lowest corner on the map.
 */
export function captureObject(
  grid: VoxelGrid,
  range: BoxRange,
  top = grid.sizeY - 3,
): { ok: true; shape: ObjectShape; at: Vec3 } | { ok: false; error: string } {
  const solid = (x: number, y: number, z: number): boolean => {
    const m = grid.get(x, y, z);
    return m !== VoxelMaterial.AIR && m !== VoxelMaterial.BEDROCK;
  };
  const lo = { x: Infinity, y: Infinity, z: Infinity };
  const hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (let y = range.min.y; y <= top; y++) {
    for (let z = range.min.z; z <= range.max.z; z++) {
      for (let x = range.min.x; x <= range.max.x; x++) {
        if (!solid(x, y, z)) continue;
        lo.x = Math.min(lo.x, x);
        lo.y = Math.min(lo.y, y);
        lo.z = Math.min(lo.z, z);
        hi.x = Math.max(hi.x, x);
        hi.y = Math.max(hi.y, y);
        hi.z = Math.max(hi.z, z);
      }
    }
  }
  if (hi.x < lo.x) return { ok: false, error: 'Nothing solid in that rectangle.' };

  const w = hi.x - lo.x + 1;
  const h = hi.y - lo.y + 1;
  const d = hi.z - lo.z + 1;
  if (w > MAX_OBJECT_SPAN || d > MAX_OBJECT_SPAN) {
    return { ok: false, error: `Objects can be at most ${MAX_OBJECT_SPAN} × ${MAX_OBJECT_SPAN} blocks.` };
  }

  const voxels = new Uint8Array(w * h * d);
  for (let y = 0; y < h; y++) {
    for (let z = 0; z < d; z++) {
      for (let x = 0; x < w; x++) {
        if (solid(lo.x + x, lo.y + y, lo.z + z)) voxels[(y * d + z) * w + x] = grid.get(lo.x + x, lo.y + y, lo.z + z);
      }
    }
  }
  const shape = { w, h, d, voxels };
  if (JSON.stringify(serializeObject({ ...shape, id: '', name: '' })).length > MAX_OBJECT_BYTES) {
    return { ok: false, error: 'That object is too detailed to save (over 200 KB).' };
  }
  return { ok: true, shape, at: lo };
}

/** A quarter turn: `(x, z) -> (d - 1 - z, x)`. */
export function turnObject<T extends ObjectShape>(o: T): T {
  const voxels = new Uint8Array(o.voxels.length);
  for (let y = 0; y < o.h; y++) {
    for (let z = 0; z < o.d; z++) {
      for (let x = 0; x < o.w; x++) voxels[(y * o.w + x) * o.d + (o.d - 1 - z)] = o.voxels[(y * o.d + z) * o.w + x];
    }
  }
  return { ...o, w: o.d, d: o.w, voxels };
}

/** Left to right: `x -> w - 1 - x`. */
export function flipObject<T extends ObjectShape>(o: T): T {
  const voxels = o.voxels.slice();
  for (let row = 0; row < voxels.length; row += o.w) voxels.subarray(row, row + o.w).reverse();
  return { ...o, voxels };
}

export function serializeObject(o: EditorObject): StoredObject {
  const { id, name, w, h, d } = o;
  return { v: 1, id, name, w, h, d, rle: encodeBase64(encodeVoxelsRle(o.voxels)) };
}

/** `null` for anything this version cannot read. */
export function parseObject(data: unknown): EditorObject | null {
  if (typeof data !== 'object' || data === null) return null;
  const { v, id, name, w, h, d, rle } = data as Record<string, unknown>;
  const size = (n: unknown, max: number): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= max;
  if (v !== 1 || typeof id !== 'string' || typeof name !== 'string' || typeof rle !== 'string') return null;
  if (!size(w, MAX_OBJECT_SPAN) || !size(h, MAX_OBJECT_HEIGHT) || !size(d, MAX_OBJECT_SPAN)) return null;
  const bytes = decodeBase64(rle);
  const voxels = bytes && decodeVoxelsRle(bytes, w * h * d);
  return voxels ? { id, name, w, h, d, voxels } : null;
}
