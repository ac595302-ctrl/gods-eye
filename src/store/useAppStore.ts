import {retireDeskTraceDestination} from '../shared/deskTraceWindowKeys';
import type {AppMemoryContract,AppMemoryOptions} from '../platform/memory/adapter/appDataAdapter';
import {findAppDataRecord} from '../platform/memory/adapter/appDataRecordMatch';
// The Memory adapter loads on the first save, not with the app shell (it is about 15 KB the shell does not need at start).
const writeAppMemoryItem=(...args:Parameters<typeof import('../platform/memory/adapter/appDataAdapter').writeAppMemoryItem>)=>
  import('../platform/memory/adapter/appDataAdapter').then(adapter=>adapter.writeAppMemoryItem(...args));
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { create } from 'zustand';
import {confirmWindowClose,prepareFeatureHostTransition} from '../platform/windowLeaveGuard';
import {askBeforeStopping} from '../platform/sessions/runningWork';
import {isScreenKept} from '../platform/sessions/keptScreens';
import { fitWindowToViewport, openingArea } from '../platform/windowGeometry';
import { persist } from 'zustand/middleware';
import { isSingletonWindowAppId } from '../constants/windowLifecycle';
import { normalizeWindowAppId } from '../constants/windowAppIds';
import { createDebouncedQuotaSafeStorage } from './safeStorage';
import {isEchoMemoContent} from '../shared/echoMemoLifecycle';
import { createProjectedJSONStorage } from './projectedJSONStorage';
import { analyticsPersistenceValue } from '../shared/analyticsReportShape';
import { normalizeProviderSelection } from '../platform/ai/runtime/providerSelection';
import { currentWindowTitle } from '../platform/featureCompatibility';
import {
  MAX_ACTIVE_APP_DATA_ITEMS_PER_NAMESPACE,
  appDataStorageBytes,
  planAppDataAdmission,
  planAppDataArchive,
  type AppDataAdmissionReceipt,
  type ArchivedAppDataRecord,
} from './appDataRetention';

export interface AppData {
  id: string;
  type: string;
  content: any;
  timestamp: number;
  scope?: string;
  /** Typed Memory contract (record type, labels, sensitivity, policy) replayed on restore. */
  memoryContract?: AppMemoryContract;
}

export type ArchivedAppData = AppData & Pick<ArchivedAppDataRecord, 'archivedAt' | 'archiveReason'>;

export interface AppSettings {
  cloudPower: string;
  temperature: number;
  uiDensity: string;
  autoSave: string;
  theme: string;
  animations: boolean;
  autoLock: number; // minutes
  dataEncryption: boolean;
  geminiModel: string;
  openrouterModel?: string;
  groqModel?: string;
  semanticMemory?: boolean;
  publicEntityEnrichment?: boolean;
  showNativeReasoning?: boolean;
  readerAnalysis?: import('../shared/readerAnalysis').ReaderAnalysisPreferences;
  aiProvider: 'gemini' | 'groq' | 'openrouter' | 'unconfigured';
}

export interface WindowState {
  id: string;
  type: string;
  title: string;
  isMinimized: boolean;
  isMaximized: boolean;
  position: { x: number; y: number };
  size: { width: number | string; height: number | string };
  zIndex: number;
  data?: any;
  snapPosition?: 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'maximize' | null;
  previousState?: { snapPosition?: WindowState['snapPosition']; position: { x: number; y: number }; size: { width: number | string; height: number | string } };
  /** Shown in its own OS window (src/platform/windows/popOut.ts); its place here is kept for Back to app. */
  detached?: boolean;
}

export interface Shortcut {
  id: string;
  name: string;
  path: string;
  icon: string;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface Persona {
  id: string;
  name: string;
  description: string;
  systemInstruction: string;
}

export interface LegacyAssistantBlackboardState {
  known: string[];
  inferred: string[];
  toBeProven: string[];
}

export interface MemoryProtocol {
  id: string;
  rule: string;
  context: string;
}

interface AppStore {
  storage: Record<string, AppData[]>;
  archivedStorage: Record<string, ArchivedAppData[]>;
  lastAppDataAdmission: AppDataAdmissionReceipt | null;
  settings: AppSettings;
  
  privacyBlur: boolean;
  togglePrivacyBlur: () => void;
  
