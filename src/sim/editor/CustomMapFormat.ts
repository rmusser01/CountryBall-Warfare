import {
  MAP_SIZE_PRESETS,
  getBoardPreset,
  TEAM_COLORS,
  MAX_VOXEL_MATERIAL,
  VoxelMaterial,
  type BiomeId,
  type CustomSpawnPin,
  type FortSlotDef,
  type MapSizeId,
} from '../game/Types';
import { CUSTOM_WATER_MAX, CUSTOM_WATER_MIN } from '../core/Types';
import { VoxelGrid } from '../voxel/VoxelGrid';
import {
  MAX_CUSTOM_FORT_SLOTS,
  recomputeFortSlotNeighbors,
  validateCustomFortSlots,
} from '../voxel/FortSlotGraph';

export { CUSTOM_WATER_MAX, CUSTOM_WATER_MIN, MAX_CUSTOM_FORT_SLOTS };

/** 2 adds the building materials; a version 1 map is still valid. */
export const CUSTOM_MAP_VERSION = 2 as const;
/** A side view (strip) map. Its own version, so an older build refuses it instead of misreading it. */
export const CUSTOM_STRIP_VERSION = 3 as const;
export const MAX_CUSTOM_SPAWNS = 20;
export const MAX_CBMAP_BYTES = 2 * 1024 * 1024;

const MAX_MAP_NAME_LENGTH = 40;
const MAX_MAP_ID_LENGTH = 64;
const SHORT_RUN_MAX = 16;
const LONG_RUN_MAX = 65536;

const VALID_BIOMES: ReadonlySet<BiomeId> = new Set<BiomeId>([
  'temperate',
  'alpine',
  'desert',
  'volcanic',
]);

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const BASE64_DECODE_TABLE = (() => {
  const table = new Int8Array(128);
  table.fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i++) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

export interface CustomMapData {
  version: 2 | 3;
  /** Side view maps only; `mapSize` then names a strip size. */
  view?: 'side';
  id: string;
  name: string;
  mapSize: MapSizeId;
  biome: BiomeId;
  waterLevel: number;
  spawns: CustomSpawnPin[];
  voxelsRleBase64: string;
  updatedAt: number;
  fortSlots?: FortSlotDef[];
  fortTeamCount?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function isMapSizeId(value: unknown): value is MapSizeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MAP_SIZE_PRESETS, value);
}

function isBiomeId(value: unknown): value is BiomeId {
  return typeof value === 'string' && VALID_BIOMES.has(value as BiomeId);
}

function sanitizeMapName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Untitled Island';
  // Strip ASCII control characters and collapse surrounding whitespace
  let cleaned = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += raw[i];
    }
  }
  const trimmed = cleaned.trim().slice(0, MAX_MAP_NAME_LENGTH).trim();
  return trimmed.length > 0 ? trimmed : 'Untitled Island';
}

function sanitizeMapId(raw: unknown): string {
  if (typeof raw !== 'string') return 'custom_map';
  const trimmed = raw.trim().slice(0, MAX_MAP_ID_LENGTH);
  return trimmed.length > 0 ? trimmed : 'custom_map';
}

function sanitizeSpawns(
  rawSpawns: readonly unknown[],
  sizeX: number,
  sizeY: number,
  sizeZ: number,
): CustomSpawnPin[] {
  const result: CustomSpawnPin[] = [];
  for (let i = 0; i < rawSpawns.length && result.length < MAX_CUSTOM_SPAWNS; i++) {
    const item = rawSpawns[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.x !== 'number' ||
      !Number.isFinite(rec.x) ||
      typeof rec.y !== 'number' ||
      !Number.isFinite(rec.y) ||
      typeof rec.z !== 'number' ||
      !Number.isFinite(rec.z)
    ) {
      continue;
    }

    const rawTeam = rec.teamIndex;
    const teamIndex =
      typeof rawTeam === 'number' &&
      Number.isInteger(rawTeam) &&
      rawTeam >= 0 &&
      rawTeam < TEAM_COLORS.length
        ? rawTeam
        : null;

    const id =
      typeof rec.id === 'string' && rec.id.trim().length > 0
        ? rec.id.trim().slice(0, MAX_MAP_ID_LENGTH)
        : `spawn_${result.length + 1}`;

    result.push({
      id,
      x: clamp(rec.x, 0, sizeX),
      y: clamp(rec.y, 0, sizeY),
      z: clamp(rec.z, 0, sizeZ),
      teamIndex,
    });
  }
  return result;
}

