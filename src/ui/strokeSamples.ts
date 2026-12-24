export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * Points to brush between two pointer events, so a fast drag leaves no gaps: evenly spaced after
 * `from`, ending exactly at `to`.
 */
export function strokeSamples(
  from: ScreenPoint,
  to: ScreenPoint,
  stepPx = 4,
  maxSamples = 64,
): ScreenPoint[] {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const count = Math.min(maxSamples, Math.max(1, Math.ceil(distance / stepPx)));
  return Array.from({ length: count }, (_, i) => {
    const t = (i + 1) / count;
    return t === 1
      ? { x: to.x, y: to.y }
      : { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  });
}
