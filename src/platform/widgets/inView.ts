import { createContext, useContext } from 'react';

/** Whether a widget is on screen now (22 Dec 2026): near the view of its page, in a window that can be seen. The board
 * says it; a widget that is not reads nothing and holds no player. True for a widget that no board draws. */
// A remembered-empty widget gets one check when the board opens or is
// refreshed. Only a visible widget can schedule recurring reads.
export const WidgetInViewContext = createContext<boolean | 'check'>(true);
export const useWidgetInView = () => useContext(WidgetInViewContext) !== false;
