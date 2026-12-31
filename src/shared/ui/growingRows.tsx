import React, { useCallback, useEffect, useRef, useState } from 'react';

/** Long lists (owner, 26 Dec 2026: an investigation with 1,400 sources made the whole app slow, because every row of every
 * closed list was on the page). A list begins with a few rows and adds more just before the reader reaches its end, so
 * the page holds what was looked at, and nothing is left out. */
const FIRST = 40, STEP = 80, AHEAD = '900px 0px';

/** `end` goes on the last element of the list; when it comes near the view, more rows are added. */
export function useGrowingRows(total: number, first = FIRST) {
  const [count, setCount] = useState(first), watcher = useRef<IntersectionObserver | null>(null);
  const shown = Math.min(total, count);
  const end = useCallback((element: Element | null) => {
    watcher.current?.disconnect(); watcher.current = null;
    if (!element) return;
    // The list may be drawn into another window of the app: its own window watches it.
    const Observer = (element.ownerDocument.defaultView as unknown as { IntersectionObserver?: typeof IntersectionObserver } | null)?.IntersectionObserver;
    if (!Observer) { setCount(Number.MAX_SAFE_INTEGER); return; }
    watcher.current = new Observer(entries => { if (entries.some(entry => entry.isIntersecting)) setCount(value => value + STEP); }, { root: scrollerOf(element), rootMargin: AHEAD });
    watcher.current.observe(element);
  // The observer answers only when something changes: a new end after each step is watched again.
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => watcher.current?.disconnect(), []);
  return { shown, more: shown < total, end };
}
function scrollerOf(element: Element): Element | null {
  const view = element.ownerDocument.defaultView;
  for (let at = element.parentElement; at && view; at = at.parentElement) if (/(auto|scroll|overlay)/.test(view.getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at;
  return null;
}

/** A closed part draws its inside only when it is opened, and keeps it from then on. */
export function OnOpen({ summary, children, ...rest }: { summary: React.ReactNode; children: React.ReactNode } & Omit<React.DetailsHTMLAttributes<HTMLDetailsElement>, 'onToggle' | 'children'>) {
  const [opened, setOpened] = useState(false);
  return <details {...rest} onToggle={event => { if (event.currentTarget.open) setOpened(true); }}><summary>{summary}</summary>{opened && children}</details>;
}
