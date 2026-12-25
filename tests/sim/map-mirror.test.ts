import { describe, it, expect } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial, type CustomSpawnPin, type FortSlotDef, type MapSizeId } from '../../src/sim/game/Types';
import { cpuMs } from '../cpu-time';

/** Blank Ocean, small: 128 wide, so x mirrors to 127 - x. */
const ocean = (mapSize: MapSizeId = 'small') =>
  new EditorSession({ mapSize, biome: 'temperate', starter: 'ocean' });

const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

const pin = (id: string, x: number, z: number, teamIndex: number | null): CustomSpawnPin =>
  ({ id, x, y: 2, z, teamIndex });

const slot = (id: string, x: number, z: number, team: number | null, target?: string): FortSlotDef => ({
  id,
  x,
  y: 8,
  z,
  ownerTeamIndex: team,
  isKeep: false,
  neighbors: [],
  ...(target ? { bridgeTargetSlotId: target } : {}),
});

const keep = (team: number, x: number, z: number): FortSlotDef => ({ ...slot(`t${team}_keep`, x, z, team), isKeep: true });

const mirrored = (s: EditorSession, keepSide: 'low' | 'high' = 'low') => {
  const res = s.mirrorMap(keepSide);
  expect(res).toEqual({ ok: true });
};

const at = (s: EditorSession, x: number, z: number) => s.fortSlots.find((f) => f.x === x && f.z === z)!;
const linked = (a: FortSlotDef, b: FortSlotDef) => a.bridgeTargetSlotId === b.id || b.bridgeTargetSlotId === a.id;
const linkCount = (s: EditorSession) => s.fortSlots.filter((f) => f.bridgeTargetSlotId !== undefined).length;

describe('mirroring blocks', () => {
  it('copies the kept half over the other, either way', () => {
    const s = ocean();
    s.grid.set(10, 5, 20, VoxelMaterial.BRICK);
    s.grid.set(100, 5, 30, VoxelMaterial.STEEL);
    mirrored(s, 'low');
    expect(s.grid.get(117, 5, 20)).toBe(VoxelMaterial.BRICK);
    expect(s.grid.get(10, 5, 20)).toBe(VoxelMaterial.BRICK);
    expect(s.grid.get(100, 5, 30)).toBe(VoxelMaterial.AIR);
    s.undo();
    mirrored(s, 'high');
    expect(s.grid.get(27, 5, 30)).toBe(VoxelMaterial.STEEL);
    expect(s.grid.get(10, 5, 20)).toBe(VoxelMaterial.AIR);
    expect(s.dirty).toBe(true);
  });

  it('a second mirror changes no more blocks', () => {
    const s = ocean();
    s.grid.set(10, 5, 20, VoxelMaterial.BRICK);
    mirrored(s);
    const once = s.grid.rawData().slice();
    mirrored(s);
    expect(same(s.grid.rawData(), once)).toBe(true);
    expect(s.spawns).toEqual([]);
    expect(s.fortSlots).toEqual([]);
  });

  it('a Large map mirrors in under 2 seconds', () => {
    const s = ocean('large');
    s.grid.set(10, 5, 20, VoxelMaterial.BRICK);
    // processor time: on a busy machine the wall clock counts other processes' work
    const started = cpuMs();
    mirrored(s);
    expect(cpuMs() - started).toBeLessThan(2000);
    expect(s.grid.get(245, 5, 20)).toBe(VoxelMaterial.BRICK);
  });
});