function sanitizeFortSlots(
  rawSlots: readonly unknown[],
  sizeX: number,
  sizeY: number,
  sizeZ: number,
): FortSlotDef[] {
  const result: FortSlotDef[] = [];
  const seenIds = new Set<string>();
  const pendingBridgeTargets = new Map<string, string>();

  for (let i = 0; i < rawSlots.length && result.length < MAX_CUSTOM_FORT_SLOTS; i++) {
    const item = rawSlots[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.x !== 'number' ||
      !Number.isFinite(rec.x) ||
      typeof rec.y !== 'number' ||
      !Number.isFinite(rec.y) ||
      typeof rec.z !== 'number' ||
      !Number.isFinite(rec.z)
    ) {
      continue;
    }

    const baseId =
      typeof rec.id === 'string' && rec.id.trim().length > 0
        ? rec.id.trim().slice(0, MAX_MAP_ID_LENGTH)
        : `fort_${result.length + 1}`;
    let id = baseId;
    if (seenIds.has(id)) {
      let suffix = 2;
      while (true) {
        const tag = `_${suffix}`;
        const candidate = `${baseId.slice(0, Math.max(1, MAX_MAP_ID_LENGTH - tag.length))}${tag}`;
        if (!seenIds.has(candidate)) {
          id = candidate;
          break;
        }
        suffix++;
      }
    }
    seenIds.add(id);

    const rawTeam = rec.ownerTeamIndex;
    const ownerTeamIndex =
      typeof rawTeam === 'number' &&
      Number.isInteger(rawTeam) &&
      rawTeam >= 0 &&
      rawTeam < TEAM_COLORS.length
        ? rawTeam
        : null;

    const isKeep = rec.isKeep === true;
    const slot: FortSlotDef = {
      id,
      x: clamp(Math.floor(rec.x), 0, Math.max(0, sizeX - 1)),
      y: clamp(Math.floor(rec.y), 1, Math.max(1, sizeY - 1)),
      z: clamp(Math.floor(rec.z), 0, Math.max(0, sizeZ - 1)),
      ownerTeamIndex,
      isKeep,
      neighbors: [],
    };
    result.push(slot);

    if (!isKeep && typeof rec.bridgeTargetSlotId === 'string') {
      const targetId = rec.bridgeTargetSlotId.trim().slice(0, MAX_MAP_ID_LENGTH);
      if (targetId.length > 0) {
        pendingBridgeTargets.set(id, targetId);
      }
    }
  }

  for (const slot of result) {
    if (slot.isKeep) continue;
    const targetId = pendingBridgeTargets.get(slot.id);
    if (targetId && targetId !== slot.id && seenIds.has(targetId)) {
      slot.bridgeTargetSlotId = targetId;
    }
  }

  return result;
}

/**
 * Pure-TypeScript RFC-4648 base64 encoder operating directly on `Uint8Array`.
 */
export function encodeBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return '';

  const chunks: string[] = [];
  const CHUNK_STRIDE = 3072; // multiple of 3 bytes -> 4096 chars per chunk

  for (let start = 0; start < len; start += CHUNK_STRIDE) {
    const end = Math.min(start + CHUNK_STRIDE, len);
    let piece = '';
    let i = start;

    for (; i + 2 < end; i += 3) {
      const triple = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      piece +=
        BASE64_ALPHABET[(triple >> 18) & 0x3f] +
        BASE64_ALPHABET[(triple >> 12) & 0x3f] +
        BASE64_ALPHABET[(triple >> 6) & 0x3f] +
        BASE64_ALPHABET[triple & 0x3f];
    }

    const remaining = end - i;
    if (remaining === 1) {
      const b0 = bytes[i];
      piece +=
        BASE64_ALPHABET[(b0 >> 2) & 0x3f] +
        BASE64_ALPHABET[(b0 & 0x03) << 4] +
        '==';
    } else if (remaining === 2) {
      const b0 = bytes[i];
      const b1 = bytes[i + 1];
      piece +=
        BASE64_ALPHABET[(b0 >> 2) & 0x3f] +
        BASE64_ALPHABET[((b0 & 0x03) << 4) | ((b1 >> 4) & 0x0f)] +
        BASE64_ALPHABET[(b1 & 0x0f) << 2] +
        '=';
    }

    chunks.push(piece);
  }

  return chunks.join('');
}

