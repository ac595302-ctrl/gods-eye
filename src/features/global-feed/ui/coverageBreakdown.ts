import type {Article} from '../../../store/useNewsStore';
import {COMMON, LOADED, wordKey} from '../../../shared/loadedWords';
import type {PublisherCounts} from './coverageStories';

/** What a story's publishers are, counted once each (16 Dec 2026). Ratings and ownership describe a publisher overall,
 * from the source catalog; a publisher without a record counts as not assessed, never as a guess. Every count is of the
 * publishers in the current sample (the loaded feed plus what was found now), not of all reporting. */

/** The side with no publisher, when at least three assessed publishers on the other side carried the story. */
export function missingSide(counts: PublisherCounts): 'left' | 'right' | null {
  if (counts.left + counts.right < 3) return null;
  return counts.left === 0 ? 'left' : counts.right === 0 ? 'right' : null;
}

export {FACTUALITY_KINDS, FACTUALITY_NAMES, OWNERSHIP_KINDS, OWNERSHIP_NAMES, factualityKind, ownershipKind} from '../runtime/sources-review/publisherKinds';
type Rated = Pick<Article, 'source'> & Partial<Article>;

export function countKinds<K extends string>(articles: Rated[], kinds: readonly K[], kindOf: (article: Rated) => K): Record<K, number> {
  const counts = Object.fromEntries(kinds.map(kind => [kind, 0])) as Record<K, number>;
  for (const article of articles) counts[kindOf(article)]++;
  return counts;
}

/** A headline cut into plain text and the runs of words no other headline of the story uses: each publisher's own
 * framing ("grabs British journalist", "historic Senate win"). Two short runs at most, so the mark stays a hint. */
export function ownWording(headline: string, others: string[]): Array<{text: string; own: boolean}> {
  const used = new Set(others.flatMap(other => other.split(/\s+/).map(wordKey)).filter(Boolean));
  const tokens = headline.split(/(\s+)/);
  const own = tokens.map(token => {const key = wordKey(token); return key.length >= 4 && !COMMON.has(key) && !used.has(key);});
  // A run: own words, joined across one short common word between two own words.
  const runs: Array<[number, number]> = [];
  for (let index = 0; index < tokens.length; index++) {
    if (!own[index]) continue;
    let end = index;
    for (let next = index + 1; next < tokens.length; next++) {
      if (/^\s+$/.test(tokens[next])) continue;
      if (own[next]) {end = next; continue;}
      const after = tokens.findIndex((token, at) => at > next && !/^\s+$/.test(token));
      if (COMMON.has(wordKey(tokens[next])) && after > 0 && own[after]) {end = after; next = after; continue;}
      break;
    }
    runs.push([index, end]); index = end;
  }
  // Framing, not another angle: the run holds a loaded word ("claims", "hostile"), or it is a lowercase compound
  // modifier ("second-degree"). A label such as "Explainer-What" or a plain detail ("five seconds") is not marked.
  const ownCount = ([start, end]: [number, number]) => tokens.slice(start, end + 1).filter((token, at) => own[start + at]).length;
  const loaded = ([start, end]: [number, number]) => tokens.slice(start, end + 1).some((token, at) => own[start + at] && LOADED.has(wordKey(token)));
  const compound = ([start]: [number, number]) => /^[\p{Ll}]+-[\p{Ll}]+/u.test(tokens[start].replace(/^[\p{P}]+/u, ''));
  const meaningful = runs.filter(run => loaded(run) || compound(run));
  // A headline that shares almost nothing with the others is another angle, not a framing word: nothing is marked.
  const words = tokens.filter(token => !/^\s+$/.test(token) && token).length;
  if (others.length < 2 || !meaningful.length || meaningful.reduce((sum, run) => sum + ownCount(run), 0) > words * 0.75) return [{text: headline, own: false}];
  const kept = new Set(meaningful.sort((a, b) => ownCount(b) - ownCount(a)).slice(0, 2).map(run => run[0]));
  const parts: Array<{text: string; own: boolean}> = [];
  let cursor = 0;
  for (const [start, end] of meaningful.filter(run => kept.has(run[0])).sort((a, b) => a[0] - b[0])) {
    if (start > cursor) parts.push({text: tokens.slice(cursor, start).join(''), own: false});
    // Punctuation around a run stays plain: the mark covers words only.
    const [, lead = '', text, tail = ''] = /^([\p{P}]*)(.*?)([\p{P}]*)$/u.exec(tokens.slice(start, end + 1).join('')) || [];
    if (lead) parts.push({text: lead, own: false});
    parts.push({text, own: true});
    if (tail) parts.push({text: tail, own: false});
    cursor = end + 1;
  }
  if (cursor < tokens.length) parts.push({text: tokens.slice(cursor).join(''), own: false});
  return parts.filter(part => part.text);
}

/** How a story's coverage spread (owner, 17 Dec 2026, F-480 "a coverage timeline"): each publisher once, at the
 * earliest publication date of its articles in this sample, oldest first. Dates are the publishers' own; an article
 * without a readable date is never given one (it is counted as undated instead). */
export type TimelineSource = {publisher: string; bucket: string; records: {pubDate?: string}[]};
export function coverageTimeline(sources: TimelineSource[]) {
  // A date with no clock time ('2026-12-15') keeps day precision: it is never shown with an invented hour.
  const entries: {publisher: string; bucket: string; at: number; dayOnly: boolean}[] = [];
  let undated = 0;
  for (const source of sources) {
    const dated = source.records.map(record => ({at: Date.parse(record.pubDate || ''), dayOnly: /^\d{4}-\d{2}-\d{2}$/.test((record.pubDate || '').trim())}))
      .filter(item => Number.isFinite(item.at) && item.at > 0).sort((a, b) => a.at - b.at);
    if (dated.length) entries.push({publisher: source.publisher, bucket: source.bucket, at: dated[0].at, dayOnly: dated[0].dayOnly});
    else undated++;
  }
  entries.sort((a, b) => a.at - b.at || a.publisher.localeCompare(b.publisher));
  return {entries, undated, spanMs: entries.length > 1 ? entries[entries.length - 1].at - entries[0].at : 0};
}
