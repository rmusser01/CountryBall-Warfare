import { describe, expect, it } from 'vitest';
import { RenderInterpolator } from '../../src/render/RenderInterpolator';
import type { MatchView } from '../../src/sim/game/Types';

function makeView() {
  const unit = { id: 'u1', pos: { x: 0, y: 10, z: 0 }, yaw: 3.1, aimYaw: 3.1, aimPitch: 0.2 };
  const projectile = { id: 'p1', pos: { x: 5, y: 12, z: 5 } };
  const view = { units: [unit], projectiles: [projectile], activeCritters: [] };
  return { unit, projectile, view: view as unknown as MatchView };
}

describe('RenderInterpolator', () => {
  it('draws entities between the last two sim steps and restores the true state', () => {
    const { unit, projectile, view } = makeView();
    const interp = new RenderInterpolator();

    interp.capture(view);
    // One sim step: move, and turn across the ±π seam
    unit.pos.x = 1;
    unit.aimYaw = -3.1;
    unit.yaw = -3.1;
    unit.aimPitch = 0.4;
    projectile.pos.y = 14;

    interp.apply(view, 0.5);
    expect(unit.pos.x).toBeCloseTo(0.5, 6);
    expect(projectile.pos.y).toBeCloseTo(13, 6);
    expect(unit.aimPitch).toBeCloseTo(0.3, 6);
    // Shortest way round the seam: stays near ±π instead of swinging through 0
    expect(Math.abs(Math.cos(unit.aimYaw) + 1)).toBeLessThan(1e-3);

    interp.restore();
    expect(unit.pos.x).toBe(1);
    expect(unit.aimYaw).toBe(-3.1);
    expect(unit.aimPitch).toBe(0.4);
    expect(projectile.pos.y).toBe(14);
  });

  it('snaps teleports and leaves entities without a previous sample untouched', () => {
    const { unit, view } = makeView();
    const interp = new RenderInterpolator();
    interp.capture(view);

    unit.pos.x = 40; // teleport-sized jump
    const spawned = { id: 'u2', pos: { x: 7, y: 10, z: 7 }, yaw: 0, aimYaw: 0, aimPitch: 0 };
    (view.units as unknown as (typeof spawned)[]).push(spawned);

    interp.apply(view, 0.5);
    expect(unit.pos.x).toBe(40);
    expect(spawned.pos.x).toBe(7);
    interp.restore();
  });

  it('reset() drops samples so a new match never blends against the old one', () => {
    const { unit, view } = makeView();
    const interp = new RenderInterpolator();
    interp.capture(view);
    interp.reset();
    unit.pos.x = 1;
    interp.apply(view, 0.5);
    expect(unit.pos.x).toBe(1);
  });
});
