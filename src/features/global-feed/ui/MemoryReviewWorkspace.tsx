import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { intelRuntimeClient } from '../../../application/clients/intelRuntimeClient';
import { brokenPhoto, noteBrokenPhoto, readPhotoAhead } from '../../../components/media/photoHints';
import { isStoryImage } from '../../../shared/newsStoryImage';
import { keep, readKept } from '../../../platform/keptState';
import { askFirst } from '../../../shared/ui/askFirst';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { SwitchRow } from '../../../shared/ui/hubParts';
import type { CanonicalNewsProjectionStatus } from '../../../types/canonicalNews';
import type { ReviewSource } from '../../../shared/reviewDecisions';
import ReviewBoardView from '../../unified-memory/ui/review/ReviewBoardView';
import { ReviewPhoto, SourceLine, throughApp } from '../../unified-memory/ui/review/ReviewParts';
import { readReview, useReview } from '../../unified-memory/ui/review/reviewStore';
import { writeCanonicalNewsReviewDeepLink } from '../runtime/canonical-news/canonicalNewsReviewDeepLink';
import CanonicalNewsReviewPanel from './CanonicalNewsReviewPanel';
import FeedPart from './FeedPart';
import NewsCollectorStatus from './NewsCollectorStatus';
import './memoryReviewWorkspace.css';

/** Global Feed's Review (22 Dec 2026): what waits for the person as decisions, then what is in Memory, what was left
 * out, and saved articles. One line of tabs; the evidence has the rest of the room. */
export type ReviewTab = 'decide' | 'projected' | 'skipped' | 'saved';
export interface MemoryReviewWorkspaceProps {
  /** The article or list a card, a link or a notification asked for. A new object asks again. */
  target: { id: string | null; status: CanonicalNewsProjectionStatus; focus?: string };
  section: 'review' | 'saved';
  onSection(section: 'review' | 'saved'): void;
  savedCount: number;
  saved: React.ReactNode;
  refreshToken: number;
  intakeLoading: boolean;
  automaticProjectionEnabled: boolean;
  automaticProjectionBusy: boolean;
  automaticProjectionMessage: string;
  automaticProjectionFailures: { title: string; message: string }[];
  onRetryAutomaticProjection(): void;
  onAutomaticProjectionChange(enabled: boolean): void;
  onRead(source: ReviewSource): void;
  onRecord(objectId: string): void;
}
const tabOf = (status: CanonicalNewsProjectionStatus): ReviewTab => status === 'projected' || status === 'skipped' ? status : 'decide';
/** The newest articles in Memory, shown when nothing is left to decide. Twelve headlines are kept, not the article texts.
 * Pointing at Review reads them ahead. The twelve that a visit begins with stay for that visit: they were all replaced one
 * frame after they were drawn, each time that the feed had saved something in between (22 Dec 2026). */
const LATEST = 'library:new-in-memory';
let latestAt = 0, reading: Promise<ReviewSource[]> | null = null;
export function readLatestInMemory(): Promise<ReviewSource[]> {
  const held = readKept<ReviewSource[]>(LATEST);
  if (held && Date.now() - latestAt < 15_000) return Promise.resolve(held);
  return reading ??= intelRuntimeClient.listCanonicalNewsProjectionQueue({ status: 'projected', sort: 'newest', limit: 24 }).then((page) => {
    const items: ReviewSource[] = page.projections.filter((item) => item.revision.imageUrl && (item.revision.imageUrl.startsWith('/') || isStoryImage(item.revision.imageUrl))).slice(0, 12).map((item) => ({ title: item.revision.title, publisher: item.publisherDisplayName || item.revision.publisher,
      publishedAt: item.revision.publishedAt || undefined, url: item.normalizedUrl || undefined, imageUrl: item.revision.imageUrl || undefined }));
    keep(LATEST, items); latestAt = Date.now();
    for (const item of items.slice(0, 6)) void readPhotoAhead([item.imageUrl!]);
    return items;
  }).finally(() => { reading = null; });
}

