import { describe, expect, it } from 'vitest';
import { LAND_PACK_KEY, loadLandPack, saveLandPack } from '../../src/storage/LandPackStore';
import { TILE_BYTES } from '../../src/render/LandTiles';
import type { StorageLike } from '../../src/storage/CustomMapStore';

const memory = (): StorageLike & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
};
const tile = (v: number): Uint8Array => new Uint8Array(TILE_BYTES).fill(v);

describe('LandPackStore', () => {
  it('remembers a pack, and forgets it when it is emptied', () => {
    const storage = memory();
    expect(loadLandPack(storage)).toEqual({ name: '', pack: {} });
    expect(saveLandPack({ name: 'Faithful', pack: { 2: tile(7), 15: tile(9) } }, storage)).toBe(true);
    expect(loadLandPack(storage)).toEqual({ name: 'Faithful', pack: { 2: tile(7), 15: tile(9) } });
    expect(saveLandPack({ name: '', pack: {} }, storage)).toBe(true);
    expect(storage.map.size).toBe(0);
  });

  it('a full pack takes well under a tenth of the usual 5 MB', () => {
    const storage = memory();
    saveLandPack({ name: 'x', pack: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, tile(i)])) }, storage);
    expect(storage.map.get(LAND_PACK_KEY)!.length).toBeLessThan(500_000);
  });

  it('drops damaged data instead of failing', () => {
    const storage = memory();
    for (const bad of ['{', 'null', '7', '{"name":3}', '{"tiles":[1]}', '{"name":"a","tiles":{"2":"AAAA","99":"AAAA","x":5}}']) {
      storage.map.set(LAND_PACK_KEY, bad);
      expect(loadLandPack(storage).pack, bad).toEqual({});
    }
  });

  it('does not bring an older pack back after one that would not fit', () => {
    const storage = memory();
    saveLandPack({ name: 'old', pack: { 2: tile(1) } }, storage);
    storage.setItem = () => { throw new Error('QuotaExceededError'); };
    expect(saveLandPack({ name: 'new', pack: { 2: tile(2) } }, storage)).toBe(false);
    expect(loadLandPack(storage)).toEqual({ name: '', pack: {} });
  });

  it('says so when there is no room, or no storage', () => {
    const full: StorageLike = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
    expect(saveLandPack({ name: 'a', pack: { 2: tile(1) } }, full)).toBe(false);
    expect(saveLandPack({ name: 'a', pack: { 2: tile(1) } }, null)).toBe(false);
    expect(loadLandPack(null)).toEqual({ name: '', pack: {} });
  });
});
