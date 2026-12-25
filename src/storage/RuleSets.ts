import { isAmmoRules, isStartHp, RULE_SETS, type MatchRules } from '../sim/game/Rules';
import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

export const RULE_SETS_KEY = 'cbw:rule-sets:v1';

/** The player's own rule sets; anything unreadable is left out. */
export function loadRuleSets(storage: StorageLike | null = resolveDefaultStorage()): Record<string, MatchRules> {
  const out: Record<string, MatchRules> = {};
  try {
    const raw = JSON.parse(storage?.getItem(RULE_SETS_KEY) ?? '{}') as Record<string, MatchRules>;
    for (const [name, r] of Object.entries(raw)) {
      if (isStartHp(r?.startHp) && isAmmoRules(r.ammo)) out[name] = { startHp: r.startHp, ammo: r.ammo };
    }
  } catch {
    // Blocked or corrupt storage: no saved sets.
  }
  return out;
}

function write(sets: Record<string, MatchRules>, storage: StorageLike | null): void {
  try {
    storage?.setItem(RULE_SETS_KEY, JSON.stringify(sets));
  } catch {
    // Best-effort.
  }
}

/** Built-in names are not yours to overwrite. */
export function saveRuleSet(name: string, rules: MatchRules, storage: StorageLike | null = resolveDefaultStorage()): void {
  if (!name || Object.hasOwn(RULE_SETS, name)) return;
  write({ ...loadRuleSets(storage), [name]: rules }, storage);
}

export function deleteRuleSet(name: string, storage: StorageLike | null = resolveDefaultStorage()): void {
  const sets = loadRuleSets(storage);
  delete sets[name];
  write(sets, storage);
}
