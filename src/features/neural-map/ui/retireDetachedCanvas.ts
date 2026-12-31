/** DOM removal precedes compositor-layer retirement. Do not release its GPU
 * backing store in that same turn: Electron can present a cleared white layer. */
type FrameOwner = Pick<Window, 'document' | 'requestAnimationFrame' | 'cancelAnimationFrame'> & { closed?: boolean };
export function retireDetachedCanvas(retire: () => void, owner: FrameOwner = globalThis as unknown as FrameOwner) {
  if (owner.closed || owner.document.hidden) { retire(); return; }
  let first = 0, second = 0, done = false;
  const finish = () => {
    if (done) return; done = true;
    clearTimeout(timer);
    try { owner.cancelAnimationFrame(first); owner.cancelAnimationFrame(second); } catch { /* The native owner closed. */ }
    retire();
  };
  // Bounded fallback also handles a window backgrounded between frames.
  const timer = setTimeout(finish, 1000);
  try { first = owner.requestAnimationFrame(() => { try { second = owner.requestAnimationFrame(finish); } catch { finish(); } }); } catch { finish(); }
}
