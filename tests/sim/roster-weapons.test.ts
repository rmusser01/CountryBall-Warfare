import { describe, it, expect } from 'vitest';
import { ROSTER, getNationDef, pickQuip } from '../../src/sim/game/Roster';
import { MAP_SIZE_PRESETS, getMapSizePreset } from '../../src/sim/game/Types';
import {
  WEAPONS,
  WEAPON_ORDER,
  QUICK_BAR_WEAPONS,
  WEAPON_CATEGORIES,
  createInitialTeamAmmo,
} from '../../src/sim/game/Weapons';

describe('Roster & Weapons definitions', () => {
  it('defines exactly 16 canon nations including 4 non-spherical shapes', () => {
    expect(ROSTER).toHaveLength(16);
    const nonSpheres = ROSTER.filter((n) => n.shape !== 'sphere').map((n) => n.id).sort();
    expect(nonSpheres).toEqual(['israel', 'kazakhstan', 'nepal', 'reichtangle']);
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
    const quip = pickQuip('poland', 'hurt', () => 0);
    expect(quip.length).toBeGreaterThan(0);
  });

  it('defines Small, Medium, and Large map size presets with backward-compatible default', () => {
    expect(MAP_SIZE_PRESETS.small).toMatchObject({ sizeX: 128, sizeY: 64, sizeZ: 128, initialWaterLevel: 6.0 });
    expect(MAP_SIZE_PRESETS.medium).toMatchObject({ sizeX: 192, sizeY: 72, sizeZ: 192, initialWaterLevel: 7.0 });
    expect(MAP_SIZE_PRESETS.large).toMatchObject({ sizeX: 256, sizeY: 80, sizeZ: 256, initialWaterLevel: 8.0 });
    expect(getMapSizePreset(undefined).id).toBe('small');
    expect(getMapSizePreset('large').sizeX).toBe(256);
  });

  it('defines 18 weapons across 4 categories with spec-compliant ammo and quick bar', () => {
    expect(WEAPON_ORDER).toHaveLength(18);
    expect(QUICK_BAR_WEAPONS).toHaveLength(8);
    expect(WEAPON_CATEGORIES).toHaveLength(4);

    const categorizedIds = WEAPON_CATEGORIES.flatMap((c) => [...c.weapons]);
    expect(categorizedIds).toHaveLength(18);
    expect(new Set(categorizedIds).size).toBe(18);

    const ammo = createInitialTeamAmmo();
    expect(ammo.bazooka).toBe(Infinity);
    expect(ammo.mortar).toBe(3);
    expect(ammo.homing).toBe(2);
    expect(ammo.airstrike).toBe(2);
    expect(ammo.grenade).toBe(Infinity);
    expect(ammo.cluster).toBe(3);
    expect(ammo.banana).toBe(1);
    expect(ammo.holy_grenade).toBe(1);
    expect(ammo.poland_rocket).toBe(1);
    expect(ammo.dynamite).toBe(2);
    expect(ammo.mine).toBe(3);
    expect(ammo.shotgun).toBe(Infinity);
    expect(ammo.sniper).toBe(3);
    expect(ammo.bat).toBe(Infinity);
    expect(ammo.blowtorch).toBe(3);
    expect(ammo.drill).toBe(3);
    expect(ammo.jetpack).toBe(2);
    expect(ammo.teleport).toBe(2);

    expect(WEAPONS.bazooka.maxSpeed).toBe(48);
    expect(WEAPONS.mortar.maxSpeed).toBe(58);
    expect(WEAPONS.holy_grenade.blastRadius).toBe(8.5);
    expect(WEAPONS.holy_grenade.maxDamage).toBe(95);
    expect(WEAPONS.shotgun.shotsPerTurn).toBe(2);
    expect(WEAPONS.dynamite.retreatSeconds).toBe(5);
    expect(WEAPONS.mine.retreatSeconds).toBe(3);
  });
});
