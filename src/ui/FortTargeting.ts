import { FORT_BUILDING_DEFS, measurePadSupport } from '../sim/game/FortBlueprints';
import {
  FORT_BRIDGE_CAP,
  FORT_BUILDING_CAP,
  FORT_WONDER_MIN_BUILDINGS,
} from '../sim/game/FortSystem';
import {
  UNIT_COLLISION_RADIUS,
  type ConstructibleFortKind,
  type FortBuildingState,
  type FortSlotState,
  type FortStateView,
  type MatchView,
  type Vec3,
} from '../sim/game/Types';

export type FortPlacementMode =
  | { mode: 'build'; kind: ConstructibleFortKind }
  | { mode: 'upgrade' }
  | { mode: 'repair' };

export type FortPickResult =
  | { kind: 'slot'; slot: FortSlotState; bridgeTargetSlot: FortSlotState | null }
  | { kind: 'building'; building: FortBuildingState }
  | null;

export const FORT_PICK_SNAP_RADIUS = 6.5;
export const FORT_BUILDING_BOUNDS_PAD = 1.5;

function isPointInsidePaddedBounds(
  p: Vec3,
  b: FortBuildingState['bounds'],
  pad: number,
): boolean {
  return (
    p.x >= b.minX - pad &&
    p.x <= b.maxX + pad &&
    p.y >= b.minY - pad &&
    p.y <= b.maxY + pad &&
    p.z >= b.minZ - pad &&
    p.z <= b.maxZ + pad
  );
}

/**
 * Validates whether constructing `kind` on `slot` is currently legal for `teamIndex`
 * (connectivity, slot state, building/bridge caps, Wonder prerequisites, pad crater support,
 * and visible enemy unit clearance) — used for green/red preview tinting and invalid-click guards.
 */
