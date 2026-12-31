/** When the draft of a document or a deck is written on this device (22 Dec 2026). The whole draft is written each time,
 * so a long one waits longer after a letter (up to three seconds); somebody who types without a pause still has a draft
 * at most ten seconds old. Leaving the page writes at once what is still waiting. One timer, only while a change waits. */
const SOON_MS = 350, LATE_MS = 3_000, MOST_MS = 10_000, LETTERS_PER_MS = 400;

export class DraftKeeper {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private since: number | null = null;
  /** `write` gives the length of what it wrote; `leave` writes without waiting for anything. */
  constructor(private readonly write: () => Promise<number>, private readonly leave: () => void) {}
  private size = 0;
  get waits() { return this.since !== null; }
  changed(now = Date.now()) {
    this.since ??= now;
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.min(LATE_MS, SOON_MS + this.size / LETTERS_PER_MS);
    this.timer = setTimeout(() => { this.stop(); void this.write().then(size => { this.size = size; }, () => undefined); }, Math.max(0, Math.min(wait, this.since + Math.min(MOST_MS, wait * 8) - now)));
  }
  /** The page goes away: a browser ends what is still being worked out, so this is written now. */
  left() { if (!this.waits) return; this.stop(); this.leave(); }
  stop() { if (this.timer) clearTimeout(this.timer); this.timer = null; this.since = null; }
}
