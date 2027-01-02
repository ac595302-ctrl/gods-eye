import { acknowledgeKeyFields } from '../platform/keyDrafts';
import LauncherUpdate from './LauncherUpdate';
import WaitButton from '../shared/ui/WaitButton';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import './launcher.css';
import { useAppStore } from '../store/useAppStore';
import { uploadLaunchLogo } from './launchLogoUpload';
import SetupChecklist from './SetupChecklist';
import SessionSettingsFields from './SessionSettingsFields';
import { scheduleOwnedIdleTask } from '../utils/ownedIdleTask';
import { applySessionSettings, currentSessionSettings, readStoredSessionSettings, saveDefaultSessionSettings, type SessionSettings } from '../platform/sessions/sessionSettings';
import './launchSessions.css';
import { cancelEngineLogin, readEngineStatus, readKeyStatus, saveKeys, startEngineLogin, type EngineLogin, type EngineStatus, type KeyStatus } from './launcherBackend';

const GROUP_LABELS: Record<string, string> = { models: 'AI models', search: 'Search and research', market: 'Market data', integrations: 'Connected apps', traffic: 'Maps and traffic' };
const DISPLAY_SIZES = [[0.8, "80% · More space"], [0.9, "90% · Default"], [1.0, "100% · Larger text"]];
const TABS = [['checklist', 'Checklist'], ['keys', 'API keys'], ['engines', 'Engines'], ['general', 'General']] as const;
type TabId = typeof TABS[number][0];
type DesktopSetup = { finish?(): Promise<unknown>; preferences?(): Promise<{ zoom: number }>; setZoom?(zoom: number): Promise<{ zoom: number }> };
const desktopSetup = () => (window as Window & { desktopSetup?: DesktopSetup }).desktopSetup;

function engineState(engine: EngineStatus) {
  if (engine.error) return engine.error;
  if (!engine.installed) return 'Not installed on this computer';
  if (engine.disabled) return 'Turned off in this app';
  if (!engine.authenticated) return 'Not signed in';
  return `Signed in${engine.account ? ' as ' + engine.account : ''} · ${engine.models} ${engine.models === 1 ? 'model' : 'models'}`;
}