  shortcuts: Shortcut[];
  addShortcut: (shortcut: Omit<Shortcut, 'id'>) => void;
  removeShortcut: (id: string) => void;
  updateShortcut: (id: string, updates: Partial<Shortcut>) => void;
  
  windows: WindowState[];
  activeWindowId: string | null;
  nextZIndex: number;

  customLogo: string | null;
  setCustomLogo: (logo: string | null) => void;

  addAppData: (
    feature: string,
    data: Omit<AppData, 'id' | 'timestamp'> & { id?: string; scope?: string },
    options?: AppMemoryOptions,
  ) => AppDataAdmissionReceipt;
  removeAppData: (feature: string, id: string) => void;
  updateAppData: (feature: string, id: string, updates: Partial<AppData>) => AppDataAdmissionReceipt;
  archiveAppData: (feature: string, id: string) => AppDataAdmissionReceipt;
  restoreArchivedAppData: (feature: string, id: string) => AppDataAdmissionReceipt;
  removeArchivedAppData: (feature: string, id: string) => void;
  updateSettings: (newSettings: Partial<AppSettings>) => void;
  
  openWindow: (type: string, title: string, data?: any, defaultSize?: { width: number, height: number }) => string | undefined;
  closeWindow: (id: string) => void;
  minimizeWindow: (id: string) => void;
  maximizeWindow: (id: string) => void;
  restoreWindow: (id: string, mode?: 'previous-size') => void;
  updateWindow: (id: string, updates: Partial<WindowState>) => void;
  focusWindow: (id: string) => void;
}

/** The window in front once this one is gone: it becomes the active one. */
const frontWindowId = (windows: readonly WindowState[], gone: string) =>
  windows.filter(window => window.id !== gone && !window.isMinimized).sort((a, b) => b.zIndex - a.zIndex)[0]?.id ?? null;

/** Everything a launch of External Apps can ask for (features/external-apps/runtime/hub.ts, externalAppsPlace). */
const EXTERNAL_APPS_PLACE = ['tab', 'connect', 'chat', 'mail', 'provider'] as const;
const MAX_PERSISTED_STRING_LENGTH = 60_000;
const MAX_PERSISTED_ARRAY_LENGTH = 80;
const MEDIA_DATA_URL_PATTERN = /^data:(image|audio|video)\//i;

function compactPersistedValue(value: any, depth = 0, arrayLimit = MAX_PERSISTED_ARRAY_LENGTH): any {
  const analytics = analyticsPersistenceValue(value);
  if (analytics !== undefined) return analytics;
  if (typeof value === 'string') {
    if (MEDIA_DATA_URL_PATTERN.test(value) && value.length > 4096) {
      return '[MEDIA_DATA_OMITTED_FOR_APP_PERFORMANCE]';
    }
    if (value.length <= MAX_PERSISTED_STRING_LENGTH) return value;
    return `${value.slice(0, MAX_PERSISTED_STRING_LENGTH)}\n\n[TRUNCATED_FOR_APP_PERFORMANCE]`;
  }

  if (!value || typeof value !== 'object') return value;
  if (depth >= 5) return Array.isArray(value) ? [] : '[COMPACTED_OBJECT]';

  if (Array.isArray(value)) {
    return value.slice(-arrayLimit).map((item) => compactPersistedValue(item, depth + 1));
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => {
      const lowered = key.toLowerCase();
      if (
        typeof nested === 'string' &&
        (lowered.includes('html') || lowered.includes('raw') || lowered.includes('transcript') || lowered.includes('content'))
      ) {
        return [key, compactPersistedValue(nested, depth + 1)];
      }
      return [key, compactPersistedValue(nested, depth + 1)];
    })
  );
}

/** A pending Neural Map import keeps every candidate until it is staged for review
 * (F-098): the 80-item array bound cut a reloaded packet before the drain saw it.
 * Each candidate is still compacted; the producing artifact remains the record. */
function compactImportPacket(content: any) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return compactPersistedValue(content);
  return Object.fromEntries(Object.entries(content).map(([key, nested]) => [key,
    Array.isArray(nested) && (key === 'entities' || key === 'connections') ? nested.map((item) => compactPersistedValue(item, 1)) : compactPersistedValue(nested, 1)]));
}

/** Saved memo content already has the 1 MiB admission bound. Its recovery
 * copy must preserve findings, checked passages and source references. */
