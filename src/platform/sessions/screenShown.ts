import { createContext, useContext, useRef } from 'react';

/**
 * False inside a screen kept open out of sight (components/layout/RouteSlots.tsx): its work goes on, but nothing there is
 * seen, so drawing (a map, a canvas) can pause until the person comes back.
 */
export const ScreenShownContext = createContext(true);
export const useScreenShown = () => useContext(ScreenShownContext);
/** The newest value while the screen is seen. Out of sight it stays the last one, so a store that goes on changing makes a
 * resting screen work nothing out; the return shows the newest at once. */
export function useWhileShown<T>(value: T): T {
  const shown = useScreenShown(), last = useRef(value);
  if (shown) last.current = value;
  return last.current;
}
