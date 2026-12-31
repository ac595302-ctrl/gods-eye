/** Reject before allocating a base64 representation; release all listeners on settlement. */
export function readBoundedDataUrl(file: File, maxBytes: number, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (file.size > maxBytes) return Promise.reject(new Error(`${file.name} exceeds the file size limit.`));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    let settled = false;
    const finish = (error?: unknown, value?: string) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      reader.onload = reader.onerror = reader.onabort = null;
      if (error) reject(error);
      else resolve(value!);
    };
    const abort = () => {
      finish(signal?.reason || new DOMException('File read cancelled.', 'AbortError'));
      reader.abort();
    };
    reader.onload = () => typeof reader.result === 'string'
      ? finish(undefined, reader.result)
      : finish(new Error(`Could not read ${file.name}`));
    reader.onerror = () => finish(reader.error || new Error(`Could not read ${file.name}`));
    reader.onabort = () => finish(new DOMException('File read cancelled.', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    try { reader.readAsDataURL(file); } catch (error) { finish(error); }
  });
}

/** Reject before decoding text; cancellation releases the FileReader and every listener. */
export function readBoundedText(file: File, maxBytes: number, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (file.size > maxBytes) return Promise.reject(new Error(`${file.name} exceeds the file size limit.`));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    let settled = false;
    const finish = (error?: unknown, value?: string) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      reader.onload = reader.onerror = reader.onabort = null;
      if (error) reject(error);
      else resolve(value!);
    };
    const abort = () => {
      finish(signal?.reason || new DOMException('File read cancelled.', 'AbortError'));
      reader.abort();
    };
    reader.onload = () => typeof reader.result === 'string'
      ? finish(undefined, reader.result)
      : finish(new Error(`Could not read ${file.name}`));
    reader.onerror = () => finish(reader.error || new Error(`Could not read ${file.name}`));
    reader.onabort = () => finish(new DOMException('File read cancelled.', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    try { reader.readAsText(file); } catch (error) { finish(error); }
  });
}
