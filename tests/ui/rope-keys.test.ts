import { describe, it, expect } from 'vitest';
import { JumpTaps, aimAtPoint, pointingDelta, reelInput, reelKeys, swimInput } from '../../src/ui/ropeKeys';
import { aimKeys, mapSideViewKeys } from '../../src/ui/sideControls';
import { AIM_PITCH_MIN } from '../../src/sim/game/Types';

const set = (...k: string[]) => new Set(k);

it('Space swims up, Shift down, and Shift wins, as the touch button "Long" presses both', () => {
  expect([set(), set('Space'), set('ShiftLeft'), set('ShiftRight'), set('Space', 'ShiftLeft')].map(swimInput)).toEqual([0, 1, -1, -1, -1]);
});

describe('JumpTaps', () => {
  it('two presses within 0.3 s: jump, then backflip; a third is a jump again', () => {
    const taps = new JumpTaps();
    expect(taps.press(1000, true)).toBe('jump');
    expect(taps.press(1300, false)).toBe('backflip');
    expect(taps.press(1400, false)).toBe('jump');
    expect(taps.press(1500, false)).toBe('jump');
  });
  it('0.31 s apart: two jumps', () => {
    const taps = new JumpTaps();
    expect(taps.press(1000, true)).toBe('jump');
    expect(taps.press(1310, true)).toBe('jump');
  });
  it('a press in the air is never a first press', () => {
    const taps = new JumpTaps();
    expect(taps.press(0, false)).toBe('jump');
    expect(taps.press(100, true)).toBe('jump');
    expect(taps.press(200, false)).toBe('backflip');
  });
  it('reset forgets the first press', () => {
    const taps = new JumpTaps();
    taps.press(0, true);
    taps.reset();
    expect(taps.press(100, true)).toBe('jump');
  });
});

describe('reel keys', () => {
  it('Q climbs and E goes down in every view, and they turn nothing meanwhile', () => {
    for (const side of [false, true]) {
      expect(reelInput(set('KeyQ'), side)).toBe(1);
      expect(reelInput(set('KeyE'), side)).toBe(-1);
      expect(reelInput(set('KeyQ', 'KeyE'), side)).toBe(0);
      expect(reelInput(set('KeyQ', 'ArrowUp'), side)).toBe(1);
    }
    expect(aimKeys(set('KeyQ'), true, true, true).yaw).toBe(0);
    expect(aimKeys(set('KeyE'), true, true, true).yaw).toBe(0);
    expect(aimKeys(set('KeyQ'), true, false, true).yaw).toBe(1);
  });
  it('in 3D, W and S never reel', () => {
    expect(reelInput(set('KeyW'), false)).toBe(0);
    expect(reelInput(set('KeyS'), false)).toBe(0);
    expect(reelInput(set('ArrowUp'), false)).toBe(1);
    expect(reelInput(set('ArrowDown'), false)).toBe(-1);
    expect(reelKeys(false)).not.toContain('KeyW');
  });
  it('in Side View W/S reel too', () => {
    expect(reelInput(set('KeyW'), true)).toBe(1);
    expect(reelInput(set('KeyS'), true)).toBe(-1);
    expect(reelInput(set('KeyW', 'ArrowUp'), true)).toBe(1);
  });
  it('opposite reel keys cancel', () => {
    expect(reelInput(set('ArrowUp', 'ArrowDown'), false)).toBe(0);
    expect(reelInput(set('KeyW', 'ArrowDown'), true)).toBe(0);
  });
});

