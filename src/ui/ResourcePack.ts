import { GRASS_OVERLAY_TILE, GRASS_SIDE_TILE, TILE_PX, type LandPack } from '../render/LandTiles';
import { VoxelMaterial } from '../sim/game/Types';

export const MAX_PACK_BYTES = 256 * 1024 * 1024;
const MAX_LIST_BYTES = 32 * 1024 * 1024;
const MAX_ENTRY_BYTES = 4 * 1024 * 1024;
const MAX_SIDE = 4096;

const DAMAGED = 'That file is damaged.';

/** Minecraft Java's picture names for each tile, today's first, then those from before 2018. Oil has none. */
const PACK_NAMES: ReadonlyArray<[tile: number, names: string[]]> = [
  [VoxelMaterial.GRASS, ['grass_block_top', 'grass_top']],
  [GRASS_SIDE_TILE, ['grass_block_side', 'grass_side']],
  [GRASS_OVERLAY_TILE, ['grass_block_side_overlay', 'grass_side_overlay']],
  [VoxelMaterial.DIRT, ['dirt']],
  [VoxelMaterial.ROCK, ['stone']],
  [VoxelMaterial.SAND, ['sand']],
  [VoxelMaterial.SNOW, ['snow']],
  [VoxelMaterial.CHARRED, ['coal_block']],
  [VoxelMaterial.BEDROCK, ['bedrock']],
  [VoxelMaterial.STEEL, ['iron_block']],
  [VoxelMaterial.BRICK, ['bricks', 'brick']],
  [VoxelMaterial.CONCRETE, ['light_gray_concrete', 'concrete_silver']],
  [VoxelMaterial.GLASS, ['glass']],
  [VoxelMaterial.WOOD, ['oak_planks', 'planks_oak']],
  [VoxelMaterial.ICE, ['packed_ice', 'ice_packed', 'ice']],
];

const viewOf = async (file: Blob, from: number, length: number): Promise<DataView> => {
  const view = new DataView(await file.slice(from, from + length).arrayBuffer());
  if (view.byteLength < length) throw new Error(DAMAGED);
  return view;
};

async function inflate(packed: Blob): Promise<Blob> {
  let unpacker: DecompressionStream;
  try {
    unpacker = new DecompressionStream('deflate-raw');
  } catch {
    throw new Error("This browser can't open packs. Click a tile to choose a picture instead.");
  }
  const reader = packed.stream().pipeThrough(unpacker).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new Error(DAMAGED);
    });
    if (done) return new Blob(parts);
    size += value.byteLength;
    if (size > MAX_ENTRY_BYTES) {
      void reader.cancel().catch(() => {});
      throw new Error('A picture in that file is too big.');
    }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
}

/** Lists a .zip and reads single files out of it, without loading the rest. Its errors are for the player. */
async function openZip(file: Blob): Promise<Map<string, () => Promise<Blob>>> {
  if (file.size > MAX_PACK_BYTES) throw new Error('That file is too big.');
  // The list's own address is in a 22-byte record at the end, before a comment of up to 64 KB
  const tailStart = Math.max(0, file.size - 22 - 0xffff);
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("That isn't a .zip file.");
  const listBytes = tail.getUint32(end + 12, true);
  const listAt = tail.getUint32(end + 16, true);
  if (listBytes > MAX_LIST_BYTES) throw new Error('That file is too big.');

  const list = await viewOf(file, listAt, listBytes);
  const entries = new Map<string, () => Promise<Blob>>();
  for (let at = 0; at < listBytes; ) {
    if (at + 46 > listBytes || list.getUint32(at, true) !== 0x02014b50) throw new Error(DAMAGED);
    const flags = list.getUint16(at + 8, true);
    const method = list.getUint16(at + 10, true);
    const size = list.getUint32(at + 20, true);
    const nameLength = list.getUint16(at + 28, true);
    const next = at + 46 + nameLength + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
    if (next > listBytes) throw new Error(DAMAGED);
    const localAt = list.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameLength)).replaceAll('\\', '/');
    entries.set(name, async () => {
      if (flags & 1) throw new Error('That file is locked with a password.');
      if (size > MAX_ENTRY_BYTES) throw new Error('A picture in that file is too big.');
      const local = await viewOf(file, localAt, 30);
      if (local.getUint32(0, true) !== 0x04034b50 || (method !== 0 && method !== 8)) throw new Error(DAMAGED);
      const start = localAt + 30 + local.getUint16(26, true) + local.getUint16(28, true);
      const packed = file.slice(start, start + size);
      if (packed.size < size) throw new Error(DAMAGED);
      return method === 8 ? inflate(packed) : packed;
    });
    at = next;
  }
  return entries;
}

/** Takes the land's pictures out of a Minecraft Java resource pack. `decode` turns one picture into a tile. */
export async function packFromZip(file: Blob, decode: (picture: Blob) => Promise<Uint8Array>): Promise<LandPack> {
  const zip = await openZip(file);
  const paths = new Map<string, string>();
  for (const path of zip.keys()) {
    const name = /(?:^|\/)assets\/minecraft\/textures\/blocks?\/([a-z0-9_]+)\.png$/.exec(path)?.[1];
    if (!name) continue;
    const known = paths.get(name);
    // The shortest path is the pack itself; longer ones are its overlays for certain Minecraft versions
    if (known === undefined || path.length < known.length) paths.set(name, path);
  }
  const pack: LandPack = {};
  for (const [tile, names] of PACK_NAMES) {
    const name = names.find((n) => paths.has(n));
    if (!name) continue;
    const picture = await zip.get(paths.get(name)!)!();
    try {
      pack[tile] = await decode(picture);
    } catch {
      // One unreadable picture keeps its built-in look; the others still count.
    }
  }
  if (Object.keys(pack).length === 0) throw new Error('No Minecraft block textures in that file.');
  return pack;
}

/**
 * A PNG says its size up front, so a tiny file that opens into a giant picture is refused unopened. `pngOnly` also
 * refuses anything else: a pack holds only PNGs, while a player's own photo may be of any kind.
 */
export async function checkPngSize(picture: Blob, pngOnly = false): Promise<void> {
  const head = new DataView(await picture.slice(0, 24).arrayBuffer());
  if (head.byteLength < 24 || head.getUint32(0) !== 0x89504e47) {
    if (pngOnly) throw new Error("That isn't a PNG picture.");
    return;
  }
  if (head.getUint32(16) > MAX_SIDE || head.getUint32(20) > MAX_SIDE) throw new Error('That picture is too big.');
}

/** Browser-only: a picture's middle square as a tile; the first frame of a Minecraft animation (a tall strip). */
export async function pictureToTile(picture: Blob, pngOnly = false): Promise<Uint8Array> {
  if (picture.size > 20 * 1024 * 1024) throw new Error('That picture is too big.');
  await checkPngSize(picture, pngOnly);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(picture);
  } catch {
    throw new Error("That isn't a picture this browser can open.");
  }
  try {
    const side = Math.min(bmp.width, bmp.height);
    const strip = bmp.height > bmp.width && bmp.height % bmp.width === 0;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE_PX;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = side > TILE_PX; // small pixel art stays crisp
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, (bmp.width - side) / 2, strip ? 0 : (bmp.height - side) / 2, side, side, 0, 0, TILE_PX, TILE_PX);
    return new Uint8Array(ctx.getImageData(0, 0, TILE_PX, TILE_PX).data);
  } finally {
    bmp.close();
  }
}
