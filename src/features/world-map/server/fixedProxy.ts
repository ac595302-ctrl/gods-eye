import type express from 'express';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import type { safeExternalFetch as fetchExternal } from '../../../platform/network/server/safeExternalFetch';
import type { readLimitedText as readText, readLimitedArrayBuffer as readBuffer } from '../../article-reader/server/networkHelpers';

export function createFixedProxy({ safeExternalFetch, readLimitedText, readLimitedArrayBuffer }: { safeExternalFetch: typeof fetchExternal; readLimitedText: typeof readText; readLimitedArrayBuffer: typeof readBuffer }) {
  // BEGIN PRESERVED FIXED MAP PROXY
/** `json`: the upstream is a JSON API whatever content type it sends (NASA EONET labels its JSON application/rss+xml since
 * Nov 2026, and the map rejected it as non-JSON): the body must parse as JSON and is served as application/json. */
async function proxyFixedUpstream(res: express.Response, url: string, label: string, options: { timeoutMs?: number; maxBytes?: number; headers?: Record<string,string>; json?: boolean } = {}) {
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxBytes = options.maxBytes ?? 8_000_000;
  const lifetime = createHttpRequestLifetime(res.req, res);
  try {
    const { response } = await safeExternalFetch(url, { headers: options.headers, signal: lifetime.signal }, { timeoutMs, maxRedirects: 2 });
    const contentType = response.headers.get("content-type") || "text/plain; charset=utf-8";
    res.setHeader("Content-Type", contentType);

    if (!response.ok) {
      const errorText = await readLimitedText(response, 200_000, lifetime.signal).catch(() => "");
      lifetime.signal.throwIfAborted();
      return res.status(response.status).send(errorText || `${label} returned ${response.status}`);
    }

    if (/^(image|video|audio)\//i.test(contentType) || /application\/octet-stream/i.test(contentType)) {
      const arrayBuffer = await readLimitedArrayBuffer(response, maxBytes, lifetime.signal);
      return res.send(Buffer.from(arrayBuffer));
    }

    const text = await readLimitedText(response, maxBytes, lifetime.signal);
    if (options.json) {
      try { JSON.parse(text); } catch { return res.status(502).json({ error: `${label} returned a response that is not JSON.` }); }
      res.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    return res.send(text);
  } catch (error: any) {
    if (lifetime.signal.aborted || res.destroyed) return;
    const aborted = error?.name === "AbortError" || error?.name === "TimeoutError";
    console.warn(`${label} proxy failed:`, error?.message || error);
    if (res.headersSent) return res.end();
    return res.status(aborted ? 504 : 502).json({
      error: aborted ? `${label} timed out` : `${label} unavailable`,
    });
  } finally {
    lifetime.dispose();
  }
}
  // END PRESERVED FIXED MAP PROXY
  return proxyFixedUpstream;
}
