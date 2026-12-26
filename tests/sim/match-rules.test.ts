import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { fullHp, type MatchConfig } from '../../src/sim/game/Types';
import { describeRules, HP_CHOICES, isAmmoRules, RULE_SETS, ruleSetName, UNLIMITED } from '../../src/sim/game/Rules';
import { createInitialTeamAmmo } from '../../src/sim/game/Weapons';
import { loadRuleSets, saveRuleSet, deleteRuleSet } from '../../src/storage/RuleSets';
import { parseClientMessage } from '../../src/net/Protocol';
import { loadSetup, SETUP_KEY } from '../../src/storage/SetupPrefs';

function engine(overrides: Partial<MatchConfig> = {}): MatchEngine {
  const team = (name: string, color: string) => ({
    name, color, isCpu: false, cpuDifficulty: 'normal' as const,
    nations: ['poland', 'usa'] as MatchConfig['teams'][number]['nations'],
  });
  return new MatchEngine({
    seed: 'rules', preset: 'shattered_archipelago', biome: 'temperate', turnSeconds: 45,
    suddenDeathRound: 0, suddenDeathOneHp: false, crateIntervalTurns: 0, fogOfWar: true,
    teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')],
    ...overrides,
  });
}

const memory = (seed: Record<string, string> = {}) => {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

describe('match rules', () => {
  it('play exactly as before when nothing is set', () => {
    const e = engine();
    expect(e.units.every((u) => u.hp === 100 && u.maxHp === 150)).toBe(true);
    // no ice on this map, so no ice shoes
    expect(e.teams[0].ammo).toEqual({ ...createInitialTeamAmmo('crates'), ice_shoes: 0 });
    const standard = engine({ ...RULE_SETS.Standard });
    expect(standard.teams[0].ammo).toEqual(e.teams[0].ammo);
    expect(standard.units[0].maxHp).toBe(150);
  });

  it('start every ball on the chosen health, with a matching cap', () => {
    const e = engine({ startHp: 200 });
    expect(e.units.every((u) => u.hp === 200 && u.maxHp === 300)).toBe(true);
    expect(fullHp(e.units[0])).toBe(200);
  });

  it('give every team the chosen ammo, unlimited included', () => {
    const e = engine({ ammo: { bazooka: 2, shotgun: UNLIMITED, grenade: 0 } });
    for (const t of e.teams) {
      expect([t.ammo.bazooka, t.ammo.shotgun, t.ammo.grenade]).toEqual([2, Infinity, 0]);
    }
    // radar is still pointless without fog
    expect(engine({ fogOfWar: false, ammo: { radar: 3 } }).teams[0].ammo.radar).toBe(0);
  });

  it('accept only real weapons and sensible counts', () => {
    expect(isAmmoRules({ bazooka: 3, mine: UNLIMITED })).toBe(true);
    for (const bad of [{ spoon: 1 }, { bazooka: -2 }, { bazooka: 1.5 }, { bazooka: 1000 }, [], null]) {
      expect(isAmmoRules(bad)).toBe(false);
    }
    const patch = (p: object) => parseClientMessage(JSON.stringify({ type: 'update_room_config', ...p })).ok;
    expect(patch({ startHp: 50, ammo: { bazooka: 5 } })).toBe(true);
    for (const bad of [{ startHp: 0 }, { startHp: 12.5 }, { startHp: 9999 }, { ammo: { spoon: 1 } }]) {
      expect(patch(bad)).toBe(false);
    }
  });

  it('are remembered with the rest of the setup', () => {
    const storage = memory({
      [SETUP_KEY]: JSON.stringify({ config: { startHp: 50, ammo: { mine: 5 } }, teams: [] }),
    });
    expect(loadSetup(storage)?.config).toEqual({ startHp: 50, ammo: { mine: 5 } });
  });

  it('have built-in sets and keep the ones you save', () => {
    expect(Object.keys(RULE_SETS).length).toBeGreaterThanOrEqual(3);
    const storage = memory();
    saveRuleSet('Mine only', { startHp: 25, ammo: { mine: UNLIMITED } }, storage);
    expect(loadRuleSets(storage)).toEqual({ 'Mine only': { startHp: 25, ammo: { mine: UNLIMITED } } });
    expect(ruleSetName({ startHp: 25, ammo: { mine: UNLIMITED } }, loadRuleSets(storage))).toBe('Mine only');
    expect(ruleSetName({ startHp: 100, ammo: {} }, {})).toBe('Standard');
    expect(ruleSetName({ startHp: 101, ammo: {} }, {})).toBeNull();
    deleteRuleSet('Mine only', storage);
    expect(loadRuleSets(storage)).toEqual({});
    // a built-in name cannot be overwritten, and rubbish in storage is ignored
    saveRuleSet('Standard', { startHp: 1, ammo: {} }, storage);
    expect(loadRuleSets(storage)).toEqual({});
    expect(loadRuleSets(memory({ 'cbw:rule-sets:v1': '{"x":{"startHp":"lots"}}' }))).toEqual({});
  });

  it('never starts a turn holding an empty weapon', () => {
    const none = engine({ ammo: { bazooka: 0 } });
    expect(none.selectedWeapon).not.toBe('bazooka');
    expect(none.teams[0].ammo[none.selectedWeapon]).toBeGreaterThan(0);

    const one = engine({ ammo: { bazooka: 1 } });
    one.teams[0].ammo.bazooka = 0;
    one.teams[1].ammo.bazooka = 0;
    const skip = () => {
      const turn = one.turnCount;
      for (let i = 0; i < 4000 && (one.turnCount === turn || one.phase !== 'ACTING'); i++) {
        if (one.phase === 'ACTING' && one.turnCount === turn) one.skipTurn();
        one.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false });
      }
    };
    for (let i = 0; i < 200 && one.phase !== 'ACTING'; i++) {
      one.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false });
    }
    for (let turn = 0; turn < 3; turn++) {
      skip();
      expect(one.teams[one.activeTeamIndex].ammo[one.selectedWeapon]).toBeGreaterThan(0);
    }
  });

  it('counts a full-health ball as full at every offered health', () => {
    for (const startHp of HP_CHOICES) {
      expect(fullHp(engine({ startHp }).units[0])).toBe(startHp);
    }
  });

  it('can be put into words', () => {
    expect(describeRules({ startHp: 100, ammo: {} })).toBe('100 HP');
    expect(describeRules({ startHp: 200, ammo: { mortar: UNLIMITED, mine: 5 } })).toBe('200 HP · Mortar ∞, Proximity Mine 5');
  });
});
