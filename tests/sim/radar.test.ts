import { describe, expect, it } from 'vitest';
import { CRATE_WEAPON_POOL, CRATE_WEAPON_POOL_NO_FOG, MatchEngine } from '../../src/sim/game/MatchEngine';
import { RADAR_BEARING_JITTER, scanRadar } from '../../src/sim/game/Radar';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type UnitState,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function makeFlatGrid(sizeX = 128, sizeY = 64, sizeZ = 128, surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  for (let z = 8; z < sizeZ - 8; z++) {
    for (let x = 8; x < sizeX - 8; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y <= surfaceY; y++) {
        grid.set(x, y, z, y === surfaceY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'wave3-utilities-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    teams: [
      {
        name: 'Red',
        color: TEAM_COLORS[0],
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['poland'],
      },
      {
        name: 'Blue',
        color: TEAM_COLORS[1],
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['germany'],
      },
    ],
    ...overrides,
  };
}

function setupArena(
  overrides: Partial<MatchConfig> = {},
  grid: VoxelGrid = makeFlatGrid(),
  surfaceY = 16,
): { engine: MatchEngine; grid: VoxelGrid } {
  const engine = new MatchEngine(makeConfig(overrides), grid);
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
  active.pos = { x: 30.5, y: surfaceY + 1 + UNIT_COLLISION_RADIUS, z: 64.5 };
  active.vel = { x: 0, y: 0, z: 0 };
  active.grounded = true;
  active.settled = true;
  active.fallStartY = active.pos.y;
  active.aimYaw = Math.PI / 2; // facing +X
  active.yaw = Math.PI / 2;
  active.aimPitch = 0;

  enemy.pos = { x: 60.5, y: surfaceY + 1 + UNIT_COLLISION_RADIUS, z: 64.5 };
  enemy.vel = { x: 0, y: 0, z: 0 };
  enemy.grounded = true;
  enemy.settled = true;
  enemy.fallStartY = enemy.pos.y;

  engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };
  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0, engine.activeCritters);
  engine.drainEvents();
  return { engine, grid };
}

function stepTicks(engine: MatchEngine, ticks: number, input: PlayerInput = IDLE): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    engine.step(input, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}

function advanceToNextActing(engine: MatchEngine, maxTicks = 300): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < maxTicks && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}

const hidden = { isUnitVisibleToTeam: () => false };
const unit = (id: string, teamIndex: number, x: number, z: number, alive = true, frozen = false) =>
  ({ id, teamIndex, alive, frozen, pos: { x, y: 17, z } }) as unknown as UnitState;
const O = { x: 0, y: 17, z: 0 };
const TEN = (10 * Math.PI) / 180;

function fogArena() {
  return setupArena({ fogOfWar: true, fogVisionRadius: 16 });
}
function useRadar(engine: MatchEngine): SimEvent[] {
  engine.selectWeapon('radar');
  return stepTicks(engine, 1, { ...IDLE, fireHeld: true });
}

describe('scanRadar', () => {
  it('rounds distance to 10 and keeps bearing when jitter is 0', () => {
    const [p] = scanRadar(O, 0, [unit('a', 1, 37, 0)], hidden, () => 0.5).pings;
    expect(p.distance).toBe(40);
    expect(p.bearing).toBeCloseTo(0, 9);
  });
  it('clamps minimum distance to 10', () => {
    expect(scanRadar(O, 0, [unit('a', 1, 3, 0)], hidden, () => 0.5).pings[0].distance).toBe(10);
  });
  it('skips dead, visible and own units; counts frozen', () => {
    const units = [unit('d', 1, 20, 0, false), unit('o', 0, 20, 0), unit('v', 1, 20, 0), unit('f', 1, 30, 0, true, true)];
    const fog = { isUnitVisibleToTeam: (_t: number | null, u: UnitState) => u.id === 'v' };
    const { pings } = scanRadar(O, 0, units, fog, () => 0.5);
    expect(pings).toHaveLength(1);
    expect(pings[0].distance).toBe(30);
  });
  it('keeps jitter within 10 degrees', () => {
    for (const r of [0, 0.999999]) {
      const [p] = scanRadar(O, 0, [unit('a', 1, 0, 50)], hidden, () => r).pings;
      expect(Math.abs(p.bearing - Math.PI / 2)).toBeLessThanOrEqual(RADAR_BEARING_JITTER + 1e-9);
    }
    expect(RADAR_BEARING_JITTER).toBeCloseTo(TEN, 12);
  });
  it('sorts by bearing ascending and copies origin', () => {
    const units = [unit('a', 1, 0, 50), unit('b', 1, 50, -50), unit('c', 1, 50, 50)];
    const scan = scanRadar(O, 0, units, hidden, () => 0.5);
    const b = scan.pings.map((p) => p.bearing);
    expect(b).toEqual([...b].sort((x, y) => x - y));
    expect(scan.origin).toEqual(O);
    expect(scan.origin).not.toBe(O);
  });
});

