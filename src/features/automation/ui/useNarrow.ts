import { useLayoutEffect, useState, type RefObject } from 'react';

/** One column when the feature itself is narrow (a small window or a docked panel). */
export function useNarrow(frame: RefObject<HTMLElement | null>) {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    const read = () => { const width = node.getBoundingClientRect().width; if (width) setNarrow(width < 720); };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  return narrow;
}
