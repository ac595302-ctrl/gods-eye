import { createHash } from 'node:crypto';
import { z } from 'zod';
import { safeExternalFetch } from '../../network/server/safeExternalFetch';
import { checkQuote, summarizeCitationChecks, type CitationCheck, type LinkCheck, type QuoteCheck } from '../../../shared/citationIntegrity';
import {figureInText} from '../../../shared/figureClaims';
import type {NewsReference} from '../../../shared/newsHandoff';
import type {NewsCitationEvidence} from './newsCitationEvidence';
import { investigationUrlKey } from '../../../shared/investigationLensMatch';

/** Citation checks on the server (research benchmark, 7 Dec 2026). Owner: this module, for every feature that shows cited
 * work (Intel Search answers, Report Studio reports, alerts). It reads; it never writes a record or calls a model.
 *
 * Link: one HEAD request through the app's safe fetcher (public addresses only, every redirect checked), then a small
 * GET when the site refuses HEAD. Results are cached per address for six hours (2,000 addresses) so a reopened answer
 * costs nothing. At most four requests run at once and each stops after six seconds.
 * Quote: the quoted words are looked up in the text the app retains for the source: the record's description, the
 * Reader's saved publisher text, the analysis input and the record's chunks; for a news link also the retained receipt
 * of what the research read and the canonical article. Reads run on the Memory read worker. */

export const citationCheckRequest = z.object({
  citations: z.array(z.object({
    key: z.string().trim().min(1).max(120),
    url: z.string().trim().max(4000).optional(),
    provider: z.string().trim().max(40).optional(),
    recordId: z.string().trim().max(200).optional(),
    newsReference:z.object({articleId:z.string().regex(/^[A-Za-z0-9._:-]{1,180}$/),revisionId:z.string().regex(/^[A-Za-z0-9._:-]{1,180}$/)}).strict().optional(),
    figures:z.array(z.string().trim().min(1).max(80)).max(12).optional(),
    quotes: z.array(z.string().max(1200)).max(6).optional(),
  }).strict()).min(1).max(60),
  links: z.boolean().optional(),
}).strict();
export type CitationCheckRequest = z.infer<typeof citationCheckRequest>;

/** Reads go through the Memory read worker (worldMemoryReadService.ts), never the server's main thread. */
export type CitationReads = {
  record(id: string, signal?: AbortSignal): Promise<any>;
  feedReferences(inputs: Array<{ id: string; url: string }>, signal?: AbortSignal): Promise<Array<{ status: string; objectId?: string | null }>>;
};
export type CitationCheckDeps = { reads: () => CitationReads; exactNews?(reference:NewsReference,url:string,signal?:AbortSignal):Promise<NewsCitationEvidence|null>; fetch?: typeof safeExternalFetch; now?: () => number };

const LINK_TTL_MS = 6 * 3_600_000, LINK_CACHE_MAX = 2000, LINK_TIMEOUT_MS = 6000, LINK_CONCURRENCY = 4;
const linkCache = new Map<string, LinkCheck & { at: number }>();
const inflight = new Map<string, Promise<LinkCheck>>();
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function hostOf(url: string) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }

