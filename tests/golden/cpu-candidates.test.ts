// What the computer player considers in set positions, hashed: every candidate shot in order with
// its score, and the plan it settles on. The recorded matches only see the shot that was fired. If
// you changed gameplay on purpose, run `npx vitest run tests/golden -u` and commit the new hashes;
// if you did not, your change altered the computer player.
//
// The numbers in the comments are the numbered sections in the files of src/sim/ai/candidates/.
//
// Apple silicon only, like cpu-matches.test.ts: on GitHub's x64 machines one of these cases gets
// another hash (the chips round some last digits differently). So GitHub skips this file: run it
// here before you push.
import { describe, expect, it } from 'vitest';
import { computeBuildingExteriorAimPoint, CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { GUN_LADDER } from '../../src/sim/game/GunGame';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type FortBuildingState,
  type MatchConfig,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../../src/sim/game/Types';
import { recordThinking, type Considered } from './record';

// ---- What the planner has candidate code for ----

/** Sections 1 to 9 aim at a ball. Section 0, the super weapons and the radar aim at none or at a ball. */
const AT_BALLS: Record<string, WeaponId[]> = {
  '1': ['battle_axe', 'poke', 'uppercut', 'bat', 'dynamite'],
  '2': ['shotgun', 'smg', 'sniper'],
  '2b': ['torpedo', 'depth_charge'],
  '3': ['homing'],
  '3b': ['falcon'],
  '3c': ['hussar'],
  '3d': ['ram', 'babushka', 'bison'],
  '4': ['airstrike'],
  '4b': ['napalm_strike'],
  '5': ['mortar'],
  '6': ['holy_grenade', 'banana'],
  '6b': ['molotov', 'mustard_gas', 'sticky_clay'],
  '7': ['bazooka'],
  '8': ['grenade'],
  '9': ['cluster'],
};
/** Section 10 aims at Forts buildings, and says so with an empty `targetUnitId`. */
const AT_BUILDINGS: Record<string, WeaponId[]> = {
  '10a': ['shotgun', 'smg', 'sniper'],
  '10b': ['homing', 'falcon'],
  '10c': ['airstrike', 'napalm_strike'],
  '10d': ['mortar'],
  '10e': ['holy_grenade', 'banana'],
  '10f': ['bazooka'],
  '10g': ['grenade', 'cluster'],
};
const OTHERS: Record<string, WeaponId[]> = {
  '0': ['double_damage', 'low_gravity', 'freeze'],
  supers: ['obelisk', 'orbital_laser', 'bomb_500kg', 'nuke', 'earthquake', 'meteor_barrage'],
  'no target': ['radar'],
};

const considered: Considered[] = [];

// ---- Set positions ----

const NATIONS = [['usa', 'uk', 'france'], ['poland', 'germany', 'japan'], ['italy', 'spain', 'brazil']];
const COLORS = ['#e63946', '#3a86ff', '#2a9d8f'];

interface Setup {
  cfg?: Partial<MatchConfig>;
  teams?: number;
  /** Keep the generated map (Forts) instead of laying a flat one. */
  generated?: boolean;
  /** The ball whose turn it is, on [x, z] of the flat map. */
  me?: [number, number];
  /** Where the other balls of its team stand. */
  friends?: [number, number][];
  /** Enemy balls; those not listed are beaten. */
  foes?: [number, number][];
  /** Everything the team has: all else is out. */
  ammo?: Partial<Record<WeaponId, number>>;
}

function position(setup: Setup) {
  const engine = new MatchEngine({
    seed: 'considered',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogVisionRadius: 20,
    superWeapons: 'sandbox',
    teams: COLORS.slice(0, setup.teams ?? 2).map((color, i) => ({
      name: `T${i}`,
      color,
      isCpu: true,
      cpuDifficulty: 'normal' as const,
      nations: NATIONS[i],
    })),
    ...setup.cfg,
  });
  const idle = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
  for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) engine.step(idle, FIXED_DT);
  engine.drainEvents();
  engine.wind = { x: 3, z: -2, strength: Math.hypot(3, 2), angle: Math.atan2(-2, 3) };

  const { grid } = engine;
  const ground = engine.waterLevel + 8;
  /** Fills [x0, x1] by [z0, z1] up to `top` (the flat ground is 0) and empties the air above. */
  const land = (x0: number, x1: number, z0: number, z1: number, top: number) => {
    for (let x = x0; x <= x1; x++) {
      for (let z = grid.strip ? grid.planeZ : z0; z <= (grid.strip ? grid.planeZ : z1); z++) {
        for (let y = 1; y < grid.sizeY; y++) {
          grid.set(x, y, z, y <= ground + top ? VoxelMaterial.ROCK : VoxelMaterial.AIR);
        }
      }
    }
  };
  if (!setup.generated) {
    grid.clear();
    for (let x = 0; x < grid.sizeX; x++) {
      for (let z = 0; z < (grid.strip ? 1 : grid.sizeZ); z++) grid.set(x, 0, z, VoxelMaterial.BEDROCK);
    }
    land(8, grid.sizeX - 9, 8, grid.sizeZ - 9, 0);
  }

  const active = engine.getActiveUnit()!;
  const mates = engine.units.filter((u) => u.teamIndex === active.teamIndex && u !== active);
  const enemies = engine.units.filter((u) => u.teamIndex !== active.teamIndex);
  /** Stands a ball at x, z, on the flat ground or `up` blocks above it. */
  const put = (u: UnitState, x: number, z: number, up = 0) => {
    u.pos = { x, y: ground + up + 1 + UNIT_COLLISION_RADIUS, z: grid.strip ? grid.planeZ : z };
    u.vel = { x: 0, y: 0, z: 0 };
    u.grounded = true;
  };
  if (!setup.generated) {
    put(active, ...(setup.me ?? [30.5, 64.5]));
    mates.forEach((u, i) => put(u, ...(setup.friends?.[i] ?? ([14.5 + 4 * i, 20.5] as [number, number]))));
    enemies.forEach((u, i) => {
      const at = setup.foes?.[i];
      if (at) put(u, ...at);
      else u.alive = false;
    });
  }

  const team = engine.teams[active.teamIndex];
  const give = (ammo: Partial<Record<WeaponId, number>>) => {
    for (const id of Object.keys(team.ammo) as WeaponId[]) team.ammo[id] = ammo[id] ?? 0;
  };
  give(setup.ammo ?? {});

  /** Lets the fog see the balls where they are now. */
  const look = () => engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
  look();

  const think = (planner?: CpuPlanner) => {
    const r = recordThinking(engine, planner);
    considered.push(...r.queue);
    expect(r.untouched, 'thinking changed the match').toBe(true);
    return r;
  };
  return { engine, grid, ground, land, put, active, mates, enemies, team, give, look, think };
}

