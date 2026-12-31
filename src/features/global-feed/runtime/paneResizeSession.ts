type Pointer = { pointerId: number; clientX: number };
type Options = {
  pointerId: number; origin: number; width: number;
  frame(callback: () => void): number; cancelFrame(id: number): void;
  listen(type: 'pointermove' | 'pointerup' | 'pointercancel' | 'blur', handler: (event: Pointer) => void): () => void;
  preview(width: number): void; commit(width: number): void; active(value: boolean): void;
};

/** Transient geometry does not commit the whole news feed on every pointer event. */
export function createPaneResizeSession(options: Options) {
  let pending: number | null = null, width = options.width, finished = false;
  const releases: (() => void)[] = [];
  const cleanup = () => {
    finished = true;
    if (pending !== null) options.cancelFrame(pending);
    pending = null; releases.splice(0).forEach(release => release());
  };
  const cancel = (notify: boolean) => {
    if (finished) return;
    cleanup();
    if (notify) { options.preview(options.width); options.active(false); }
  };
  const matches = (event: Pointer) => !finished && event.pointerId === options.pointerId && Number.isFinite(event.clientX);
  const next = (event: Pointer) => Math.max(300, Math.min(900, options.width + options.origin - event.clientX));
  releases.push(options.listen('pointermove', event => {
    if (!matches(event)) return;
    width = next(event);
    if (pending !== null) return;
    pending = options.frame(() => { pending = null; if (!finished) options.preview(width); });
  }));
  releases.push(options.listen('pointerup', event => {
    if (!matches(event)) return;
    width = next(event); cleanup();
    options.preview(width); options.commit(width); options.active(false);
  }));
  releases.push(options.listen('pointercancel', event => { if (event.pointerId === options.pointerId) cancel(true); }));
  releases.push(options.listen('blur', () => cancel(true)));
  options.active(true);
  return { dispose: (notify = false) => cancel(notify) };
}