/**
 * Pure-TypeScript RFC-4648 base64 decoder.
 * Rejects invalid lengths, non-base64 characters, and misplaced padding cleanly.
 */
export function decodeBase64(b64: string): Uint8Array | null {
  if (typeof b64 !== 'string') return null;
  const len = b64.length;
  if (len === 0) return new Uint8Array(0);
  if ((len & 3) !== 0) return null;

  let padding = 0;
  if (b64.charCodeAt(len - 1) === 61 /* '=' */) {
    padding++;
    if (b64.charCodeAt(len - 2) === 61 /* '=' */) {
      padding++;
    }
  }

  const outLen = (len >> 2) * 3 - padding;
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  const fullEnd = padding > 0 ? len - 4 : len;

  for (let i = 0; i < fullEnd; i += 4) {
    const c0 = b64.charCodeAt(i);
    const c1 = b64.charCodeAt(i + 1);
    const c2 = b64.charCodeAt(i + 2);
    const c3 = b64.charCodeAt(i + 3);
    if (c0 >= 128 || c1 >= 128 || c2 >= 128 || c3 >= 128) return null;

    const v0 = BASE64_DECODE_TABLE[c0];
    const v1 = BASE64_DECODE_TABLE[c1];
    const v2 = BASE64_DECODE_TABLE[c2];
    const v3 = BASE64_DECODE_TABLE[c3];
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outIdx++] = (triple >> 16) & 0xff;
    out[outIdx++] = (triple >> 8) & 0xff;
    out[outIdx++] = triple & 0xff;
  }

  if (padding > 0) {
    const i = len - 4;
    const c0 = b64.charCodeAt(i);
    const c1 = b64.charCodeAt(i + 1);
    if (c0 >= 128 || c1 >= 128) return null;
    const v0 = BASE64_DECODE_TABLE[c0];
    const v1 = BASE64_DECODE_TABLE[c1];
    if (v0 < 0 || v1 < 0) return null;

    if (padding === 2) {
      out[outIdx++] = ((v0 << 2) | (v1 >> 4)) & 0xff;
    } else {
      const c2 = b64.charCodeAt(i + 2);
      if (c2 >= 128) return null;
      const v2 = BASE64_DECODE_TABLE[c2];
      if (v2 < 0) return null;
      out[outIdx++] = ((v0 << 2) | (v1 >> 4)) & 0xff;
      out[outIdx++] = (((v1 & 0x0f) << 4) | (v2 >> 2)) & 0xff;
    }
  }

  return out;
}

/**
 * Hybrid RLE encoder for voxel materials (`0..MAX_VOXEL_MATERIAL`):
 * - Materials `0..7`, short runs (`1..16`): 1 byte `((len - 1) << 3) | mat` (high bit `0`)
 * - Long runs (`17..65536`), and every run of a material above 7: 3 bytes
 *   `[0x80 | mat, (len - 1) & 0xff, ((len - 1) >> 8) & 0xff]`
 * A run costs 1 byte if short and material <= BEDROCK, else 3 (<= its length when it is over 16 long), so the
 * output never exceeds n + 2 * (voxels of material > BEDROCK).
 */
export function encodeVoxelsRle(raw: Uint8Array): Uint8Array {
  const n = raw.length;
  if (n === 0) return new Uint8Array(0);

  let extra = 0;
  for (let k = 0; k < n; k++) if (raw[k] > VoxelMaterial.BEDROCK) extra += 2;
  const out = new Uint8Array(n + extra);
  let outIdx = 0;
  let i = 0;

  while (i < n) {
    const mat = raw[i];
    let runLen = 1;
    while (i + runLen < n && runLen < LONG_RUN_MAX && raw[i + runLen] === mat) {
      runLen++;
    }

    if (runLen <= SHORT_RUN_MAX && mat <= VoxelMaterial.BEDROCK) {
      out[outIdx++] = ((runLen - 1) << 3) | mat;
    } else {
      const lenMinusOne = runLen - 1;
      out[outIdx++] = 0x80 | mat;
      out[outIdx++] = lenMinusOne & 0xff;
      out[outIdx++] = (lenMinusOne >> 8) & 0xff;
    }

    i += runLen;
  }

  return out.slice(0, outIdx);
}

