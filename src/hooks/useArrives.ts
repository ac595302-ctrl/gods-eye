import { useRef } from 'react';

/** True for a panel that a person opened after the view was drawn, so that it may come in with a motion. A panel that was
 * open when its feature opens is part of the first picture and stands still: Intel Search slid its evidence in, and
 * Global Feed its Ask Feed, on every return (22 Dec 2026). */
export function useArrives(open: boolean) {
  const there = useRef(open);
  if (!open) there.current = false;
  return open && !there.current;
}