function compactAppDataContent(item:AppData){
 if(isEchoMemoContent(item.content)&&new TextEncoder().encode(JSON.stringify(item)).byteLength<=1024*1024)return item.content;
 return item.type==='graph_import_candidates'?compactImportPacket(item.content):compactPersistedValue(item.content);
}
function compactStorageForPersistence(storage: Record<string, AppData[]>) {
  return Object.fromEntries(
    Object.entries(storage).map(([feature, items]) => [
      feature,
      items.slice(-MAX_ACTIVE_APP_DATA_ITEMS_PER_NAMESPACE).map((item) => ({
        ...item,
        content: compactAppDataContent(item),
      })),
    ])
  );
}

function compactArchiveForPersistence(storage: Record<string, ArchivedAppData[]>) {
  return Object.fromEntries(
    Object.entries(storage).map(([feature, items]) => [
      feature,
      items.map((item) => ({ ...item, content: compactAppDataContent(item) })),
    ]),
  );
}

type LegacyPersistedSettings = Partial<AppSettings> & {
  groqApiKey?: unknown;
  openRouterApiKey?: unknown;
};

function sanitizePersistedSettings(settings: LegacyPersistedSettings): Partial<AppSettings> & Pick<AppSettings, 'aiProvider'> {
  const {
    groqApiKey: _legacyGroqKey,
    openRouterApiKey: _legacyOpenRouterKey,
    ...safeSettings
  } = settings;
  return {
    ...Object.fromEntries(Object.entries(safeSettings).filter(([key])=>['cloudPower','temperature','uiDensity','autoSave','theme','animations','autoLock','dataEncryption','geminiModel','openrouterModel','groqModel','semanticMemory','publicEntityEnrichment','showNativeReasoning','readerAnalysis','aiProvider'].includes(key))),
    aiProvider: normalizeProviderSelection(safeSettings.aiProvider),
  };
}

function compactPersistedAppStore(value: unknown) {
  if (!value || typeof value !== 'object') return value;
  const persisted = value as { state?: Partial<AppStore> };
  if (!persisted.state) return value;

  return {
    ...persisted,
    state: {
      ...persisted.state,
      settings: sanitizePersistedSettings((persisted.state.settings || {}) as LegacyPersistedSettings),
      storage: compactStorageForPersistence(persisted.state.storage || {}),
      archivedStorage: compactArchiveForPersistence(persisted.state.archivedStorage || {}),
      windows: [],
      activeWindowId: null,
    },
  };
}

// Window geometry, focus and privacy UI updates must not walk the
// entire app-data tree. Store actions replace each durable input immutably.
export function createAppStorePersistedProjection() {
  let previous: Pick<AppStore, 'settings' | 'shortcuts' | 'storage' | 'archivedStorage'> | undefined;
  let projected: {
    settings: ReturnType<typeof sanitizePersistedSettings>;
    shortcuts: Shortcut[];
    storage: ReturnType<typeof compactStorageForPersistence>;
    archivedStorage: ReturnType<typeof compactArchiveForPersistence>;
  } | undefined;
  return (state: Pick<AppStore, 'settings' | 'shortcuts' | 'storage' | 'archivedStorage'>) => {
    if (projected && previous?.settings === state.settings
      && previous.shortcuts === state.shortcuts && previous.storage === state.storage
      && previous.archivedStorage === state.archivedStorage) return projected;
    const next = {
      settings: previous?.settings === state.settings && projected ? projected.settings : sanitizePersistedSettings(state.settings),
      shortcuts: state.shortcuts,
      storage: previous?.storage === state.storage && projected ? projected.storage : Object.fromEntries(
        Object.entries(state.storage).map(([feature, items]) => [
          feature,
          projected && previous?.storage[feature] === items && Object.hasOwn(projected.storage, feature)
            ? projected.storage[feature]
            : compactStorageForPersistence({ [feature]: items })[feature],
        ]),
      ),
      archivedStorage: previous?.archivedStorage === state.archivedStorage && projected ? projected.archivedStorage : Object.fromEntries(
        Object.entries(state.archivedStorage).map(([feature, items]) => [
          feature,
          projected && previous?.archivedStorage[feature] === items && Object.hasOwn(projected.archivedStorage, feature)
            ? projected.archivedStorage[feature]
            : compactArchiveForPersistence({ [feature]: items })[feature],
        ]),
      ),
    };
    previous = { settings: state.settings, shortcuts: state.shortcuts, storage: state.storage, archivedStorage: state.archivedStorage };
    projected = next;
    return next;
  };
}

