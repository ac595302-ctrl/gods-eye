import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import ViewportImage from '../../../components/media/ViewportImage';
import { createPull } from '../../../platform/pull';
import { cancelReaderPrefetch, prefetchReaderBundle } from '../../../utils/readerPrefetch';
import { readingKey, readingPlace, type ReadingItem, type ReadingPlace } from '../../../platform/readingList';
import { windowOf } from '../../../platform/windows/ownerWindow';
import { useAppStore } from '../../../store/useAppStore';
import './readerPlace.css';
import {readerLaunchMode} from '../runtime/readerLaunchIdentity';

/** Keys belong to a field, a tab row, a slider or a player first. */
const OWNS_ARROWS = 'input,textarea,select,[contenteditable="true"],[role="tab"],[role="slider"],[role="menu"],[role="listbox"],[aria-modal="true"],video,audio,iframe';
const storyDate = (item: ReadingItem) => {
  const date = new Date(item.pubDate || '');
  return Number.isFinite(date.getTime()) ? `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : '';
};

const LEAVE_MS = 95, ARRIVE_MS = 260, QUICK_MS = 320, REST_MS = 350;
type Turn = 'next' | 'previous';

/** The way out and the way in: a short fade with a few pixels of travel in the reading direction. */
const leave = (turn: Turn): Keyframe[] => [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${turn === 'next' ? -14 : 14}px)` }];
const arrive = (turn: Turn): Keyframe[] => [{ opacity: 0, transform: `translateY(${turn === 'next' ? 22 : -22}px)` }, { opacity: 1, transform: 'none' }];

/** The rest of the push that opened a story must not scroll the new one. A new push (larger steps again) does. */
function holdWheelTail(root: HTMLElement) {
  const owner = windowOf(root);
  let lastAt = owner.performance.now(), least = Infinity, timer = 0;
  const stop = () => { owner.clearTimeout(timer); root.removeEventListener('wheel', onWheel, true); };
  // The gap is measured between the events' own times, so a moment in which the page was busy is not taken for a rest.
  const rest = () => { owner.clearTimeout(timer); timer = owner.setTimeout(stop, 480); };
  const onWheel = (event: WheelEvent) => {
    const step = Math.abs(event.deltaY), now = event.timeStamp;
    if (now - lastAt > 160 || step > least * 1.5 + 4) return stop();
    lastAt = now; least = Math.min(least, step); rest();
    event.preventDefault();
  };
  root.addEventListener('wheel', onWheel, { passive: false, capture: true });
  rest();
}

/** Where this article stands in the list it was opened from, and the way to the story before or after it. Opening one
 * reads it like any article from the feed: nothing here asks a model. */
