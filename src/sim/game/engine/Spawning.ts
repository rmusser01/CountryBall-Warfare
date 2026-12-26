// Where balls stand: at the start of a match, on the practice range, and coming back from the beaten.
import { clamp } from '../../core/math';
import { findSpawnPoints, inlandSpotTiers, standingSpots } from '../../voxel/SpawnValidator';
import { STRIP_SEA_MARGIN } from '../../voxel/StripPlane';
import { rangeSpots } from '../Practice';
import { ballNames, resolveNation } from '../Roster';
import {
  UNIT_COLLISION_RADIUS,
  UNIT_MAX_HP,
  UNIT_START_HP,
  VoxelMaterial,
  fullHp,
  scaleBallSize,
  type CustomSpawnPin,
  type UnitState,
  type Vec3,
} from '../Types';
import type { EngineCore } from './EngineCore';

export function spawnInitialUnits(
  m: EngineCore,
  fortTeamSpawnAnchors?: readonly Vec3[][],
  honorCustomSpawns = true,
): void {
  const interleavedSlots: Array<{ teamIndex: number; nationId: string; slot: number }> = [];
  let maxTeamSize = 0;
  for (const tc of m.config.teams) {
    if (tc.nations.length > maxTeamSize) maxTeamSize = tc.nations.length;
  }

  for (let slot = 0; slot < maxTeamSize; slot++) {
    for (let teamIndex = 0; teamIndex < m.config.teams.length; teamIndex++) {
      const nations = m.config.teams[teamIndex].nations;
      if (slot < nations.length) {
        interleavedSlots.push({ teamIndex, nationId: nations[slot], slot });
      }
    }
  }

  const totalUnits = interleavedSlots.length;
  const assignedPoints: Array<Vec3 | null> = new Array(totalUnits).fill(null);
  const assignedCustomPoints: Vec3[] = [];

  const rawCustomSpawns = honorCustomSpawns ? m.config.customSpawns : undefined;
  if (rawCustomSpawns && rawCustomSpawns.length > 0) {
    const validPins: Array<{ pos: Vec3; teamIndex: number | null }> = [];
    for (const pin of rawCustomSpawns) {
      const pos = validateCustomSpawnPin(m, pin);
      if (pos) {
        validPins.push({ pos, teamIndex: pin.teamIndex });
      }
    }

    const pinUsed = new Uint8Array(validPins.length);

    // Assign team-matched pins first
    for (let i = 0; i < totalUnits; i++) {
      const teamIndex = interleavedSlots[i].teamIndex;
      for (let p = 0; p < validPins.length; p++) {
        if (pinUsed[p] === 0 && validPins[p].teamIndex === teamIndex) {
          pinUsed[p] = 1;
          assignedPoints[i] = validPins[p].pos;
          assignedCustomPoints.push(validPins[p].pos);
          break;
        }
      }
    }

    // Then assign Any-Team pins (teamIndex === null)
    for (let i = 0; i < totalUnits; i++) {
      if (assignedPoints[i] !== null) continue;
      for (let p = 0; p < validPins.length; p++) {
        if (pinUsed[p] === 0 && validPins[p].teamIndex === null) {
          pinUsed[p] = 1;
          assignedPoints[i] = validPins[p].pos;
          assignedCustomPoints.push(validPins[p].pos);
          break;
        }
      }
    }
  }

  const minCustomSpacing = 4;
  const occupiedPoints: Vec3[] = [...assignedCustomPoints];

  if (fortTeamSpawnAnchors && fortTeamSpawnAnchors.length > 0) {
    const anchorCursorByTeam = new Array(m.config.teams.length).fill(0);
    for (let i = 0; i < totalUnits; i++) {
      if (assignedPoints[i] !== null) continue;
      const entry = interleavedSlots[i];
      const anchors = fortTeamSpawnAnchors[entry.teamIndex];
      if (!anchors) continue;

      while (anchorCursorByTeam[entry.teamIndex] < anchors.length) {
        const cand = anchors[anchorCursorByTeam[entry.teamIndex]++];
        let tooClose = false;
        for (const cp of occupiedPoints) {
          if (Math.hypot(cand.x - cp.x, cand.z - cp.z) < 2.2) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          const anchor = { ...cand };
          assignedPoints[i] = anchor;
          occupiedPoints.push(anchor);
          break;
        }
      }
    }
  }

  const useHomelandSpawns =
    m.config.preset === 'country' &&
    m.config.countryMap?.useTeamCountries === true &&
    m.resolvedCountryMap?.layout === 'islands' &&
    m.countryOwnerMask !== null &&
    m.resolvedCountryMap.countries.length === m.teams.length;

  if (useHomelandSpawns && m.countryOwnerMask !== null) {
    for (let t = 0; t < m.teams.length; t++) {
      const teamSlots: number[] = [];
      for (let i = 0; i < totalUnits; i++) {
        if (interleavedSlots[i].teamIndex === t && assignedPoints[i] === null) {
          teamSlots.push(i);
        }
      }
      if (teamSlots.length === 0) continue;

      const requestCount =
        assignedCustomPoints.length > 0 ? teamSlots.length + 8 : teamSlots.length;
      const teamCandidates = findSpawnPoints(
        m.grid,
        requestCount,
        m.waterLevel,
        m.rng,
        { ownerMask: m.countryOwnerMask, requiredOwner: t },
        true,
      );

      let candIdx = 0;
      for (const slotIdx of teamSlots) {
        let picked: Vec3 | null = null;
        while (candIdx < teamCandidates.length) {
          const cand = teamCandidates[candIdx++];
          let tooClose = false;
          for (const cp of assignedCustomPoints) {
            if (Math.hypot(cand.x - cp.x, cand.z - cp.z) < minCustomSpacing) {
              tooClose = true;
              break;
            }
          }
          if (!tooClose) {
            picked = cand;
            break;
          }
        }
        if (picked !== null) {
          assignedPoints[slotIdx] = picked;
          occupiedPoints.push(picked);
        }
      }
    }
  }

  const hasUnassigned = assignedPoints.some((p) => p === null);
  if (hasUnassigned) {
    const requestCount = occupiedPoints.length > 0 ? totalUnits + 8 : totalUnits;
    const autoCandidates = findSpawnPoints(m.grid, requestCount, m.waterLevel, m.rng, undefined, true);

    let candidateIdx = 0;
    for (let i = 0; i < totalUnits; i++) {
      if (assignedPoints[i] !== null) continue;

      let picked: Vec3 | null = null;
      while (candidateIdx < autoCandidates.length) {
        const cand = autoCandidates[candidateIdx++];
        if (isInsideKeepSpawnExclusion(m, Math.floor(cand.x), Math.floor(cand.z))) {
          continue;
        }
        let tooClose = false;
        for (const cp of occupiedPoints) {
          if (Math.hypot(cand.x - cp.x, cand.z - cp.z) < minCustomSpacing) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          picked = cand;
          break;
        }
      }

      assignedPoints[i] = picked ?? fallbackSpawnPoint(m, i);
    }
  }

  const centerX = m.grid.sizeX * 0.5;
  const centerZ = m.grid.sizeZ * 0.5;
  const namesByTeam = m.config.teams.map((team) => ballNames(team.nations, team.ballNames, m.config.customNations ?? {}));

  for (let i = 0; i < totalUnits; i++) {
    const entry = interleavedSlots[i];
    const nation = resolveNation(entry.nationId, m.config.customNations ?? {});
    const sp = assignedPoints[i] ?? fallbackSpawnPoint(m, i);
    const skin = m.config.teams[entry.teamIndex]?.ballSkins?.[entry.slot];
    const pos: Vec3 = {
      x: sp.x,
      y: sp.y + UNIT_COLLISION_RADIUS,
      z: sp.z,
    };
    const facingYaw = Math.atan2(centerX - pos.x, centerZ - pos.z);

    m.units.push({
      id: `t${entry.teamIndex}_u${entry.slot}`,
      teamIndex: entry.teamIndex,
      nationId: nation.id,
      ...(skin && skin !== 'classic' && { skin }),
      name: namesByTeam[entry.teamIndex][entry.slot],
      hp: m.config.startHp ?? UNIT_START_HP,
      maxHp: Math.round(((m.config.startHp ?? UNIT_START_HP) * UNIT_MAX_HP) / UNIT_START_HP),
      alive: true,
      poisoned: false,
      frozen: false,
      pos,
      vel: { x: 0, y: 0, z: 0 },
      yaw: facingYaw,
      aimYaw: facingYaw,
      aimPitch: 0,
      grounded: true,
      settled: true,
      sleepTimer: 0,
      fallStartY: pos.y,
      eyeState: 'idle',
      hurtTimer: 0,
      capsuleRadius: scaleBallSize(nation.capsuleRadius),
      capsuleHeight: scaleBallSize(nation.capsuleHeight),
    });
  }
}

