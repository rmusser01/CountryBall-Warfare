import { describe, it, expect } from 'vitest';
import { isAwaitingTarget, dragAction, edgePanInput, isFreeTargetCamera } from '../../src/ui/targetPan';

describe('isAwaitingTarget', () => {
  it('is true for picked-target weapons, false for bazooka', () => {
    for (const w of ['airstrike', 'napalm_strike', 'teleport', 'girder', 'obelisk'] as const) {
      expect(isAwaitingTarget(w, null)).toBe(true);
    }
    expect(isAwaitingTarget('bazooka', null)).toBe(false);
  });
  it('homing and falcon wait only until a target is set', () => {
    for (const w of ['homing', 'falcon'] as const) {
      expect(isAwaitingTarget(w, null)).toBe(true);
      expect(isAwaitingTarget(w, undefined)).toBe(true);
      expect(isAwaitingTarget(w, { x: 1, y: 2, z: 3 })).toBe(false);
    }
  });
});

describe('edgePanInput', () => {
  it('pans toward the edge the pointer is near', () => {
    expect(edgePanInput(5, 300, 800, 600)).toEqual({ forward: 0, right: -1 });
    expect(edgePanInput(795, 300, 800, 600)).toEqual({ forward: 0, right: 1 });
    expect(edgePanInput(400, 5, 800, 600)).toEqual({ forward: 1, right: 0 });
    expect(edgePanInput(400, 595, 800, 600)).toEqual({ forward: -1, right: 0 });
    expect(edgePanInput(400, 300, 800, 600)).toEqual({ forward: 0, right: 0 });
  });
});

describe('isFreeTargetCamera', () => {
  it('is only the tabletop and side cameras', () => {
    expect(isFreeTargetCamera('tabletop')).toBe(true);
    expect(isFreeTargetCamera('side')).toBe(true);
    expect(isFreeTargetCamera('behind')).toBe(false);
    expect(isFreeTargetCamera('fps')).toBe(false);
  });
});

describe('dragAction', () => {
  const LEFT = 0, MIDDLE = 1, RIGHT = 2;
  it('3D: left and right drags both turn the view', () => {
    expect(dragAction('tabletop', LEFT, false, false)).toBe('orbit');
    expect(dragAction('tabletop', RIGHT, false, false)).toBe('orbit');
  });
  it('3D while a target is being picked: left slides the map, right still turns it', () => {
    expect(dragAction('tabletop', LEFT, false, true)).toBe('pan');
    expect(dragAction('tabletop', RIGHT, false, true)).toBe('orbit');
  });
  it('middle and Shift drags always slide', () => {
    expect(dragAction('tabletop', MIDDLE, false, false)).toBe('pan');
    expect(dragAction('tabletop', LEFT, true, false)).toBe('pan');
    expect(dragAction('tabletop', RIGHT, true, false)).toBe('pan');
  });
  it('Side View cannot turn: left slides', () => {
    expect(dragAction('side', LEFT, false, false)).toBe('pan');
    expect(dragAction('side', LEFT, false, true)).toBe('pan');
  });
});
