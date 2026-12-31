import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Check } from 'lucide-react';
import { createPull } from '../../../platform/pull';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { checkedLabel, holdFeed, newStoriesLabel, type FeedBatch, type HeldFeed, type HoldMode } from '../runtime/heldFeed';
import './keepReading.css';

/** The scroller a part of the list lives in: the feed pane, or the Live Wire's own list. */
const scrollerOf = (node: Element | null) => node?.closest<HTMLElement>('[data-feed-scroll]') ?? null;
/** A list that was just opened, or that the reader has just come back to, takes the fresh stories at once for this long. */
const SETTLE_MS = 15_000;
/** Pages the list adds by itself; past this the reader asks for more, so a long visit does not grow without end. */
export const AUTO_FEED_PAGES = 8;

export interface ReaderTouch { atTop: boolean; touched: boolean; settleUntil: number }
type Story = { id: string; link?: string; url?: string; pubDate?: string };

/** The list on screen, and the new stories that wait for it. Off (`enabled` false, a search) the list is the incoming one. */
export function useHeldFeed<T extends Story>({ key, batches, enabled, onAdopted }: { key: string; batches: readonly FeedBatch<T>[]; enabled: boolean; onAdopted?: () => void }) {
  const touch = useRef<ReaderTouch>({ atTop: true, touched: false, settleUntil: Date.now() + SETTLE_MS });
  const held = useRef<HeldFeed<T> | null>(null);
  const next = useRef<HoldMode | null>(null);
  const [asked, ask] = useState(0);
  const result = useMemo(() => {
    const { atTop, touched, settleUntil } = touch.current;
    const mode = next.current ?? (atTop && !touched && Date.now() < settleUntil ? 'adopt' : 'hold');
    return holdFeed(enabled ? held.current : null, key, batches, mode);
    // `asked` runs this again when the reader takes the waiting stories.
  }, [key, batches, enabled, asked]);
  useLayoutEffect(() => {
    if (held.current?.key !== result.held.key) touch.current = { ...touch.current, touched: false, settleUntil: Date.now() + SETTLE_MS };
    held.current = result.held;
    next.current = null;
    if (result.renewed) onAdopted?.();
  }, [result, onAdopted]);
  return {
    batches: result.held.batches,
    waiting: result.waiting,
    touch,
    /** Put the waiting stories on top and go there. */
    showWaiting: useCallback(() => { next.current = 'adopt'; ask(value => value + 1); }, []),
    /** The next change (a wider Published window) adds its stories below the list instead of starting it again. */
    extendNext: useCallback(() => { next.current = 'extend'; }, []),
    /** The reader asked for fresh stories, or came back to the app: at the top they arrive in place. */
    settle: useCallback(() => { touch.current = { ...touch.current, touched: false, settleUntil: Date.now() + SETTLE_MS }; }, []),
  };
}

/** Waiting stories, floating at the top of the list; one press puts them on top. Drawn over the list, never in its flow. */
export function NewStoriesPill({ count, onShow }: { count: number; onShow: () => void }) {
  return <div className="feed-new-stories" aria-live="polite">{count > 0 && <button type="button" className="ge-btn ge-btn-primary" onClick={onShow}><ArrowUp size={14} aria-hidden="true" />{newStoriesLabel(count)}</button>}</div>;
}

