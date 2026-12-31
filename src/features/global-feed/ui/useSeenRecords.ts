import { notifySeenMedia } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { useEffect, useRef, type RefObject } from 'react';

/** Reports the records that were on screen, so only what the operator saw joins Unified Memory (owner, 24 Nov 2026:
 * "only have what's visible save into unified memory"). An element counts once it is at least 60% visible for
 * 1.2 s. Reports are batched (one request a few seconds after the first new sighting) and nothing is sent twice; a
 * failed report is tried again on the next sighting. One rule for Bluesky posts and videos. */
export function useSeenRecords(container: RefObject<HTMLElement | null>, items: unknown[] | undefined, options: { endpoint: string; attribute: string }) {
  const reported = useRef(new Set<string>()), pending = useRef(new Set<string>()), flush = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { endpoint, attribute } = options;
  useEffect(() => {
    const root = container.current;
    if (!root || !items?.length || typeof IntersectionObserver === 'undefined') return;
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();
    const send = () => {
      flush.current = null;
      const ids = [...pending.current].slice(0, 60); ids.forEach((id) => pending.current.delete(id));
      if (!ids.length) return;
      void fetch(endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) })
        .then((response) => { if (response.ok) notifySeenMedia(endpoint); else ids.forEach((id) => reported.current.delete(id)); })
        .catch(() => ids.forEach((id) => reported.current.delete(id)));
      if (pending.current.size) flush.current = setTimeout(send, 3000);
    };
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = entry.target.getAttribute(attribute);
        if (!id) continue;
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.6;
        if (visible && !reported.current.has(id) && !timers.has(entry.target)) timers.set(entry.target, setTimeout(() => {
          timers.delete(entry.target);
          if (reported.current.has(id) || entry.target.getAttribute(attribute) !== id || !root.contains(entry.target)) return;
          reported.current.add(id); pending.current.add(id);
          flush.current ||= setTimeout(send, 3000);
        }, 1200));
        if (!visible) { const timer = timers.get(entry.target); if (timer) clearTimeout(timer); timers.delete(entry.target); }
      }
    }, { threshold: 0.6 });
    root.querySelectorAll(`[${attribute}]`).forEach((element) => observer.observe(element));
    return () => { observer.disconnect(); timers.forEach((timer) => clearTimeout(timer)); };
  }, [container, items, endpoint, attribute]);
  useEffect(() => () => { if (flush.current) clearTimeout(flush.current); }, []);
}

/** One record the operator opened (played a video): reported at once, outside the batch. */
export function reportSeen(endpoint: string, id: string) {
  void fetch(endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [id] }) })
    .then((response) => { if (response.ok) notifySeenMedia(endpoint); }).catch(() => undefined);
}
