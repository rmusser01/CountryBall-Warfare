// What the computer player does when it has no shot: going to look, teleporting somewhere it can use
// its weapon, a throw at the best place it can reach, a scouting shot, or a crate on the way. These
// return a plan or a place; CpuPlanner stores it.
import { FOG_UNEXPLORED } from '../game/FogOfWar';
import type { MatchEngine } from '../game/MatchEngine';
import { UNIT_COLLISION_RADIUS, type FortBuildingState, type UnitState, type Vec3, type WeaponId } from '../game/Types';
import { WEAPONS } from '../game/Weapons';
import { overlapsSolid } from '../physics/PhysicsStepper';
import { raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import { clamp, distance3 } from '../core/math';
import type { Candidate, ChosenPlan, ScoredBuilding, ScoredEnemy } from './PlanTypes';
import { MINE_AVOID_DIST, COMPASS_8, STRIP_HEADINGS, hasArmedMineNear, isPathSafeForMove, hasSafeRetreatPath } from './Terrain';
import { scoreExplosionImpact, rolloutProjectileImpact } from './Rollouts';
import { DEG_TO_RAD } from './candidates/shared';

const CRATE_SEARCH_DIST = 7;

/** Gun game weapons that are thrown or launched, and so can be aimed anywhere. */
export const LOBBED: readonly WeaponId[] = ['bazooka', 'grenade', 'mortar', 'sticky_clay'];

export function planTeleport(active: UnitState, spot: Vec3): ChosenPlan {
  return {
    weaponId: 'teleport',
    targetUnitId: null,
    aimYaw: active.aimYaw,
    aimPitch: active.aimPitch,
    power: 0,
    fuseSeconds: 0,
    teleportTo: spot,
    skip: false,
  };
}

/** Where `active` may teleport to: a free, mine-less place. */
export function landingAt(engine: MatchEngine, active: UnitState, spot: Vec3): Vec3 | null {
  const { valid, landingPos } = engine.validateTeleportTarget(spot, { x: 0, y: 1, z: 0 }, active.teamIndex);
  if (!valid || hasArmedMineNear(engine, landingPos, MINE_AVOID_DIST)) return null;
  // nor into a slot narrower than a ball, which the physics would throw straight back out of
  if (overlapsSolid(engine.grid, landingPos.x, landingPos.y + 1.05, landingPos.z, UNIT_COLLISION_RADIUS)) return null;
  // never onto a ball, nor back where it already stands
  if (engine.units.some((u) => u.alive && distance3(u.pos, landingPos) < 1.5)) return null;
  return landingPos;
}

/** A place from which the held weapon can be used on some enemy. */
export function teleportSpot(
  engine: MatchEngine,
  active: UnitState,
  weaponId: WeaponId,
  topTargets: readonly ScoredEnemy[],
  rng: () => number,
): Vec3 | null {
  if (engine.teams[active.teamIndex].ammo.teleport <= 0) return null;
  const hitscan = weaponId === 'shotgun' || weaponId === 'sniper';
  const reaches =
    weaponId === 'bat' ? [2, 3]
    : weaponId === 'dynamite' ? [2.5, 3.5]
    : weaponId === 'shotgun' ? [8, 14, 4, 22]
    : weaponId === 'sniper' ? [12, 24, 6, 18, 32, 40]
    : [14, 21, 28];
  const headings = engine.grid.strip ? STRIP_HEADINGS : COMPASS_8;
  for (const { unit: enemy } of topTargets) {
    for (const d of reaches) {
      // not always the same side first: a spot that did not work out should not be picked for ever
      const first = Math.floor(rng() * headings.length);
      for (let i = 0; i < headings.length; i++) {
        const h = headings[(first + i) % headings.length];
        const x = enemy.pos.x + h.x * d;
        const z = enemy.pos.z + h.z * d;
        // beside the enemy's level, or up on whatever stands over it, for a line down
        let spot = { x, y: engine.grid.floorBelow(x, enemy.pos.y + 4, z) + 1, z };
        let landing = landingAt(engine, active, spot);
        if (hitscan && !(landing && clearLine(engine, active, landing, enemy))) {
          spot = { x, y: engine.grid.getSurfaceY(x, z) + 1, z };
          landing = landingAt(engine, active, spot);
        }
        if (!landing) continue;
        const away = distance3(landing, enemy.pos);
        if (weaponId === 'bat' && away > 3.8) continue;
        if (weaponId === 'dynamite' && (away > 4 || !hasSafeRetreatPath(engine, landing))) continue;
        if (hitscan && !clearLine(engine, active, landing, enemy)) continue;
        return spot;
      }
    }
  }
  return null;
}

/** Whether a shot from `from` would reach `enemy` before anything else. */
function clearLine(engine: MatchEngine, active: UnitState, from: Vec3, enemy: UnitState): boolean {
  const eye = { x: from.x, y: from.y + 0.35, z: from.z };
  const to = { x: enemy.pos.x - eye.x, y: enemy.pos.y - eye.y, z: enemy.pos.z - eye.z };
  const far = Math.hypot(to.x, to.y, to.z);
  const dir = { x: to.x / far, y: to.y / far, z: to.z / far };
  if (raycastVoxels(engine.grid, eye, dir, far - 1).hit) return false;
  const first = raycastUnits(engine.units, eye, dir, far, active.id);
  return !first || first.unit.id === enemy.id;
}

/** Where an enemy was last seen, else land far from your own balls, which is where beaten balls return. */
export function searchTarget(engine: MatchEngine, active: UnitState, rng: () => number): Vec3 {
  const far = (p: Vec3) => Math.hypot(p.x - active.pos.x, p.z - active.pos.z);
  const seen = engine.fog
    .getLastKnownEnemyPositions(active.teamIndex, engine.units)
    .map((m) => m.pos)
    // in sight again and nobody there: that memory is stale
    .filter((p) => !engine.fog.isPointVisible(active.teamIndex, p))
    .sort((a, b) => far(a) - far(b))[0];
  if (seen) return seen;

  const { grid } = engine;
  const own = engine.units.filter((u) => u.alive && u.teamIndex === active.teamIndex);
  const cells: Array<{ pos: Vec3; room: number }> = [];
  const step = grid.strip ? 4 : 8;
  const zFirst = grid.strip ? Math.floor(grid.planeZ) : 10;
  const zEnd = grid.strip ? zFirst + 1 : grid.sizeZ - 10;
  for (let z = zFirst; z < zEnd; z += step) {
    for (let x = 10; x < grid.sizeX - 10; x += step) {
      const y = grid.getSurfaceY(x, z);
      if (y < engine.waterLevel + 1) continue;
      const pos = { x: x + 0.5, y: y + 1.5, z: grid.strip ? grid.planeZ : z + 0.5 };
      cells.push({ pos, room: Math.min(...own.map((u) => Math.hypot(u.pos.x - pos.x, u.pos.z - pos.z))) });
    }
  }
  const best = Math.max(0, ...cells.map((c) => c.room));
  const good = cells.filter((c) => c.room >= best * 0.75);
  return good[Math.floor(rng() * good.length)]?.pos ?? { ...active.pos };
}

/** The furthest place toward `target` that has been explored, if it is worth the turn. */
export function teleportToSearch(engine: MatchEngine, active: UnitState, target: Vec3): Vec3 | null {
  if (engine.teams[active.teamIndex].ammo.teleport <= 0) return null;
  const dx = target.x - active.pos.x;
  const dz = target.z - active.pos.z;
  const far = Math.hypot(dx, dz);
  if (far <= 10) return null;
  for (const part of [1, 0.85, 0.7, 0.55, 0.4, 0.3]) {
    for (const aside of engine.grid.strip ? [0] : [0, -8, 8]) {
      const x = active.pos.x + dx * part - (dz / far) * aside;
      const z = active.pos.z + dz * part + (dx / far) * aside;
      const spot = { x, y: engine.grid.getSurfaceY(x, z) + 1, z };
      const landing = landingAt(engine, active, spot);
      if (landing && far - Math.hypot(target.x - landing.x, target.z - landing.z) >= 10) return spot;
    }
  }
  return null;
}

/** The thrown or launched weapon's shot that lands nearest a target without hurting your own. */
export function buildSafeFallback(
  engine: MatchEngine,
  active: UnitState,
  weaponId: WeaponId,
  towards: Vec3 | undefined,
  topTargets: readonly ScoredEnemy[],
  topBuildings: readonly ScoredBuilding[],
  fortBuildings: readonly FortBuildingState[] | undefined,
): Candidate | null {
  const team = engine.teams[active.teamIndex];
  if (!team || !LOBBED.includes(weaponId) || team.ammo[weaponId] <= 0) return null;
  const topEnemy = topTargets[0]?.unit;
  const topBuilding = topBuildings[0];
  const fallbackTargetPos: Vec3 | null =
    towards ??
    (topEnemy && topEnemy.alive
      ? topEnemy.pos
      : topBuilding
        ? topBuilding.aimPoint
        : null);
  if (!fallbackTargetPos) return null;
  const fallbackTargetId = topEnemy && topEnemy.alive ? topEnemy.id : '';

  const dx = fallbackTargetPos.x - active.pos.x;
  const dz = fallbackTargetPos.z - active.pos.z;
  const horizDist = Math.hypot(dx, dz);
  const def = WEAPONS[weaponId];

  let bestFallback: Candidate | null = null;
  let bestDistToEnemy = Infinity;

  for (const pitchDeg of [45, 60, 72, 30, 78]) {
    const pitchRad = pitchDeg * DEG_TO_RAD;
    const cosP = Math.max(0.2, Math.cos(pitchRad));
    for (const power of [0.65, 0.85, 0.45, 0.95]) {
      const speed = def.minSpeed + (def.maxSpeed - def.minSpeed) * power;
      const estFlight = clamp(
        horizDist / (speed * cosP),
        0.2,
        engine.lowGravityActive ? 6.5 : 3.8,
      );
      const compX = fallbackTargetPos.x - 0.5 * engine.wind.x * def.windFactor * estFlight * estFlight;
      const compZ = fallbackTargetPos.z - 0.5 * engine.wind.z * def.windFactor * estFlight * estFlight;
      const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

      const cand: Candidate = {
        weaponId,
        targetUnitId: fallbackTargetId,
        aimYaw: yaw,
        aimPitch: pitchRad,
        power,
        fuseSeconds: def.defaultFuse,
      };

      const impact = rolloutProjectileImpact(engine, active, cand);
      if (!impact) {
        // Projectile flew into ocean — still safe (no self-damage), keep as distant fallback
        if (!bestFallback) {
          bestFallback = cand;
          bestDistToEnemy = 1000;
        }
        continue;
      }

      const evalImpact = scoreExplosionImpact(
        engine,
        active,
        impact,
        def.blastRadius,
        def.maxDamage,
        false,
        weaponId,
        fortBuildings,
      );
      if (evalImpact.selfOrAllyPenalty > 0) {
        continue;
      }

      const distToTarget = distance3(impact, fallbackTargetPos);
      if (distToTarget < bestDistToEnemy) {
        bestDistToEnemy = distToTarget;
        bestFallback = cand;
      }
    }
  }

  return bestFallback;
}

export function buildFogScoutPlan(
  engine: MatchEngine,
  active: UnitState,
  fortBuildings: readonly FortBuildingState[] | undefined,
  rng: () => number,
): ChosenPlan | null {
  const team = engine.teams[active.teamIndex];
  if (!team || team.ammo.bazooka <= 0) return null;

  // 1. Prefer the nearest radar ping (approximate point, clamped inside the grid)
  let scoutTarget: Vec3 | null = null;
  const scan = engine.radarScan;
  if (scan && scan.pings.length > 0) {
    let bestPing = Infinity;
    for (const ping of scan.pings) {
      if (ping.distance >= bestPing) continue;
      bestPing = ping.distance;
      const x = clamp(scan.origin.x + Math.cos(ping.bearing) * ping.distance, 1, engine.grid.sizeX - 2);
      const z = clamp(scan.origin.z + Math.sin(ping.bearing) * ping.distance, 1, engine.grid.sizeZ - 2);
      scoutTarget = { x, y: engine.grid.getSurfaceY(x, z) + 1.5, z };
    }
  }

  // 2. Otherwise prefer remembered last-known enemy positions if any were spotted earlier
  const remembered = engine.fog.getLastKnownEnemyPositions(active.teamIndex, engine.units);
  if (!scoutTarget && remembered.length > 0) {
    let bestDist = Infinity;
    for (const mem of remembered) {
      const d = distance3(active.pos, mem.pos);
      if (d < bestDist) {
        bestDist = d;
        scoutTarget = mem.pos;
      }
    }
  }

  // 3. Otherwise probe the best unexplored dry landmass cell in mid/long range
  if (!scoutTarget) {
    let bestScore = -Infinity;
    // Side View: the plane's one row of cells.
    const strip = engine.grid.strip;
    const zFirst = strip ? Math.floor(engine.grid.planeZ) : 12;
    const zEnd = strip ? zFirst + 1 : engine.grid.sizeZ - 12;
    for (let z = zFirst; z < zEnd; z += 8) {
      for (let x = 12; x < engine.grid.sizeX - 12; x += 8) {
        if (engine.fog.getCellState(active.teamIndex, x, z) !== FOG_UNEXPLORED) continue;
        const sy = engine.grid.getSurfaceY(x, z);
        if (sy < engine.waterLevel + 1) continue;
        const dist = Math.hypot(x - active.pos.x, z - active.pos.z);
        if (dist < 14) continue;
        // Prefer unexplored islands in mid-range (26..64 voxels) + high ground
        const distScore = 60 - Math.abs(dist - 42);
        const score = distScore + sy * 0.6 + rng() * 12;
        if (score > bestScore) {
          bestScore = score;
          scoutTarget = { x: x + 0.5, y: sy + 1.5, z: strip ? engine.grid.planeZ : z + 0.5 };
        }
      }
    }
  }

  if (!scoutTarget) {
    return null;
  }

  const dx = scoutTarget.x - active.pos.x;
  const dz = scoutTarget.z - active.pos.z;
  const horizDist = Math.hypot(dx, dz);
  const bazDef = WEAPONS.bazooka;

  let bestCand: Candidate | null = null;
  let bestDist = Infinity;

  for (const pitchDeg of [45, 60, 35, 72]) {
    const pitchRad = pitchDeg * DEG_TO_RAD;
    const cosP = Math.max(0.2, Math.cos(pitchRad));
    for (const power of [0.65, 0.85, 0.45, 0.95]) {
      const speed = bazDef.minSpeed + (bazDef.maxSpeed - bazDef.minSpeed) * power;
      const estFlight = clamp(horizDist / (speed * cosP), 0.3, 3.8);
      const compX = scoutTarget.x - 0.5 * engine.wind.x * estFlight * estFlight;
      const compZ = scoutTarget.z - 0.5 * engine.wind.z * estFlight * estFlight;
      const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

      const cand: Candidate = {
        weaponId: 'bazooka',
        targetUnitId: '',
        aimYaw: yaw,
        aimPitch: pitchRad,
        power,
        fuseSeconds: 0,
      };

      const impact = rolloutProjectileImpact(engine, active, cand);
      if (!impact) continue;

      const safety = scoreExplosionImpact(
        engine,
        active,
        impact,
        bazDef.blastRadius,
        bazDef.maxDamage,
        false,
        'bazooka',
        fortBuildings,
      );
      if (safety.selfOrAllyPenalty > 0) continue;

      const d = distance3(impact, scoutTarget);
      if (d < bestDist) {
        bestDist = d;
        bestCand = cand;
      }
    }
  }

  if (!bestCand) {
    return null;
  }

  return {
    weaponId: 'bazooka',
    targetUnitId: null,
    aimYaw: bestCand.aimYaw,
    aimPitch: bestCand.aimPitch,
    power: bestCand.power,
    fuseSeconds: 0,
    skip: false,
  };
}

export function findSafeNearbyCrate(engine: MatchEngine, active: UnitState): { id: string; pos: Vec3 } | null {
  let bestCrate: { id: string; pos: Vec3 } | null = null;
  let bestDist = CRATE_SEARCH_DIST;

  for (const crate of engine.crates) {
    if (crate.parachuting) continue;
    if (engine.fog.enabled && !engine.fog.isPointVisible(active.teamIndex, crate.pos)) {
      continue;
    }
    if (Math.abs(crate.pos.y - active.pos.y) > 2.5) continue;
    const dist = distance3(active.pos, crate.pos);
    if (dist > bestDist) continue;
    if (!isPathSafeForMove(engine, active.pos, crate.pos)) continue;

    bestDist = dist;
    bestCrate = { id: crate.id, pos: { ...crate.pos } };
  }

  return bestCrate;
}
