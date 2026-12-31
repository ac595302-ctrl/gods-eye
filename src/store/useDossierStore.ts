import { create } from 'zustand';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { persist } from 'zustand/middleware';
import { DossierData } from '../types/intel';
import { createDebouncedQuotaSafeStorage, createQuotaSafeStorage } from './safeStorage';
import { createProjectedJSONStorage } from './projectedJSONStorage';
import { DEFAULT_DOSSIER_MODEL } from '../features/report-studio/compat/runtime/dossierModelOptions';

export type DossierSessionStatus = 'draft' | 'queued' | 'generating' | 'generated';

export interface DossierSession {
  id: string;
  title: string;
  selectedFileIds: string[];
  dossierData: DossierData | undefined;
  targetName: string;
  prompt: string;
  webSearchEnabled: boolean;
  modelRoute: string;
  source?: string;
  status: DossierSessionStatus;
  createdAt: number;
  updatedAt: number;
}

interface DossierStoreState {
  sessions: DossierSession[];
  activeSessionId: string | null;
  selectedFileIds: string[];
  dossierData: DossierData | undefined;
  targetName: string;
  prompt: string;
  webSearchEnabled: boolean;
  modelRoute: string;

  ensureSessionState: () => void;
  createSession: (input?: Partial<DossierSession>, activate?: boolean) => string;
  setActiveSession: (id: string) => void;
  updateSession: (id: string, updates: Partial<DossierSession>) => void;
  removeSession: (id: string) => void;
  setSelectedFileIds: (ids: string[]) => void;
  setDossierData: (data: DossierData | undefined) => void;
  setTargetName: (name: string) => void;
  setPrompt: (prompt: string) => void;
  setWebSearchEnabled: (enabled: boolean) => void;
  setModelRoute: (route: string) => void;
}

const now = () => Date.now();
const MAX_PERSISTED_DOSSIER_SESSIONS = 12;
const MAX_PERSISTED_PROMPT_CHARS = 24_000;
const MAX_PERSISTED_STRING_CHARS = 8_000;
const MAX_PERSISTED_ARRAY_ITEMS = 24;

