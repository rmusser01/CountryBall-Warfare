import { describe, it, expect } from 'vitest';
import { ROSTER, getNationDef, pickQuip } from '../../src/sim/game/Roster';
import { MAP_SIZE_PRESETS, getMapSizePreset } from '../../src/sim/game/Types';
import {
  WEAPONS,
  WEAPON_ORDER,
  QUICK_BAR_WEAPONS,
  WEAPON_CATEGORIES,
  createInitialTeamAmmo,
  SUPER_WEAPONS,
} from '../../src/sim/game/Weapons';

describe('Roster & Weapons definitions', () => {
  it('defines exactly 26 nations including 4 non-spherical shapes', () => {
    expect(ROSTER).toHaveLength(26);
    const nonSpheres = ROSTER.filter((n) => n.shape !== 'sphere').map((n) => n.id).sort();
    expect(nonSpheres).toEqual(['israel', 'kazakhstan', 'nepal', 'reichtangle']);
  });

  const NEW_IDS = ['spain', 'mexico', 'netherlands', 'switzerland', 'greece', 'turkey', 'egypt', 'india', 'australia', 'south_korea'];

  it('appends the ten new spherical nations, each with its own prop and full quips', () => {
    expect(ROSTER.slice(16).map((n) => n.id)).toEqual(NEW_IDS);
    expect(new Set(ROSTER.map((n) => n.id)).size).toBe(ROSTER.length);
    expect(new Set(ROSTER.slice(16).map((n) => n.accessory)).size).toBe(10);
    for (const id of NEW_IDS) {
      const n = getNationDef(id);
      expect(n.shape).toBe('sphere');
      expect(n.accessory).not.toBe('none');
      for (const cat of ['fire', 'hurt', 'drown', 'victory', 'crate'] as const) {
        expect(n.quips[cat]).toHaveLength(2);
        expect(n.quips[cat].every((q) => q.length > 0)).toBe(true);
      }
    }
    expect(getNationDef('australia').upsideDown).toBe(true);
    expect(getNationDef('south_korea').name).toBe('South Korea');
  });

  it('enforces Poland upside-down flag rule and valid hitbox proportions', () => {
    const poland = getNationDef('poland');
    expect(poland.upsideDown).toBe(true);
    expect(poland.accessory).toBe('plunger');

    const reichtangle = getNationDef('reichtangle');
    expect(reichtangle.capsuleHeight).toBeGreaterThan(poland.capsuleHeight);
    expect(reichtangle.capsuleHeight).toBeLessThanOrEqual(3.5);
  });

  it('picks quips deterministically with custom rng', () => {
    const quip = pickQuip('poland', 'hurt', () => 0, {});
    expect(quip.length).toBeGreaterThan(0);
  });

  it('defines Small, Medium, and Large map size presets with backward-compatible default', () => {
    expect(MAP_SIZE_PRESETS.small).toMatchObject({ sizeX: 128, sizeY: 64, sizeZ: 128, initialWaterLevel: 6.0 });
    expect(MAP_SIZE_PRESETS.medium).toMatchObject({ sizeX: 192, sizeY: 72, sizeZ: 192, initialWaterLevel: 7.0 });
    expect(MAP_SIZE_PRESETS.large).toMatchObject({ sizeX: 256, sizeY: 80, sizeZ: 256, initialWaterLevel: 8.0 });
    expect(getMapSizePreset(undefined).id).toBe('small');
    expect(getMapSizePreset('large').sizeX).toBe(256);
  });

  it('defines 52 weapons across 5 categories with spec-compliant ammo, renames, and quick bar', () => {
    expect(WEAPON_ORDER).toHaveLength(52);
    expect(QUICK_BAR_WEAPONS).toHaveLength(9);
    expect(WEAPON_CATEGORIES).toHaveLength(5);
    expect(WEAPON_CATEGORIES.map((c) => c.weapons.length)).toEqual([7, 15, 7, 17, 6]);

    const categorizedIds = WEAPON_CATEGORIES.flatMap((c) => [...c.weapons]);
    expect(categorizedIds).toHaveLength(52);
    expect(new Set(categorizedIds).size).toBe(52);
    expect(WEAPON_ORDER).toEqual(categorizedIds);

    expect(WEAPON_CATEGORIES[0].weapons).toEqual([
      'bazooka',
      'mortar',
      'homing',
      'falcon',
      'airstrike',
      'napalm_strike',
      'torpedo',
    ]);
    expect(WEAPON_CATEGORIES[1].weapons).toEqual([
      'grenade',
      'cluster',
      'banana',
      'holy_grenade',
      'poland_rocket',
      'molotov',
      'mustard_gas',
      'sticky_clay',
      'depth_charge',
      'ram',
      'hussar',
      'babushka',
      'bison',
      'dynamite',
      'mine',
    ]);
    expect(WEAPON_CATEGORIES[2].weapons).toEqual([
      'shotgun',
      'sniper',
      'smg',
      'bat',
      'uppercut',
      'poke',
      'battle_axe',
    ]);
    expect(WEAPON_CATEGORIES[3].weapons).toEqual([
      'blowtorch',
      'drill',
      'jetpack',
      'pogo',
      'rope',
      'teleport',
      'girder',
      'parachute',
      'freeze',
      'low_gravity',
      'double_damage',
      'radar',
      'running_shoes',
      'ice_shoes',
      'water_shoes',
      'climbing_shoes',
      'scuba',
    ]);
    expect(WEAPON_CATEGORIES[4]).toMatchObject({ id: 'super', label: 'Super Weapons', accent: '#facc15' });
    expect(WEAPON_CATEGORIES[4].weapons).toEqual([...SUPER_WEAPONS]);
    expect(SUPER_WEAPONS).toEqual(['obelisk', 'orbital_laser', 'bomb_500kg', 'meteor_barrage', 'earthquake', 'nuke']);
    expect(WEAPON_ORDER.slice(46)).toEqual([...SUPER_WEAPONS]);

    // Verify renamed display metadata while preserving internal WeaponId keys
    expect(WEAPONS.banana.name).toBe('Potassium Cluster');
    expect(WEAPONS.banana.shortName).toBe('POT');
    expect(WEAPONS.banana.tip).toBe('High-bounce potassium chaos! Splits into 6 bouncing mini-clusters.');
    expect(WEAPONS.holy_grenade.name).toBe('Sacred Choir Orb');
    expect(WEAPONS.holy_grenade.shortName).toBe('ORB');
    expect(WEAPONS.holy_grenade.tip).toBe('Sings a celestial choir before carving a massive 8.5-voxel crater.');

    const ammo = createInitialTeamAmmo();
    expect(ammo.bazooka).toBe(Infinity);
    expect(ammo.mortar).toBe(3);
    expect(ammo.homing).toBe(2);
    expect(ammo.falcon).toBe(2);
    expect(ammo.airstrike).toBe(2);
    expect(ammo.napalm_strike).toBe(1);
    expect(ammo.grenade).toBe(Infinity);
    expect(ammo.cluster).toBe(3);
    expect(ammo.banana).toBe(1);
    expect(ammo.holy_grenade).toBe(1);
    expect(ammo.poland_rocket).toBe(1);
    expect(ammo.molotov).toBe(3);
    expect(ammo.mustard_gas).toBe(2);
    expect(ammo.sticky_clay).toBe(3);
    expect(ammo.ram).toBe(2);
    expect(ammo.hussar).toBe(1);
    expect(ammo.babushka).toBe(2);
    expect(ammo.bison).toBe(1);
    expect(ammo.dynamite).toBe(2);
    expect(ammo.mine).toBe(3);
    expect(ammo.shotgun).toBe(Infinity);
    expect(ammo.sniper).toBe(3);
    expect(ammo.smg).toBe(3);
    expect(ammo.bat).toBe(Infinity);
    expect(ammo.uppercut).toBe(Infinity);
    expect(ammo.poke).toBe(Infinity);
    expect(ammo.battle_axe).toBe(2);
    expect(ammo.blowtorch).toBe(3);
    expect(ammo.drill).toBe(3);
    expect(ammo.jetpack).toBe(2);
    expect(ammo.pogo).toBe(2);
    expect(ammo.teleport).toBe(2);
    expect(ammo.girder).toBe(3);
    expect(ammo.parachute).toBe(3);
    expect(ammo.freeze).toBe(1);
    expect(ammo.low_gravity).toBe(2);
    expect(ammo.double_damage).toBe(1);

    expect(WEAPONS.bazooka.maxSpeed).toBe(48);
    expect(WEAPONS.mortar.maxSpeed).toBe(58);
    expect(WEAPONS.holy_grenade.blastRadius).toBe(8.5);
    expect(WEAPONS.holy_grenade.maxDamage).toBe(95);
    expect(WEAPONS.shotgun.shotsPerTurn).toBe(2);
    expect(WEAPONS.dynamite.retreatSeconds).toBe(5);
    expect(WEAPONS.mine.retreatSeconds).toBe(3);

    // Verify all 8 Wave 1 weapon definitions
    expect(WEAPONS.smg).toMatchObject({
      category: 'precision',
      name: 'Submachine Gun',
      shortName: 'SMG',
      blastRadius: 0.9,
      maxDamage: 5,
      knockbackStrength: 6,
    });
    expect(WEAPONS.uppercut).toMatchObject({
      category: 'precision',
      name: 'Dragon Uppercut',
      shortName: 'UPR',
      blastRadius: 2.2,
      maxDamage: 30,
      knockbackStrength: 32,
    });
    expect(WEAPONS.poke).toMatchObject({
      category: 'precision',
      name: 'Diplomatic Poke',
      shortName: 'POK',
      blastRadius: 0,
      maxDamage: 0,
      knockbackStrength: 16,
    });
    expect(WEAPONS.battle_axe).toMatchObject({
      category: 'precision',
      name: 'Nordic Battle Axe',
      shortName: 'AXE',
      blastRadius: 0,
      maxDamage: 50,
      knockbackStrength: 12,
    });
    expect(WEAPONS.molotov).toMatchObject({
      category: 'explosives',
      name: 'Molotov Cocktail',
      shortName: 'MOL',
      blastRadius: 1.8,
      maxDamage: 10,
      knockbackStrength: 10,
      windFactor: 0.15,
      chargeable: true,
      minSpeed: 10,
      maxSpeed: 36,
    });
    expect(WEAPONS.napalm_strike).toMatchObject({
      category: 'artillery',
      name: 'Napalm Strike',
      shortName: 'NAP',
      blastRadius: 2.0,
      maxDamage: 12,
      knockbackStrength: 10,
      windFactor: 0.75,
    });
    expect(WEAPONS.mustard_gas).toMatchObject({
      category: 'explosives',
      name: 'Mustard Canister',
      shortName: 'GAS',
      blastRadius: 5.5,
      maxDamage: 5,
      knockbackStrength: 0,
      bounces: true,
      bounceRestitution: 0.45,
      hasFuse: true,
      defaultFuse: 3,
      chargeable: true,
    });
    expect(WEAPONS.sticky_clay).toMatchObject({
      category: 'explosives',
      name: 'Sticky Clay',
      shortName: 'STK',
      blastRadius: 5.0,
      maxDamage: 55,
      knockbackStrength: 28,
      bounces: false,
      hasFuse: true,
      defaultFuse: 3,
      chargeable: true,
    });

    // Verify all 5 Wave 2 Critter weapon definitions
    expect(WEAPONS.ram).toMatchObject({
      id: 'ram',
      category: 'explosives',
      name: 'Woolly Ram',
      shortName: 'RAM',
      initialAmmo: 2,
      blastRadius: 6.5,
      maxDamage: 75,
      knockbackStrength: 34,
      windFactor: 0,
      bounces: false,
      bounceRestitution: 0,
      hasFuse: false,
      defaultFuse: 8,
      chargeable: false,
      minSpeed: 0,
      maxSpeed: 0,
      shotsPerTurn: 1,
      retreatSeconds: 0,
      tip: 'Hops across terrain and bounces off walls. Press [F] again to detonate!',
    });
    expect(WEAPONS.hussar).toMatchObject({
      id: 'hussar',
      category: 'explosives',
      name: 'Winged Hussar',
      shortName: 'HSR',
      initialAmmo: 1,
      blastRadius: 7.0,
      maxDamage: 80,
      knockbackStrength: 36,
      windFactor: 0,
      bounces: false,
      bounceRestitution: 0,
      hasFuse: false,
      defaultFuse: 8,
      chargeable: false,
      minSpeed: 0,
      maxSpeed: 0,
      shotsPerTurn: 1,
      retreatSeconds: 0,
      tip: 'Launches hopping; press [F] to unfold wings and fly with [WASD/Arrows]!',
    });
    expect(WEAPONS.babushka).toMatchObject({
      id: 'babushka',
      category: 'explosives',
      name: 'Babushka Walker',
      shortName: 'BAB',
      initialAmmo: 2,
      blastRadius: 6.0,
      maxDamage: 70,
      knockbackStrength: 32,
      windFactor: 0,
      bounces: false,
      bounceRestitution: 0,
      hasFuse: false,
      defaultFuse: 5.5,
      chargeable: false,
      minSpeed: 0,
      maxSpeed: 0,
      shotsPerTurn: 1,
      retreatSeconds: 0,
      tip: 'Shuffles stubbornly forward and detonates on enemy contact or after 5.5s.',
    });
    expect(WEAPONS.bison).toMatchObject({
      id: 'bison',
      category: 'explosives',
      name: 'Bison Stampede',
      shortName: 'BSN',
      initialAmmo: 1,
      blastRadius: 4.5,
      maxDamage: 45,
      knockbackStrength: 24,
      windFactor: 0,
      bounces: false,
      bounceRestitution: 0,
      hasFuse: false,
      defaultFuse: 6,
      chargeable: false,
      minSpeed: 0,
      maxSpeed: 0,
      shotsPerTurn: 1,
      retreatSeconds: 0,
      tip: 'Unleashes 3 charging bison that smash straight into enemies or walls.',
    });
    expect(WEAPONS.falcon).toMatchObject({
      id: 'falcon',
      category: 'artillery',
      name: 'Carrier Falcon',
      shortName: 'FLC',
      initialAmmo: 2,
      blastRadius: 5.0,
      maxDamage: 55,
      knockbackStrength: 26,
      windFactor: 0,
      bounces: false,
      bounceRestitution: 0,
      hasFuse: false,
      defaultFuse: 10,
      chargeable: false,
      minSpeed: 0,
      maxSpeed: 0,
      shotsPerTurn: 1,
      retreatSeconds: 0,
      tip: 'Left-click target to lock beacon, then press [F] to fly over cliffs!',
    });

    // Verify all 5 Wave 3 Tactical Utility & Buff weapon definitions
    const sharedUtilityZeroes = {
      category: 'utility',
      chargeable: false,
      shotsPerTurn: 1,
      retreatSeconds: 0,
      windFactor: 0,
      bounces: false,
      bounceRestitution: 0,
      hasFuse: false,
      defaultFuse: 0,
      minSpeed: 0,
      maxSpeed: 0,
      blastRadius: 0,
      maxDamage: 0,
      knockbackStrength: 0,
    };

    expect(WEAPONS.girder).toMatchObject({
      ...sharedUtilityZeroes,
      id: 'girder',
      name: 'Steel Bridge',
      shortName: 'BRG',
      initialAmmo: 3,
      tip: 'Free action (1/turn): click to place destructible bridge/ramp/wall. [R] rotate, [G] shape.',
    });
    expect(WEAPONS.parachute).toMatchObject({
      ...sharedUtilityZeroes,
      id: 'parachute',
      name: 'Glide Chute',
      shortName: 'CHT',
      initialAmmo: 3,
      tip: 'Free action (1/turn): press [F] in air or arm on ground to auto-glide off ledges.',
    });
    expect(WEAPONS.freeze).toMatchObject({
      ...sharedUtilityZeroes,
      id: 'freeze',
      name: 'Permafrost Shell',
      shortName: 'FRZ',
      initialAmmo: 1,
      tip: 'Encases your whole team in invulnerable ice armor for 1 round (ends turn).',
    });
    expect(WEAPONS.low_gravity).toMatchObject({
      ...sharedUtilityZeroes,
      id: 'low_gravity',
      name: 'Lunar Boots',
      shortName: 'LNR',
      initialAmmo: 2,
      tip: 'Free action (1/turn): halves gravity for huge jumps and lofted shots this turn.',
    });
    expect(WEAPONS.double_damage).toMatchObject({
      ...sharedUtilityZeroes,
      id: 'double_damage',
      name: 'Overcharge',
      shortName: 'OVR',
      initialAmmo: 1,
      tip: 'Free action (1/turn): doubles all outgoing weapon & blast damage this turn!',
    });
  });

  it('defines 6 crate-only super weapons with spec-compliant metadata', () => {
    const sharedSuper = {
      category: 'super',
      initialAmmo: 0,
      chargeable: false,
      shotsPerTurn: 1,
      retreatSeconds: 0,
      windFactor: 0,
      bounces: false,
      bounceRestitution: 0,
      hasFuse: false,
      defaultFuse: 0,
      minSpeed: 0,
      maxSpeed: 0,
    };
    expect(WEAPONS.obelisk).toMatchObject({
      ...sharedSuper,
      id: 'obelisk',
      name: 'Marble Obelisk',
      shortName: 'OBL',
      blastRadius: 6.0,
      maxDamage: 75,
      knockbackStrength: 30,
      tip: 'Crate-only super: click to drop a colossal marble obelisk that slams down repeatedly.',
    });
    expect(WEAPONS.earthquake).toMatchObject({
      ...sharedSuper,
      id: 'earthquake',
      name: 'Tectonic Tremor',
      shortName: 'EQK',
      blastRadius: 0,
      maxDamage: 0,
      knockbackStrength: 0,
      tip: 'Crate-only super: shakes the whole island for 3 seconds, sliding everyone toward the edges.',
    });
    expect(WEAPONS.nuke).toMatchObject({
      ...sharedSuper,
      id: 'nuke',
      name: 'Fallout Surge',
      shortName: 'NUK',
      blastRadius: 0,
      maxDamage: 5,
      knockbackStrength: 0,
      tip: 'Crate-only super: poisons all enemies and raises the ocean by 3.5 voxels.',
    });
    expect(WEAPONS.meteor_barrage).toMatchObject({
      ...sharedSuper,
      id: 'meteor_barrage',
      name: 'Meteor Barrage',
      shortName: 'MTR',
      blastRadius: 4.5,
      maxDamage: 45,
      knockbackStrength: 24,
      tip: 'Crate-only super: rains blazing meteors across the island.',
    });
    expect(WEAPONS.orbital_laser).toMatchObject({
      ...sharedSuper,
      id: 'orbital_laser',
      name: 'Orbital Laser',
      shortName: 'LSR',
      blastRadius: 3.6,
      maxDamage: 85,
      knockbackStrength: 14,
      tip: 'Crate-only super: click to lock a satellite beam that burns straight down.',
    });
    expect(WEAPONS.bomb_500kg).toMatchObject({
      ...sharedSuper,
      id: 'bomb_500kg',
      name: '500KG Bomb',
      shortName: '500',
      blastRadius: 10.0,
      maxDamage: 100,
      knockbackStrength: 48,
      tip: 'Crate-only super: click to call in a 500KG bomb. Get well clear!',
    });
  });

  it('grants super weapon ammo only in sandbox mode', () => {
    const defaults = createInitialTeamAmmo();
    const crates = createInitialTeamAmmo('crates');
    const off = createInitialTeamAmmo('off');
    const sandbox = createInitialTeamAmmo('sandbox');

    for (const id of SUPER_WEAPONS) {
      expect(WEAPONS[id].initialAmmo).toBe(0);
      expect(defaults[id]).toBe(0);
      expect(crates[id]).toBe(0);
      expect(off[id]).toBe(0);
      expect(sandbox[id]).toBe(1);
    }

    // Non-super weapons are unaffected by the mode
    expect(sandbox.bazooka).toBe(Infinity);
    expect(sandbox.mortar).toBe(3);
    expect(off.double_damage).toBe(1);
  });
});