/** Everything that is aimed or thrown at a ball. */
const ARSENAL: Partial<Record<WeaponId, number>> = {
  battle_axe: 1, poke: 1, uppercut: 1, bat: 1, dynamite: 1, shotgun: 1, smg: 1, sniper: 1, torpedo: 1,
  depth_charge: 1, homing: 1, falcon: 1, hussar: 1, ram: 1, babushka: 1, bison: 1, airstrike: 1,
  napalm_strike: 1, mortar: 1, holy_grenade: 1, banana: 1, molotov: 1, mustard_gas: 1, sticky_clay: 1,
  bazooka: 1, grenade: 1, cluster: 1,
};
const SUPERS: Partial<Record<WeaponId, number>> = {
  obelisk: 1, orbital_laser: 1, bomb_500kg: 1, nuke: 1, earthquake: 1, meteor_barrage: 1,
};

/** Keeps a case's hash and, to say what moved when one differs, how many candidates it had. */
const pin = (r: ReturnType<typeof recordThinking>, name = 'thinking') =>
  expect({ candidates: r.queue.length, hash: r.hash }).toMatchSnapshot(name);

// ---- Cases ----

describe.runIf(process.arch === 'arm64')('what the computer player considers', () => {
  // 0 1 2 4 4b 5 6 7 8 9
  it('enemies within reach, beside a drop into the sea', () => {
    const p = position({ foes: [[32.2, 64.5], [30.5, 66.4]], friends: [[30.5, 58.5]], ammo: { ...ARSENAL, double_damage: 1, freeze: 1 } });
    p.land(35, 44, 56, 72, -12);
    p.active.hp = 30;
    pin(p.think());
  });

  // 0 2 3 3b 3c 3d 4 4b 5 6 7 8 9; more candidates than the planner keeps
  it('three enemies in the open, two close together', () => {
    const p = position({ foes: [[44.5, 64.5], [46.5, 69.5], [84.5, 40.5]], ammo: { ...ARSENAL, shotgun: 0, smg: 0, double_damage: 1 } });
    p.enemies[2].hp = 40;
    p.enemies[1].poisoned = true;
    pin(p.think());
  });

  // 3 3b 3c 3d 4 4b 5 6b 7 8 9; the friend blocks two walkers
  it('one enemy across open ground, a friend in the way', () => {
    const p = position({ foes: [[52.5, 64.5]], friends: [[40.5, 64.5]], ammo: ARSENAL });
    p.enemies[0].poisoned = true;
    pin(p.think());
  });

  // 0 3 3b 3c 4 4b 5 6b 7 8 9; no line of sight
  it('an enemy behind a wall', () => {
    const p = position({ foes: [[62.5, 64.5], [66.5, 78.5]], ammo: { ...ARSENAL, double_damage: 1 } });
    p.land(46, 47, 54, 74, 9);
    pin(p.think());
  });

  // 2 3c 4 5 6b 7 8 9; a water gap for the walkers, a roof, then low gravity
  it('an enemy under a roof past a water gap, in low gravity too', () => {
    const p = position({ foes: [[50.5, 64.5]], ammo: ARSENAL });
    p.land(36, 39, 8, 119, -12);
    for (let x = 48; x <= 53; x++) for (let z = 61; z <= 67; z++) p.grid.set(x, p.ground + 5, z, VoxelMaterial.ROCK);
    pin(p.think(), 'roofed');
    p.engine.lowGravityActive = true;
    pin(p.think(), 'low gravity');
  });

  // 0 (Lunar Boots) 2 5 7 8
  it('a far enemy and nothing that reaches well', () => {
    const p = position({ me: [12.5, 64.5], foes: [[108.5, 64.5]], ammo: { low_gravity: 1, bazooka: 1, grenade: 1, double_damage: 1 } });
    pin(p.think());
    p.give({ mortar: 1, bazooka: 1, sniper: 1 });
    pin(p.think(), 'mortar and sniper');
  });

  // 2b 4 4b 5 6b 7 8 9; one near enough for the Depth Charge
  it('divers', () => {
    const p = position({ me: [44.5, 64.5], foes: [[55.5, 64.5], [66.5, 70.5]], ammo: ARSENAL });
    p.land(50, 80, 50, 80, -14);
    for (const u of p.enemies.slice(0, 2)) {
      u.shoes = { kind: 'scuba', turns: 3 };
      u.pos.y = p.engine.waterLevel - 3;
      u.grounded = false;
    }
    pin(p.think());
  });

  // 3b 4 4b 5 6b 7 8 9, while it swims for land
  it('a computer player that starts in diving gear under water', () => {
    const p = position({ me: [55.5, 64.5], foes: [[32.5, 64.5]], ammo: ARSENAL });
    p.land(50, 80, 50, 80, -14);
    p.active.shoes = { kind: 'scuba', turns: 3 };
    p.active.pos.y = p.engine.waterLevel - 3;
    p.active.grounded = false;
    const r = p.think();
    expect(r.commands[0].reel).toBe(1); // it swims for land instead of thinking
    pin(r);
  });

  // super weapons on a cluster, by a drop and the sea; then the two-round throttle
  it('super weapons, then too soon for another', () => {
    const p = position({ foes: [[62.5, 64.5], [67.5, 64.5], [64.5, 69.5]], ammo: SUPERS });
    // each enemy on its own low rock in a moat: easy to shake off, and drowned by a Fallout Surge
    p.land(56, 74, 58, 76, -12);
    for (const u of p.enemies) {
      p.land(Math.floor(u.pos.x) - 1, Math.floor(u.pos.x) + 1, Math.floor(u.pos.z) - 1, Math.floor(u.pos.z) + 1, -6);
      p.put(u, u.pos.x, u.pos.z, -6);
    }
    const planner = new CpuPlanner();
    pin(p.think(planner), 'first');
    let fired = false;
    for (let i = 0; i < 60 && !fired; i++) fired = !!planner.tick(p.engine).triggerSuperStrike;
    expect(fired).toBe(true);
    p.engine.roundNumber += 1;
    pin(p.think(planner), 'a round later');
  });

  // super weapons with no quake: enemies in a row, no drop near them
  it('super weapons on a plain', () => {
    const p = position({ foes: [[62.5, 64.5], [72.5, 64.5], [82.5, 64.5]], friends: [[30.5, 40.5]], ammo: SUPERS });
    pin(p.think());
  });

  // 0 1 2 3b 3c 4 4b 5 6b 7 8 9 and super weapons, on a strip
  it('a side view map', () => {
    const p = position({ cfg: { gameMode: 'side' }, foes: [[33, 0], [52.5, 0], [84.5, 0]], friends: [[18.5, 0]], ammo: { ...ARSENAL, ...SUPERS, double_damage: 1 } });
    p.land(41, 43, 0, 0, 5);
    p.land(66, 70, 0, 0, -12);
    pin(p.think());
  });

  // 0 2 3b 3c 3d 5 6b 7 8 9 and super weapons: one enemy seen, one remembered, one never seen; mines and crates
  it('fog', () => {
    const p = position({ cfg: { fogOfWar: true }, foes: [[46.5, 64.5], [44.5, 70.5], [100.5, 100.5]], ammo: { ...ARSENAL, ...SUPERS, double_damage: 1 } });
    p.enemies[1].pos.x = 90.5;
    p.look();
    p.engine.mines.push({ id: 'm-far', ownerId: '', teamIndex: 1, pos: { x: 100.5, y: p.ground + 1.2, z: 40.5 }, armed: true, triggered: false, fuseTimer: 0 } as never);
    p.engine.crates.push({ id: 'c1', type: 'health', pos: { x: 30.5, y: p.ground + 1.5, z: 69.5 }, parachuting: false } as never);
    pin(p.think());
  });

  // 7, and the walk to a crate before the shot
  it('a crate on the way, then a mine on it', () => {
    const p = position({ foes: [[56.5, 64.5]], ammo: { bazooka: 1 } });
    p.engine.crates.push({ id: 'c1', type: 'health', pos: { x: 30.5, y: p.ground + 1.5, z: 69.5 }, parachuting: false } as never);
    const free = p.think();
    expect(free.moveTarget).not.toBeNull();
    pin(free, 'crate');
    p.engine.mines.push({ id: 'm1', ownerId: '', teamIndex: 1, pos: { x: 30.5, y: p.ground + 1.2, z: 68.5 }, armed: true, triggered: false, fuseTimer: 0 } as never);
    const mined = p.think();
    expect(mined.moveTarget).toBeNull();
    pin(mined, 'mine');
  });

  // 1 2 3 3b 3c 4 4b 5 6 7 8 9: the friendly-fire, kill and edge terms of the close and clear-shot scores
  it('friends among weakened enemies', () => {
    const p = position({ foes: [[32.4, 64.5], [31.2, 66.3], [70.5, 40.5]], friends: [[32.2, 63.2], [44.5, 70.5]], ammo: ARSENAL });
    for (const u of p.enemies) u.hp = 10;
    p.land(72, 80, 34, 46, -12); // water right behind the far one
    pin(p.think());
    // poke's cliff that is not water
    p.land(34, 40, 56, 72, -5);
    pin(p.think(), 'over a cliff');
  });

  // 2 4 4b 5 6 6b 7 8 9
  it('a friend standing by a far cluster', () => {
    const p = position({ foes: [[50.5, 64.5], [53.5, 66.5]], friends: [[52.5, 62.5], [56.5, 66.5]], ammo: ARSENAL });
    pin(p.think());
  });

  // 2 3b 3d 4 4b 5 7 8 9: skipping shots, and walkers with a step up to take or a wall to stop at
  // (three blocks high is a wall: seen close ahead or further on, it leaves no candidate at all)
  it('across a wide sea, and up some steps', () => {
    const sea = position({ me: [20.5, 64.5], foes: [[90.5, 64.5]], ammo: ARSENAL });
    sea.land(28, 82, 8, 119, -12);
    pin(sea.think(), 'sea');
    for (const [name, at, top] of [['wall close ahead', 37, 3], ['wall further on', 45, 3], ['a step up', 37, 1]] as const) {
      const p = position({ foes: [[60.5, 64.5]], ammo: { ram: 1, babushka: 1, bison: 1 } });
      p.land(at, at + 1, 56, 72, top);
      pin(p.think(), name);
    }
    // a step right before the enemy does not stop a walker
    const near = position({ foes: [[41.9, 64.5]], ammo: { babushka: 1 } });
    near.land(38, 39, 56, 72, 3);
    pin(near.think(), 'step before the enemy');
  });

  // 2b
  it('divers in low gravity', () => {
    const p = position({ me: [44.5, 64.5], foes: [[57.5, 64.5]], ammo: { depth_charge: 1, torpedo: 1 } });
    p.land(50, 80, 50, 80, -14);
    p.enemies[0].shoes = { kind: 'scuba', turns: 3 };
    p.enemies[0].pos.y = p.engine.waterLevel - 3;
    p.enemies[0].grounded = false;
    p.engine.lowGravityActive = true;
    pin(p.think());
  });

  // 0 2 7: which of Overcharge, Permafrost, Lunar Boots or a shot wins
  it('a weak ball choosing between its buffs and a poor shot', () => {
    const p = position({ me: [12.5, 64.5], foes: [[108.5, 64.5]], ammo: { double_damage: 1, freeze: 1, bazooka: 1 } });
    p.active.hp = 30;
    pin(p.think(), 'nothing reaches');
    p.put(p.enemies[0], 50.5, 64.5);
    p.give({ freeze: 1, bazooka: 1 });
    pin(p.think(), 'a fair shot');
    p.put(p.enemies[0], 80.5, 64.5);
    p.give({ freeze: 1, sniper: 1 });
    pin(p.think(), 'a poor shot');
    p.give({ double_damage: 1, poke: 1, bat: 1, low_gravity: 1 });
    p.put(p.enemies[0], 32.4, 64.5);
    p.land(35, 44, 56, 72, -12);
    pin(p.think(), 'a poke is no follow-up');
  });

  // 4b 6b: a friend in the cloud, poisoned and remembered enemies, a drop nearby
  it('fire and gas by a drop, among friends and the poisoned', () => {
    const throwers = { molotov: 1, mustard_gas: 1, napalm_strike: 1, sticky_clay: 1 };
    const p = position({ foes: [[52.5, 64.5], [53.5, 66.5]], ammo: throwers });
    p.land(56, 62, 50, 80, -12);
    p.enemies[0].hp = 30;
    pin(p.think(), 'two by the water');
    p.enemies[0].poisoned = true;
    pin(p.think(), 'one poisoned already');
    p.put(p.mates[0], 50.5, 61.5);
    pin(p.think(), 'a friend beside them');
    p.put(p.mates[0], 52.5, 58.5);
    pin(p.think(), 'a friend a few steps off');
    p.put(p.mates[1], 52.5, 72.2);
    pin(p.think(), 'friends on both sides');

    const fogged = position({ cfg: { fogOfWar: true }, foes: [[46.5, 64.5], [46.5, 67.5]], ammo: throwers });
    fogged.enemies[1].pos.x = 100.5; // remembered where it was, out of sight where it is
    fogged.look();
    pin(fogged.think(), 'one remembered');
  });

  // 8 9: with more weapons the second target's bombs would fall past what the planner keeps
  it('two enemies and only bombs', () => {
    const p = position({ foes: [[52.5, 64.5], [58.5, 80.5]], ammo: { grenade: 1, cluster: 1 } });
    pin(p.think());
  });

  // 7 and the quake: drops measured to the block
  it('narrow ditches', () => {
    const p = position({ me: [40.5, 64.5], foes: [[50.45, 64.5]], ammo: { bazooka: 1, sniper: 1 } });
    p.land(53, 53, 64, 64, -12);
    pin(p.think(), 'by an enemy');
    const q = position({ foes: [[66.5, 61.5], [66.5, 67.5]], friends: [[30.5, 40.5], [34.5, 40.5]], ammo: { earthquake: 1 } });
    q.land(74, 75, 50, 80, -12);
    pin(q.think(), 'eight blocks from two enemies');
  });

  // ---- no shot: the searching and fallback code ----

  // 0 7, then the fallback when nothing scores
  it('an enemy out of reach, then walled in with no way to shoot', () => {
    const p = position({ me: [12.5, 64.5], foes: [[116.5, 64.5]], ammo: { bazooka: 1 } });
    const far = p.think();
    expect(far.plan?.skip).toBe(false); // the lobbed fallback
    pin(far, 'out of reach');
    p.land(10, 15, 62, 67, 8);
    for (let x = 12; x <= 13; x++) for (let z = 64; z <= 65; z++) for (let y = p.ground + 1; y <= p.ground + 3; y++) p.grid.set(x, y, z, VoxelMaterial.AIR);
    p.put(p.active, 12.9, 64.9);
    const boxed = p.think();
    expect(boxed.plan?.skip).toBe(true);
    pin(boxed, 'boxed in');
    p.give({ bazooka: 1, freeze: 1 });
    p.active.hp = 30;
    pin(p.think(), 'boxed in with Permafrost');
  });

  // 0 (Permafrost) with no target at all
  it('no enemy to aim at', () => {
    const p = position({ foes: [[60.5, 64.5]], ammo: { freeze: 1 } });
    p.enemies[0].frozen = true;
    p.active.hp = 30;
    pin(p.think(), 'Permafrost');
    p.give({});
    pin(p.think(), 'skip');
  });

  // no target: radar, then the scout shot after a scan and into the unexplored
  it('fog with no enemy in sight', () => {
    const p = position({ cfg: { fogOfWar: true }, foes: [[100.5, 90.5]], ammo: { radar: 1, bazooka: 1 } });
    pin(p.think(), 'radar');
    p.give({ bazooka: 1 });
    pin(p.think(), 'unexplored');
    p.engine.radarScan = { origin: { ...p.active.pos }, pings: [{ bearing: 0.4, distance: 70 }, { bearing: -0.3, distance: 45 }] } as never;
    pin(p.think(), 'radar pings');
    p.engine.radarScan = null;
    p.put(p.enemies[0], 46.5, 70.5);
    p.look();
    p.put(p.active, 12.5, 64.5); // walk off, so the team cannot see that the place is empty now
    p.put(p.enemies[0], 100.5, 90.5);
    p.look();
    pin(p.think(), 'last seen');
  });

  // 5 7 8 with one weapon; then walking and teleporting
  it('gun game: every weapon with no shot from here', () => {
    const p = position({ cfg: { gunGame: true }, foes: [[84.5, 64.5]], ammo: {} });
    for (let gunStep = 0; gunStep < GUN_LADDER.length; gunStep++) {
      p.team.gunStep = gunStep;
      p.give({ [GUN_LADDER[gunStep]]: 1, teleport: 1 });
      // a wall between: walk towards it
      p.land(8, 119, 8, 119, 0);
      p.land(56, 57, 40, 90, 14);
      p.put(p.active, 30.5, 64.5);
      pin(p.think(), `${GUN_LADDER[gunStep]}, walking`);
      // on an islet: no walking, so teleport to a place to use it from
      p.land(22, 40, 56, 72, -12);
      p.land(29, 31, 63, 65, 0);
      pin(p.think(), `${GUN_LADDER[gunStep]}, teleporting`);
    }
  });

  // no candidates: search on foot, by teleport and by a blind shot
  it('gun game under fog: looking for the enemy', () => {
    const p = position({ cfg: { gunGame: true, fogOfWar: true }, foes: [[100.5, 90.5]], ammo: {} });
    p.team.gunStep = 0;
    p.give({ bazooka: 1, teleport: 1 });
    pin(p.think(), 'walking');
    p.land(22, 40, 56, 72, -12);
    p.land(29, 31, 63, 65, 0);
    pin(p.think(), 'teleporting');
    p.give({ bazooka: 1 });
    pin(p.think(), 'shooting blind');
  });

  // 5 6b 7 8, and the fallback throw
  it('gun game: a thrown weapon too near, and just in throwing reach', () => {
    const p = position({ cfg: { gunGame: true }, foes: [[36.5, 64.5]], ammo: {} });
    for (const gunStep of [0, 1, 3, 4]) {
      p.team.gunStep = gunStep;
      p.give({ [GUN_LADDER[gunStep]]: 1, teleport: 1 });
      p.land(8, 119, 8, 119, 0);
      p.land(33, 34, 50, 80, 9);
      p.put(p.active, 30.5, 64.5);
      p.put(p.enemies[0], 36.5, 64.5);
      pin(p.think(), `${GUN_LADDER[gunStep]}, near`);
      p.land(33, 34, 50, 80, 0);
      p.land(40, 42, 50, 80, 16);
      p.put(p.enemies[0], 55.5, 64.5);
      pin(p.think(), `${GUN_LADDER[gunStep]}, over a wall`);
      p.give({ [GUN_LADDER[gunStep]]: 1 });
      pin(p.think(), `${GUN_LADDER[gunStep]}, no teleport`);
    }
  });

  // no candidates: hitscan and bat with no place to use them from
  it('gun game: an enemy with nowhere to teleport to, and a side view', () => {
    const p = position({ cfg: { gunGame: true }, foes: [[100.5, 64.5]], ammo: {} });
    p.land(86, 118, 50, 80, -12);
    p.land(100, 100, 64, 64, 0);
    p.put(p.enemies[0], 100.5, 64.5);
    for (const gunStep of [2, 5]) {
      p.team.gunStep = gunStep;
      p.give({ [GUN_LADDER[gunStep]]: 1, teleport: 1 });
      p.land(36, 37, 40, 90, 14);
      pin(p.think(), GUN_LADDER[gunStep]);
    }
    const side = position({ cfg: { gunGame: true, gameMode: 'side' }, foes: [[84.5, 0]], friends: [[18.5, 0]], ammo: {} });
    for (const gunStep of [2, 7]) {
      side.team.gunStep = gunStep;
      side.give({ [GUN_LADDER[gunStep]]: 1, teleport: 1 });
      side.land(22, 40, 0, 0, -12);
      side.land(29, 31, 0, 0, 0);
      pin(side.think(), `side ${GUN_LADDER[gunStep]}`);
    }
  });

  // no candidates: an enemy remembered where the team cannot now see
  it('fog: going back to where an enemy was', () => {
    const side = 'side' as const;
    for (const cfg of [{}, { gunGame: true }, { gameMode: side }, { gameMode: side, gunGame: true }].map((c) => ({ ...c, fogOfWar: true }))) {
      const p = position({ cfg, me: [90.5, 64.5], foes: [[100.5, 64.5]], ammo: {} });
      if (cfg.gunGame) p.team.gunStep = 0;
      p.give({ bazooka: 1, teleport: 1 });
      p.look();
      p.put(p.active, 30.5, 64.5);
      p.look();
      p.put(p.enemies[0], 110.5, 100.5);
      p.look();
      pin(p.think(), `${cfg.gameMode ?? 'classic'} gun game ${!!cfg.gunGame}`);
      p.give({ bazooka: 1 });
      pin(p.think(), `${cfg.gameMode ?? 'classic'} gun game ${!!cfg.gunGame}, no teleport`);
    }
  });

  // no candidates: a search hop of under thirty blocks
  it('gun game under fog: a short hop back to where an enemy was', () => {
    const p = position({ cfg: { gunGame: true, fogOfWar: true }, me: [45.5, 64.5], foes: [[55.5, 64.5]], ammo: {} });
    p.team.gunStep = 0;
    p.give({ bazooka: 1, teleport: 1 });
    p.look();
    p.put(p.active, 30.5, 64.5);
    p.put(p.enemies[0], 110.5, 100.5);
    p.look();
    p.land(22, 40, 56, 72, -12);
    p.land(29, 31, 63, 65, 0);
    pin(p.think());
  });

  // no queue: the second shell picks its own target (the code of 2 and 10a)
  it('the second shotgun shell', () => {
    const p = position({ foes: [[40.5, 64.5], [42.5, 70.5]], ammo: { shotgun: 1 } });
    p.engine.selectedWeapon = 'shotgun';
    p.engine.shotgunShotsLeft = 1;
    pin(p.think(), 'at a ball');
    p.land(36, 37, 40, 90, 9);
    pin(p.think(), 'over a wall');
    for (const u of p.enemies) u.frozen = true;
    pin(p.think(), 'at nothing');
  });

  // ---- Forts ----

  /** A Forts map with the ball of the turn hung in the open air, `back` blocks from an enemy Keep. */
  const siege = (back: number, fog = false, turn = 0) => {
    const p = position({ cfg: { gameMode: 'forts', mapSize: 'medium', fortTemplate: 'twin_citadels', fogOfWar: fog }, teams: 3, generated: true, ammo: { ...ARSENAL, ...SUPERS, double_damage: 1 } });
    const keep = p.engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex !== p.active.teamIndex)!;
    const b = keep.bounds;
    const centre: Vec3 = { x: (b.minX + b.maxX + 1) / 2, y: b.maxY, z: (b.minZ + b.maxZ + 1) / 2 };
    // out from the Keep towards the middle of the map, or `turn` radians round from there
    const heading = Math.atan2(p.grid.sizeZ / 2 - centre.z, p.grid.sizeX / 2 - centre.x) + turn;
    const dx = Math.cos(heading);
    const dz = Math.sin(heading);
    p.active.pos = { x: centre.x + dx * back, y: b.maxY + 2, z: centre.z + dz * back };
    p.active.vel = { x: 0, y: 0, z: 0 };
    p.look();
    const buildingsOnly = () => p.enemies.forEach((u) => (u.frozen = true));
    /** Hits the Keep until the Keep is this damaged. */
    const batter = (times: number) => {
      for (let i = 0; i < times; i++) {
        p.engine.fortSystem!.onExplosion({ x: centre.x + dx * 4, y: b.maxY - 2 - i, z: centre.z + dz * 4 }, 4, 90, 'bazooka', p.grid);
      }
    };
    return { ...p, keep, buildingsOnly, batter };
  };

  // 0 10a 10b 10c 10d 10e 10f 10g and super weapons on buildings
  it('a Keep in throwing range', () => {
    const p = siege(24);
    p.buildingsOnly();
    pin(p.think(), 'whole');
    p.batter(3);
    pin(p.think(), 'battered');
  });

  // 10b 10c 10f: no gun shot, so the Homing Missile goes too
  it('a Keep with no guns', () => {
    const p = siege(30);
    p.buildingsOnly();
    p.give({ homing: 1, falcon: 1, airstrike: 1, napalm_strike: 1, low_gravity: 1, bazooka: 1 });
    pin(p.think());
  });

  // 0 3 3b 4 4b 5 6 6b 7 8 10a-10g and super weapons; 10f far off, and balls with buildings under fog
  it('a far Keep, and a Forts map in fog', () => {
    const far = siege(70);
    far.buildingsOnly();
    far.give({ low_gravity: 1, bazooka: 1, grenade: 1 });
    pin(far.think(), 'far');
    const fogged = siege(18, true);
    pin(fogged.think(), 'fog');
    fogged.engine.selectedWeapon = 'shotgun';
    fogged.engine.shotgunShotsLeft = 1;
    pin(fogged.think(), 'second shell');
  });

  // 0 2 3 3b 3c 4 4b 5 6 7 8 10a-10g: aim points from other sides and on ruins
  it('a ruined Keep from all round, and enemies at home', () => {
    for (const turn of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const p = siege(24, false, turn);
      p.buildingsOnly();
      pin(p.think(), `side ${turn.toFixed(2)}`);
      (p.engine.fortSystem as unknown as { buildingMap: Map<string, { state: { hp: number } }> }).buildingMap.get(p.keep.id)!.state.hp = 5;
      p.batter(9);
      pin(p.think(), `ruin ${turn.toFixed(2)}`);
    }
    const home = siege(24);
    const own = home.engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex === home.active.teamIndex)!;
    home.enemies[0].pos = { x: own.bounds.maxX + 2.5, y: own.bounds.minY + 2, z: own.pos.z };
    home.look();
    pin(home.think(), 'an enemy beside our Keep');
    home.active.pos = { x: own.bounds.maxX + 20, y: own.bounds.maxY + 3, z: own.pos.z };
    pin(home.think(), 'from our side');
  });

  // 0 10a-10g: an aim point on the face, further in, low down, and nowhere
  it('a Keep with its walls taken away', () => {
    const p = siege(24);
    p.buildingsOnly();
    const b = p.keep.bounds;
    const clear = (inset: number, fromY: number) => {
      for (let x = b.minX + inset; x <= b.maxX - inset; x++) {
        for (let z = b.minZ + inset; z <= b.maxZ - inset; z++) {
          for (let y = fromY; y <= b.maxY; y++) p.grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    };
    const shell = () => {
      for (let x = b.minX; x <= b.maxX; x++) {
        for (let z = b.minZ; z <= b.maxZ; z++) {
          if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) continue;
          for (let y = b.minY; y <= b.maxY; y++) p.grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    };
    for (let y = b.minY; y <= b.maxY; y++) {
      for (let z = b.minZ; z <= b.maxZ; z++) for (let x = b.minX; x <= b.maxX; x++) p.grid.set(x, y, z, VoxelMaterial.ROCK);
    }
    pin(p.think(), 'solid');
    clear(0, b.minY + 2);
    pin(p.think(), 'only the footing');
    for (let y = b.minY + 2; y <= b.maxY; y++) {
      for (let z = b.minZ; z <= b.maxZ; z++) for (let x = b.minX; x <= b.maxX; x++) p.grid.set(x, y, z, VoxelMaterial.ROCK);
    }
    shell();
    pin(p.think(), 'no outer wall');
    clear(0, b.minY);
    pin(p.think(), 'nothing left');
  });

  // 10a: a building nearly down, a friend in the way or in the blast
  it('gun shots at a Keep', () => {
    const p = siege(24);
    p.buildingsOnly();
    p.give({ shotgun: 1, smg: 1, sniper: 1 });
    const { buildingMap } = p.engine.fortSystem as unknown as { buildingMap: Map<string, { state: { hp: number } }> };
    buildingMap.get(p.keep.id)!.state.hp = 5;
    pin(p.think(), 'nearly down');
    const aim = computeBuildingExteriorAimPoint(p.keep, p.active.pos, p.grid);
    const along = (f: number) => ({
      x: p.active.pos.x + (aim.x - p.active.pos.x) * f,
      y: p.active.pos.y + (aim.y - p.active.pos.y) * f,
      z: p.active.pos.z + (aim.z - p.active.pos.z) * f,
    });
    p.mates[0].pos = along(0.5);
    pin(p.think(), 'a friend in the way');
    p.mates[0].pos = { ...aim, z: aim.z + 2.5 };
    pin(p.think(), 'a friend by the wall');
    p.mates[0].alive = false;
    p.active.pos = along(0.93);
    pin(p.think(), 'right up against it');
  });

  // 1 to 9 and 10a-10g with a building inside the blast, so each of those scores has to count it
  it.each(['their', 'our'])('enemy balls beside %s Keep', (whose) => {
    const p = siege(24);
    const keep = p.engine.forts!.buildings.find((k) => k.kind === 'keep' && (k.teamIndex === p.active.teamIndex) === (whose === 'our'))!;
    const b = keep.bounds;
    const y = b.minY;
    const z = (b.minZ + b.maxZ + 1) / 2;
    const out = b.maxX + 1 < p.grid.sizeX / 2 ? 1 : -1;
    const face = out > 0 ? b.maxX + 1 : b.minX;
    // a level yard in front of the Keep
    for (let d = 0; d < 48; d++) {
      for (let dz = -6; dz <= 6; dz++) {
        for (let h = 1; h < p.grid.sizeY; h++) p.grid.set(face + out * d, h, z + dz, h < y ? VoxelMaterial.ROCK : VoxelMaterial.AIR);
      }
    }
    const stand = (u: UnitState, d: number, dz = 0) => {
      u.pos = { x: face + out * d, y: y + UNIT_COLLISION_RADIUS, z: z + dz };
      u.vel = { x: 0, y: 0, z: 0 };
    };
    stand(p.enemies[0], 1.5);
    stand(p.enemies[1], 2, 4);
    for (const u of p.enemies.slice(2)) u.alive = false;
    p.give({ ...ARSENAL, ...SUPERS });
    for (const d of [3.3, 16, 30]) {
      stand(p.active, d);
      p.look();
      pin(p.think(), `from ${d}`);
    }
    // a wall across the yard: the Homing Missile alone goes over it, and counts the Keep in its blast
    for (let dz = -6; dz <= 6; dz++) for (let h = 0; h < 6; h++) p.grid.set(face + out * 9, y + h, z + dz, VoxelMaterial.ROCK);
    p.give({ homing: 1 });
    stand(p.active, 16);
    p.look();
    pin(p.think(), 'homing over a wall');
  });

  // 10a and super weapons: no shot where the blast would reach a building of our own
  it('a Keep of ours right beside theirs', () => {
    const p = siege(24);
    p.buildingsOnly();
    p.give({ shotgun: 1, sniper: 1, ...SUPERS });
    const { buildingMap } = p.engine.fortSystem as unknown as { buildingMap: Map<string, { state: FortBuildingState }> };
    const own = p.engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex === p.active.teamIndex)!;
    const { bounds } = p.keep;
    const depth = bounds.maxZ - bounds.minZ + 1;
    for (const side of [1, -1]) {
      Object.assign(buildingMap.get(own.id)!.state, {
        bounds: { ...bounds, minZ: bounds.minZ + side * depth, maxZ: bounds.maxZ + side * depth },
      });
      pin(p.think(), `side ${side}`);
    }
  });

  // 10a sniper and the second shell: a building of our own in the splash, and nothing else to stop them
  it('a Keep of ours where theirs stands', () => {
    const p = siege(24);
    p.buildingsOnly();
    p.give({ shotgun: 1, sniper: 1 });
    const { buildingMap } = p.engine.fortSystem as unknown as { buildingMap: Map<string, { state: FortBuildingState }> };
    const own = p.engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex === p.active.teamIndex)!;
    buildingMap.get(own.id)!.state.bounds = { ...p.keep.bounds };
    pin(p.think(), 'first shell');
    p.engine.selectedWeapon = 'shotgun';
    p.engine.shotgunShotsLeft = 1;
    pin(p.think(), 'second shell');
  });

  // 10a-10g: what only the nearest building gets
  it('two Keeps side by side', () => {
    const p = siege(24);
    p.buildingsOnly();
    const { buildingMap } = p.engine.fortSystem as unknown as { buildingMap: Map<string, { state: FortBuildingState }> };
    const other = p.engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex !== p.active.teamIndex && b.id !== p.keep.id)!;
    const { bounds, pos } = p.keep;
    Object.assign(buildingMap.get(other.id)!.state, {
      bounds: { ...bounds, minZ: bounds.minZ + 16, maxZ: bounds.maxZ + 16 },
      pos: { ...pos, z: pos.z + 16 },
    });
    pin(p.think());
  });

  // not a candidate section: the free Forts action taken before the shot (FortActions)
  // the last run opens every site to the team, to get as far as choosing between equal counts
  it.each([
    ['twin_citadels', false, false],
    ['twin_citadels', true, false],
    ['siege_causeway', false, false],
    ['highland_bastion', false, false],
    ['highland_bastion', false, true],
  ] as const)('what it builds, upgrades and repairs (%s, fog %s, every site %s)', (fortTemplate, fogOfWar, everySite) => {
    const p = position({ cfg: { gameMode: 'forts', mapSize: 'medium', fortTemplate, fogOfWar }, generated: true });
    const { engine } = p;
    const forts = engine.fortSystem!;
    const team = engine.activeTeamIndex;
    for (const id of Object.keys(p.team.ammo) as WeaponId[]) p.team.ammo[id] = Infinity;
    const actions = [];
    const enemiesOfMine = () => engine.forts!.buildings.filter((b) => b.alive && b.teamIndex === team && b.kind !== 'keep');
    for (let turn = 0; turn < 24; turn++) {
      // late on, batter what was built (and then the Keep), so there is something to repair
      if (turn === 14 || turn === 18 || turn === 21) {
        const hurt = turn === 21 ? [forts.getKeepForTeam(team)!] : enemiesOfMine();
        for (const b of hurt) forts.onExplosion(b.pos, 3, turn === 21 ? 200 : 60, 'bazooka', engine.grid);
      }
      forts.onTurnStart(team, engine.rng, p.team.ammo);
      if (everySite) {
        const { slots } = forts as unknown as { slots: { connectedTeams: number[] }[] };
        for (const s of slots) if (!s.connectedTeams.includes(team)) s.connectedTeams.push(team);
      }
      // balls of both sides standing on sites, which a build or an upgrade must not bury
      const sites = engine.forts!.slots.filter((s) => s.connectedTeams.includes(team) && !s.isKeep);
      [...p.mates, p.enemies[0]].forEach((u, i) => {
        const site = sites[(turn + i * 2) % sites.length];
        if (site) u.pos = { x: site.x, y: site.y + 1, z: site.z };
      });
      // and an enemy a few steps to the side of where a bridge would run
      const from = sites.find((s) => s.bridgeTargetSlotId);
      const to = from && engine.forts!.slots.find((s) => s.id === from.bridgeTargetSlotId);
      if (from && to && turn % 2 === 0) {
        const along = Math.hypot(to.x - from.x, to.z - from.z);
        p.enemies[0].pos = {
          x: (from.x + to.x) / 2 - ((to.z - from.z) / along) * 9,
          y: from.y,
          z: (from.z + to.z) / 2 + ((to.x - from.x) / along) * 9,
        };
        p.look();
      }
      const action = new CpuPlanner().tick(engine).fortAction ?? null;
      actions.push(action);
      if (action?.action === 'build') engine.fortActionBuild(action.slotId, action.building);
      if (action?.action === 'upgrade') engine.fortActionUpgrade(action.buildingId);
      if (action?.action === 'repair') engine.fortActionRepair(action.buildingId);
      engine.drainEvents();
    }
    expect(actions).toMatchSnapshot();
  });

  // the fallback throw keeps off our own buildings
  it('no shot but beside our own Keep', () => {
    const p = siege(24);
    const own = p.engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex === p.active.teamIndex)!;
    const b = own.bounds;
    p.active.pos = { x: b.maxX + 12, y: b.maxY + 2, z: own.pos.z };
    p.enemies[0].pos = { x: b.maxX + 0.5, y: b.minY + 2, z: own.pos.z };
    for (const u of p.enemies.slice(1)) u.alive = false;
    p.give({ bazooka: 1 });
    p.look();
    pin(p.think());
  });

  // the scout shot keeps off our own buildings, and tries the harder throws of an angle after one that would hurt
  it.each([0, 4.8])('a scout shot by our own Keep, from %s radians round', (round) => {
    const p = position({ cfg: { gameMode: 'forts', mapSize: 'medium', fortTemplate: 'twin_citadels', fogOfWar: true }, teams: 3, generated: true, ammo: { bazooka: 1 } });
    const own = p.engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex === p.active.teamIndex)!;
    p.active.pos = { x: own.pos.x + Math.cos(round) * 8, y: own.bounds.maxY + 2, z: own.pos.z + Math.sin(round) * 8 };
    p.look();
    p.engine.radarScan = { origin: { ...p.active.pos }, pings: [{ bearing: round + Math.PI, distance: 6 }] } as never;
    pin(p.think());
  });

  // 0: Permafrost counts the enemies there are, not only those in sight
  it('outnumbered by enemies out of sight', () => {
    const p = position({ cfg: { fogOfWar: true }, foes: [[100.5, 90.5], [104.5, 90.5], [100.5, 100.5]], ammo: { freeze: 1, bazooka: 1 } });
    p.mates[0].alive = false;
    p.look();
    pin(p.think());
  });

  // Keep this last, and run the whole file: it looks over what all the cases above put in a queue,
  // so picked out alone with -t it finds nothing.
  it('the cases above put every weapon the planner knows in a queue, at balls and at buildings', () => {
    const has = (weaponId: WeaponId, atBall?: boolean) =>
      considered.some((c) => c.weaponId === weaponId && (atBall === undefined || (c.targetUnitId !== '') === atBall));
    const missing = [
      ...Object.entries(AT_BALLS).flatMap(([s, ids]) => ids.filter((id) => !has(id, true)).map((id) => `${s} ${id}`)),
      ...Object.entries(AT_BUILDINGS).flatMap(([s, ids]) => ids.filter((id) => !has(id, false)).map((id) => `${s} ${id}`)),
      ...Object.entries(OTHERS).flatMap(([s, ids]) => ids.filter((id) => !has(id)).map((id) => `${s} ${id}`)),
    ];
    expect(missing, 'no case puts these in a queue (run the whole file, not this test alone)').toEqual([]);
    const listed = new Set([AT_BALLS, AT_BUILDINGS, OTHERS].flatMap((list) => Object.values(list).flat()));
    const unlisted = [...new Set(considered.map((c) => c.weaponId))].filter((id) => !listed.has(id));
    expect(unlisted, 'add these to AT_BALLS, AT_BUILDINGS or OTHERS').toEqual([]);
  });
});
