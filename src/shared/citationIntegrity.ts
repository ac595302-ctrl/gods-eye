/** Citation integrity, the shared rules (research benchmark, 7 Dec 2026: "nothing checks that cited links resolve";
 * studies found 3 to 13 per cent invented citation links in AI research tools).
 *
 * Three checks, each deterministic and explained:
 * 1. Quote: a quoted passage must occur in the retained source text. The comparison ignores case, runs of white space,
 *    curly versus straight quotation marks, dash styles and soft hyphens, and nothing else. A paraphrase is not a quote.
 * 2. Passage: where a quote is found, its character range in the retained text, so a viewer can open the source there.
 * 3. Link: whether the cited address answers (checked on the server, bounded and cached; see citationLinkCheck.ts).
 *
 * The verdict is about the citation, never about whether the claim is true. A quote found in the source shows only that
 * the source says it. */

export type QuoteVerdict = 'exact' | 'not-found' | 'no-source-text' | 'no-quote';
export type QuoteCheck = { verdict: QuoteVerdict; start?: number; end?: number; context?: string };
export type LinkVerdict = 'ok' | 'redirected' | 'broken' | 'blocked' | 'unreachable' | 'not-checked';
export type LinkCheck = { verdict: LinkVerdict; status?: number; finalUrl?: string; checkedAt: string; reason?: string };
export type CitationFigureCheck={figure:string;verdict:'found'|'missing'|'unreadable';sentence?:string};
export type CitationCheck = {
  /** A stable key for the citation within its answer or report (its number or its record ID). */
  key: string;
  url?: string;
  recordId?: string;
  revisionId?: string;
  newsReference?:import('./newsHandoff').NewsReference;
  figures?:CitationFigureCheck[];
  quote: QuoteCheck;
  link: LinkCheck;
  /** The app's own copy of the cited article, when the site itself does not answer a check: since when it is kept, and
   * whether the publisher's text is kept or only the summary. */
  held?: { since: string; text: boolean };
};
export type CitationCheckSummary = { checked: number; exact: number; notFound: number; broken: number; unverified: number; /** Links whose site did not answer a check. */ unanswered?: number; /** Of those, the ones the app keeps its own copy of. */ held?: number };

export const MAX_QUOTE_CHARS = 1200;
export const MIN_QUOTE_CHARS = 12;

/** Folds the characters that differ between copies of the same text and maps each folded character back to the
 * original offset, so a found range points at the original text. */
