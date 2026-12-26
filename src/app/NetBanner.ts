const NET_BANNER_AUTO_CLEAR_MS = 5000;

/** The line of network news in the match HUD. */
export class NetBanner {
  text: string | null = null;
  warn = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  clear(): void {
    this.stopTimer();
    this.text = null;
    this.warn = false;
  }

  /** Shows `text`, then clears it after a few seconds. */
  showFor(text: string, warn = false): void {
    this.hold(text, warn);
    this.timer = setTimeout(() => this.clear(), NET_BANNER_AUTO_CLEAR_MS);
  }

  /** Shows `text` until something else takes its place. */
  hold(text: string, warn = false): void {
    this.stopTimer();
    this.text = text;
    this.warn = warn;
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