export function validateCustomSpawnPin(m: EngineCore, pin: CustomSpawnPin): Vec3 | null {
  if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y) || !Number.isFinite(pin.z)) {
    return null;
  }
  const gx = Math.floor(pin.x);
  const gy = Math.round(pin.y);
  const gz = Math.floor(pin.z);

  if (gx < 2 || gx > m.grid.sizeX - 3 || gz < 2 || gz > m.grid.sizeZ - 3) {
    return null;
  }
  if (isInsideKeepSpawnExclusion(m, gx, gz)) {
    return null;
  }
  if (gy < m.waterLevel + 0.5 || gy + 3 >= m.grid.sizeY) {
    return null;
  }
  if (!m.grid.isSolid(gx, gy - 1, gz)) {
    return null;
  }
  for (let dy = 0; dy < 3; dy++) {
    if (m.grid.get(gx, gy + dy, gz) !== VoxelMaterial.AIR) {
      return null;
    }
  }

  return { x: gx + 0.5, y: gy, z: m.grid.strip ? m.grid.planeZ : gz + 0.5 };
}

export function isInsideKeepSpawnExclusion(m: EngineCore, gx: number, gz: number): boolean {
  if (!m.fortSystem) return false;
  for (const s of m.fortSystem.getSnapshot().slots) {
    if (!s.isKeep) continue;
    if (Math.max(Math.abs(gx - s.x), Math.abs(gz - s.z)) < 8) {
      return true;
    }
  }
  return false;
}

