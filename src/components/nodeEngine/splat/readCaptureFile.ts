import {readPlyHeader, readSplatHeader, readSpzHeader, splatFormatOf, type SplatHeader} from './splatFormats';
import {LARGE_ORIGINAL_MAX_BYTES} from '../../../platform/workspace/shared/originals';

const PREFIX_BYTES = 2 * 1024 * 1024;
/** Inspect a bounded header/sample, not the entire capture. The complete file
 * is retained separately. Sampled bounds are placement hints, not full bounds. */
export async function readCaptureFile(file: File, signal: AbortSignal): Promise<SplatHeader> {
  signal.throwIfAborted();
  const format = splatFormatOf(file.name);
  if (!format || !file.size || file.size > LARGE_ORIGINAL_MAX_BYTES) throw Error('Choose a .ply, .splat or .spz capture up to 2 GiB.');
  if (format !== 'spz') {
    const bytes = new Uint8Array(await file.slice(0, PREFIX_BYTES).arrayBuffer());
    signal.throwIfAborted();
    if (format === 'splat') return readSplatHeader(bytes, file.size);
    const header = readPlyHeader(bytes, file.size);
    const properties = new Set(header.properties);
    if (!['opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3', 'f_dc_0', 'f_dc_1', 'f_dc_2'].every(name => properties.has(name))) {
      throw Error('This PLY is not a Gaussian capture. Meshes and ordinary point clouds need their own import format.');
    }
    return header;
  }
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, {once: true});
  try {
    while (length < PREFIX_BYTES) {
      signal.throwIfAborted();
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value.subarray(0, PREFIX_BYTES - length);
      chunks.push(chunk); length += chunk.length;
    }
    signal.throwIfAborted();
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
    return readSpzHeader(bytes);
  } finally {
    signal.removeEventListener('abort', cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
