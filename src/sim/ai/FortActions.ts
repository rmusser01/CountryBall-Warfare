// The Forts side of the computer player: what to build, upgrade or repair before the shot, which enemy
// buildings it sees and where on one it aims, and how far a point is from a building's box.
import { FORT_BUILDING_DEFS, measurePadSupport } from '../game/FortBlueprints';
import { FORT_BRIDGE_CAP, FORT_BUILDING_CAP, FORT_WONDER_MIN_BUILDINGS } from '../game/FortSystem';
import type { MatchEngine } from '../game/MatchEngine';
import type {
  ConstructibleFortKind,
  FortActionCommand,
  FortBounds,
  FortBuildingKind,
  FortBuildingState,
  FortSlotState,
  FortStateView,
  UnitState,
  Vec3,
} from '../game/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { clamp, distance3 } from '../core/math';
import type { ScoredBuilding } from './PlanTypes';

const FORT_KEEP_REPAIR_THRESHOLD = 0.65;
const FORT_BUILDING_REPAIR_THRESHOLD = 0.55;
const FORT_KEEP_LOW_HP_THRESHOLD = 0.4;
const FORT_SIEGE_WONDER_BONUS = 65;
const FORT_SIEGE_KEEP_BONUS = 45;
const FORT_SIEGE_KEEP_LOW_HP_BONUS = 70;
const FORT_SIEGE_OTHER_BONUS = 25;

const FORT_UPGRADE_PRIORITY: readonly FortBuildingKind[] = [
  'turret',
  'depot',
  'watchtower',
  'bunker',
];

const FORT_REPAIR_PRIORITY: readonly FortBuildingKind[] = [
  'wonder',
  'turret',
  'depot',
  'watchtower',
  'bunker',
  'bridge',
];

const FORT_ALTERNATE_KINDS: readonly ConstructibleFortKind[] = ['turret', 'depot', 'watchtower'];

export function distancePointToFortBounds(point: Vec3, bounds: FortBounds): number {
  const qx = clamp(point.x, bounds.minX, bounds.maxX + 1);
  const qy = clamp(point.y, bounds.minY, bounds.maxY + 1);
  const qz = clamp(point.z, bounds.minZ, bounds.maxZ + 1);
  return Math.hypot(point.x - qx, point.y - qy, point.z - qz);
}

export function horizontalDistancePointToFortBounds(point: Vec3, bounds: FortBounds): number {
  const qx = clamp(point.x, bounds.minX, bounds.maxX + 1);
  const qz = clamp(point.z, bounds.minZ, bounds.maxZ + 1);
  return Math.hypot(point.x - qx, point.z - qz);
}

export function isVoxelInFortBounds(voxel: Vec3, bounds: FortBounds): boolean {
  return (
    voxel.x >= bounds.minX &&
    voxel.x <= bounds.maxX &&
    voxel.y >= bounds.minY &&
    voxel.y <= bounds.maxY &&
    voxel.z >= bounds.minZ &&
    voxel.z <= bounds.maxZ
  );
}

export function isEnemyBuildingVisibleToTeam(
  engine: MatchEngine,
  teamIndex: number,
  b: FortBuildingState,
): boolean {
  if (!b.alive || b.teamIndex === teamIndex) return false;
  if (!engine.fog.enabled) return true;
  if (b.kind === 'wonder' && !b.isolated) return true;
  return engine.fog.isPointVisible(teamIndex, b.pos);
}

export function getSiegeTargetBonus(b: FortBuildingState): number {
  if (b.kind === 'wonder') return FORT_SIEGE_WONDER_BONUS;
  if (b.kind === 'keep') {
    return b.maxHp > 0 && b.hp / b.maxHp < FORT_KEEP_LOW_HP_THRESHOLD
      ? FORT_SIEGE_KEEP_LOW_HP_BONUS
      : FORT_SIEGE_KEEP_BONUS;
  }
  return FORT_SIEGE_OTHER_BONUS;
}

/**
 * Computes an exposed exterior parapet/masonry aim point on the building's face oriented
 * toward `fromPos` (never the buried interior floor center `building.pos`).
 */
