import { create } from 'zustand';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { persist } from 'zustand/middleware';
import { createDebouncedQuotaSafeStorage } from './safeStorage';
import { createProjectedJSONStorage } from './projectedJSONStorage';

export type ReaderIntelKind = 'article' | 'gmail';
export type ReaderIntelStatus = 'queued' | 'running' | 'completed' | 'error';

export interface GmailReaderIdentity {
  mailboxKey?: string;
  accountId: string;
  generation: string;
}

export interface ReaderIntelSourceSnapshot {
  title: string;
  url?: string;
  source?: string;
  byline?: string;
  siteName?: string;
  publishedAt?: string;
  excerpt?: string;
  content?: string;
  sourceFrameText?: string;
  analysis?: unknown;
}

export interface ReaderIntelTab {
  id: string;
  readerKey: string;
  readerKind: ReaderIntelKind;
  /** Runtime-only binding; Gmail Reader Intel is deliberately never persisted. */
  gmailIdentity?: GmailReaderIdentity;
  readerData: unknown;
  title: string;
  query: string;
  sourceTitle: string;
  sourceUrl?: string;
  status: ReaderIntelStatus;
  statusDetail: string;
  answer?: string;
  error?: string;
  intelSessionId?: string;
  logs: Array<{ timestamp: number; status: string; detail: string }>;
  sourceSnapshot: ReaderIntelSourceSnapshot;
  createdAt: number;
  updatedAt: number;
}

interface ReaderIntelState {
  tabs: ReaderIntelTab[];
  activeTabByReader: Record<string, string>;
  gmailConnectionIdentity: GmailReaderIdentity | null;
  upsertTab: (tab: ReaderIntelTab) => void;
  updateTab: (id: string, updates: Partial<ReaderIntelTab> | ((tab: ReaderIntelTab) => Partial<ReaderIntelTab>)) => void;
  setActiveTab: (readerKey: string, tabId: string) => void;
  removeTab: (id: string) => void;
  setGmailConnectionIdentity: (identity: GmailReaderIdentity | null) => void;
  isCurrentGmailIdentity: (identity: GmailReaderIdentity) => boolean;
}

const MAX_READER_INTEL_TABS = 80;
const MAX_LOGS_PER_TAB = 30;
const MAX_CONTENT_CHARS = 45_000;
const MAX_ANSWER_CHARS = 70_000;

function clampText(value: unknown, limit: number) {
  if (typeof value !== 'string') return value;
  if (value.length <= limit) return value;
  return `${value.slice(0, limit)}\n\n[TRUNCATED_FOR_READER_INTEL_PERSISTENCE]`;
}

function compactUnknown(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return clampText(value, depth === 0 ? MAX_CONTENT_CHARS : 12_000);
  if (!value || typeof value !== 'object') return value;
  if (depth >= 4) return Array.isArray(value) ? [] : '[COMPACTED_OBJECT]';
  if (Array.isArray(value)) return value.slice(-40).map((item) => compactUnknown(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
      key,
      compactUnknown(nested, depth + 1),
    ])
  );
}

function compactTab(tab: ReaderIntelTab, options: { markInterrupted?: boolean } = {}): ReaderIntelTab {
  const interrupted = options.markInterrupted && (tab.status === 'running' || tab.status === 'queued');
  return {
    ...tab,
    query: clampText(tab.query, 2500) as string,
    answer: typeof tab.answer === 'string' ? clampText(tab.answer, MAX_ANSWER_CHARS) as string : undefined,
    error: typeof tab.error === 'string' ? clampText(tab.error, 4000) as string : undefined,
    status: interrupted ? 'error' : tab.status,
    statusDetail: interrupted
      ? 'Interrupted by reload before completion. Run this tab again if needed.'
      : (clampText(tab.statusDetail, 4000) as string),
    logs: tab.logs.slice(-MAX_LOGS_PER_TAB).map((log) => ({
      ...log,
      detail: clampText(log.detail, 3000) as string,
    })),
    readerData: compactUnknown(tab.readerData, 0),
    sourceSnapshot: compactUnknown(tab.sourceSnapshot, 0) as ReaderIntelSourceSnapshot,
  };
}

