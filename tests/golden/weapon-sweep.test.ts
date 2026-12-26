// Every weapon used once, hashed. If you changed gameplay on purpose, run
// `npx vitest run tests/golden -u` and commit the new hashes; if you did not,
// your change altered the game.
import { describe, expect, it } from 'vitest';
import type { WeaponId } from '../../src/sim/game/Types';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { recordWeapon } from './record';

describe('recorded weapons', () => {
  it.each(Object.keys(WEAPONS) as WeaponId[])('%s fires and replays exactly', (id) => {
    const r = recordWeapon(id);
    expect(r.fired || id === 'teleport').toBe(true); // teleport reports its own event
    expect(r.hash).toMatchSnapshot();
  }, 60_000);
});
