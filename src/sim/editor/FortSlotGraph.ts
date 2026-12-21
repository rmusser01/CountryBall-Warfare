import { measurePadSupport } from '../game/FortBlueprints';
import { TEAM_COLORS, type FortSlotDef } from '../game/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';

export type FortSlotValidationStatus =
  | 'valid'
  | 'out_of_bounds'
  | 'overlap'
  | 'invalid_pad'
  | 'bad_bridge'
  | 'duplicate_keep';

export interface FortValidationReport {
  ready: boolean;
  teamCount: number;
  issues: string[];
  slotStatuses: Map<string, FortSlotValidationStatus>;
}

export const MAX_CUSTOM_FORT_SLOTS = 36;

const MAX_FORT_TEAMS = TEAM_COLORS.length;
const KEEP_EDGE_MARGIN = 6;
const SLOT_EDGE_MARGIN = 3;
const KEEP_MIN_SEPARATION = 11;
const SLOT_MIN_SEPARATION = 8;
const DRY_LAND_SAMPLE_STEP = 2;
const DRY_LAND_MAX_STEP_DROP = 8;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isValidTeamIndex(teamIndex: number | null): teamIndex is number {
  return (
    typeof teamIndex === 'number' &&
    Number.isInteger(teamIndex) &&
    teamIndex >= 0 &&
    teamIndex < MAX_FORT_TEAMS
  );
}

/**
 * Returns the dry-land auto-link radius scaled by map width:
 * Small (128) -> 28, Medium (192) -> 36, Large (256) -> 44, clamped to `[28..48]`.
 */
export function getFortLandLinkRadius(sizeX: number): number {
  return clamp(Math.round(28 + ((sizeX - 128) / 128) * 16), 28, 48);
}

/**
 * Returns the maximum allowed horizontal bridge span scaled by map width:
 * Small (128) -> 36, Medium (192) -> 54, Large (256) -> 72.
 */
export function getFortMaxBridgeSpan(sizeX: number): number {
  return Math.round(36 * (sizeX / 128));
}

/**
 * Swaps mirrored team indices across the X symmetry axis (`0 <-> 1`, `2 <-> 3`, `null -> null`).
 */
export function swapMirroredTeamIndex(teamIndex: number | null): number | null {
  if (teamIndex === 0) return 1;
  if (teamIndex === 1) return 0;
  if (teamIndex === 2) return 3;
  if (teamIndex === 3) return 2;
  return teamIndex;
}

/**
 * Mirrors an X coordinate across the vertical center plane of a grid of width `sizeX`.
 */
export function mirrorSlotCoordsAcrossX(x: number, sizeX: number): number {
  return sizeX - 1 - Math.floor(x);
}

/**
 * Returns a mirrored copy of `slot` across the X symmetry axis with swapped team ownership.
 */
export function mirrorSlotAcrossX(slot: FortSlotDef, sizeX: number): FortSlotDef {
  return {
    id: slot.id,
    x: mirrorSlotCoordsAcrossX(slot.x, sizeX),
    y: slot.y,
    z: slot.z,
    ownerTeamIndex: swapMirroredTeamIndex(slot.ownerTeamIndex),
    isKeep: slot.isKeep,
    neighbors: [],
  };
}

function isDryWalkableSegment(
  a: FortSlotDef,
  b: FortSlotDef,
  grid: VoxelGrid,
  waterLevel: number,
  dist: number,
): boolean {
  const swap = a.x > b.x || (a.x === b.x && a.z > b.z);
  const p0 = swap ? b : a;
  const p1 = swap ? a : b;
  const steps = Math.max(1, Math.ceil(dist / DRY_LAND_SAMPLE_STEP));
  const minDryY = waterLevel + 1;

  let prevSurfaceY: number | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const sx = Math.round(p0.x + (p1.x - p0.x) * t);
    const sz = Math.round(p0.z + (p1.z - p0.z) * t);
    const surfY = grid.getSurfaceY(sx, sz);
    if (surfY < minDryY) {
      return false;
    }
    if (prevSurfaceY !== null && Math.abs(surfY - prevSurfaceY) > DRY_LAND_MAX_STEP_DROP) {
      return false;
    }
    prevSurfaceY = surfY;
  }

  return true;
}

/**
 * Recomputes deterministic, symmetric undirected `neighbors` on all Fort slots:
 * 1. Explicit bridge links (`A.bridgeTargetSlotId === B.id`, `!A.isKeep`, `A.id !== B.id`)
 *    always link `A <-> B` without stripping `bridgeTargetSlotId`.
 * 2. Dry-land proximity links within `getFortLandLinkRadius(grid.sizeX)` link same-team pairs
 *    and neutral-to-non-Keep pairs when every 2-voxel sample along `A -> B` is dry walkable land
 *    (`surfaceY >= waterLevel + 1` and adjacent step delta `<= 8`).
 */
