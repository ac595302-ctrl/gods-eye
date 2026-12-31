import type { Express } from 'express';
import { decodeHtmlText, unwrapCdata } from '../../../shared/htmlText';

/** Some publishers double-encode headlines ("Huang&amp;#039;s"), so the stored label of a canonical article keeps
 * "Huang&#039;s". The stored text stays as received: rewriting it would mint a new article revision ("Headline
 * changed") and re-key analysis caches, and upserts compare stored labels with the raw text producers send. Memory
 * responses instead carry the readable label, so every surface shows it (24 Nov 2026). Only `displayLabel` fields
 * are translated; feed routes are untouched because their titles are posted back for admission. */
const SUMMARY_KEYS = new Set(['description', 'summary', 'snippet', 'contentSnippet']);
export function readableLabels<T>(value: T, depth = 0): T {
  if (depth > 14 || value === null || typeof value !== 'object') return value;
  // Copy on write: a response may be a cached or store-owned object, which must keep its stored label.
  if (Array.isArray(value)) {
    let copy: unknown[] | null = null;
    value.forEach((entry, index) => { const next = readableLabels(entry, depth + 1); if (next !== entry) (copy ??= value.slice())[index] = next; });
    return (copy ?? value) as T;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  let copy: Record<string, unknown> | null = null;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const next = key === 'displayLabel' && typeof entry === 'string' ? (entry.includes('&') || entry.includes('CDATA[') ? decodeHtmlText(entry) : entry)
      // Summaries admitted from feeds that encoded CDATA as text keep the wrapper in storage; show its content.
      : SUMMARY_KEYS.has(key) && typeof entry === 'string' && entry.includes('CDATA[') ? unwrapCdata(entry)
      : entry && typeof entry === 'object' ? readableLabels(entry, depth + 1) : entry;
    if (next !== entry) (copy ??= { ...(value as Record<string, unknown>) })[key] = next;
  }
  return (copy ?? value) as T;
}
export function registerReadableMemoryLabels(app: Express) {
  app.use(['/api/world-memory', '/api/memory'], (_req, res, next) => {
    const send = res.json.bind(res);
    res.json = ((body: unknown) => send(readableLabels(body))) as typeof res.json;
    next();
  });
}
