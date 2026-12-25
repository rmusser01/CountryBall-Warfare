const DIRECTION_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'];

/**
 * Moves held direction keys into `spent`, where they do nothing until released. Used when a
 * blowtorch burn ends, so a key held to steer it doesn't walk the ball off a ledge, and when the
 * rope lets go (see releaseSpentKeys), so held keys don't start tilting the aim or moving the view.
 */
export function spendDirectionKeys(
  held: Set<string>,
  spent: Set<string>,
  keys: readonly string[] = DIRECTION_KEYS,
): void {
  for (const code of keys) {
    if (held.delete(code)) spent.add(code);
  }
}