export function recomputeFortSlotNeighbors(
  slots: FortSlotDef[],
  grid: VoxelGrid,
  waterLevel: number,
): void {
  const slotById = new Map<string, FortSlotDef>();
  const adj = new Map<string, Set<string>>();

  for (const s of slots) {
    s.neighbors = [];
    slotById.set(s.id, s);
    adj.set(s.id, new Set<string>());
  }

  const link = (idA: string, idB: string): void => {
    if (idA === idB) return;
    adj.get(idA)?.add(idB);
    adj.get(idB)?.add(idA);
  };

  // 1. Explicit bridge links
  for (const a of slots) {
    if (a.isKeep || !a.bridgeTargetSlotId || a.bridgeTargetSlotId === a.id) continue;
    const b = slotById.get(a.bridgeTargetSlotId);
    if (b) {
      link(a.id, b.id);
    }
  }

  // 2. Dry-land proximity links
  const landRadius = getFortLandLinkRadius(grid.sizeX);
  for (let i = 0; i < slots.length; i++) {
    const a = slots[i];
    for (let j = i + 1; j < slots.length; j++) {
      const b = slots[j];
      if (a.id === b.id) continue;

      // Skip pairs already explicitly bridged in either direction
      const hasExplicitBridge =
        (!a.isKeep && a.bridgeTargetSlotId === b.id) ||
        (!b.isKeep && b.bridgeTargetSlotId === a.id);
      if (hasExplicitBridge) continue;

      const sameTeam = a.ownerTeamIndex !== null && a.ownerTeamIndex === b.ownerTeamIndex;
      const neutralNonKeep =
        (a.ownerTeamIndex === null || b.ownerTeamIndex === null) && !a.isKeep && !b.isKeep;
      if (!sameTeam && !neutralNonKeep) continue;

      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      if (dist > landRadius) continue;

      if (isDryWalkableSegment(a, b, grid, waterLevel, dist)) {
        link(a.id, b.id);
      }
    }
  }

  // Finalize deterministically sorted, deduplicated neighbor lists
  for (const s of slots) {
    const set = adj.get(s.id);
    s.neighbors = set ? Array.from(set).sort(compareAscii) : [];
  }
}

/**
 * Fast zero-grid-decode structural check used for map list metadata indexing.
 * Returns `K` in `2..4` if slots contain contiguous unique Keeps for teams `0..K-1`,
 * respect `MAX_CUSTOM_FORT_SLOTS`, and satisfy `(keep, any) >= 11` and `(nonKeep, nonKeep) >= 8`
 * Chebyshev separation; otherwise returns `0`.
 */
export function countStructuralFortTeams(fortSlots?: readonly FortSlotDef[]): number {
  if (!fortSlots || !Array.isArray(fortSlots) || fortSlots.length === 0) return 0;
  if (fortSlots.length > MAX_CUSTOM_FORT_SLOTS) return 0;

  const keepCountByTeam = [0, 0, 0, 0];

  for (const s of fortSlots) {
    if (
      !s ||
      typeof s !== 'object' ||
      !Number.isFinite(s.x) ||
      !Number.isFinite(s.y) ||
      !Number.isFinite(s.z)
    ) {
      return 0;
    }
    if (s.isKeep) {
      if (!isValidTeamIndex(s.ownerTeamIndex)) return 0;
      keepCountByTeam[s.ownerTeamIndex]++;
      if (keepCountByTeam[s.ownerTeamIndex] > 1) return 0;
    }
  }

  for (let i = 0; i < fortSlots.length; i++) {
    const a = fortSlots[i];
    for (let j = i + 1; j < fortSlots.length; j++) {
      const b = fortSlots[j];
      const cheb = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
      const minSep = a.isKeep || b.isKeep ? KEEP_MIN_SEPARATION : SLOT_MIN_SEPARATION;
      if (cheb < minSep) return 0;
    }
  }

  let contiguousTeams = 0;
  while (contiguousTeams < MAX_FORT_TEAMS && keepCountByTeam[contiguousTeams] === 1) {
    contiguousTeams++;
  }

  // Reject gaps (e.g., Teams 0, 1, 3 with missing Team 2)
  for (let t = contiguousTeams; t < MAX_FORT_TEAMS; t++) {
    if (keepCountByTeam[t] > 0) return 0;
  }

  return contiguousTeams >= 2 ? contiguousTeams : 0;
}

/**
 * Full terrain-aware validation of custom Fort slots against a decoded `VoxelGrid`.
 */
