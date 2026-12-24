import { describe, it, expect } from 'vitest';
import {
  CUSTOM_MAP_VERSION,
  CUSTOM_WATER_MAX,
  CUSTOM_WATER_MIN,
  MAX_CBMAP_BYTES,
  MAX_CUSTOM_FORT_SLOTS,
  MAX_CUSTOM_SPAWNS,
  decodeBase64,
  decodeVoxelsRle,
  deserializeCustomMap,
  encodeBase64,
  encodeVoxelsRle,
  parseCustomMapJson,
  serializeCustomMap,
} from '../../src/sim/editor/CustomMapFormat';
import { validateCustomFortSlots } from '../../src/sim/editor/FortSlotGraph';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  MAP_SIZE_PRESETS,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  MAX_VOXEL_MATERIAL,
  VoxelMaterial,
  type CustomSpawnPin,
  type FortSlotDef,
  type FortTemplateId,
  type MatchConfig,
} from '../../src/sim/game/Types';
import { generateFortArena } from '../../src/sim/voxel/FortMapGenerator';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

describe('CustomMapFormat hybrid RLE, pure-TS Base64 & VoxelGrid.clone', () => {
  it('round-trips arbitrary byte arrays through pure-TS base64 without DOM/Buffer', () => {
    const sample = new Uint8Array(259);
    for (let i = 0; i < sample.length; i++) sample[i] = (i * 37 + 13) & 0xff;
    const b64 = encodeBase64(sample);
    const decoded = decodeBase64(b64);
    expect(decoded).not.toBeNull();
    expect(Array.from(decoded!)).toEqual(Array.from(sample));
  });

  it('handles base64 padding lengths (0, 1, 2, 3 bytes) and rejects invalid base64 inputs', () => {
    for (const len of [0, 1, 2, 3, 4, 5, 6]) {
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = (i * 53 + 7) & 0xff;
      const b64 = encodeBase64(bytes);
      const decoded = decodeBase64(b64);
      expect(decoded).not.toBeNull();
      expect(Array.from(decoded!)).toEqual(Array.from(bytes));
    }

    expect(decodeBase64('abc')).toBeNull(); // non-multiple of 4
    expect(decodeBase64('ab$d')).toBeNull(); // invalid char
    expect(decodeBase64('===A')).toBeNull(); // misplaced padding
    expect(decodeBase64('A===')).toBeNull(); // too much padding
    expect(decodeBase64('ab=c')).toBeNull(); // padding not at end
  });

  it('compresses a Large 256×80×256 procedural island under 150KB and round-trips losslessly', () => {
    const p = MAP_SIZE_PRESETS.large;
    const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
    generateIsland(grid, { seed: 'rle-large', preset: 'alpine_ridge', biome: 'alpine', waterLevel: p.initialWaterLevel });

    const data = serializeCustomMap({
      id: 'map_large_1',
      name: 'Alpine Fortress',
      mapSize: 'large',
      biome: 'alpine',
      waterLevel: 9.5,
      spawns: [{ id: 'sp1', x: 120.5, y: 20, z: 120.5, teamIndex: 0 }],
      grid,
      updatedAt: 1700000000000,
    });
    const json = JSON.stringify(data);
    expect(json.length).toBeLessThan(150_000);

    const parsed = parseCustomMapJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.map.version).toBe(CUSTOM_MAP_VERSION);
    expect(parsed.map.waterLevel).toBe(9.5);
    expect(parsed.grid.sizeX).toBe(256);
    const a = parsed.grid.rawData();
    const b = grid.rawData();
    expect(a.length).toBe(b.length);
    let mismatch = -1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        mismatch = i;
        break;
      }
    }
    expect(mismatch).toBe(-1);
  });

  it('handles hybrid RLE boundary run lengths (1, 16, 17, 65536, 65537) and rejects invalid encodings', () => {
    const parts: Array<{ len: number; mat: VoxelMaterial }> = [
      { len: 1, mat: VoxelMaterial.GRASS },
      { len: 16, mat: VoxelMaterial.DIRT },
      { len: 17, mat: VoxelMaterial.ROCK },
      { len: 65536, mat: VoxelMaterial.AIR },
      { len: 65537, mat: VoxelMaterial.SAND },
      { len: 5, mat: VoxelMaterial.BEDROCK },
    ];
    const total = parts.reduce((acc, p) => acc + p.len, 0);
    const raw = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) {
      raw.fill(p.mat, pos, pos + p.len);
      pos += p.len;
    }

    const enc = encodeVoxelsRle(raw);
    // 1 byte (len 1) + 1 byte (len 16) + 3 bytes (len 17) + 3 bytes (len 65536) + 3+1 bytes (len 65536 + 1) + 1 byte (len 5) = 13 bytes
    expect(enc.length).toBe(13);
    const dec = decodeVoxelsRle(enc, total);
    expect(dec).not.toBeNull();
    expect(dec!.length).toBe(raw.length);
    let rleMismatch = -1;
    for (let i = 0; i < raw.length; i++) {
      if (dec![i] !== raw[i]) {
        rleMismatch = i;
        break;
      }
    }
    expect(rleMismatch).toBe(-1);

    // Truncated 3-byte header
    expect(decodeVoxelsRle(new Uint8Array([0x81, 0x10]), 20)).toBeNull();
    // Exact length mismatch (too short)
    expect(decodeVoxelsRle(enc, total + 1)).toBeNull();
    // Exact length mismatch (too long)
    expect(decodeVoxelsRle(enc, total - 1)).toBeNull();
  });

  it('never expands checkerboard worst-case data beyond 1.0x and rejects zip-bombs / corrupt JSON', () => {
    const checker = new Uint8Array(1024);
    for (let i = 0; i < checker.length; i++) checker[i] = i % 2 === 0 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK;
    const enc = encodeVoxelsRle(checker);
    expect(enc.length).toBe(checker.length);
    expect(decodeVoxelsRle(enc, checker.length)).toEqual(checker);

    // Zip-bomb payload: 200 long runs of 65536 bytes claiming > 13MB for a small 128×64×128 grid
    const bomb = new Uint8Array(200 * 3);
    for (let i = 0; i < 200; i++) {
      bomb[i * 3] = 0x80;
      bomb[i * 3 + 1] = 0xff;
      bomb[i * 3 + 2] = 0xff;
    }
    expect(decodeVoxelsRle(bomb, 128 * 64 * 128)).toBeNull();

    expect(parseCustomMapJson('{not json').ok).toBe(false);
    expect(parseCustomMapJson(JSON.stringify({ version: 99 })).ok).toBe(false);
    expect(parseCustomMapJson('x'.repeat(MAX_CBMAP_BYTES + 1)).ok).toBe(false);
  });

  it('sanitizes names, clamps waterLevel/spawns, enforces y=0 bedrock, and marks all chunks dirty', () => {
    const p = MAP_SIZE_PRESETS.small;
    const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
    // Deliberately leave y=0 as AIR so parseCustomMapJson must enforce BEDROCK
    grid.set(10, 5, 10, VoxelMaterial.GRASS);

    const manySpawns: CustomSpawnPin[] = [];
    for (let i = 0; i < MAX_CUSTOM_SPAWNS + 5; i++) {
      manySpawns.push({ id: `sp_${i}`, x: 10 + i, y: 12, z: 10 + i, teamIndex: i % 5 === 4 ? null : i % 4 });
    }

    const serialized = serializeCustomMap({
      id: 'map_sanitize',
      name: '   ' + 'A'.repeat(60) + '   ',
      mapSize: 'small',
      biome: 'desert',
      waterLevel: 99,
      spawns: manySpawns,
      grid,
      updatedAt: 1700000000001,
    });

    expect(serialized.waterLevel).toBe(CUSTOM_WATER_MAX);
    expect(serialized.name.length).toBe(40);
    expect(serialized.spawns.length).toBe(MAX_CUSTOM_SPAWNS);

    // Also test low waterLevel clamping in parseCustomMapJson and empty name fallback
    const tampered = {
      ...serialized,
      name: '   ',
      waterLevel: -5,
    };
    const parsed = parseCustomMapJson(JSON.stringify(tampered));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.map.waterLevel).toBe(CUSTOM_WATER_MIN);
    expect(parsed.map.name.length).toBeGreaterThanOrEqual(1);
    expect(parsed.grid.get(0, 0, 0)).toBe(VoxelMaterial.BEDROCK);
    expect(parsed.grid.get(127, 0, 127)).toBe(VoxelMaterial.BEDROCK);
    expect(parsed.grid.get(10, 5, 10)).toBe(VoxelMaterial.GRASS);
    expect(parsed.grid.drainDirtyChunks().length).toBe(parsed.grid.chunksX * parsed.grid.chunksZ);
  });

  it('VoxelGrid.clone produces an isolated deep copy and MatchEngine honors customWaterLevel + customSpawns', () => {
    const grid = new VoxelGrid(128, 64, 128);
    for (let z = 20; z <= 100; z++) {
      for (let x = 20; x <= 100; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, y === 14 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
    const copy = grid.clone();
    copy.carveCrater({ x: 64, y: 14, z: 64 }, 4);
    expect(grid.isSolid(64, 14, 64)).toBe(true);
    expect(copy.isSolid(64, 14, 64)).toBe(false);

    const spawns: CustomSpawnPin[] = [
      { id: 's1', x: 35.5, y: 15, z: 35.5, teamIndex: 0 },
      { id: 's2', x: 85.5, y: 15, z: 85.5, teamIndex: 1 },
      { id: 's3', x: 55.5, y: 15, z: 55.5, teamIndex: null },
      // Invalid submerged pin should be skipped gracefully
      { id: 'bad', x: 40.5, y: 5, z: 40.5, teamIndex: 0 },
    ];
    const cfg: MatchConfig = {
      seed: 'custom-1',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      mapSize: 'small',
      customWaterLevel: 10.5,
      customSpawns: spawns,
      customMapId: 'map_1',
      customMapName: 'My Arena',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'uk'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany', 'france'] },
      ],
    };
    const engine = new MatchEngine(cfg, grid.clone());
    expect(engine.waterLevel).toBe(10.5);

    const t0u0 = engine.units.find((u) => u.id === 't0_u0')!;
    const t1u0 = engine.units.find((u) => u.id === 't1_u0')!;
    expect(t0u0.pos).toEqual({ x: 35.5, y: 15 + UNIT_COLLISION_RADIUS, z: 35.5 });
    expect(t1u0.pos).toEqual({ x: 85.5, y: 15 + UNIT_COLLISION_RADIUS, z: 85.5 });

    // Third unit uses the Any-Team pin; fourth falls back to SpawnValidator >= 4v away
    const t0u1 = engine.units.find((u) => u.id === 't0_u1')!;
    expect(t0u1.pos).toEqual({ x: 55.5, y: 15 + UNIT_COLLISION_RADIUS, z: 55.5 });
    const t1u1 = engine.units.find((u) => u.id === 't1_u1')!;
    expect(Math.hypot(t1u1.pos.x - 55.5, t1u1.pos.z - 55.5)).toBeGreaterThanOrEqual(4);
  });

  it('keeps v1 Classic .cbmap output byte-identical (omits empty fortSlots/fortTeamCount) and loads legacy v1 JSON cleanly', () => {
    const grid = new VoxelGrid(128, 64, 128);
    grid.set(64, 0, 64, VoxelMaterial.BEDROCK);
    grid.set(64, 12, 64, VoxelMaterial.GRASS);

    const classicNoFortArg = serializeCustomMap({
      id: 'classic_1',
      name: 'Classic Island',
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6.0,
      spawns: [],
      grid,
      updatedAt: 1700000000100,
    });
    const classicEmptyFortArg = serializeCustomMap({
      id: 'classic_1',
      name: 'Classic Island',
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6.0,
      spawns: [],
      grid,
      fortSlots: [],
      updatedAt: 1700000000100,
    });

    expect(classicNoFortArg.version).toBe(CUSTOM_MAP_VERSION);
    expect('fortSlots' in classicNoFortArg).toBe(false);
    expect('fortTeamCount' in classicNoFortArg).toBe(false);
    expect(JSON.stringify(classicEmptyFortArg)).toBe(JSON.stringify(classicNoFortArg));

    const parsed = parseCustomMapJson(JSON.stringify(classicNoFortArg));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.map.fortSlots).toBeUndefined();
    expect(parsed.map.fortTeamCount).toBeUndefined();
  });

  it('round-trips fortSlots + bridgeTargetSlotId and sanitizes untrusted/dangling/oversized fortSlots payloads', () => {
    const grid = new VoxelGrid(128, 64, 128);
    const data = grid.rawData();
    const slice = 128 * 128;
    data.fill(VoxelMaterial.BEDROCK, 0, slice);
    for (let y = 1; y <= 14; y++) {
      data.fill(y === 14 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK, y * slice, (y + 1) * slice);
    }

    const base = serializeCustomMap({
      id: 'fort_sanitize',
      name: 'Tampered Fort',
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      spawns: [],
      grid,
      updatedAt: 1700000000200,
    });

    // Reject non-array fortSlots cleanly
    expect(parseCustomMapJson(JSON.stringify({ ...base, fortSlots: 'bad' })).ok).toBe(false);

    // Tampered fortSlots: Keep with bridgeTargetSlotId, self-link, dangling link, duplicate IDs, forged neighbors, forged fortTeamCount, > MAX_CUSTOM_FORT_SLOTS
    const rawSlots: unknown[] = [
      { id: 'k0', x: 20, y: 15, z: 64, ownerTeamIndex: 0, isKeep: true, neighbors: ['forged'], bridgeTargetSlotId: 's1' },
      { id: 'k1', x: 108, y: 15, z: 64, ownerTeamIndex: 1, isKeep: true, neighbors: [] },
      { id: 's1', x: 36, y: 15, z: 64, ownerTeamIndex: 0, isKeep: false, neighbors: [], bridgeTargetSlotId: 'n0' },
      { id: 'n0', x: 64, y: 15, z: 64, ownerTeamIndex: null, isKeep: false, neighbors: [], bridgeTargetSlotId: 'n0' },
      { id: 's_dangle', x: 90, y: 15, z: 64, ownerTeamIndex: 1, isKeep: false, neighbors: [], bridgeTargetSlotId: 'missing_slot' },
      { id: 's_dangle', x: 90, y: 15, z: 80, ownerTeamIndex: 1, isKeep: false, neighbors: [] }, // duplicate ID
    ];
    for (let i = 0; i < MAX_CUSTOM_FORT_SLOTS; i++) {
      rawSlots.push({
        id: `extra_${i}`,
        x: 500, // out of grid bounds -> must clamp
        y: -10,
        z: 500,
        ownerTeamIndex: 99,
        isKeep: false,
        neighbors: [],
      });
    }

    const tampered = { ...base, fortSlots: rawSlots, fortTeamCount: 4 };
    const parsed = deserializeCustomMap(JSON.stringify(tampered));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const slots = parsed.map.fortSlots!;
    expect(slots).toBeDefined();
    expect(slots.length).toBe(MAX_CUSTOM_FORT_SLOTS);
    expect(new Set(slots.map((s) => s.id)).size).toBe(slots.length);

    const k0 = slots.find((s) => s.id === 'k0')!;
    const s1 = slots.find((s) => s.id === 's1')!;
    const n0 = slots.find((s) => s.id === 'n0')!;
    const sDangle = slots.find((s) => s.id === 's_dangle')!;

    // Keep bridge stripped, valid bridge preserved, self-link & dangling link stripped
    expect(k0.bridgeTargetSlotId).toBeUndefined();
    expect(s1.bridgeTargetSlotId).toBe('n0');
    expect(n0.bridgeTargetSlotId).toBeUndefined();
    expect(sDangle.bridgeTargetSlotId).toBeUndefined();

    // Forged neighbors replaced by recomputed symmetric graph
    expect(k0.neighbors).not.toContain('forged');
    expect(s1.neighbors).toContain('n0');
    expect(n0.neighbors).toContain('s1');

    // Out-of-bounds extra slot clamped & invalid teamIndex sanitized to null, authoritative fortTeamCount recomputed (0 due to clamped overlapping extras)
    const extra0 = slots.find((s) => s.id === 'extra_0')!;
    expect(extra0.x).toBe(127);
    expect(extra0.y).toBe(1);
    expect(extra0.z).toBe(127);
    expect(extra0.ownerTeamIndex).toBeNull();
    expect(parsed.map.fortTeamCount).toBe(0);
  });

  it('round-trips all 3 Fort Templates (twin_citadels, siege_causeway, highland_bastion) preserving validation.ready, teamCount, and every bridgeTargetSlotId', () => {
    const templates: FortTemplateId[] = ['twin_citadels', 'siege_causeway', 'highland_bastion'];

    for (const template of templates) {
      for (const teamCount of [2, 3, 4] as const) {
        const mapSize = template === 'siege_causeway' && teamCount === 2 ? 'medium' : 'small';
        const arena = generateFortArena(
          `rt-${template}-${teamCount}`,
          template,
          'temperate',
          mapSize,
          teamCount,
        );

        const expectedBridgeLinks = new Map<string, string>();
        for (const s of arena.slots) {
          if (s.bridgeTargetSlotId) {
            expectedBridgeLinks.set(s.id, s.bridgeTargetSlotId);
          }
        }
        expect(expectedBridgeLinks.size).toBeGreaterThanOrEqual(teamCount);

        const serialized = serializeCustomMap({
          id: `tpl_${template}_${teamCount}`,
          name: `${template} ${teamCount}T`,
          mapSize,
          biome: 'temperate',
          waterLevel: arena.waterLevel,
          spawns: [],
          grid: arena.grid,
          fortSlots: arena.slots,
          updatedAt: 1700000000300,
        });

        expect(serialized.version).toBe(CUSTOM_MAP_VERSION);
        expect(serialized.fortTeamCount).toBe(teamCount);

        const parsed = deserializeCustomMap(JSON.stringify(serialized));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) continue;

        expect(parsed.map.fortSlots).toBeDefined();
        expect(parsed.map.fortTeamCount).toBe(teamCount);

        const report = validateCustomFortSlots(
          parsed.map.fortSlots!,
          parsed.grid,
          parsed.map.waterLevel,
        );
        expect(report.ready).toBe(true);
        expect(report.teamCount).toBe(teamCount);
        expect(report.issues).toEqual([]);

        // Every bridgeTargetSlotId must be preserved verbatim and reflected in symmetric neighbors
        const byId = new Map<string, FortSlotDef>(parsed.map.fortSlots!.map((s) => [s.id, s]));
        for (const [srcId, dstId] of expectedBridgeLinks) {
          const src = byId.get(srcId)!;
          const dst = byId.get(dstId)!;
          expect(src).toBeDefined();
          expect(dst).toBeDefined();
          expect(src.bridgeTargetSlotId).toBe(dstId);
          expect(src.neighbors).toContain(dstId);
          expect(dst.neighbors).toContain(srcId);
        }
      }
    }
  });

  describe('steel encoding', () => {
    const R = VoxelMaterial.ROCK;
    const S = VoxelMaterial.STEEL;

    it('round-trips steel runs of length 1, 17 and 3000 mixed with rock, and 1000 alternating singles', () => {
      const parts: number[] = [];
      for (const len of [1, 17, 3000]) {
        parts.push(...new Array(len).fill(S), R, R, R);
      }
      for (let i = 0; i < 1000; i++) parts.push(S, R);
      const raw = Uint8Array.from(parts);
      const dec = decodeVoxelsRle(encodeVoxelsRle(raw), raw.length);
      expect(dec).not.toBeNull();
      expect(Array.from(dec!)).toEqual(Array.from(raw));
      const allSteel = new Uint8Array(1000).fill(S);
      for (let i = 0; i < 1000; i += 2) allSteel[i] = R;
      expect(Array.from(decodeVoxelsRle(encodeVoxelsRle(allSteel), 1000)!)).toEqual(Array.from(allSteel));
    });

    it('round-trips an all-steel grid over 65536 and steel singles between air (buffer worst cases)', () => {
      const all = new Uint8Array(70000).fill(S);
      expect(decodeVoxelsRle(encodeVoxelsRle(all), all.length)).toEqual(all);
      const alt = new Uint8Array(1001);
      for (let i = 0; i < alt.length; i += 2) alt[i] = S;
      expect(decodeVoxelsRle(encodeVoxelsRle(alt), alt.length)).toEqual(alt);
    });

    it('decodes an encoding made before steel existed', () => {
      // 3x GRASS (short), 2x AIR (short), 20x ROCK (long), 1x BEDROCK (short)
      const old = Uint8Array.from([(2 << 3) | 1, (1 << 3) | 0, 0x80 | 3, 19, 0, 7]);
      const expected = [1, 1, 1, 0, 0, ...new Array(20).fill(3), 7];
      expect(Array.from(decodeVoxelsRle(old, 26)!)).toEqual(expected);
    });

    it('rejects material above MAX_VOXEL_MATERIAL', () => {
      expect(decodeVoxelsRle(Uint8Array.from([0x80 | (MAX_VOXEL_MATERIAL + 1), 0, 0]), 1)).toBeNull();
    });
  });
});
