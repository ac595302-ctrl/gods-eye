import {useEffect, useMemo, useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
import {coverageOf, namesIn, normalizeName} from '../../../shared/questionCoverage';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import {keepFoundFor} from './foundReports';
import {intelRuntimeClient} from '../../../application/clients/intelRuntimeClient';
import {readCanonicalNewsAutomaticProjectionPreference} from '../runtime/canonical-news/canonicalNewsAutomaticProjectionPreference';

/** Other publishers kept for one story: room for a wide story without an endless page (16 Dec 2026; was 8). */
const ENOUGH = 60;
/** Whether another headline reports the same event: a name of the story and a good part of its words. */
export function sameEvent(storyTitle: string, article: Pick<Article, 'title' | 'contentSnippet'>): boolean {
  const names = namesIn(storyTitle), words = new Set(normalizeName(`${article.title} ${article.contentSnippet || ''}`).split(' ')), {matched, share} = coverageOf(`${article.title} ${article.contentSnippet || ''}`, storyTitle);
  return matched >= 3 && share >= 0.4 && (!names.length || names.filter(name => words.has(name)).length >= Math.min(2, names.length));
}

/** Found reports already sent to Memory in this window (by address), so reopening a story sends nothing again. */
const sent = new Set<string>();
export type FoundKept = {state: 'off' | 'saving' | 'saved' | 'failed'; saved: number};

/** Found reports join the canonical stream through the feed's own delivery owner and switch (16 Dec 2026, owner: everything
 * new is in Unified Memory). Automatic delivery off: nothing is sent and the cards say so. One request of at most 60. */
async function keepFound(articles: Article[], topic: string, signal: AbortSignal): Promise<FoundKept> {
  if (!readCanonicalNewsAutomaticProjectionPreference()) return {state: 'off', saved: 0};
  const fresh = articles.filter(article => article.link && !sent.has(article.link)).slice(0, 60);
  const before = articles.length - fresh.length;
  if (!fresh.length) return {state: 'saved', saved: before};
  const result = await intelRuntimeClient.automaticallyProjectCanonicalNewsArticles(fresh, topic, signal);
  let saved = before;
  result.outcomes.forEach((outcome, index) => { if (outcome.status === 'promoted' || outcome.status === 'reused') { saved++; sent.add(fresh[index].link); } });
  if (sent.size > 4000) sent.clear();
  return {state: saved === articles.length ? 'saved' : 'failed', saved};
}

/** Other publishers' reports of a story, found now (no model). The feed holds what its channels sent; a comparison of one
 * publisher compares nothing. The quick index answers first; the wide read (see findWideReports) follows and replaces
 * it, and what a slower index still finds joins later without a sign of waiting. What is found is shown, labelled and, with automatic delivery on, kept in Memory (keepFound). */
export function useMoreCoverage(story: {id: string; leadTitle: string; records: Article[]} | undefined): {articles: Article[]; searching: boolean; kept: FoundKept; /** The search did not answer: nothing found is then not a result. */ failed: boolean; again(): void} {
  const [found, setFound] = useState<{id: string; articles: Article[]; wide: boolean; failed?: boolean}>({id: '', articles: [], wide: false}), [tries, setTries] = useState(0);
  const again = () => { setFound({id: '', articles: [], wide: false}); setTries(count => count + 1); };
  const [kept, setKept] = useState<{id: string} & FoundKept>({id: '', state: 'off', saved: 0});
  const id = story?.id || '', title = story?.leadTitle || '';
  useEffect(() => {
    if (!id || !title) return;
    const owner = new AbortController(), q = encodeURIComponent(title.slice(0, 150));
    const read = async (look: string) => {
      const response = await fetch(`/api/news/new-reports?${look}q=${q}`, {credentials: 'same-origin', signal: owner.signal});
      if (!response.ok) throw Error('The search did not answer.');
      const body = await response.json() as {articles?: Article[]; waiting?: boolean};
      return {articles: (body.articles || []).filter(article => sameEvent(title, article)), waiting: body.waiting === true};
    };
    let answered = false;
    const show = (articles: Article[]) => { if (!owner.signal.aborted) setFound(current => ({id, wide: true, failed: !answered,
      articles: articles.length >= (current.id === id ? current.articles.length : 0) ? articles : current.articles})); };
    void (async () => {
      await read('').then(({articles}) => { answered = true; if (!owner.signal.aborted) setFound({id, articles, wide: false}); }).catch(() => {});
      const wide = await read('wide=1&').then(value => { answered = true; return value; }).catch(() => ({articles: [] as Article[], waiting: false}));
      show(wide.articles);
      // The slow index can add reports for some seconds more. The page is ready without them.
      if (wide.waiting && !owner.signal.aborted) await read('wide=1&whole=1&').then(({articles}) => show(articles)).catch(() => {});
    })();
    return () => owner.abort();
  }, [id, title, tries]);
  const keptArticles = useMemo(() => story && found.id === id ? keptOf(story, found.articles) : [], [story, found.id, found.articles, id]);
  const keptKey = found.wide ? keptArticles.map(article => article.link).join('\n') : '';
  const topic = story?.records[0]?.category || 'WORLD';
  useEffect(() => {
    if (!keptKey) return;
    const owner = new AbortController(), articles = keptArticles;
    keepFoundFor(id, articles);
    setKept({id, state: 'saving', saved: 0});
    keepFound(articles, topic, owner.signal).then(result => { if (!owner.signal.aborted) setKept({id, ...result}); })
      .catch(() => { if (!owner.signal.aborted) setKept({id, state: 'failed', saved: 0}); });
    return () => owner.abort();
    // keptKey names the articles; the list itself is rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, keptKey, topic]);
  if (!story) return {articles: keptArticles, searching: false, kept: {state: 'off', saved: 0}, failed: false, again};
  if (found.id !== id) return {articles: keptArticles, searching: true, kept: {state: 'off', saved: 0}, failed: false, again};
  return {failed: found.wide && Boolean(found.failed), again, articles: keptArticles, searching: !found.wide, kept: kept.id === id ? kept : {state: found.wide ? 'saving' : 'off', saved: 0}};
}

/** One report per publisher the story does not already hold, at most ENOUGH. */
function keptOf(story: {records: Article[]}, articles: Article[]): Article[] {
  const publishers = new Set(story.records.map(article => getArticlePublisherDisplayName(article).toLowerCase())), titles = new Set(story.records.map(article => normalizeName(article.title))), kept: Article[] = [];
  for (const article of articles) {
    const publisher = getArticlePublisherDisplayName(article).toLowerCase();
    if (publishers.has(publisher) || titles.has(normalizeName(article.title))) continue;
    publishers.add(publisher); kept.push(article);
    if (kept.length === ENOUGH) break;
  }
  return kept;
}
