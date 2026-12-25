const HP_PER_SECOND = 60;

/** Health numbers on screen: they count down to a lower value and jump straight to a higher one. */
export class HpCountdown {
  private readonly shown = new Map<string, { value: number; at: number }>();

  next(key: string, target: number, now = performance.now()): number {
    const last = this.shown.get(key);
    const value =
      !last || target >= last.value ? target : Math.max(target, last.value - ((now - last.at) / 1000) * HP_PER_SECOND);
    this.shown.set(key, { value, at: now });
    return Math.ceil(value);
  }
}

/** CSS tint over the part of a health bar, `hp` wide, that comes off when the turn settles. */
export function pendingTint(hp: number, pending: number): string {
  if (pending <= 0 || hp <= 0) return '';
  const kept = Math.max(0, ((hp - pending) / hp) * 100);
  return `linear-gradient(to right, transparent ${kept}%, rgba(255, 255, 255, 0.7) ${kept}%)`;
}