/**
 * Hybrid RLE decoder with zip-bomb bounds checking before every write.
 * Returns `null` if truncated, over-length, under-length, or containing an invalid material.
 */
export function decodeVoxelsRle(encoded: Uint8Array, expectedLength: number): Uint8Array | null {
  if (!Number.isInteger(expectedLength) || expectedLength < 0) return null;

  const out = new Uint8Array(expectedLength);
  let inIdx = 0;
  let offset = 0;
  const encLen = encoded.length;

  while (inIdx < encLen) {
    const header = encoded[inIdx++];
    const mat = (header & 0x80) === 0 ? header & 0x07 : header & 0x7f;
    if (mat > MAX_VOXEL_MATERIAL) return null;

    let runLen: number;
    if ((header & 0x80) === 0) {
      runLen = ((header >> 3) & 0x0f) + 1;
    } else {
      if (inIdx + 1 >= encLen) return null;
      const lo = encoded[inIdx++];
      const hi = encoded[inIdx++];
      runLen = ((hi << 8) | lo) + 1;
    }

    if (offset + runLen > expectedLength) {
      return null;
    }

    out.fill(mat, offset, offset + runLen);
    offset += runLen;
  }

  if (offset !== expectedLength) {
    return null;
  }

  return out;
}

/**
 * Serializes an editor map and its `VoxelGrid` into a `.cbmap` JSON-ready `CustomMapData` object.
 */