export function computeBuildingExteriorAimPoint(
  building: FortBuildingState,
  fromPos: Vec3,
  grid: VoxelGrid,
): Vec3 {
  const bounds = building.bounds;
  const cx = (bounds.minX + bounds.maxX + 1) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ + 1) * 0.5;
  const dx = fromPos.x - cx;
  const dz = fromPos.z - cz;

  const halfX = Math.max(0.5, (bounds.maxX - bounds.minX) * 0.5);
  const halfZ = Math.max(0.5, (bounds.maxZ - bounds.minZ) * 0.5);

  let faceX: number;
  let faceZ: number;
  if (Math.abs(dx) >= Math.abs(dz)) {
    faceX = dx >= 0 ? bounds.maxX + 0.5 : bounds.minX + 0.5;
    const t = Math.abs(dx) > 1e-6 ? halfX / Math.abs(dx) : 0;
    faceZ = clamp(cz + dz * t, bounds.minZ + 0.5, bounds.maxZ + 0.5);
  } else {
    faceZ = dz >= 0 ? bounds.maxZ + 0.5 : bounds.minZ + 0.5;
    const t = Math.abs(dz) > 1e-6 ? halfZ / Math.abs(dz) : 0;
    faceX = clamp(cx + dx * t, bounds.minX + 0.5, bounds.maxX + 0.5);
  }

  const upperY = Math.min(bounds.maxY, Math.max(bounds.minY + 2, bounds.maxY - 1));
  const minParapetY = Math.min(upperY, bounds.minY + 2);

  // 1. Direct outer XZ face at upper parapet height
  if (grid.isSolid(faceX, upperY, faceZ)) {
    return { x: faceX, y: upperY + 0.5, z: faceZ };
  }

  // 2. Scan downward along the outer XZ face down to minY + 2 (e.g. Keep outer curtain wall)
  for (let y = Math.floor(upperY) - 1; y >= minParapetY; y--) {
    if (grid.isSolid(faceX, y, faceZ)) {
      return { x: faceX, y: y + 0.5, z: faceZ };
    }
  }

  // 3. For stepped/tapered monuments (Wonder, Depot), step inward from the outer face toward
  //    center to find the outermost solid exterior masonry at >= minY + 2
  const toCenterX = cx - faceX;
  const toCenterZ = cz - faceZ;
  const inwardDist = Math.hypot(toCenterX, toCenterZ);
  const maxStep = Math.max(1, Math.ceil(inwardDist));
  if (inwardDist > 1e-4) {
    const ux = toCenterX / inwardDist;
    const uz = toCenterZ / inwardDist;
    for (let step = 1; step <= maxStep; step++) {
      const d = Math.min(inwardDist, step);
      const px = clamp(faceX + ux * d, bounds.minX + 0.5, bounds.maxX + 0.5);
      const pz = clamp(faceZ + uz * d, bounds.minZ + 0.5, bounds.maxZ + 0.5);
      for (let y = Math.floor(upperY); y >= minParapetY; y--) {
        if (grid.isSolid(px, y, pz)) {
          return { x: px, y: y + 0.5, z: pz };
        }
      }
    }
  }

  // 4. Heavily damaged fallback: lower masonry on outer face, else geometric face at upperY
  for (let y = minParapetY - 1; y >= bounds.minY; y--) {
    if (grid.isSolid(faceX, y, faceZ)) {
      return { x: faceX, y: y + 0.5, z: faceZ };
    }
  }

  return { x: faceX, y: upperY + 0.5, z: faceZ };
}