describe('mirroring markers', () => {
  it('pins and Keeps swap teams and the replaced half is cleared', () => {
    const s = ocean();
    s.spawns = [pin('spawn_1', 10.5, 20.5, 0), pin('spawn_2', 100.5, 50.5, 3)];
    s.fortSlots = [keep(0, 20, 64), keep(2, 100, 100)];
    mirrored(s);
    expect(s.spawns.map((p) => [p.x, p.z, p.teamIndex])).toEqual([[10.5, 20.5, 0], [117.5, 20.5, 1]]);
    expect(new Set(s.spawns.map((p) => p.id)).size).toBe(2);
    expect(s.fortSlots.map((f) => [f.id, f.x, f.z, f.ownerTeamIndex, f.isKeep])).toEqual([
      ['t0_keep', 20, 64, 0, true],
      ['t1_keep', 107, 64, 1, true],
    ]);
  });

  it('a neutral marker on the middle line survives once, whichever side is kept', () => {
    for (const side of ['low', 'high'] as const) {
      for (const x of [63, 64]) {
        const s = ocean();
        s.fortSlots = [slot('neutral_1', x, 30, null)];
        s.spawns = [pin('spawn_1', x + 0.5, 80.5, null)];
        mirrored(s, side);
        expect(s.fortSlots.map((f) => f.x)).toEqual([x]);
        expect(s.spawns.map((p) => p.x)).toEqual([x + 0.5]);
      }
    }
  });

  const refusals: Array<[string, Partial<Pick<EditorSession, 'spawns' | 'fortSlots'>>, string]> = [
    ['two Keeps for a team', { fortSlots: [keep(0, 20, 30), keep(1, 20, 90)] },
      'Copying that half would give a team two Keeps.'],
    ['a Keep near the middle', { fortSlots: [keep(0, 59, 30)] },
      'A marker is too close to the middle to copy.'],
    ['a team slot near the middle', { fortSlots: [slot('t0_s1', 61, 30, 0)] },
      'A marker is too close to the middle to copy.'],
    ['a team pin on the middle', { spawns: [pin('spawn_1', 63.5, 30.5, 0)] },
      'A marker is too close to the middle to copy.'],
    ['too many pins', { spawns: Array.from({ length: 11 }, (_, i) => pin(`spawn_${i}`, 10.5, 5.5 + i * 4, 0)) },
      'Mirroring would pass the limit of 20 spawn pins.'],
    ['too many slots', { fortSlots: Array.from({ length: 19 }, (_, i) => slot(`neutral_${i}`, 10, 4 + i * 6, null)) },
      'Mirroring would pass the limit of 36 Fort slots.'],
  ];

  it.each(refusals)('refuses %s and changes nothing', (_name, markers, reason) => {
    const s = ocean();
    s.grid.set(10, 5, 20, VoxelMaterial.BRICK);
    Object.assign(s, markers);
    const grid = s.grid.rawData().slice();
    const spawns = structuredClone(s.spawns);
    const fortSlots = structuredClone(s.fortSlots);
    expect(s.mirrorMap('low')).toEqual({ ok: false, reason });
    expect(same(s.grid.rawData(), grid)).toBe(true);
    expect(s.spawns).toEqual(spawns);
    expect(s.fortSlots).toEqual(fortSlots);
    expect(s.history.canUndo).toBe(false);
  });

  it('one undo restores blocks, pins and slots', () => {
    const s = ocean();
    s.grid.set(100, 5, 20, VoxelMaterial.BRICK);
    s.spawns = [pin('spawn_1', 10.5, 20.5, 0), pin('spawn_2', 100.5, 50.5, 3)];
    s.fortSlots = [keep(0, 20, 64)];
    const grid = s.grid.rawData().slice();
    const spawns = structuredClone(s.spawns);
    mirrored(s);
    s.undo();
    expect(same(s.grid.rawData(), grid)).toBe(true);
    expect(s.spawns).toEqual(spawns);
    expect(s.fortSlots.map((f) => f.id)).toEqual(['t0_keep']);
    s.redo();
    expect(s.fortSlots.map((f) => f.id)).toEqual(['t0_keep', 't1_keep']);
  });

  it('picking a half is dropped by a tool switch', () => {
    const s = ocean();
    s.mirrorPicking = true;
    s.tool = 'carve';
    expect(s.mirrorPicking).toBe(false);
  });
});

