import type { WeaponId } from './Types';
import { WEAPONS } from './Weapons';

/** In a rule, an ammo count that never runs out (JSON has no Infinity). */
export const UNLIMITED = -1;
/** Only the weapons a match changes from their usual ammo. */
export type AmmoRules = Partial<Record<WeaponId, number>>;

export interface MatchRules {
  startHp: number;
  ammo: AmmoRules;
}

export const HP_CHOICES = [25, 50, 100, 150, 200];
export const AMMO_CHOICES = [0, 1, 2, 3, 5, 10, UNLIMITED];

export function isStartHp(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 500;
}

export function isAmmoRules(v: unknown): v is AmmoRules {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  return Object.entries(v).every(
    ([id, n]) => Object.hasOwn(WEAPONS, id) && Number.isInteger(n) && (n as number) >= UNLIMITED && (n as number) <= 99,
  );
}

export const RULE_SETS: Readonly<Record<string, MatchRules>> = {
  Standard: { startHp: 100, ammo: {} },
  'Quick fight': { startHp: 50, ammo: {} },
  'Long haul': { startHp: 200, ammo: {} },
  'Big bangs': {
    startHp: 150,
    ammo: { cluster: UNLIMITED, dynamite: UNLIMITED, banana: 5, holy_grenade: 3, airstrike: 3, babushka: 3 },
  },
};

function sameRules(a: MatchRules, b: MatchRules): boolean {
  const ids = new Set([...Object.keys(a.ammo), ...Object.keys(b.ammo)]) as Set<WeaponId>;
  return a.startHp === b.startHp && [...ids].every((id) => a.ammo[id] === b.ammo[id]);
}

/**
 * The built-in or saved set these rules are, or null if they are your own mix. When several sets
 * hold the same rules, `preferred` (the one you picked) wins.
 */
export function ruleSetName(rules: MatchRules, saved: Record<string, MatchRules>, preferred = ''): string | null {
  const all = { ...RULE_SETS, ...saved };
  const names = Object.hasOwn(all, preferred) ? [preferred, ...Object.keys(all)] : Object.keys(all);
  return names.find((name) => sameRules(all[name], rules)) ?? null;
}

/** "200 HP · Mortar ∞, Mine 5", for players who can only read the rules. */
export function describeRules(rules: MatchRules): string {
  const ammo = Object.entries(rules.ammo)
    .map(([id, n]) => `${WEAPONS[id as WeaponId].name} ${n === UNLIMITED ? '∞' : n}`)
    .join(', ');
  return ammo ? `${rules.startHp} HP · ${ammo}` : `${rules.startHp} HP`;
}
