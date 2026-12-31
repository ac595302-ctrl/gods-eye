import crypto from 'node:crypto';
import type { UnifiedNewsArticle } from './unifiedNewsService';

/** GDELT DOC 2.0 article search (free, no key; global coverage updated every 15 minutes). Used only by the
 * background collector to widen thin, recent topics the operator has searched. Titles and links only; the
 * article text is fetched later by the existing Reader path if the operator opens it. English sources only for
 * now, so a topic is not flooded with untranslated items; the app's translation stays available for the rest. */
const GDELT_URL = 'https://api.gdeltproject.org/api/v2/doc/doc';

/** Short queries are matched as an exact phrase ("Premier League"); longer ones as all words. */
export function gdeltQuery(query: string) {
  const words = query.replace(/["()]/g, ' ').split(/\s+/).filter((word) => word.length >= 3).slice(0, 8);
  if (!words.length) return '';
  return `${words.length <= 3 ? `"${words.join(' ')}"` : words.join(' ')} sourcelang:english`;
}

const isoFromSeenDate = (value: string) => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value || '');
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : '';
};

/** GDELT asks for one request in five seconds from an address (it answers 429 otherwise, measured 16 Dec 2026). Every
 * caller in the app (the collector's watched topics, Coverage Lens) takes turns here; a refused read waits one more turn
 * and is asked once again. It answers slowly (9.9 s measured), so a read may take 15 s. A caller that cannot wait long says so with maxWaitMs and gets an error instead. */
const GDELT_GAP_MS = 5_500;
/** From some addresses it refuses every read, or drops the connection after ten seconds (23 Dec 2026: 10 to 23 s for each
 * story, with nothing found). After a failed read, a caller that a person waits for (`maxWaitMs`) skips it for ten
 * minutes. The collector's own reads still try, and one answer ends the rest. */
const GDELT_REST_MS = 10 * 60_000;
let gdeltTurn = 0, gdeltRestUntil = 0;
async function takeTurn(signal: AbortSignal, gap: number, maxWait: number) {
  const wait = Math.max(0, gdeltTurn + gap - Date.now());
  if (wait > maxWait) throw Error('The GDELT index is busy.');
  gdeltTurn = Date.now() + wait;
  if (wait) await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, wait);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

/** `built` is a finished GDELT query (Coverage Lens asks for a story's shared words, each required, not a phrase). */
export async function gdeltArticles(query: string, topic: string, signal: AbortSignal, fetcher: typeof fetch = fetch,
  options: { built?: string; maxrecords?: number; timespan?: string; sort?: 'DateDesc' | 'HybridRel'; gapMs?: number; maxWaitMs?: number } = {}): Promise<UnifiedNewsArticle[]> {
  const q = options.built ?? gdeltQuery(query);
  if (!q) return [];
  const url = `${GDELT_URL}?query=${encodeURIComponent(q)}&mode=ArtList&format=json&maxrecords=${options.maxrecords ?? 75}&timespan=${options.timespan ?? '3d'}&sort=${options.sort ?? 'DateDesc'}`;
  const gap = options.gapMs ?? GDELT_GAP_MS, maxWait = options.maxWaitMs ?? 60_000;
  const waitedFor = options.maxWaitMs !== undefined;
  if (waitedFor && Date.now() < gdeltRestUntil) throw Error('The GDELT index did not answer a moment ago.');
  let response: Response;
  try {
    for (let attempt = 1; ; attempt++) {
      await takeTurn(signal, gap, maxWait);
      response = await fetcher(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), headers: { Accept: 'application/json' } });
      if (response.status !== 429 || waitedFor || attempt === 2) break;
    }
    if (!response.ok) throw Error(`GDELT returned ${response.status}.`);
  } catch (error) {
    // A caller that stopped, or a full queue, says nothing about the index.
    if (!signal.aborted && !/is busy/.test(String((error as Error)?.message))) gdeltRestUntil = Date.now() + GDELT_REST_MS;
    throw error;
  }
  gdeltRestUntil = 0;
  const text = await response.text();
  let body: { articles?: Array<{ url?: string; title?: string; seendate?: string; domain?: string; socialimage?: string }> };
  try { body = JSON.parse(text); } catch { return []; }
  return (body.articles || []).flatMap((item) => {
    const link = String(item.url || ''), title = String(item.title || '').trim();
    if (!/^https?:\/\//.test(link) || !title) return [];
    const domain = String(item.domain || '').replace(/^www\./, '');
    return [{
      id: 'gdelt-' + crypto.createHash('sha1').update(link).digest('hex').slice(0, 20), title, link, url: link,
      pubDate: isoFromSeenDate(String(item.seendate || '')), source: domain, sourceId: 'gdelt',
      contentSnippet: '', image: String(item.socialimage || ''), category: topic, tags: [], provider: 'web-discovery' as const,
      sourceUrl: link, rawSourceLabel: domain,
    } as UnifiedNewsArticle];
  });
}
