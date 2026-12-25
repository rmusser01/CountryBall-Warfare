const DIRECTION_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'];

/**
 * Moves held direction keys into `spent`, where they do nothing until released. Used when a
 * blowtorch burn ends, so a key held to steer it doesn't walk the ball off a ledge.
 */
export function spendDirectionKeys(held: Set<string>, spent: Set<string>): void {
  for (const code of DIRECTION_KEYS) {
    if (held.delete(code)) spent.add(code);
  }
}
