import { describe, it, expect } from 'vitest';
import {
  scaleBallSize,
  FIXED_DT,
  INITIAL_WATER_LEVEL,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type FortSlotDef,
  type UnitState,
  type WeaponId,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { createRng } from '../../src/sim/voxel/Prng';
import { FogOfWar, FOG_UNEXPLORED, FOG_VISIBLE } from '../../src/sim/game/FogOfWar';
import { SUPER_WEAPONS, createFortsTeamAmmo } from '../../src/sim/game/Weapons';
import { GRAVITY } from '../../src/sim/physics/PhysicsStepper';
import {
  FORT_BUILDING_CAP,
  FORT_BRIDGE_CAP,
  FORT_BUILDING_FOUNDATION_COLLAPSE,
  FORT_BUILDING_STRUCTURE_COLLAPSE,
  FORT_KEEP_FOUNDATION_COLLAPSE,
  FORT_KEEP_HP_COLLAPSE_THRESHOLD,
  FORT_REPAIR_COOLDOWN_ROUNDS,
  FORT_REPAIR_FRACTION,
  FORT_RUIN_COOLDOWN_ROUNDS,
  FORT_SIEGE_DAMAGE_MULT,
  FORT_SUDDEN_DEATH_DEGRADATION,
  FORT_TURRET_TELEGRAPH_SECONDS,
  FORT_WONDER_MIN_BUILDINGS,
  FORT_WONDER_REVEAL_RADIUS,
  FORT_WONDER_ROUNDS,
  FortSystem,
} from '../../src/sim/game/FortSystem';

function makeFlatGrid(sizeX = 128, sizeY = 64, sizeZ = 128, groundTopY = 14): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y <= groundTopY; y++) {
        grid.set(x, y, z, y === groundTopY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeUnit(partial: Partial<UnitState> & { id: string; teamIndex: number }): UnitState {
  const pos = partial.pos ?? { x: 10, y: 15 + UNIT_COLLISION_RADIUS, z: 10 };
  return {
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 150,
    alive: true,
    poisoned: false,
    frozen: false,
    pos,
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: true,
    settled: true,
    sleepTimer: 0,
    fallStartY: pos.y,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: scaleBallSize(1.2),
    capsuleHeight: scaleBallSize(2.4),
    ...partial,
  };
}

/**
 * Clean 2-team test slot graph on a 128x64x128 flat board (groundTopY = 14, slot.y = 15):
 * Team 0: t0_keep (20,15,64) -- t0_s1 (34,15,50), t0_s2 (34,15,78)
 *         t0_s1 -- t0_s3 (48,15,50) -- t0_bh (52,15,64) [bridgeTarget: neutral_0]
 *         t0_s2 -- t0_s4 (48,15,78) -- t0_bh, t0_s2 -- t0_bh2 (34,15,96) [bridgeTarget: neutral_1]
 *         t0_s1 -- t0_s6 (20,15,40), t0_s2 -- t0_s7 (20,15,88) (extra slots for cap tests)
 * Neutral: neutral_0 (64,15,64) -- t0_bh, t1_bh
 *          neutral_1 (64,15,96) -- t0_bh2
 * Team 1: t1_keep (108,15,64) -- t1_s1 (94,15,50), t1_s2 (94,15,78)
 *         t1_s1 -- t1_bh (76,15,64) [bridgeTarget: neutral_0]
 */
function makeStandardSlots(): FortSlotDef[] {
  return [
    { id: 't0_keep', x: 20, y: 15, z: 64, ownerTeamIndex: 0, isKeep: true, neighbors: ['t0_s1', 't0_s2'] },
    { id: 't0_s1', x: 34, y: 15, z: 50, ownerTeamIndex: 0, isKeep: false, neighbors: ['t0_keep', 't0_s3', 't0_s6'] },
    { id: 't0_s2', x: 34, y: 15, z: 78, ownerTeamIndex: 0, isKeep: false, neighbors: ['t0_keep', 't0_s4', 't0_bh2', 't0_s7'] },
    { id: 't0_s3', x: 48, y: 15, z: 50, ownerTeamIndex: 0, isKeep: false, neighbors: ['t0_s1', 't0_bh'] },
    { id: 't0_s4', x: 48, y: 15, z: 78, ownerTeamIndex: 0, isKeep: false, neighbors: ['t0_s2', 't0_bh'] },
    { id: 't0_s6', x: 20, y: 15, z: 40, ownerTeamIndex: 0, isKeep: false, neighbors: ['t0_s1'] },
    { id: 't0_s7', x: 20, y: 15, z: 88, ownerTeamIndex: 0, isKeep: false, neighbors: ['t0_s2'] },
    {
      id: 't0_bh',
      x: 52,
      y: 15,
      z: 64,
      ownerTeamIndex: 0,
      isKeep: false,
      neighbors: ['t0_s3', 't0_s4', 'neutral_0'],
      bridgeTargetSlotId: 'neutral_0',
    },
    {
      id: 't0_bh2',
      x: 48,
      y: 15,
      z: 96,
      ownerTeamIndex: 0,
      isKeep: false,
      neighbors: ['t0_s2', 'neutral_1'],
      bridgeTargetSlotId: 'neutral_1',
    },
    {
      id: 't0_bh3',
      x: 48,
      y: 15,
      z: 32,
      ownerTeamIndex: 0,
      isKeep: false,
      neighbors: ['t0_s3', 'neutral_2'],
      bridgeTargetSlotId: 'neutral_2',
    },
    { id: 'neutral_0', x: 64, y: 15, z: 64, ownerTeamIndex: null, isKeep: false, neighbors: ['t0_bh', 't1_bh'] },
    { id: 'neutral_1', x: 64, y: 15, z: 96, ownerTeamIndex: null, isKeep: false, neighbors: ['t0_bh2'] },
    { id: 'neutral_2', x: 64, y: 15, z: 32, ownerTeamIndex: null, isKeep: false, neighbors: ['t0_bh3'] },
    { id: 't1_keep', x: 108, y: 15, z: 64, ownerTeamIndex: 1, isKeep: true, neighbors: ['t1_s1', 't1_s2'] },
    { id: 't1_s1', x: 94, y: 15, z: 50, ownerTeamIndex: 1, isKeep: false, neighbors: ['t1_keep', 't1_bh'] },
    { id: 't1_s2', x: 94, y: 15, z: 78, ownerTeamIndex: 1, isKeep: false, neighbors: ['t1_keep'] },
    {
      id: 't1_bh',
      x: 76,
      y: 15,
      z: 64,
      ownerTeamIndex: 1,
      isKeep: false,
      neighbors: ['t1_s1', 'neutral_0'],
      bridgeTargetSlotId: 'neutral_0',
    },
  ];
}

describe('FortSystem constants', () => {
  it('matches all design spec constants', () => {
    expect(FORT_BUILDING_CAP).toBe(5);
    expect(FORT_BRIDGE_CAP).toBe(2);
    expect(FORT_RUIN_COOLDOWN_ROUNDS).toBe(2);
    expect(FORT_REPAIR_COOLDOWN_ROUNDS).toBe(3);
    expect(FORT_REPAIR_FRACTION).toBe(0.3);
    expect(FORT_WONDER_ROUNDS).toBe(3);
    expect(FORT_WONDER_MIN_BUILDINGS).toBe(2);
    expect(FORT_WONDER_REVEAL_RADIUS).toBe(10);
    expect(FORT_SUDDEN_DEATH_DEGRADATION).toBe(0.15);
    expect(FORT_BUILDING_FOUNDATION_COLLAPSE).toBe(0.35);
    expect(FORT_BUILDING_STRUCTURE_COLLAPSE).toBe(0.25);
    expect(FORT_KEEP_FOUNDATION_COLLAPSE).toBe(0.2);
    expect(FORT_KEEP_HP_COLLAPSE_THRESHOLD).toBe(0.5);
    expect(FORT_TURRET_TELEGRAPH_SECONDS).toBe(0.35);
    expect(FORT_SIEGE_DAMAGE_MULT).toBe(1.25);
  });
});

describe('FortSystem territory connectivity BFS & isolation', () => {
  it('connects Keep and direct neighbors on init, expands through alive buildings, enforces bridge links, and isolates downstream on collapse', () => {
    const grid = makeFlatGrid();
    const slots = makeStandardSlots();
    const forts = new FortSystem(slots, 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);

    const rng = createRng('bfs-test');
    const ammo0 = createFortsTeamAmmo('crates');

    // Initial state: Keeps exist at 350/350 HP; only direct Keep neighbors are connected
    let snap = forts.getSnapshot();
    const keep0 = snap.buildings.find((b) => b.kind === 'keep' && b.teamIndex === 0)!;
    expect(keep0).toBeDefined();
    expect(keep0.hp).toBe(350);
    expect(keep0.maxHp).toBe(350);
    expect(keep0.isolated).toBe(false);

    const slotById = (id: string) => forts.getSnapshot().slots.find((s) => s.id === id)!;
    expect(slotById('t0_keep').connectedTeams).toEqual([0]);
    expect(slotById('t0_s1').connectedTeams).toEqual([0]);
    expect(slotById('t0_s2').connectedTeams).toEqual([0]);
    expect(slotById('t0_s3').connectedTeams).toEqual([]);
    expect(slotById('t0_bh').connectedTeams).toEqual([]);
    expect(slotById('neutral_0').connectedTeams).toEqual([]);

    // Cannot build on disconnected slot t0_s3 yet
    expect(
      forts.buildOnSlot('t0_s3', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(false);

    // Build on t0_s1 -> unlocks t0_s3 and t0_s6
    const b1 = forts.buildOnSlot('t0_s1', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(b1.ok).toBe(true);
    expect(slotById('t0_s3').connectedTeams).toEqual([0]);
    expect(slotById('t0_s6').connectedTeams).toEqual([0]);
    expect(slotById('t0_bh').connectedTeams).toEqual([]);

    // Next turn: build on t0_s3 -> unlocks t0_bh
    forts.resetTurnAction();
    const b3 = forts.buildOnSlot('t0_s3', 'turret', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(b3.ok).toBe(true);
    expect(slotById('t0_bh').connectedTeams).toEqual([0]);
    expect(slotById('neutral_0').connectedTeams).toEqual([]);

    // Building a non-bridge on bridgehead t0_bh does NOT traverse bridge link to neutral_0
    forts.resetTurnAction();
    const nonBridge = forts.buildOnSlot('t0_bh', 'watchtower', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(nonBridge.ok).toBe(true);
    expect(slotById('neutral_0').connectedTeams).toEqual([]);

    // Collapse the watchtower on t0_bh, tick 2 rounds ruinCooldown, then build an actual 'bridge'
    forts.onExplosion(nonBridge.building!.pos, 6, 300, 'dynamite', grid);
    forts.onRoundStart(grid, false);
    forts.onRoundStart(grid, false);
    forts.resetTurnAction();
    const bridge = forts.buildOnSlot('t0_bh', 'bridge', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(bridge.ok).toBe(true);
    // Bridge connects neutral_0!
    expect(slotById('neutral_0').connectedTeams).toEqual([0]);
    // Team 0 still cannot cross Team 1's unbridged t1_bh link from neutral_0!
    forts.resetTurnAction();
    const neutralDepot = forts.buildOnSlot('neutral_0', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(neutralDepot.ok).toBe(true);
    expect(slotById('t1_bh').connectedTeams).toEqual([]);

    // Now destroy the bridge -> neutral_0 depot becomes isolated: true (remains alive!)
    forts.onExplosion(bridge.building!.pos, 6, 400, 'dynamite', grid);
    snap = forts.getSnapshot();
    const depotState = snap.buildings.find((b) => b.id === neutralDepot.building!.id)!;
    expect(depotState.alive).toBe(true);
    expect(depotState.isolated).toBe(true);
    expect(slotById('neutral_0').connectedTeams).toEqual([]);

    // Also test destroying intermediate building t0_s1 isolates t0_s3 turret
    forts.onExplosion(b1.building!.pos, 6, 400, 'dynamite', grid);
    const turretState = forts.getSnapshot().buildings.find((b) => b.id === b3.building!.id)!;
    expect(turretState.alive).toBe(true);
    expect(turretState.isolated).toBe(true);
  });
});

describe('FortSystem Build/Upgrade/Repair rules, caps, anti-farming, and cooldowns', () => {
  it('enforces 1 free action/turn, 5-building cap, separate 2-bridge cap, and Wonder >= 2 connected building prerequisite + max 1/team', () => {
    const grid = makeFlatGrid();
    const slots = makeStandardSlots();
    // Connect t0_bh3 to t0_s3 cleanly
    slots.find((s) => s.id === 't0_s3')!.neighbors.push('t0_bh3');
    const forts = new FortSystem(slots, 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('caps-test');
    const ammo0 = createFortsTeamAmmo('crates');

    // Wonder rejected before >= 2 other connected non-Keep buildings
    expect(
      forts.buildOnSlot('t0_s1', 'wonder', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(false);

    // Build #1 on t0_s1
    expect(
      forts.buildOnSlot('t0_s1', 'watchtower', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(true);
    // 2nd fort action in same turn rejected
    expect(forts.canUseFortAction()).toBe(false);
    expect(
      forts.buildOnSlot('t0_s2', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(false);

    // Build #2 on t0_s2
    forts.resetTurnAction();
    expect(
      forts.buildOnSlot('t0_s2', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(true);

    // Now >= 2 connected non-Keep buildings exist -> Build #3 Wonder on t0_s3 succeeds!
    forts.resetTurnAction();
    const wonderRes = forts.buildOnSlot('t0_s3', 'wonder', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(wonderRes.ok).toBe(true);
    expect(forts.getSnapshot().wonderTurnsLeftByTeam[0]).toBe(FORT_WONDER_ROUNDS);
    expect(wonderRes.events.some((e) => e.type === 'FORT_BUILDING_BUILT' && e.kind === 'wonder')).toBe(true);
    expect(wonderRes.events.some((e) => e.type === 'FORT_WONDER_TICK' && e.turnsLeft === 3)).toBe(true);

    // Max 1 Wonder per team
    forts.resetTurnAction();
    expect(
      forts.buildOnSlot('t0_s4', 'wonder', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(false);

    // Build #4 on t0_s4, Build #5 on t0_s6 -> hits FORT_BUILDING_CAP = 5
    expect(
      forts.buildOnSlot('t0_s4', 'turret', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(true);
    forts.resetTurnAction();
    expect(
      forts.buildOnSlot('t0_s6', 'bunker', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(true);

    // Build #6 non-bridge rejected by 5-building cap
    forts.resetTurnAction();
    expect(
      forts.buildOnSlot('t0_s7', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(false);

    // Fort Bridge has a SEPARATE cap of 2 (succeeds even when at 5 non-bridge buildings!)
    expect(
      forts.buildOnSlot('t0_bh', 'bridge', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(true);
    forts.resetTurnAction();
    expect(
      forts.buildOnSlot('t0_bh2', 'bridge', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(true);

    // Bridge #3 rejected by FORT_BRIDGE_CAP = 2
    forts.resetTurnAction();
    expect(
      forts.buildOnSlot('t0_bh3', 'bridge', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(false);

    // Bridge on non-bridgehead slot rejected
    expect(
      forts.buildOnSlot('t0_s7', 'bridge', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok,
    ).toBe(false);
  });

  it('grants one-time tier unlock ammo (skipping radar when fog off, random super weapon for Wonder) and blocks rebuild farming', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('unlock-test');
    const ammo0 = createFortsTeamAmmo('crates');

    // 1st Lv.1 Watchtower with fog OFF -> +2 sniper, +1 homing, NO radar
    const wt1 = forts.buildOnSlot('t0_s1', 'watchtower', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', false);
    expect(wt1.ok).toBe(true);
    expect(ammo0.sniper).toBe(2);
    expect(ammo0.homing).toBe(1);
    expect(ammo0.radar).toBe(0);
    expect(forts.getSnapshot().unlockedTiersByTeam[0]).toContain('watchtower:1');

    // Upgrade to Lv.2 -> +2 sniper, +1 homing, +1 falcon, HP scaled cleanly
    forts.resetTurnAction();
    // Damage Lv.1 watchtower by 30 HP first (120 -> 90)
    forts.onVoxelDamage(wt1.building!.pos, 30, 'shotgun', grid);
    const upg = forts.upgradeBuilding(wt1.building!.id, 0, grid, [], INITIAL_WATER_LEVEL, ammo0, false);
    expect(upg.ok).toBe(true);
    expect(upg.building!.level).toBe(2);
    expect(upg.building!.maxHp).toBe(180);
    expect(upg.building!.hp).toBe(150); // 90 + (180 - 120) = 150
    expect(ammo0.sniper).toBe(4);
    expect(ammo0.homing).toBe(2);
    expect(ammo0.falcon).toBe(1);

    // Cannot upgrade again (already Lv.2)
    forts.resetTurnAction();
    expect(forts.upgradeBuilding(wt1.building!.id, 0, grid, [], INITIAL_WATER_LEVEL, ammo0, false).ok).toBe(false);

    // Destroy watchtower, wait 2 ruin rounds, rebuild Lv.1 & Lv.2 -> ZERO extra ammo granted (no farming!)
    forts.onExplosion(wt1.building!.pos, 6, 500, 'dynamite', grid);
    forts.onRoundStart(grid, false);
    forts.onRoundStart(grid, false);
    forts.resetTurnAction();
    const wtRebuild = forts.buildOnSlot('t0_s1', 'watchtower', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(wtRebuild.ok).toBe(true);
    expect(ammo0.sniper).toBe(4);
    expect(ammo0.homing).toBe(2);
    expect(ammo0.radar).toBe(0); // already unlocked watchtower:1

    forts.resetTurnAction();
    expect(forts.upgradeBuilding(wtRebuild.building!.id, 0, grid, [], INITIAL_WATER_LEVEL, ammo0, true).ok).toBe(true);
    expect(ammo0.falcon).toBe(1);

    // Team 1 with fog ON gets +1 radar on first watchtower
    const ammo1 = createFortsTeamAmmo('crates');
    forts.resetTurnAction();
    expect(forts.buildOnSlot('t1_s1', 'watchtower', 1, grid, [], INITIAL_WATER_LEVEL, rng, ammo1, 'crates', true).ok).toBe(true);
    expect(ammo1.radar).toBe(1);

    // Wonder grants +1 seeded super weapon when superWeaponsMode !== 'off'
    forts.resetTurnAction();
    expect(forts.buildOnSlot('t0_s2', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok).toBe(true);
    const totalSupersBefore = SUPER_WEAPONS.reduce((s, id) => s + ammo0[id], 0);
    forts.resetTurnAction();
    expect(forts.buildOnSlot('t0_s3', 'wonder', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok).toBe(true);
    const totalSupersAfter = SUPER_WEAPONS.reduce((s, id) => s + ammo0[id], 0);
    expect(totalSupersAfter).toBe(totalSupersBefore + 1);
  });

  it('enforces 2-round ruinCooldown on both home and neutral slots and 3-round repairCooldown disabled in Sudden Death', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('cooldown-test');
    const ammo0 = createFortsTeamAmmo('crates');

    // Build chain to neutral_0
    forts.buildOnSlot('t0_s1', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    forts.resetTurnAction();
    forts.buildOnSlot('t0_s3', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    forts.resetTurnAction();
    forts.buildOnSlot('t0_bh', 'bridge', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    forts.resetTurnAction();
    const neutralB = forts.buildOnSlot('neutral_0', 'turret', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(neutralB.ok).toBe(true);
    forts.resetTurnAction();
    const homeB = forts.buildOnSlot('t0_s2', 'bunker', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(homeB.ok).toBe(true);

    // Destroy both neutral_0 turret and home t0_s2 bunker cleanly without hitting the bridge
    forts.onVoxelDamage(neutralB.building!.pos, 400, 'dynamite', grid);
    forts.onVoxelDamage(
      { x: homeB.building!.bounds.minX, y: homeB.building!.bounds.minY, z: homeB.building!.bounds.minZ },
      400,
      'dynamite',
      grid,
    );
    expect(forts.getSnapshot().slots.find((s) => s.id === 'neutral_0')!.ruinCooldown).toBe(2);
    expect(forts.getSnapshot().slots.find((s) => s.id === 't0_s2')!.ruinCooldown).toBe(2);

    // Blocked during ruinCooldown
    forts.resetTurnAction();
    expect(forts.buildOnSlot('neutral_0', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok).toBe(false);
    expect(forts.buildOnSlot('t0_s2', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok).toBe(false);

    // Round 1 -> cooldown becomes 1 (still blocked)
    forts.onRoundStart(grid, false);
    expect(forts.getSnapshot().slots.find((s) => s.id === 'neutral_0')!.ruinCooldown).toBe(1);
    expect(forts.getSnapshot().slots.find((s) => s.id === 't0_s2')!.ruinCooldown).toBe(1);
    expect(forts.buildOnSlot('neutral_0', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok).toBe(false);

    // Round 2 -> cooldown becomes 0 -> both home AND neutral slots buildable again!
    forts.onRoundStart(grid, false);
    expect(forts.getSnapshot().slots.find((s) => s.id === 'neutral_0')!.ruinCooldown).toBe(0);
    expect(forts.getSnapshot().slots.find((s) => s.id === 't0_s2')!.ruinCooldown).toBe(0);
    expect(forts.buildOnSlot('neutral_0', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok).toBe(true);

    // Repair Keep: damage Keep & carve a few non-core voxels
    const keep0 = forts.getSnapshot().buildings.find((b) => b.kind === 'keep' && b.teamIndex === 0)!;
    forts.onVoxelDamage({ x: keep0.bounds.maxX, y: keep0.bounds.minY + 2, z: keep0.bounds.maxZ }, 150, 'bazooka', grid);
    grid.set(keep0.bounds.maxX, keep0.bounds.minY + 2, keep0.bounds.maxZ, VoxelMaterial.AIR);
    forts.reconcileTerrain(grid);

    // Sudden Death blocks repair
    forts.resetTurnAction();
    expect(forts.repairBuilding(keep0.id, 0, grid, true).ok).toBe(false);

    // Normal repair succeeds: +30% of 350 = +105 HP, patches missing voxel, sets 3-round cooldown
    const rep = forts.repairBuilding(keep0.id, 0, grid, false);
    expect(rep.ok).toBe(true);
    expect(rep.building!.hp).toBe(200 + Math.round(350 * 0.3));
    expect(grid.get(keep0.bounds.maxX, keep0.bounds.minY + 2, keep0.bounds.maxZ)).toBe(VoxelMaterial.ROCK);
    expect(forts.getSnapshot().repairCooldownByTeam[0]).toBe(3);
    expect(rep.events.some((e) => e.type === 'FORT_BUILDING_REPAIRED' && e.hpRestored === 105)).toBe(true);

    // Next 2 turns still on cooldown; 3rd onTurnStart clears cooldown
    forts.onTurnStart(0, rng, ammo0); // 3 -> 2
    expect(forts.getSnapshot().repairCooldownByTeam[0]).toBe(2);
    expect(forts.repairBuilding(keep0.id, 0, grid, false).ok).toBe(false);

    forts.onTurnStart(0, rng, ammo0); // 2 -> 1
    expect(forts.repairBuilding(keep0.id, 0, grid, false).ok).toBe(false);

    forts.onTurnStart(0, rng, ammo0); // 1 -> 0
    expect(forts.getSnapshot().repairCooldownByTeam[0]).toBe(0);
    expect(forts.repairBuilding(keep0.id, 0, grid, false).ok).toBe(true);
  });
});

describe('FortSystem safe placement, crater destruction, and friendly lift-up', () => {
  it('marks slot.destroyed = true on > 6v crater, blocks enemy units, lifts friendly units cleanly, ignores tunnelers, and rejects blocked headroom', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('place-test');
    const ammo0 = createFortsTeamAmmo('crates');

    // 1. Enemy unit standing on t0_s1 blocks build
    const enemyOnPad = makeUnit({ id: 'e1', teamIndex: 1, pos: { x: 34.5, y: 15 + UNIT_COLLISION_RADIUS, z: 50.5 } });
    const blockedEnemy = forts.buildOnSlot('t0_s1', 'turret', 0, grid, [enemyOnPad], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(blockedEnemy.ok).toBe(false);
    expect(forts.canUseFortAction()).toBe(true);

    // 2. Friendly unit on pad with blocked overhead ceiling -> rejected without mutating grid!
    const friendlyOnPad = makeUnit({ id: 'f1', teamIndex: 0, pos: { x: 34.5, y: 15 + UNIT_COLLISION_RADIUS, z: 50.5 } });
    // Turret Lv.1 height = 5 -> baseY=15, topVoxelY=19, roofSurfaceY=20. Place blocking ceiling at y=20..21
    grid.set(34, 20, 50, VoxelMaterial.ROCK);
    grid.set(34, 21, 50, VoxelMaterial.ROCK);
    const blockedCeiling = forts.buildOnSlot('t0_s1', 'turret', 0, grid, [friendlyOnPad], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(blockedCeiling.ok).toBe(false);
    expect(grid.get(34, 15, 50)).toBe(VoxelMaterial.AIR); // grid was NOT mutated!
    // Clear the ceiling
    grid.set(34, 20, 50, VoxelMaterial.AIR);
    grid.set(34, 21, 50, VoxelMaterial.AIR);

    // 3. Friendly unit on pad lifts onto roof; friendly tunneler strictly below baseY - 1 (y=10) is UNTOUCHED!
    const tunneler = makeUnit({ id: 'f_tun', teamIndex: 0, pos: { x: 34.5, y: 10.5, z: 50.5 } });
    const buildOk = forts.buildOnSlot('t0_s1', 'turret', 0, grid, [friendlyOnPad, tunneler], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(buildOk.ok).toBe(true);
    const expectedRoofSurfaceY = buildOk.building!.bounds.maxY + 1;
    // Lifted cleanly above roof top surface without overlapping solid voxels
    expect(friendlyOnPad.pos.y).toBeGreaterThanOrEqual(expectedRoofSurfaceY + UNIT_COLLISION_RADIUS);
    expect(friendlyOnPad.vel).toEqual({ x: 0, y: 0, z: 0 });
    expect(friendlyOnPad.grounded).toBe(false);
    expect(friendlyOnPad.settled).toBe(false);
    expect(friendlyOnPad.fallStartY).toBe(friendlyOnPad.pos.y);
    // Tunneler was NOT yanked!
    expect(tunneler.pos.y).toBe(10.5);

    // 4. Deep crater (> 6v) on t0_s2 marks slot.destroyed = true and rejects placement
    for (let y = 7; y <= 14; y++) {
      grid.set(34, y, 78, VoxelMaterial.AIR);
    }
    forts.resetTurnAction();
    const cratered = forts.buildOnSlot('t0_s2', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    expect(cratered.ok).toBe(false);
    expect(forts.getSnapshot().slots.find((s) => s.id === 't0_s2')!.destroyed).toBe(true);
  });

  it('uses oriented corridor clearance for diagonal Fort Bridges so off-axis AABB corner units are neither blocked nor lifted', () => {
    const grid = makeFlatGrid(128, 64, 128, 14);
    const diagSlots: FortSlotDef[] = [
      { id: 't0_keep', x: 14, y: 15, z: 14, ownerTeamIndex: 0, isKeep: true, neighbors: ['t0_bh'] },
      {
        id: 't0_bh',
        x: 24,
        y: 15,
        z: 24,
        ownerTeamIndex: 0,
        isKeep: false,
        neighbors: ['t0_keep', 'neutral_diag'],
        bridgeTargetSlotId: 'neutral_diag',
      },
      { id: 'neutral_diag', x: 48, y: 15, z: 48, ownerTeamIndex: null, isKeep: false, neighbors: ['t0_bh'] },
    ];
    const forts = new FortSystem(diagSlots, 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('diag-bridge-clearance');
    const ammo0 = createFortsTeamAmmo('crates');

    // Units in the off-axis corners of the diagonal's axis-aligned AABB [22..48] x [22..48]:
    const offAxisEnemy = makeUnit({ id: 'e_corner', teamIndex: 1, pos: { x: 44.5, y: 15 + UNIT_COLLISION_RADIUS, z: 26.5 } });
    const offAxisAlly = makeUnit({ id: 'f_corner', teamIndex: 0, pos: { x: 26.5, y: 15 + UNIT_COLLISION_RADIUS, z: 44.5 } });

    // On-corridor enemy at midpoint (34.5, 34.5) MUST still block the bridge
    const onCorridorEnemy = makeUnit({ id: 'e_mid', teamIndex: 1, pos: { x: 34.5, y: 15 + UNIT_COLLISION_RADIUS, z: 34.5 } });
    const blockedMid = forts.buildOnSlot(
      't0_bh',
      'bridge',
      0,
      grid,
      [offAxisEnemy, offAxisAlly, onCorridorEnemy],
      INITIAL_WATER_LEVEL,
      rng,
      ammo0,
      'crates',
      true,
    );
    expect(blockedMid.ok).toBe(false);
    expect(blockedMid.reason).toBe('enemy_blocking');

    // With only off-axis corner units + an on-corridor ally: build succeeds, off-axis ally stays untouched, on-corridor ally lifts!
    const onCorridorAlly = makeUnit({ id: 'f_mid', teamIndex: 0, pos: { x: 34.5, y: 15 + UNIT_COLLISION_RADIUS, z: 34.5 } });
    const built = forts.buildOnSlot(
      't0_bh',
      'bridge',
      0,
      grid,
      [offAxisEnemy, offAxisAlly, onCorridorAlly],
      INITIAL_WATER_LEVEL,
      rng,
      ammo0,
      'crates',
      true,
    );
    expect(built.ok).toBe(true);
    expect(offAxisAlly.pos.y).toBe(15 + UNIT_COLLISION_RADIUS); // NOT teleported/lifted!
    expect(onCorridorAlly.pos.y).toBeGreaterThanOrEqual(built.building!.bounds.maxY + 1 + UNIT_COLLISION_RADIUS);
  });
});

describe('FortSystem damage, Keep core protection, and bounded collapse queue', () => {
  it('applies 1.25x siege multiplier, protects Keep core plinth above 50% HP, and collapses Keeps/buildings cleanly without carving y = 0', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('dmg-test');
    const ammo0 = createFortsTeamAmmo('crates');

    // Siege multiplier test on two identical turrets
    const t1 = forts.buildOnSlot('t0_s1', 'turret', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;
    forts.resetTurnAction();
    const t2 = forts.buildOnSlot('t0_s2', 'turret', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;

    forts.onExplosion(t1.pos, 4, 40, 'bazooka', grid); // 1.0x -> 40 dmg -> 110 HP
    forts.onExplosion(t2.pos, 4, 40, 'dynamite', grid); // 1.25x -> 50 dmg -> 100 HP
    expect(forts.getSnapshot().buildings.find((b) => b.id === t1.id)!.hp).toBe(110);
    expect(forts.getSnapshot().buildings.find((b) => b.id === t2.id)!.hp).toBe(100);

    // Normal building collapses when foundationRatio < 0.35 (even while HP > 0)
    for (let y = 15; y <= 16; y++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          // Leave only 4 of 50 foundation voxels (< 35%)
          if (dx === -2 && dz === -2) continue;
          grid.set(34 + dx, y, 50 + dz, VoxelMaterial.AIR);
        }
      }
    }
    const colRes = forts.reconcileTerrain(grid);
    expect(colRes.collapses).toHaveLength(1);
    expect(colRes.collapses[0].buildingId).toBe(t1.id);
    expect(colRes.collapses[0].radius).toBe(4.5);
    expect(colRes.collapses[0].maxDamage).toBe(35);
    expect(colRes.collapses[0].knockback).toBe(22);
    expect(colRes.collapses[0].isKeep).toBe(false);
    expect(colRes.events.some((e) => e.type === 'FORT_BUILDING_COLLAPSED' && e.buildingId === t1.id)).toBe(true);
    // Remaining upper structure voxels cleared to AIR
    expect(grid.get(34, 18, 50)).toBe(VoxelMaterial.AIR);

    // Keep reinforced core plinth protection:
    const keep0 = forts.getSnapshot().buildings.find((b) => b.kind === 'keep' && b.teamIndex === 0)!;
    // Center of Keep plinth (20, 15, 64) is protected while hp = 350 > 175
    expect(forts.isProtectedKeepVoxel(20, 15, 64)).toBe(true);
    expect(forts.isProtectedKeepVoxel(20, 16, 64)).toBe(true);
    // Outer wall outside 7x7 core is NOT protected
    expect(forts.isProtectedKeepVoxel(26, 15, 64)).toBe(false);

    // Carve crater on Keep with protection predicate -> core stays intact!
    grid.carveCrater({ x: 20.5, y: 15.5, z: 64.5 }, 6, (x, y, z) => forts.isProtectedKeepVoxel(x, y, z));
    expect(grid.isSolid(20, 15, 64)).toBe(true);

    // Even if we manually strip > 80% of Keep foundation while HP > 50% (hp = 200 > 175), Keep does NOT collapse yet!
    forts.onExplosion(keep0.pos, 4, 150, 'bazooka', grid); // 350 -> 200 HP (> 175)
    expect(forts.isProtectedKeepVoxel(20, 15, 64)).toBe(true);
    for (let y = 15; y <= 16; y++) {
      for (let dz = -6; dz <= 6; dz++) {
        for (let dx = -6; dx <= 6; dx++) {
          grid.set(20 + dx, y, 64 + dz, VoxelMaterial.AIR);
        }
      }
    }
    const notYet = forts.reconcileTerrain(grid);
    expect(notYet.destroyedKeepTeams).toEqual([]);
    expect(forts.getSnapshot().buildings.find((b) => b.id === keep0.id)!.alive).toBe(true);

    // Drop Keep HP to <= 50% (200 - 30 = 170 <= 175) -> protection drops & Keep collapses immediately!
    const keepFall = forts.onExplosion(keep0.pos, 4, 30, 'bazooka', grid);
    expect(forts.isProtectedKeepVoxel(20, 15, 64)).toBe(false);
    expect(keepFall.destroyedKeepTeams).toEqual([0]);
    expect(keepFall.collapses.some((c) => c.isKeep && c.radius === 7.5 && c.maxDamage === 60 && c.knockback === 34)).toBe(true);
    expect(keepFall.events.some((e) => e.type === 'FORT_KEEP_DESTROYED' && e.teamIndex === 0)).toBe(true);

    // Calling reconcileTerrain again does NOT double-collapse the Keep
    const secondReconcile = forts.reconcileTerrain(grid);
    expect(secondReconcile.collapses).toHaveLength(0);
    expect(secondReconcile.destroyedKeepTeams).toHaveLength(0);

    // Bedrock y = 0 untouched everywhere
    for (let dz = -7; dz <= 7; dz++) {
      for (let dx = -7; dx <= 7; dx++) {
        expect(grid.get(20 + dx, 0, 64 + dz)).toBe(VoxelMaterial.BEDROCK);
      }
    }
  });
});

describe('FortSystem Bunker shelter and Watchtower/Wonder Fog vision', () => {
  it('applies roof-required -35% / -50% Bunker damage reduction and removes it when overhead roof is blasted away or isolated', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('bunker-test');
    const ammo0 = createFortsTeamAmmo('crates');

    const b1 = forts.buildOnSlot('t0_s1', 'bunker', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;
    const unitInside = makeUnit({ id: 'u_in', teamIndex: 0, pos: { x: 34.5, y: 15 + UNIT_COLLISION_RADIUS, z: 50.5 } });
    const unitOutside = makeUnit({ id: 'u_out', teamIndex: 0, pos: { x: 40.5, y: 15 + UNIT_COLLISION_RADIUS, z: 50.5 } });

    expect(forts.getBunkerDamageMultiplier(unitInside, grid)).toBeCloseTo(0.65, 5);
    expect(forts.getBunkerDamageMultiplier(unitOutside, grid)).toBe(1.0);

    // Upgrade to Lv.2 -> 0.50
    forts.resetTurnAction();
    expect(forts.upgradeBuilding(b1.id, 0, grid, [], INITIAL_WATER_LEVEL, ammo0, true).ok).toBe(true);
    expect(forts.getBunkerDamageMultiplier(unitInside, grid)).toBeCloseTo(0.5, 5);

    // Blast roof voxels directly above unitInside (34, 18..20, 50) -> bonus removed!
    grid.set(34, 18, 50, VoxelMaterial.AIR);
    grid.set(34, 19, 50, VoxelMaterial.AIR);
    grid.set(34, 20, 50, VoxelMaterial.AIR);
    expect(forts.getBunkerDamageMultiplier(unitInside, grid)).toBe(1.0);

    // Restore roof and verify isolated bunker gives 1.0
    grid.set(34, 18, 50, VoxelMaterial.ROCK);
    expect(forts.getBunkerDamageMultiplier(unitInside, grid)).toBeCloseTo(0.5, 5);
    // Build a second bunker on t0_s3, then collapse t0_s1 to isolate t0_s3
    forts.resetTurnAction();
    const b3 = forts.buildOnSlot('t0_s3', 'bunker', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;
    const unitInB3 = makeUnit({ id: 'u_b3', teamIndex: 0, pos: { x: 48.5, y: 15 + UNIT_COLLISION_RADIUS, z: 50.5 } });
    expect(forts.getBunkerDamageMultiplier(unitInB3, grid)).toBeCloseTo(0.65, 5);
    forts.onExplosion(b1.pos, 6, 500, 'dynamite', grid);
    expect(forts.getSnapshot().buildings.find((b) => b.id === b3.id)!.isolated).toBe(true);
    expect(forts.getBunkerDamageMultiplier(unitInB3, grid)).toBe(1.0);
  });

  it('produces scaled Watchtower vision (Lv.1 & Lv.2 + elevation) and global 10v Wonder reveal in FogOfWar', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('vision-test');
    const ammo0 = createFortsTeamAmmo('crates');

    const wt = forts.buildOnSlot('t0_s1', 'watchtower', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;
    forts.resetTurnAction();
    forts.buildOnSlot('t0_s2', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    forts.resetTurnAction();
    const wonder = forts.buildOnSlot('t0_s3', 'wonder', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;

    // Small/Medium/Large base vision scaling check
    for (const baseR of [20, 30, 39]) {
      const fog = new FogOfWar(2, true, baseR);
      const groundUnit = makeUnit({ id: 'g', teamIndex: 0, pos: { x: 34.5, y: 15 + UNIT_COLLISION_RADIUS, z: 50.5 } });
      const groundR = fog.getEffectiveUnitVisionRadius(groundUnit, INITIAL_WATER_LEVEL);
      const sources = forts.getExtraVisionSources(baseR, INITIAL_WATER_LEVEL);
      const wtSrc = sources.find((s) => s.teamIndex === 0)!;
      const wonderSrc = sources.find((s) => s.teamIndex === null)!;

      expect(wtSrc.radius).toBeGreaterThan(groundR);
      expect(wtSrc.radius).toBeGreaterThanOrEqual(Math.max(26, Math.round(baseR * 1.15)));
      expect(wonderSrc.radius).toBe(FORT_WONDER_REVEAL_RADIUS);
      expect(wonderSrc.teamIndex).toBeNull();
    }

    // Upgrade Watchtower to Lv.2 -> larger radius (>= max(36, round(base * 1.45)))
    const lv1Radius = forts.getExtraVisionSources(30, INITIAL_WATER_LEVEL).find((s) => s.teamIndex === 0)!.radius;
    forts.resetTurnAction();
    forts.upgradeBuilding(wt.id, 0, grid, [], INITIAL_WATER_LEVEL, ammo0, true);
    const lv2Radius = forts.getExtraVisionSources(30, INITIAL_WATER_LEVEL).find((s) => s.teamIndex === 0)!.radius;
    expect(lv2Radius).toBeGreaterThan(lv1Radius);
    expect(lv2Radius).toBeGreaterThanOrEqual(Math.max(36, Math.round(30 * 1.45)));

    // Integrate with FogOfWar.update: Team 1 (far away) sees Team 0's Wonder globally!
    const fog = new FogOfWar(2, true, 16);
    const u0 = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 20, y: 16.2, z: 64 } });
    const u1 = makeUnit({ id: 'u1', teamIndex: 1, pos: { x: 108, y: 16.2, z: 64 } });
    const extra = forts.getExtraVisionSources(fog.baseVisionRadius, INITIAL_WATER_LEVEL);
    fog.update([u0, u1], [], INITIAL_WATER_LEVEL, FIXED_DT, [], extra);

    expect(fog.getCellState(1, wonder.pos.x, wonder.pos.z)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(1, wt.pos.x, wt.pos.z)).toBe(FOG_UNEXPLORED);
  });
});

describe('FortSystem Turret overwatch state machine', () => {
  it('runs ready -> telegraphing (0.35s, FORT_TURRET_FIRE) -> done with accurate ballistic shell, and obeys Fog, range, LOS, skip, and FF guards', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('turret-test');
    const ammo1 = createFortsTeamAmmo('crates');

    // Team 1 builds a turret on t1_s1 (94, 15, 50)
    const turret = forts.buildOnSlot('t1_s1', 'turret', 1, grid, [], INITIAL_WATER_LEVEL, rng, ammo1, 'crates', true).building!;
    const fog = new FogOfWar(2, true, 24);
    const enemySpotter = makeUnit({ id: 'e_spot', teamIndex: 1, pos: { x: 86, y: 16.2, z: 50 } });
    const actingTeam0 = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 74, y: 16.2, z: 50 } }); // 20v away (< 32v)
    fog.update([enemySpotter, actingTeam0], [], INITIAL_WATER_LEVEL, FIXED_DT);

    // 1. Skipped turn -> immediately done, no shot
    forts.resetTurnOverwatch();
    const skipped = forts.stepOverwatch(FIXED_DT, 0, actingTeam0, true, grid, [enemySpotter, actingTeam0], fog);
    expect(skipped.active).toBe(false);
    expect(skipped.firedShell).toBeNull();
    expect(skipped.events).toHaveLength(0);

    // 2. Fog-hidden target -> no shot
    const darkFog = new FogOfWar(2, true, 10);
    const farSpotter = makeUnit({ id: 'e_far', teamIndex: 1, pos: { x: 118, y: 16.2, z: 118 } });
    darkFog.update([farSpotter, actingTeam0], [], INITIAL_WATER_LEVEL, FIXED_DT);
    forts.resetTurnOverwatch();
    const fogBlocked = forts.stepOverwatch(FIXED_DT, 0, actingTeam0, false, grid, [farSpotter, actingTeam0], darkFog);
    expect(fogBlocked.active).toBe(false);
    expect(fogBlocked.firedShell).toBeNull();

    // 3. Friendly-fire guard: friendly unit within blastRadius + 2 (4.6v) of target -> no shot
    const closeFriendly = makeUnit({ id: 'e_ff', teamIndex: 1, pos: { x: 76, y: 16.2, z: 50 } });
    forts.resetTurnOverwatch();
    const ffBlocked = forts.stepOverwatch(FIXED_DT, 0, actingTeam0, false, grid, [closeFriendly, actingTeam0], fog);
    expect(ffBlocked.active).toBe(false);
    expect(ffBlocked.firedShell).toBeNull();

    // 4. Occluded LOS wall between turret (94, 50) and target (74, 50) -> no shot
    for (let y = 15; y <= 28; y++) {
      for (let z = 46; z <= 54; z++) {
        grid.set(84, y, z, VoxelMaterial.ROCK);
        grid.set(85, y, z, VoxelMaterial.ROCK);
      }
    }
    forts.resetTurnOverwatch();
    const wallBlocked = forts.stepOverwatch(FIXED_DT, 0, actingTeam0, false, grid, [enemySpotter, actingTeam0], fog);
    expect(wallBlocked.active).toBe(false);
    expect(wallBlocked.firedShell).toBeNull();

    // Remove the wall -> clear shot!
    for (let y = 15; y <= 28; y++) {
      for (let z = 46; z <= 54; z++) {
        grid.set(84, y, z, VoxelMaterial.AIR);
        grid.set(85, y, z, VoxelMaterial.AIR);
      }
    }

    // 5. Full valid overwatch cycle: ready -> telegraphing (0.35s) -> done with shell
    forts.resetTurnOverwatch();
    const startStep = forts.stepOverwatch(FIXED_DT, 0, actingTeam0, false, grid, [enemySpotter, actingTeam0], fog);
    expect(startStep.active).toBe(true);
    expect(startStep.firedShell).toBeNull();
    expect(startStep.focusPoint).not.toBeNull();
    expect(forts.getFocusPoint()).not.toBeNull();
    expect(startStep.events).toHaveLength(1);
    expect(startStep.events[0].type).toBe('FORT_TURRET_FIRE');

    // Mid-telegraph
    const midStep = forts.stepOverwatch(0.2, 0, actingTeam0, false, grid, [enemySpotter, actingTeam0], fog);
    expect(midStep.active).toBe(true);
    expect(midStep.firedShell).toBeNull();
    expect(forts.getFocusPoint()).not.toBeNull();

    // Complete telegraph (0.2 + 0.2 >= 0.35) -> fires shell
    const fireStep = forts.stepOverwatch(0.2, 0, actingTeam0, false, grid, [enemySpotter, actingTeam0], fog);
    expect(fireStep.active).toBe(false);
    expect(fireStep.firedShell).not.toBeNull();
    expect(forts.getFocusPoint()).toBeNull();

    const shell = fireStep.firedShell!;
    expect(shell.ownerTeamIndex).toBe(1);
    expect(shell.buildingId).toBe(turret.id);
    expect(shell.maxDamage).toBe(20);
    expect(shell.blastRadius).toBeCloseTo(2.6, 5);

    // Ballistic accuracy check: integrating shell.vel under GRAVITY arrives at actingTeam0.pos!
    const flightT = (actingTeam0.pos.x - shell.origin.x) / shell.vel.x;
    expect(flightT).toBeGreaterThan(0.1);
    const landY = shell.origin.y + shell.vel.y * flightT - 0.5 * GRAVITY * flightT * flightT;
    const landZ = shell.origin.z + shell.vel.z * flightT;
    expect(landY).toBeCloseTo(actingTeam0.pos.y, 2);
    expect(landZ).toBeCloseTo(actingTeam0.pos.z, 2);

    // Subsequent step in same turn stays done (single-shot per turn)
    const afterStep = forts.stepOverwatch(FIXED_DT, 0, actingTeam0, false, grid, [enemySpotter, actingTeam0], fog);
    expect(afterStep.active).toBe(false);
    expect(afterStep.firedShell).toBeNull();
  });
});

describe('FortSystem Depot resupply, Sudden Death degradation, and Wonder victory ordering', () => {
  it('resupplies deterministically from connected Depots (1 Lv.1 / 2 Lv.2) and skips isolated Depots', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('depot-resupply');
    const ammo0 = createFortsTeamAmmo('crates');

    const depot = forts.buildOnSlot('t0_s1', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;
    const lv1Pool = new Set<WeaponId>(['cluster', 'dynamite', 'molotov', 'mustard_gas', 'ram', 'bison']);
    const lv2Pool = new Set<WeaponId>([...lv1Pool, 'banana', 'holy_grenade', 'hussar']);

    const turn1 = forts.onTurnStart(0, rng, ammo0);
    const res1 = turn1.events.find((e) => e.type === 'FORT_DEPOT_RESUPPLY');
    expect(res1).toBeDefined();
    if (res1 && res1.type === 'FORT_DEPOT_RESUPPLY') {
      expect(res1.weaponIds).toHaveLength(1);
      expect(lv1Pool.has(res1.weaponIds[0])).toBe(true);
    }

    // Upgrade to Lv.2 -> +2 weapons per turn from Lv.2 pool
    forts.upgradeBuilding(depot.id, 0, grid, [], INITIAL_WATER_LEVEL, ammo0, true);
    const turn2 = forts.onTurnStart(0, rng, ammo0);
    const res2 = turn2.events.find((e) => e.type === 'FORT_DEPOT_RESUPPLY');
    expect(res2).toBeDefined();
    if (res2 && res2.type === 'FORT_DEPOT_RESUPPLY') {
      expect(res2.weaponIds).toHaveLength(2);
      for (const wid of res2.weaponIds) {
        expect(lv2Pool.has(wid)).toBe(true);
      }
    }

    // Build a second depot on t0_s3, then collapse t0_s1 so t0_s3 becomes isolated -> NO resupply and 0 ammo granted!
    const isolatedDepot = forts.buildOnSlot('t0_s3', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;
    forts.onVoxelDamage(depot.pos, 400, 'dynamite', grid);
    expect(forts.getSnapshot().buildings.find((b) => b.id === isolatedDepot.id)!.isolated).toBe(true);
    const ammoBeforeIso = { ...ammo0 };
    const isoTurn = forts.onTurnStart(0, rng, ammo0);
    expect(isoTurn.events.filter((e) => e.type === 'FORT_DEPOT_RESUPPLY')).toHaveLength(0);
    expect(ammo0).toEqual(ammoBeforeIso);
  });

  it('ticks connected Wonder 3 -> 2 -> 1 -> 0 to win, pauses when isolated, and runs Sudden Death -15% before Wonder tick so a collapsing Wonder never wins', () => {
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('wonder-test');
    const ammo0 = createFortsTeamAmmo('crates');

    const d1 = forts.buildOnSlot('t0_s1', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;
    forts.resetTurnAction();
    forts.buildOnSlot('t0_s2', 'turret', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true);
    forts.resetTurnAction();
    const wonder = forts.buildOnSlot('t0_s3', 'wonder', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).building!;

    expect(forts.getSnapshot().wonderTurnsLeftByTeam[0]).toBe(3);

    // Turn 1 -> 2
    const t1 = forts.onTurnStart(0, rng, ammo0);
    expect(t1.wonderWinnerTeamIndex).toBeNull();
    expect(forts.getSnapshot().wonderTurnsLeftByTeam[0]).toBe(2);
    expect(t1.events.some((e) => e.type === 'FORT_WONDER_TICK' && e.turnsLeft === 2)).toBe(true);

    // Isolate Wonder by collapsing t0_s1 -> countdown pauses at 2!
    forts.onExplosion(d1.pos, 6, 400, 'dynamite', grid);
    expect(forts.getSnapshot().buildings.find((b) => b.id === wonder.id)!.isolated).toBe(true);
    const pausedTurn = forts.onTurnStart(0, rng, ammo0);
    expect(pausedTurn.wonderWinnerTeamIndex).toBeNull();
    expect(forts.getSnapshot().wonderTurnsLeftByTeam[0]).toBe(2);

    // Reconnect t0_s1 after 2 ruin rounds
    forts.onRoundStart(grid, false);
    forts.onRoundStart(grid, false);
    forts.resetTurnAction();
    expect(forts.buildOnSlot('t0_s1', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'crates', true).ok).toBe(true);
    expect(forts.getSnapshot().buildings.find((b) => b.id === wonder.id)!.isolated).toBe(false);

    // Turn 2 -> 1
    const t2 = forts.onTurnStart(0, rng, ammo0);
    expect(t2.wonderWinnerTeamIndex).toBeNull();
    expect(forts.getSnapshot().wonderTurnsLeftByTeam[0]).toBe(1);

    // Case A: Sudden Death deals 15% of 280 (= 42 dmg); if Wonder only has 30 HP left, onRoundStart collapses it BEFORE onTurnStart!
    const curWonderHp = forts.getSnapshot().buildings.find((b) => b.id === wonder.id)!.hp;
    forts.onVoxelDamage(wonder.pos, curWonderHp - 30, 'bazooka', grid);
    expect(forts.getSnapshot().buildings.find((b) => b.id === wonder.id)!.hp).toBe(30);

    const sdRound = forts.onRoundStart(grid, true);
    expect(sdRound.collapses.some((c) => c.buildingId === wonder.id)).toBe(true);
    expect(forts.getSnapshot().wonderTurnsLeftByTeam[0]).toBeNull();

    // Subsequent onTurnStart must NOT award Wonder victory!
    const postCollapseTurn = forts.onTurnStart(0, rng, ammo0);
    expect(postCollapseTurn.wonderWinnerTeamIndex).toBeNull();

    // Case B: Fresh Wonder ticks 3 -> 2 -> 1 -> 0 cleanly and returns wonderWinnerTeamIndex = 0
    const grid2 = makeFlatGrid();
    const forts2 = new FortSystem(makeStandardSlots(), 2);
    forts2.initializeKeeps(grid2, INITIAL_WATER_LEVEL);
    const ammoA = createFortsTeamAmmo('crates');
    forts2.buildOnSlot('t0_s1', 'depot', 0, grid2, [], INITIAL_WATER_LEVEL, rng, ammoA, 'crates', true);
    forts2.resetTurnAction();
    forts2.buildOnSlot('t0_s2', 'turret', 0, grid2, [], INITIAL_WATER_LEVEL, rng, ammoA, 'crates', true);
    forts2.resetTurnAction();
    forts2.buildOnSlot('t0_s3', 'wonder', 0, grid2, [], INITIAL_WATER_LEVEL, rng, ammoA, 'crates', true);

    expect(forts2.onTurnStart(0, rng, ammoA).wonderWinnerTeamIndex).toBeNull(); // 2
    expect(forts2.onTurnStart(0, rng, ammoA).wonderWinnerTeamIndex).toBeNull(); // 1
    const winTurn = forts2.onTurnStart(0, rng, ammoA); // 0 -> WIN!
    expect(winTurn.wonderWinnerTeamIndex).toBe(0);
    expect(winTurn.events.some((e) => e.type === 'FORT_WONDER_TICK' && e.turnsLeft === 0)).toBe(true);
  });

  it('collapses buildings when structureRatio < 0.25, caps bounded collapse queue at 16, and guards turret FF against friendly buildings and Lv.2 range', () => {
    // 1. Structure collapse (< 25% structure while HP > 0 and foundation intact)
    const grid = makeFlatGrid();
    const forts = new FortSystem(makeStandardSlots(), 2);
    forts.initializeKeeps(grid, INITIAL_WATER_LEVEL);
    const rng = createRng('edge-cases');
    const ammo0 = createFortsTeamAmmo('crates');

    // Wonder with superWeaponsMode = 'off' grants 0 super weapons
    forts.buildOnSlot('t0_s1', 'watchtower', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'off', true);
    forts.resetTurnAction();
    forts.buildOnSlot('t0_s2', 'depot', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'off', true);
    forts.resetTurnAction();
    forts.buildOnSlot('t0_s3', 'wonder', 0, grid, [], INITIAL_WATER_LEVEL, rng, ammo0, 'off', true);
    expect(SUPER_WEAPONS.reduce((s, id) => s + ammo0[id], 0)).toBe(0);

    // 1. Structure collapse (< 25% structure while HP > 0 and foundationRatio >= 0.35 intact!)
    // Watchtower Lv.1 has 50 foundation voxels (dy = 0..1) and 153 total structure voxels.
    // Carve everything above foundation (dy >= 2) plus 10 foundation voxels -> 40/50 foundation (0.80 >= 0.35)
    // and 40/153 structure (0.261 >= 0.25) -> still standing!
    const wt = forts.view.buildings.find((b) => b.kind === 'watchtower')!;
    for (let y = wt.bounds.minY + 2; y <= wt.bounds.maxY; y++) {
      for (let z = wt.bounds.minZ; z <= wt.bounds.maxZ; z++) {
        for (let x = wt.bounds.minX; x <= wt.bounds.maxX; x++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }
    // Carve 10 foundation voxels from dy = 1 (z = minZ and minZ + 1, 5 voxels each)
    for (let dz = 0; dz < 2; dz++) {
      for (let x = wt.bounds.minX; x <= wt.bounds.maxX; x++) {
        grid.set(x, wt.bounds.minY + 1, wt.bounds.minZ + dz, VoxelMaterial.AIR);
      }
    }
    const stillStanding = forts.reconcileTerrain(grid);
    expect(stillStanding.collapses).toHaveLength(0);
    const wtMid = forts.getBuilding(wt.id)!;
    expect(wtMid.alive).toBe(true);
    expect(wtMid.foundationRatio).toBeCloseTo(40 / 50, 5);
    expect(wtMid.structureRatio).toBeGreaterThanOrEqual(FORT_BUILDING_STRUCTURE_COLLAPSE);

    // Carve 5 more foundation voxels -> 35/50 foundation (0.70 >= 0.35!) and 35/153 structure (0.2288 < 0.25) -> collapses strictly via structureRatio!
    for (let x = wt.bounds.minX; x <= wt.bounds.maxX; x++) {
      grid.set(x, wt.bounds.minY + 1, wt.bounds.minZ + 2, VoxelMaterial.AIR);
    }
    const structCollapse = forts.reconcileTerrain(grid);
    expect(structCollapse.collapses.some((c) => c.buildingId === wt.id)).toBe(true);

    // 2. Bounded collapse queue caps a single reconcile pass at EXACTLY 16, with remaining 2 on next pass (18 total = 3 teams x (1 Keep + 5 depots))
    const bigGrid = makeFlatGrid(192, 48, 192, 14);
    const multiTeamSlots: FortSlotDef[] = [];
    for (let t = 0; t < 3; t++) {
      const baseZ = 20 + t * 56;
      const keepId = `t${t}_keep`;
      const keepNeighbors: string[] = [];
      for (let i = 0; i < 5; i++) {
        const sid = `t${t}_s${i}`;
        keepNeighbors.push(sid);
        multiTeamSlots.push({
          id: sid,
          x: 20 + i * 24,
          y: 15,
          z: baseZ + 22,
          ownerTeamIndex: t,
          isKeep: false,
          neighbors: [keepId],
        });
      }
      multiTeamSlots.push({
        id: keepId,
        x: 68,
        y: 15,
        z: baseZ,
        ownerTeamIndex: t,
        isKeep: true,
        neighbors: keepNeighbors,
      });
    }
    const manyForts = new FortSystem(multiTeamSlots, 3);
    manyForts.initializeKeeps(bigGrid, INITIAL_WATER_LEVEL);
    for (let t = 0; t < 3; t++) {
      const teamAmmo = createFortsTeamAmmo('crates');
      for (let i = 0; i < 5; i++) {
        manyForts.resetTurnAction();
        expect(
          manyForts.buildOnSlot(`t${t}_s${i}`, 'depot', t, bigGrid, [], INITIAL_WATER_LEVEL, rng, teamAmmo, 'crates', true).ok,
        ).toBe(true);
      }
    }
    // 18 alive structures total (3 Keeps + 15 Depots) -> blast kills all 18 HP
    const pass1 = manyForts.onExplosion({ x: 90, y: 15, z: 90 }, 200, 1000, 'bomb_500kg', bigGrid);
    expect(pass1.collapses).toHaveLength(16);
    // Follow-up reconcileTerrain processes the remaining 2 structures with zero double-collapses
    const pass2 = manyForts.reconcileTerrain(bigGrid);
    expect(pass2.collapses).toHaveLength(2);
    const allCollapsedIds = new Set([...pass1.collapses, ...pass2.collapses].map((c) => c.buildingId));
    expect(allCollapsedIds.size).toBe(18);
    expect(manyForts.reconcileTerrain(bigGrid).collapses).toHaveLength(0);

    // 3. Lv.2 Turret range (42v vs 32v) + friendly-building FF guard + isolated turret/depot pause
    const grid3 = makeFlatGrid();
    const forts3 = new FortSystem(makeStandardSlots(), 2);
    forts3.initializeKeeps(grid3, INITIAL_WATER_LEVEL);
    const ammo1 = createFortsTeamAmmo('crates');
    const turret = forts3.buildOnSlot('t1_s1', 'turret', 1, grid3, [], INITIAL_WATER_LEVEL, rng, ammo1, 'crates', true).building!;

    // Target 36v away from turret (94, 50) -> out of Lv.1 range (32v), inside Lv.2 range (42v)
    const farTarget = makeUnit({ id: 'u_far', teamIndex: 0, pos: { x: 58.5, y: 16.2, z: 50.5 } });
    const fullFog = new FogOfWar(2, false, 30);
    forts3.resetTurnOverwatch();
    expect(forts3.stepOverwatch(FIXED_DT, 0, farTarget, false, grid3, [farTarget], fullFog).active).toBe(false);

    // Upgrade turret to Lv.2 -> now 36v IS in range and fires 30-dmg R=3.2 shell!
    forts3.resetTurnAction();
    expect(forts3.upgradeBuilding(turret.id, 1, grid3, [], INITIAL_WATER_LEVEL, ammo1, false).ok).toBe(true);
    forts3.resetTurnOverwatch();
    const lv2Start = forts3.stepOverwatch(FIXED_DT, 0, farTarget, false, grid3, [farTarget], fullFog);
    expect(lv2Start.active).toBe(true);
    const lv2Fire = forts3.stepOverwatch(0.4, 0, farTarget, false, grid3, [farTarget], fullFog);
    expect(lv2Fire.firedShell!.maxDamage).toBe(30);
    expect(lv2Fire.firedShell!.blastRadius).toBeCloseTo(3.2, 5);

    // Friendly building within blastRadius + 2 (5.2v) of target blocks turret FF!
    const nearFriendlyKeepTarget = makeUnit({ id: 'u_near_b', teamIndex: 0, pos: { x: 99, y: 16.2, z: 64 } });
    forts3.resetTurnOverwatch();
    expect(
      forts3.stepOverwatch(FIXED_DT, 0, nearFriendlyKeepTarget, false, grid3, [nearFriendlyKeepTarget], fullFog).active,
    ).toBe(false);
  });
});
