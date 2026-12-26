import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_PACK_BYTES, checkPngSize, packFromZip } from '../../src/ui/ResourcePack';
import { GRASS_OVERLAY_TILE, GRASS_SIDE_TILE, TILE_BYTES } from '../../src/render/LandTiles';
import { VoxelMaterial } from '../../src/sim/game/Types';

interface Entry { name: string; data: string; stored?: boolean; flags?: number; claims?: number; method?: number }

/** A real .zip, as any archiver writes it. */
function zip(entries: Entry[]): Uint8Array<ArrayBuffer> {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const e of entries) {
    const raw = Buffer.from(e.data);
    const body = e.stored ? raw : deflateRawSync(raw);
    const name = Buffer.from(e.name);
    const method = e.method ?? (e.stored ? 0 : 8);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(e.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.claims ?? raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(3, 28); // extra field, a different size from the one in the list below
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(e.flags ?? 0, 8);
    head.writeUInt16LE(method, 10);
    head.writeUInt32LE(body.length, 20);
    head.writeUInt32LE(e.claims ?? raw.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(at, 42);
    parts.push(local, name, Buffer.alloc(3), body);
    central.push(head, name);
    at += 33 + name.length + body.length;
  }
  const list = Buffer.concat(central);
  const end = Buffer.alloc(22 + 9);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  end.writeUInt16LE(9, 20);
  end.write('a comment', 22);
  return new Uint8Array(Buffer.concat([...parts, list, end]));
}
const file = (bytes: Uint8Array<ArrayBuffer>): Blob => new Blob([bytes]);
const block = (name: string, data = name): Entry => ({ name: `assets/minecraft/textures/block/${name}.png`, data });
/** Stands in for the browser's picture reader: marks a tile with the picture's text. */
const decode = async (picture: Blob): Promise<Uint8Array> => {
  const text = await picture.text();
  if (text === 'broken') throw new Error('Not a picture.');
  const out = new Uint8Array(TILE_BYTES);
  out.set(Buffer.from(text).subarray(0, 40));
  return out;
};
const read = async (bytes: Uint8Array<ArrayBuffer>): Promise<Record<string, string>> => {
  const pack = await packFromZip(file(bytes), decode);
  return Object.fromEntries(Object.entries(pack).map(([k, v]) => [k, Buffer.from(v!).toString().replace(/\0+$/, '')]));
};

describe('packFromZip', () => {
  it('reads a current resource pack, packed and stored', async () => {
    const got = await read(
      zip([
        { name: 'pack.mcmeta', data: '{}' },
        block('grass_block_top'),
        { ...block('grass_block_side'), stored: true },
        block('grass_block_side_overlay'),
        block('dirt'),
        block('stone'),
        block('bricks'),
        block('diamond_ore'),
        { name: 'assets/minecraft/textures/item/sand.png', data: 'item' },
      ]),
    );
    expect(got).toEqual({
      [GRASS_SIDE_TILE]: 'grass_block_side',
      [GRASS_OVERLAY_TILE]: 'grass_block_side_overlay',
      [VoxelMaterial.GRASS]: 'grass_block_top',
      [VoxelMaterial.DIRT]: 'dirt',
      [VoxelMaterial.ROCK]: 'stone',
      [VoxelMaterial.BRICK]: 'bricks',
    });
  });

  it('reads old names, and a pack zipped inside a folder with junk beside it', async () => {
    const old = (n: string): Entry => ({ name: `My Pack/assets/minecraft/textures/blocks/${n}.png`, data: n });
    const got = await read(zip([old('grass_top'), old('grass_side'), old('brick'), old('planks_oak'), { name: '__MACOSX/My Pack/assets/minecraft/textures/blocks/._sand.png', data: 'junk' }]));
    expect(got).toEqual({
      [VoxelMaterial.GRASS]: 'grass_top',
      [GRASS_SIDE_TILE]: 'grass_side',
      [VoxelMaterial.BRICK]: 'brick',
      [VoxelMaterial.WOOD]: 'planks_oak',
    });
  });

  it('prefers the main folder over a version overlay', async () => {
    const got = await read(zip([block('dirt', 'main'), { name: 'overlay_42/assets/minecraft/textures/block/dirt.png', data: 'other' }]));
    expect(got).toEqual({ [VoxelMaterial.DIRT]: 'main' });
  });

  it('skips one unreadable picture and keeps the rest', async () => {
    expect(await read(zip([block('dirt', 'broken'), block('stone')]))).toEqual({ [VoxelMaterial.ROCK]: 'stone' });
  });

  it('explains what is wrong with a file it cannot use', async () => {
    const good = zip([block('dirt', 'x'.repeat(5000))]);
    await expect(read(new Uint8Array(Buffer.from('not a zip at all, just some text')))).rejects.toThrow("That isn't a .zip file.");
    await expect(read(new Uint8Array(0))).rejects.toThrow("That isn't a .zip file.");
    await expect(read(good.slice(0, good.length - 40))).rejects.toThrow("That isn't a .zip file.");
    await expect(read(good.slice(60))).rejects.toThrow('That file is damaged.');
    await expect(read(zip([{ name: 'photo.png', data: 'x' }]))).rejects.toThrow('No Minecraft block textures in that file.');
    await expect(read(zip([block('dirt', 'broken')]))).rejects.toThrow('No Minecraft block textures in that file.');
    await expect(read(zip([{ ...block('dirt'), flags: 1 }]))).rejects.toThrow('That file is locked with a password.');
    await expect(read(zip([{ ...block('dirt'), method: 14 }]))).rejects.toThrow('That file is damaged.');
    const huge = { size: MAX_PACK_BYTES + 1 } as Blob;
    await expect(packFromZip(huge, decode)).rejects.toThrow('That file is too big.');
  });

  it('stops unpacking a picture that is far bigger than it claims', async () => {
    const bomb = zip([{ ...block('dirt', '0'.repeat(6 * 1024 * 1024)), claims: 10 }]);
    expect(bomb.length).toBeLessThan(20_000);
    await expect(read(bomb)).rejects.toThrow('A picture in that file is too big.');
  });
});

describe('packFromZip in an older browser', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('says packs cannot be opened, not a script error', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    await expect(read(zip([block('dirt')]))).rejects.toThrow("This browser can't open packs. Click a tile to choose a picture instead.");
  });
});

describe('checkPngSize', () => {
  const png = (w: number, h: number): Blob => {
    const b = Buffer.alloc(24);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    b.write('IHDR', 12);
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return new Blob([new Uint8Array(b)]);
  };
  it('refuses a small file that would open into a giant picture', async () => {
    await expect(checkPngSize(png(30000, 30000))).rejects.toThrow('That picture is too big.');
    await expect(checkPngSize(png(16, 512))).resolves.toBeUndefined();
    await expect(checkPngSize(new Blob(['a jpeg, say']))).resolves.toBeUndefined();
  });
  it('in a pack, refuses a picture that only calls itself a PNG, as its size cannot be known', async () => {
    await expect(checkPngSize(new Blob(['a jpeg, say']), true)).rejects.toThrow("That isn't a PNG picture.");
    await expect(checkPngSize(png(16, 16), true)).resolves.toBeUndefined();
  });
});
