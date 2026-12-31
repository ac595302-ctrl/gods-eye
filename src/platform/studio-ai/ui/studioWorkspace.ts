import { createContext, createElement, useContext, useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react';

/**
 * The items open in one Report Studio window, for AI Assist: each Sheet, Document, Deck and report tab joins while it is
 * mounted, so AI Assist in one tab can offer the others to read. Nothing is read until the person asks for a Preview, and
 * then only the items they chose (or named in their request) are sent in full; the rest go as titles and outlines.
 */

export type StudioWorkspaceKind = 'sheet' | 'document' | 'deck' | 'report';

export type StudioWorkspaceItem = {
  kind: StudioWorkspaceKind;
  title(): string;
  /** The item as AI Assist sends it: the Sheet, Document or Deck, or the report's text and citations. */
  read(): unknown;
  /** Headings, sheet names or slide titles: what AI Assist sees of an item it does not read. */
  outline(): string[];
};

export type StudioWorkspaceEntry = StudioWorkspaceItem & { key: string };

export class StudioWorkspace {
  private readonly items = new Map<string, StudioWorkspaceItem>();
  private readonly listeners = new Set<() => void>();
  private version = 0;

  set(key: string, item: StudioWorkspaceItem) { this.items.set(key, item); this.changed(); }
  delete(key: string) { if (this.items.delete(key)) this.changed(); }
  list(): StudioWorkspaceEntry[] { return [...this.items].map(([key, item]) => ({ ...item, key })); }
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly snapshot = () => this.version;
  private changed() { this.version += 1; for (const listener of [...this.listeners]) listener(); }
}

const WorkspaceContext = createContext<StudioWorkspace | null>(null);

export function StudioWorkspaceProvider({ value, children }: { value: StudioWorkspace; children: ReactNode }) {
  return createElement(WorkspaceContext.Provider, { value }, children);
}

const noSubscribe = () => () => {};
const noVersion = () => 0;

/** Joins this item to the window's workspace while it is mounted (and `item` is not null); returns its key. */
export function useStudioWorkspaceItem(item: StudioWorkspaceItem | null): string {
  const workspace = useContext(WorkspaceContext);
  const key = useId();
  const latest = useRef(item);
  latest.current = item;
  const kind = item?.kind;
  useEffect(() => {
    if (!workspace || !kind) return;
    workspace.set(key, {
      kind,
      title: () => latest.current?.title() ?? '',
      read: () => latest.current?.read(),
      outline: () => latest.current?.outline() ?? [],
    });
    return () => workspace.delete(key);
  }, [workspace, key, kind]);
  return key;
}

/** The other items open in this window (none outside Report Studio). */
export function useStudioWorkspaceOthers(selfKey: string | undefined): StudioWorkspaceEntry[] {
  const workspace = useContext(WorkspaceContext);
  useSyncExternalStore(workspace?.subscribe ?? noSubscribe, workspace?.snapshot ?? noVersion);
  return workspace ? workspace.list().filter(entry => entry.key !== selfKey) : [];
}
