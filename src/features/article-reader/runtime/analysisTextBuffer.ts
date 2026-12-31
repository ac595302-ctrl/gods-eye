/** Coalesce full-text UI snapshots; never truncate the provider result or final text. */
export function createAnalysisTextBuffer(publish: (value: string) => void, clock = {
  schedule: (callback: () => void) => setTimeout(callback, 50),
  cancel: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
}) {
  let latest: string | undefined, previous: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined, closed = false;
  const flush = () => {
    if (timer !== undefined) clock.cancel(timer);
    timer = undefined;
    const value = latest; latest = undefined;
    if (value !== undefined && value !== previous) { previous = value; publish(value); }
  };
  return {
    update(value: string) {
      if (closed) return;
      latest = value;
      if (timer === undefined) timer = clock.schedule(flush);
    },
    close(publishFinal = true) {
      if (closed) return;
      closed = true;
      if (publishFinal) flush();
      else { if (timer !== undefined) clock.cancel(timer); timer = undefined; latest = undefined; }
      previous = undefined;
    },
  };
}