export function fallbackSpawnPoint(m: EngineCore, index: number): Vec3 {
  if (m.grid.strip) {
    const lo = STRIP_SEA_MARGIN;
    const hi = m.grid.sizeX - STRIP_SEA_MARGIN - 1;
    const x = clamp(Math.floor(m.grid.sizeX * 0.5) + ((index % 9) - 4) * 4, lo, hi);
    const sy = Math.max(Math.ceil(m.waterLevel + 2), m.grid.getSurfaceY(x, m.grid.planeZ));
    return { x: x + 0.5, y: sy + 1, z: m.grid.planeZ };
  }
  const x = clamp(Math.floor(m.grid.sizeX * 0.5) + ((index % 5) - 2) * 4, 8, m.grid.sizeX - 9);
  const z = clamp(Math.floor(m.grid.sizeZ * 0.5) + (Math.floor(index / 5) - 1) * 4, 8, m.grid.sizeZ - 9);
  const sy = Math.max(Math.ceil(m.waterLevel + 2), m.grid.getSurfaceY(x, z));
  return { x: x + 0.5, y: sy + 1, z: z + 0.5 };
}

/** Practice: stands you and the targets at their ranges and remembers where. */
export function layOutRange(m: EngineCore): void {
  const spots = rangeSpots(m.grid, m.waterLevel);
  m.units.forEach((u, i) => {
    if (spots.length >= m.units.length) u.pos = { ...spots[i] };
    m.homeSpots.set(u.id, { ...u.pos });
  });
  const me = m.units[0];
  const target = m.units[2] ?? m.units[1];
  if (me && target) me.yaw = me.aimYaw = Math.atan2(target.pos.x - me.pos.x, target.pos.z - me.pos.z);
}

/** Practice: everyone is made whole and whoever was beaten is put back on the range. */
export function restockPractice(m: EngineCore): void {
  m.waterLevel = m.practiceWater; // drains whatever a nuke flooded
  let spots: Vec3[] | undefined;
  for (const unit of m.units) {
    unit.hp = fullHp(unit);
    unit.pendingDamage = 0;
    unit.poisoned = false;
    unit.frozen = false;
    if (unit.alive) continue;
    const home = m.homeSpots.get(unit.id)!;
    // floorBelow, not the column's top: a rock overhead is not where it stood
    const floor = m.grid.floorBelow(home.x, home.y, home.z);
    let pos: Vec3 = { x: home.x, y: floor + 1, z: home.z };
    if (floor + 1 <= m.waterLevel + 1) {
      // its ground is gone: the nearest place nobody else is standing
      const from = (s: Vec3) => Math.hypot(s.x - home.x, s.z - home.z);
      spots ??= standingSpots(m.grid, m.waterLevel);
      pos = spots
        .filter((s) => m.units.every((u) => !u.alive || Math.hypot(u.pos.x - s.x, u.pos.z - s.z) > 3))
        .sort((a, b) => from(a) - from(b))[0] ?? home;
    }
    putBack(unit, pos);
  }
}

/** A beaten ball stands again, whole, at `pos`. */
export function putBack(unit: UnitState, pos: Vec3): void {
  Object.assign(unit, {
    alive: true,
    hp: fullHp(unit),
    pendingDamage: 0,
    poisoned: false,
    frozen: false,
    pos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    grounded: false,
    settled: false,
    moveState: 'normal',
    eyeState: 'normal',
    shoes: undefined,
    hurtTimer: 0,
    fallStartY: pos.y,
  });
}

/** Gun game: the team's beaten balls return, on dry ground well inland and as far from enemies as there is. */
export function returnBeatenBalls(m: EngineCore, teamIndex: number): void {
  const back = m.units.filter((u) => !u.alive && u.teamIndex === teamIndex);
  if (back.length === 0) return;
  const apart = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
  // one look over the map for the whole team: it is the slow part, on a server shared by every room
  const tiers = inlandSpotTiers(m.grid, m.waterLevel);
  for (const unit of back) {
    const living = m.units.filter((u) => u.alive);
    const enemies = living.filter((u) => u.teamIndex !== teamIndex);
    const room = (s: Vec3) => Math.min(1e6, ...enemies.map((u) => apart(u.pos, s)));
    let best: Vec3 | undefined;
    // far enough apart that one blast takes one ball, else merely not on top of each other
    for (const gap of [10, 3]) {
      for (const tier of tiers) {
        if (best) break;
        let most = -1;
        for (const s of tier) {
          const far = room(s);
          if (far <= most || !living.every((u) => apart(u.pos, s) > gap)) continue;
          if (!m.mines.every((mine) => apart(mine.pos, s) > 5)) continue;
          [best, most] = [s, far];
        }
      }
    }
    putBack(unit, best ?? tiers[tiers.length - 1][0] ?? m.homeSpots.get(unit.id)!);
  }
}
