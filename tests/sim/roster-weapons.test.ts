import { describe, it, expect } from 'vitest';
import { ROSTER, getNationDef, pickQuip } from '../../src/sim/game/Roster';
import { WEAPONS, WEAPON_ORDER, createInitialTeamAmmo } from '../../src/sim/game/Weapons';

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

  it('defines 8 weapons with spec-compliant ammo and blast parameters', () => {
    expect(WEAPON_ORDER).toHaveLength(8);
    const ammo = createInitialTeamAmmo();
    expect(ammo.bazooka).toBe(Infinity);
    expect(ammo.grenade).toBe(Infinity);
    expect(ammo.cluster).toBe(3);
    expect(ammo.shotgun).toBe(Infinity);
    expect(ammo.airstrike).toBe(2);
    expect(ammo.dynamite).toBe(2);
    expect(ammo.mine).toBe(3);
    expect(ammo.bat).toBe(Infinity);
    expect(WEAPONS.shotgun.shotsPerTurn).toBe(2);
    expect(WEAPONS.dynamite.retreatSeconds).toBe(5);
    expect(WEAPONS.mine.retreatSeconds).toBe(3);
  });
});
