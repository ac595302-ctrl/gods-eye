import { subscribeRuntimeEnv } from '../features/settings/runtime/environment/runtimeEnv';
import React from 'react';
import { lazy } from '../platform/lazyView';
import { useNavigate } from 'react-router-dom';
import { Library, History, LayoutDashboard, Settings, ChevronRight, Rocket } from 'lucide-react';
import { currentMapSession, type LaunchSession } from './launchSessionIndex';
import type { SessionLaunch } from '../platform/navigation/sessionLaunch';
import { useAppStore } from '../store/useAppStore';
import { runningFor, useRunningWorkList } from '../platform/sessions/runningWork';
import { showOpenSession, useOpenSessions } from '../platform/sessions/openSessions';
import { isSecondWindow, takeOpenSessionRequest, windowSessionId } from '../platform/sessions/windowSession';
import { scheduleOwnedIdleTask } from '../utils/ownedIdleTask';
import { hasRetainedMemory, lastWindowRoute, lastWorkspaceRoute, namedSessionSummary, workspaceRouteLabel } from './launchWorkspace';
import { SAVED_STRATEGIES_STORAGE_KEY } from '../features/stock-desk/ui/lib/savedStrategiesStorage';

const RESUMABLE_WORKSPACE_KEYS = [
  'entity-storage',
  'gods-eye-notepad-store',
  'dossier-builder-store',
  'gods-eye-blackboard',
  'job-sessions-v1',
  'flash-wire-storage',
  'news-feed-cache-v2',
  'alco_watchlist',
  'saved_strategies',
  SAVED_STRATEGIES_STORAGE_KEY,
  'saved_screeners',
];

function hasPersistedWorkspaceState() {
  if (typeof window === 'undefined') return false;
  try {
    return RESUMABLE_WORKSPACE_KEYS.some((key) => Boolean(window.localStorage.getItem(key)));
  } catch {
    return false;
  }
}

const preloadLauncher = () => {
  void import('./Launcher').catch(() => undefined);
  new Image().src = '/launcher-artwork.jpg';
};
const sessionsModule = () => import('../platform/sessions/workspaceSessions');
const preloadNaming = () => { void sessionsModule().catch(() => undefined); };
const preloadSessions = () => { void import('./LaunchSessions').catch(() => undefined); };
const LaunchSessions = lazy(() => import('./LaunchSessions'));
const OpenSessionsList = lazy(() => import('../platform/sessions/OpenSessionsList'));

// Fixed once, so a re-render such as a logo upload cannot make them jump.
const LAUNCH_PARTICLES = Array.from({ length: 50 }, (_, index) => ({
  left: `${(index * 61.8) % 100}%`,
  top: `${(index * 38.2) % 100}%`,
  animationDuration: `${5 + (index * 7) % 5}s`,
  opacity: 0.1 + ((index * 13) % 10) / 20,
}));

/** The fall behind the start screen moves as it opens and while the operator is there, then rests where it is. Left
 * running, it redrew the whole window behind the glass for as long as the app stood on this screen: about a third of a
 * processor core and as much again in the window server, measured on 30 Nov 2026. At rest nothing is redrawn. */