export function isFortBuildTargetValid(
  view: MatchView,
  slot: FortSlotState,
  kind: ConstructibleFortKind,
  teamIndex: number,
): boolean {
  const forts = view.forts;
  if (!forts) return false;
  if (
    slot.isKeep ||
    slot.destroyed ||
    slot.buildingId !== null ||
    slot.ruinCooldown > 0 ||
    !slot.connectedTeams.includes(teamIndex)
  ) {
    return false;
  }

  const ownAlive = forts.buildings.filter((b) => b.alive && b.teamIndex === teamIndex);
  if (kind === 'bridge') {
    if (!slot.bridgeTargetSlotId) return false;
    const bridgeTarget = forts.slots.find((s) => s.id === slot.bridgeTargetSlotId);
    if (!bridgeTarget) return false;
    const activeBridges = ownAlive.filter((b) => b.kind === 'bridge').length;
    if (activeBridges >= FORT_BRIDGE_CAP) return false;
  } else {
    const activeBuildings = ownAlive.filter(
      (b) => b.kind !== 'keep' && b.kind !== 'bridge',
    ).length;
    if (activeBuildings >= FORT_BUILDING_CAP) return false;

    if (kind === 'wonder') {
      if (ownAlive.some((b) => b.kind === 'wonder')) return false;
      const connectedNonKeep = ownAlive.filter((b) => b.kind !== 'keep' && !b.isolated).length;
      if (connectedNonKeep < FORT_WONDER_MIN_BUILDINGS) return false;
    }
  }

  const def = FORT_BUILDING_DEFS[kind];
  if (!measurePadSupport(view.grid, slot, view.waterLevel, def.footprintHalfXZ).buildable) {
    return false;
  }

  // Zero-spoiler visible enemy unit clearance inside prospective footprint
  const cx = Math.floor(slot.x);
  const cz = Math.floor(slot.z);
  const baseY = Math.floor(slot.y);
  const topY = baseY + def.heightByLevel[1] - 1;
  const minX = cx - def.footprintHalfXZ - UNIT_COLLISION_RADIUS;
  const maxX = cx + def.footprintHalfXZ + 1 + UNIT_COLLISION_RADIUS;
  const minZ = cz - def.footprintHalfXZ - UNIT_COLLISION_RADIUS;
  const maxZ = cz + def.footprintHalfXZ + 1 + UNIT_COLLISION_RADIUS;
  const minY = baseY - 1;
  const maxY = topY + 1;
  const viewerTeam = view.getViewerTeamIndex();

  for (const u of view.units) {
    if (!u.alive || u.teamIndex === teamIndex) continue;
    if (viewerTeam !== null && !view.fog.isUnitVisibleToTeam(viewerTeam, u)) continue;
    const uBottomY = u.pos.y - UNIT_COLLISION_RADIUS;
    const uTopY = uBottomY + u.capsuleHeight;
    if (
      u.pos.x >= minX &&
      u.pos.x <= maxX &&
      u.pos.z >= minZ &&
      u.pos.z <= maxZ &&
      uTopY >= minY &&
      uBottomY <= maxY
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Resolves a 3D terrain/building raycast hit point into a Fort placement target:
 * - `'build'`: snaps to the nearest connected open non-destroyed non-ruin slot
 *   (requiring `bridgeTargetSlotId` when `kind === 'bridge'`) within `6.5v` horizontally.
 * - `'upgrade'` / `'repair'`: checks eligible friendly building 3D `bounds` padded by `1.5v` first,
 *   falling back to the nearest eligible building within `6.5v` horizontally.
 */
export function pickFortTarget(
  hitPoint: Vec3 | null,
  placement: FortPlacementMode,
  fortState: FortStateView | null,
  teamIndex: number,
): FortPickResult {
  if (!hitPoint || !fortState) return null;

  if (placement.mode === 'build') {
    const slotById = new Map<string, FortSlotState>();
    for (const s of fortState.slots) {
      slotById.set(s.id, s);
    }

    let bestSlot: FortSlotState | null = null;
    let bestBridgeTarget: FortSlotState | null = null;
    let bestDist = FORT_PICK_SNAP_RADIUS;

    for (const slot of fortState.slots) {
      if (
        slot.isKeep ||
        slot.destroyed ||
        slot.buildingId !== null ||
        slot.ruinCooldown > 0 ||
        !slot.connectedTeams.includes(teamIndex)
      ) {
        continue;
      }

      let bridgeTarget: FortSlotState | null = null;
      if (placement.kind === 'bridge') {
        if (!slot.bridgeTargetSlotId) continue;
        bridgeTarget = slotById.get(slot.bridgeTargetSlotId) ?? null;
        if (!bridgeTarget) continue;
      }

      const dist = Math.hypot(slot.x - hitPoint.x, slot.z - hitPoint.z);
      if (dist <= bestDist) {
        bestDist = dist;
        bestSlot = slot;
        bestBridgeTarget = bridgeTarget;
      }
    }

    return bestSlot ? { kind: 'slot', slot: bestSlot, bridgeTargetSlot: bestBridgeTarget } : null;
  }

  // 'upgrade' or 'repair'
  const eligible: FortBuildingState[] = [];
  for (const b of fortState.buildings) {
    if (!b.alive || b.teamIndex !== teamIndex || b.isolated) continue;
    if (placement.mode === 'upgrade') {
      if (b.level === 1 && FORT_BUILDING_DEFS[b.kind].maxLevel >= 2) {
        eligible.push(b);
      }
    } else {
      if (b.hp < b.maxHp || b.structureRatio < 0.99) {
        eligible.push(b);
      }
    }
  }

  if (eligible.length === 0) return null;

  // Pass 1: 3D bounds padded by 1.5v
  let bestBoundsMatch: FortBuildingState | null = null;
  let bestBoundsDist3 = Infinity;
  for (const b of eligible) {
    if (!isPointInsidePaddedBounds(hitPoint, b.bounds, FORT_BUILDING_BOUNDS_PAD)) continue;
    const dist3 = Math.hypot(
      b.pos.x - hitPoint.x,
      b.pos.y - hitPoint.y,
      b.pos.z - hitPoint.z,
    );
    if (dist3 < bestBoundsDist3) {
      bestBoundsDist3 = dist3;
      bestBoundsMatch = b;
    }
  }
  if (bestBoundsMatch) {
    return { kind: 'building', building: bestBoundsMatch };
  }

  // Pass 2: Horizontal fallback within 6.5v
  let bestHorizMatch: FortBuildingState | null = null;
  let bestHorizDist = FORT_PICK_SNAP_RADIUS;
  for (const b of eligible) {
    const dist = Math.hypot(b.pos.x - hitPoint.x, b.pos.z - hitPoint.z);
    if (dist <= bestHorizDist) {
      bestHorizDist = dist;
      bestHorizMatch = b;
    }
  }

  return bestHorizMatch ? { kind: 'building', building: bestHorizMatch } : null;
}