export function validateCustomFortSlots(
  slots: readonly FortSlotDef[],
  grid: VoxelGrid,
  waterLevel: number,
): FortValidationReport {
  const issues: string[] = [];
  const slotStatuses = new Map<string, FortSlotValidationStatus>();
  const slotById = new Map<string, FortSlotDef>();

  for (const s of slots) {
    slotStatuses.set(s.id, 'valid');
    slotById.set(s.id, s);
  }

  const markStatus = (id: string, status: FortSlotValidationStatus): void => {
    if (slotStatuses.get(id) === 'valid') {
      slotStatuses.set(id, status);
    }
  };

  if (slots.length > MAX_CUSTOM_FORT_SLOTS) {
    issues.push(`Too many Fort slots (max ${MAX_CUSTOM_FORT_SLOTS})`);
  }

  const keepCountByTeam = [0, 0, 0, 0];
  const seenKeepTeam = new Set<number>();

  // 1. Per-slot board-edge bounds & Keep uniqueness
  for (const s of slots) {
    const margin = s.isKeep ? KEEP_EDGE_MARGIN : SLOT_EDGE_MARGIN;
    const inBounds =
      Number.isFinite(s.x) &&
      Number.isFinite(s.y) &&
      Number.isFinite(s.z) &&
      s.x >= margin &&
      s.x <= grid.sizeX - 1 - margin &&
      s.z >= margin &&
      s.z <= grid.sizeZ - 1 - margin &&
      s.y >= 1 &&
      s.y <= grid.sizeY - 1;

    if (!inBounds) {
      markStatus(s.id, 'out_of_bounds');
      issues.push(`${s.isKeep ? 'Keep' : 'Slot'} "${s.id}" is outside allowed board margins`);
    }

    if (s.isKeep) {
      if (!isValidTeamIndex(s.ownerTeamIndex)) {
        markStatus(s.id, 'duplicate_keep');
        issues.push(`Keep "${s.id}" must belong to Team 1–${MAX_FORT_TEAMS}`);
      } else {
        keepCountByTeam[s.ownerTeamIndex]++;
        if (seenKeepTeam.has(s.ownerTeamIndex)) {
          markStatus(s.id, 'duplicate_keep');
          issues.push(`Duplicate Keep for Team ${s.ownerTeamIndex + 1}`);
        } else {
          seenKeepTeam.add(s.ownerTeamIndex);
        }
      }
    }
  }

  // 2. Pairwise non-overlap footprints
  for (let i = 0; i < slots.length; i++) {
    const a = slots[i];
    for (let j = i + 1; j < slots.length; j++) {
      const b = slots[j];
      const cheb = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
      const minSep = a.isKeep || b.isKeep ? KEEP_MIN_SEPARATION : SLOT_MIN_SEPARATION;
      if (cheb < minSep) {
        markStatus(a.id, 'overlap');
        markStatus(b.id, 'overlap');
        issues.push(`Markers "${a.id}" and "${b.id}" overlap (need ≥ ${minSep}v separation)`);
      }
    }
  }

  // 3. Terrain pad support & explicit bridge link checks
  const maxBridgeSpan = getFortMaxBridgeSpan(grid.sizeX);
  for (const s of slots) {
    const halfXZ = s.isKeep ? KEEP_EDGE_MARGIN : SLOT_EDGE_MARGIN;
    const support = measurePadSupport(grid, s, waterLevel, halfXZ);
    if (!support.buildable) {
      markStatus(s.id, 'invalid_pad');
      issues.push(`${s.isKeep ? 'Keep' : 'Slot'} "${s.id}" has unstable or submerged terrain`);
    }

    if (s.bridgeTargetSlotId !== undefined) {
      const target = slotById.get(s.bridgeTargetSlotId);
      const validBridge =
        !s.isKeep &&
        target !== undefined &&
        target.id !== s.id &&
        Math.hypot(s.x - target.x, s.z - target.z) <= maxBridgeSpan;
      if (!validBridge) {
        markStatus(s.id, 'bad_bridge');
        issues.push(`Invalid bridge link on "${s.id}" (max span ${maxBridgeSpan}v)`);
      }
    }
  }

  // 4. Contiguous team Keep count starting from Team 0
  let highestKeepTeam = -1;
  for (let t = 0; t < MAX_FORT_TEAMS; t++) {
    if (keepCountByTeam[t] > 0) highestKeepTeam = t;
  }

  let contiguousTeams = 0;
  while (contiguousTeams < MAX_FORT_TEAMS && keepCountByTeam[contiguousTeams] === 1) {
    contiguousTeams++;
  }

  let reportedMissingTeam = false;
  for (let t = 0; t <= highestKeepTeam; t++) {
    if (keepCountByTeam[t] === 0) {
      issues.push(`Missing Team ${t + 1} Keep`);
      reportedMissingTeam = true;
    }
  }

  if (contiguousTeams < 2 && !reportedMissingTeam) {
    issues.push('Need at least 2 team Keeps (Team 1 & Team 2)');
  }

  const ready = contiguousTeams >= 2 && issues.length === 0;
  return {
    ready,
    teamCount: ready ? contiguousTeams : 0,
    issues,
    slotStatuses,
  };
}