function foldWithMap(text: string): { folded: string; map: number[] } {
  let folded = '';
  const map: number[] = [];
  let lastSpace = true;
  for (let index = 0; index < text.length; index += 1) {
    let char = text[index];
    if (char === '­') continue; // soft hyphen
    if (/[‘’‚‛′`´]/.test(char)) char = "'";
    else if (/[“”„‟″«»]/.test(char)) char = '"';
    else if (/[‐-―−]/.test(char)) char = '-';
    else if (/[…]/.test(char)) { for (const dot of '...') { folded += dot; map.push(index); } lastSpace = false; continue; }
    if (/\s/.test(char)) { if (lastSpace) continue; char = ' '; lastSpace = true; } else lastSpace = false;
    folded += char.toLowerCase();
    map.push(index);
  }
  return { folded, map };
}

const trimQuote = (quote: string) => quote.trim().replace(/^["'“”‘’«]+|["'“”‘’»]+$/g, '').trim();

/** Finds a quoted passage in the retained source text. */
export function checkQuote(quote: string | null | undefined, sourceText: string | null | undefined): QuoteCheck {
  const wanted = trimQuote(String(quote || '')).slice(0, MAX_QUOTE_CHARS);
  if (wanted.length < MIN_QUOTE_CHARS) return { verdict: 'no-quote' };
  const text = String(sourceText || '');
  if (!text.trim()) return { verdict: 'no-source-text' };
  const source = foldWithMap(text);
  const needle = foldWithMap(wanted).folded.trim();
  // An ellipsis inside a quote marks left-out words: every part must occur, in order.
  const parts = needle.split(/\s*\.\.\.\s*/).map(part => part.trim()).filter(part => part.length >= 4);
  if (!parts.length) return { verdict: 'no-quote' };
  let from = 0, first = -1, last = -1;
  for (const part of parts) {
    const at = source.folded.indexOf(part, from);
    if (at < 0) return { verdict: 'not-found' };
    if (first < 0) first = at;
    last = at + part.length;
    from = last;
  }
  const start = source.map[first], end = (source.map[last - 1] ?? source.map[source.map.length - 1]) + 1;
  return { verdict: 'exact', start, end, context: sentenceAround(text, start, end) };
}

/** The whole sentence or sentences that hold a range (never a cut string): from the end of the previous sentence to the
 * end of the sentence where the range stops. A sentence longer than 600 characters gives the range itself. */
export function sentenceAround(text: string, start: number, end: number): string {
  let from = start;
  while (from > 0 && !/[.!?]\s/.test(text.slice(from - 2, from)) && text[from - 1] !== '\n') from -= 1;
  let to = end;
  while (to < text.length && !/[.!?]/.test(text[to - 1] || '') && text[to] !== '\n') to += 1;
  while (to < text.length && /["'\u201d\u2019\u00bb)\]]/.test(text[to])) to += 1;
  const sentence = text.slice(from, to).replace(/\s+/g, ' ').trim();
  return sentence.length <= 600 ? sentence : text.slice(start, end).replace(/\s+/g, ' ').trim();
}

/** Quoted passages in an answer: text inside straight or curly double quotation marks, long enough to be a quote. */
export function quotedPassages(text: string, max = 40): string[] {
  const found: string[] = [];
  const pattern = /["“]([^"“”]{12,1200})["”]/g;
  for (const match of String(text || '').matchAll(pattern)) {
    if (found.length >= max) break;
    const quote = match[1].trim();
    if (quote.split(/\s+/).length >= 3 && !found.includes(quote)) found.push(quote);
  }
  return found;
}

export function summarizeCitationChecks(checks: readonly CitationCheck[]): CitationCheckSummary {
  let exact = 0, notFound = 0, broken = 0, unverified = 0, unanswered = 0, held = 0;
  for (const check of checks) {
    if (check.link.verdict === 'blocked' || check.link.verdict === 'unreachable') { unanswered += 1; if (check.held) held += 1; }
    if (check.quote.verdict === 'exact') exact += 1;
    if (check.quote.verdict === 'not-found') notFound += 1;
    if (check.link.verdict === 'broken') broken += 1;
    if ((check.quote.verdict === 'no-quote' || check.quote.verdict === 'no-source-text') && (check.link.verdict === 'not-checked' || check.link.verdict === 'unreachable' || check.link.verdict === 'blocked') && !check.held) unverified += 1;
  }
  return { checked: checks.length, exact, notFound, broken, unverified, ...(unanswered ? { unanswered, held } : {}) };
}

const heldSince = (iso: string) => { const at = new Date(iso); return Number.isFinite(at.getTime()) ? at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };
/** What the app itself can say about an article whose site does not answer a check: news sites answer browsers and refuse
 * programs, so "refused" said nothing about the citation (F-431, 21 Dec 2026). */
function heldText(held: CitationCheck['held']) {
  if (!held) return '';
  const since = heldSince(held.since);
  return ` The app has kept this article${since ? ` since ${since}` : ''}${held.text ? ', with the publisher’s text' : ', with its summary'}.`;
}

/** One readable line for a check, for a badge title or a report appendix. */
export function citationCheckText(check: CitationCheck): string {
  const quote = check.quote.verdict === 'exact' ? 'The quoted words are in the retained source.'
    : check.quote.verdict === 'not-found' ? 'The quoted words are not in the retained source text.'
    : check.quote.verdict === 'no-source-text' ? 'No source text is retained, so the quote could not be checked.'
    : '';
  const link = check.link.verdict === 'ok' ? 'The link opens.'
    : check.link.verdict === 'redirected' ? `The link opens after a redirect${check.link.finalUrl ? ` to ${check.link.finalUrl}` : ''}.`
    : check.link.verdict === 'broken' ? `The link is broken${check.link.status ? ` (HTTP ${check.link.status})` : ''}.`
    : check.link.verdict === 'blocked' ? `${check.link.status === 429 ? 'The site asked for fewer checks' : 'The site answers people, not automatic checks'}${check.held ? '.' : ', so open it to confirm.'}${heldText(check.held)}`
    : check.link.verdict === 'unreachable' ? `The link could not be reached${check.link.reason ? ` (${check.link.reason})` : ''}.${heldText(check.held)}`
    : check.link.reason === 'not a public address' ? 'The address is not on the public web, so it was not checked.'
    : '';
  return [quote, link].filter(Boolean).join(' ') || 'Not checked yet.';
}

/** A text fragment address that asks a browser to scroll to and mark a passage (supported by Chromium and Safari). */
export function textFragmentUrl(url: string, passage: string): string {
  const words = passage.replace(/\s+/g, ' ').trim().split(' ');
  if (!url || words.length < 2) return url;
  const enc = (value: string) => encodeURIComponent(value).replace(/-/g, '%2D');
  const fragment = words.length <= 8 ? enc(words.join(' ')) : `${enc(words.slice(0, 4).join(' '))},${enc(words.slice(-4).join(' '))}`;
  try { const parsed = new URL(url); parsed.hash = `:~:text=${fragment}`; return parsed.toString(); } catch { return url; }
}

/** The quotes an answer ties to each citation marker: a quote counts for every [Cn] marker in the same sentence. */
export function quotesByCitation(answer: string, maxPerCitation = 6): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const sentence of String(answer || '').split(/(?<=[.!?]["”]?)\s+|\n+/)) {
    const markers = [...sentence.matchAll(/\[(C\d+)\]/g)].map(match => match[1]);
    if (!markers.length) continue;
    const quotes = quotedPassages(sentence, maxPerCitation);
    if (!quotes.length) continue;
    for (const marker of markers) {
      const list = result.get(marker) || [];
      for (const quote of quotes) if (list.length < maxPerCitation && !list.includes(quote)) list.push(quote);
      result.set(marker, list);
    }
  }
  return result;
}
