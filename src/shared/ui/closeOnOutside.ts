import { useEffect, type RefObject, type SyntheticEvent } from 'react';

/** Closes an open menu when the person presses outside it or Escape. Both use the menu's own document, so a menu in a
 * window of its own works too. Escape puts the focus back on the control that opened it. */
function watch(menu: HTMLElement, close: () => void, opener: () => HTMLElement | null | undefined): AbortController {
  const watching = new AbortController(), page = menu.ownerDocument, { signal } = watching;
  page.addEventListener('pointerdown', event => { if (!event.composedPath().includes(menu)) close(); }, { signal, capture: true });
  page.addEventListener('keydown', event => { if (event.key !== 'Escape' || event.defaultPrevented) return; event.stopPropagation(); close(); opener()?.focus(); }, { signal, capture: true });
  return watching;
}

/** For a menu kept in state. `root` holds the menu and the button that opens it. */
export function useCloseOnOutside(root: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open || !root.current) return;
    const watching = watch(root.current, close, () => root.current?.querySelector<HTMLElement>('[aria-expanded]'));
    return () => watching.abort();
    // The close action of a render only sets state, so the first one serves while the menu stays open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

const watched = new WeakMap<HTMLDetailsElement, AbortController>();
/** For a <details> used as a menu: `<details onToggle={detailsMenu}>`. */
export function detailsMenu(event: SyntheticEvent<HTMLDetailsElement>) {
  const menu = event.currentTarget;
  watched.get(menu)?.abort();
  if (menu.open) watched.set(menu, watch(menu, () => { menu.open = false; }, () => menu.querySelector('summary')));
}
