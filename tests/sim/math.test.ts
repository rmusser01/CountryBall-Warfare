// The edges that differed between the old copies of these helpers.
import { expect, it } from 'vitest';
import { clamp, getAimDirection, normalize3, rotateDirectionToward, wrapAngle } from '../../src/sim/core/math';

it('clamp keeps NaN, and lo wins when the bounds cross', () => {
  expect(clamp(NaN, 0, 1)).toBeNaN();
  expect(clamp(5, 3, 1)).toBe(1);
  expect(clamp(-0, 0, 1)).toBe(-0);
});

it('wrapAngle stays in (-π, π]', () => {
  expect(wrapAngle(-Math.PI)).toBe(Math.PI);
  expect(wrapAngle(NaN)).toBe(0);
});

it('normalize3 points a zero vector up', () => {
  expect(normalize3({ x: 0, y: 0, z: 0 })).toEqual({ x: 0, y: 1, z: 0 });
});

it('rotateDirectionToward hands back the target itself once in reach', () => {
  const target = getAimDirection(0.1, 0);
  expect(rotateDirectionToward(getAimDirection(0, 0), target, 1)).toBe(target);
});