const REST_AFTER_MS = 8_000;
function LaunchFall() {
  const [moving, setMoving] = React.useState(true);
  React.useEffect(() => {
    // Minus infinity: a start screen drawn within half a second of loading must still set its first rest timer. With zero
    // it never did, and the fall ran for as long as the app stood here (27% of a core, 1 Dec 2026).
    let timer = 0, woken = Number.NEGATIVE_INFINITY;
    const rest = () => { window.clearTimeout(timer); setMoving(false); };
    const wake = () => {
      const now = performance.now();
      if (now - woken < 500 || document.hidden) return;
      woken = now;
      window.clearTimeout(timer);
      timer = window.setTimeout(rest, REST_AFTER_MS);
      setMoving(true);
    };
    const visible = () => document.hidden ? rest() : wake();
    wake();
    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('keydown', wake);
    window.addEventListener('blur', rest);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('keydown', wake);
      window.removeEventListener('blur', rest);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  return <div className="launch-fall absolute inset-0 opacity-20 pointer-events-none" data-resting={moving ? undefined : 'true'} aria-hidden="true">
    {LAUNCH_PARTICLES.map((style, index) => <div key={index} className="launch-particle absolute bg-cyan-500/50 w-[1px] h-4 rounded-full" style={style} />)}
  </div>;
}

export default function LaunchScreen() {
  const navigate = useNavigate();
  const openWindow = useAppStore(state => state.openWindow);
  const storage = useAppStore(state => state.storage);
  const customLogo = useAppStore(state => state.customLogo);
  const desktopLauncher = typeof window !== 'undefined' ? (window as Window & { desktopSetup?: object }).desktopSetup : undefined;
  const [hasOtherPersistedData, setHasOtherPersistedData] = React.useState(hasPersistedWorkspaceState);
  // Null until Memory answered: "Nothing to resume yet" stood on the card for a moment and then turned into a place.
  const [hasMemory, setHasMemory] = React.useState<boolean | null>(null);
  const [resumeRoute] = React.useState(lastWorkspaceRoute);
  // Only warm the SDK when this window is returning to World Map. Neither the
  // Google script nor the route chunk needs to wait for dashboard effects.
  React.useEffect(() => {
    if ((lastWindowRoute() || resumeRoute) !== '/dashboard/world-map') return;
    let active = true;
    const warm = () => void import('../platform/navigation/routePreloader').then(routes => {
      if (active) routes.prefetchRouteModuleOnIntent('world-map');
    }).catch(() => undefined);
    warm();
    const unsubscribe = subscribeRuntimeEnv(warm);
    return () => { active = false; unsubscribe(); };
  }, [resumeRoute]);
  const [sessionsOpen, setSessionsOpen] = React.useState(false);
  // The name of the session Resume opens, and how many are kept. Read again after a rename in Sessions.
  const [named, setNamed] = React.useState(namedSessionSummary);
  const refreshNamed = () => setNamed(namedSessionSummary());
  const [naming, setNaming] = React.useState<string | null>(null);
  const [suggested, setSuggested] = React.useState('Name this session');
  const nameSession = () => { setNaming(''); void sessionsModule().then(sessions => setSuggested(sessions.suggestedSessionName(new Date(), sessions.readWorkspaceSessions().sessions.map(item => item.name)))).catch(() => undefined); };
  const initiateButton = React.useRef<HTMLButtonElement>(null);
  const stopNaming = () => { setNaming(null); requestAnimationFrame(() => initiateButton.current?.focus()); };
  const sessionsButton = React.useRef<HTMLButtonElement>(null);
  const [resumeMap] = React.useState(() => resumeRoute === '/dashboard/neural-map' ? currentMapSession(localStorage) : undefined);
  const [resumeChat, setResumeChat] = React.useState<{id: string; title: string} | null>(null);
  React.useEffect(() => {
    if (resumeRoute !== '/dashboard/intel-search') return;
    let id: string | null = null;
    try { id = localStorage.getItem('intel-research-last-chat:intel-search') || localStorage.getItem('intel-search-last-research-chat'); } catch { return; }
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) return;
    const controller = new AbortController();
    void import('../features/ask-ai/ui/research/conversationClient').then(({conversationClient}) => conversationClient.summary(id!, AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]))).then(chat => {
      if (!controller.signal.aborted && !chat.archived) setResumeChat({id: chat.id, title: chat.title});
    }).catch(() => undefined);
    return () => controller.abort();
  }, [resumeRoute]);
  const openSavedTarget = (target: SessionLaunch) => {
    const routeId = target.kind === 'research' ? 'intel-search' : 'neural-map';
    const state = useAppStore.getState();
    const floating = state.windows.find(item => item.type === routeId);
    if (floating) {
      // Replace navigation data rather than retaining a prior source/root command.
      state.updateWindow(floating.id, {data: {sessionLaunch: target}});
      state.restoreWindow(floating.id); state.focusWindow(floating.id);
      navigate('/dashboard/' + routeId);
      return;
    }
    navigate('/dashboard/' + routeId, {state: {sessionLaunch: target}});
  };
  const sessionsTrigger = React.useRef<HTMLButtonElement | null>(null);
  const showSessions = (event: React.MouseEvent<HTMLButtonElement>) => {
    sessionsTrigger.current = event.currentTarget;
    setSessionsOpen(true);
  };
  const closeSessions = () => {
    setSessionsOpen(false);
    refreshNamed();
    requestAnimationFrame(() => {
      // The running task may finish, or the window may change size, while the dialog is open.
      const trigger = sessionsTrigger.current;
      (trigger?.isConnected && trigger.getClientRects().length ? trigger : sessionsButton.current)?.focus();
      sessionsTrigger.current = null;
    });
  };
  // The session's own Memory switches are set as it opens; a refused change leaves them as they were. Read when needed, so
  // the first bundle does not carry the Memory adapter.
  // A second window leaves the app-wide Memory switches as the first window set them: they apply to every open session.
  const applySession = (key: string | null) => { if (isSecondWindow()) return; void import('../platform/sessions/sessionSettings').then(settings => settings.applySessionSettings(key)).catch(() => import('../platform/notifications/notify').then(({ notify }) => { notify({ featureId: 'system', level: 'warning', title: 'The Memory switches of this session were not set', message: 'The switches from before are still on. Open the session again to try once more.' }); })).catch(() => undefined); };
  const openSessions = useOpenSessions();
  const openSession = (session: LaunchSession) => {
    // A session that is open already, in another window or out of sight, comes to the front as it is. It is not opened twice.
    const live = session.kind === 'session' ? openSessions.find(item => !item.here && item.session === session.key.slice('session:'.length)) : undefined;
    if (live) { setSessionsOpen(false); void showOpenSession(live, true).then(shown => { if (!shown) openHere(session); }); return; }
    openHere(session);
  };
  const openHere = (session: LaunchSession) => {
    setSessionsOpen(false); applySession(session.key);
    void sessionsModule().then(sessions => { if (session.kind === 'session') sessions.openWorkspaceSession(session.key.slice('session:'.length)); else sessions.leaveWorkspaceSession(); }).catch(() => undefined);
    if (session.target) openSavedTarget(session.target); else navigate(session.route || '/dashboard');
  };
  const start = (route: string) => { applySession(null); navigate(route); };
  const begin = (name: string) => { void sessionsModule().then(sessions => { applySession('session:' + sessions.startWorkspaceSession(name).id); navigate('/dashboard'); }).catch(() => start('/dashboard')); };
  const resume = () => {
    if (named.active) { void sessionsModule().then(sessions => { const active = sessions.activeWorkspaceSession(); if (active) { const here = windowSessionId() === active.id ? lastWindowRoute() || active.route : active.route; openSession({ key: 'session:' + active.id, title: active.name, detail: '', kind: 'session', route: here, ...(active.target && here === active.route ? { target: active.target } : {}) }); } else start(resumeRoute || '/dashboard'); }).catch(() => start(resumeRoute || '/dashboard')); return; }
    if (resumeMap) return openSession(resumeMap);
    if (resumeChat) return openSession({ key: 'research:' + resumeChat.id, title: resumeChat.title, detail: '', kind: 'research', target: { kind: 'research', conversationId: resumeChat.id } });
    start(resumeRoute || '/dashboard');
  };
  // A window opened for a session (Sessions › Open in another window) opens it at once, or asks for a new one's name.
  React.useEffect(() => {
    const key = takeOpenSessionRequest();
    if (!key) return;
    if (key === 'new') { nameSession(); return; }
    void sessionsModule().then(sessions => {
      const found = sessions.readWorkspaceSessions().sessions.find(item => 'session:' + item.id === key);
      if (found) openSession({ key, title: found.name, detail: '', kind: 'session', route: found.route, ...(found.target ? { target: found.target } : {}) });
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A chat's title is its first question, too long for the card's one quiet line: the card names the place and the
  // tooltip gives the title.
  const resumeName = named.active ? named.active : resumeMap ? resumeMap.title : resumeChat ? `${workspaceRouteLabel('/dashboard/intel-search')} chat` : resumeRoute ? workspaceRouteLabel(resumeRoute) : 'Command Center';
  const hasSessionData = Object.values(storage).some((items) => items.length > 0) || hasOtherPersistedData || Boolean(hasMemory) || Boolean(resumeRoute) || Boolean(named.active);

  React.useEffect(() => {
    let here = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4_000);
    void hasRetainedMemory(controller.signal).catch(() => false).then((retained) => { if (here) setHasMemory(retained); }).finally(() => window.clearTimeout(timeout));
    return () => { here = false; controller.abort(); window.clearTimeout(timeout); };
  }, []);

  React.useEffect(() => {
    if (!desktopLauncher) return;
    return scheduleOwnedIdleTask(preloadLauncher, 1_500, 2_000);
  }, [desktopLauncher]);
  React.useEffect(() => scheduleOwnedIdleTask(() => { preloadSessions(); preloadNaming(); }, 600, 1_500), []);
  // The drawings of the app behind this screen are practised here, while the person reads (platform/drawingRehearsal.ts).
  React.useEffect(() => scheduleOwnedIdleTask(() => { void import('../platform/drawingRehearsal').then(part => part.rehearseWhenStill(), () => undefined); }, 300, 1_000), []);

  React.useEffect(() => {
    const refreshPersistedState = () => setHasOtherPersistedData(hasPersistedWorkspaceState());
    window.addEventListener('storage', refreshPersistedState);
    return () => window.removeEventListener('storage', refreshPersistedState);
  }, []);

  return (
    <div className="launch-home liquid-shell liquid-app-scope min-h-screen text-slate-300 flex flex-col items-center justify-center relative overflow-hidden font-sans">
      <LaunchFall />

      <div className="launch-stack z-10 flex flex-col items-center w-full max-w-4xl px-6 -translate-y-5">
        {/* Logo */}
        <div className="launch-logo-btn relative flex items-center justify-center">
          <img
            src={customLogo || "/logo-512.png"}
            srcSet={customLogo ? undefined : "/logo-256.png 256w, /logo-512.png 512w, /logo.png 1024w"}
            sizes="352px"
            onError={(event) => {
              if (!customLogo && !event.currentTarget.dataset.originalFallback) {
                event.currentTarget.dataset.originalFallback = 'true';
                event.currentTarget.removeAttribute('srcset');
                event.currentTarget.src = '/logo.png';
              }
            }}
            alt="God's Eye Logo"
            data-app-mark={customLogo ? undefined : 'large'}
            loading="eager"
            decoding="async"
            fetchPriority="high"
            draggable={false}
            className="launch-logo-img"
          />
        </div>

        {/* Title */}
        <h1 className="launch-title mb-3 -mt-[5.5rem]">
          GOD'S EYE
        </h1>
        
        <div className="mb-5 text-center text-xs font-semibold uppercase tracking-[0.28em] text-slate-400/80">
          <span>Preview</span>
        </div>

        {/* Three cards of one height, each a name over one quiet line (owner, 30 Nov 2026). Naming a session happens inside
            its card, so nothing moves. */}
        <div className="launch-cards">
          <button type="button" className="launch-card liquid-hover liquid-glass group" disabled={!hasSessionData} aria-disabled={!hasSessionData}
            title={!hasSessionData ? undefined : resumeChat && !named.active && !resumeMap ? resumeChat.title : named.active || resumeMap || !resumeRoute ? resumeName : `Continue in ${resumeName}`} onClick={resume}>
            <History className="launch-card-icon"/><span className="launch-card-text"><h2 className="launch-card-title">RESUME</h2><small>{hasSessionData ? resumeName : hasMemory === null ? '\u00a0' : 'Nothing to resume yet'}</small></span><ChevronRight className="launch-card-arrow"/>
          </button>
          {naming === null
            ? <button ref={initiateButton} type="button" className="launch-card liquid-hover liquid-glass group" onPointerEnter={preloadNaming} onFocus={preloadNaming} onClick={nameSession}>
              <LayoutDashboard className="launch-card-icon"/><span className="launch-card-text"><h2 className="launch-card-title">INITIATE</h2><small>Name a new session</small></span><ChevronRight className="launch-card-arrow"/>
            </button>
            : <form className="launch-card liquid-glass launch-card-naming" onSubmit={event => { event.preventDefault(); begin(naming); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); stopNaming(); } }}
              onBlur={event => { if (!naming && !event.currentTarget.contains(event.relatedTarget as Node | null)) setNaming(null); }}>
              <LayoutDashboard className="launch-card-icon"/>
              <label className="launch-card-text"><small>New session</small><input autoFocus aria-label="Session name" maxLength={80} value={naming} placeholder={suggested} onChange={event => setNaming(event.target.value)}/></label>
              <button type="submit" className="launch-card-go" aria-label="Start session" title="Start"><ChevronRight/></button>
            </form>}
          <button ref={sessionsButton} type="button" className="launch-card liquid-hover liquid-glass group" aria-haspopup="dialog" onPointerEnter={preloadSessions} onFocus={preloadSessions} onClick={showSessions}>
            <Library className="launch-card-icon"/><span className="launch-card-text"><h2 className="launch-card-title">SESSIONS</h2><small>{named.count ? `${named.count} named` : 'Saved work'}</small></span><ChevronRight className="launch-card-arrow"/>
          </button>
        </div>
      </div>

      <LaunchRunningWork sessions={openSessions} onSessions={showSessions} />

      {sessionsOpen && <React.Suspense fallback={null}><LaunchSessions onClose={closeSessions} onOpen={openSession} onBrowse={() => {setSessionsOpen(false); navigate('/dashboard/files');}}/></React.Suspense>}

      {/* Footer */}
      <div className="launch-footer absolute bottom-[4.5rem] flex w-full justify-center gap-3 text-xs font-semibold uppercase tracking-widest text-slate-500">
        <button 
          onClick={() => {
            openWindow('settings', 'Settings', null, { width: 800, height: 600 });
          }}
          className="liquid-pill flex items-center gap-2 rounded-2xl px-5 py-3 transition-colors hover:text-slate-300"
        >
          <Settings className="w-4 h-4" />
          Settings
        </button>
        {desktopLauncher && <button type="button" className="liquid-pill flex items-center gap-2 rounded-2xl px-5 py-3 transition-colors hover:text-slate-300" onPointerEnter={preloadLauncher} onFocus={preloadLauncher} onClick={() => navigate('/launcher')}><Rocket className="w-4 h-4"/>Launcher</button>}
      </div>
    </div>
  );
}