function LatestInMemory({ onRead }: { onRead(source: ReviewSource): void }) {
  const [items, setItems] = useState(() => readKept<ReviewSource[]>(LATEST) || []), [opened] = useState(Date.now), [gone, setGone] = useState<string[]>([]);
  useEffect(() => {
    let here = true;
    void readLatestInMemory().then((next) => { if (here) setItems((now) => now.length ? now : next); }, () => undefined);
    return () => { here = false; };
  }, []);
  // A photo that does not come leaves no empty frame, and it is not tried again at the next opening.
  const shown = items.filter((source) => !gone.includes(source.imageUrl!) && !brokenPhoto(throughApp(source.imageUrl!), opened));
  if (!shown.length) return null;
  return <section className="mr-latest" aria-label="New in Memory">
    <h3>New in Memory</h3>
    <ul>{shown.map((source) => <li key={source.url || source.title}><button type="button" onClick={() => onRead(source)}><span className="rv-thumb"><ReviewPhoto src={source.imageUrl} onGone={() => { noteBrokenPhoto(throughApp(source.imageUrl!)); setGone((now) => [...now, source.imageUrl!]); }} /></span><strong>{source.title}</strong><SourceLine source={source} /></button></li>)}</ul>
  </section>;
}

export default function MemoryReviewWorkspace(props: MemoryReviewWorkspaceProps) {
  const { target, section, onSection, refreshToken, intakeLoading, automaticProjectionFailures: undelivered } = props;
  const { board, loading } = useReview();
  const [tab, setTab] = useState<ReviewTab>(() => section === 'saved' ? 'saved' : tabOf(target.status));
  const [asked, setAsked] = useState(target);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [again, setAgain] = useState(0);
  const root = useRef<HTMLElement>(null), settings = useRef<HTMLDivElement>(null);
  // A new request from outside opens its own list; what the person pressed here stays otherwise.
  if (asked !== target) { setAsked(target); setTab(section === 'saved' ? 'saved' : tabOf(target.status)); }
  else if (section === 'saved' && tab !== 'saved') setTab('saved');
  const open = (next: ReviewTab) => { setTab(next); onSection(next === 'saved' ? 'saved' : 'review'); };
  const focus = target.focus || (target.id && tabOf(target.status) === 'decide' ? `article:${target.id}` : null);
  useEffect(() => {
    if (tab === 'decide' && typeof window !== 'undefined') window.history.replaceState(null, '', writeCanonicalNewsReviewDeepLink({ id: focus?.startsWith('article:') ? target.id : null, status: 'pending' }));
  }, [tab, focus, target.id]);
  const read = useRef(refreshToken);
  useEffect(() => { if (read.current !== refreshToken) { read.current = refreshToken; void readReview(); } }, [refreshToken]);
  useCloseOnOutside(settings, settingsOpen, () => setSettingsOpen(false));

  // Every waiting article can be added in one go, in steps of 60 (the server's own pass, one article at a time), with Stop.
  const [bulk, setBulk] = useState<{ running: boolean; added: number; left: number | null; error?: string } | null>(null);
  const bulkRun = useRef<{ stop: boolean } | null>(null);
  useEffect(() => () => { if (bulkRun.current) bulkRun.current.stop = true; }, []);
  const waiting = (board?.decisions.filter((item) => item.kind === 'articles').reduce((sum, item) => sum + item.items.length, 0) || 0) + (board?.behind.articles || 0);
  const addAllWaiting = async () => {
    if (bulkRun.current || !waiting) return;
    if (!await askFirst({ near: root.current, title: `Add all ${waiting.toLocaleString()} waiting articles to Memory?`,
      detail: 'The people and places they name come too. It runs 60 at a time and you can stop it.', yes: 'Add them all' })) return;
    const run = { stop: false };
    bulkRun.current = run;
    let added = 0, left: number | null = waiting;
    setBulk({ running: true, added, left });
    try {
      while (!run.stop) {
        const result = await intelRuntimeClient.reconcileCurrentCanonicalNewsArticles(60);
        added += result.projected; left = result.remaining;
        if (!run.stop) setBulk({ running: true, added, left });
        // Stop when nothing is left, or a step changed nothing (the same articles would come back again).
        if (!result.attempted || result.remaining <= 0 || result.failed >= result.attempted || !(result.projected + result.promoted + result.reused)) break;
      }
      setBulk({ running: false, added, left });
    } catch (caught) {
      setBulk({ running: false, added, left, error: caught instanceof Error ? caught.message : 'Adding stopped: the server did not answer.' });
    } finally {
      bulkRun.current = null;
      void readReview();
    }
  };
  const refresh = useCallback(() => { setAgain((value) => value + 1); void readReview(); }, []);
  const decisions = board?.decisions.length;
  return (
    <section className="memory-review-workspace" aria-label="Memory Review workspace" ref={root}>
      <header className="mr-bar">
        <nav className="ge-tabs" aria-label="Memory Review sections">
          <button type="button" className="ge-tab" aria-pressed={tab === 'decide'} onClick={() => open('decide')}>To decide{decisions ? <span>{decisions.toLocaleString()}</span> : null}</button>
          <button type="button" className="ge-tab" aria-pressed={tab === 'projected'} onClick={() => open('projected')}>In Memory</button>
          <button type="button" className="ge-tab" aria-pressed={tab === 'skipped'} onClick={() => open('skipped')}>Left out</button>
          <button type="button" className="ge-tab" aria-pressed={tab === 'saved'} onClick={() => open('saved')}>Saved articles{props.savedCount ? <span>{props.savedCount.toLocaleString()}</span> : null}</button>
        </nav>
        <div className="mr-tools" ref={settings}>
          <button type="button" className="ge-btn ge-btn-icon" aria-expanded={settingsOpen} aria-controls="memory-review-settings" aria-label="Collection and Memory settings" title="Collection and Memory settings" onClick={() => setSettingsOpen((value) => !value)}><SlidersHorizontal size={16} /></button>
          <button type="button" className="ge-btn ge-btn-icon" aria-label="Refresh Memory Review" title="Refresh Memory Review" aria-busy={loading || intakeLoading} disabled={intakeLoading} onClick={refresh}><RefreshCw size={16} /></button>
          {settingsOpen && <div id="memory-review-settings" className="ge-sheet-panel mr-settings" role="group" aria-label="Collection and Memory settings">
            <ul className="mr-settings-rows"><SwitchRow title="Add loaded articles automatically" checked={props.automaticProjectionEnabled} onChange={props.onAutomaticProjectionChange}
              text={<>{props.automaticProjectionEnabled ? 'They join Memory with the people and places they name. That does not say they are true.' : 'New articles wait here until you decide.'}{props.automaticProjectionMessage && <span className="mr-said" data-busy={props.automaticProjectionBusy || undefined}>{props.automaticProjectionMessage}</span>}</>} /></ul>
            <NewsCollectorStatus />
          </div>}
        </div>
      </header>
      {undelivered.length > 0 && <details className="mr-undelivered">
        <summary>{undelivered.length === 1 ? 'One loaded article' : `${undelivered.length} loaded articles`} did not reach Memory <button type="button" className="ge-btn ge-btn-small" onClick={(event) => { event.preventDefault(); props.onRetryAutomaticProjection(); }}>Try again</button></summary>
        <ul>{undelivered.map((item, index) => <li key={index}><strong>{item.title}</strong><span>{item.message}</span></li>)}</ul>
      </details>}
      {bulk && <p className="mr-bulk" role={bulk.error ? 'alert' : 'status'}><span>{bulk.running ? `Adding articles: ${bulk.added.toLocaleString()} added${bulk.left !== null ? `, ${bulk.left.toLocaleString()} left` : ''}` : bulk.error || `${bulk.added.toLocaleString()} articles added to Memory`}</span>
        {bulk.running ? <button type="button" className="ge-btn ge-btn-small" onClick={() => { if (bulkRun.current) bulkRun.current.stop = true; }}>Stop</button> : <button type="button" className="rv-link" onClick={() => setBulk(null)}>Close</button>}</p>}
      <div className="mr-room"><FeedPart name="This part of Review" about={tab}>
        {tab === 'decide' ? <ReviewBoardView focus={focus} onRead={props.onRead} onRecord={props.onRecord} onAddAll={waiting ? { records: waiting, run: () => void addAllWaiting() } : undefined} finished={<LatestInMemory onRead={props.onRead} />} />
          : tab === 'saved' ? <section className="memory-review-saved" aria-label="Saved articles">{props.saved}</section>
            : <CanonicalNewsReviewPanel key={tab} status={tab} initialProjectionId={target.status === tab ? target.id : null} refreshToken={refreshToken + again} onMoved={() => void readReview()} />}
      </FeedPart></div>
    </section>
  );
}
