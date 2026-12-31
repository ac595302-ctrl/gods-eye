import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { memoryReviewIsCurrent, memoryReviewKey, noteMemoryReviewScroll, readMemoryReview, writeMemoryReview, type MemoryReviewSnapshot } from './memoryReviewCache';
import { intelRuntimeClient } from '../../../application/clients/intelRuntimeClient';
import { articleTopicDisplayAssignments, articleTopicEvidenceText, formatArticleTopicTag, isCurrentArticleTopicResult, normalizeArticleTopicResult } from '../runtime/canonical-news/canonicalArticleTopics';
import { parseCanonicalNewsReviewDeepLink, writeCanonicalNewsReviewDeepLink } from '../runtime/canonical-news/canonicalNewsReviewDeepLink';
import { getCanonicalNewsReviewOperatorLabel } from '../runtime/sources-review/operatorIdentity';
import { askFirst } from '../../../shared/ui/askFirst';
import { selectNextCanonicalNewsQueueItem } from '../runtime/canonical-news/canonicalNewsStoryAuthority';
import { biasWords, factualityWords } from '../../../shared/sourceRatingWords';
import { ReviewPhoto } from '../../unified-memory/ui/review/ReviewParts';
import { when } from '../../unified-memory/ui/review/reviewWords';
import PublisherMark from './PublisherMark';
import type {
  CanonicalNewsProjectionDecision,
  CanonicalNewsProjectionDetail,
  CanonicalNewsProjectionQueueItem,
  CanonicalNewsProjectionQueuePage,
  CanonicalNewsProjectionQueueSummary,
  CanonicalNewsProjectionStatus,
  CanonicalNewsQueueSort,
} from '../../../types/canonicalNews';

const PAGE_SIZE = 25;
const EMPTY_SUMMARY: CanonicalNewsProjectionQueueSummary = {
  total: 0,
  pending: 0,
  projected: 0,
  skipped: 0,
  failed: 0,
  awaitingReview: 0,
  approved: 0,
  rejected: 0,
  oldestPendingAt: null,
  rollout: {
    mode: 'operator_review',
    automaticProjectionEnabled: false,
    legacyClientProjectionEnabled: false,
  },
};

const EMPTY_PAGE: CanonicalNewsProjectionQueuePage = {
  projections: [],
  total: 0,
  visible: 0,
  hasNext: false,
  nextCursor: null,
  sort: 'oldest',
};

function formatDate(value?: string | null) {
  if (!value) return 'Not recorded';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : value;
}


function isMissingReviewRoute(error: unknown) {
  const status = Number((error as { status?: unknown })?.status);
  const message = error instanceof Error ? error.message : String(error || '');
  return status === 404 && /(?:api route not found|projection.*not found|not found)/i.test(message);
}

function publisherLabel(item: CanonicalNewsProjectionQueueItem) {
  const resolved = String(item.publisherDisplayName || '').trim();
  if (resolved && resolved.toLowerCase() !== 'unknown publisher') return resolved;
  return item.revision.publisher || 'Unknown publisher';
}

export interface CanonicalNewsReviewPanelProps {
  /** Articles in Memory, or articles that were left out. What waits is decided in the stage (ReviewBoardView). */
  status: Extract<CanonicalNewsProjectionStatus, 'projected' | 'skipped'>;
  initialProjectionId?: string | null;
  refreshToken?: number;
  /** Something moved between the lists. */
  onMoved?: (words: string) => void;
}

