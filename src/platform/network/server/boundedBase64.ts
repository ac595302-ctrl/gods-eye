export class Base64InputError extends Error {
  constructor(message: string, readonly status: 400 | 413) { super(message); }
}

/** Validate and calculate decoded length before allocating the binary buffer. */
export function decodeBoundedBase64(value: unknown, maxBytes: number): Buffer {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error('Invalid decoded-byte limit.');
  if (typeof value !== 'string') throw new Base64InputError('Document base64 data must be a string.', 400);
  // Accept MIME whitespace and URL-safe alphabet, as Node's base64 decoder does.
  const normalized = value.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(normalized)) throw new Base64InputError('Invalid document base64 data.', 400);
  const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0;
  const dataLength = normalized.length - padding;
  if (dataLength % 4 === 1 || (padding > 0 && (normalized.length % 4 !== 0 || dataLength === 0))) {
    throw new Base64InputError('Invalid document base64 padding.', 400);
  }
  const decodedBytes = Math.floor(dataLength * 3 / 4);
  if (decodedBytes > maxBytes) throw new Base64InputError('Document is too large', 413);
  return Buffer.from(normalized, 'base64');
}