describe('mirroring bridges', () => {
  it('copies a link on the kept half', () => {
    const s = ocean();
    s.fortSlots = [slot('t0_s1', 20, 30, 0, 't0_s2'), slot('t0_s2', 40, 30, 0)];
    mirrored(s);
    expect(linked(at(s, 20, 30), at(s, 40, 30))).toBe(true);
    expect(linked(at(s, 107, 30), at(s, 87, 30))).toBe(true);
    expect(at(s, 107, 30).ownerTeamIndex).toBe(1);
    expect(linkCount(s)).toBe(2);
  });

  it('joins a link to the slot the copy of itself replaces', () => {
    const s = ocean();
    s.fortSlots = [slot('t0_s1', 50, 30, 0, 'old'), slot('old', 77, 30, 1)];
    mirrored(s);
    expect(s.fortSlots).toHaveLength(2);
    expect(linked(at(s, 50, 30), at(s, 77, 30))).toBe(true);
    expect(linkCount(s)).toBe(1);
  });

  it('re-points a crossing link to the copy at its far end, and mirrors that too', () => {
    const s = ocean();
    s.fortSlots = [slot('t0_s1', 50, 30, 0, 'old'), slot('old', 78, 45, 1), slot('t0_s2', 49, 45, 0)];
    mirrored(s);
    expect(linked(at(s, 50, 30), at(s, 78, 45))).toBe(true);
    expect(linked(at(s, 49, 45), at(s, 77, 30))).toBe(true);
    expect(linkCount(s)).toBe(2);
  });

  it('a link held on the replaced side is re-pointed the same way', () => {
    const s = ocean();
    s.fortSlots = [slot('t0_s1', 50, 30, 0), slot('old', 77, 30, 1, 't0_s1')];
    mirrored(s);
    expect(linked(at(s, 50, 30), at(s, 77, 30))).toBe(true);
  });

  it('drops a crossing link with no copy at its far end', () => {
    const s = ocean();
    s.fortSlots = [slot('t0_s1', 50, 30, 0, 'old'), slot('old', 80, 60, 1)];
    mirrored(s);
    expect(linkCount(s)).toBe(0);
  });

  it('drops a link only a Keep could hold', () => {
    const s = ocean();
    s.fortSlots = [keep(0, 50, 64), slot('old', 77, 64, 1, 't0_keep')];
    mirrored(s);
    expect(linkCount(s)).toBe(0);
  });
});

describe('mirroring again after editing', () => {
  it('never brings back a bridge deleted on the kept half', () => {
    const s = ocean();
    s.fortSlots = [slot('t0_s1', 20, 30, 0, 't0_s2'), slot('t0_s2', 40, 30, 0)];
    mirrored(s);
    delete at(s, 20, 30).bridgeTargetSlotId;
    mirrored(s);
    expect(linkCount(s)).toBe(0);
  });

  it('drops a bridge added only on the replaced half', () => {
    const s = ocean();
    s.fortSlots = [slot('t0_s1', 20, 30, 0), slot('t0_s2', 40, 30, 0)];
    mirrored(s);
    at(s, 107, 30).bridgeTargetSlotId = at(s, 87, 30).id;
    mirrored(s);
    expect(linkCount(s)).toBe(0);
  });

  it('a centre slot does not regain a bridge from the replaced half', () => {
    const s = ocean();
    s.fortSlots = [slot('t0_s1', 50, 30, 0), slot('neutral_1', 64, 30, null, 'old'), slot('old', 77, 30, 1)];
    mirrored(s);
    expect(linkCount(s)).toBe(0);
  });
});

describe('bridges at a shared centre slot', () => {
  it('both sides keep their bridge whatever order the links were made in', () => {
    const s = ocean();
    s.fortSlots = [
      slot('t0_s1', 20, 30, 0, 't0_s2'),
      slot('t0_s2', 40, 30, 0),
      slot('neutral_1', 64, 30, null, 't0_s1'),
    ];
    mirrored(s);
    expect(linked(at(s, 64, 30), at(s, 20, 30))).toBe(true);
    expect(linked(at(s, 64, 30), at(s, 107, 30))).toBe(true);
    expect(linked(at(s, 20, 30), at(s, 40, 30))).toBe(true);
    expect(linked(at(s, 107, 30), at(s, 87, 30))).toBe(true);
    expect(linkCount(s)).toBe(4);
  });

  it('refuses when the slots cannot hold every copied bridge', () => {
    const s = ocean();
    s.fortSlots = [
      slot('t0_s1', 20, 30, 0, 't0_s2'),
      slot('t0_s2', 20, 50, 0, 'neutral_1'),
      slot('neutral_1', 64, 40, null, 't0_s1'),
    ];
    const before = structuredClone(s.fortSlots);
    expect(s.mirrorMap('low')).toEqual({
      ok: false,
      reason: 'Those bridges cannot all be copied: a slot would need more than it can hold.',
    });
    expect(s.fortSlots).toEqual(before);
    expect(s.history.canUndo).toBe(false);
  });
});

describe('mirroring a map that is ready to play', () => {
  it('refuses a half that would leave Teams 1 and 2 without Keeps', () => {
    const s = ocean();
    s.fortSlots = [keep(2, 20, 30), keep(0, 100, 30), keep(1, 100, 90)];
    expect(s.mirrorMap('low')).toEqual({
      ok: false,
      reason: 'Copying that half would leave Teams 1 and 2 without Keeps.',
    });
    expect(s.fortSlots).toHaveLength(3);
  });
});
