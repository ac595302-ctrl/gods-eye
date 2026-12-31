import { useSyncExternalStore } from 'react';

/** Linked workspace (adaptation plan §3.1, 24 Nov 2026). A link colour holds one symbol. Every Stock Desk window or pane
 * on that colour follows it, and moving one moves the others; an unlinked desk (grey) keeps its own symbol. The colour's
 * symbol is a view setting kept on this device so links resume after a restart; it is not research data. */
export const LINK_COLOURS = [
  { id: 'red', label: 'Red', swatch: '#d98a8a' },
  { id: 'amber', label: 'Amber', swatch: '#d4b273' },
  { id: 'green', label: 'Green', swatch: '#86c4a2' },
  { id: 'cyan', label: 'Cyan', swatch: '#7fc3d4' },
  { id: 'blue', label: 'Blue', swatch: '#8aa5df' },
  { id: 'violet', label: 'Violet', swatch: '#b39ad6' },
] as const;
export type LinkColour = (typeof LINK_COLOURS)[number]['id'];
export const isLinkColour = (value: unknown): value is LinkColour => LINK_COLOURS.some((colour) => colour.id === value);
export const linkLabel = (colour: LinkColour | null) => LINK_COLOURS.find((item) => item.id === colour)?.label || 'Unlinked';

export const DESK_LINKS_KEY = 'gods-eye:stock-desk:links:v1';
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
type Links = Partial<Record<LinkColour, string>>;
type LinkStorage = Pick<Storage, 'getItem' | 'setItem'>;

function readLinks(storage: LinkStorage | null): Links {
  try {
    const parsed = JSON.parse(storage?.getItem(DESK_LINKS_KEY) || '{}');
    return Object.fromEntries(Object.entries(parsed && typeof parsed === 'object' ? parsed : {})
      .filter(([colour, symbol]) => isLinkColour(colour) && typeof symbol === 'string' && SYMBOL.test(symbol))) as Links;
  } catch { return {}; }
}

/** One store per document. `publish` ignores an unchanged symbol, so two linked desks never echo each other. */
export function createLinkStore(storage: LinkStorage | null) {
  let links = readLinks(storage);
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  return {
    get: (): Links => links,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    publish(colour: LinkColour, symbol: string) {
      const next = symbol.trim().toUpperCase();
      if (!SYMBOL.test(next) || links[colour] === next) return false;
      links = { ...links, [colour]: next };
      try { storage?.setItem(DESK_LINKS_KEY, JSON.stringify(links)); } catch { /* the link still works in this window */ }
      emit();
      return true;
    },
    /** Another window wrote the stored links. */
    reload() { const next = readLinks(storage); if (JSON.stringify(next) !== JSON.stringify(links)) { links = next; emit(); } },
  };
}

const deviceStorage = (): LinkStorage | null => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };
const store = createLinkStore(deviceStorage());
if (typeof window !== 'undefined') window.addEventListener('storage', (event) => { if (event.key === DESK_LINKS_KEY) store.reload(); });

export const publishLinkedSymbol = (colour: LinkColour, symbol: string) => store.publish(colour, symbol);
export const linkedSymbolNow = (colour: LinkColour) => store.get()[colour] || null;
/** The symbol a colour holds, or null for an unlinked desk. */
export function useLinkedSymbol(colour: LinkColour | null) {
  return useSyncExternalStore(store.subscribe, () => (colour ? store.get()[colour] || null : null), () => null);
}