describe('aim keys while hanging', () => {
  it('I/K aim, W/S and up/down only reel, and left/right swing in Side View', () => {
    const side = (...k: string[]) => mapSideViewKeys(set(...k), true);
    for (const k of ['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown']) {
      expect(side(k)).toEqual({ moveX: 0, aimPitchDir: 0 });
      expect(aimKeys(set(k), true, true)).toEqual({ yaw: 0, pitch: 0 });
    }
    expect(side('KeyI').aimPitchDir).toBe(1);
    expect(side('KeyK').aimPitchDir).toBe(-1);
    expect(side('ArrowLeft').moveX).toBe(-1);
    expect(side('ArrowRight').moveX).toBe(1);
    expect(side('KeyA').moveX).toBe(-1);
    expect(side('KeyD').moveX).toBe(1);
    // Behind and FPS
    expect(aimKeys(set('ArrowLeft', 'KeyI'), true, true)).toEqual({ yaw: 1, pitch: 1 });
    expect(aimKeys(set('ArrowRight', 'KeyK'), true, true)).toEqual({ yaw: -1, pitch: -1 });
    // Tabletop: J/L still turn
    expect(aimKeys(set('KeyJ'), false, true)).toEqual({ yaw: 1, pitch: 0 });
  });
  it('not hanging, the keys are main\'s', () => {
    expect(mapSideViewKeys(set('KeyW', 'ArrowLeft'), false)).toEqual({ moveX: 0, aimPitchDir: 1 });
    expect(aimKeys(set('ArrowUp'), true, false)).toEqual({ yaw: 0, pitch: 1 });
  });
});

describe('pointing', () => {
  const direction = (a: { yaw: number; pitch: number }) => [
    Math.sin(a.yaw) * Math.cos(a.pitch),
    Math.sin(a.pitch),
    Math.cos(a.yaw) * Math.cos(a.pitch),
  ];

  it('aimAtPoint gives the engine\'s yaw and pitch', () => {
    const from = { x: 3, y: 5, z: -2 };
    for (let i = 0; i < 20; i++) {
      const to = { x: 3 + 9 * Math.sin(i * 1.7), y: 5 + 6 * Math.cos(i * 0.9), z: -2 + 9 * Math.cos(i * 2.3) };
      const len = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
      const got = direction(aimAtPoint(from, to));
      expect(got[0]).toBeCloseTo((to.x - from.x) / len, 9);
      expect(got[1]).toBeCloseTo((to.y - from.y) / len, 9);
      expect(got[2]).toBeCloseTo((to.z - from.z) / len, 9);
    }
  });

  const unit = { pos: { x: 0, y: 0, z: 0 }, aimYaw: 0, aimPitch: 0 };

  it('aims a quarter block inside the block that was hit', () => {
    // The -x face of a block: the point aimed at is x = 10.25, not 10.
    const d = pointingDelta(unit, { x: 10, y: 0, z: 10 }, { x: -1, y: 0, z: 0 });
    expect(d.yaw).toBeCloseTo(Math.atan2(10.25, 10), 9);
    expect(d.pitch).toBeCloseTo(0, 9);
  });
  it('turns the short way round', () => {
    const d = pointingDelta({ ...unit, aimYaw: 3 }, { x: Math.sin(-3) * 5, y: 0, z: Math.cos(-3) * 5 }, { x: 0, y: 0, z: 0 });
    expect(d.yaw).toBeCloseTo(2 * Math.PI - 6, 9);
  });
  it('sends nothing for a change under 0.0005 rad', () => {
    const at = (yaw: number) => ({ x: Math.sin(yaw) * 5, y: 0, z: Math.cos(yaw) * 5 });
    const none = { x: 0, y: 0, z: 0 };
    expect(pointingDelta(unit, at(0.0004), none)).toEqual({ yaw: 0, pitch: 0 });
    expect(pointingDelta(unit, at(0.0006), none).yaw).toBeCloseTo(0.0006, 9);
  });
  it('stops at the aim limit, so a block below it isn\'t resent forever', () => {
    const d = pointingDelta({ ...unit, aimPitch: AIM_PITCH_MIN }, { x: 0, y: -10, z: 1 }, { x: 0, y: 0, z: 0 });
    expect(d.pitch).toBe(0);
  });
});