export default function Launcher() {
  const setCustomLogo = useAppStore(state => state.setCustomLogo);
  const logoInput = useRef<HTMLInputElement>(null);
  const logoUpload = useRef<AbortController | null>(null);
  const [logoStatus, setLogoStatus] = useState('');
  useEffect(() => () => logoUpload.current?.abort(), []);
  // The drawings of the app behind this screen are practised here, while the person reads (platform/drawingRehearsal.ts).
  useEffect(() => scheduleOwnedIdleTask(() => { void import('../platform/drawingRehearsal').then(part => part.rehearseWhenStill(), () => undefined); }, 300, 1_000), []);
  const navigate = useNavigate();
  const [updating, setUpdating] = useState(false);
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed');
  const [tab, setTab] = useState<TabId>('checklist');
  const [keys, setKeys] = useState<KeyStatus[]>([]);
  const [keysStatus, setKeysStatus] = useState('');
  const [savingKeys, setSavingKeys] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [filter, setFilter] = useState('');
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set(['models']));
  const [moreBelow, setMoreBelow] = useState(false);
  const [engines, setEngines] = useState<EngineStatus[] | null>(null);
  const [enginesBusy, setEnginesBusy] = useState(false);
  const [enginesStatus, setEnginesStatus] = useState('');
  const [logins, setLogins] = useState<Record<string, EngineLogin>>({});
  const [zoom, setZoom] = useState<number | null>(null);
  const [generalStatus, setGeneralStatus] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const open = phase === 'open';

  // Read before any click: rows inserted during the opening motion cost up to 500 ms of paint.
  useEffect(() => {
    const controller = new AbortController();
    void readKeyStatus(controller.signal).then(setKeys).catch(() => { if (!controller.signal.aborted) setKeysStatus('Saved keys could not be read. Close Setup and try again.'); });
    void desktopSetup()?.preferences?.().then(value => setZoom(value.zoom)).catch(() => setGeneralStatus('Launcher preferences are unavailable. Default display size is 90%.'));
    return () => controller.abort();
  }, []);

  const measureList = useCallback(() => {
    const node = list.current;
    setMoreBelow(Boolean(node && node.scrollHeight - node.scrollTop - node.clientHeight > 4));
  }, []);
  useEffect(measureList, [keys, filter, openGroups, tab, open, measureList]);

  const close = useCallback(() => {
    form.current?.reset();
    setDirty(false);
    setPhase('closing');
  }, []);
  const show = () => setPhase('open');
  // After commit: an inert panel cannot take focus. preventScroll, or focus scrolls the reveal and cancels the motion.
  React.useLayoutEffect(() => {
    if (phase === 'open') closeButton.current?.focus({ preventScroll: true });
    if (phase === 'closing') openButton.current?.focus({ preventScroll: true });
  }, [phase]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  const loadEngines = useCallback(async () => {
    setEnginesBusy(true);
    setEnginesStatus('Checking…');
    try { setEngines(await readEngineStatus()); setEnginesStatus(''); }
    catch { setEnginesStatus('Engine status could not be read. Check again.'); }
    finally { setEnginesBusy(false); }
  }, []);
  // What every session without its own settings uses. Read when General opens; a change applies now and to the next ones.
  const [sessionDefaults, setSessionDefaults] = useState<SessionSettings | null>(null), [sessionStatus, setSessionStatus] = useState('');
  const loadSessionDefaults = () => {
    const stored = readStoredSessionSettings().defaults;
    if (stored) { setSessionDefaults(stored); return; }
    void currentSessionSettings().then(setSessionDefaults).catch(() => setSessionStatus('Session settings could not be read. Open this tab again.'));
  };
  const changeSessionDefaults = (next: SessionSettings) => {
    setSessionDefaults(next); saveDefaultSessionSettings(next); setSessionStatus('Saving…');
    void applySessionSettings(null).then(() => setSessionStatus('Saved for every session.')).catch(() => setSessionStatus('Saved, but the local service could not apply it yet.'));
  };
  const checkEngines = useCallback(() => { void loadEngines(); }, [loadEngines]);
  // The checklist shows whether an engine is ready: read once, when Setup is first opened on it.
  useEffect(() => { if (open && tab === 'checklist' && engines === null && !enginesBusy && !enginesStatus) void loadEngines(); }, [open, tab, engines, enginesBusy, enginesStatus, loadEngines]);
  const selectTab = (id: TabId, focus = false) => {
    setTab(id);
    if (id === 'engines' && engines === null && !enginesBusy) void loadEngines();
    if (id === 'general') loadSessionDefaults();
    if (focus) document.getElementById('tab-' + id)?.focus();
  };

  const submitKeys = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingKeys) return;
    const submittedForm = event.currentTarget;
    const updates: Record<string, string> = {};
    new FormData(event.currentTarget).forEach((value, name) => { if (typeof value === 'string' && value.trim()) updates[name] = value; });
    if (!Object.keys(updates).length) return;
    setSavingKeys(true);
    setKeysStatus('Saving…');
    try {
      const result = await saveKeys(updates);
      if (form.current === submittedForm) setDirty(acknowledgeKeyFields(submittedForm, updates));
      setKeys(result.keys);
      setKeysStatus(`Saved ${result.saved} ${result.saved === 1 ? 'key' : 'keys'}.`);
    } catch {
      setKeysStatus('Those keys were not saved. Nothing you had before was changed.');
    } finally {
      setSavingKeys(false);
    }
  };

  const toggleLogin = async (engine: EngineStatus) => {
    const pending = logins[engine.id];
    try {
      if (pending?.status === 'pending') {
        await cancelEngineLogin(engine.id);
        setLogins(current => { const next = { ...current }; delete next[engine.id]; return next; });
        setEnginesStatus('');
      } else {
        setEnginesStatus(`Starting ${engine.label} sign-in…`);
        const login = await startEngineLogin(engine.id);
        if (login.url) window.open(login.url, '_blank', 'noopener');
        setLogins(current => ({ ...current, [engine.id]: login }));
        setEnginesStatus('');
      }
    } catch { setEnginesStatus(`${engine.label} sign-in could not be ${pending?.status === 'pending' ? 'cancelled' : 'started'}.`); }
  };

  const changeZoom = async (value: number) => {
    setZoom(value);
    try {
      const saved = await desktopSetup()?.setZoom?.(value);
      if (saved) setZoom(saved.zoom);
      setGeneralStatus('Display size saved.');
    } catch { setGeneralStatus('Display size could not be saved.'); }
  };

  const changeLogo = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    logoUpload.current?.abort();
    const controller = new AbortController();
    logoUpload.current = controller;
    setLogoStatus('Saving logo…');
    try {
      const logo = await uploadLaunchLogo(file, controller.signal);
      if (controller.signal.aborted) return;
      setCustomLogo(logo);
      setLogoStatus('Logo saved.');
    } catch (error) {
      if (!controller.signal.aborted) setLogoStatus(error instanceof Error ? error.message : 'The logo could not be saved. Try another image.');
    }
  };

  const launch = () => {
    // Keep the completion receipt for existing profiles; every ordinary desktop start opens Launcher.
    void desktopSetup()?.finish?.().catch(() => undefined);
    navigate('/');
  };

  const query = filter.trim().toLowerCase();
  const groups = new Map<string, KeyStatus[]>();
  for (const item of keys) groups.set(item.group, [...(groups.get(item.group) || []), item]);
  const matches = (item: KeyStatus) => !query || (item.label + ' ' + item.key).toLowerCase().includes(query);

  return (
    <div className="launcher-page">
      <main className="setup">
        <section className="art" aria-hidden="true">
          <img src="/launcher-artwork.jpg" alt="" />
          <div className="art-shade" />
          <div className="brand">GOD&apos;S EYE</div>
        </section>
        <div id="setup-card" className={`setup-card${open ? ' open' : ''}${phase === 'closing' ? ' closing' : ''}`}>
          <div className="setup-lens" />
          <div className="setup-surface" />
          <section className="details" aria-labelledby="launch-title">
            <h1 id="launch-title">God&apos;s Eye Preview</h1>
            <p className="lead">News, maps, AI research and your saved information in one app.</p>
            <div className="features">
          <article><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="3" /><path d="M8 8h8M8 12h8M8 16h5" /></svg><div><h2>Global Feed</h2><p>Live news and topics, compared across sources, with a reader and AI to explain a story.</p></div></article>
          <article><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18" /></svg><div><h2>World Map</h2><p>See where events happen, with traffic, weather and camera layers.</p></div></article>
          <article><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="3" /><circle cx="5" cy="18" r="3" /><circle cx="19" cy="18" r="3" /><path d="m10 8-4 7m8-7 4 7M8 18h8" /></svg><div><h2>Neural Map</h2><p>A graph of people, places and events, with the evidence behind each link.</p></div></article>
          <article><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6" /><path d="m15 15 6 6M10 7v6M7 10h6" /></svg><div><h2>Intel Search</h2><p>Research a question with Codex, following cited sources and saved material.</p></div></article>
          <article><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" /></svg><div><h2>Unified Memory</h2><p>Articles, research, files and notes, organized and ready to reuse.</p></div></article>
          <article><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="2" /><rect x="15" y="15" width="6" height="6" rx="2" /><path d="M6 9v9h9M9 6h9v9" /></svg><div><h2>External Apps</h2><p>Connect accounts like Gmail, and choose what the app can use in research.</p></div></article>
            </div>
            <button id="open-setup" ref={openButton} type="button" className="setup-open" aria-expanded={open} aria-controls="setup-pane" onClick={() => (open ? close() : show())}>
              Setup <span>Checklist, keys and display</span>
            </button>
            <button id="continue" type="button" onClick={launch} disabled={updating}>
              Launch God&apos;s Eye <span aria-hidden="true">↗</span>
            </button>
            <LauncherUpdate setBusy={setUpdating} />
          </section>
          <div className="setup-pane-reveal">
            <aside id="setup-pane" className={`setup-pane${open ? ' open' : ''}`} aria-label="Setup" inert={!open}>
              <header>
                <h2>Setup</h2>
                <button id="close-setup" ref={closeButton} type="button" className="pane-close" aria-label="Close setup" onClick={close}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </header>
              <div className="pane-tabs" role="tablist" aria-label="Setup categories">
                {TABS.map(([id, label], index) => (
                  <button key={id} id={'tab-' + id} type="button" role="tab" aria-controls={'panel-' + id} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1}
                    onClick={() => selectTab(id)}
                    onKeyDown={event => {
                      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                      if (step) { event.preventDefault(); selectTab(TABS[(index + step + TABS.length) % TABS.length][0], true); }
                    }}>{label}</button>
                ))}
              </div>
              <section id="panel-checklist" className="pane-panel" role="tabpanel" aria-labelledby="tab-checklist" hidden={tab !== 'checklist'}>
                <SetupChecklist keys={keys} onKeys={setKeys} engines={engines} enginesBusy={enginesBusy} onCheckEngines={checkEngines} active={open && tab === 'checklist'} />
              </section>
              <section id="panel-keys" className="pane-panel" role="tabpanel" aria-labelledby="tab-keys" hidden={tab !== 'keys'}>
                <p className="pane-note">Keys are saved on this computer. A saved key is never shown again; type a new one to replace it.</p>
                <input id="key-filter" className="pane-input" type="search" placeholder="Filter providers" aria-label="Filter providers" autoComplete="off" spellCheck={false} value={filter} onChange={event => setFilter(event.target.value)} />
                <form id="keys-form" ref={form} autoComplete="off" onSubmit={submitKeys}
                  onInput={event => setDirty([...event.currentTarget.elements].some(field => (field as HTMLInputElement).name && (field as HTMLInputElement).value.trim()))}>
                  <div id="keys-list" ref={list} data-more={moreBelow} onScroll={measureList}>
                    {[...groups].map(([group, items]) => {
                      const shown = items.filter(matches);
                      return (
                        <details key={group} className="key-group" hidden={!shown.length} open={query ? shown.length > 0 : openGroups.has(group)}
                          onToggle={event => {
                            if (query) return;
                            const isOpen = event.currentTarget.open;
                            setOpenGroups(current => {
                              if (current.has(group) === isOpen) return current;
                              const next = new Set(current);
                              if (isOpen) next.add(group); else next.delete(group);
                              return next;
                            });
                          }}>
                          <summary><span>{GROUP_LABELS[group] || group}</span><small>{items.filter(item => item.configured).length} of {items.length} saved</small></summary>
                          {items.map(item => (
                            <label key={item.key} className="key-row" hidden={!matches(item)}>
                              <span>{item.label}</span>
                              <input className="pane-input" type="password" name={item.key} autoComplete="new-password" spellCheck={false} placeholder={item.configured ? 'Type to replace' : 'Enter value'} />
                              <small className={item.configured ? 'is-saved' : ''}>{item.configured ? 'Saved' : 'Not set'}</small>
                            </label>
                          ))}
                        </details>
                      );
                    })}
                  </div>
                  <div className="pane-actions">
                    <p id="keys-status" role="status">{keysStatus}</p>
                    <button id="keys-save" type="submit" className="pane-button" disabled={!dirty || savingKeys}>Save keys</button>
                  </div>
                </form>
              </section>
              <section id="panel-engines" className="pane-panel" role="tabpanel" aria-labelledby="tab-engines" hidden={tab !== 'engines'}>
                <p className="pane-note">Research runs through your own Codex or OpenCode sign-in. Checking status does not start a model run.</p>
                <div id="engines-list">
                  {(engines || []).map(engine => {
                    const login = logins[engine.id];
                    return (
                      <div key={engine.id} className="engine-row">
                        <div>
                          <h3>{engine.label}</h3>
                          <p className={engine.authenticated && !engine.disabled && !engine.error ? 'is-saved' : ''}>{engineState(engine)}</p>
                          {login?.code && <p className="engine-code">Code: {login.code}</p>}
                          {login && <p>{login.message || (login.url ? 'Finish signing in in your browser, then check again.' : 'Sign-in could not be started here.')}</p>}
                        </div>
                        {engine.installed && !engine.authenticated && !engine.disabled && (
                          <WaitButton className="pane-button" onPress={() => toggleLogin(engine)}>{login?.status === 'pending' ? 'Cancel' : 'Sign in'}</WaitButton>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="pane-actions">
                  <p id="engines-status" role="status">{enginesStatus}</p>
                  <button id="engines-check" type="button" className="pane-button" disabled={enginesBusy} onClick={() => void loadEngines()}>Check again</button>
                </div>
              </section>
              <section id="panel-general" className="pane-panel" role="tabpanel" aria-labelledby="tab-general" hidden={tab !== 'general'}>
                {zoom !== null && (
                  <label className="pane-field" htmlFor="display-size">
                    <span>Display size</span>
                    <select id="display-size" value={String(zoom)} onChange={event => void changeZoom(Number(event.target.value))}>
                      {DISPLAY_SIZES.map(([value, label]) => <option key={value} value={String(value)}>{label}</option>)}
                    </select>
                  </label>
                )}
                <p className="pane-note">Applies to this desktop app. Your saved information is kept.</p>
                <div className="pane-field">
                  <span>App logo</span>
                  <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Choose an app logo" onChange={event => void changeLogo(event)} />
                  <button id="change-logo" type="button" className="pane-button" disabled={logoStatus === 'Saving logo…'} onClick={() => logoInput.current?.click()}>Change logo</button>
                </div>
                <p className="pane-note" role="status">{logoStatus}</p>
                <h3 className="pane-heading">Every session</h3>
                {sessionDefaults ? <SessionSettingsFields value={sessionDefaults} onChange={changeSessionDefaults}/> : <p className="pane-note">Reading…</p>}
                <p className="pane-note" role="status">{sessionStatus || 'A session can have its own settings: Sessions, on the main menu.'}</p>
                <p className="pane-note">The local service and database are already running. Nothing here calls a model or a paid service until you ask.</p>
                <p className="pane-note" role="status">{generalStatus}</p>
              </section>
            </aside>
          </div>
        </div>
      </main>
      <svg className="setup-filters" width="0" height="0" aria-hidden="true">
            <filter id="setup-refraction" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
              <feTurbulence type="fractalNoise" baseFrequency="0.003 0.011" numOctaves="1" seed="4" result="noise" />
              <feDisplacementMap in="SourceGraphic" in2="noise" scale="64" xChannelSelector="R" yChannelSelector="G" />
            </filter>
          </svg>
    </div>
  );
}
