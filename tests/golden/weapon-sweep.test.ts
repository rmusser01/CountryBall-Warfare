// Every weapon used once, hashed. If you changed gameplay on purpose, run
// `npx vitest run tests/golden -u` and commit the new hashes; if you did not,
// your change altered the game.
import { describe, expect, it } from 'vitest';
import type { WeaponId } from '../../src/sim/game/Types';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { recordWeapon } from './record';

/** What shows that a weapon did its job, as minimum counts. The rest explode. */
const BUFF = { BUFF_ACTIVATED: 1 };
const EFFECTS: Partial<Record<WeaponId, Record<string, number>>> = {
  // More than one explosion: the parent split.
  mortar: { EXPLOSION: 2 },
  cluster: { EXPLOSION: 2 },
  banana: { EXPLOSION: 2 },
  airstrike: { EXPLOSION: 5 },
  napalm_strike: { FIRE_SHATTER: 5 },
  meteor_barrage: { EXPLOSION: 5 },
  holy_grenade: { HOLY_CHOIR: 1, EXPLOSION: 1 },
  poland_rocket: { POLAND_ROCKET_APEX: 1, EXPLOSION: 1 },
  molotov: { FIRE_SHATTER: 1 },
  mustard_gas: { GAS_RELEASE: 1 },
  sticky_clay: { STICKY_ATTACH: 1, EXPLOSION: 1 },
  hussar: { CRITTER_WING_DEPLOY: 1, EXPLOSION: 1 },
  bison: { CRITTER_LAUNCH: 3, EXPLOSION: 1 },
  mine: { MINE_TRIGGERED: 1, EXPLOSION: 1 },
  shotgun: { SHOTGUN_TRACE: 2, 'UNIT_DAMAGED:shotgun:foe': 1 },
  sniper: { 'UNIT_DAMAGED:sniper:foe': 1 },
  smg: { 'UNIT_DAMAGED:smg:foe': 1 },
  bat: { 'UNIT_DAMAGED:bat:foe': 1 },
  uppercut: { 'UNIT_DAMAGED:uppercut:foe': 1 },
  poke: { MELEE_STRIKE: 1 }, // does no damage, only shoves
  battle_axe: { 'UNIT_DAMAGED:battle_axe:foe': 1 },
  blowtorch: { 'UNIT_DAMAGED:blowtorch:foe': 1, DUG: 1 },
  drill: { DUG: 1 },
  jetpack: { ROSE: 1 },
  pogo: { JUMP: 2 },
  rope: { ROPE_HELD: 1 }, // the latch sends no event
  teleport: { TELEPORT: 1 },
  girder: { BRIDGE_PLACED: 1 },
  parachute: { CHUTE_DEPLOYED: 1 },
  scuba: { BUFF_ACTIVATED: 1, SWAM: 1, SURFACED: 1 },
  torpedo: { 'UNIT_DAMAGED:torpedo:foe': 1 },
  depth_charge: { 'UNIT_DAMAGED:depth_charge:foe': 1 },
  freeze: BUFF,
  low_gravity: BUFF,
  double_damage: BUFF,
  radar: BUFF,
  running_shoes: BUFF,
  ice_shoes: BUFF,
  water_shoes: BUFF,
  climbing_shoes: BUFF,
  obelisk: { OBELISK_SLAM: 1 },
  orbital_laser: { LASER_TICK: 1 },
  bomb_500kg: { BOMB_EMBEDDED: 1, EXPLOSION: 1 },
  earthquake: { EARTHQUAKE_TICK: 1 },
  nuke: { NUKE_DETONATED: 1 },
};

/** `stats.shotsFired` after the turn, which no hash covers: the weapons that count and those that don't. */
const SHOTS: Partial<Record<WeaponId, number>> = {
  smg: 1, blowtorch: 1, drill: 1, ram: 1, hussar: 1, babushka: 1, bison: 1, falcon: 1,
  jetpack: 0, pogo: 0, freeze: 0, low_gravity: 0, double_damage: 0, radar: 0,
  running_shoes: 0, ice_shoes: 0, water_shoes: 0, climbing_shoes: 0, scuba: 0,
};

describe('recorded weapons', () => {
  it.each(Object.keys(WEAPONS) as WeaponId[])('%s fires and replays exactly', (id) => {
    const r = recordWeapon(id);
    expect(r.fired || id === 'teleport').toBe(true); // teleport reports its own event
    for (const [what, min] of Object.entries(EFFECTS[id] ?? { EXPLOSION: 1 })) {
      expect(r.seen[what] ?? 0, what).toBeGreaterThanOrEqual(min);
    }
    if (id in SHOTS) expect(r.shots, 'shotsFired').toBe(SHOTS[id]);
    expect(r.hash).toMatchSnapshot();
  }, 60_000);
});