function clampText(value: string, max = MAX_PERSISTED_STRING_CHARS) {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n\n[...${value.length - max} chars compacted for browser storage...]`;
}

function compactForDossierStorage(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return clampText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_PERSISTED_ARRAY_ITEMS).map((item) => compactForDossierStorage(item, depth + 1));
  }
  if (typeof value !== 'object') return undefined;
  if (depth >= 5) return '[object compacted for browser storage]';

  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (['html', 'rawHtml', 'fullText', 'articleBody', 'systemInstruction', 'taskPrompt'].includes(key)) {
      result[key] = typeof item === 'string' ? clampText(item, 3_000) : '[large field compacted for browser storage]';
      continue;
    }
    result[key] = compactForDossierStorage(item, depth + 1);
  }
  return result;
}

function compactSessionForPersist(session: DossierSession): DossierSession {
  return {
    ...session,
    selectedFileIds: session.selectedFileIds.slice(0, 120),
    prompt: clampText(session.prompt, MAX_PERSISTED_PROMPT_CHARS),
    dossierData: compactForDossierStorage(session.dossierData) as DossierData | undefined,
    title: clampText(session.title, 220),
    targetName: clampText(session.targetName, 220),
    modelRoute: session.modelRoute || DEFAULT_DOSSIER_MODEL,
  };
}

function compactPersistedDossierState(value: unknown) {
  const persisted = value as { state?: Partial<DossierStoreState> };
  const state = persisted?.state;
  if (!state) return value;
  const sessions = (state.sessions || []).slice(-MAX_PERSISTED_DOSSIER_SESSIONS).map(compactSessionForPersist);
  const activeSession = sessions.find((session) => session.id === state.activeSessionId) || sessions.at(-1) || sessions[0];
  return {
    ...persisted,
    state: {
      ...state,
      sessions,
      activeSessionId: activeSession?.id || state.activeSessionId || null,
      selectedFileIds: (activeSession?.selectedFileIds || state.selectedFileIds || []).slice(0, 120),
      dossierData: compactForDossierStorage(activeSession?.dossierData || state.dossierData) as DossierData | undefined,
      targetName: clampText(activeSession?.targetName || state.targetName || '', 220),
      prompt: clampText(activeSession?.prompt || state.prompt || '', MAX_PERSISTED_PROMPT_CHARS),
      webSearchEnabled: activeSession?.webSearchEnabled ?? state.webSearchEnabled ?? true,
      modelRoute: activeSession?.modelRoute || state.modelRoute || DEFAULT_DOSSIER_MODEL,
    },
  };
}

function createDossierStorage() {
  return typeof window === 'undefined'
    ? createQuotaSafeStorage(compactPersistedDossierState)
    : createDebouncedQuotaSafeStorage(compactPersistedDossierState, 400);
}

function makeSession(input: Partial<DossierSession> = {}): DossierSession {
  const timestamp = now();
  const target = input.targetName?.trim();
  return compactSessionForPersist({
    id: input.id || crypto.randomUUID(),
    title: input.title || target || 'Manual Draft',
    selectedFileIds: input.selectedFileIds || [],
    dossierData: input.dossierData,
    targetName: input.targetName || '',
    prompt: input.prompt || '',
    webSearchEnabled: input.webSearchEnabled ?? true,
    modelRoute: input.modelRoute || DEFAULT_DOSSIER_MODEL,
    source: input.source,
    status: input.status || (input.dossierData ? 'generated' : input.prompt ? 'queued' : 'draft'),
    createdAt: input.createdAt || timestamp,
    updatedAt: input.updatedAt || timestamp,
  });
}

const defaultSession = () => makeSession({ title: 'Manual Draft', status: 'draft' });

function activeSessionFrom(state: DossierStoreState) {
  return state.sessions.find((session) => session.id === state.activeSessionId) || state.sessions[0];
}

function legacyFieldsFrom(session: DossierSession) {
  return {
    selectedFileIds: session.selectedFileIds,
    dossierData: session.dossierData,
    targetName: session.targetName,
    prompt: session.prompt,
    webSearchEnabled: session.webSearchEnabled,
    modelRoute: session.modelRoute || DEFAULT_DOSSIER_MODEL,
  };
}

function patchActiveSession(state: DossierStoreState, updates: Partial<DossierSession>) {
  const sessions = state.sessions.length ? state.sessions : [defaultSession()];
  const activeId = state.activeSessionId && sessions.some((session) => session.id === state.activeSessionId)
    ? state.activeSessionId
    : sessions[0].id;
  let updatedActive = sessions.find((session) => session.id === activeId) || sessions[0];
  const patchedSessions = sessions.map((session) => {
    if (session.id !== activeId) return session;
    updatedActive = compactSessionForPersist({
      ...session,
      ...updates,
      title: updates.title || updates.targetName || session.title,
      status: updates.status || (updates.dossierData ? 'generated' : session.status),
      updatedAt: now(),
    });
    return updatedActive;
  });

  return {
    sessions: patchedSessions,
    activeSessionId: activeId,
    ...legacyFieldsFrom(updatedActive),
  };
}

export const useDossierStore = create<DossierStoreState>()(
  persist(
    (set) => {
      const initialSession = defaultSession();
      return {
      sessions: [initialSession],
      activeSessionId: initialSession.id,
      selectedFileIds: [],
      dossierData: undefined,
      targetName: '',
      prompt: '',
      webSearchEnabled: true,
      modelRoute: DEFAULT_DOSSIER_MODEL,

      ensureSessionState: () => set((state) => {
        let sessions = state.sessions?.length ? state.sessions : [defaultSession()];
        const hasLegacyContent = Boolean(
          state.targetName ||
          state.prompt ||
          state.dossierData ||
          state.selectedFileIds?.length
        );
        const activeId = state.activeSessionId && sessions.some((session) => session.id === state.activeSessionId)
          ? state.activeSessionId
          : sessions[0].id;
        const active = sessions.find((session) => session.id === activeId) || sessions[0];
        const activeIsEmpty = !active.targetName && !active.prompt && !active.dossierData && active.selectedFileIds.length === 0;

        if (hasLegacyContent && activeIsEmpty) {
          sessions = sessions.map((session) => session.id === activeId
            ? compactSessionForPersist({
              ...session,
              selectedFileIds: state.selectedFileIds || [],
              dossierData: state.dossierData,
              targetName: state.targetName || '',
              prompt: state.prompt || '',
              webSearchEnabled: state.webSearchEnabled,
              modelRoute: state.modelRoute || DEFAULT_DOSSIER_MODEL,
              title: state.targetName || state.dossierData?.profile?.name || session.title,
              status: state.dossierData ? 'generated' : state.prompt ? 'queued' : 'draft',
              updatedAt: now(),
            })
            : session);
        }

        sessions = sessions.slice(-MAX_PERSISTED_DOSSIER_SESSIONS).map(compactSessionForPersist);
        const nextActive = sessions.find((session) => session.id === activeId) || sessions[0];
        return {
          sessions,
          activeSessionId: activeId,
          ...legacyFieldsFrom(nextActive),
        };
      }),

      createSession: (input = {}, activate = true) => {
        const session = makeSession(input);
        set((state) => {
          const sessions = [...(state.sessions?.length ? state.sessions : [defaultSession()]), session]
            .slice(-MAX_PERSISTED_DOSSIER_SESSIONS)
            .map(compactSessionForPersist);
          if (!activate) return { sessions };
          return {
            sessions,
            activeSessionId: session.id,
            ...legacyFieldsFrom(session),
          };
        });
        return session.id;
      },

      setActiveSession: (id) => set((state) => {
        const session = state.sessions.find((item) => item.id === id);
        if (!session) return state;
        return {
          activeSessionId: id,
          ...legacyFieldsFrom(session),
        };
      }),

      updateSession: (id, updates) => set((state) => {
        let nextActive: DossierSession | undefined;
        const sessions = state.sessions.map((session) => {
          if (session.id !== id) return session;
          const patched = compactSessionForPersist({
            ...session,
            ...updates,
            title: updates.title || updates.targetName || session.title,
            status: updates.status || (updates.dossierData ? 'generated' : session.status),
            updatedAt: now(),
          });
          if (id === state.activeSessionId) nextActive = patched;
          return patched;
        });
        return nextActive
          ? { sessions, ...legacyFieldsFrom(nextActive) }
          : { sessions };
      }),

      removeSession: (id) => set((state) => {
        let sessions = state.sessions.filter((session) => session.id !== id);
        if (sessions.length === 0) sessions = [defaultSession()];
        const activeId = state.activeSessionId === id ? sessions[0].id : (state.activeSessionId || sessions[0].id);
        const active = sessions.find((session) => session.id === activeId) || sessions[0];
        return {
          sessions,
          activeSessionId: active.id,
          ...legacyFieldsFrom(active),
        };
      }),

      setSelectedFileIds: (ids) => set((state) => patchActiveSession(state, { selectedFileIds: ids })),
      setDossierData: (data) => set((state) => patchActiveSession(state, { dossierData: data, status: data ? 'generated' : 'draft' })),
      setTargetName: (name) => set((state) => patchActiveSession(state, { targetName: name, title: name || activeSessionFrom(state)?.title })),
      setPrompt: (prompt) => set((state) => patchActiveSession(state, { prompt, status: prompt ? 'queued' : 'draft' })),
      setWebSearchEnabled: (enabled) => set((state) => patchActiveSession(state, { webSearchEnabled: enabled })),
      setModelRoute: (route) => set((state) => patchActiveSession(state, { modelRoute: route || DEFAULT_DOSSIER_MODEL })),
    };
    },
    {
      name: 'dossier-builder-store',
      version: 2,
      storage: createProjectedJSONStorage(() => createDossierStorage()),
      partialize: (state) => {
        const sessions = (state.sessions?.length ? state.sessions : [defaultSession()])
          .slice(-MAX_PERSISTED_DOSSIER_SESSIONS)
          .map(compactSessionForPersist);
        const active = sessions.find((session) => session.id === state.activeSessionId) || sessions.at(-1) || sessions[0];
        return {
          sessions,
          activeSessionId: active?.id || null,
          selectedFileIds: active?.selectedFileIds || [],
          dossierData: active?.dossierData,
          targetName: active?.targetName || '',
          prompt: active?.prompt || '',
          webSearchEnabled: active?.webSearchEnabled ?? true,
          modelRoute: active?.modelRoute || DEFAULT_DOSSIER_MODEL,
        };
      },
      migrate: (persistedState: unknown) => {
        const state = persistedState as Partial<DossierStoreState>;
        if (state.sessions?.length) {
          const sessions = state.sessions.slice(-MAX_PERSISTED_DOSSIER_SESSIONS).map(compactSessionForPersist);
          const active = sessions.find((session) => session.id === state.activeSessionId) || sessions.at(-1) || sessions[0];
          return {
            ...state,
            sessions,
            activeSessionId: active?.id || state.activeSessionId || null,
            ...(active ? legacyFieldsFrom(active) : {}),
          };
        }
        const migratedSession = makeSession({
          title: state.targetName || state.dossierData?.profile?.name || 'Manual Draft',
          selectedFileIds: state.selectedFileIds || [],
          dossierData: state.dossierData,
          targetName: state.targetName || '',
          prompt: state.prompt || '',
          webSearchEnabled: state.webSearchEnabled ?? true,
          modelRoute: state.modelRoute || DEFAULT_DOSSIER_MODEL,
          status: state.dossierData ? 'generated' : state.prompt ? 'queued' : 'draft',
        });
        return {
          ...state,
          sessions: [migratedSession],
          activeSessionId: migratedSession.id,
          ...legacyFieldsFrom(migratedSession),
        };
      },
    }
  )
);

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useDossierStore, ['activeSessionId', 'selectedFileIds']);
