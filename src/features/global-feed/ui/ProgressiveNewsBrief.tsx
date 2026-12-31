import React, { useLayoutEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Article } from '../../../store/useNewsStore';
import {
  buildInstantNewsSummary,
  newsSummaryArticleKey,
  readerNewsSummaryCandidate,
  type NewsSummaryCandidate,
} from '../runtime/sources-review/newsSummaryMemory';

export interface ProgressiveNewsBriefProps {
  article: Article;
  storyContext?: {
    articleCount: number;
    sourceCount: number;
    sourceDiversity: number;
  } | null;
  onOpenReader: (article: Article) => void;
}

function looksLikeSerializedBrief(value: string) {
  const text = value.trim();
  return /^[\[{]/.test(text) && /["'](?:summary|brief|entities)["']\s*:/.test(text.slice(0, 1_000));
}

function readableSummary(candidate: NewsSummaryCandidate, fallback: NewsSummaryCandidate) {
  const summary = String(candidate.summary || '').replace(/\s+/g, ' ').trim();
  return summary && !looksLikeSerializedBrief(summary) ? summary : fallback.summary;
}

export function splitBrief(value: string) {
  const text = value.replace(/\s+/g, ' ').trim();
  // A period after an abbreviation or an initial does not end the lead. With no other end, the whole text is the lead.
  const match = text.match(/^(.+?(?:[!?]|(?<!\b(?:vs|v|Mr|Mrs|Ms|Dr|St|Jr|Sr|Gen|Sen|Rep|Gov|Inc|Co|No|[A-Z]))\.)["'”’]?)(?:\s+|$)(.*)$/);
  if (!match) return { lead: text, rest: '' };
  return { lead: match[1].trim(), rest: match[2].trim() };
}

export default function ProgressiveNewsBrief({ article, storyContext, onOpenReader }: ProgressiveNewsBriefProps) {
  const articleKey = useMemo(() => newsSummaryArticleKey(article), [article]);
  const immediateCandidate = useMemo(() => buildInstantNewsSummary(article), [article, articleKey]);
  const [candidate, setCandidate] = useState<NewsSummaryCandidate>(immediateCandidate);
  const [checking, setChecking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const displayCandidate = candidate.articleKey === articleKey ? candidate : immediateCandidate;
  const brief = splitBrief(readableSummary(displayCandidate, immediateCandidate));

  const canRead = Boolean(article.canonicalArticleId && article.canonicalRevisionId);
  useLayoutEffect(() => {
    setCandidate(immediateCandidate);
    setUnavailable(false);
    if (!article.canonicalArticleId || !article.canonicalRevisionId) { setChecking(false); return; }
    const owner = new AbortController();
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(3_000)]);
    // Invalidate the current read immediately, even while coalescing the next
    // check. A response or JSON decode can finish after the grant changed.
    let timer: number | undefined;
    const refresh = () => {
      owner.abort();
      setCandidate(immediateCandidate);
      setUnavailable(false);
      setChecking(true);
      if (timer === undefined) timer = window.setTimeout(() => setAttempt(value => value + 1), 150);
    };
    window.addEventListener('world-memory:invalidated', refresh);
    setChecking(true);
    const query = new URLSearchParams({ articleId:article.canonicalArticleId,revisionId: article.canonicalRevisionId, url: article.link || article.url || article.sourceUrl || '' });
    // This only reads retained analysis. Explicit deeper work belongs to Reader,
    // which shares the background queue, model choice, cancellation and receipt.
    void fetch('/api/connectors/research/reader-analysis/cache?' + query, {
      signal, credentials: 'same-origin', cache: 'no-store',
    }).then(async response => {
      if (!response.ok) throw Error('Saved analysis unavailable.');
      const data = await response.json();
      signal.throwIfAborted();
      const next = data.analysis && readerNewsSummaryCandidate(article, data.analysis);
      if (!owner.signal.aborted && next) setCandidate(next);
    }).catch(() => { if (!owner.signal.aborted) setUnavailable(true); })
      .finally(() => { if (!owner.signal.aborted) setChecking(false); });
    return () => {
      owner.abort();
      window.removeEventListener('world-memory:invalidated', refresh);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [article, articleKey, immediateCandidate, attempt]);

  const names = displayCandidate.entities.slice(0, 7), analysed = displayCandidate.tier === 'reader';
  return (
    <section className="news-brief" aria-label="Brief of this report">
      <header>
        <h3>News Brief</h3>
        {analysed && <span>Reader Analysis</span>}
        {checking && <span role="status">Checking saved analysis…</span>}
        {canRead && !checking && <button type="button" onClick={() => setAttempt(value => value + 1)} className="feed-icon-button" title="Look for a saved analysis again" aria-label="Refresh saved analysis"><RefreshCw aria-hidden="true" /></button>}
      </header>
      {unavailable && <p role="status">The saved analysis cannot be read now. This is the publisher's own preview.</p>}
      <p className="news-brief-lead">{brief.lead}</p>
      {brief.rest && <p>{brief.rest}</p>}
      {names.length > 0 && <p className="news-brief-names"><b>Key entities: </b>{names.map((entity, index) => <span key={entity.id} title={entity.description || undefined}>{index > 0 && ', '}{entity.name}</span>)}</p>}
      <footer>
        <span>{analysed ? `From your saved analysis${displayCandidate.provider ? `, ${displayCandidate.provider}` : ''}. The report itself stays the evidence.` : 'The publisher’s own preview.'}</span>
        {!analysed && <button type="button" className="feed-quiet-button" title="Opens the Reader, where you can start an analysis" onClick={() => onOpenReader(article)}>Deepen in Reader</button>}
      </footer>
    </section>
  );
}