export function useReaderPlace(windowId: string, data: Record<string, any> | undefined, articleRoot: RefObject<HTMLDivElement | null>) {
  const key = readingKey(data), place = useMemo(() => readingPlace(data?.readingList, data), [data?.readingList, key]);
  const turn = useRef<{ way: Turn; at: number; animate: boolean; leaving: { motion: Animation; item: ReadingItem } | null }>({ way: 'next', at: -Infinity, animate: false, leaving: null });
  const show = (item: ReadingItem) => {
    const current = useAppStore.getState().windows.find(window => window.id === windowId);
    if (!place || !current) return;
    place.onOpen?.(item);
    useAppStore.getState().updateWindow(windowId, { data: { ...item, readingList: place.id, returnTo: current.data?.returnTo } });
  };
  const open = (item: ReadingItem | undefined, pushed = false) => {
    if (!item || !place) return;
    const root = articleRoot.current, sheet = root?.firstElementChild as HTMLElement | null, state = turn.current, now = performance.now();
    // Going through stories quickly shows each one at once, without any motion; a single step moves.
    const quick = now - state.at < QUICK_MS, waiting = state.leaving;
    state.at = now; state.way = item === place.previous ? 'previous' : 'next'; state.leaving = null;
    // A second step while the first is on its way out goes on from that story: no step is lost.
    if (waiting) {
      waiting.motion.cancel();
      const from = readingPlace(place.id, waiting.item);
      item = (state.way === 'next' ? from?.next : from?.previous) || waiting.item;
    }
    const target = item;
    if (root && pushed) holdWheelTail(root);
    state.animate = Boolean(sheet?.animate) && !quick && !windowOf(root).matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!state.animate || !sheet) return show(target);
    const leaving = sheet.animate(leave(state.way), { duration: LEAVE_MS, easing: 'ease-in', fill: 'forwards' });
    state.leaving = { motion: leaving, item: target };
    leaving.onfinish = () => { if (state.leaving?.motion === leaving) { state.leaving = null; show(target); leaving.cancel(); } };
  };
  const live = useRef({ place, open });
  live.current = { place, open };
  // A new story starts at its top, in the wide reader and in the stacked one, and comes in from the side it was asked from.
  const shown = useRef(key);
  useLayoutEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    const root = articleRoot.current;
    root?.scrollTo({ top: 0 });
    root?.parentElement?.scrollTo({ top: 0 });
    if (turn.current.animate) (root?.firstElementChild as HTMLElement | null)?.animate?.(arrive(turn.current.way), { duration: ARRIVE_MS, easing: 'cubic-bezier(.22,1,.36,1)' });
    turn.current.animate = false;
  }, [articleRoot, key]);
  // The stories beside this one are read ahead once the person rests here, so the next step shows its text at once.
  useEffect(() => {
    const beside = [place?.next, place?.previous].filter((item): item is ReadingItem & { title: string } => Boolean(item && !item.preParsed && readerLaunchMode(item).kind==='public'));
    if (!beside.length) return;
    const timer = window.setTimeout(() => { for (const item of beside) prefetchReaderBundle(item); }, REST_MS);
    return () => { window.clearTimeout(timer); for (const item of beside) cancelReaderPrefetch(item); };
  }, [place]);
  const listed = Boolean(place);
  useEffect(() => {
    if (!listed) return;
    const owner = windowOf(articleRoot.current);
    const onKey = (event: KeyboardEvent) => {
      if ((event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (owner === window && useAppStore.getState().activeWindowId !== windowId) return;
      if ((event.target as Element | null)?.closest?.(OWNS_ARROWS)) return;
      const { place, open } = live.current, item = event.key === 'ArrowRight' ? place?.next : place?.previous;
      if (!item) return;
      event.preventDefault();
      open(item);
    };
    owner.document.addEventListener('keydown', onKey);
    return () => owner.document.removeEventListener('keydown', onKey);
  }, [articleRoot, listed, windowId]);
  return { place, open };
}

export function ReaderPlaceBar({ place, onOpen }: { place: ReadingPlace; onOpen(item: ReadingItem | undefined): void }) {
  return <div className="reader-place" role="group" aria-label={`${place.label}, story ${place.index + 1} of ${place.count}`}>
    <button type="button" className="ge-side-button" aria-label="Previous story" title={place.previous?.title} disabled={!place.previous} onClick={() => onOpen(place.previous)}><ChevronLeft size={16} aria-hidden="true" /></button>
    <span title={place.label}>{place.index + 1} of {place.count}</span>
    <button type="button" className="ge-side-button" aria-label="Next story" title={place.next?.title} disabled={!place.next} onClick={() => onOpen(place.next)}><ChevronRight size={16} aria-hidden="true" /></button>
  </div>;
}

/** The next story, at the end of the article. A new scroll past the end opens it; the tail of a fast scroll does not. */
export function ReaderNext({ place, onOpen, articleRoot }: { place: ReadingPlace; onOpen(item: ReadingItem | undefined, pushed?: boolean): void; articleRoot: RefObject<HTMLDivElement | null> }) {
  const card = useRef<HTMLButtonElement>(null), next = place.next, [photoFailed, setPhotoFailed] = useState('');
  const live = useRef({ next, onOpen });
  live.current = { next, onOpen };
  useEffect(() => {
    const root = articleRoot.current;
    if (!root) return;
    const pull = createPull(200);
    let quiet = 0;
    const draw = (progress: number) => card.current?.style.setProperty('--pull', progress.toFixed(2));
    const onWheel = (event: WheelEvent) => {
      // In the stacked reader the article is not the scroller: its end is not the end of the page.
      if (event.defaultPrevented || !live.current.next || event.ctrlKey || windowOf(root).getComputedStyle(root).overflowY === 'visible') return;
      const progress = pull.move(event.deltaY, root.scrollHeight - root.scrollTop - root.clientHeight <= 3, event.timeStamp);
      draw(progress >= 1 ? 0 : progress);
      window.clearTimeout(quiet);
      if (progress >= 1) live.current.onOpen(live.current.next, true);
      else if (progress > 0) quiet = window.setTimeout(() => { pull.reset(); draw(0); }, 320);
    };
    root.addEventListener('wheel', onWheel, { passive: true });
    return () => { window.clearTimeout(quiet); root.removeEventListener('wheel', onWheel); };
  }, [articleRoot]);
  if (!next) return <p className="reader-next-end">That was the last story in {place.label}.{place.previous && <> Press <kbd>←</kbd> to go back.</>}</p>;
  return <aside className="reader-next" aria-label="Next story">
    <button ref={card} type="button" className="ge-card" onClick={() => onOpen(next)}>
      {next.image && photoFailed !== next.image && <span className="reader-next-photo"><ViewportImage src={next.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setPhotoFailed(next.image || '')} /></span>}
      <span className="reader-next-copy"><small>Next in {place.label}</small><strong>{next.title}</strong><span>{[next.source, storyDate(next)].filter(Boolean).join(' · ')}</span></span>
      <ArrowUpRight size={18} aria-hidden="true" />
    </button>
    <p><span className="reader-next-scroll">Keep scrolling to open it, or press</span><span className="reader-next-keys">Press</span> <kbd>→</kbd>{place.previous && <> · <kbd>←</kbd> goes back</>}</p>
  </aside>;
}
