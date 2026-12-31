import { useLayoutEffect, type RefObject } from 'react';

/** Shows the rows that fit whole into a list whose height its neighbour sets, and hides the ones after them: no row is cut
 * and nothing scrolls. A list that takes its own height shows every row. */
export function useWholeRows(list: RefObject<HTMLElement | null>, rows: number) {
  useLayoutEffect(() => {
    const node = list.current, view = node?.ownerDocument.defaultView;
    if (!node || !view) return;
    const fit = () => {
      const items = [...node.children] as HTMLElement[];
      for (const item of items) item.hidden = false;
      const foot = node.getBoundingClientRect().bottom + 1;
      items.forEach((item, index) => { if (index && item.getBoundingClientRect().bottom > foot) item.hidden = true; });
    };
    fit();
    if (!('ResizeObserver' in view)) return;
    const observer = new view.ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [list, rows]);
}
