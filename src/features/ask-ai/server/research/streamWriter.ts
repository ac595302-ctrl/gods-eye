import type { Writable } from 'node:stream';
import type { ResearchEvent } from '../../../../shared/externalResearch';

/** res.write(false) is backpressure, not a failed research run. */
export function researchStreamWriter<T extends {type:string}=ResearchEvent>(output: Writable, controller: AbortController, heartbeatMs = 15_000) {
  const queue: string[] = [];
  let queuedBytes = 0, next = 0, blocked = false;
  let hasWritten = false, lastWritten = Date.now();
  const waiters = new Set<() => void>();
  const settle = () => { for (const resolve of waiters) resolve(); waiters.clear(); };
  const abort = () => { queue.length = 0; next = 0; queuedBytes = 0; blocked = false; settle(); };
  const close = () => { controller.abort(); };
  const pump = () => {
    if (controller.signal.aborted || output.destroyed) { abort(); return; }
    while (!blocked && next < queue.length) {
      const line = queue[next]; queue[next++] = '';
      queuedBytes -= Buffer.byteLength(line);
      blocked = !output.write(line);
      hasWritten = true; lastWritten = Date.now();
    }
    if (next === queue.length) { queue.length = 0; next = 0; }
    if (!blocked && !queue.length) settle();
  };
  const drain = () => { blocked = false; pump(); };
  output.on('drain', drain);
  output.on('close', close);
  output.on('error', close);
  controller.signal.addEventListener('abort', abort, { once: true });
  const heartbeat = setInterval(() => {
    // Never commit headers before validation/first actual event, or pile up keepalives under backpressure.
    if (!hasWritten || blocked || queue.length || controller.signal.aborted || output.destroyed || Date.now() - lastWritten < heartbeatMs) return;
    const line = `${JSON.stringify({ type: 'heartbeat', at: Date.now() })}\n`;
    queue.push(line); queuedBytes += Buffer.byteLength(line);
    pump();
  }, heartbeatMs);
  heartbeat.unref?.();
  return {
    write(event: T) {
      if (controller.signal.aborted || output.destroyed) return;
      const line = `${JSON.stringify(event)}\n`;
      const size = Buffer.byteLength(line);
      // Match the browser's total transport budget, including Node's buffer.
      if (queuedBytes + output.writableLength + size > 4 * 1024 * 1024) {
        controller.abort(new Error('Research stream consumer is too slow.'));
        return;
      }
      queue.push(line); queuedBytes += size; pump();
    },
    async flush() {
      if (controller.signal.aborted || (!blocked && !queue.length)) return;
      const timeout = setTimeout(() => controller.abort(new Error('Research stream consumer stalled.')), 30_000);
      try { await new Promise<void>(resolve => waiters.add(resolve)); }
      finally { clearTimeout(timeout); }
    },
    dispose() {
      clearInterval(heartbeat);
      output.removeListener('drain', drain);
      output.removeListener('close', close);
      output.removeListener('error', close);
      controller.signal.removeEventListener('abort', abort);
      abort();
    },
  };
}
