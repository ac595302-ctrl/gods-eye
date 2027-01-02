import FeedStorage from '../../features/settings/ui/FeedStorage';
import { notifyCredentialChanges } from '../../platform/connectorChanges';
import {noJson} from '../../shared/noJson';
import MemoryDeliveryDetails from '../../features/unified-memory/ui/MemoryDeliveryDetails';
import MemoryRecovery from '../../features/unified-memory/ui/MemoryRecovery';
import ChatStorage from '../../features/ask-ai/ui/research/ChatStorage';
import SavedRecordsByApp from '../../features/recycle-bin/ui/SavedRecordsByApp';
import React, { useState, useEffect, useRef, useSyncExternalStore, Suspense } from 'react';
import { pendingKeyEdits } from '../../platform/keyDrafts';
import { lazy } from '../../platform/lazyView';
import WindowBase from '../ui/WindowBase';
import ApiModelPicker from '../../features/settings/ui/ApiModelPicker';
import ReaderSummarySettings from '../../features/article-reader/ui/ReaderSummarySettings';
import { PublisherAccessSettings } from '../../features/article-reader/ui/PublisherAccess';
import { keepAnalysisDraft, keptAnalysisDraft, saveKeptAnalysisDraft, subscribeAnalysisDraft } from '../../features/article-reader/ui/analysisDraft';
import { guardWindowClose } from '../../platform/windowLeaveGuard';
import { useOwnerWindow } from '../../platform/windows/ownerWindow';
import VisualEffectsSetting from './VisualEffectsSetting';
import AppLookSetting from './AppLookSetting';
import { SpeechSetting } from '../../platform/speech/client/SpeechSetup';
import '../../features/settings/ui/settingsWorkspace.css';
import { useAppStore, type AppSettings } from '../../store/useAppStore';
import { useEntityStore } from '../../store/useEntityStore';
import { Cpu, Brain, Bell, Database, Check, KeyRound, Save, Network } from 'lucide-react';
import { applyConfiguredKeyStatus, applyRuntimeEnv, markRuntimeKeysConfigured } from '../../features/settings/runtime/environment/runtimeEnv';
import { invalidateAIAvailabilityCache } from '../../platform/ai/runtime/aiAvailability';
import { NOTIFICATION_FEATURES, useNotificationStore } from '../../store/useNotificationStore';
import { V3_MODEL_CATALOG } from '../../platform/ai/runtime/modelRouterV3';
import { clearBrowserStorageAndReload } from '../../utils/clearBrowserStorage';
import {recoverWorldMemoryDeliveries,acknowledgeMemoryCaptureFailure} from '../../features/unified-memory/runtime/worldMemoryIngestBridge';
import {useMemoryDeliveryStatus} from '../../features/unified-memory/ui/useMemoryDeliveryStatus';
import { fetchUploadLimits } from '../../utils/uploadPolicy';
import { prepareWorkspaceBackupImport } from './workspaceBackupImport';
import { startVisibilityOwnedInterval } from '../../utils/visibilityScheduler';
const MemoryAdapterSettings = lazy(() => import('../../features/unified-memory/ui/adapter/MemoryAdapterUI').then((module) => ({ default: module.MemoryAdapterSettings })));
const SessionsTogetherSettings = lazy(() => import('../../platform/sessions/SessionsTogetherSettings'));
const SearchHistorySettings = lazy(() => import('../../features/unified-memory/searchHistory/SearchHistorySettings').then((module) => ({ default: module.SearchHistorySettings })));

type ConfigKey = {
  key: string;
  aliases: string[];
  group: 'models' | 'search' | 'market' | string;
  label: string;
  configured: boolean;
};

const TABS = [
  { id: 'system', label: 'General', icon: Cpu },
  { id: 'neural', label: 'API providers', icon: Brain },
  { id: 'visuals', label: 'Notifications', icon: Bell },
  { id: 'memory', label: 'Memory', icon: Network },
  { id: 'data', label: 'Data & recovery', icon: Database },
];


/** The window's one on/off control. */
function Switch({ label, on, onChange }: { label: string; on: boolean; onChange(on: boolean): void }) {
  return <button type="button" role="switch" aria-label={label} aria-checked={on} onClick={() => onChange(!on)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-(--ge-hair) transition-colors ${on ? '[background:var(--ge-sidebar-selection)]' : '[background:var(--ge-inset)]'}`}>
    <span className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-[3px]'}`} />
  </button>;
}