function isSlotClearForFortAction(
  engine: MatchEngine,
  slot: FortSlotState,
  kind: FortBuildingKind,
  level: 1 | 2,
  teamIndex: number,
  bridgeTargetSlot: FortSlotState | null,
): boolean {
  const cx = Math.floor(slot.x);
  const baseY = Math.floor(slot.y);
  const cz = Math.floor(slot.z);
  const def = FORT_BUILDING_DEFS[kind];

  let minX: number;
  let maxX: number;
  let minZ: number;
  let maxZ: number;
  let boxBaseY: number;
  let topVoxelY: number;
  let bridgeCorridor:
    | { originX: number; originZ: number; dirX: number; dirZ: number; spanDist: number }
    | undefined;

  if (kind === 'bridge' && bridgeTargetSlot) {
    const tx = Math.floor(bridgeTargetSlot.x);
    const ty = Math.floor(bridgeTargetSlot.y);
    const tz = Math.floor(bridgeTargetSlot.z);
    const fullDist = Math.max(1, Math.hypot(tx - cx, tz - cz));
    const targetStopTrim = fullDist > 6 ? 4 : 0;
    const spanDist = Math.max(2, fullDist - targetStopTrim);
    const dirX = (tx - cx) / fullDist;
    const dirZ = (tz - cz) / fullDist;
    const endX = Math.round(cx + dirX * spanDist);
    const endZ = Math.round(cz + dirZ * spanDist);
    const startDeckY = Math.max(2, baseY - 1);
    const endDeckY = Math.max(2, ty - 1);
    const archLift = Math.min(3, Math.max(1, Math.floor(spanDist / 10)));

    minX = Math.min(cx, endX) - 2;
    maxX = Math.max(cx, endX) + 3;
    minZ = Math.min(cz, endZ) - 2;
    maxZ = Math.max(cz, endZ) + 3;
    boxBaseY = Math.min(baseY, ty);
    topVoxelY = Math.min(engine.grid.sizeY - 3, Math.max(startDeckY, endDeckY) + archLift);
    bridgeCorridor = { originX: cx + 0.5, originZ: cz + 0.5, dirX, dirZ, spanDist };
  } else {
    const half = def.footprintHalfXZ;
    const height = def.heightByLevel[level];
    minX = cx - half;
    maxX = cx + half + 1;
    minZ = cz - half;
    maxZ = cz + half + 1;
    boxBaseY = baseY;
    topVoxelY = Math.min(engine.grid.sizeY - 2, baseY + height - 1);
  }

  const roofSurfaceY = topVoxelY + 1;
  const exemptBunkerInterior = level === 2 && kind === 'bunker';

  for (const unit of engine.units) {
    if (!unit.alive) continue;
    if (unit.pos.y < boxBaseY - 1 || unit.pos.y > topVoxelY + 2.2) continue;

    let intersectsXZ: boolean;
    if (bridgeCorridor) {
      const relX = unit.pos.x - bridgeCorridor.originX;
      const relZ = unit.pos.z - bridgeCorridor.originZ;
      const proj = relX * bridgeCorridor.dirX + relZ * bridgeCorridor.dirZ;
      const perp = Math.abs(-relX * bridgeCorridor.dirZ + relZ * bridgeCorridor.dirX);
      intersectsXZ = proj >= -2.5 && proj <= bridgeCorridor.spanDist + 2.5 && perp <= 3.0;
    } else {
      intersectsXZ =
        unit.pos.x >= minX - 0.5 &&
        unit.pos.x <= maxX + 0.5 &&
        unit.pos.z >= minZ - 0.5 &&
        unit.pos.z <= maxZ + 0.5;
    }
    if (!intersectsXZ) continue;

    if (unit.teamIndex !== teamIndex) {
      // Strictly obey Fog: never peek at unspotted enemy units
      if (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(teamIndex, unit)) {
        return false;
      }
      continue;
    }

    if (
      exemptBunkerInterior &&
      unit.pos.x >= cx - 1 &&
      unit.pos.x <= cx + 2 &&
      unit.pos.y >= baseY &&
      unit.pos.y <= baseY + 3 &&
      unit.pos.z >= cz - 1 &&
      unit.pos.z <= cz + 2
    ) {
      continue;
    }

    const ux = Math.floor(unit.pos.x);
    const uz = Math.floor(unit.pos.z);
    if (
      roofSurfaceY + 2 >= engine.grid.sizeY ||
      engine.grid.isSolid(ux, roofSurfaceY, uz) ||
      engine.grid.isSolid(ux, roofSurfaceY + 1, uz) ||
      engine.grid.isSolid(ux, roofSurfaceY + 2, uz)
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Forts Mode pre-attack builder/upgrade/repair heuristic (deterministic, Fog-compliant).
 */
export function decideFortAction(
  engine: MatchEngine,
  teamIndex: number,
  forts: FortStateView,
): FortActionCommand | null {
  const slotMap = new Map<string, FortSlotState>();
  for (const s of forts.slots) {
    slotMap.set(s.id, s);
  }

  const ownAliveBuildings = forts.buildings.filter((b) => b.alive && b.teamIndex === teamIndex);
  const ownKeep = ownAliveBuildings.find((b) => b.kind === 'keep') ?? null;
  if (!ownKeep) return null;

  const repairCooldown = forts.repairCooldownByTeam[teamIndex] ?? 0;
  const canRepair = !engine.suddenDeathActive && repairCooldown === 0;

  // 1. Repair Keep if alive, hp / maxHp < 0.65, pre-Sudden Death, and off cooldown
  if (
    canRepair &&
    ownKeep.maxHp > 0 &&
    ownKeep.hp / ownKeep.maxHp < FORT_KEEP_REPAIR_THRESHOLD
  ) {
    return { action: 'repair', buildingId: ownKeep.id };
  }

  const activeNormalCount = ownAliveBuildings.filter(
    (b) => b.kind !== 'keep' && b.kind !== 'bridge',
  ).length;
  const activeBridgeCount = ownAliveBuildings.filter((b) => b.kind === 'bridge').length;
  const connectedNonKeepCount = ownAliveBuildings.filter(
    (b) => b.kind !== 'keep' && !b.isolated,
  ).length;
  const hasWonder = ownAliveBuildings.some((b) => b.kind === 'wonder');

  const mapCenterX = engine.grid.sizeX * 0.5;
  const mapCenterZ = engine.grid.sizeZ * 0.5;

  const isSlotOpenAndBuildable = (
    slot: FortSlotState,
    kind: ConstructibleFortKind,
  ): boolean => {
    if (
      slot.isKeep ||
      slot.destroyed ||
      slot.buildingId !== null ||
      slot.ruinCooldown > 0 ||
      !slot.connectedTeams.includes(teamIndex)
    ) {
      return false;
    }
    const bridgeTargetSlot =
      kind === 'bridge' && slot.bridgeTargetSlotId
        ? (slotMap.get(slot.bridgeTargetSlotId) ?? null)
        : null;
    if (kind === 'bridge' && !bridgeTargetSlot) return false;
    const def = FORT_BUILDING_DEFS[kind];
    if (!measurePadSupport(engine.grid, slot, engine.waterLevel, def.footprintHalfXZ).buildable) {
      return false;
    }
    return isSlotClearForFortAction(engine, slot, kind, 1, teamIndex, bridgeTargetSlot);
  };

  const pickSlot = (
    candidates: FortSlotState[],
    scoreFn: (s: FortSlotState) => number,
  ): FortSlotState | null => {
    if (candidates.length === 0) return null;
    let best = candidates[0];
    let bestVal = scoreFn(best);
    for (let i = 1; i < candidates.length; i++) {
      const s = candidates[i];
      const val = scoreFn(s);
      if (val > bestVal || (val === bestVal && s.id < best.id)) {
        best = s;
        bestVal = val;
      }
    }
    return best;
  };

  const getNormalBuildableSlots = (
    kind: Exclude<ConstructibleFortKind, 'bridge'>,
    excludeBridgehead: boolean,
  ): FortSlotState[] => {
    const nonBridge = forts.slots.filter(
      (s) => !s.bridgeTargetSlotId && isSlotOpenAndBuildable(s, kind),
    );
    if (excludeBridgehead || nonBridge.length > 0) {
      return nonBridge;
    }
    return forts.slots.filter((s) => isSlotOpenAndBuildable(s, kind));
  };

  // 2. Build Wonder: no alive Wonder, >= 2 connected non-Keep buildings, closest inner non-bridgehead slot to Keep
  if (
    !hasWonder &&
    activeNormalCount < FORT_BUILDING_CAP &&
    connectedNonKeepCount >= FORT_WONDER_MIN_BUILDINGS
  ) {
    const wonderSlots = getNormalBuildableSlots('wonder', true);
    const bestWonderSlot = pickSlot(
      wonderSlots,
      (s) => -Math.hypot(s.x - ownKeep.pos.x, s.z - ownKeep.pos.z),
    );
    if (bestWonderSlot) {
      return { action: 'build', slotId: bestWonderSlot.id, building: 'wonder' };
    }
  }

  // 3. Build Watchtower early when Fog enabled and 0 Watchtowers
  const watchtowerCount = ownAliveBuildings.filter((b) => b.kind === 'watchtower').length;
  if (engine.fog.enabled && watchtowerCount === 0 && activeNormalCount < FORT_BUILDING_CAP) {
    const allWatchSlots = getNormalBuildableSlots('watchtower', false);
    const homeSlots = allWatchSlots.filter((s) => s.ownerTeamIndex === teamIndex);
    const pool = homeSlots.length > 0 ? homeSlots : allWatchSlots;
    // Prefer flank/front slot closer to map center for broader forward Fog sightline
    const bestTowerSlot = pickSlot(
      pool,
      (s) => -Math.hypot(s.x - mapCenterX, s.z - mapCenterZ),
    );
    if (bestTowerSlot) {
      return { action: 'build', slotId: bestTowerSlot.id, building: 'watchtower' };
    }
  }

  // 4. Build Core Siege Infrastructure (sequential fallthrough; Fort Bridge has its own cap)
  const depotCount = ownAliveBuildings.filter((b) => b.kind === 'depot').length;
  const turretCount = ownAliveBuildings.filter((b) => b.kind === 'turret').length;
  const bunkerCount = ownAliveBuildings.filter((b) => b.kind === 'bunker').length;

  if (activeNormalCount < FORT_BUILDING_CAP && depotCount === 0) {
    const depotSlots = getNormalBuildableSlots('depot', false);
    const bestDepotSlot = pickSlot(
      depotSlots,
      (s) => -Math.hypot(s.x - ownKeep.pos.x, s.z - ownKeep.pos.z),
    );
    if (bestDepotSlot) {
      return { action: 'build', slotId: bestDepotSlot.id, building: 'depot' };
    }
  }

  if (activeNormalCount < FORT_BUILDING_CAP && turretCount === 0) {
    const turretSlots = getNormalBuildableSlots('turret', false);
    const bestTurretSlot = pickSlot(
      turretSlots,
      (s) => -Math.hypot(s.x - mapCenterX, s.z - mapCenterZ),
    );
    if (bestTurretSlot) {
      return { action: 'build', slotId: bestTurretSlot.id, building: 'turret' };
    }
  }

  // Fort Bridge cap (FORT_BRIDGE_CAP) is independent of FORT_BUILDING_CAP
  if (activeBridgeCount < FORT_BRIDGE_CAP) {
    const bridgeSlots = forts.slots.filter((s) => {
      if (!s.bridgeTargetSlotId) return false;
      const target = slotMap.get(s.bridgeTargetSlotId);
      if (!target) return false;
      if (target.connectedTeams.includes(teamIndex)) return false;
      return isSlotOpenAndBuildable(s, 'bridge');
    });
    const bestBridgeSlot = pickSlot(
      bridgeSlots,
      (s) => -Math.hypot(s.x - mapCenterX, s.z - mapCenterZ),
    );
    if (bestBridgeSlot) {
      return { action: 'build', slotId: bestBridgeSlot.id, building: 'bridge' };
    }
  }

  if (activeNormalCount < FORT_BUILDING_CAP) {
    if (bunkerCount === 0) {
      const bunkerSlots = getNormalBuildableSlots('bunker', false);
      const ownUnits = engine.units.filter((u) => u.alive && u.teamIndex === teamIndex);
      const bestBunkerSlot = pickSlot(bunkerSlots, (s) => {
        if (ownUnits.length === 0) {
          return -Math.hypot(s.x - ownKeep.pos.x, s.z - ownKeep.pos.z);
        }
        let sumDist = 0;
        for (const u of ownUnits) {
          sumDist += Math.hypot(s.x - u.pos.x, s.z - u.pos.z);
        }
        return -(sumDist / ownUnits.length);
      });
      if (bestBunkerSlot) {
        return { action: 'build', slotId: bestBunkerSlot.id, building: 'bunker' };
      }
    }

    // Alternate turret / depot / watchtower on remaining open connected slots
    const countByKind: Record<'turret' | 'depot' | 'watchtower', number> = {
      turret: turretCount,
      depot: depotCount,
      watchtower: watchtowerCount,
    };
    const orderedKinds = [...FORT_ALTERNATE_KINDS].sort((a, b) => {
      const ca = countByKind[a as 'turret' | 'depot' | 'watchtower'];
      const cb = countByKind[b as 'turret' | 'depot' | 'watchtower'];
      return ca - cb;
    });
    for (const kind of orderedKinds) {
      const slots = getNormalBuildableSlots(
        kind as Exclude<ConstructibleFortKind, 'bridge'>,
        false,
      );
      const chosen = pickSlot(slots, (s) =>
        kind === 'depot'
          ? -Math.hypot(s.x - ownKeep.pos.x, s.z - ownKeep.pos.z)
          : -Math.hypot(s.x - mapCenterX, s.z - mapCenterZ),
      );
      if (chosen) {
        return { action: 'build', slotId: chosen.id, building: kind };
      }
    }
  }

  // 5. Upgrade Lv.1 -> Lv.2: highest-value alive connected Lv.1 upgradable building
  //    (priority: turret -> depot -> watchtower -> bunker)
  const upgradable = ownAliveBuildings.filter((b) => {
    if (b.isolated || b.level !== 1) return false;
    const def = FORT_BUILDING_DEFS[b.kind];
    if (!def || def.maxLevel !== 2) return false;
    const slot = slotMap.get(b.slotId);
    if (!slot) return false;
    return isSlotClearForFortAction(engine, slot, b.kind, 2, teamIndex, null);
  });
  if (upgradable.length > 0) {
    upgradable.sort((a, b) => {
      const pa = FORT_UPGRADE_PRIORITY.indexOf(a.kind);
      const pb = FORT_UPGRADE_PRIORITY.indexOf(b.kind);
      const ra = pa === -1 ? 99 : pa;
      const rb = pb === -1 ? 99 : pb;
      if (ra !== rb) return ra - rb;
      const hpRatioDiff = b.hp / Math.max(1, b.maxHp) - a.hp / Math.max(1, a.maxHp);
      if (Math.abs(hpRatioDiff) > 1e-6) return hpRatioDiff;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return { action: 'upgrade', buildingId: upgradable[0].id };
  }

  // 6. Fallback Repair: any damaged connected non-Keep building < 55% HP
  if (canRepair) {
    const damaged = ownAliveBuildings.filter(
      (b) =>
        b.kind !== 'keep' &&
        !b.isolated &&
        b.maxHp > 0 &&
        b.hp / b.maxHp < FORT_BUILDING_REPAIR_THRESHOLD &&
        (b.hp < b.maxHp || b.structureRatio < 0.99),
    );
    if (damaged.length > 0) {
      damaged.sort((a, b) => {
        const ratioDiff = a.hp / a.maxHp - b.hp / b.maxHp;
        if (Math.abs(ratioDiff) > 1e-6) return ratioDiff;
        const pa = FORT_REPAIR_PRIORITY.indexOf(a.kind);
        const pb = FORT_REPAIR_PRIORITY.indexOf(b.kind);
        if (pa !== pb) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
      return { action: 'repair', buildingId: damaged[0].id };
    }
  }

  return null;
}

export function collectVisibleEnemyBuildings(
  engine: MatchEngine,
  active: UnitState,
  forts: FortStateView,
): ScoredBuilding[] {
  const scored: ScoredBuilding[] = [];
  for (const b of forts.buildings) {
    if (!isEnemyBuildingVisibleToTeam(engine, active.teamIndex, b)) continue;
    const aimPoint = computeBuildingExteriorAimPoint(b, active.pos, engine.grid);
    const bonus = getSiegeTargetBonus(b);
    const dmgFrac = b.maxHp > 0 ? 1 - b.hp / b.maxHp : 0;
    const dist = distance3(active.pos, aimPoint);
    const priority = bonus + dmgFrac * 20 - dist * 0.15;
    scored.push({ building: b, aimPoint, priority, bonus });
  }
  scored.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.building.id < b.building.id ? -1 : a.building.id > b.building.id ? 1 : 0;
  });
  return scored.slice(0, 3);
}
