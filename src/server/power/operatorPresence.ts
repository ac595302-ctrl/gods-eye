/** Whether the person is at the computer, as the desktop shell reports it (2 December 2026).
 *
 * Quiet-time work (giving memory back, storage packing, checkpoints) waited for a pause in requests. An open view keeps
 * asking: Neural Map every 5 s, quotes every minute, map layers every 4 minutes. On the operator's Mac the backend held
 * 649 MB an hour after the last use, with a peak of 1.3 GB. The shell (main.cjs) sees no input for five minutes and sends
 * "away"; input again sends "present". While away, the last activity counts as five minutes before the shell noticed, so
 * the page's polling no longer holds that work off. Without a shell (browser, tests) nothing changes.
 *
 * "Behind" (22 Dec 2026): the person works in another app and has not had this one in front for five minutes. An open view
 * polls on, and the touches that the shell sees belong to the other app, so nothing was given back for a whole working
 * day. Only the memory clean-up follows this; heavier quiet-time work still waits until nobody is at the computer. */
export const AWAY_AFTER_MS = 5 * 60_000;

export function createOperatorPresence(clock: { now(): number } = { now: () => Date.now() }) {
  let awaySince = 0, behindSince = 0;
  return {
    away() { if (!awaySince) awaySince = clock.now(); },
    present() { awaySince = 0; },
    behind() { if (!behindSince) behindSince = clock.now(); },
    front() { behindSince = 0; },
    isAway: () => awaySince > 0,
    /** When quiet-time work should take the last activity to be. */
    quietSince(lastRequestAt: number) { return awaySince ? Math.min(lastRequestAt, awaySince - AWAY_AFTER_MS) : lastRequestAt; },
    /** The same for the memory clean-up, which also runs while the app stands behind others. */
    unusedSince(lastRequestAt: number) { const quiet = this.quietSince(lastRequestAt); return behindSince ? Math.min(quiet, behindSince - AWAY_AFTER_MS) : quiet; },
  };
}

export type OperatorPresence = ReturnType<typeof createOperatorPresence>;

/** Follows the shell's messages (desktop/backendBoot.cjs turns them into process events). */
export function followShellPresence(presence: OperatorPresence, emitter: NodeJS.EventEmitter, onAway?: () => void) {
  const away = () => { presence.away(); onAway?.(); };
  const present = () => presence.present();
  const behind = () => { presence.behind(); onAway?.(); };
  const front = () => presence.front();
  emitter.on('gods-eye-away', away);
  emitter.on('gods-eye-present', present);
  emitter.on('gods-eye-returned', present);
  emitter.on('gods-eye-behind', behind);
  emitter.on('gods-eye-front', front);
  return () => { emitter.off('gods-eye-away', away); emitter.off('gods-eye-present', present); emitter.off('gods-eye-returned', present); emitter.off('gods-eye-behind', behind); emitter.off('gods-eye-front', front); };
}