function shouldUseGmailReader(type: string, data: any) {
  if (type !== 'reader') return false;
  return Boolean(
    data?.sourceType === 'email' ||
    data?.metadata?.sourceType === 'email' ||
    data?.article?.siteName === 'Gmail' ||
    data?.siteName === 'Gmail' ||
    data?.gmailMessageId ||
    data?.metadata?.gmailMessageId
  );
}

const projectAppStoreForPersistence = createAppStorePersistedProjection();
const appStoreBacking=createDebouncedQuotaSafeStorage(compactPersistedAppStore,500);

/** Explicit recovery boundary for a compatibility file move. Get the bytes
 * from backing localStorage, never from the pending serializer. */
export function durableAppFileBuckets(flush=true): Pick<AppStore,'storage'|'archivedStorage'>|null{
 if(typeof window==='undefined')return null;
 try{
  if(flush)appStoreBacking.flushPending('app-store');
  const parsed=JSON.parse(window.localStorage.getItem('app-store')||'null')?.state;
  if(!parsed||!parsed.storage||typeof parsed.storage!=='object')return null;
  return {storage:parsed.storage,archivedStorage:parsed.archivedStorage||{}};
 }catch{return null;}
}

export const useAppStore = create<AppStore>()(
  persist(
    (set, get) => ({
      storage: {},
      archivedStorage: {},
      lastAppDataAdmission: null,
      settings: {
        cloudPower: 'Standard (Balanced)',
        temperature: 0.7,
        uiDensity: 'Comfortable',
        autoSave: '5 Minutes',
        theme: 'Dark',
        animations: true,
        autoLock: 15,
        dataEncryption: true,
        geminiModel: 'gemini-3.5-flash',
        semanticMemory: false,
        publicEntityEnrichment: false,
        showNativeReasoning: true,
        aiProvider: 'gemini',
      },
      
      privacyBlur: false,
      togglePrivacyBlur: () => set((state) => ({ privacyBlur: !state.privacyBlur })),
  
      shortcuts: [
        { id: '1', name: 'Neural Map', path: '/dashboard/neural-map', icon: 'Map' },
        { id: '2', name: 'Intel Search', path: '/dashboard/intel-search', icon: 'Search' },
        { id: '3', name: 'Global Feed', path: '/dashboard/global-feed', icon: 'Newspaper' },
        { id: '4', name: 'Notepad', path: '/dashboard/notepad', icon: 'NotebookPen' },
        { id: '5', name: 'Recycle Bin', path: '/dashboard/recycle-bin', icon: 'Trash2' },
      ],
      addShortcut: (shortcut) => set((state) => {
        if (state.shortcuts.length >= 8) return state;
        return { shortcuts: [...state.shortcuts, { ...shortcut, id: crypto.randomUUID() }] };
      }),
  removeShortcut: (id) => set((state) => ({
    shortcuts: state.shortcuts.filter(s => s.id !== id)
  })),
  updateShortcut: (id, updates) => set((state) => ({
    shortcuts: state.shortcuts.map(s => s.id === id ? { ...s, ...updates } : s)
  })),

  customLogo: null,
  setCustomLogo: (logo) => set({ customLogo: logo }),
  
  windows: [],
  activeWindowId: null,
  nextZIndex: 100,

  addAppData: (feature, data, options) => {
    const incomingId=typeof data.id==='string'?data.id:'';
    const currentMatch=findAppDataRecord(get().storage[feature]||[],data);
    const memoryContract = options?.memory ? { ...options.memory } : data.memoryContract;
    const item = {
      ...data,
      ...(memoryContract ? { memoryContract } : {}),
      id: currentMatch?.id || incomingId || crypto.randomUUID(),
      timestamp: Date.now(),
    };
    const plan = planAppDataAdmission({
      storage: get().storage,
      archive: get().archivedStorage,
      feature,
      item,
      now: item.timestamp,
      status: currentMatch ? 'updated' : 'created',
    });
    set({ storage: plan.storage, archivedStorage: plan.archive as Record<string, ArchivedAppData[]>, lastAppDataAdmission: plan.receipt });
    if (plan.receipt.status === 'rejected') return plan.receipt;
    // Content over the inline bound is retained as a referenced original (F-075).
    void writeAppMemoryItem(feature,item,options).then(async(result:any)=>{
      // Saved means committed (owner, 20 Nov): staging alone never reports success.
      if(!options?.onDelivered)return;
      if(result?.status==='working-state'&&typeof result.reason==='string'&&result.reason.startsWith('Saving to Memory is off'))return options.onDelivered(new Error(result.reason));
      if(result?.status==='not-retained')return options.onDelivered(new Error('This save could not be staged for Memory. Your local copy is kept.'));
      const sourceId=typeof result?.sourceId==='string'?result.sourceId:'';
      if(!sourceId||(result.status!=='stored-pending'&&result.status!=='session-pending'))return options.onDelivered(null);
      const {waitForMemoryDelivery}=await import('../features/unified-memory/runtime/memoryDeliveryState');
      const state=await waitForMemoryDelivery(sourceId);
      options.onDelivered(state.phase==='committed'||state.phase==='superseded'?null:new Error(state.reason||'Memory did not accept this save. Your local copy is kept.'));
    }).catch(error=>{console.warn('Canonical app-data capture failed or is pending recovery; local copy preserved.',{feature,id:item.id,error});options?.onDelivered?.(error instanceof Error?error:new Error(String(error)));});
    // Active UI-cache bounds never withdraw retained canonical research.
    // Canonical source eligibility is owned by explicit Memory actions, not UI-cache cleanup.
    return plan.receipt;
  },
    
  removeAppData: (feature, id) => {
    // This removes a compatibility/exported copy. Canonical source withdrawal
    // is an explicit Memory action, never a consequence of UI-cache cleanup.
    set((state) => ({
      storage: {
        ...state.storage,
        [feature]: (state.storage[feature] || []).filter((item) => item.id !== id),
      },
    }));
  },
    
  updateAppData: (feature, id, updates) => {
    const current = (get().storage[feature] || []).find((item) => item.id === id);
    if (!current) {
      const receipt: AppDataAdmissionReceipt = {
        status: 'rejected', feature, itemId: id, itemBytes: 0,
        activeBytes: appDataStorageBytes(get().storage), archivedBytes: appDataStorageBytes(get().archivedStorage),
        archived: [], reason: 'not-found',
      };
      set({ lastAppDataAdmission: receipt });
      return receipt;
    }
    const { timestamp: _timestamp, ...nextData } = { ...current, ...updates, id };
    return get().addAppData(feature, nextData, { projectToWorldMemory: true });
  },

  archiveAppData: (feature, id) => {
    const plan = planAppDataArchive({ storage: get().storage, archive: get().archivedStorage, feature, itemId: id, now: Date.now() });
    set({ storage: plan.storage, archivedStorage: plan.archive as Record<string, ArchivedAppData[]>, lastAppDataAdmission: plan.receipt });
    return plan.receipt;
  },

  restoreArchivedAppData: (feature, id) => {
    const archived = (get().archivedStorage[feature] || []).find((item) => item.id === id);
    if (!archived) {
      const receipt: AppDataAdmissionReceipt = {
        status: 'rejected', feature, itemId: id, itemBytes: 0,
        activeBytes: appDataStorageBytes(get().storage), archivedBytes: appDataStorageBytes(get().archivedStorage),
        archived: [], reason: 'not-found',
      };
      set({ lastAppDataAdmission: receipt });
      return receipt;
    }
    const archiveWithoutItem = {
      ...get().archivedStorage,
      [feature]: get().archivedStorage[feature].filter((item) => item.id !== id),
    };
    const { archivedAt: _archivedAt, archiveReason: _archiveReason, ...item } = archived;
    const plan = planAppDataAdmission({ storage: get().storage, archive: archiveWithoutItem, feature, item: { ...item, timestamp: Date.now() }, now: Date.now(), status: 'restored' });
    set({ storage: plan.storage, archivedStorage: plan.archive as Record<string, ArchivedAppData[]>, lastAppDataAdmission: plan.receipt });
    if(plan.receipt.status!=='rejected'){
      void writeAppMemoryItem(feature,{...item,timestamp:Date.now()}).catch(error=>console.warn('Canonical app-data restore needs recovery; local copy preserved.',{feature,id,error}));
    }
    return plan.receipt;
  },

  removeArchivedAppData: (feature, id) => set((state) => ({
    archivedStorage: { ...state.archivedStorage, [feature]: (state.archivedStorage[feature] || []).filter((item) => item.id !== id) },
  })),
    
  updateSettings: (newSettings) =>
    set((state) => ({
      settings: { ...state.settings, ...newSettings },
    })),

  openWindow: (type, title, data, defaultSize = { width: 800, height: 600 }) => {
    const { windows, activeWindowId, nextZIndex } = get();
    const resolvedType = shouldUseGmailReader(type, data) ? 'gmail-reader' : normalizeWindowAppId(type);
    const resolvedTitle = currentWindowTitle(resolvedType, title);
    const activeWindow = windows.find((window) => window.id === activeWindowId);
    const enrichedData = {
      ...(data || {}),
      returnTo: data?.returnTo || (activeWindow ? {
        appType: activeWindow.type,
        windowId: activeWindow.id,
        title: activeWindow.title,
      } : undefined),
    };
    
    const existing = windows.find((w) => w.type === resolvedType && isSingletonWindowAppId(resolvedType));
    if (existing) {
      const nextData = { ...(existing.data || {}), ...enrichedData };
      // A later feature handoff supersedes the launcher navigation command.
      if (data && !data.sessionLaunch && Object.keys(data).some(key => key !== 'returnTo')) delete nextData.sessionLaunch;
      if(resolvedType==='analytics'){
        if((data?.analyticsOutput||data?.artifactContext||data?.sourceId)&&!Object.prototype.hasOwnProperty.call(data,'evidenceNavigation'))delete nextData.evidenceNavigation;
        if(Object.prototype.hasOwnProperty.call(data||{},"analyticsOutput")){delete nextData.artifactContext;for(const key of ['sourceId','unitId','quote','expectedSourceRevision'])delete nextData[key];}
        else if(data?.artifactContext){delete nextData.analyticsOutput;for(const key of ['sourceId','unitId','quote','expectedSourceRevision'])delete nextData[key];}
        else {delete nextData.analyticsOutput;delete nextData.artifactContext;}
        // A live dataset and an Analytics source are different launches: the newer one replaces the other.
        // A dataset's section (a Sheet's Use in) belongs to the launch that names it: a later launch without one opens Rows.
        if(data?.datasetId){for(const key of ['sourceId','unitId','quote','expectedSourceRevision'])delete nextData[key];if(!Object.prototype.hasOwnProperty.call(data,'datasetTab'))delete nextData.datasetTab;}
        else if(data?.analyticsOutput||data?.artifactContext||data?.sourceId){delete nextData.datasetId;delete nextData.datasetOpen;delete nextData.datasetTab;}
      }
      if(resolvedType==='intel-search'||resolvedType==='report-studio'){
        if(data?.graphTicket!==undefined||data?.graphConsumer!==undefined){
          // A malformed graph launch must never fall through to the previous draft.
          for(const key of Object.keys(nextData))if(!['graphConsumer','graphTicket','returnTo'].includes(key))delete nextData[key];
          if(!Object.prototype.hasOwnProperty.call(data,'graphTicket'))delete nextData.graphTicket;
          if(!Object.prototype.hasOwnProperty.call(data,'graphConsumer'))delete nextData.graphConsumer;
        }else if(Object.keys(data||{}).some(key=>key!=='returnTo')){
          delete nextData.graphTicket;delete nextData.graphConsumer;
        }
      }
      if(resolvedType==='world-map'||resolvedType==='neural-map'){
        if(data?.graphTicket!==undefined){
          for(const key of Object.keys(nextData))if(!['graphTicket','returnTo'].includes(key))delete nextData[key];
        }else if(Object.keys(data||{}).some(key=>key!=='returnTo'))delete nextData.graphTicket;
      }
      if(resolvedType==='world-map'){
        if(typeof data?.buildingTicket==='string'&&data.graphTicket===undefined){
          for(const key of Object.keys(nextData))if(key!=='buildingTicket')delete nextData[key];
        }else if(Object.keys(data||{}).some(key=>key!=='returnTo'))delete nextData.buildingTicket;
      }
      if(resolvedType==='world-map'&&data?.graphTicket===undefined&&data?.buildingTicket===undefined){
        const previous=existing.data?.memoryLayer;
        const transient=previous?.id==='handoff-memory-layer'&&typeof previous?.from?.scope==='string'&&previous.from.scope.startsWith('universal-handoff:');
        const incomingLayer=Object.prototype.hasOwnProperty.call(data||{},'memoryLayer');
        if(incomingLayer)delete nextData.memoryLayerSelection;
        else if(transient){
          const oldSelection=existing.data?.memoryLayerSelection??existing.data?.returnTo?.canonicalSelection;
          const newSelection=data?.returnTo?.canonicalSelection;
          const sameSelection=Array.isArray(oldSelection)&&Array.isArray(newSelection)&&oldSelection.length>0&&oldSelection.length===newSelection.length&&oldSelection.length<=60&&
            oldSelection.every((old:any)=>typeof old?.objectId==='string'&&typeof old?.revision==='number'&&newSelection.some((item:any)=>item?.objectId===old.objectId&&item?.revision===old.revision));
          const newScope=['evidenceNavigation','table','scene','situationStart'].some(key=>Object.prototype.hasOwnProperty.call(data||{},key));
          if(newScope&&!sameSelection){delete nextData.memoryLayer;delete nextData.memoryLayerSelection;if(!data?.evidenceNavigation)delete nextData.evidenceNavigation;}
          else if(Array.isArray(oldSelection))nextData.memoryLayerSelection=sameSelection?newSelection:oldSelection;
        }
      }
      // A place in External Apps is one whole request: what an earlier one asked for (a chat, a mail, the steps to connect)
      // does not stay, and the same place asked for twice opens twice.
      if (resolvedType === 'flash-wire' && EXTERNAL_APPS_PLACE.some(key => data?.[key] !== undefined)) {
        for (const key of EXTERNAL_APPS_PLACE) if (!Object.prototype.hasOwnProperty.call(data, key)) delete nextData[key];
        if (!Number.isFinite(data?.sequence)) nextData.sequence = Date.now();
      }
      if (resolvedType === 'neural-map') {
        const destinations=['initialEntityId','entityId','initialObjectIds','initialWorkspaceId','nodeConstruct','memoryTab','layerEdit','buildPicture','initialBuildRefinePrompt','editorTicket'];
        if(data?.tacticalLayout!=='map'){
          delete nextData.tacticalLayout;
          // A focus-only request preserves the open view. A new destination
          // must never inherit a different root list, construct or editor action.
          if(destinations.some(key=>data?.[key]!==undefined)){
            for(const key of [...destinations,'initialIncludeNeighbours','initialEntityLabel','initialNodeLimit',
              'enrichmentRevisionIds','inspectEdit','editorTicket','query']){
              if(!Object.prototype.hasOwnProperty.call(data,key))delete nextData[key];
            }
          }
        }
        retireDeskTraceDestination(existing.data||{},data,nextData,[...destinations,'graphTicket','evidenceNavigation','canonicalSelection','sessionLaunch','query']);
      }
      get().updateWindow(existing.id, { title: resolvedTitle, data: nextData });
      get().focusWindow(existing.id);
      return existing.id;
    }

    if(!prepareFeatureHostTransition(resolvedType))return;
    // Opening the routed feature in a window starts it again there (Global Feed moves whole). A screen kept out of sight
    // with running work counts as shown: the window takes its place, so the work there stops (asked first).
    const shownOnRoute=resolvedType!=='global-feed'&&(globalThis.location?.pathname===(resolvedType==='dashboard'?'/dashboard':`/dashboard/${resolvedType}`)||isScreenKept(resolvedType));
    if(shownOnRoute&&!askBeforeStopping({kind:'route',feature:resolvedType},`Opening ${resolvedTitle} in a window`,()=>{get().openWindow(type,title,data,defaultSize);}))return;
    const id = crypto.randomUUID();
    const area = openingArea();
    const geometry = fitWindowToViewport({ size: defaultSize, position: {
      x: area.width / 2 - defaultSize.width / 2 + windows.length * 20,
      y: area.height / 2 - defaultSize.height / 2 + windows.length * 20,
    } }, area);
    const newWindow: WindowState = {
      id,
      type: resolvedType,
      title: resolvedTitle,
      isMinimized: false,
      isMaximized: false,
      position: geometry.position,
      size: geometry.size,
      zIndex: nextZIndex,
      data: enrichedData,
    };

    set({
      windows: [...windows, newWindow],
      activeWindowId: id,
      nextZIndex: nextZIndex + 1,
    });
    return id;
  },

  closeWindow: (id) => {
    const current = get().windows.find(window => window.id === id);
    if (current && !prepareFeatureHostTransition(current.type)) return;
    if (current && !askBeforeStopping({ kind: 'window', windowId: id }, `Closing ${current.title || 'the window'}`, () => get().closeWindow(id))) return;
    if (!confirmWindowClose(id)) return;
    set(state => ({
      windows: state.windows.filter(window => window.id !== id),
      activeWindowId: state.activeWindowId === id ? frontWindowId(state.windows, id) : state.activeWindowId,
    }));
  },

  minimizeWindow: (id) => set((state) => ({
    windows: state.windows.map(w => w.id === id ? { ...w, isMinimized: true } : w),
    activeWindowId: state.activeWindowId === id ? frontWindowId(state.windows, id) : state.activeWindowId
  })),

  maximizeWindow: (id) => set((state) => {
    const w = state.windows.find(w => w.id === id);
    if (!w) return state;
    return {
      windows: state.windows.map(w => w.id === id ? { 
        ...w, 
        isMaximized: true, 
        isMinimized: false,
        zIndex: state.nextZIndex,
        previousState: w.isMaximized ? w.previousState : { position: w.position, size: w.size, snapPosition: w.snapPosition },
        position: { x: 0, y: 0 },
        size: { width: '100%', height: '100%' },
        snapPosition: 'maximize'
      } : w),
      activeWindowId: id,
      nextZIndex: state.nextZIndex + 1
    };
  }),

  // The dock and incoming links request activation. Only the title bar asks for a different size.
  restoreWindow: (id, mode) => {
    if (mode !== 'previous-size') return get().focusWindow(id);
    set(state => {
      const current = state.windows.find(w => w.id === id);
      if (!current?.isMaximized) return state;
      return {
        windows: state.windows.map(w => w.id === id ? {
          ...w,
          zIndex: state.nextZIndex,
          isMaximized: false,
          isMinimized: false,
          position: w.previousState?.position ?? w.position,
          size: w.previousState?.size ?? w.size,
          snapPosition: w.previousState?.snapPosition ?? null,
          previousState: undefined,
        } : w),
        activeWindowId: id,
        nextZIndex: state.nextZIndex + 1,
      };
    });
  },

  updateWindow: (id, updates) => set((state) => ({
    windows: state.windows.map(w => w.id === id ? { ...w, ...updates } : w)
  })),

  focusWindow: (id) => set((state) => {
    const current = state.windows.find(w => w.id === id);
    if (!current || (state.activeWindowId === id && !current.isMinimized)) return state;
    return {
      windows: state.windows.map(w => w.id === id ? { ...w, zIndex: state.nextZIndex, isMinimized: false } : w),
      activeWindowId: id,
      nextZIndex: state.nextZIndex + 1
    };
  }),
}),
	{
	  name: 'app-store',
	  version: 14,
	  storage: createProjectedJSONStorage(() => appStoreBacking, undefined, { reuseRetainedProjection: true }),
	  merge: (persistedState, currentState) => {
	    if (!persistedState || typeof persistedState !== 'object') return currentState;
	    const saved = persistedState as Partial<AppStore>;
	    return {
	      ...currentState,
	      ...saved,
	      settings: {
	        ...currentState.settings,
	        ...sanitizePersistedSettings((saved.settings || {}) as LegacyPersistedSettings),
	      },
	    };
	  },
	  migrate: (persistedState: unknown, version: number) => {
	    const compacted = compactPersistedAppStore(persistedState);
	    if (!compacted || typeof compacted !== 'object') return compacted;
	    const state = compacted as { state?: Partial<AppStore> };
	    if (version < 13 && state.state?.settings) {
	      state.state.settings = sanitizePersistedSettings(state.state.settings as LegacyPersistedSettings) as AppStore['settings'];
	    }
	    if (version < 13 && state.state?.storage) {
	      state.state.storage = compactStorageForPersistence(state.state.storage);
	    }
	    if (version < 14) {
	      state.state = { ...state.state, archivedStorage: state.state?.archivedStorage || {} };
	    }
	    return compacted;
	  },
	  partialize: (state: AppStore) => projectAppStoreForPersistence(state),
}
));

// Read another session's durable changes without replacing this window's
// own frames, focus, and presentation state.
followOtherWindows(useAppStore, ['windows', 'activeWindowId', 'nextZIndex', 'privacyBlur', 'customLogo']);
