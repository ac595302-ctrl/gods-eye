import { useEffect, useRef, type RefObject } from 'react';

/** A player that nobody sees for this long goes out of memory. */
export const UNSEEN_MS = 15_000;

/** Takes a video player out of memory while it is not on the screen (owner, 22 Dec 2026: "be mindful of ram usage"). The
 * platform's player is a page of its own, about a hundred megabytes; it stays only while it is seen or heard. `heard`
 * says at that moment whether sound comes from it. A player that ran without sound (a live stream) comes back by itself. */
export function useSeenPlayer(box: RefObject<HTMLElement | null>, active: boolean, options: { heard(): boolean; away(): void; back(): void }) {
  const latest = useRef(options); latest.current = options;
  const gone = useRef(false);
  useEffect(() => {
    const node = box.current, view = node?.ownerDocument.defaultView;
    if (active) gone.current = false;
    if (!node || !view || (!active && !gone.current)) return;
    let seen = true, timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const visible = seen && !node.ownerDocument.hidden;
      if (visible) { clearTimeout(timer); timer = undefined; if (gone.current) { gone.current = false; latest.current.back(); } return; }
      if (timer || gone.current || !active) return;
      const look = () => {
        timer = undefined;
        // Sound goes on while the person reads elsewhere on the page; asked again later.
        if (latest.current.heard()) { timer = setTimeout(look, UNSEEN_MS); return; }
        gone.current = true; latest.current.away();
      };
      timer = setTimeout(look, UNSEEN_MS);
    };
    const observer = new view.IntersectionObserver((entries) => { seen = entries[entries.length - 1].isIntersecting; check(); });
    observer.observe(node); node.ownerDocument.addEventListener('visibilitychange', check);
    return () => { clearTimeout(timer); observer.disconnect(); node.ownerDocument.removeEventListener('visibilitychange', check); };
  }, [active]);
}
