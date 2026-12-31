import type { IncomingMessage, ServerResponse } from 'node:http';

/** Own work until a response completes or its client disconnects. */
export function createHttpRequestLifetime(req: IncomingMessage, res: ServerResponse) {
  const controller = new AbortController();
  const dispose = () => {
    req.off('aborted', abort);
    res.off('close', onClose);
    res.off('finish', dispose);
  };
  const abort = () => {
    controller.abort(new DOMException('Client disconnected.', 'AbortError'));
    dispose();
  };
  const onClose = () => {
    if (!res.writableFinished) abort();
    else dispose();
  };
  req.once('aborted', abort);
  res.once('close', onClose);
  res.once('finish', dispose);
  // IncomingMessage.destroyed can also mean a normally consumed GET; only
  // request abortion or a closed, unfinished response proves disconnection.
  if (req.aborted || (res.destroyed && !res.writableFinished)) abort();
  return { signal: controller.signal, dispose };
}

/** Release listeners as soon as scoped work settles, even before HTTP completion. */
export async function withHttpRequestLifetime<T>(
  req: IncomingMessage,
  res: ServerResponse,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const lifetime = createHttpRequestLifetime(req, res);
  try {
    lifetime.signal.throwIfAborted();
    return await work(lifetime.signal);
  } finally {
    lifetime.dispose();
  }
}
