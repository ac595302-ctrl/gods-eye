export const RESEARCH_STREAM_IDLE_MS = 90_000;

export class ResearchStreamInterruptedError extends Error {
  constructor(readonly reason: 'idle' | 'eof' | 'transport') {
    super(`${reason === 'idle' ? 'The search stopped answering' : reason === 'eof' ? 'The search ended before the answer was complete' : 'The connection to the search was lost'}. The text shown is not complete. Try again.`);
    this.name = 'ResearchStreamInterruptedError';
  }
}

/** Own only this pending read. Never replay a POST, and retire its timer/listener. */
export async function readResearchStreamChunk<T>(reader: ReadableStreamDefaultReader<T>, signal: AbortSignal,
  remainingMs: number, cancel: () => void): Promise<ReadableStreamReadResult<T>> {
  signal.throwIfAborted();
  if (remainingMs <= 0) { cancel(); throw new ResearchStreamInterruptedError('idle'); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort!: () => void;
  try {
    return await new Promise<ReadableStreamReadResult<T>>((resolve, reject) => {
      abort = () => { cancel(); reject(signal.reason); };
      timer = setTimeout(() => { cancel(); reject(new ResearchStreamInterruptedError('idle')); }, remainingMs);
      signal.addEventListener('abort', abort, { once: true });
      reader.read().then(resolve, error => reject(signal.aborted ? signal.reason : new ResearchStreamInterruptedError('transport')));
      if (signal.aborted) abort();
    });
  } finally {
    if (timer) clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
