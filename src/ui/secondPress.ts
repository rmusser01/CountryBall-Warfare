/**
 * For an action too costly for one key press. Returns true on a second press for the same `turn`
 * within `windowMs`; any other press only asks.
 */
export function secondPress(windowMs: number): (turn: string, now: number) => boolean {
  let asked = { turn: '', until: 0 };
  return (turn, now) => {
    const yes = asked.turn === turn && now < asked.until;
    asked = yes ? { turn: '', until: 0 } : { turn, until: now + windowMs };
    return yes;
  };
}