describe('radar in the engine', () => {
  it('starts with 2 ammo, uses as a free action, emits BUFF_ACTIVATED', () => {
    const { engine } = fogArena();
    const active = engine.getActiveUnit()!;
    expect(engine.teams[active.teamIndex].ammo.radar).toBe(2);
    expect(engine.radarScan).toBeNull();
    const events = useRadar(engine);
    expect(engine.phase).toBe('ACTING');
    expect(engine.radarScan!.pings).toHaveLength(1);
    const p = engine.radarScan!.pings[0];
    expect(Math.abs(p.bearing)).toBeLessThanOrEqual(TEN + 1e-9);
    expect(p.distance).toBe(30);
    expect(engine.teams[active.teamIndex].ammo.radar).toBe(1);
    expect(events.some((e) => e.type === 'BUFF_ACTIVATED' && e.kind === 'radar')).toBe(true);
  });

  it('with no hidden enemy: empty scan, charge kept, once per turn (owner 2A)', () => {
    const { engine } = fogArena();
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    enemy.pos = { ...enemy.pos, x: 40.5 }; // 10 away, inside fogVisionRadius 16
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0, engine.activeCritters);
    const events = useRadar(engine);
    expect(engine.radarScan!.pings).toEqual([]);
    expect(engine.teams[active.teamIndex].ammo.radar).toBe(2);
    expect(engine.phase).toBe('ACTING');
    expect(events.some((e) => e.type === 'BUFF_ACTIVATED' && e.kind === 'radar')).toBe(true);
    stepTicks(engine, 1);
    engine.selectWeapon('radar');
    expect(engine.selectedWeapon).not.toBe('radar');
  });

  it('second use in the same turn does nothing and the item is skipped', () => {
    const { engine } = fogArena();
    const active = engine.getActiveUnit()!;
    useRadar(engine);
    const scan = engine.radarScan;
    stepTicks(engine, 1); // let the post-use selection settle
    useRadar(engine);
    expect(engine.radarScan).toBe(scan);
    expect(engine.teams[active.teamIndex].ammo.radar).toBe(1);
    engine.selectWeapon('radar');
    expect(engine.selectedWeapon).not.toBe('radar');
    for (let i = 0; i < 60; i++) {
      engine.cycleWeapon(1);
      expect(engine.selectedWeapon).not.toBe('radar');
    }
  });

  it('clears at turn end and can be used again next own turn', () => {
    const { engine } = fogArena();
    useRadar(engine);
    for (let n = 0; n < 2; n++) {
      engine.turnTimer = 0.01;
      stepTicks(engine, 2);
      advanceToNextActing(engine, 2000);
      if (n === 0) expect(engine.radarScan).toBeNull();
    }
    expect(engine.radarScan).toBeNull();
    const active = engine.getActiveUnit()!;
    expect(engine.teams[active.teamIndex].ammo.radar).toBe(1);
    useRadar(engine);
    expect(engine.radarScan).not.toBeNull();
  });

  it('is unavailable with fog off', () => {
    const { engine } = setupArena();
    const active = engine.getActiveUnit()!;
    expect(engine.teams[active.teamIndex].ammo.radar).toBe(0);
    useRadar(engine);
    expect(engine.radarScan).toBeNull();
  });
});

describe('crate pools', () => {
  it('no-fog pool is the fog pool minus radar', () => {
    expect(CRATE_WEAPON_POOL).toContain('radar');
    expect(CRATE_WEAPON_POOL_NO_FOG).not.toContain('radar');
    expect(CRATE_WEAPON_POOL.filter((w) => w !== 'radar')).toEqual([...CRATE_WEAPON_POOL_NO_FOG]);
  });
});
