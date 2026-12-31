/** Deadline-owned expiry for mutable sessions. Empty registries own no timer.
 * Call set again after extending expires; ordinary delete is caller-owned retirement.
 */
export class IdleSessionRegistry<T extends { expires: number }> extends Map<string, T> {
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private readonly expired: (session: T) => void) { super(); }
  override set(key: string, value: T): this {
    super.set(key, value); this.schedule(); return this;
  }
  override delete(key: string): boolean {
    const removed = super.delete(key); if (removed) this.schedule(); return removed;
  }
  override clear(): void {
    const sessions = [...this.values()]; super.clear(); this.schedule();
    for (const session of sessions) this.expired(session);
  }
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.size) return;
    let next = Infinity;
    for (const value of this.values()) next = Math.min(next, value.expires);
    this.timer = setTimeout(() => {
      this.timer = null;
      const retired: T[] = [], now = Date.now();
      for (const [key, value] of this) if (value.expires <= now) {
        super.delete(key); retired.push(value);
      }
      this.schedule();
      for (const value of retired) this.expired(value);
    }, Math.max(1, next - Date.now()));
    this.timer.unref?.();
  }
}