function compactPersistedReaderIntel(value: unknown) {
  if (!value || typeof value !== 'object') return value;
  const persisted = value as { state?: Partial<ReaderIntelState> };
  if (!persisted.state) return value;
  const tabs = (persisted.state.tabs || [])
    .filter((tab) => tab?.readerKind === 'article')
    .slice(-MAX_READER_INTEL_TABS)
    .map((tab) => compactTab(tab, { markInterrupted: true }));
  const ids = new Set(tabs.map((tab) => tab.id));
  return {
    ...persisted,
    state: {
      tabs,
      activeTabByReader: Object.fromEntries(
        Object.entries(persisted.state.activeTabByReader || {}).filter(([, tabId]) => ids.has(tabId))
      ),
    },
  };
}

function persistedArticleReaderIntel(value: unknown) {
  const state = (value && typeof value === 'object' ? value : {}) as Partial<ReaderIntelState>;
  const tabs = (Array.isArray(state.tabs) ? state.tabs : [])
    .filter((tab) => tab?.readerKind === 'article')
    .slice(-MAX_READER_INTEL_TABS)
    .map((tab) => compactTab(tab, { markInterrupted: true }));
  const ids = new Set(tabs.map((tab) => tab.id));
  return {
    tabs,
    activeTabByReader: Object.fromEntries(
      Object.entries(state.activeTabByReader || {}).filter(([, tabId]) => ids.has(tabId))
    ),
  };
}

function sameGmailIdentity(left: GmailReaderIdentity | null | undefined, right: GmailReaderIdentity | null | undefined) {
  return Boolean(left && right && left.accountId === right.accountId && left.generation === right.generation && left.mailboxKey === right.mailboxKey);
}

export const useReaderIntelStore = create<ReaderIntelState>()(
  persist(
    (set, get) => ({
      tabs: [],
      activeTabByReader: {},
      gmailConnectionIdentity: null,
      upsertTab: (tab) => set((state) => {
        const compacted = compactTab(tab);
        const tabs = [compacted, ...state.tabs.filter((item) => item.id !== tab.id)].slice(0, MAX_READER_INTEL_TABS);
        return {
          tabs,
          activeTabByReader: {
            ...state.activeTabByReader,
            [tab.readerKey]: tab.id,
          },
        };
      }),
      updateTab: (id, updates) => set((state) => {
        const tabs = state.tabs.map((tab) => {
          if (tab.id !== id) return tab;
          const patch = typeof updates === 'function' ? updates(tab) : updates;
          return compactTab({
            ...tab,
            ...patch,
            updatedAt: Date.now(),
            logs: (patch.logs || tab.logs).slice(-MAX_LOGS_PER_TAB),
          });
        });
        return { tabs };
      }),
      setActiveTab: (readerKey, tabId) => set((state) => ({
        activeTabByReader: {
          ...state.activeTabByReader,
          [readerKey]: tabId,
        },
      })),
      removeTab: (id) => set((state) => {
        const removed = state.tabs.find((tab) => tab.id === id);
        const tabs = state.tabs.filter((tab) => tab.id !== id);
        const nextActive = { ...state.activeTabByReader };
        if (removed && nextActive[removed.readerKey] === id) {
          const replacement = tabs.find((tab) => tab.readerKey === removed.readerKey);
          if (replacement) nextActive[removed.readerKey] = replacement.id;
          else delete nextActive[removed.readerKey];
        }
        return { tabs, activeTabByReader: nextActive };
      }),
      setGmailConnectionIdentity: (identity) => set((state) => {
        if (sameGmailIdentity(state.gmailConnectionIdentity, identity)) return state;
        const tabs = state.tabs.filter((tab) => tab.readerKind !== 'gmail');
        const ids = new Set(tabs.map((tab) => tab.id));
        return {
          tabs,
          activeTabByReader: Object.fromEntries(
            Object.entries(state.activeTabByReader).filter(([, tabId]) => ids.has(tabId))
          ),
          gmailConnectionIdentity: identity,
        };
      }),
      isCurrentGmailIdentity: (identity) => sameGmailIdentity(get().gmailConnectionIdentity, identity),
    }),
    {
      name: 'reader-intel-store',
      version: 2,
      storage: createProjectedJSONStorage(() => createDebouncedQuotaSafeStorage(compactPersistedReaderIntel, 400)),
      migrate: (persistedState) => persistedArticleReaderIntel(persistedState),
      partialize: (state) => persistedArticleReaderIntel({
        tabs: state.tabs,
        activeTabByReader: state.activeTabByReader,
      }),
      merge: (persisted, current) => {
        const value = persisted as Partial<ReaderIntelState> | undefined;
        const safe = persistedArticleReaderIntel(value);
        return {
          ...current,
          ...safe,
          gmailConnectionIdentity: null,
        };
      },
    }
  )
);

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useReaderIntelStore, ['activeTabByReader']);