/** The two lists behind Review: what is in Unified Memory, and what was left out, each with the whole article. */
export default function CanonicalNewsReviewPanel({ status, initialProjectionId = null, refreshToken = 0, onMoved }: CanonicalNewsReviewPanelProps) {
  const deepLink = typeof window === 'undefined'
    ? { id: null, status, query: '', sort: 'newest' as CanonicalNewsQueueSort, wantsReview: false }
    : parseCanonicalNewsReviewDeepLink(window.location.search);
  const [query, setQuery] = useState(deepLink.query);
  const [sort, setSort] = useState<CanonicalNewsQueueSort>(deepLink.wantsReview && deepLink.status === status ? deepLink.sort : 'newest');
  // What this view showed before is shown again at once; loadQueue then checks whether it is still current.
  const [opened] = useState(() => readMemoryReview(memoryReviewKey(status, query, sort)));
  const [page, setPage] = useState<CanonicalNewsProjectionQueuePage>(opened?.page || EMPTY_PAGE);
  const [summary, setSummary] = useState<CanonicalNewsProjectionQueueSummary>(opened?.summary || EMPTY_SUMMARY);
  const [selectedId, setSelectedId] = useState<string | null>(initialProjectionId || deepLink.id || opened?.selectedId || null);
  const [detail, setDetail] = useState<CanonicalNewsProjectionDetail | null>(opened?.detail || null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(!opened);
  const [checking, setChecking] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState<'revoke' | 'promote' | 'reopen' | null>(null)
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const queueSeq = useRef(0);
  const detailSeq = useRef(0);
  const selectedRowRef = useRef<HTMLButtonElement | null>(null);
  // The view whose rows are on screen (null while none belong to the chosen view), and its list position.
  const pageKeyRef = useRef<string | null>(opened ? memoryReviewKey(status, query, sort) : null);
  const scrollTopRef = useRef(opened?.scrollTop || 0);
  const restoreScrollRef = useRef<number | null>(opened?.scrollTop ?? null);
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const showHeld = useCallback((key: string, held: MemoryReviewSnapshot) => {
    pageKeyRef.current = key;
    restoreScrollRef.current = held.scrollTop;
    scrollTopRef.current = held.scrollTop;
    setPage(held.page);
    setSummary(held.summary);
    setSelectedId(held.selectedId);
    setDetail(held.detail);
    setLoading(false);
  }, []);
  const reasonRef = useRef<HTMLInputElement | null>(null);

  const loadQueue = useCallback(async (options: {
    nextStatus?: CanonicalNewsProjectionStatus;
    cursor?: string | null;
    append?: boolean;
    preferredId?: string | null;
    previousIds?: string[];
    actedId?: string;
    force?: boolean;
  } = {}) => {
    const nextStatus = options.nextStatus || status;
    const seq = ++queueSeq.current;
    const key = memoryReviewKey(nextStatus, query, sort);
    const held = options.append || options.force || options.actedId ? undefined : readMemoryReview(key);
    const onScreen = !options.append && pageKeyRef.current === key;
    if (options.append) setLoadingMore(true);
    else if (onScreen) setChecking(true);
    else if (held) { showHeld(key, held); setChecking(true); }
    else {
      // Rows of another view never stand under this one.
      pageKeyRef.current = null;
      setPage(EMPTY_PAGE);
      setLoading(true);
    }
    setError(null);
    setLoadFailed(false);
    // The row to keep selected: the one asked for (a link to an article), else this view's own last choice.
    const asked = options.preferredId && (options.preferredId === initialProjectionId || options.force || onScreen || options.append) ? options.preferredId : null;
    const keep = asked || (held && !onScreen ? held.selectedId : selectedId);
    try {
      if (held) {
        const current = await intelRuntimeClient.getCanonicalNewsProjectionQueueSummary();
        if (seq !== queueSeq.current) return held.page;
        setSummary(current);
        if (memoryReviewIsCurrent(held, current, nextStatus) && (!asked || held.page.projections.some((item) => item.projection.id === asked))) {
          if (asked) setSelectedId(asked);
          return held.page;
        }
      }
      // A re-read keeps as many rows as the view had, so the list does not shrink under the reader.
      const shown = options.append ? 0 : onScreen ? page.projections.length : held?.page.projections.length || 0;
      const [queue, nextSummary] = await Promise.all([
        intelRuntimeClient.listCanonicalNewsProjectionQueue({
          status: nextStatus,
          query: query.trim() || undefined,
          sort,
          cursor: options.cursor || undefined,
          includeId: options.append ? undefined : (keep || undefined),
          limit: Math.min(200, Math.max(PAGE_SIZE, shown)),
        }),
        intelRuntimeClient.getCanonicalNewsProjectionQueueSummary(),
      ]);
      if (seq !== queueSeq.current) return queue;
      pageKeyRef.current = key;
      setSummary(nextSummary);
      setPage((current) => {
        if (!options.append) return queue;
        const seen = new Set(current.projections.map((item) => item.projection.id));
        const extra = queue.projections.filter((item) => !seen.has(item.projection.id));
        const projections = [...current.projections, ...extra];
        // The oldest read of the list decides when to read it again.
        return { ...queue, projections, visible: projections.length, revision: current.revision ?? queue.revision };
      });
      const mergedIds = options.append
        ? [...(options.previousIds || page.projections.map((item) => item.projection.id)), ...queue.projections.map((item) => item.projection.id)]
        : queue.projections.map((item) => item.projection.id);
      const nextSelected = options.actedId
        ? selectNextCanonicalNewsQueueItem(options.previousIds || page.projections.map((item) => item.projection.id), options.actedId, mergedIds)
        : keep && mergedIds.includes(keep) ? keep : mergedIds[0] || null;
      setSelectedId(nextSelected);
      return queue;
    } catch (requestError) {
      if (seq !== queueSeq.current) return EMPTY_PAGE;
      setLoadFailed(true);
      if (isMissingReviewRoute(requestError)) {
        pageKeyRef.current = null;
        setPage(EMPTY_PAGE);
        setSummary(EMPTY_SUMMARY);
        setSelectedId(null);
        setDetail(null);
        setError('Memory Review is unavailable in the running server build. Restart the current God\'s Eye server, then refresh this queue.');
        setAnnouncement('Memory Review is unavailable in the running server build.');
      } else {
        const message = requestError instanceof Error ? requestError.message : 'The review queue could not be loaded.';
        setError(message);
        setAnnouncement(message);
      }
      return EMPTY_PAGE;
    } finally {
      if (seq === queueSeq.current) {
        setLoading(false);
        setLoadingMore(false);
        setChecking(false);
      }
    }
  }, [initialProjectionId, page.projections, query, selectedId, showHeld, sort, status]);

  const loadDetail = useCallback(async (projectionId: string | null) => {
    const seq = ++detailSeq.current;
    if (!projectionId) {
      setDetail(null);
      return;
    }
    // An article already on screen is refreshed quietly.
    const already = detailRef.current?.item.projection.id === projectionId;
    setDetailLoading(!already);
    if (!already) setError(null);
    try {
      const nextDetail = await intelRuntimeClient.getCanonicalNewsProjection(projectionId);
      if (seq !== detailSeq.current) return;
      setDetail(nextDetail);
    } catch (requestError) {
      if (seq !== detailSeq.current) return;
      setDetail(null);
      if (isMissingReviewRoute(requestError)) {
        setError(null);
      } else {
        setError(requestError instanceof Error ? requestError.message : 'This article could not be loaded.');
      }
    } finally {
      if (seq === detailSeq.current) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue({ nextStatus: status, preferredId: selectedId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, query, sort, refreshToken]);

  useEffect(() => { if (initialProjectionId) setSelectedId(initialProjectionId); }, [initialProjectionId]);

  useEffect(() => {
    void loadDetail(selectedId);
    setReason('');
    setRemoving(false);
  }, [loadDetail, selectedId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const href = writeCanonicalNewsReviewDeepLink({ id: selectedId, status, query, sort });
    window.history.replaceState(null, '', href);
  }, [query, selectedId, sort, status]);

  // Keep what is shown, so leaving and coming back does not start over.
  useEffect(() => {
    const key = pageKeyRef.current;
    if (!key || loading) return;
    writeMemoryReview(key, {
      page, summary, scrollTop: scrollTopRef.current,
      selectedId: page.projections.some((item) => item.projection.id === selectedId) ? selectedId : null,
      detail: detail && detail.item.projection.id === selectedId ? detail : null,
    });
  }, [detail, loading, page, selectedId, summary]);

  useEffect(() => {
    const active = typeof document === 'undefined' ? null : (selectedRowRef.current?.ownerDocument ?? document).activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return;
    selectedRowRef.current?.focus({ preventScroll: true });
  }, [selectedId]);

  const selectedProjection = detail?.item.projection;
  const selectedRevision = detail?.item.revision;
  const hasRevocationEvent = useMemo(() => detail?.events.some((event) => event.details.lifecycleAction === 'revoked') || false, [detail]);
  const selectedTopics = articleTopicDisplayAssignments(
    normalizeArticleTopicResult(selectedRevision?.metadata.articleTopics, {
      title: selectedRevision?.title || '',
      snippet: selectedRevision?.summary || '',
    }),
  );
  const topicStatus = isCurrentArticleTopicResult(selectedRevision?.metadata.articleTopics)
    ? selectedRevision.metadata.articleTopics.classificationStatus
    : selectedTopics.length ? 'needs-review' : 'unavailable';

  /** The article leaves this list; the next one takes its place. */
  const leave = async (actedId: string, words: string) => {
    const previousIds = page.projections.map((item) => item.projection.id);
    const remaining = previousIds.filter((id) => id !== actedId);
    setPage((current) => {
      const projections = current.projections.filter((item) => item.projection.id !== actedId);
      return { ...current, projections, visible: projections.length, total: Math.max(0, current.total - 1) };
    });
    let availableIds = remaining;
    let nextId = selectNextCanonicalNewsQueueItem(previousIds, actedId, availableIds);
    if (!nextId && page.hasNext && page.nextCursor) {
      const more = await loadQueue({ append: true, cursor: page.nextCursor, previousIds: remaining });
      availableIds = [...remaining, ...more.projections.map((item) => item.projection.id)];
      nextId = selectNextCanonicalNewsQueueItem(previousIds, actedId, availableIds);
    }
    setSelectedId(nextId);
    if (!nextId) setDetail(null);
    setReason('');
    setRemoving(false);
    setAnnouncement(words);
    onMoved?.(words);
    setSummary(await intelRuntimeClient.getCanonicalNewsProjectionQueueSummary());
  };
  const act = async (kind: 'revoke' | 'reopen', work: (projectionId: string) => Promise<unknown>, words: string) => {
    if (!detail || actionLoading) return;
    const projectionId = detail.item.projection.id;
    setActionLoading(kind);
    setError(null);
    try { await work(projectionId); await leave(projectionId, words); }
    catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'That did not work. Try again.';
      setError(message);
      setAnnouncement(message);
    } finally { setActionLoading(null); }
  };
  const remove = () => {
    if (!reason.trim()) { reasonRef.current?.focus(); return; }
    void act('revoke', (projectionId) => intelRuntimeClient.reviewCanonicalNewsProjection(projectionId, { decision: 'revoke', operatorLabel: getCanonicalNewsReviewOperatorLabel(), reason: reason.trim() }), 'Removed from Memory');
  };
  const putBack = () => void act('reopen', (projectionId) => intelRuntimeClient.reopenCanonicalNewsProjection(projectionId), 'It waits for your decision again');

  const runPromote = async () => {
    if (!detail || detail.item.projection.status !== 'projected' || detail.item.projection.promotionBatchId) return;
    if (!await askFirst({ near: reasonRef.current, title: 'Add the people and places it names?',
      detail: 'The article is in Memory already. This adds what it names as records of their own, with links to the article. They show on the Neural Map.', yes: 'Add them' })) return;
    setActionLoading('promote');
    setError(null);
    try {
      const result = await intelRuntimeClient.promoteCanonicalNewsProjection(detail.item.projection.id, {
        operatorLabel: getCanonicalNewsReviewOperatorLabel(),
        reason: reason.trim(),
      });
      setDetail(result);
      setAnnouncement(`Added ${result.objectCount} records and ${result.relationCount} links.`);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'The people and places could not be added. Try again.';
      setError(message);
      setAnnouncement(message);
    } finally {
      setActionLoading(null);
    }
  };

  // J and K, or the arrows, move through the list.
  const onReviewKey = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (event.metaKey || event.ctrlKey || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return;
    const key = event.key.toLowerCase();
    if (key === 'j' || key === 'arrowdown') { event.preventDefault(); moveSelection(1); }
    if (key === 'k' || key === 'arrowup') { event.preventDefault(); moveSelection(-1); }
  };
  const moveSelection = (direction: 1 | -1) => {
    const ids = page.projections.map((item) => item.projection.id);
    const index = selectedId ? ids.indexOf(selectedId) : -1;
    const next = ids[index + direction];
    if (next) setSelectedId(next);
  };

  // More of the queue loads as the list nears its end (owner, 24 Nov 2026: a "Loaded 25 of 51 · more available" line
  // and a button at the bottom were the only way on).
  const listRef = useRef<HTMLDivElement | null>(null), endRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (restoreScrollRef.current === null || !listRef.current || !page.projections.length) return;
    listRef.current.scrollTop = restoreScrollRef.current;
    restoreScrollRef.current = null;
  }, [page.projections]);
  useEffect(() => {
    const end = endRef.current;
    if (!end || !page.hasNext || loading || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !loadingMore) void loadQueue({ append: true, cursor: page.nextCursor, preferredId: selectedId });
    }, { root: listRef.current, rootMargin: '0px 0px 240px 0px' });
    observer.observe(end);
    return () => observer.disconnect();
  }, [page.hasNext, page.nextCursor, loading, loadingMore, loadQueue, selectedId]);
  const emptyCopy = loadFailed ? 'This list could not be loaded.' : query.trim() ? `Nothing here matches “${query.trim()}”.`
    : status === 'projected' ? 'No article is in Memory yet.' : 'Nothing was left out.';
  const markOf = (item: CanonicalNewsProjectionQueueItem) => ({ source: publisherLabel(item), publisherDisplayName: publisherLabel(item), sourceUrl: item.sourceUrl || undefined, link: item.normalizedUrl || undefined }) as any;
  // An unrated publisher shows no rating.
  const ratings = detail ? [biasWords(detail.item.biasRating), factualityWords(detail.item.factualityRating)].filter(Boolean) : [];
  return (
    <section className="mr" aria-label={status === 'projected' ? 'Articles in Memory' : 'Articles left out of Memory'} onKeyDown={onReviewKey}>
      <div className="sr-only" role="status" aria-live="polite">{announcement}</div>
      <aside className="mr-queue">
        <div className="mr-filters">
          <label className="ge-field"><Search size={15} aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles or publishers" aria-label="Search the review queue" /></label>
          <select value={sort} onChange={(event) => setSort(event.target.value === 'newest' ? 'newest' : 'oldest')} aria-label="Order">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </div>
        <p className="sr-only" data-testid="memory-review-loaded-count">Loaded {page.projections.length} of {page.total}{page.totalCapped ? '+' : ''}{page.hasNext ? ' · more available' : ''}</p>
        <div ref={listRef} className="mr-list" aria-busy={loading || checking}
          onScroll={(event) => { scrollTopRef.current = event.currentTarget.scrollTop; if (pageKeyRef.current) noteMemoryReviewScroll(pageKeyRef.current, scrollTopRef.current); }}>
          {!loading && !page.projections.length ? (
            <p className="mr-empty" data-testid={loadFailed ? 'memory-review-load-error' : 'memory-review-empty'}>{emptyCopy}</p>
          ) : page.projections.map((item) => (
            <button key={item.projection.id} ref={item.projection.id === selectedId ? selectedRowRef : undefined} type="button" className="mr-row"
              aria-current={selectedId === item.projection.id ? 'true' : undefined} onClick={() => setSelectedId(item.projection.id)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); moveSelection(1); }
                if (event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); moveSelection(-1); }
              }}>
              <ReviewPhoto src={item.revision.imageUrl || undefined} />
              <span className="mr-row-text">
                <strong>{item.revision.title}</strong>
                <small>{publisherLabel(item)}{item.revision.publishedAt ? `, ${when(item.revision.publishedAt)}` : ''}</small>
              </span>
            </button>
          ))}
          {page.hasNext && !loading && <div ref={endRef} className="mr-more">
            <button type="button" className="ge-btn ge-btn-small" disabled={loadingMore} onClick={() => void loadQueue({ append: true, cursor: page.nextCursor, preferredId: selectedId })}>{loadingMore ? 'Loading more…' : 'Load next page'}</button>
          </div>}
        </div>
      </aside>
      <main className="mr-detail">
        {error && <p className="mr-alert" role="alert">{error}</p>}
        {!detail || !selectedRevision || !selectedProjection ? (
          (detailLoading || loading) ? <p className="mr-placeholder is-late" role="status">Opening the article</p> : loadFailed ? <p className="mr-placeholder">The queue could not be loaded. Refresh when the server is available.</p> : null
        ) : (
          <>
            <div className="mr-article" key={selectedProjection.id}>
              {selectedRevision.imageUrl && <figure className="mr-figure"><ReviewPhoto src={selectedRevision.imageUrl} eager /></figure>}
              <div className="mr-byline">
                <PublisherMark article={markOf(detail.item)} withName />
                {selectedRevision.publishedAt && <time dateTime={selectedRevision.publishedAt} title={formatDate(selectedRevision.publishedAt)}>{when(selectedRevision.publishedAt)}</time>}
                {ratings.length > 0 && <span title="The publisher's ratings in the app's source catalogue">{ratings.join(', ')}</span>}
              </div>
              <h2>{selectedRevision.title}</h2>
              {selectedRevision.summary && <p className="mr-summary">{selectedRevision.summary}</p>}
              {detail.item.bodyStored && selectedRevision.content.trim()
                ? <div className="mr-body">{selectedRevision.content.split(/\n{2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>
                : <p className="mr-note">Only the headline and summary were saved for this article.</p>}
              {selectedTopics.length > 0 && <p className="mr-topics">{selectedTopics.map((topic) => (
                <span key={topic.id} title={articleTopicEvidenceText(normalizeArticleTopicResult(selectedRevision?.metadata.articleTopics, { title: selectedRevision?.title || '', snippet: selectedRevision?.summary || '' }), topic)}>
                  {formatArticleTopicTag(topic.slug)}
                </span>
              ))}</p>}
              {detail.item.relatedStories.length > 1 && <div className="mr-related"><h3>Also covered as</h3><ul>{detail.item.relatedStories.map((story) => <li key={story.id}>{story.label}</li>)}</ul></div>}
              {selectedProjection.reviewReason && status === 'skipped' && <p className="mr-note">Your note: {selectedProjection.reviewReason}</p>}
              <details className="mr-technical">
                <summary>History and details</summary>
                {!detail.events.length ? <p>No decisions recorded yet.</p> : <ol>{detail.events.map((event) => (
                  <li key={event.id}><strong>{event.details.lifecycleAction === 'revoked' ? 'Removed' : event.details.lifecycleAction === 'reopened' ? 'Put back' : event.eventType.replace(/_/g, ' ')}</strong>, {formatDate(event.createdAt)}{event.reason ? <p>{event.reason}</p> : null}</li>
                ))}</ol>}
                <dl>
                  <dt>Story</dt><dd>{detail.item.storyLabel || 'Not grouped'}</dd>
                  <dt>Publisher domain</dt><dd>{detail.item.publisherDomain || 'None'}, feed label {detail.item.rawSourceLabel || detail.item.revision.publisher}</dd>
                  <dt>Version</dt><dd>{selectedRevision.revisionNumber}, saved after {selectedProjection.attemptCount} {selectedProjection.attemptCount === 1 ? 'try' : 'tries'}</dd>
                  <dt>Received</dt><dd>{detail.item.observationCount} {detail.item.observationCount === 1 ? 'time' : 'times'}{detail.item.observationProviders.length ? `, from ${detail.item.observationProviders.join(', ')}` : ''}</dd>
                  <dt>Topics</dt><dd>{topicStatus === 'unavailable' ? 'None found' : topicStatus.replace(/-/g, ' ')}</dd>
                  <dt>Identity</dt><dd><code>{detail.item.identityKey}</code></dd>
                  {selectedProjection.worldMemorySourceId && <><dt>Memory source</dt><dd><code>{selectedProjection.worldMemorySourceId}</code></dd></>}
                </dl>
              </details>
            </div>
            <footer className="mr-decide">
              {removing ? <>
                <div className="ge-field"><input ref={reasonRef} value={reason} maxLength={2000} autoFocus onChange={(event) => setReason(event.target.value)} aria-label="Why it leaves Memory" placeholder="Why, for the record"
                  onKeyDown={(event) => { if (event.key === 'Enter') remove(); if (event.key === 'Escape') { event.stopPropagation(); setRemoving(false); } }} /></div>
                {['Off topic', 'Duplicate', 'Not news', 'Low quality'].map((label) => <button key={label} type="button" className="rv-link" onClick={() => { setReason(label); reasonRef.current?.focus(); }}>{label}</button>)}
                <span className="mr-end">
                  <button type="button" className="ge-btn" onClick={() => setRemoving(false)}>Cancel</button>
                  <button type="button" className="ge-btn ge-btn-danger" disabled={Boolean(actionLoading) || !reason.trim()} onClick={remove}>{actionLoading === 'revoke' ? 'Removing…' : 'Take it out of Memory'}</button>
                </span>
              </> : <>
                <span className="mr-state" data-status={selectedProjection.status}>{selectedProjection.status === 'projected' ? (selectedProjection.promotionBatchId ? 'In Memory with its people and places' : 'In Memory as text only') : hasRevocationEvent ? 'Taken out of Memory' : 'Left out of Memory'}</span>
                <span className="mr-end">
                  {detail.item.normalizedUrl && <a className="ge-btn" href={detail.item.normalizedUrl} target="_blank" rel="noreferrer">Read the original</a>}
                  {selectedProjection.status === 'projected' && <>
                    <button type="button" className="ge-btn" disabled={Boolean(actionLoading)} onClick={() => setRemoving(true)}>Remove from Memory</button>
                    {!selectedProjection.promotionBatchId && <button type="button" className="ge-btn ge-btn-primary" disabled={Boolean(actionLoading)} onClick={() => void runPromote()}>{actionLoading === 'promote' ? 'Linking…' : 'Link people and places'}</button>}
                  </>}
                  {selectedProjection.status === 'skipped' && !selectedProjection.worldMemorySourceId && <button type="button" className="ge-btn ge-btn-primary" disabled={Boolean(actionLoading)} onClick={putBack}>{actionLoading === 'reopen' ? 'Putting back…' : 'Put it back'}</button>}
                </span>
              </>}
            </footer>
          </>
        )}
      </main>
    </section>
  );
}
