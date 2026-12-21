import { describe, expect, it } from 'vitest';
import {
  MAX_CUSTOM_FORT_SLOTS,
  countStructuralFortTeams,
  getFortLandLinkRadius,
  getFortMaxBridgeSpan,
  mirrorSlotAcrossX,
  mirrorSlotCoordsAcrossX,
  recomputeFortSlotNeighbors,
  swapMirroredTeamIndex,
  validateCustomFortSlots,
} from '../../src/sim/editor/FortSlotGraph';
import { VoxelMaterial, type FortSlotDef } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function makeFlatGrid(sizeX = 128, sizeY = 64, sizeZ = 128, topY = 14): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  const data = grid.rawData();
  const slice = sizeX * sizeZ;
  data.fill(VoxelMaterial.BEDROCK, 0, slice);
  for (let y = 1; y <= topY; y++) {
    const mat = y === topY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK;
    data.fill(mat, y * slice, (y + 1) * slice);
  }
  return grid;
}

function makeSlot(overrides: Partial<FortSlotDef> & { id: string; x: number; z: number }): FortSlotDef {
  return {
    y: 15,
    ownerTeamIndex: 0,
    isKeep: false,
    neighbors: [],
    ...overrides,
  };
}

describe('FortSlotGraph — pure-TS territory graph, validation & Mirror-X helpers', () => {
  it('scales land link radius and max bridge span across Small, Medium, and Large maps', () => {
    expect(getFortLandLinkRadius(128)).toBe(28);
    expect(getFortLandLinkRadius(192)).toBe(36);
    expect(getFortLandLinkRadius(256)).toBe(44);
    expect(getFortLandLinkRadius(64)).toBe(28);
    expect(getFortLandLinkRadius(512)).toBe(48);

    expect(getFortMaxBridgeSpan(128)).toBe(36);
    expect(getFortMaxBridgeSpan(192)).toBe(54);
    expect(getFortMaxBridgeSpan(256)).toBe(72);
  });

  it('mirrors X coordinates and swaps team indices cleanly', () => {
    expect(mirrorSlotCoordsAcrossX(20, 128)).toBe(107);
    expect(mirrorSlotCoordsAcrossX(0, 128)).toBe(127);
    expect(mirrorSlotCoordsAcrossX(63, 128)).toBe(64);
    expect(mirrorSlotCoordsAcrossX(40, 192)).toBe(151);

    expect(swapMirroredTeamIndex(0)).toBe(1);
    expect(swapMirroredTeamIndex(1)).toBe(0);
    expect(swapMirroredTeamIndex(2)).toBe(3);
    expect(swapMirroredTeamIndex(3)).toBe(2);
    expect(swapMirroredTeamIndex(null)).toBeNull();

    const slot = makeSlot({ id: 't0_s1', x: 30, y: 15, z: 50, ownerTeamIndex: 0 });
    const mirrored = mirrorSlotAcrossX(slot, 128);
    expect(mirrored.x).toBe(97);
    expect(mirrored.z).toBe(50);
    expect(mirrored.ownerTeamIndex).toBe(1);
    expect(slot.x).toBe(30); // original unmutated
  });

  it('recomputes symmetric dry-land links, rejects water trenches & sheer cliffs, and preserves explicit bridge links', () => {
    const grid = makeFlatGrid(128, 64, 128, 14);
    const waterLevel = 6;

    // Carve a 3-voxel-wide water trench at x = 50..52 between s_west (x=42) and s_east (x=60)
    for (let z = 20; z <= 108; z++) {
      for (let x = 50; x <= 52; x++) {
        for (let y = 5; y <= 14; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }

    // Build a sheer 12-voxel high cliff plateau for s_cliff (topY = 26) right next to s_west (topY = 14)
    for (let z = 78; z <= 94; z++) {
      for (let x = 22; x <= 44; x++) {
        for (let y = 15; y <= 26; y++) {
          grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
    }

    const keep0 = makeSlot({ id: 't0_keep', x: 24, y: 15, z: 50, ownerTeamIndex: 0, isKeep: true });
    const sWest = makeSlot({ id: 't0_west', x: 42, y: 15, z: 50, ownerTeamIndex: 0 });
    const sEast = makeSlot({ id: 't0_east', x: 60, y: 15, z: 50, ownerTeamIndex: 0 });
    const sCliff = makeSlot({ id: 't0_cliff', x: 36, y: 27, z: 86, ownerTeamIndex: 0 });
    const sBridgeSrc = makeSlot({
      id: 't0_bridge',
      x: 42,
      y: 15,
      z: 66,
      ownerTeamIndex: 0,
      bridgeTargetSlotId: 'neutral_0',
    });
    const neutral0 = makeSlot({ id: 'neutral_0', x: 64, y: 15, z: 66, ownerTeamIndex: null });
    const neutral1 = makeSlot({ id: 'neutral_1', x: 76, y: 15, z: 66, ownerTeamIndex: null });
    const enemy1 = makeSlot({ id: 't1_s1', x: 76, y: 15, z: 50, ownerTeamIndex: 1 });

    const slots = [keep0, sWest, sEast, sCliff, sBridgeSrc, neutral0, neutral1, enemy1];
    recomputeFortSlotNeighbors(slots, grid, waterLevel);

    // Dry land same-team links within 28v
    expect(keep0.neighbors).toContain('t0_west');
    expect(sWest.neighbors).toContain('t0_keep');
    expect(sWest.neighbors).toContain('t0_bridge');

    // Water trench blocks dry-land link between s_west (42,50) and s_east (60,50) despite dist = 18 <= 28
    expect(sWest.neighbors).not.toContain('t0_east');
    expect(sEast.neighbors).not.toContain('t0_west');

    // Sheer 12v cliff blocks dry-land link between s_west (42,50) and s_cliff (36,86) / s_bridge (42,66)
    expect(sBridgeSrc.neighbors).not.toContain('t0_cliff');
    expect(sCliff.neighbors).not.toContain('t0_bridge');

    // Explicit bridge link crosses the water trench AND preserves bridgeTargetSlotId
    expect(sBridgeSrc.bridgeTargetSlotId).toBe('neutral_0');
    expect(sBridgeSrc.neighbors).toContain('neutral_0');
    expect(neutral0.neighbors).toContain('t0_bridge');

    // Neutral <-> neutral and neutral <-> non-keep team link over dry land
    expect(neutral0.neighbors).toContain('neutral_1');
    expect(neutral1.neighbors).toContain('neutral_0');
    expect(neutral0.neighbors).toContain('t0_east');
    expect(neutral1.neighbors).toContain('t1_s1');

    // Enemy teams never auto-link directly to each other over dry land (t0_east at 60,50 vs t1_s1 at 76,50)
    expect(sEast.neighbors).not.toContain('t1_s1');
    expect(enemy1.neighbors).not.toContain('t0_east');

    // Neutral slots never auto-link directly to a Keep
    const nearNeutral = makeSlot({ id: 'neutral_near', x: 24, y: 15, z: 36, ownerTeamIndex: null });
    recomputeFortSlotNeighbors([keep0, nearNeutral], grid, waterLevel);
    expect(keep0.neighbors).not.toContain('neutral_near');
    expect(nearNeutral.neighbors).not.toContain('t0_keep');

    // Deterministic ASCII sort & deduplication
    for (const s of slots) {
      const sortedUnique = Array.from(new Set(s.neighbors)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      expect(s.neighbors).toEqual(sortedUnique);
    }
  });

  it('respects map-size-scaled dry-land radius (dist 34 links on Medium 192, not Small 128)', () => {
    const smallGrid = makeFlatGrid(128, 64, 128, 14);
    const medGrid = makeFlatGrid(192, 72, 192, 14);

    const aSmall = makeSlot({ id: 'a', x: 30, z: 60, ownerTeamIndex: 0 });
    const bSmall = makeSlot({ id: 'b', x: 64, z: 60, ownerTeamIndex: 0 }); // dist = 34
    recomputeFortSlotNeighbors([aSmall, bSmall], smallGrid, 6);
    expect(aSmall.neighbors).not.toContain('b');

    const aMed = makeSlot({ id: 'a', x: 30, z: 60, ownerTeamIndex: 0 });
    const bMed = makeSlot({ id: 'b', x: 64, z: 60, ownerTeamIndex: 0 }); // dist = 34 <= 36
    recomputeFortSlotNeighbors([aMed, bMed], medGrid, 7);
    expect(aMed.neighbors).toContain('b');
    expect(bMed.neighbors).toContain('a');
  });

  it('countStructuralFortTeams checks contiguous unique Keeps, separation, and max slot cap without grid decode', () => {
    expect(countStructuralFortTeams(undefined)).toBe(0);
    expect(countStructuralFortTeams([])).toBe(0);

    const k0 = makeSlot({ id: 'k0', x: 20, z: 64, ownerTeamIndex: 0, isKeep: true });
    const k1 = makeSlot({ id: 'k1', x: 100, z: 64, ownerTeamIndex: 1, isKeep: true });
    const k2 = makeSlot({ id: 'k2', x: 64, z: 20, ownerTeamIndex: 2, isKeep: true });
    const k3 = makeSlot({ id: 'k3', x: 64, z: 100, ownerTeamIndex: 3, isKeep: true });

    expect(countStructuralFortTeams([k0])).toBe(0);
    expect(countStructuralFortTeams([k0, k1])).toBe(2);
    expect(countStructuralFortTeams([k0, k1, k2])).toBe(3);
    expect(countStructuralFortTeams([k0, k1, k2, k3])).toBe(4);

    // Gap (Team 0, 1, 3 without Team 2) -> 0
    expect(countStructuralFortTeams([k0, k1, k3])).toBe(0);

    // Duplicate Keep for team 0 -> 0
    const k0Dup = makeSlot({ id: 'k0_dup', x: 40, z: 64, ownerTeamIndex: 0, isKeep: true });
    expect(countStructuralFortTeams([k0, k0Dup, k1])).toBe(0);

    // Neutral Keep -> 0
    const kNull = makeSlot({ id: 'k_null', x: 50, z: 50, ownerTeamIndex: null, isKeep: true });
    expect(countStructuralFortTeams([k0, k1, kNull])).toBe(0);

    // Keep overlap < 11 -> 0; exact 11 -> valid
    const sClose = makeSlot({ id: 's_close', x: 30, z: 64, ownerTeamIndex: 0 }); // cheb = 10 < 11
    expect(countStructuralFortTeams([k0, k1, sClose])).toBe(0);
    const sEdge = makeSlot({ id: 's_edge', x: 31, z: 64, ownerTeamIndex: 0 }); // cheb = 11
    expect(countStructuralFortTeams([k0, k1, sEdge])).toBe(2);

    // Non-keep overlap < 8 -> 0; exact 8 -> valid
    const s2Bad = makeSlot({ id: 's2_bad', x: 38, z: 64, ownerTeamIndex: 0 }); // cheb = 7 < 8
    expect(countStructuralFortTeams([k0, k1, sEdge, s2Bad])).toBe(0);
    const s2Ok = makeSlot({ id: 's2_ok', x: 39, z: 64, ownerTeamIndex: 0 }); // cheb = 8
    expect(countStructuralFortTeams([k0, k1, sEdge, s2Ok])).toBe(2);

    // Exceeding MAX_CUSTOM_FORT_SLOTS -> 0
    const tooMany: FortSlotDef[] = [k0, k1];
    for (let i = 0; i < MAX_CUSTOM_FORT_SLOTS; i++) {
      tooMany.push(makeSlot({ id: `extra_${i}`, x: (i % 6) * 10 + 10, z: Math.floor(i / 6) * 10 + 10 }));
    }
    expect(countStructuralFortTeams(tooMany)).toBe(0);
  });

  it('validateCustomFortSlots catches bounds, duplicate keeps, overlaps, cratered/submerged pads, overlong bridges, and team gaps', () => {
    const grid = makeFlatGrid(128, 64, 128, 14);
    const waterLevel = 6;

    // 1. Valid 2-team and 4-team maps
    const k0 = makeSlot({ id: 'k0', x: 20, z: 64, ownerTeamIndex: 0, isKeep: true });
    const k1 = makeSlot({ id: 'k1', x: 108, z: 64, ownerTeamIndex: 1, isKeep: true });
    const k2 = makeSlot({ id: 'k2', x: 64, z: 20, ownerTeamIndex: 2, isKeep: true });
    const k3 = makeSlot({ id: 'k3', x: 64, z: 108, ownerTeamIndex: 3, isKeep: true });
    const s0 = makeSlot({ id: 's0', x: 36, z: 64, ownerTeamIndex: 0, bridgeTargetSlotId: 'n0' });
    const n0 = makeSlot({ id: 'n0', x: 64, z: 64, ownerTeamIndex: null });

    const valid2 = validateCustomFortSlots([k0, k1, s0, n0], grid, waterLevel);
    expect(valid2.ready).toBe(true);
    expect(valid2.teamCount).toBe(2);
    expect(valid2.issues).toEqual([]);
    expect(valid2.slotStatuses.get('k0')).toBe('valid');
    expect(valid2.slotStatuses.get('s0')).toBe('valid');

    const valid4 = validateCustomFortSlots([k0, k1, k2, k3], grid, waterLevel);
    expect(valid4.ready).toBe(true);
    expect(valid4.teamCount).toBe(4);
    expect(valid4.issues).toEqual([]);

    // 2. Missing team gap (Teams 0, 1, 3 -> missing Team 3 Keep)
    const gapReport = validateCustomFortSlots([k0, k1, k3], grid, waterLevel);
    expect(gapReport.ready).toBe(false);
    expect(gapReport.teamCount).toBe(0);
    expect(gapReport.issues.some((m) => m.includes('Team 3'))).toBe(true);

    // 3. Only 1 Keep -> needs at least 2 Keeps
    const oneKeep = validateCustomFortSlots([k0], grid, waterLevel);
    expect(oneKeep.ready).toBe(false);
    expect(oneKeep.teamCount).toBe(0);
    expect(oneKeep.issues.length).toBeGreaterThan(0);

    // 4. Out-of-bounds board-edge margins (Keep inside [6..121], Slot inside [3..124])
    const oobKeep = makeSlot({ id: 'oob_keep', x: 5, z: 64, ownerTeamIndex: 0, isKeep: true });
    const oobSlot = makeSlot({ id: 'oob_slot', x: 125, z: 64, ownerTeamIndex: 1 });
    const oobReport = validateCustomFortSlots([oobKeep, k1, oobSlot], grid, waterLevel);
    expect(oobReport.ready).toBe(false);
    expect(oobReport.slotStatuses.get('oob_keep')).toBe('out_of_bounds');
    expect(oobReport.slotStatuses.get('oob_slot')).toBe('out_of_bounds');

    // 5. Duplicate Keep & neutral Keep
    const dupKeep = makeSlot({ id: 'k0_dup', x: 40, z: 64, ownerTeamIndex: 0, isKeep: true });
    const dupReport = validateCustomFortSlots([k0, dupKeep, k1], grid, waterLevel);
    expect(dupReport.ready).toBe(false);
    expect(dupReport.slotStatuses.get('k0_dup')).toBe('duplicate_keep');

    const nullKeep = makeSlot({ id: 'k_null', x: 64, z: 64, ownerTeamIndex: null, isKeep: true });
    const nullKeepReport = validateCustomFortSlots([k0, k1, nullKeep], grid, waterLevel);
    expect(nullKeepReport.ready).toBe(false);
    expect(nullKeepReport.slotStatuses.get('k_null')).toBe('duplicate_keep');

    // 6. Overlap (< 11 Keep, < 8 Slot)
    const closeSlot = makeSlot({ id: 's_overlap', x: 30, z: 64, ownerTeamIndex: 0 }); // cheb = 10 from k0
    const overlapReport = validateCustomFortSlots([k0, k1, closeSlot], grid, waterLevel);
    expect(overlapReport.ready).toBe(false);
    expect(overlapReport.slotStatuses.get('s_overlap')).toBe('overlap');

    // 7. Cratered / submerged pad -> invalid_pad
    const craterGrid = makeFlatGrid(128, 64, 128, 14);
    for (let z = 60; z <= 68; z++) {
      for (let x = 60; x <= 68; x++) {
        for (let y = 3; y <= 14; y++) {
          craterGrid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }
    const padReport = validateCustomFortSlots([k0, k1, n0], craterGrid, waterLevel);
    expect(padReport.ready).toBe(false);
    expect(padReport.slotStatuses.get('n0')).toBe('invalid_pad');

    // 8. Overlong bridge link (> 36v on Small 128) & Keep-origin bridge -> bad_bridge
    const longBridge = makeSlot({
      id: 's_long',
      x: 36,
      z: 64,
      ownerTeamIndex: 0,
      bridgeTargetSlotId: 's_far',
    });
    const farTarget = makeSlot({ id: 's_far', x: 80, z: 64, ownerTeamIndex: null }); // dist = 44 > 36
    const badBridgeReport = validateCustomFortSlots([k0, k1, longBridge, farTarget], grid, waterLevel);
    expect(badBridgeReport.ready).toBe(false);
    expect(badBridgeReport.slotStatuses.get('s_long')).toBe('bad_bridge');

    const keepBridge = makeSlot({
      id: 'k0_b',
      x: 20,
      z: 64,
      ownerTeamIndex: 0,
      isKeep: true,
      bridgeTargetSlotId: 'n0',
    });
    const keepBridgeReport = validateCustomFortSlots([keepBridge, k1, n0], grid, waterLevel);
    expect(keepBridgeReport.ready).toBe(false);
    expect(keepBridgeReport.slotStatuses.get('k0_b')).toBe('bad_bridge');
  });

  it('guards null and non-object elements in countStructuralFortTeams without throwing', () => {
    expect(countStructuralFortTeams([null as unknown as FortSlotDef])).toBe(0);
    expect(
      countStructuralFortTeams([undefined as unknown as FortSlotDef, 42 as unknown as FortSlotDef]),
    ).toBe(0);
    expect(
      countStructuralFortTeams(['bad' as unknown as FortSlotDef, {} as unknown as FortSlotDef]),
    ).toBe(0);
  });
});
