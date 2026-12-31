import { createHash } from 'node:crypto';
import type express from 'express';
import { createStationLogos, sharedPlatform, type LogoFetch } from './radio/radioLogos';

/** Publisher marks for Global Feed (owner, 16 Dec 2026: "In coverage lens, every story has the same icon in the bottom
 * left, instead show the icons from the source(s)").
 *
 * Disposition: a bounded, rebuildable provider cache, the radio logo cache (radioLogos.ts) with its own folder. It keeps
 * the site icon of a publisher whose report the operator has loaded, so the page loads it from this app (no third-party
 * image requests from the page). Identity: the publisher's host from the report's own address, kept under a
 * UUID-shaped hash of that host. Bounds, expiry and recovery are the radio cache's (1,500 entries, 24 MB; a found mark
 * 24 hours, none 6 hours; nothing is migrated or backed up).
 *
 * Accuracy: the mark is the icon the report's own site declares (apple-touch-icon or icon links, then the root icons),
 * so it belongs to the site that published the page. Hosts that carry other publishers' reports (news aggregators,
 * social and video platforms) are refused: their icon would name the platform, not the publisher.
 *
 * Second reader (18 Dec 2026): Stock Desk shows a company's mark from the same cache, keyed by the host of the website
 * the profile provider reported for the instrument (assetIdentitySites.ts). Same identity (the site's host), same
 * bounds and the same refusals; no second icon store. */

const NEWS_PLATFORMS = ['news.google.com', 'google.com', 'msn.com', 'yahoo.com', 'apple.news', 'flipboard.com', 'newsbreak.com',
  'ground.news', 'feedburner.com', 'feedproxy.google.com', 'smartnews.com', 'pressreader.com', 'archive.org', 'archive.ph',
  'substack.com', 'medium.com', 'reddit.com', 'linkedin.com', 'bsky.app', 'threads.net'];
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** A publisher host this route will look up, or null: lower case, a public-looking domain name, not a shared platform. */
export function publisherMarkHost(value: string): string | null {
  const host = String(value || '').trim().toLowerCase().replace(/\.$/, '');
  if (!HOST.test(host) || /^\d+(\.\d+){3}$/.test(host)) return null;
  if (NEWS_PLATFORMS.some((domain) => host === domain || host.endsWith(`.${domain}`))) return null;
  if (sharedPlatform(`https://${host}/`)) return null;
  return host;
}

/** The cache key: a UUID-shaped hash of the host, so each mark is one file in the cache folder. */
export const publisherMarkId = (host: string) => {
  const hex = createHash('sha256').update(`publisher-mark:${host}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

export function registerPublisherMarkRoutes(app: express.Express, deps: { read: express.RequestHandler; safeFetch: LogoFetch; folder?: string; waitMs?: number }) {
  const marks = createStationLogos({ fetch: deps.safeFetch, folder: deps.folder });
  /** A publisher's mark by host, from this app's kept copy (fetched from the publisher's site on first use). */
  app.get('/api/news/publisher-mark/:host', deps.read, async (req, res) => {
    const host = publisherMarkHost(String(req.params.host || ''));
    if (!host) return res.status(400).end();
    // A new publisher's site can take seconds (23 Dec 2026: 1 to 2.8 s each, many at once). The window has six connections to
    // this server, and pictures that wait hold up its lists. The site is still read, and the next drawing has the mark.
    const reading = marks.resolve({ id: publisherMarkId(host), favicon: '', homepage: `https://${host}/` }).catch(() => null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const mark = await Promise.race([reading, new Promise<null>((resolve) => { timer = setTimeout(resolve, deps.waitMs ?? 800, null); })]);
    clearTimeout(timer);
    if (!mark) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).end(); }
    res.setHeader('Content-Type', mark.mime); res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.send(mark.bytes);
  });
  return marks;
}
