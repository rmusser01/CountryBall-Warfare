import {
  decodeBase64,
  decodeVoxelsRle,
  encodeBase64,
  encodeVoxelsRle,
} from '../sim/editor/CustomMapFormat';
import { FOG_VISIBLE, FogOfWar } from '../sim/game/FogOfWar';
import type { MatchEngine } from '../sim/game/MatchEngine';
import type {
  ActiveToolState,
  CrateState,
  CritterState,
  DisasterState,
  FireEmberState,
  FortBuildingState,
  FortSlotState,
  FortStateView,
  GasCloudState,
  MineState,
  ProjectileState,
  SimEvent,
  UnitState,
  Vec3,
} from '../sim/game/Types';
import { ROPE_LATCHES } from '../sim/game/Weapons';
import type { FilteredMatchSnapshot, TeamSnapshot } from './Protocol';

function cloneVec3(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function cloneUnit(u: UnitState): UnitState {
  return {
    ...u,
    pos: cloneVec3(u.pos),
    vel: cloneVec3(u.vel),
  };
}

function cloneProjectile(p: ProjectileState): ProjectileState {
  return {
    ...p,
    pos: cloneVec3(p.pos),
    vel: cloneVec3(p.vel),
    ...(p.homingTarget ? { homingTarget: cloneVec3(p.homingTarget) } : {}),
    ...(p.polandTarget ? { polandTarget: cloneVec3(p.polandTarget) } : {}),
    ...(p.stuckVoxel ? { stuckVoxel: cloneVec3(p.stuckVoxel) } : {}),
  };
}

function cloneMine(m: MineState): MineState {
  return {
    ...m,
    pos: cloneVec3(m.pos),
    vel: cloneVec3(m.vel),
  };
}

function cloneCrate(c: CrateState): CrateState {
  return {
    ...c,
    pos: cloneVec3(c.pos),
    vel: cloneVec3(c.vel),
  };
}

function cloneFireEmber(e: FireEmberState, stripUnitIds: boolean): FireEmberState {
  return {
    ...e,
    pos: cloneVec3(e.pos),
    vel: cloneVec3(e.vel),
    burnCooldowns: stripUnitIds ? {} : { ...e.burnCooldowns },
  };
}

function cloneGasCloud(g: GasCloudState, stripUnitIds: boolean): GasCloudState {
  return {
    ...g,
    pos: cloneVec3(g.pos),
    affectedUnitIds: stripUnitIds ? [] : g.affectedUnitIds.slice(),
  };
}

function cloneCritter(c: CritterState): CritterState {
  return {
    ...c,
    pos: cloneVec3(c.pos),
    vel: cloneVec3(c.vel),
    ...(c.targetPos ? { targetPos: cloneVec3(c.targetPos) } : {}),
  };
}

function cloneDisaster(d: DisasterState, stripSecrets: boolean): DisasterState {
  return {
    ...d,
    target: cloneVec3(d.target),
    pos: cloneVec3(d.pos),
    vel: cloneVec3(d.vel),
    meteorTargets: stripSecrets ? [] : d.meteorTargets.map(cloneVec3),
    remainingCap: stripSecrets ? {} : { ...d.remainingCap },
    burnCooldowns: stripSecrets ? {} : { ...d.burnCooldowns },
  };
}

function cloneActiveTool(
  tool: ActiveToolState | null,
  stripUnitIds: boolean,
): ActiveToolState | null {
  if (!tool) return null;
  if (tool.kind === 'blowtorch') {
    return {
      ...tool,
      burnCooldowns: stripUnitIds ? {} : { ...tool.burnCooldowns },
    };
  }
  if (tool.kind === 'rope') return { ...tool, pivots: tool.pivots.map(cloneVec3) };
  return { ...tool };
}

function cloneFortSlot(s: FortSlotState): FortSlotState {
  return {
    ...s,
    neighbors: s.neighbors.slice(),
    connectedTeams: s.connectedTeams.slice(),
  };
}

function cloneFortBuilding(b: FortBuildingState): FortBuildingState {
  return {
    ...b,
    pos: cloneVec3(b.pos),
    bounds: { ...b.bounds },
  };
}

function filterFortState(
  engine: MatchEngine,
  viewerTeamIndex: number,
  fogActive: boolean,
  hideTurnSecrets: boolean,
): FortStateView | null {
  const forts = engine.forts;
  if (forts === null) return null;

  if (!fogActive) {
    return {
      slots: forts.slots.map(cloneFortSlot),
      buildings: forts.buildings.map(cloneFortBuilding),
      fortActionUsedThisTurn: forts.fortActionUsedThisTurn,
      repairCooldownByTeam: forts.repairCooldownByTeam.slice(),
      wonderTurnsLeftByTeam: forts.wonderTurnsLeftByTeam.slice(),
      unlockedTiersByTeam: forts.unlockedTiersByTeam.map((arr) => arr.slice()),
    };
  }

  const visibleBuildings: FortBuildingState[] = [];
  const visibleBuildingById = new Map<string, FortBuildingState>();
  for (const b of forts.buildings) {
    if (b.teamIndex !== viewerTeamIndex && !b.alive) {
      continue;
    }
    if (
      b.teamIndex === viewerTeamIndex ||
      (b.kind === 'wonder' && b.alive && !b.isolated) ||
      engine.fog.isPointVisible(viewerTeamIndex, b.pos)
    ) {
      const cloned = cloneFortBuilding(b);
      visibleBuildings.push(cloned);
      visibleBuildingById.set(b.id, cloned);
    }
  }

  const visibleSlots: FortSlotState[] = [];
  for (const s of forts.slots) {
    const visibleBuilding =
      s.buildingId !== null ? (visibleBuildingById.get(s.buildingId) ?? null) : null;
    const hasVisibleBuilding = visibleBuilding !== null;
    const slotVisible = engine.fog.isPointVisible(viewerTeamIndex, { x: s.x, y: s.y, z: s.z });
    const includeSlot =
      s.ownerTeamIndex === viewerTeamIndex ||
      s.ownerTeamIndex === null ||
      hasVisibleBuilding ||
      slotVisible;
    if (!includeSlot) continue;

    const visibleBuildingTeam = visibleBuilding ? visibleBuilding.teamIndex : null;
    const redactedConnectedTeams = s.connectedTeams.filter(
      (t) => t === viewerTeamIndex || (visibleBuildingTeam !== null && t === visibleBuildingTeam),
    );
    const hideNeutralHazardState =
      !slotVisible && s.ownerTeamIndex === null && !hasVisibleBuilding;

    visibleSlots.push({
      ...s,
      neighbors: s.neighbors.slice(),
      ruinCooldown: hideNeutralHazardState ? 0 : s.ruinCooldown,
      destroyed: hideNeutralHazardState ? false : s.destroyed,
      buildingId: hasVisibleBuilding ? s.buildingId : null,
      connectedTeams: redactedConnectedTeams,
    });
  }

  return {
    slots: visibleSlots,
    buildings: visibleBuildings,
    fortActionUsedThisTurn: hideTurnSecrets ? false : forts.fortActionUsedThisTurn,
    repairCooldownByTeam: forts.repairCooldownByTeam.map((cd, idx) =>
      idx === viewerTeamIndex ? cd : -1,
    ),
    wonderTurnsLeftByTeam: forts.wonderTurnsLeftByTeam.slice(),
    unlockedTiersByTeam: forts.unlockedTiersByTeam.map((tiers, idx) =>
      idx === viewerTeamIndex ? tiers.slice() : [],
    ),
  };
}

function filterEntities<T>(
  items: readonly T[],
  fogActive: boolean,
  predicate: (item: T) => boolean,
  clone: (item: T) => T,
): T[] {
  const out: T[] = [];
  for (const item of items) {
    if (!fogActive || predicate(item)) {
      out.push(clone(item));
    }
  }
  return out;
}

/**
 * Build a Fog-redacted `FilteredMatchSnapshot` for `viewerTeamIndex`.
 * When Fog of War is disabled or `engine.phase === 'MATCH_OVER'`, all entities and stats are revealed.
 */
export function buildTeamSnapshot(
  engine: MatchEngine,
  viewerTeamIndex: number,
): FilteredMatchSnapshot {
  const fogActive = engine.fog.enabled && engine.phase !== 'MATCH_OVER';

  const ownerTeamById = new Map<string, number>();
  for (const unit of engine.units) {
    ownerTeamById.set(unit.id, unit.teamIndex);
  }

  const activeUnit = engine.getActiveUnit();
  const activeUnitHidden =
    fogActive &&
    activeUnit !== null &&
    activeUnit.teamIndex !== viewerTeamIndex &&
    !engine.fog.isUnitVisibleToTeam(viewerTeamIndex, activeUnit);

  const hideTurnSecrets = fogActive && engine.activeTeamIndex !== viewerTeamIndex;
  const hideActiveTool = hideTurnSecrets && (activeUnit === null || activeUnitHidden);

  const teams: TeamSnapshot[] = engine.teams.map((team) => {
    const hidden = fogActive && team.index !== viewerTeamIndex;
    return {
      index: team.index,
      name: team.name,
      color: team.color,
      isCpu: team.isCpu,
      cpuDifficulty: team.cpuDifficulty,
      ammo: hidden ? {} : { ...team.ammo },
      nextUnitCursor: hidden ? null : team.nextUnitCursor,
      totalHp: hidden ? null : engine.getTeamTotalHp(team.index),
      ...(team.gunStep !== undefined ? { gunStep: team.gunStep } : {}),
    };
  });

  return {
    phase: engine.phase,
    roundNumber: engine.roundNumber,
    turnCount: engine.turnCount,
    waterLevel: engine.waterLevel,
    suddenDeathActive: engine.suddenDeathActive,
    wind: {
      x: engine.wind.x,
      z: engine.wind.z,
      strength: engine.wind.strength,
      angle: engine.wind.angle,
    },
    teams,
    units: filterEntities(
      engine.units,
      fogActive,
      (u) => engine.fog.isUnitVisibleToTeam(viewerTeamIndex, u),
      cloneUnit,
    ),
    projectiles: filterEntities(
      engine.projectiles,
      fogActive,
      (p) =>
        (p.ownerTeamIndex !== undefined ? p.ownerTeamIndex : ownerTeamById.get(p.ownerId)) ===
          viewerTeamIndex || engine.fog.isPointVisible(viewerTeamIndex, p.pos),
      cloneProjectile,
    ),
    mines: filterEntities(
      engine.mines,
      fogActive,
      (m) => engine.fog.isPointVisible(viewerTeamIndex, m.pos),
      cloneMine,
    ),
    crates: filterEntities(
      engine.crates,
      fogActive,
      (c) => engine.fog.isPointVisible(viewerTeamIndex, c.pos),
      cloneCrate,
    ),
    fireEmbers: filterEntities(
      engine.fireEmbers,
      fogActive,
      (e) => engine.fog.isPointVisible(viewerTeamIndex, e.pos),
      (e) => cloneFireEmber(e, fogActive),
    ),
    gasClouds: filterEntities(
      engine.gasClouds,
      fogActive,
      (g) => engine.fog.isPointVisible(viewerTeamIndex, g.pos),
      (g) => cloneGasCloud(g, fogActive),
    ),
    critters: filterEntities(
      engine.activeCritters,
      fogActive,
      (c) => c.ownerTeamIndex === viewerTeamIndex || engine.fog.isPointVisible(viewerTeamIndex, c.pos),
      cloneCritter,
    ),
    disasters: filterEntities(
      engine.activeDisasters,
      fogActive,
      (d) =>
        d.ownerTeamIndex === viewerTeamIndex ||
        d.kind === 'earthquake' ||
        d.kind === 'meteor_barrage' ||
        engine.fog.isPointVisible(viewerTeamIndex, d.pos) ||
        engine.fog.isPointVisible(viewerTeamIndex, d.target),
      (d) => cloneDisaster(d, fogActive),
    ),
    forts: filterFortState(engine, viewerTeamIndex, fogActive, hideTurnSecrets),
    activeTeamIndex: engine.activeTeamIndex,
    activeUnitId:
      fogActive &&
      ((activeUnit === null && engine.activeTeamIndex !== viewerTeamIndex) || activeUnitHidden)
        ? null
        : engine.activeUnitId,
    turnTimer: engine.turnTimer,
    retreatTimer: engine.retreatTimer,
    selectedWeapon: hideTurnSecrets ? 'bazooka' : engine.selectedWeapon,
    fuseSeconds: hideTurnSecrets ? 3 : engine.fuseSeconds,
    isCharging: hideTurnSecrets ? false : engine.isCharging,
    chargeRatio: hideTurnSecrets ? 0 : engine.chargeRatio,
    shotgunShotsLeft: hideTurnSecrets ? 2 : engine.shotgunShotsLeft,
    ropeLatchesLeft: hideTurnSecrets ? ROPE_LATCHES : engine.ropeLatchesLeft,
    activeTool: hideActiveTool ? null : cloneActiveTool(engine.activeTool, fogActive),
    jetpackUsedThisTurn: hideTurnSecrets ? false : engine.jetpackUsedThisTurn,
    pogoUsedThisTurn: hideTurnSecrets ? false : engine.pogoUsedThisTurn,
    bridgeUsedThisTurn: hideTurnSecrets ? false : engine.bridgeUsedThisTurn,
    parachuteUsedThisTurn: hideTurnSecrets ? false : engine.parachuteUsedThisTurn,
    parachuteArmed: hideTurnSecrets ? false : engine.parachuteArmed,
    lowGravityUsedThisTurn: hideTurnSecrets ? false : engine.lowGravityUsedThisTurn,
    doubleDamageUsedThisTurn: hideTurnSecrets ? false : engine.doubleDamageUsedThisTurn,
    // Buff auras render on the active unit, so they follow its visibility
    lowGravityActive: hideActiveTool ? false : engine.lowGravityActive,
    damageMultiplier: hideActiveTool ? 1 : engine.damageMultiplier,
    homingTarget: hideTurnSecrets || !engine.homingTarget ? null : cloneVec3(engine.homingTarget),
    radarScan:
      hideTurnSecrets || !engine.radarScan
        ? null
        : {
            origin: cloneVec3(engine.radarScan.origin),
            pings: engine.radarScan.pings.map((p) => ({ ...p })),
          },
    winnerTeamIndex: engine.winnerTeamIndex,
    isDraw: engine.isDraw,
    stats: {
      totalDamageByTeam: engine.stats.totalDamageByTeam.slice(),
      biggestSingleHit: { ...engine.stats.biggestSingleHit },
      drownings: engine.stats.drownings,
      shotsFired: engine.stats.shotsFired,
      cratesCollected: engine.stats.cratesCollected,
    },
  };
}

function isSimEventRevealed(
  engine: MatchEngine,
  unitById: ReadonlyMap<string, UnitState>,
  ev: SimEvent,
  viewerTeam: number,
): boolean {
  switch (ev.type) {
    case 'EXPLOSION':
    case 'SPLASH':
    case 'MINE_TRIGGERED':
    case 'CRATE_COLLECTED':
    case 'BOUNCE':
    case 'JUMP':
    case 'HOLY_CHOIR':
    case 'POLAND_ROCKET_APEX':
    case 'FIRE_SHATTER':
    case 'GAS_RELEASE':
    case 'STICKY_ATTACH':
    case 'CRITTER_HOP':
    case 'CRITTER_WING_DEPLOY':
    case 'CRITTER_LAUNCH':
    case 'BRIDGE_PLACED':
      return engine.fog.isPointVisible(viewerTeam, ev.pos);
    case 'BUFF_ACTIVATED':
      return ev.teamIndex === viewerTeam || engine.fog.isPointVisible(viewerTeam, ev.pos);
    case 'DISASTER_WARNING':
      return ev.ownerTeamIndex === viewerTeam || engine.fog.isPointVisible(viewerTeam, ev.pos);
    case 'OBELISK_SLAM':
    case 'LASER_TICK':
    case 'BOMB_EMBEDDED':
      return engine.fog.isPointVisible(viewerTeam, ev.pos);
    case 'EARTHQUAKE_TICK':
    case 'NUKE_DETONATED':
    case 'FORT_KEEP_DESTROYED':
    case 'FORT_WONDER_TICK':
      return true;
    case 'FORT_DEPOT_RESUPPLY':
      return ev.teamIndex === viewerTeam;
    case 'FORT_BUILDING_BUILT':
    case 'FORT_BUILDING_REPAIRED':
    case 'FORT_BUILDING_DAMAGED':
    case 'FORT_BUILDING_COLLAPSED':
      return ev.teamIndex === viewerTeam || engine.fog.isPointVisible(viewerTeam, ev.pos);
    case 'FORT_TURRET_FIRE':
      return (
        ev.teamIndex === viewerTeam ||
        engine.fog.isPointVisible(viewerTeam, ev.from) ||
        engine.fog.isPointVisible(viewerTeam, ev.targetPos)
      );
    case 'SHOTGUN_TRACE':
    case 'SNIPER_TRACE':
    case 'SMG_TRACE':
      return (
        engine.fog.isPointVisible(viewerTeam, ev.from) ||
        engine.fog.isPointVisible(viewerTeam, ev.to)
      );
    case 'TELEPORT': {
      const u = unitById.get(ev.unitId);
      if (u && u.teamIndex === viewerTeam) return true;
      return (
        engine.fog.isPointVisible(viewerTeam, ev.from) ||
        engine.fog.isPointVisible(viewerTeam, ev.to)
      );
    }
    case 'TOOL_TICK':
    case 'MELEE_STRIKE': {
      const u = unitById.get(ev.unitId);
      if (u && u.teamIndex === viewerTeam) return true;
      return engine.fog.isPointVisible(viewerTeam, ev.pos);
    }
    case 'BAT_SWING':
      return engine.fog.isPointVisible(viewerTeam, ev.pos);
    case 'FIRE_TICK':
    case 'POISON_TICK':
    case 'CHUTE_DEPLOYED':
    case 'UNIT_THAWED': {
      const u = unitById.get(ev.unitId);
      if (u && u.teamIndex === viewerTeam) return true;
      return u
        ? engine.fog.isUnitVisibleToTeam(viewerTeam, u)
        : engine.fog.isPointVisible(viewerTeam, ev.pos);
    }
    case 'UNIT_DAMAGED':
    case 'UNIT_DROWNED':
    case 'SPEECH': {
      const u = unitById.get(ev.unitId);
      if (u && u.teamIndex === viewerTeam) return true;
      return u
        ? engine.fog.isPointVisible(viewerTeam, u.pos)
        : ev.type !== 'SPEECH' && engine.fog.isPointVisible(viewerTeam, ev.pos);
    }
    default:
      return true;
  }
}

/**
 * Filter and redact `SimEvent[]` for `viewerTeamIndex` so hidden enemy coordinates,
 * identities, and unrevealed actions never cross the wire while preserving global lifecycle cues.
 */
export function filterTeamEvents(
  engine: MatchEngine,
  events: readonly SimEvent[],
  viewerTeamIndex: number,
): SimEvent[] {
  if (!engine.fog.enabled || engine.phase === 'MATCH_OVER') {
    return events.slice();
  }

  const unitById = new Map<string, UnitState>();
  for (const unit of engine.units) {
    unitById.set(unit.id, unit);
  }

  const out: SimEvent[] = [];
  for (const ev of events) {
    if (ev.type === 'TURN_STARTED') {
      if (ev.teamIndex !== viewerTeamIndex) {
        const u = unitById.get(ev.unitId);
        if (!u || !engine.fog.isUnitVisibleToTeam(viewerTeamIndex, u)) {
          out.push({ ...ev, unitId: '' });
          continue;
        }
      }
      out.push(ev);
      continue;
    }

    if (ev.type === 'WEAPON_FIRED') {
      const u = unitById.get(ev.unitId);
      const visible =
        (u !== undefined && u.teamIndex === viewerTeamIndex) ||
        (u !== undefined
          ? engine.fog.isUnitVisibleToTeam(viewerTeamIndex, u)
          : engine.fog.isPointVisible(viewerTeamIndex, ev.pos));

      if (ev.weaponId === 'airstrike' || ev.weaponId === 'napalm_strike') {
        out.push(visible ? ev : { ...ev, unitId: '', pos: { x: 0, y: 0, z: 0 } });
      } else if (visible) {
        out.push(ev);
      }
      continue;
    }

    if (isSimEventRevealed(engine, unitById, ev, viewerTeamIndex)) {
      // A backflip names its ball, which may have left sight since it took off.
      if (ev.type === 'JUMP' && ev.flipUnitId !== undefined) {
        const u = unitById.get(ev.flipUnitId);
        if (!u || !engine.fog.isUnitVisibleToTeam(viewerTeamIndex, u)) {
          out.push({ type: 'JUMP', pos: ev.pos });
          continue;
        }
      }
      out.push(ev);
    }
  }

  return out;
}

/**
 * Encode `teamIndex`'s `FogOfWar` grid as RLE + Base64, or `null` when Fog is disabled or index is invalid.
 */
export function encodeFogGridRle(fog: FogOfWar, teamIndex: number): string | null {
  if (!fog.enabled) return null;
  const grid = fog.getGrid(teamIndex);
  if (!grid) return null;
  return encodeBase64(encodeVoxelsRle(grid));
}

/**
 * Decode an RLE + Base64 `FogOfWar` grid with bounds and cell-state validation (`0..2`).
 */
export function decodeFogGridRle(b64: string, expectedLength: number): Uint8Array | null {
  const bytes = decodeBase64(b64);
  if (!bytes) return null;
  const decoded = decodeVoxelsRle(bytes, expectedLength);
  if (!decoded) return null;
  for (let i = 0; i < decoded.length; i++) {
    if (decoded[i] > FOG_VISIBLE) {
      return null;
    }
  }
  return decoded;
}
