import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { UnifiedNewsArticle, UnifiedNewsSource } from './unifiedNewsService';

/** Publisher news sitemaps (22 Nov 2026). Many RSS feeds list only the latest 10-50 stories; a Google News sitemap
 * lists everything a publisher posted in the last two days. For each registered publisher host, robots.txt is read
 * at most once a day; sitemaps it declares whose address or content marks them as news sitemaps become extra
 * collector sources with the same adaptive schedule as RSS. Hosts without one cost one robots.txt request a day. */
const ROBOTS_EVERY_MS = 24 * 3_600_000, MAX_ENTRIES = 300, BYTE_LIMIT = 2_000_000;

export function newsSitemapsFromRobots(robots: string): string[] {
  return [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1].trim()).filter((url) => /^https?:\/\//.test(url) && /news/i.test(url)).slice(0, 4);
}

const decode = (value: string) => value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
const tag = (xml: string, name: string) => { const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(xml); return m ? decode(m[1]) : ''; };

/** Google News sitemap entries: <url><loc/><news:news><news:publication_date/><news:title/></news:news></url>. */
export function parseNewsSitemap(xml: string, source: Pick<UnifiedNewsSource, 'id' | 'name' | 'topics'>): UnifiedNewsArticle[] {
  const out: UnifiedNewsArticle[] = [];
  for (const block of xml.split(/<url[\s>]/i).slice(1, MAX_ENTRIES + 1)) {
    const link = tag(block, 'loc'), title = tag(block, 'news:title'), published = tag(block, 'news:publication_date');
    if (!/^https?:\/\//.test(link) || !title) continue;
    out.push({ id: 'sitemap-' + crypto.createHash('sha1').update(link).digest('hex').slice(0, 20), title, link, url: link,
      pubDate: Number.isFinite(Date.parse(published)) ? new Date(published).toISOString() : '', source: source.name, sourceId: source.id,
      contentSnippet: '', image: tag(block, 'image:loc'), category: String(source.topics?.[0] || 'WORLD'), tags: [], provider: 'rss', sourceUrl: link, rawSourceLabel: source.name } as UnifiedNewsArticle);
  }
  return out;
}

/** A source whose address was read from the publisher's own site already is the publisher's feed or news sitemap, with its
 * own section and clock: a second reading of the same site would bring the reports twice, and a local station's network
 * stories with them (22 Dec 2026). A source that offers nothing is not looked at either. */
const needsSitemaps = (source: UnifiedNewsSource) => source.transport !== 'publisher-index' && source.verification !== 'publisher-named' && !source.asleep;

export function createNewsSitemapRegistry(db: Database.Database, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  db.exec('CREATE TABLE IF NOT EXISTS news_collector_sitemaps(host TEXT PRIMARY KEY,source_id TEXT NOT NULL,sitemaps_json TEXT NOT NULL,checked_at INTEGER NOT NULL)');
  const host = (url: string) => { try { return new URL(url).hostname; } catch { return ''; } };
  const read = async (url: string, signal: AbortSignal) => {
    const response = await fetcher(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(6_000)]), headers: { Accept: 'application/xml,text/xml,text/plain;q=0.8' } });
    if (!response.ok) throw Error(`${response.status}`);
    const text = await response.text();
    return text.slice(0, BYTE_LIMIT);
  };
  return {
    /** Reads robots.txt for up to `limit` hosts not checked in the last day. */
    async discover(sources: UnifiedNewsSource[], limit: number, signal: AbortSignal) {
      const checked = new Map((db.prepare('SELECT host,checked_at FROM news_collector_sitemaps').all() as Array<{ host: string; checked_at: number }>).map((row) => [row.host, row.checked_at]));
      const first = new Map<string, UnifiedNewsSource>();
      for (const s of sources) if (needsSitemaps(s) && !first.has(host(s.url))) first.set(host(s.url), s);
      const due = [...first.entries()]
        .filter(([h]) => h && (checked.get(h) ?? 0) < now() - ROBOTS_EVERY_MS).slice(0, limit);
      for (const [h, source] of due) {
        let sitemaps: string[] = [];
        try { sitemaps = newsSitemapsFromRobots(await read(`https://${h}/robots.txt`, signal)); } catch { if (signal.aborted) return; }
        db.prepare('INSERT INTO news_collector_sitemaps(host,source_id,sitemaps_json,checked_at) VALUES(?,?,?,?) ON CONFLICT(host) DO UPDATE SET source_id=excluded.source_id,sitemaps_json=excluded.sitemaps_json,checked_at=excluded.checked_at')
          .run(h, source.id, JSON.stringify(sitemaps), now());
      }
    },
    /** Discovered news sitemaps as collector sources ("sitemap:<host>:<n>"), named and topped like their RSS source. */
    sources(registered: UnifiedNewsSource[]): UnifiedNewsSource[] {
      const byId = new Map(registered.map((s) => [s.id, s]));
      return (db.prepare('SELECT host,source_id,sitemaps_json FROM news_collector_sitemaps').all() as Array<{ host: string; source_id: string; sitemaps_json: string }>).flatMap((row) => {
        const base = byId.get(row.source_id); if (!base || !needsSitemaps(base)) return [];
        return (JSON.parse(row.sitemaps_json) as string[]).map((url, i) => ({ ...base, id: `sitemap:${row.host}:${i}`, url, transport: 'rss' as const }));
      });
    },
    async fetch(source: UnifiedNewsSource, signal: AbortSignal) { return parseNewsSitemap(await read(source.url, signal), source); },
  };
}