/** Work that keeps running while the person is here (a window's answer, a look-up, a server job). It goes on when they open
 * a session; the Memory switches of the session they open apply to what it saves from then on. */
function LaunchRunningWork({ sessions, onSessions }: { sessions: ReturnType<typeof useOpenSessions>, onSessions: React.MouseEventHandler<HTMLButtonElement> }) {
  const running = useRunningWorkList(), elsewhere = sessions.filter(item => !item.here && (item.background || item.running.length));
  // Sessions that go on without the person: what they work on, Open and Stop (owner, 26 Dec 2026).
  if (elsewhere.length) {
    const count = elsewhere.reduce((sum, item) => sum + item.running.length, 0);
    const heading = count ? 'Working now' : 'Open sessions';
    const quantity = count || elsewhere.length;
    const unit = count ? 'task' : 'session';
    return <section className="launch-open-sessions" aria-label={heading}>
      <button type="button" className="launch-work-summary" aria-haspopup="dialog"
        onClick={onSessions} onPointerEnter={preloadSessions} onFocus={preloadSessions}>
        {count > 0 && <span className="running-work-ring" aria-hidden="true"/>}
        <strong>{heading}</strong>
        <span>{quantity} {unit}{quantity === 1 ? '' : 's'}</span>
        <ChevronRight size={16} aria-hidden="true"/>
      </button>
      <div className="launch-work-details">
        <h2>{heading}</h2>
        <React.Suspense fallback={null}><OpenSessionsList sessions={elsewhere} inPlace/></React.Suspense>
      </div>
    </section>;
  }
  if (!running.length) return null;
  const now = Date.now();
  return <p className="launch-running" role="status">
    <span className="running-work-ring" aria-hidden="true"/>
    <span>Still running: {running.map(item => `${item.label} (${runningFor(item.startedAt, now)})`).join(', ')}. It keeps running when you open a session.</span>
  </p>;
}
