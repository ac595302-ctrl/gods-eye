export type NeuralViewportSize = {
    width: number;
    height: number;
};
/** Keep CSS motion cheap: resize WebGL buffers after geometry settles, with a
 * bounded refresh during continuous dragging. Initial/hidden sizes stay prompt.
 * This owner retains no graph, camera or application state. */
export function observeNeuralViewportSize(element: HTMLElement, publish: (size: NeuralViewportSize) => void) {
    let stopped = false, initialized = false, frame = 0;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let maximum: ReturnType<typeof setTimeout> | undefined;
    const clearTimers = () => {
        clearTimeout(quiet);
        clearTimeout(maximum);
        quiet = maximum = undefined;
    };
    const flush = () => {
        if (stopped)
            return;
        clearTimers();
        if (frame)
            cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
            frame = 0;
            if (stopped)
                return;
            const rect = element.getBoundingClientRect();
            initialized = rect.width > 1 && rect.height > 1;
            publish({ width: Math.max(0, Math.round(rect.width)), height: Math.max(0, Math.round(rect.height)) });
        });
    };
    const observer = new ResizeObserver(entries => {
        if (stopped)
            return;
        const entry = entries.find(value => value.target === element);
        if (!initialized || (entry && (entry.contentRect.width <= 1 || entry.contentRect.height <= 1))) {
            flush();
            return;
        }
        clearTimeout(quiet);
        quiet = setTimeout(flush, 100);
        // A held resize must not leave canvas geometry stale indefinitely.
        maximum ??= setTimeout(flush, 250);
    });
    observer.observe(element);
    flush();
    return () => {
        stopped = true;
        clearTimers();
        if (frame)
            cancelAnimationFrame(frame);
        observer.disconnect();
    };
}
