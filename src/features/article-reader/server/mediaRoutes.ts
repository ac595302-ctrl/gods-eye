import type { Express, RequestHandler } from 'express';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { createReaderMediaGate } from './mediaGate';
import type { safeExternalFetch as externalFetch, assertSafeExternalUrl as safeUrl } from '../../../platform/network/server/safeExternalFetch';
export interface ReaderMediaDependencies {
  expensiveApiLimiter: RequestHandler; requireSensitiveRead: RequestHandler;
  safeExternalFetch: typeof externalFetch; assertSafeExternalUrl: typeof safeUrl;
  readLimitedArrayBuffer(response: Response, maxBytes: number, signal?: AbortSignal): Promise<ArrayBuffer>;
}
export function registerReaderMediaRoutes(app: Express, deps: ReaderMediaDependencies) {
  const { expensiveApiLimiter, requireSensitiveRead, safeExternalFetch, assertSafeExternalUrl, readLimitedArrayBuffer } = deps;
  // BEGIN PRESERVED READER MEDIA
  const readerMediaGate = createReaderMediaGate();
  // Public news image recovery: no publisher cookies/credentials, and the same
  // SSRF/redirect/size policy as other external reads. Serve to the native image
  // decoder without retaining base64 copies in the renderer's React state.
  app.get('/api/news/reader-media', requireSensitiveRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    let release: (() => void) | undefined;
    try {
      const url = await assertSafeExternalUrl(String(req.query.url || ''));
      const source = req.query.source ? await assertSafeExternalUrl(String(req.query.source)) : undefined;
      release = await readerMediaGate.acquire(lifetime.signal);
      const { response } = await safeExternalFetch(url, {
        signal: lifetime.signal,
        headers: { 'Accept': 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/svg+xml,image/*',
          'User-Agent': 'GodsEyeArticleReader/1.0', ...(source ? { Referer: new URL(source).origin + '/' } : {}) },
      }, { timeoutMs: 8000, maxRedirects: 4, priority: 'foreground' });
      const mime = (response.headers.get('content-type') || '').split(';')[0].toLowerCase();
      const imageMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
      if (!response.ok || !['image/png','image/jpeg','image/gif','image/webp','image/avif','image/svg+xml','image/bmp'].includes(imageMime)) {
        void response.body?.cancel().catch(() => undefined);
        return res.status(response.ok ? 415 : 502).end();
      }
      const bytes = await readLimitedArrayBuffer(response, 8_000_000, lifetime.signal);
      lifetime.signal.throwIfAborted();
      res.setHeader('Content-Type', imageMime); res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.send(Buffer.from(bytes));
    } catch { if (!lifetime.signal.aborted && !res.destroyed) res.status(502).end(); }
    finally { release?.(); lifetime.dispose(); }
  });

  app.post("/api/fetch-image", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    const lifetime=createHttpRequestLifetime(req,res);
    try {
      const { url } = req.body;
      if (!url) return res.status(400).json({ error: "URL is required" });
      const safeUrl = await assertSafeExternalUrl(url);

      const { response } = await safeExternalFetch(safeUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        },signal:lifetime.signal,
      }, { timeoutMs: 8000, maxRedirects: 4 });

      if (!response.ok) { void response.body?.cancel().catch(()=>undefined);throw new Error(`Failed to fetch image: ${response.statusText}`); }
      const mimeType = response.headers.get('content-type') || 'image/jpeg';
      if (!mimeType.startsWith('image/')) {
        void response.body?.cancel().catch(()=>undefined);
        return res.status(415).json({ error: "URL did not return an image" });
      }

      const arrayBuffer = await readLimitedArrayBuffer(response, 8_000_000,lifetime.signal);
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length > 8_000_000) {
        return res.status(413).json({ error: "Image is too large" });
      }
      const base64 = buffer.toString('base64');

      res.json({ base64, mimeType });
    } catch (error: any) {
      if(lifetime.signal.aborted||res.destroyed)return;
      console.error("Error fetching image:", error);
      res.status(500).json({ error: error.message });
    } finally { lifetime.dispose(); }
  });

  // END PRESERVED READER MEDIA
}