export function serializeCustomMap(params: {
  id: string;
  name: string;
  mapSize: MapSizeId;
  biome: BiomeId;
  waterLevel: number;
  spawns: readonly CustomSpawnPin[];
  grid: VoxelGrid;
  updatedAt?: number;
  fortSlots?: readonly FortSlotDef[];
  fortTeamCount?: number;
}): CustomMapData {
  const strip = params.grid.strip;
  const preset = getBoardPreset(strip ? 'side' : undefined, params.mapSize);
  const waterLevel = Number.isFinite(params.waterLevel)
    ? clamp(params.waterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
    : preset.initialWaterLevel;
  const rle = encodeVoxelsRle(params.grid.rawData());

  const data: CustomMapData = {
    version: strip ? CUSTOM_STRIP_VERSION : CUSTOM_MAP_VERSION,
    ...(strip ? { view: 'side' as const } : {}),
    id: sanitizeMapId(params.id),
    name: sanitizeMapName(params.name),
    mapSize: params.mapSize,
    biome: params.biome,
    waterLevel,
    spawns: sanitizeSpawns(params.spawns, preset.sizeX, preset.sizeY, preset.sizeZ),
    voxelsRleBase64: encodeBase64(rle),
    updatedAt:
      params.updatedAt !== undefined && Number.isFinite(params.updatedAt)
        ? params.updatedAt
        : Date.now(),
  };

  if (!strip && params.fortSlots && params.fortSlots.length > 0) {
    const sanitizedFortSlots = sanitizeFortSlots(
      params.fortSlots,
      preset.sizeX,
      preset.sizeY,
      preset.sizeZ,
    );
    if (sanitizedFortSlots.length > 0) {
      recomputeFortSlotNeighbors(sanitizedFortSlots, params.grid, waterLevel);
      const fortTeamCount =
        typeof params.fortTeamCount === 'number' &&
        Number.isInteger(params.fortTeamCount) &&
        params.fortTeamCount >= 0 &&
        params.fortTeamCount <= TEAM_COLORS.length
          ? params.fortTeamCount
          : validateCustomFortSlots(sanitizedFortSlots, params.grid, waterLevel).teamCount;
      data.fortSlots = sanitizedFortSlots;
      data.fortTeamCount = fortTeamCount;
    }
  }

  return data;
}

/** Why a serialized map must not be written: it could never be loaded again. `null` when it fits. */
export function mapSizeError(json: string): string | null {
  return json.length > MAX_CBMAP_BYTES
    ? 'Map is too large to save (over the 2 MB limit). Remove some detail and try again.'
    : null;
}

/**
 * Parses and validates a `.cbmap` JSON string into a sanitized `CustomMapData` and hydrated `VoxelGrid`.
 * Forces `y = 0` to `BEDROCK` and marks all chunks dirty.
 */
export function parseCustomMapJson(
  rawJson: string,
  maxLength = MAX_CBMAP_BYTES,
): { ok: true; map: CustomMapData; grid: VoxelGrid } | { ok: false; error: string } {
  if (typeof rawJson !== 'string') {
    return { ok: false, error: 'Map payload must be a JSON string.' };
  }
  if (rawJson.length > maxLength) {
    return { ok: false, error: 'Map file exceeds maximum 2 MB limit.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Map JSON root must be an object.' };
  }

  const obj = parsed as Record<string, unknown>;

  const strip = obj.version === CUSTOM_STRIP_VERSION;
  if (strip ? obj.view !== 'side' : obj.version !== 1 && obj.version !== CUSTOM_MAP_VERSION) {
    return { ok: false, error: `Unsupported map version: ${String(obj.version)}.` };
  }

  if (!isMapSizeId(obj.mapSize)) {
    return { ok: false, error: `Invalid mapSize: ${String(obj.mapSize)}.` };
  }

  if (!isBiomeId(obj.biome)) {
    return { ok: false, error: `Invalid biome: ${String(obj.biome)}.` };
  }

  if (typeof obj.waterLevel !== 'number' || !Number.isFinite(obj.waterLevel)) {
    return { ok: false, error: 'Invalid waterLevel.' };
  }

  if (typeof obj.voxelsRleBase64 !== 'string' || obj.voxelsRleBase64.length === 0) {
    return { ok: false, error: 'Missing or invalid voxelsRleBase64 payload.' };
  }

  if (obj.spawns !== undefined && !Array.isArray(obj.spawns)) {
    return { ok: false, error: 'Invalid spawns list.' };
  }

  if (obj.fortSlots !== undefined && !Array.isArray(obj.fortSlots)) {
    return { ok: false, error: 'Invalid fortSlots list.' };
  }

  const preset = getBoardPreset(strip ? 'side' : undefined, obj.mapSize);
  const rleBytes = decodeBase64(obj.voxelsRleBase64);
  if (rleBytes === null) {
    return { ok: false, error: 'Corrupt base64 voxel data.' };
  }

  const expectedLength = preset.sizeX * preset.sizeY * preset.sizeZ;
  const rawVoxels = decodeVoxelsRle(rleBytes, expectedLength);
  if (rawVoxels === null) {
    return { ok: false, error: 'Corrupt or oversized RLE voxel data.' };
  }

  const grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ, { strip });
  const gridData = grid.rawData();
  gridData.set(rawVoxels);
  if (strip) {
    // A file is free to disagree with itself across the depth; the middle slice wins
    for (let y = 0; y < preset.sizeY; y++) {
      const row = (z: number): number => (y * preset.sizeZ + z) * preset.sizeX;
      for (let z = 0; z < preset.sizeZ; z++) gridData.copyWithin(row(z), row(grid.planeZ), row(grid.planeZ) + preset.sizeX);
    }
  }
  // Enforce indestructible bedrock floor at y = 0
  gridData.fill(VoxelMaterial.BEDROCK, 0, preset.sizeX * preset.sizeZ);
  grid.markAllDirty();

  const map: CustomMapData = {
    version: strip ? CUSTOM_STRIP_VERSION : CUSTOM_MAP_VERSION,
    ...(strip ? { view: 'side' as const } : {}),
    id: sanitizeMapId(obj.id),
    name: sanitizeMapName(obj.name),
    mapSize: obj.mapSize,
    biome: obj.biome,
    waterLevel: clamp(obj.waterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX),
    spawns: Array.isArray(obj.spawns)
      ? sanitizeSpawns(obj.spawns, preset.sizeX, preset.sizeY, preset.sizeZ).map((pin) =>
          strip ? { ...pin, z: grid.planeZ } : pin,
        )
      : [],
    voxelsRleBase64: obj.voxelsRleBase64,
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : Date.now(),
  };

  if (!strip && Array.isArray(obj.fortSlots)) {
    const sanitizedFortSlots = sanitizeFortSlots(
      obj.fortSlots,
      preset.sizeX,
      preset.sizeY,
      preset.sizeZ,
    );
    if (sanitizedFortSlots.length > 0) {
      recomputeFortSlotNeighbors(sanitizedFortSlots, grid, map.waterLevel);
      map.fortSlots = sanitizedFortSlots;
      map.fortTeamCount = validateCustomFortSlots(sanitizedFortSlots, grid, map.waterLevel).teamCount;
    }
  }

  return { ok: true, map, grid };
}

export const deserializeCustomMap = parseCustomMapJson;
