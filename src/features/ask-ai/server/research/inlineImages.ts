import { safeExternalFetch, type SafeExternalFetchOptions } from '../../../../platform/network/server/safeExternalFetch';
import { createExternalTransportDeadline } from '../../../../platform/network/server/externalTransportDeadline';
import { researchOutputUrl } from '../../../../shared/researchOutputUrl';
import { ExternalTransportScheduler } from '../../../../platform/network/server/externalTransportScheduler';

export const INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
export const INLINE_IMAGE_PIXELS = 32_000_000;
type Image = { bytes: Buffer; mime: string };
type ImageFetch = (url: string, init?: RequestInit, options?: SafeExternalFetchOptions) => Promise<Response>;
/** Raster metadata only, never execute SVG or decode an unbounded image in Node. */
export function inspectInlineImage(bytes: Buffer): { mime: string; width: number; height: number } {
  let mime = '', width = 0, height = 0;
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.toString('ascii',12,16) === 'IHDR') {
    mime = 'image/png'; width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);
    // Avoid animated PNGs occupying processing time after the reply is idle.
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      if (bytes.toString('ascii', offset + 4, offset + 8) === 'acTL') throw Error('Animated images are not supported inline.');
      if (length > bytes.length - offset - 12) break;
      offset += 12 + length;
    }
  } else if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || marker >= 208 && marker <= 215) continue;
      if (offset + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker) && length >= 8) {
        mime = 'image/jpeg'; height = bytes.readUInt16BE(offset + 3); width = bytes.readUInt16BE(offset + 5); break;
      }
      offset += length;
    }
  } else if (bytes.length >= 30 && bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') {
    mime = 'image/webp'; const kind = bytes.toString('ascii',12,16);
    if (kind === 'VP8X') {
      if (bytes[20] & 2) throw Error('Animated images are not supported inline.');
      width = 1 + bytes.readUIntLE(24,3); height = 1 + bytes.readUIntLE(27,3);
    } else if (kind === 'VP8 ' && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
      width = bytes.readUInt16LE(26) & 16383; height = bytes.readUInt16LE(28) & 16383;
    } else if (kind === 'VP8L' && bytes[20] === 47) {
      width = 1 + ((bytes[21] | bytes[22] << 8) & 16383);
      height = 1 + ((bytes[22] >> 6 | bytes[23] << 2 | bytes[24] << 10) & 16383);
    }
  }
  if (!mime || !width || !height || width > 8192 || height > 8192 || width * height > INLINE_IMAGE_PIXELS) throw Error('Image format or dimensions are not supported inline.');
  return { mime, width, height };
}

/** Bounded global memory cache and two in-flight bodies, no persistent media. */
export class ResearchInlineImages {
  private readonly cache = new Map<string, Image & { expires: number }>();
  private bytes = 0;
  private active = 0;
  private readonly scheduler = new ExternalTransportScheduler({ concurrency: 2, perHost: 2, maxQueued: 32, foregroundBurst: 3 });
  constructor(private readonly fetchImage: ImageFetch = async (url, init, options) => (await safeExternalFetch(url, init, options)).response, private readonly now = Date.now) {}
  async read(raw: string, signal?: AbortSignal): Promise<Image> {
    const url = researchOutputUrl(raw);
    if (!url) throw Error('Invalid public image URL.');
    signal?.throwIfAborted();
    for (const [key, value] of this.cache) if (value.expires <= this.now()) { this.cache.delete(key); this.bytes -= value.bytes.length; }
    const cached = this.cache.get(url);
    if (cached) { this.cache.delete(url); this.cache.set(url, cached); return cached; }
    const deadline = createExternalTransportDeadline(12000, [signal]);
    let release: (() => void) | undefined;
    let response: Response | undefined;
    try {
      release = await this.scheduler.acquire('inline-images', 'foreground', deadline.signal); this.active++;
      const shared = this.cache.get(url); if (shared && shared.expires > this.now()) return shared;
      response = await deadline.run(() => this.fetchImage(url, { method: 'GET', credentials: 'omit', headers: { Accept: 'image/webp,image/png,image/jpeg;q=0.9' } }, { signal: deadline.signal, timeoutMs: 12000, maxRedirects: 3, retries: 0, priority: 'foreground' }), late => { void late.body?.cancel().catch(() => {}); });
      if (!response.ok || !response.body || Number(response.headers.get('content-length') || 0) > INLINE_IMAGE_BYTES) throw Error('Image source is unavailable or too large.');
      const chunks: Buffer[] = []; let size = 0;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await deadline.run(() => reader.read());
          if (done) break;
          size += value.length; if (size > INLINE_IMAGE_BYTES) throw Error('Image source is too large.');
          chunks.push(Buffer.from(value));
        }
      } finally { void reader.cancel().catch(() => {}); }
      const bytes = Buffer.concat(chunks, size);
      const { mime } = inspectInlineImage(bytes);
      const result = { bytes, mime };
      while (this.bytes + size > 12 * 1024 * 1024 || this.cache.size >= 32) {
        const oldest = this.cache.keys().next().value; if (!oldest) break;
        this.bytes -= this.cache.get(oldest)!.bytes.length; this.cache.delete(oldest);
      }
      const replaced = this.cache.get(url); if (replaced) this.bytes -= replaced.bytes.length;
      this.cache.set(url, { ...result, expires: this.now() + 300000 }); this.bytes += size;
      return result;
    } finally { deadline.cancel(Error('Image request finished.')); deadline.dispose(); if (release) { this.active--; release(); } void response?.body?.cancel().catch(() => {}); }
  }
  snapshot() { return { bytes: this.bytes, entries: this.cache.size, active: this.active }; }
}
