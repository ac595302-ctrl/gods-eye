import type React from 'react';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createQuotaSafeStorage } from './safeStorage';

export type GlobalForYouPreferences = {
  topics: string[];
  regions: string[];
  languages: string[];
  keywords: string[];
};

export type SportsForYouPreferences = {
  keywords: string[];
  leagueIds: string[];
};

type StringListUpdate = React.SetStateAction<string[]>;

interface ForYouState {
  global: GlobalForYouPreferences;
  sports: SportsForYouPreferences;
  setGlobalTopics: (value: StringListUpdate) => void;
  setGlobalRegions: (value: StringListUpdate) => void;
  setGlobalLanguages: (value: StringListUpdate) => void;
  setGlobalKeywords: (value: StringListUpdate) => void;
  setSportsKeywords: (value: StringListUpdate) => void;
  setSportsLeagueIds: (value: StringListUpdate) => void;
  resetGlobal: () => void;
  resetSports: () => void;
}

export const DEFAULT_GLOBAL_FOR_YOU: GlobalForYouPreferences = {
  topics: ['WORLD'],
  regions: [],
  languages: ['en'],
  keywords: [],
};

export const DEFAULT_SPORTS_FOR_YOU: SportsForYouPreferences = {
  keywords: ['injury', 'trade', 'playoffs'],
  leagueIds: ['NFL', 'NBA', 'MLB'],
};

const cleanList = (value: unknown, limit: number) => (
  Array.isArray(value)
    ? Array.from(new Set(value.map((item) => String(item || '').trim()).filter(Boolean))).slice(0, limit)
    : []
);

const readLegacySportsPreferences = (): SportsForYouPreferences => {
  if (typeof window === 'undefined') return DEFAULT_SPORTS_FOR_YOU;
  try {
    const parsed = JSON.parse(window.localStorage.getItem('sports-command-for-you-v1') || '{}');
    const keywords = cleanList(parsed.keywords, 8);
    const leagueIds = cleanList(parsed.leagues, 12);
    return {
      keywords: keywords.length ? keywords : DEFAULT_SPORTS_FOR_YOU.keywords,
      leagueIds: leagueIds.length ? leagueIds : DEFAULT_SPORTS_FOR_YOU.leagueIds,
    };
  } catch {
    return DEFAULT_SPORTS_FOR_YOU;
  }
};

const resolveUpdate = (current: string[], value: StringListUpdate, limit: number) => {
  const next = typeof value === 'function' ? value(current) : value;
  return cleanList(next, limit);
};

export const useForYouStore = create<ForYouState>()(
  persist(
    (set) => ({
      global: DEFAULT_GLOBAL_FOR_YOU,
      sports: readLegacySportsPreferences(),
      setGlobalTopics: (value) => set((state) => ({
        global: { ...state.global, topics: resolveUpdate(state.global.topics, value, 8) },
      })),
      setGlobalRegions: (value) => set((state) => ({
        global: { ...state.global, regions: resolveUpdate(state.global.regions, value, 8) },
      })),
      setGlobalLanguages: (value) => set((state) => ({
        global: { ...state.global, languages: resolveUpdate(state.global.languages, value, 12) },
      })),
      setGlobalKeywords: (value) => set((state) => ({
        global: { ...state.global, keywords: resolveUpdate(state.global.keywords, value, 12) },
      })),
      setSportsKeywords: (value) => set((state) => ({
        sports: { ...state.sports, keywords: resolveUpdate(state.sports.keywords, value, 8) },
      })),
      setSportsLeagueIds: (value) => set((state) => ({
        sports: { ...state.sports, leagueIds: resolveUpdate(state.sports.leagueIds, value, 12) },
      })),
      resetGlobal: () => set({ global: DEFAULT_GLOBAL_FOR_YOU }),
      resetSports: () => set({ sports: DEFAULT_SPORTS_FOR_YOU }),
    }),
    {
      name: 'gods-eye-for-you-v2',
      storage: createJSONStorage(() => createQuotaSafeStorage()),
      partialize: (state) => ({
        global: state.global,
        sports: state.sports,
      }),
      merge: (persisted, current) => {
        try {
          const saved = (persisted || {}) as Partial<ForYouState>;
          return {
            ...current,
            ...saved,
            global: {
              topics: cleanList(saved.global?.topics, 8).length ? cleanList(saved.global?.topics, 8) : DEFAULT_GLOBAL_FOR_YOU.topics,
              regions: cleanList(saved.global?.regions, 8),
              languages: cleanList(saved.global?.languages, 12).length ? cleanList(saved.global?.languages, 12) : DEFAULT_GLOBAL_FOR_YOU.languages,
              keywords: cleanList(saved.global?.keywords, 12),
            },
            sports: {
              keywords: cleanList(saved.sports?.keywords, 8).length ? cleanList(saved.sports?.keywords, 8) : current.sports.keywords,
              leagueIds: cleanList(saved.sports?.leagueIds, 12).length ? cleanList(saved.sports?.leagueIds, 12) : current.sports.leagueIds,
            },
          };
        } catch {
          return current;
        }
      },
    }
  )
);

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useForYouStore);
