import { create } from 'zustand';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createQuotaSafeStorage } from './safeStorage';

export interface BlackboardEntry {
  id: string;
  source: string; // 'flash-wire', 'global-feed', 'neural-map', 'world-map', 'user', 'gods-eye'
  type: string; // 'news', 'event', 'entity', 'alert', 'chat'
  data: any;
  timestamp: number;
}

const MAX_BLACKBOARD_ENTRIES = 180;
const MAX_PERSISTED_BLACKBOARD_ENTRIES = 90;
const MAX_BLACKBOARD_STRING = 1600;
const MAX_BLACKBOARD_ARRAY = 16;
const MAX_BLACKBOARD_KEYS = 24;

function compactBlackboardValue(value: any, depth = 0): any {
  if (value == null) return value;
  if (typeof value === 'string') {
    return value.length > MAX_BLACKBOARD_STRING ? `${value.slice(0, MAX_BLACKBOARD_STRING)}...[truncated]` : value;
  }
  if (typeof value !== 'object') return value;
  if (depth >= 3) return '[truncated]';
  if (Array.isArray(value)) {
    return value.slice(0, MAX_BLACKBOARD_ARRAY).map((item) => compactBlackboardValue(item, depth + 1));
  }

  const output: Record<string, any> = {};
  Object.entries(value).slice(0, MAX_BLACKBOARD_KEYS).forEach(([key, item]) => {
    if (['htmlContent', 'contentHtml', 'rawHtml', 'embedding', 'embeddings'].includes(key)) return;
    output[key] = compactBlackboardValue(item, depth + 1);
  });
  return output;
}

function compactBlackboardEntry(entry: BlackboardEntry): BlackboardEntry {
  return {
    ...entry,
    data: compactBlackboardValue(entry.data),
  };
}

function blackboardEntryFingerprint(entry: Pick<BlackboardEntry, 'source' | 'type' | 'data'>) {
  const data = entry.data || {};
  const stableKey = String(
    (data as { url?: string; link?: string; id?: string; title?: string }).url
      || (data as { link?: string }).link
      || (data as { id?: string }).id
      || (data as { title?: string }).title
      || '',
  );
  return `${entry.source}|${entry.type}|${stableKey}`.toLowerCase();
}

function compactBlackboardPersisted(value: unknown) {
  if (!value || typeof value !== 'object') return value;
  const persisted = value as { state?: { entries?: BlackboardEntry[] } };
  if (!persisted.state) return value;

  return {
    ...persisted,
    state: {
      ...persisted.state,
      entries: (persisted.state.entries || [])
        .slice(0, MAX_PERSISTED_BLACKBOARD_ENTRIES)
        .map(compactBlackboardEntry),
    },
  };
}

interface BlackboardState {
  entries: BlackboardEntry[];
  addEntry: (entry: Omit<BlackboardEntry, 'id' | 'timestamp'>) => void;
  removeEntry: (id: string) => void;
  clearEntries: () => void;
  getRecentEntries: (limit?: number) => BlackboardEntry[];
}

export const useBlackboardStore = create<BlackboardState>()(
  persist(
    (set, get) => ({
      entries: [],
      addEntry: (entry) => {
        const fingerprint = blackboardEntryFingerprint(entry);
        const previous=get().entries.find(existing=>blackboardEntryFingerprint(existing)===fingerprint);
        if(previous&&JSON.stringify(previous.data)===JSON.stringify(entry.data))return;
        const newEntry = {...entry,id:previous?.id||crypto.randomUUID(),timestamp:Date.now()};
        const article=entry.data;
        if(entry.type==='news'&&typeof article?.title==='string'&&typeof (article.link||article.url)==='string'){
          // Feed activity references the publication owner, never another
          // Blackboard source containing a copy of that same article.
          void import('../application/clients/intelRuntimeClient').then(({intelRuntimeClient})=>intelRuntimeClient.admitCanonicalNewsArticle({
            ...article,id:String(article.id||newEntry.id),title:article.title,link:article.link||article.url,source:String(article.source||entry.source),pubDate:String(article.pubDate||''),contentSnippet:String(article.contentSnippet||article.summary||''),
          },String(article.category||'WORLD'))).catch(error=>console.warn('News activity canonical admission pending',{entryId:newEntry.id,error}));
        }else if(!(typeof article?.objectId==='string'||typeof article?.data?.objectId==='string')){
          // Other captures go through the shared adapter so they become one typed,
          // Library-visible record. A pinned canonical record is a reference only and
          // is never retained again.
          // F-088: Memory receives the complete entry. The compactor bounds only
          // the browser-persisted Blackboard list; content over the inline bound
          // becomes a referenced original.
          void import('../platform/memory/adapter/appDataAdapter').then(({writeAppMemoryItem})=>writeAppMemoryItem('blackboard',{
            id:newEntry.id,type:String(entry.type||'capture'),timestamp:newEntry.timestamp,
            content:{title:String(article?.title||article?.name||entry.type),...newEntry},
          },{memory:{labels:[String(entry.source||'')].filter(Boolean)}})).catch(error=>console.warn('App capture retention pending',{entryId:newEntry.id,error}));
        }
        set((state) => {
          const newEntries = [newEntry, ...state.entries.filter(existing=>existing.id!==newEntry.id)].slice(0, MAX_BLACKBOARD_ENTRIES);
          return { entries: newEntries };
        });
      },
      removeEntry: (id) => set((state) => ({ entries: state.entries.filter(e => e.id !== id) })),
      clearEntries: () => set({ entries: [] }),
      getRecentEntries: (limit = 50) => get().entries.slice(0, limit)
    }),
    {
      name: 'gods-eye-blackboard',
      storage: createJSONStorage(() => createQuotaSafeStorage(compactBlackboardPersisted)),
      partialize: (state) => ({
        entries: state.entries
          .slice(0, MAX_PERSISTED_BLACKBOARD_ENTRIES)
          .map(compactBlackboardEntry),
      }),
    }
  )
);

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useBlackboardStore);