async function probe(url: string, deps: CitationCheckDeps): Promise<LinkCheck> {
  const fetcher = deps.fetch || safeExternalFetch;
  const checkedAt = new Date((deps.now || Date.now)()).toISOString();
  const attempt = async (method: 'HEAD' | 'GET') => {
    const { response, finalUrl } = await fetcher(url, { method, redirect: 'manual', headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5', ...(method === 'GET' ? { Range: 'bytes=0-2047' } : {}) } } as any, { timeoutMs: LINK_TIMEOUT_MS, maxRedirects: 5, priority: 'background' } as any);
    try { await response.body?.cancel(); } catch { /* the body is not needed */ }
    return { status: response.status, finalUrl: String(finalUrl || url) };
  };
  try {
    let result = await attempt('HEAD');
    // Many sites refuse or mishandle HEAD; a two-kilobyte GET settles it.
    if (result.status === 405 || result.status === 403 || result.status === 400 || result.status === 501 || result.status >= 500) result = await attempt('GET').catch(() => result);
    const { status, finalUrl } = result;
    if (status >= 200 && status < 400) return { verdict: hostOf(finalUrl) && hostOf(finalUrl) !== hostOf(url) ? 'redirected' : 'ok', status, ...(finalUrl !== url ? { finalUrl } : {}), checkedAt };
    if (status === 404 || status === 410) return { verdict: 'broken', status, checkedAt };
    if (status === 401 || status === 403 || status === 429 || status === 999 || status === 451) return { verdict: 'blocked', status, checkedAt, reason: status === 429 ? 'rate limited' : 'the site refuses automatic checks' };
    return { verdict: 'unreachable', status, checkedAt, reason: `HTTP ${status}` };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/not allowed|private|blocked|unsafe|loopback/i.test(message)) return { verdict: 'not-checked', checkedAt, reason: 'not a public address' };
    return { verdict: 'unreachable', checkedAt, reason: /abort|timeout/i.test(message) ? 'no answer within six seconds' : /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(message) ? 'the domain does not resolve' : 'the connection failed' };
  }
}

export async function checkCitationLink(url: string, deps: CitationCheckDeps): Promise<LinkCheck> {
  const now = (deps.now || Date.now)();
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { verdict: 'broken', checkedAt: new Date(now).toISOString(), reason: 'not a valid address' }; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { verdict: 'not-checked', checkedAt: new Date(now).toISOString(), reason: 'not a web address' };
  parsed.hash = '';
  const key = parsed.toString();
  const cached = linkCache.get(key);
  if (cached && now - cached.at < LINK_TTL_MS) { const { at: _at, ...check } = cached; return check; }
  const running = inflight.get(key);
  if (running) return running;
  const work = probe(key, deps).then(check => {
    linkCache.delete(key); linkCache.set(key, { ...check, at: now });
    while (linkCache.size > LINK_CACHE_MAX) linkCache.delete(linkCache.keys().next().value as string);
    return check;
  }).finally(() => inflight.delete(key));
  inflight.set(key, work);
  return work;
}

/** What the app keeps for one citation: its text, joined (empty when nothing is retained), and its own copy of the
 * article at that address. */
export async function retainedCitation(citation: CitationCheckRequest['citations'][number], deps: CitationCheckDeps, signal?: AbortSignal): Promise<{ text: string; held?: CitationCheck['held'] }> {
  // A historical News citation with no edition is not a locator for the
  // current URL-derived Memory record. Keep its public link check independent.
  if(citation.provider==='news'||citation.newsReference)return {text:''};
  const reads = deps.reads();
  const ids = new Set<string>();
  let articleId = '', held: CitationCheck['held'];
  if (citation.recordId) ids.add(citation.recordId);
  const url = citation.url && investigationUrlKey(citation.url);
  if (url) {
    // The receipt of what the research read from this address (researchMemory.ts keeps it under this identity).
    ids.add('wmobj_research_' + createHash('sha256').update(JSON.stringify({ publicSourceUrl: url })).digest('hex').slice(0, 32));
    try {
      const [reference] = await reads.feedReferences([{ id: '', url }], signal);
      if (reference?.status === 'available' && reference.objectId) ids.add(articleId = String(reference.objectId));
    } catch { /* no canonical article for this address */ }
  }
  const texts: string[] = [];
  for (const id of ids) {
    try {
      const detail = await reads.record(id, signal);
      if (!detail) continue;
      if (id === articleId && typeof detail.object?.createdAt === 'string') held = { since: detail.object.createdAt, text: Boolean(String(detail.readerSource?.text || detail.readerBody?.text || '').trim()) };
      texts.push(String(detail.object?.description || ''), String(detail.readerSource?.text || ''), String(detail.readerBody?.text || ''),
        ...((detail.chunks || []) as Array<{ text?: string }>).map(chunk => String(chunk.text || '')));
    } catch { /* an unreadable record leaves its text out */ }
  }
  return { text: texts.filter(text => text.trim()).join('\n\n'), ...(held ? { held } : {}) };
}

async function pool<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const index = next++; results[index] = await work(items[index]); } }));
  return results;
}

export async function checkCitations(input: CitationCheckRequest, deps: CitationCheckDeps, signal?: AbortSignal) {
  const checkedAt = new Date((deps.now || Date.now)()).toISOString();
  const checks = await pool(input.citations, LINK_CONCURRENCY, async (citation): Promise<CitationCheck> => {
    const quotes = (citation.quotes || []).filter(quote => quote.trim());
    let quote: QuoteCheck = { verdict: 'no-quote' };
    const reference=citation.newsReference;
    const exact=reference&&citation.provider==='news'&&citation.url&&!citation.recordId
      ?await deps.exactNews?.(reference,citation.url,signal):null;
    const link: LinkCheck = input.links === false || !citation.url || reference&&!exact
      ? { verdict: 'not-checked', checkedAt } : await checkCitationLink(citation.url, deps);
    signal?.throwIfAborted();
    let evidence=exact;
    if(evidence){try{evidence.assertCurrent();}catch{evidence=null;}}
    const unanswered = link.verdict === 'blocked' || link.verdict === 'unreachable';
    const kept = !reference&&(quotes.length || unanswered) ? await retainedCitation(citation, deps, signal) : null;
    if (quotes.length) {
      const results = quotes.map(item=>{
        if(!reference)return checkQuote(item,kept?.text);
        if(!evidence)return checkQuote(item,'');
        const match=evidence.segments.map(text=>checkQuote(item,text)).find(result=>result.verdict==='exact');
        return match||checkQuote(item,evidence.complete?evidence.segments[0]:'');
      });
      quote = results.find(result => result.verdict !== 'exact') || results[0];
    }
    const figures=citation.figures?.map(figure=>{
      const found=evidence?.segments.map(text=>figureInText(figure,text)).find(value=>value.found);
      return found?{figure,verdict:'found' as const,...(found.sentence?{sentence:found.sentence.slice(0,1200)}:{})}:
        {figure,verdict:evidence?.complete?'missing' as const:'unreadable' as const};
    });
    const held=evidence?.held||kept?.held;
    return { key:citation.key,...(citation.url?{url:citation.url}:{}),...(citation.recordId?{recordId:citation.recordId}:{}),
      ...(reference?{newsReference:reference}:{}),...(figures?{figures}:{}),quote,link,
      ...(unanswered&&held?{held}: {}) };

  });
  return { checkedAt, checks, summary: summarizeCitationChecks(checks) };
}

export function clearCitationLinkCache() { linkCache.clear(); }
