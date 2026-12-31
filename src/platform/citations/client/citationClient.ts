import { noJson } from '../../../shared/noJson';
import type { ResearchCitation } from '../../../shared/externalResearch';
import { quotesByCitation, type CitationCheck, type CitationCheckSummary } from '../../../shared/citationIntegrity';

/** Browser side of citation checks (7 Dec 2026). One request per answer or report; results are kept for this window so a
 * re-render or a reopened panel does not ask again. The server caches link answers for six hours as well. */
export type CitationCheckResult = { checkedAt: string; checks: CitationCheck[]; summary: CitationCheckSummary };
const results = new Map<string, Promise<CitationCheckResult>>();
export function invalidateNewsCitationChecks(){
  for(const key of results.keys())if(key.includes('"newsReference"'))results.delete(key);
}

export function citationCheckInput(answer: string, citations: readonly ResearchCitation[]) {
  const quotes = quotesByCitation(answer);
  return citations.slice(0, 60).map(citation => ({
    key: citation.id.slice(0, 120),
    ...(citation.url && /^https?:\/\//i.test(citation.url) ? { url: citation.url.slice(0, 4000) } : {}),
    provider: citation.provider,
    ...(citation.provider==='news'&&citation.newsReference?{newsReference:citation.newsReference}:{}),
    ...(citation.provider === 'memory' && citation.remoteId ? { recordId: String(citation.remoteId).slice(0, 200) } : {}),
    ...(quotes.get(citation.id)?.length ? { quotes: quotes.get(citation.id)!.slice(0, 6) } : {}),
  }));
}

/** The check of this answer that already ran or is running in this window, or undefined; never a new request. */
export function settledCitationChecks(answer: string, citations: readonly ResearchCitation[]): Promise<CitationCheckResult> | undefined {
  return results.get(JSON.stringify(citationCheckInput(answer, citations)));
}

const QUOTE_VERDICTS = new Set(['exact', 'not-found', 'no-source-text', 'no-quote']);
const LINK_VERDICTS = new Set(['ok', 'redirected', 'broken', 'blocked', 'unreachable', 'not-checked']);
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
/** The reply read strictly: a reply in any other form (a proxy page, an older server) is a failed check, never a broken
 * answer view. */
export function readCitationCheckResult(body: unknown): CitationCheckResult | null {
  const value = body as Partial<CitationCheckResult> | null;
  if (!value || typeof value !== 'object' || typeof value.checkedAt !== 'string' || !Array.isArray(value.checks)) return null;
  const summary = value.summary as Partial<CitationCheckSummary> | undefined;
  if (!summary || !count(summary.checked) || !count(summary.exact) || !count(summary.notFound) || !count(summary.broken) || !count(summary.unverified)) return null;
  const valid = value.checks.every(check => check && typeof check === 'object' && typeof check.key === 'string'
    && (check.newsReference===undefined||!!check.newsReference&&typeof check.newsReference.articleId==='string'&&typeof check.newsReference.revisionId==='string')
    && (check.figures===undefined||Array.isArray(check.figures)&&check.figures.every(item=>item&&typeof item.figure==='string'&&['found','missing','unreadable'].includes(item.verdict)&&(item.sentence===undefined||typeof item.sentence==='string')))
    && check.quote && QUOTE_VERDICTS.has(check.quote.verdict) && (check.quote.context === undefined || typeof check.quote.context === 'string')
    && check.link && LINK_VERDICTS.has(check.link.verdict) && typeof check.link.checkedAt === 'string'
    && (check.held === undefined || check.held && typeof check.held.since === 'string' && typeof check.held.text === 'boolean'));
  return valid ? { checkedAt: value.checkedAt, checks: value.checks as CitationCheck[], summary: summary as CitationCheckSummary } : null;
}

export async function requestNewsFigures(citation:ResearchCitation,figures:string[],signal:AbortSignal){
  if(citation.provider!=='news'||!citation.newsReference||!citation.url||!figures.length||figures.length>12)return [];
  const input={key:citation.id.slice(0,120),provider:'news',url:citation.url,newsReference:citation.newsReference,figures};
  const response=await fetch('/api/citations/check',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({citations:[input],links:false}),signal});
  if(!response.ok)return [];
  const result=readCitationCheckResult(await response.json()),check=result?.checks[0];
  if(result?.checks.length!==1||check?.key!==input.key||check.newsReference?.articleId!==input.newsReference.articleId||
     check.newsReference.revisionId!==input.newsReference.revisionId||check.figures?.length!==figures.length||
     check.figures.some((item,index)=>item.figure!==figures[index]))return [];
  return check.figures;
}

export function requestCitationChecks(answer: string, citations: readonly ResearchCitation[], signal?: AbortSignal, refresh = false): Promise<CitationCheckResult> {
  const input = citationCheckInput(answer, citations);
  const key = JSON.stringify(input);
  if (!refresh && results.has(key)) return results.get(key)!;
  const work = fetch('/api/citations/check', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ citations: input }), signal })
    .then(async response => {
      const body = await response.json().catch(noJson) as { error?: unknown };
      if (!response.ok) throw Error(typeof body.error === 'string' && body.error.length < 200 ? body.error : `The citations could not be checked (HTTP ${response.status}).`);
      const result = readCitationCheckResult(body);
      if (!result||result.checks.length!==input.length||result.checks.some((check,index)=>{
        const expected=input[index];
        return check.key!==expected.key||Boolean(check.newsReference)!==Boolean(expected.newsReference)||
          expected.newsReference&&(check.newsReference?.articleId!==expected.newsReference.articleId||check.newsReference?.revisionId!==expected.newsReference.revisionId);
      })) throw Error('The citation check answered in an unexpected form.');
      return result;
    });
  results.set(key, work);
  work.catch(() => {if(results.get(key)===work)results.delete(key);});
  if (results.size > 60) results.delete(results.keys().next().value as string);
  return work;
}
