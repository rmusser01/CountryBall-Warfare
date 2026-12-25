import { describe, expect, it } from 'vitest';
import { ShotGhost, type GhostView } from '../../src/render/ShotGhost';

function fakeView() {
  const view = {
    phase: 'ACTING' as GhostView['phase'],
    turnCount: 1,
    activeUnitId: 'mine' as string | null,
    local: true,
    projectiles: [] as GhostView['projectiles'][number][],
    isLocalPlayerControllingTurn: () => view.local,
  };
  return view;
}

/** Flies one shot from x = 0 to x = 10 for the active ball, then ends the action. */
function fire(ghost: ShotGhost, view: ReturnType<typeof fakeView>, owner = view.activeUnitId!) {
  view.phase = 'RESOLVING';
  for (let x = 0; x <= 10; x += 2) {
    view.projectiles = [{ id: `s${view.turnCount}`, ownerId: owner, pos: { x, y: 20, z: 4 }, weaponId: 'bazooka' }];
    ghost.update(view, true);
  }
  view.projectiles = [];
  ghost.update(view, true);
}

const shown = (ghost: ShotGhost) => (ghost.points.visible ? ghost.points.geometry.drawRange.count : 0);

function nextTurn(view: ReturnType<typeof fakeView>, unit: string, local = true) {
  view.turnCount++;
  view.activeUnitId = unit;
  view.local = local;
  view.phase = 'ACTING';
}

describe('ghost of your last shot', () => {
  it('shows the flown path on that ball’s next turn, and hides it once it fires', () => {
    const ghost = new ShotGhost();
    const view = fakeView();
    ghost.update(view, true);
    expect(shown(ghost)).toBe(0);
    fire(ghost, view);
    expect(shown(ghost)).toBe(0); // not while the action plays out

    nextTurn(view, 'other');
    ghost.update(view, true);
    expect(shown(ghost)).toBe(0); // another ball has no shot yet

    nextTurn(view, 'mine');
    ghost.update(view, true);
    expect(shown(ghost)).toBe(6); // one dot per place the shot was seen: no prediction
    fire(ghost, view);
    expect(shown(ghost)).toBe(0);
  });

  it('records only your own turns', () => {
    const ghost = new ShotGhost();
    const view = fakeView();
    nextTurn(view, 'enemy', false);
    fire(ghost, view);
    nextTurn(view, 'enemy', true); // e.g. the same id in a hot seat
    ghost.update(view, true);
    expect(shown(ghost)).toBe(0);
  });

  it('can be turned off, and forgets everything for a new match', () => {
    const ghost = new ShotGhost();
    const view = fakeView();
    fire(ghost, view);
    nextTurn(view, 'mine');
    ghost.update(view, false);
    expect(shown(ghost)).toBe(0);
    ghost.update(view, true);
    expect(shown(ghost)).toBe(6);
    ghost.reset();
    ghost.update(view, true);
    expect(shown(ghost)).toBe(0);
  });
});

describe('shot ghost after other weapons', () => {
  const setup = () => {
    const ghost = new ShotGhost();
    const view = fakeView();
    fire(ghost, view);
    nextTurn(view, 'mine');
    ghost.update(view, true);
    expect(shown(ghost)).toBeGreaterThan(0);
    return { ghost, view };
  };

  it('hides as soon as you shoot, and forgets a path that a shot without one replaced', () => {
    for (const weapon of ['shotgun', 'sniper', 'airstrike'] as const) {
      const { ghost, view } = setup();
      ghost.fired('mine', weapon, view.turnCount);
      ghost.update(view, true); // still ACTING: a second shotgun shell, say
      expect(shown(ghost)).toBe(0);
      nextTurn(view, 'mine');
      ghost.update(view, true);
      expect(shown(ghost)).toBe(0);
    }
  });

  it('keeps the path when you only use a tool', () => {
    const { ghost, view } = setup();
    ghost.fired('mine', 'jetpack', view.turnCount);
    ghost.update(view, true);
    expect(shown(ghost)).toBeGreaterThan(0);
  });

  it('does not record things that fall from the sky', () => {
    const ghost = new ShotGhost();
    const view = fakeView();
    ghost.fired('mine', 'airstrike', view.turnCount);
    view.phase = 'RESOLVING';
    view.projectiles = [{ id: 'bomb', ownerId: 'mine', pos: { x: 1, y: 40, z: 1 }, weaponId: 'airstrike' }];
    ghost.update(view, true);
    nextTurn(view, 'mine');
    ghost.update(view, true);
    expect(shown(ghost)).toBe(0);
  });

  it('draws dots the same size on screen however close the camera is', () => {
    const material = new ShotGhost().points.material as import('three').PointsMaterial;
    expect(material.sizeAttenuation).toBe(false);
  });
});