/** The top of a list: the pill, and a pull down past the top that checks for new stories. */
export function FeedTop({ count, onShow, onCheck, checking = false, touch }: { count: number; onShow: () => void; onCheck?: () => void; checking?: boolean; touch?: React.RefObject<ReaderTouch> }) {
  const root = useRef<HTMLDivElement>(null), hint = useRef<HTMLDivElement>(null);
  const live = useRef({ onCheck, checking });
  live.current = { onCheck, checking };
  const show = () => {
    const scroller = scrollerOf(root.current);
    onShow();
    scroller?.scrollTo({ top: 0, behavior: 'auto' });
  };
  useEffect(() => {
    const scroller = scrollerOf(root.current);
    if (!scroller) return;
    if (touch) touch.current.atTop = scroller.scrollTop <= 8;
    const pull = createPull(170);
    let quiet = 0;
    const draw = (progress: number) => {
      const node = hint.current;
      if (!node) return;
      node.style.opacity = progress > 0.08 ? String(Math.min(1, progress * 1.6)) : '0';
      node.style.transform = `translateY(${Math.round(progress * 18)}px)`;
    };
    const onScroll = () => { if (touch) touch.current.atTop = scroller.scrollTop <= 8; };
    const onInput = () => { if (touch) touch.current.touched = true; };
    const onWheel = (event: WheelEvent) => {
      // A sideways or empty wheel event (a trackpad resting) is not reading.
      if (Math.abs(event.deltaY) >= 1 && Math.abs(event.deltaY) > Math.abs(event.deltaX)) onInput();
      if (!live.current.onCheck || live.current.checking || event.ctrlKey) return;
      const progress = pull.move(-event.deltaY, scroller.scrollTop <= 0, event.timeStamp);
      draw(progress >= 1 ? 0 : progress);
      window.clearTimeout(quiet);
      if (progress >= 1) live.current.onCheck();
      else if (progress > 0) quiet = window.setTimeout(() => { pull.reset(); draw(0); }, 260);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('wheel', onWheel, { passive: true });
    for (const name of ['pointerdown', 'keydown', 'touchstart'] as const) scroller.addEventListener(name, onInput, { passive: true });
    return () => {
      window.clearTimeout(quiet);
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel);
      for (const name of ['pointerdown', 'keydown', 'touchstart'] as const) scroller.removeEventListener(name, onInput);
    };
  }, [touch]);
  return <div ref={root} className="feed-top">
    <NewStoriesPill count={count} onShow={show} />
    <div ref={hint} className="feed-pull" aria-hidden="true">Keep pulling to check for new stories</div>
  </div>;
}

/** When the sources were last read for this list; the words move on by themselves while the app is on screen. */
export function FeedChecked({ at }: { at?: string | number }) {
  const [, tick] = useState(0);
  const ownerWindow = useOwnerWindow();
  useEffect(() => { const timer = startVisibilityOwnedInterval(() => tick(value => value + 1), 60_000, { ownerWindow }); return () => timer.stop(); }, []);
  const label = checkedLabel(at);
  return label ? <span className="feed-checked">{label}</span> : null;
}

/** The end of a list: the next stories load as the reader comes near it, and the last of them says so. */
export function FeedEnd({ mode, onMore, shown, ended, action, error, noun = 'stories', children }: {
  /** `auto` loads near the end, `ask` shows a button, `loading` shows the wait, `end` the closing line. */
  mode: 'auto' | 'ask' | 'loading' | 'end';
  onMore: () => void; shown: number; ended?: string; error?: string; noun?: string;
  action?: { label: string; onClick: () => void };
  /** The shape of the cards that are coming. */
  children?: React.ReactNode;
}) {
  const node = useRef<HTMLDivElement>(null), more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    // After a failed read the reader decides: the end never asks a source that is down again and again.
    if (mode !== 'auto' || error || !node.current) return;
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { watcher.disconnect(); more.current(); } }, { root: scrollerOf(node.current), rootMargin: '0px 0px 900px 0px' });
    watcher.observe(node.current);
    return () => watcher.disconnect();
    // Watched again after each addition: a short page can leave the end still in view.
  }, [mode, shown, error]);
  return <div ref={node} className="feed-end" data-mode={error ? 'error' : mode}>
    {error ? <div className="feed-end-line" role="status"><span>{error}</span><button type="button" className="ge-btn ge-btn-small" onClick={onMore}>Try again</button></div>
      : mode === 'loading' ? <>{children}<p className="feed-end-wait" role="status">Loading older {noun}</p></>
      : mode === 'ask' ? <div className="feed-end-ask"><button type="button" className="ge-btn" onClick={onMore}>Show more {noun}</button></div>
      : mode === 'end' && ended ? <div className="feed-end-line"><Check size={15} aria-hidden="true" /><span>{ended}</span>{action && <button type="button" className="ge-btn ge-btn-small" onClick={action.onClick}>{action.label}</button>}</div>
      : null}
  </div>;
}
