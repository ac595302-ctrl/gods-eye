/** A pull past the end of a scroller. The tail of a fast scroll that reaches the end is not a pull, but a new push is, also
 * when the tail still runs: a trackpad goes on sending smaller and smaller steps for a second or more after the fingers
 * leave it, and a person who wants to go on does not wait for that (owner, 20 Dec 2026: "it won't move"). */
export function createPull(threshold: number, quietMs = 180) {
  let total = 0, lastAt = -Infinity, armed = false, spent = false, arrivedAt = -Infinity, arrival = 0, least = Infinity;
  return {
    /** `delta` is positive in the pull direction. Returns progress 0..1; 1 only once for each gesture. */
    move(delta: number, atEnd: boolean, now: number) {
      if (now - lastAt > quietMs) { armed = atEnd; total = 0; spent = false; arrivedAt = -Infinity; }
      lastAt = now;
      if (!atEnd || spent) { total = 0; arrivedAt = -Infinity; return 0; }
      if (!armed) {
        if (arrivedAt === -Infinity) { arrivedAt = now; arrival = delta; least = delta; return 0; }
        // Steps that grow again are a new push; steps that stay as large as on arrival are a hand that still turns the wheel.
        const pushed = delta > least * 1.5 + 3, held = now - arrivedAt >= 260 && delta > 0 && delta >= arrival * 0.9;
        least = Math.min(least, delta);
        if (!pushed && !held) return 0;
        armed = true; total = 0;
      }
      total = Math.max(0, total + delta);
      if (total < threshold) return total / threshold;
      spent = true;
      total = 0;
      return 1;
    },
    reset() { total = 0; armed = false; arrivedAt = -Infinity; },
  };
}
