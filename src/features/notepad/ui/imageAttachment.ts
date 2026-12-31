import type { NotepadAttachment } from '../../../store/useNotepadStore';
import { MAX_ATTACHMENT_DATA_URL_CHARS } from '../../../store/useNotepadStore';
import { readBoundedDataUrl } from '../../../utils/boundedFileRead';

const MAX_EDGE = 1400;
export const MAX_NOTEPAD_IMAGE_INPUT_BYTES = 20 * 1024 * 1024;
export const MAX_NOTEPAD_DECODED_EDGE = 12_000;
export const MAX_NOTEPAD_DECODED_PIXELS = 50_000_000;
const NOTEPAD_IMAGE_MIME_TYPES = new Set([
  'image/avif',
  'image/bmp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function isSupportedNotepadImage(file: File) {
  const mimeType = file.type.trim().toLowerCase();
  if (mimeType) return NOTEPAD_IMAGE_MIME_TYPES.has(mimeType);
  return /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);
}

/** Decode one temporary blob URL, retain only the existing 1400px compressed output. */
export async function compressNotepadImage(file: File, signal?: AbortSignal): Promise<Omit<NotepadAttachment, 'id' | 'createdAt'>> {
  signal?.throwIfAborted();
  if (!isSupportedNotepadImage(file)) throw new Error('Only supported raster image attachments are accepted.');
  if (file.size > MAX_NOTEPAD_IMAGE_INPUT_BYTES) {
    throw new Error(`${file.name} exceeds the 20 MB Notepad image limit.`);
  }
  const originalChars = `data:${file.type};base64,`.length + 4 * Math.ceil(file.size / 3);
  const fallback = async () => {
    if (originalChars > MAX_ATTACHMENT_DATA_URL_CHARS) throw new Error(`${file.name} cannot fit without image compression.`);
    // Fallback is allowed only when the original representation already fits
    // the existing durable attachment limit; no large base64 copy is made.
    const dataUrl = await readBoundedDataUrl(file, file.size, signal);
    if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_CHARS) throw new Error(`${file.name} exceeds the attachment storage limit.`);
    return { name: file.name, mimeType: file.type, size: file.size, dataUrl };
  };
  if (typeof Image === 'undefined') return fallback();

  const image = new Image();
  const url = URL.createObjectURL(file);
  let canvas: HTMLCanvasElement | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        image.onload = image.onerror = null;
        if (error) reject(error); else resolve();
      };
      const abort = () => finish(new DOMException('Image decoding cancelled.', 'AbortError'));
      const timer = setTimeout(() => finish(new Error(`Decoding ${file.name} timed out.`)), 15_000);
      signal?.addEventListener('abort', abort, { once: true });
      image.onload = () => finish();
      image.onerror = () => finish(new Error(`Could not decode ${file.name}.`));
      try { image.src = url; } catch (error) { finish(error instanceof Error ? error : new Error('Image decoding failed.')); }
    });
    signal?.throwIfAborted();
    const originalWidth = image.naturalWidth;
    const originalHeight = image.naturalHeight;
    if (!originalWidth || !originalHeight) {
      throw new Error(`${file.name} has invalid image dimensions.`);
    }
    if (
      originalWidth > MAX_NOTEPAD_DECODED_EDGE
      || originalHeight > MAX_NOTEPAD_DECODED_EDGE
      || originalWidth * originalHeight > MAX_NOTEPAD_DECODED_PIXELS
    ) {
      throw new Error(`${file.name} exceeds the safe decoded-image dimensions.`);
    }
    const scale = Math.min(1, MAX_EDGE / Math.max(originalWidth, originalHeight));
    const width = Math.max(1, Math.round(originalWidth * scale));
    const height = Math.max(1, Math.round(originalHeight * scale));
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return await fallback();
    context.drawImage(image, 0, 0, width, height);
    const mimeType = file.type === 'image/png' && originalChars < 550_000 ? 'image/png' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(mimeType, 0.82);
    if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_CHARS) throw new Error(`${file.name} exceeds the attachment storage limit after compression.`);
    return { name: file.name, mimeType, size: Math.round(dataUrl.length * 3 / 4), dataUrl, width, height };
  } finally {
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}
