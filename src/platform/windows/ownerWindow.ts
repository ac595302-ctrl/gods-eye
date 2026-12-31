import { createContext, useContext } from 'react';

/**
 * The window a feature is drawn in. A feature window that was moved out to its own OS window (owner, 6 Dec 2026: "function
 * like a proper tab like a browser that can move around the OS/device") is still drawn by this page, into the other
 * window's document. Its key and pointer listeners, menus and size reads must use that window, not this one.
 *
 * Outside a moved-out window this is the app's own window.
 */
export const OwnerWindowContext = createContext<Window | null>(null);

export function useOwnerWindow(): Window {
  // Server rendering (tests render features to a string) has no window; effects that use it never run there.
  return useContext(OwnerWindowContext) || (typeof window === 'undefined' ? globalThis as unknown as Window : window);
}

/** Where a menu or dialog of this feature is placed: the body of the window the feature is drawn in. */
export function useOwnerBody(): HTMLElement {
  return useOwnerWindow().document.body;
}

/** The window of an element (an element moved into another window's document belongs to that window). */
export function windowOf(node: Node | null | undefined): Window {
  return node?.ownerDocument?.defaultView || window;
}
