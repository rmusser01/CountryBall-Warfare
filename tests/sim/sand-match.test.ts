import { describe, it, expect } from 'vitest';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS as R,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type UnitState,
} from '../../src/sim/game/Types';
import { effectiveHp } from '../../src/sim/physics/Damage';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const M = VoxelMaterial;
const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const config = (more: Partial<MatchConfig> = {}): MatchConfig => ({
  seed: 'sand',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  mapSize: 'small',
  turnSeconds: 45,
  suddenDeathRound: 0,
  suddenDeathOneHp: false,
  crateIntervalTurns: 0,
  fogOfWar: false,
  teams: [
    { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
    { name: 'Blue', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany'] },
  ],
  ...more,
});
const FLOOR = 20; // the first free block above the ground

function arena(side = false, more: Partial<MatchConfig> = {}) {
  const grid = side ? new VoxelGrid(192, 64, 8, { strip: true }) : new VoxelGrid(96, 64, 96);
  for (let y = 0; y < FLOOR; y++) for (let z = 0; z < (side ? 1 : 96); z++) for (let x = 0; x < grid.sizeX; x++) grid.set(x, y, z, y === 0 ? M.BEDROCK : M.ROCK);
  const engine = new MatchEngine(config({ ...(side ? { gameMode: 'side' } : {}), ...more }), grid);
  while (engine.phase !== 'ACTING') engine.step(IDLE, FIXED_DT);
  const z = side ? 4 : 48;
  const place = (u: UnitState, x: number) => {
    u.pos = { x, y: FLOOR + R, z };
    u.vel = { x: 0, y: 0, z: 0 };
    u.fallStartY = u.pos.y;
  };
  const active = engine.getActiveUnit()!;
  const other = engine.units.find((u) => u !== active)!;
  place(active, 30);
  place(other, 60);
  engine.mines.length = 0;
  engine.crates.length = 0;
  const events: SimEvent[] = [];
  const step = (n = 1, input: Partial<PlayerInput> = {}) => {
    for (let i = 0; i < n; i++) {
      engine.step({ ...IDLE, ...input }, FIXED_DT);
      events.push(...engine.drainEvents());
    }
  };
  /** Hangs `layers` of sand `gap` blocks over the floor round `x`; `drop` takes the boards from under it. */
  const hang = (x: number, layers: number, gap: number, reach = 4) => {
    const box = (y: number, mat: VoxelMaterial) => {
      for (let xx = x - reach; xx < x + reach; xx++) for (let zz = side ? 0 : z - reach; zz < (side ? 1 : z + reach); zz++) grid.set(xx, y, zz, mat);
    };
    box(FLOOR + gap, M.WOOD);
    for (let i = 1; i <= layers; i++) box(FLOOR + gap + i, M.SAND);
    return () => box(FLOOR + gap, M.AIR);
  };
  step();
  events.length = 0;
  return { engine, grid, active, other, step, hang, place, events, z };
}

for (const side of [false, true]) {
  describe(`sand in a match, ${side ? 'Side View' : '3D'}`, () => {
    it('falls on a ball, hurts it once when the sand stops, and the turn waits for that', () => {
      const { engine, other, step, hang, events } = arena(side);
      const hp = other.hp;
      const drop = hang(60, 4, 8);
      drop();
      engine.skipTurn();
      step(20);
      expect(engine.phase).toBe('RESOLVING');
      expect(effectiveHp(other)).toBe(hp); // still falling
      while (engine.phase !== 'ACTING') step();
      expect(other.hp).toBe(hp - 16);
      const hits = events.filter((e) => e.type === 'UNIT_DAMAGED' && e.unitId === other.id);
      expect(hits).toEqual([expect.objectContaining({ damage: 16, source: 'sand' })]);
    });

    it('ends the turn of the ball it hurts, like any other damage', () => {
      const { engine, active, step, hang } = arena(side);
      const hp = active.hp;
      engine.selectWeapon('drill'); // only in hand: it did not dig this sand loose
      hang(30, 4, 8)();
      step(90);
      expect(effectiveHp(active)).toBeLessThan(hp);
      expect(engine.phase).not.toBe('ACTING');
    });

    it('a buried ball climbs out when its turn comes, not before', () => {
      const { engine, grid, other, step, hang, z } = arena(side);
      hang(60, 9, 8, 7)();
      engine.skipTurn();
      while (engine.activeUnitId !== other.id) {
        expect(other.pos.y).toBeLessThan(FLOOR + 2);
        step();
      }
      step(60);
      expect(engine.activeUnitId).toBe(other.id);
      expect(grid.get(60, FLOOR + 1, z)).toBe(M.SAND);
      expect(other.pos.y).toBeGreaterThan(FLOOR + 4);
      const { x } = other.pos;
      step(60, { moveX: 1, moveZ: 0 });
      expect(Math.abs(other.pos.x - x) + Math.abs(other.pos.z - z)).toBeGreaterThan(2); // and is free to go
    });

    it('a buried ball keeps its turn beside a bank that is still steep', () => {
      const { engine, grid, active, other, step, place, z } = arena(side, { turnSeconds: 10 });
      for (let y = FLOOR; y <= FLOOR + 34; y++) for (let zz = side ? 0 : z - 10; zz < (side ? 1 : z + 10); zz++) {
        grid.set(34, y, zz, M.WOOD);
        for (let x = 35; x <= 70; x++) grid.set(x, y, zz, M.SAND);
      }
      place(active, 10);
      place(other, 31);
      step(3);
      for (let y = FLOOR; y <= FLOOR + 34; y++) for (let zz = side ? 0 : z - 10; zz < (side ? 1 : z + 10); zz++) grid.set(34, y, zz, M.AIR);
      engine.skipTurn();
      while (engine.phase !== 'ACTING' || engine.activeUnitId !== other.id) step();
      const hp = other.hp;
      expect(other.pos.y).toBeGreaterThan(FLOOR + 2);
      step(9 * 60);
      expect(engine.phase).toBe('ACTING');
      expect(effectiveHp(other)).toBe(hp);
    });

    it('the next turn starts only when the sand is still, however the last one ended', () => {
      for (const how of ['teleport', 'blowtorch'] as const) {
        const { engine, grid, active, other, step, hang, z, events } = arena(side, { retreatSeconds: 0 });
        const hp = other.hp;
        const drop = hang(60, 4, 25);
        active.yaw = active.aimYaw = Math.PI / 2;
        engine.teams[active.teamIndex].ammo[how] = 1;
        engine.selectWeapon(how);
        if (how === 'teleport') {
          drop();
          step(5);
          expect(engine.executeTeleport({ x: 20.5, y: FLOOR, z }, { x: 0, y: 1, z: 0 })).toBe(true);
        } else {
          engine.turnTimer = 0.5;
          step(1, { fireHeld: true });
          step(20);
          drop();
        }
        while (engine.phase !== 'TURN_INTRO') step();
        expect([how, other.hp]).toEqual([how, hp - 16]);
        expect(events.filter((e) => e.type === 'UNIT_DAMAGED' && e.unitId === other.id)).toHaveLength(1);
        expect(grid.get(60, FLOOR + 2, z)).toBe(M.SAND);
      }
    });

    it('sand a ball digs loose itself does not hurt it, but does hurt others', () => {
      for (const weapon of ['drill', 'blowtorch'] as const) {
        const { engine, grid, active, other, step, place, events, z } = arena(side);
        for (let x = 20; x < 70; x++) for (let zz = side ? 0 : z - 20; zz < (side ? 1 : z + 20); zz++) {
          for (let y = 5; y < FLOOR; y++) grid.set(x, y, zz, M.SAND);
          if (weapon === 'blowtorch' && x > 32) for (let y = FLOOR; y < FLOOR + 14; y++) grid.set(x, y, zz, M.SAND);
        }
        place(other, weapon === 'drill' ? 32 : 29);
        active.yaw = active.aimYaw = Math.PI / 2;
        active.aimPitch = 0;
        const hp = effectiveHp(active);
        engine.selectWeapon(weapon);
        step(1, { fireHeld: true });
        while (engine.phase !== 'TURN_INTRO') step();
        const sandHits = events.filter((e) => e.type === 'UNIT_DAMAGED' && e.source === 'sand' && e.unitId === active.id);
        expect([weapon, sandHits]).toEqual([weapon, []]);
        expect(active.hp).toBeGreaterThan(hp - 1);
      }
      // the same tool, but the roof that comes down is over somebody else
      const { engine, active, other, step, hang } = arena(side);
      active.yaw = active.aimYaw = Math.PI / 2;
      const hp = other.hp;
      const drop = hang(60, 4, 8);
      engine.selectWeapon('blowtorch');
      step(1, { fireHeld: true });
      step(5);
      drop();
      while (engine.phase !== 'TURN_INTRO') step();
      expect(other.hp).toBe(hp - 16);
    });

    it('one collapse costs a ball 35 at most, and it stays buried until its next turn', () => {
      const { engine, active, step, hang } = arena(side);
      const hp = active.hp;
      hang(30, 12, 12, 7)();
      while (engine.phase !== 'TURN_INTRO') {
        step();
        if (engine.phase === 'RESOLVING') expect(active.pos.y).toBeLessThan(FLOOR + 2);
      }
      expect(active.hp).toBe(hp - 35);
    });

    it('a ball that drilled itself in and got buried is on top and free on its next turn', () => {
      for (const at of [48, 48.3, 48.5, 48.7]) {
        const { engine, grid, active, step, z } = arena(side);
        for (let x = 30; x < 68; x++) for (let zz = side ? 0 : z - 18; zz < (side ? 1 : z + 18); zz++) for (let y = 1; y < FLOOR; y++) grid.set(x, y, zz, M.SAND);
        active.pos = { x: at, y: FLOOR + R, z: side ? z : at };
        active.vel = { x: 0, y: 0, z: 0 };
        active.fallStartY = active.pos.y;
        engine.selectWeapon('drill');
        step(1, { fireHeld: true });
        step(90);
        step(1, { fireHeld: true }); // stops it part of the way down
        while (engine.phase !== 'ACTING' || engine.activeUnitId === active.id) step();
        engine.skipTurn();
        while (engine.phase !== 'ACTING' || engine.activeUnitId !== active.id) step();
        step(60);
        const { x, y } = active.pos;
        expect([at, grid.isSolid(x, y + R + 0.5, active.pos.z)]).toEqual([at, false]); // nothing over it
        let far = 0;
        for (let i = 0; i < 480; i++) {
          step(1, { moveX: i < 240 ? 1 : -1, jump: i % 40 === 0 });
          far = Math.max(far, Math.abs(active.pos.x - x));
        }
        expect([at, far > 3]).toEqual([at, true]);
        expect(y).toBeGreaterThan(5);
      }
    });

    it('a slope and a cliff that come down on a ball because it climbed out do not cost it health or its turn', () => {
      const { engine, grid, active, other, step, hang, place, events, z } = arena(side);
      const across = side ? [0] : Array.from({ length: 20 }, (_, i) => z - 10 + i);
      for (const zz of across) {
        for (let x = 1; x < 80; x++) for (let y = 5; y < FLOOR; y++) grid.set(x, y, zz, M.SAND);
        // as steep as sand can lie for 3 blocks, then a cliff that nothing has touched yet
        for (let x = 32; x < 60; x++) for (let y = FLOOR; y < FLOOR + (x < 35 ? x - 31 : 16); y++) grid.set(x, y, zz, M.SAND);
      }
      for (let x = 30; x <= 32; x++) for (let y = 11; y < 13; y++) for (const zz of side ? [0] : [z - 1, z, z + 1]) grid.set(x, y, zz, M.AIR);
      place(active, 80);
      other.pos = { x: 31.5, y: 11 + R, z: side ? z : z + 0.5 };
      other.vel = { x: 0, y: 0, z: 0 };
      other.fallStartY = other.pos.y;
      step(60);
      engine.skipTurn();
      for (let i = 0; i < 1200 && (engine.phase !== 'ACTING' || engine.activeUnitId !== other.id); i++) step();
      const hp = other.hp;
      step(300);
      expect(engine.activeUnitId).toBe(other.id);
      expect([engine.phase, effectiveHp(other)]).toEqual(['ACTING', hp]);
      expect(other.pos.y).toBeGreaterThan(FLOOR);
      const { x } = other.pos;
      step(90, { moveX: -1 });
      expect(Math.abs(other.pos.x - x)).toBeGreaterThan(2); // and it is free to go
      // the next collapse is somebody else's doing again
      events.length = 0;
      hang(Math.floor(other.pos.x), 4, 8 + Math.floor(other.pos.y - FLOOR))();
      step(120);
      expect(events.some((e) => e.type === 'UNIT_DAMAGED' && e.unitId === other.id && e.source === 'sand')).toBe(true);
    });

    it('leaves crates and mines on top', () => {
      const { engine, grid, step, hang, z } = arena(side);
      const at = (x: number, r: number) => ({ x, y: FLOOR + r, z });
      engine.crates.push({ id: 'c', kind: 'health', pos: at(45.5, 0.7), vel: { x: 0, y: 0, z: 0 }, parachuting: false, grounded: true } as never);
      engine.mines.push({ id: 'm', pos: at(47.5, 0.3), vel: { x: 0, y: 0, z: 0 }, armed: false, armTimer: 99, triggered: false, fuseTimer: 0, grounded: true, ownerId: '' } as never);
      hang(46, 4, 8)();
      // and one that is deep in sand from the start
      engine.crates.push({ id: 'd', kind: 'health', pos: at(75.5, 0.7), vel: { x: 0, y: 0, z: 0 }, parachuting: false, grounded: true } as never);
      hang(75, 7, -1);
      step(120);
      expect(engine.crates[1].pos.y).toBeGreaterThan(FLOOR + 6);
      for (const { pos } of [engine.crates[0], engine.mines[0]]) {
        expect(grid.isSolid(pos.x, pos.y, pos.z)).toBe(false);
        expect(pos.y).toBeGreaterThan(FLOOR + 1.5);
      }
    });

    it('a second player who gets only the changed blocks has the same map', () => {
      const { engine, grid, step, hang } = arena(side);
      const drop = hang(45, 5, 6);
      const copy = grid.clone();
      grid.enableDeltaTracking();
      drop();
      for (let i = 0; i < 200; i++) {
        step();
        copy.applyVoxelDeltas(engine.grid.drainVoxelDeltas());
      }
      expect(copy.rawData()).toEqual(grid.rawData());
      expect(grid.get(45, FLOOR, side ? 0 : 48)).toBe(M.SAND);
    });

    it('the Blowtorch gets a ball through a dune, and it ends up free', () => {
      const { engine, grid, active, step, z } = arena(side);
      for (let x = 34; x < 60; x++) for (let y = FLOOR; y < FLOOR + 8; y++) for (let zz = side ? 0 : 38; zz < (side ? 1 : 58); zz++) grid.set(x, y, zz, M.SAND);
      active.yaw = active.aimYaw = Math.PI / 2;
      active.aimPitch = 0;
      engine.selectWeapon('blowtorch');
      step(1, { fireHeld: true });
      while (engine.phase !== 'ACTING' || engine.activeUnitId === active.id) step();
      expect(active.alive).toBe(true);
      expect(active.pos.x).toBeGreaterThan(38);
      // back to this ball's next turn
      engine.skipTurn();
      while (engine.phase !== 'ACTING' || engine.activeUnitId !== active.id) step();
      step(60);
      expect(active.pos.z).toBeCloseTo(z, 0);
      const { x } = active.pos;
      step(60, { moveX: 1 });
      step(60, { moveX: -1 });
      expect(Math.abs(active.pos.x - x)).toBeGreaterThan(1); // one way or the other
    });
  });
}

describe('sand in Forts', () => {
  it('the golden trim of a building stays up when the ground under it goes', () => {
    const engine = new MatchEngine(config({ gameMode: 'forts' }));
    const { grid } = engine;
    const forts = engine.forts!;
    const keep = forts.buildings.find((b) => b.kind === 'keep')!;
    const sandOf = () => {
      const { minX, maxX, minY, maxY, minZ, maxZ } = keep.bounds;
      const out: string[] = [];
      for (let y = minY; y <= maxY; y++) for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) if (grid.get(x, y, z) === M.SAND) out.push(`${x},${y},${z}`);
      return out;
    };
    const before = sandOf();
    expect(before.length).toBeGreaterThan(10);
    // every other block of the Keep goes
    const { minX, maxX, minY, maxY, minZ, maxZ } = keep.bounds;
    for (let y = minY; y <= maxY; y++) for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) if (grid.get(x, y, z) !== M.SAND) grid.set(x, y, z, M.AIR);
    for (let i = 0; i < 60; i++) engine.step(IDLE, FIXED_DT);
    expect(sandOf()).toEqual(before);
  });
});
