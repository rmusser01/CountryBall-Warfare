import type { WeaponId } from './Types';
import { WEAPONS } from './Weapons';

/** Gun game: each team holds one weapon at a time and works up this list by beating balls. */
export const GUN_LADDER: readonly WeaponId[] = [
  'bazooka', 'grenade', 'shotgun', 'mortar', 'sticky_clay', 'sniper', 'dynamite', 'bat',
];
/** What a team keeps whatever its step, to get about. */
const GUN_TOOLS: readonly WeaponId[] = ['blowtorch', 'drill', 'jetpack', 'rope', 'teleport', 'girder', 'parachute'];
/** Health the setup screens offer with gun game: two good hits beat a ball. */
export const GUN_GAME_HP = 50;

export const GUN_GAME_HINT =
  'Beat a ball to move up a weapon. Beaten balls come back. Win with a ball beaten by the bat. ' +
  'No sudden death, super weapons or ammo changes.';

/** "3/8 Shotgun". */
export function gunStepLabel(step: number): string {
  return `${step + 1}/${GUN_LADDER.length} ${WEAPONS[GUN_LADDER[step]].name}`;
}

export function gunAmmo(step: number, usual: Record<WeaponId, number>): Record<WeaponId, number> {
  const ammo = {} as Record<WeaponId, number>;
  for (const id of Object.keys(usual) as WeaponId[]) ammo[id] = GUN_TOOLS.includes(id) ? usual[id] : 0;
  ammo[GUN_LADDER[step]] = Infinity;
  ammo.teleport = Infinity; // it costs the turn, and is the only way to an enemy across water
  return ammo;
}

/** A team's step after its turn. One step at most, so no weapon is skipped. */
export function scoreTurn(step: number, beatEnemy: boolean, lostOwn: boolean): { step: number; won: boolean } {
  if (beatEnemy && step === GUN_LADDER.length - 1) return { step, won: true };
  const next = step + (beatEnemy ? 1 : 0) - (lostOwn ? 1 : 0);
  return { step: Math.max(0, next), won: false };
}