export default function SettingsModal({ windowId }: { windowId: string }) {
  const requestedTab = useAppStore((state) => state.windows.find((item) => item.id === windowId)?.data?.initialTab);
  /** The one key a screen asked for ("Add Maps key"): its field is brought into view, among about sixty. */
  const requestedKey = useAppStore((state) => state.windows.find((item) => item.id === windowId)?.data?.focusKey);
  const settings = useAppStore((state) => state.settings);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const closeWindow = useAppStore((state) => state.closeWindow);
  const notificationPreferences = useNotificationStore((state) => state.preferences);
  const updateNotificationPreferences = useNotificationStore((state) => state.updatePreferences);
  const setNotificationFeature = useNotificationStore((state) => state.setFeatureEnabled);
  
  const [activeTab, setActiveTab] = useState('system');
  useEffect(() => {
    if (typeof requestedTab === 'string' && TABS.some((tab) => tab.id === requestedTab)) setActiveTab(requestedTab);
  }, [requestedTab]);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [configKeys, setConfigKeys] = useState<ConfigKey[]>([]);
  const [keyUpdates, setKeyUpdates] = useState<Record<string, string>>({});
  const shownKeyRef = useRef('');
  useEffect(() => {
    if (activeTab !== 'neural' || typeof requestedKey !== 'string' || shownKeyRef.current === requestedKey || !configKeys.length) return;
    const field = document.getElementById(`settings-key-${requestedKey.toLowerCase()}`);
    if (!field) return;
    shownKeyRef.current = requestedKey;
    field.scrollIntoView({ block: 'center' });
    field.focus({ preventScroll: true });
  }, [activeTab, requestedKey, configKeys]);
  const [isSavingKeys, setIsSavingKeys] = useState(false);
  const [keyManagerStatus, setKeyManagerStatus] = useState<string | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = useState<any>(null);
  const [workspaceStatusText, setWorkspaceStatusText] = useState('Checking the storage…');
  const deliveryStatus=useMemoryDeliveryStatus();
  const pendingRecoveryCount=deliveryStatus?.recoverable||0;
  const [isResumingMemory, setIsResumingMemory] = useState(false);
  const [memorySyncMessage,setMemorySyncMessage]=useState('');
  const backupImportControllerRef = useRef<AbortController | null>(null);
  const backupImportGenerationRef = useRef(0);
  const backupImportMountedRef = useRef(true);

  useEffect(() => () => {
    backupImportMountedRef.current = false;
    backupImportGenerationRef.current += 1;
    backupImportControllerRef.current?.abort();
    backupImportControllerRef.current = null;
  }, []);

  const handleResumeMemory = async () => {
    setIsResumingMemory(true);setMemorySyncMessage('');
    try {
      const replayed = await recoverWorldMemoryDeliveries();
      if (replayed > 0) {
        setMemorySyncMessage(`Requeued ${replayed} saved change${replayed === 1 ? '' : 's'}. Each stays local until the server acknowledges it.`);
      }
    } catch(error) {
      setMemorySyncMessage(error instanceof Error?error.message:'Memory recovery is unavailable. Pending records were preserved.');
    } finally {
      setIsResumingMemory(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'neural') return;

    let cancelled = false;
    setKeyManagerStatus(null);
    fetch('/api/config/keys')
      .then((response) => {
        if (response.ok) return response.json();
        const message = response.status === 401 ? 'Sign in to change the keys.'
          : response.status === 403 ? 'Keys can be changed only on the computer that runs the app.'
          : response.status === 404 ? 'This version of the app cannot keep keys.'
          : 'The keys could not be read. Close Settings and open it again.';
        throw new Error(message);
      })
      .then((data) => {
        if (!cancelled) setConfigKeys(data.keys || []);
      })
      .catch((error) => {
        if (!cancelled) setKeyManagerStatus(error instanceof TypeError || error instanceof SyntaxError
          ? 'The app does not answer. Restart it, then open Settings again.'
          : error instanceof Error ? error.message : 'The keys could not be read.');
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'data') return;

    let cancelled = false;
    setWorkspaceStatus(null);
    setWorkspaceStatusText('Checking the storage…');
    fetch('/api/workspace/status')
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(response.statusText)))
      .then((data) => {
        if (cancelled) return;
        setWorkspaceStatus(data);
        setWorkspaceStatusText('This computer can save and read your work.');
      })
      .catch((error) => {
        if (cancelled) return;
        setWorkspaceStatus(null);
        setWorkspaceStatusText(error instanceof Error ? error.message : 'The storage does not answer. Restart the app.');
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  // Every choice applies at once. Only the analysis limits and typed keys wait for their own save, so closing asks first.
  const unsavedAnalysis = useSyncExternalStore(subscribeAnalysisDraft, () => keptAnalysisDraft() !== null, () => false);
  const ownerWindow = useOwnerWindow();
  const typedKeys = Object.values(keyUpdates).some((value) => value.trim().length > 0);
  useEffect(() => {
    if (!unsavedAnalysis && !typedKeys) return;
    const what = [unsavedAnalysis && 'your news analysis changes', typedKeys && 'the keys you typed'].filter(Boolean).join(' and ');
    return guardWindowClose(windowId, () => {
      if (!ownerWindow.confirm(`Close Settings without saving ${what}?`)) return false;
      keepAnalysisDraft(null);
      return true;
    });
  }, [windowId, unsavedAnalysis, typedKeys, ownerWindow]);
  const [doneError, setDoneError] = useState('');
  const [isFinishing, setIsFinishing] = useState(false);
  useEffect(() => { if (!unsavedAnalysis) setDoneError(''); }, [unsavedAnalysis]);
  /** Done saves changed analysis limits first, and stays open when they cannot be saved. */
  const handleDone = async () => {
    if (keptAnalysisDraft()) {
      setIsFinishing(true);
      setDoneError('');
      const problem = await saveKeptAnalysisDraft();
      setIsFinishing(false);
      if (problem) { setActiveTab('system'); setDoneError(`News analysis was not saved. ${problem}`); return; }
    }
    closeWindow(windowId);
  };
  const navigateTab = (event: React.KeyboardEvent<HTMLButtonElement>, id: string) => {
    const index=TABS.findIndex(tab=>tab.id===id);
    const next=event.key==='ArrowRight'?(index+1)%TABS.length:event.key==='ArrowLeft'?(index+TABS.length-1)%TABS.length:event.key==='Home'?0:event.key==='End'?TABS.length-1:null;
    if(next===null)return;
    event.preventDefault();setActiveTab(TABS[next].id);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  const handleSaveKeys = async () => {
    if (isSavingKeys) return;
    const updates = Object.fromEntries(
      Object.entries(keyUpdates).filter(([, value]) => value.trim().length > 0)
    );

    if (Object.keys(updates).length === 0) {
      setKeyManagerStatus('Paste at least one key before saving.');
      return;
    }

    setIsSavingKeys(true);
    setKeyManagerStatus(null);

    try {
      const response = await fetch('/api/config/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });

      if (!response.ok) {
        const data = await response.json().catch(noJson);
        throw new Error(data.error || response.statusText);
      }

      const data = await response.json();
      notifyCredentialChanges(Object.keys(updates));
      applyRuntimeEnv(updates);
      applyConfiguredKeyStatus(data.keys || []);
      markRuntimeKeysConfigured(Object.keys(updates));
      invalidateAIAvailabilityCache();
      setConfigKeys((data.keys || configKeys).map((item: ConfigKey) => ({
        ...item,
        configured: item.configured || Boolean(updates[item.key]),
      })));
      setKeyUpdates(current => pendingKeyEdits(current, updates));
      setKeyManagerStatus(`Saved on this computer: ${(data.updated || Object.keys(updates)).map((key: string) => configKeys.find((item) => item.key === key)?.label || key).join(', ')}.`);
    } catch (error) {
      setKeyManagerStatus(error instanceof Error ? error.message : 'Failed to save local keys.');
    } finally {
      setIsSavingKeys(false);
    }
  };

  const handleWorkspaceBackupExport = () => {
    // As a download: an answer with an error then cannot take the place of the app's own page.
    const link = document.createElement('a');
    link.href = '/api/backup/export'; link.download = '';
    link.click();
  };

  const handleWorkspaceBackupImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file || !backupImportMountedRef.current) return;
      backupImportControllerRef.current?.abort();
      const controller = new AbortController();
      const generation = ++backupImportGenerationRef.current;
      backupImportControllerRef.current = controller;
      try {
        setWorkspaceStatusText(`Checking ${file.name}…`);
        const limits = await fetchUploadLimits(controller.signal);
        const { body } = await prepareWorkspaceBackupImport(file, limits.jsonBodyLimitBytes, controller.signal);
        if (controller.signal.aborted || backupImportGenerationRef.current !== generation) return;
        setWorkspaceStatusText('Importing the backup…');
        const response = await fetch('/api/backup/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: controller.signal,
        });
        const data = await response.json().catch(noJson);
        if (!response.ok) throw new Error(data.error || response.statusText);
        if (controller.signal.aborted || backupImportGenerationRef.current !== generation) return;
        setWorkspaceStatusText(`The backup is imported: ${Object.values(data.imported || {}).reduce((total: number, count: any) => total + Number(count || 0), 0).toLocaleString()} items.`);
      } catch (error) {
        if (controller.signal.aborted || backupImportGenerationRef.current !== generation) return;
        setWorkspaceStatusText(error instanceof Error ? error.message : 'The backup could not be imported.');
      } finally {
        if (backupImportControllerRef.current === controller) backupImportControllerRef.current = null;
      }
    };
    input.click();
  };

  return (
    <WindowBase windowId={windowId} title="Settings">
      <div className="settings-workspace flex flex-col h-full">
        <div className="settings-tabs" role="tablist" aria-label="Settings categories">{TABS.map(tab=><button key={tab.id} id={`settings-${windowId}-${tab.id}`} type="button" role="tab" tabIndex={activeTab===tab.id?0:-1} aria-selected={activeTab===tab.id} aria-controls={`settings-panel-${windowId}`} onKeyDown={event=>navigateTab(event,tab.id)} onClick={()=>setActiveTab(tab.id)}><tab.icon size={15}/>{tab.label}</button>)}</div>

        {/* Content */}
        <div id={`settings-panel-${windowId}`} role="tabpanel" aria-labelledby={`settings-${windowId}-${activeTab}`} className="settings-content flex-1 overflow-y-auto custom-scrollbar">
          {activeTab === 'system' && <div>
            <h1 className="sr-only">General</h1>
            <AppLookSetting/>
            <SpeechSetting/>
            <VisualEffectsSetting/>
            <ReaderSummarySettings value={settings.readerAnalysis} onChange={readerAnalysis=>updateSettings({readerAnalysis})}/>
            <PublisherAccessSettings/>
            <div className="settings-connection-actions"><button type="button" onClick={()=>useAppStore.getState().openWindow('external-apps','External Apps',{provider:'codex'})}>Manage Codex connection</button></div>
          </div>}

          {activeTab === 'neural' && (
            <div className="space-y-6 settings-page">
              <h1 className="sr-only">API providers</h1>
              <p className="settings-note">For tools that use an API key. Codex uses its own sign-in, and each conversation keeps its own model.</p>
              <div className="settings-part">
                <div className="space-y-6">
                  <div>
                    <label htmlFor="settings-ai-provider" className="block text-[11px] font-semibold text-(--ge-ink-3) mb-2">
                      AI Provider
                    </label>
                    <select
                      id="settings-ai-provider"
                      name="aiProvider"
                      value={settings.aiProvider}
                      onChange={(e) => updateSettings({ aiProvider: e.target.value as AppSettings['aiProvider'] })}
                      className="w-full bg-(--ge-field) border border-(--ge-hair) rounded-lg px-4 py-3 text-sm text-(--ge-ink-2) focus:outline-none appearance-none"
                    >
                      <option value="gemini">Google Gemini</option>
                      <option value="unconfigured" disabled>Provider selection required</option>
                      <option value="groq">Groq</option>
                      <option value="openrouter">OpenRouter</option>
                    </select>
                    {settings.aiProvider === 'unconfigured' && (
                      <p className="mt-2 text-xs text-amber-200" role="status">
                        Your saved provider is no longer supported. Choose a provider before sending AI requests. Your data and existing model settings have been preserved.
                      </p>
                    )}
                  </div>

                  {settings.aiProvider !== 'unconfigured' && <div className="settings-model-choice"><div className="text-xs text-(--ge-ink-3) mb-2">Default model for API tools</div><ApiModelPicker provider={settings.aiProvider} value={settings.aiProvider==='gemini'?settings.geminiModel:settings.aiProvider==='openrouter'?settings.openrouterModel||'':settings.groqModel||''} onChange={model=>updateSettings({[settings.aiProvider==='gemini'?'geminiModel':settings.aiProvider==='openrouter'?'openrouterModel':'groqModel']:model})}/></div>}

                  <div className="flex items-center justify-between gap-4 border-t border-(--ge-hair) pt-4">
                    <div>
                      <div className="text-sm font-semibold text-(--ge-ink)">Show provider reasoning summaries</div>
                      <p className="mt-1 text-xs text-(--ge-ink-3) leading-relaxed">
                        When a provider sends one, tools that use an API key show it with the answer.
                      </p>
                    </div>
                    <Switch label="Show provider reasoning summaries" on={settings.showNativeReasoning !== false}
                      onChange={(on) => updateSettings({ showNativeReasoning: on })} />
                  </div>

                  <div className="flex items-center justify-between gap-4 border-t border-(--ge-hair) pt-4">
                    <div>
                      <div className="text-sm font-semibold text-(--ge-ink)">Public entity summaries</div>
                      <p className="mt-1 text-xs leading-relaxed text-(--ge-ink-3)">
                        Fills a missing description from Wikipedia for organizations, places, concepts and well-known people. Private people are never looked up.
                      </p>
                    </div>
                    <Switch label="Public entity summaries" on={Boolean(settings.publicEntityEnrichment)}
                      onChange={(on) => updateSettings({ publicEntityEnrichment: on })} />
                  </div>

                  {/* F-002: API-assisted memory matching was retired; its vectors had no versioned space and are no longer retained. */}

                  <div className="border-t border-(--ge-hair) pt-6">
                    <div className="flex items-center justify-between gap-4 mb-4">
                      <div>
                        <div className="flex items-center gap-2 text-(--ge-ink) font-semibold text-sm">
                          <KeyRound className="w-4 h-4 text-(--ge-ink-3)" />
                          Keys
                        </div>
                        <p className="text-xs text-(--ge-ink-3) mt-1">
                          Paste a key once. It stays on this computer, and the app shows only that it is set.
                        </p>
                      </div>
                      <button
                        onClick={handleSaveKeys}
                        disabled={isSavingKeys}
                        className="ge-btn ge-btn-small"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {isSavingKeys ? 'Saving…' : 'Save keys'}
                      </button>
                    </div>

                    {keyManagerStatus && (
                      <div role="status" className="mb-3 text-xs text-(--ge-accent) [background:var(--ge-inset)] border border-(--ge-hair) rounded-lg p-3">
                        {keyManagerStatus}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {configKeys.map((item) => (
                        <label key={item.key} className="settings-key" data-asked={item.key === requestedKey || undefined}>
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-[11px] font-semibold text-(--ge-ink-3)">{item.label}</span>
                            <span className={`text-[11px] ${item.configured ? 'text-(--ge-ink)' : 'text-(--ge-ink-4)'}`}>
                              {item.configured ? 'Set' : 'Not set'}
                            </span>
                          </div>
                          <input
                            id={`settings-key-${item.key.toLowerCase()}`}
                            name={item.key}
                            type="password"
                            value={keyUpdates[item.key] || ''}
                            onChange={(event) => {
                              const value = event.target.value;
                              setKeyUpdates(current => ({ ...current, [item.key]: value }));
                            }}
                            placeholder={item.configured ? 'Leave empty to keep the key' : 'Paste the key'}
                            className="w-full bg-(--ge-field) border border-(--ge-hair) rounded px-3 py-2 text-xs text-(--ge-ink-2) focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>

                  </div>
                </div>
              </div>
              <details className="settings-api-defaults"><summary>Advanced: how free the answers are</summary><label htmlFor="settings-temperature">Temperature <span>{settings.temperature.toFixed(1)}</span></label><input id="settings-temperature" type="range" min="0" max="1" step="0.1" value={settings.temperature} onChange={event=>updateSettings({temperature:Number(event.target.value)})}/><p>Low keeps answers close to the sources; high gives more varied words. It is for tools that use an API key, not for Codex.</p></details>
            </div>
          )}

          {activeTab === 'visuals' && (
            <div className="space-y-6 settings-page">
              <section aria-label="Notifications">
                <div className="flex items-start justify-between gap-4 pb-4">
                  <div>
                    <div className="text-[13px] text-(--ge-ink)">Do not disturb</div>
                    <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-(--ge-ink-3)">
                      No cards, sounds or system messages. The list behind the bell still gets every entry.
                    </p>
                  </div>
                  <Switch label="Do not disturb" on={!notificationPreferences.enabled}
                    onChange={(quiet) => updateNotificationPreferences({ enabled: !quiet })} />
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-(--ge-hair) py-3.5">
                  <div className="text-[13px] text-(--ge-ink)">Sound</div>
                  <Switch label="Notification sound" on={notificationPreferences.soundEnabled}
                    onChange={(soundEnabled) => updateNotificationPreferences({ soundEnabled })} />
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-(--ge-hair) py-3.5">
                  <div className="min-w-0">
                    <label htmlFor="settings-notification-intensity" className="block text-[13px] text-(--ge-ink)">Card and sound style</label>
                    <p className="mt-0.5 text-xs leading-relaxed text-(--ge-ink-3)">Quiet hides the details. Detailed is louder when sound is on.</p>
                  </div>
                  <select
                    id="settings-notification-intensity"
                    name="notificationVisualIntensity"
                    value={notificationPreferences.visualIntensity}
                    onChange={(event) => updateNotificationPreferences({ visualIntensity: event.target.value as any })}
                    className="w-60 max-w-[50%] shrink-0 rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2 text-xs text-(--ge-ink-2) outline-none"
                  >
                    <option value="quiet">Quiet, without the details</option>
                    <option value="standard">Standard, with the details</option>
                    <option value="high">Detailed, with a louder sound</option>
                  </select>
                </div>
                <h4 className="border-t border-(--ge-hair) pt-5 pb-2 text-[13px] font-semibold text-(--ge-ink)">Who may show a card and a system message</h4>
                {NOTIFICATION_FEATURES.map((feature) => {
                  const enabled = Boolean(notificationPreferences.featureToggles[feature.id]);
                  return (
                    <div key={feature.id} className="flex items-center justify-between gap-4 border-t border-(--ge-hair) py-3">
                      <div className="min-w-0">
                        <div className="text-[13px] text-(--ge-ink)">{feature.label}</div>
                        <p className="mt-0.5 text-xs text-(--ge-ink-3)">{feature.description}</p>
                      </div>
                      <Switch label={`Notifications from ${feature.label}`} on={enabled} onChange={(on) => setNotificationFeature(feature.id, on)} />
                    </div>
                  );
                })}
              </section>
            </div>
          )}

          {activeTab === 'memory' && <div className="settings-page"><Suspense fallback={<p className="text-xs text-(--ge-ink-3)">Reading Memory…</p>}><FeedStorage/><MemoryAdapterSettings/><SearchHistorySettings/><SessionsTogetherSettings/></Suspense></div>}
          {activeTab === 'data' && (
            <div className="space-y-6 settings-page">
              <section aria-label="Data & recovery">
                <div className="space-y-4">
                  <details className="settings-part">
                    <summary className="cursor-pointer text-sm text-(--ge-ink-2)">
                      Storage on this computer
                      <span className={`ml-3 rounded-full px-3 py-1 text-[11px] ${workspaceStatus?.ok ? '[background:var(--ge-inset)] text-[#9fc3e0]' : '[background:var(--ge-inset)] text-(--ge-ink-3)'}`}>
                        {workspaceStatus?.ok ? 'Working' : workspaceStatusText.startsWith('Checking') ? 'Checking…' : 'Not working'}
                      </span>
                    </summary>
                    <p className="mt-3 text-xs text-(--ge-ink-3)">{workspaceStatusText}</p>
                  </details>

                  <div className="settings-part">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium text-(--ge-ink-2)">Memory sync & recovery</div>
                        <div className="mt-1 text-xs text-(--ge-ink-3)">
                          {!deliveryStatus?'Checking saved changes…':pendingRecoveryCount>0
                            ? `${pendingRecoveryCount} saved change${pendingRecoveryCount===1?'':'s'} waiting to sync.`
                            :deliveryStatus.persisted?`${deliveryStatus.persisted} change${deliveryStatus.persisted===1?'':'s'} on the way to Memory.`:'Every change is in Unified Memory.'}
                          {pendingRecoveryCount>0&&<p className="mt-2">Resume up to 20 saved changes at a time, without running AI again. Pending changes stay in this app profile until synced and are not yet included in Memory exports.</p>}
                          {Object.entries(deliveryStatus?.failureCounts||{}).map(([code,count])=><p key={code} className="mt-2">{code==='local-unreadable'
                            ?`${count} saved change(s) could not be decrypted. Other changes can still sync. Restore a verified app-profile backup or repeat the original source action; the unreadable data was preserved.`
                            :`${count} paused after ${code.startsWith('http-')?`HTTP ${code.slice(5)}`:code.replaceAll('-',' ')}. Check source access and service availability, or repeat the source action with corrected data, before resuming.`}</p>)}
                          {deliveryStatus?.error&&<p role="alert" className="mt-2 text-amber-200">{deliveryStatus.error} {deliveryStatus.rejectedCaptures>0?`${deliveryStatus.rejectedCaptures} capture action(s) were not retained; repeat those source actions.`:''}</p>}
                          {(deliveryStatus?.rejectedCaptures||0)>0&&<button type="button" onClick={acknowledgeMemoryCaptureFailure} className="mt-2 text-xs underline underline-offset-4">Acknowledge failed captures</button>}
                        </div>
                      </div>
                    </div>
                    <MemoryDeliveryDetails/>
                    {pendingRecoveryCount > 0 && (
                      <button
                        type="button"
                        onClick={handleResumeMemory}
                        disabled={isResumingMemory}
                        className="mt-4 w-full py-2.5 [background:var(--ge-inset)] hover:bg-white/[0.06] disabled:opacity-50 text-(--ge-accent) border border-(--ge-hair) rounded-lg text-xs font-medium transition-colors"
                      >
                        {isResumingMemory ? 'Resuming…' : 'Resume Memory sync'}
                      </button>
                    )}
                  </div>

                  {memorySyncMessage&&<p role="status" className="text-xs text-(--ge-ink-2)">{memorySyncMessage}</p>}
                  <MemoryRecovery/>
                  <div className="reader-background-actions">
                    <button type="button" onClick={handleWorkspaceBackupExport}>Export a backup file</button>
                    <button type="button" onClick={handleWorkspaceBackupImport}>Import a backup file</button>
                    <p className="text-xs text-(--ge-ink-3)">This small file holds only some lists of this workspace. For everything, use the Memory backup.</p>
                  </div>

                  <ChatStorage/>
                  <SavedRecordsByApp/>
                  <section className="memory-recovery chat-storage" aria-label="Reset this window">
                    <div className="chat-storage-head">
                      <div><h3>Reset this window</h3><p>Clears the window layout, open tabs and view choices saved in this window, then reloads. Map layouts, unsent Memory changes, chats and files are kept.</p></div>
                      {showResetConfirm
                        ? <span className="chat-storage-confirm"><button type="button" onClick={clearBrowserStorageAndReload}>Reset and reload</button><button type="button" className="chat-storage-quiet" onClick={() => setShowResetConfirm(false)}>Cancel</button></span>
                        : <button type="button" onClick={() => setShowResetConfirm(true)}>Reset window…</button>}
                    </div>
                  </section>
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-3 px-4 pb-4 pt-1">
          {doneError && <p role="alert" className="min-w-0 text-xs text-amber-200">{doneError}</p>}
          <button type="button" onClick={() => void handleDone()} disabled={isFinishing} className="ge-btn ge-btn-primary">
            <Check aria-hidden="true" />
            {isFinishing ? 'Saving…' : 'Done'}
          </button>
        </div>
      </div>
    </WindowBase>
  );
}
