import { noJson } from '../shared/noJson';
import { readBoundedDataUrl } from '../utils/boundedFileRead';
import { fetchUploadLimits, UploadPolicyUnavailableError } from '../utils/uploadPolicy';

export const MAX_LAUNCH_LOGO_BYTES = 2_000_000;
export const MAX_LAUNCH_LOGO_EDGE = 8_192;
export const MAX_LAUNCH_LOGO_PIXELS = 32_000_000;
export const LAUNCH_LOGO_REQUEST_HEADROOM_BYTES = 16 * 1024;
const LAUNCH_LOGO_DECODE_TIMEOUT_MS = 10_000;
const LAUNCH_LOGO_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const abortError = (signal?: AbortSignal) => (
  signal?.reason instanceof Error
    ? signal.reason
    : new DOMException('Logo upload cancelled.', 'AbortError')
);

export function getLaunchLogoMaxBytes(jsonBodyLimitBytes: number) {
  if (!Number.isSafeInteger(jsonBodyLimitBytes) || jsonBodyLimitBytes <= LAUNCH_LOGO_REQUEST_HEADROOM_BYTES + 1) return 0;
  const availableBase64Chars = jsonBodyLimitBytes - LAUNCH_LOGO_REQUEST_HEADROOM_BYTES;
  return Math.min(MAX_LAUNCH_LOGO_BYTES, Math.floor(availableBase64Chars / 4) * 3);
}

export function validateLaunchLogoInput(file: File, maxBytes: number) {
  const mimeType = file.type.trim().toLowerCase();
  if (!LAUNCH_LOGO_MIME_TYPES.has(mimeType)) {
    throw new Error('Logo must be a PNG, JPEG, or WEBP image.');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error('Logo upload limits are unavailable. Retry in a moment.');
  }
  if (file.size > maxBytes) {
    throw new Error(`Logo exceeds the ${Math.floor(maxBytes / 1024)} KB upload limit.`);
  }
}

async function validateLaunchLogoDimensions(file: File, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') return;

  const image = new Image();
  const objectUrl = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        image.onload = image.onerror = null;
        if (error) reject(error);
        else resolve();
      };
      const onAbort = () => finish(abortError(signal));
      const timer = setTimeout(
        () => finish(new Error(`Decoding ${file.name} timed out.`)),
        LAUNCH_LOGO_DECODE_TIMEOUT_MS,
      );
      signal?.addEventListener('abort', onAbort, { once: true });
      image.onload = () => finish();
      image.onerror = () => finish(new Error(`Could not decode ${file.name}.`));
      try {
        image.src = objectUrl;
      } catch (error) {
        finish(error instanceof Error ? error : new Error(`Could not decode ${file.name}.`));
      }
    });
    signal?.throwIfAborted();
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error(`${file.name} has invalid image dimensions.`);
    }
    if (width > MAX_LAUNCH_LOGO_EDGE || height > MAX_LAUNCH_LOGO_EDGE || width * height > MAX_LAUNCH_LOGO_PIXELS) {
      throw new Error(`${file.name} exceeds the safe decoded-image dimensions.`);
    }
  } finally {
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(objectUrl);
  }
}

export async function prepareLaunchLogo(file: File, maxBytes: number, signal?: AbortSignal) {
  validateLaunchLogoInput(file, maxBytes);
  await validateLaunchLogoDimensions(file, signal);
  return readBoundedDataUrl(file, maxBytes, signal);
}

export async function uploadLaunchLogo(file: File, signal?: AbortSignal) {
  const limits = await fetchUploadLimits(signal);
  const maxBytes = getLaunchLogoMaxBytes(limits.jsonBodyLimitBytes);
  if (maxBytes <= 0) throw new UploadPolicyUnavailableError();
  const base64 = await prepareLaunchLogo(file, maxBytes, signal);
  const response = await fetch('/api/upload-logo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: base64 }),
    signal,
  });
  const payload = await response.json().catch(noJson);
  if (!response.ok) throw new Error(String(payload?.error || `Logo upload failed (${response.status}).`));
  return base64;
}
