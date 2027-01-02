import './sidebarNavigation.css';
import React, { Suspense, useMemo, useState } from 'react';
import { lazy } from '../../platform/lazyView';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/useAppStore';
import { IconAlerts as Bell, IconEye as Eye, IconEyeOff as EyeOff, IconInvestigations as FolderSearch, IconPanelClose as PanelLeftClose, IconPanelOpen as PanelLeftOpen, IconPlus as Plus, IconSessions as SquareStack, IconWindows as WindowsMark, IconSettings as Settings } from '../../shared/ui/appIcons';
import { useOtherSessions } from '../../platform/sessions/openSessions';
import { useNotificationStore } from '../../store/useNotificationStore';
import { useHubCounts } from '../../features/external-apps/runtime/hub';
import SidebarFlyout from './SidebarFlyout';
import { closeWindowSmoothly } from '../../platform/windowMotion';
import { scheduleOwnedIdleTask } from '../../utils/ownedIdleTask';
import { setWindowOverview, useWindowOverview } from '../../platform/windows/windowOverview';
import { useSidebarInFront } from './sidebarFront';
import { SIDEBAR_PRESENTATION_SECTIONS } from '../../platform/featurePresentationRegistry';
import { createMemoryRequestId, markMemory, MEMORY_PERF_MARKS, rememberMemoryRequestId } from '../../utils/memoryPerfMarks';
import { prefetchRouteModuleOnIntent } from '../../platform/navigation/routePreloader';
import {selectInvestigation,useActiveInvestigationId} from '../../features/investigations/ui/investigationSelection';
import { useCompactViewport } from '../../hooks/useCompactViewport';
import { SidebarWindowBead, useRailLabel } from './SidebarWindowOpener';
import { preloadWindowContent } from '../windows/WindowManager';
import { measureSidebarFoot, playSidebarMotion, SIDEBAR_CLOSED, SIDEBAR_OPEN, SIDEBAR_REHEARSAL, type SidebarFootPlace } from './sidebarMotion';
import { useRunningWorkList } from '../../platform/sessions/runningWork';
import { useAlertCounts } from '../../features/alerts/runtime/alertSignals';
import '../../platform/sessions/runningWork.css';
import { setSidebarRoom } from '../ui/dockRoom';

// The collapsed rail's label loads when the sidebar collapses, not with the app.
const SidebarRailLabel = lazy(() => import('./SidebarRailLabel'));

// The panels at the foot of the sidebar: fetched when the pointer comes near, drawn in the frame of the click.
const ShortcutsPopup = lazy(() => import('./ShortcutsPopup'));
const InvestigationWorkspace = lazy(() => import('../../features/investigations/ui/InvestigationWorkspace'));
const SidebarNotificationsPanel = lazy(() => import('./SidebarNotificationsPanel'));
const SessionsPanel = lazy(() => import('../../platform/sessions/SessionsPanel'));
/** Runs a part that is not start-up code, a moment after the start. Returns the way to call it off. */
function whenLoaded<T>(load: () => Promise<T>, run: (part: T) => () => void) {
  let off = false, stop = () => {};
  const cancel = scheduleOwnedIdleTask(() => { void load().then(part => { if (!off) stop = run(part); }, () => undefined); }, 500, 1_000);
  return () => { off = true; cancel(); stop(); };
}
const preloadWindowOverview = () => { void import('../windows/WindowOverview'); };
const preloadSettingsModal = () => { void import('../modals/SettingsModal'); };
const menuItems = SIDEBAR_PRESENTATION_SECTIONS;
/** The sidebar is 13.5 rem open (the longest name plus its window bead, 6 Dec 2026) and 4.75 rem closed. */
const COLLAPSED_REM = 4.75;
// Motion is marked on <html> as a plain attribute (a `:root:has(...)` rule made every DOM insertion re-check the document).
const markSidebarMotion = (moving: boolean) => {
  if (moving) document.documentElement.dataset.sidebarMotion = 'true'; else delete document.documentElement.dataset.sidebarMotion;
};

const isInsideRailLabel = (node: EventTarget | null) => node instanceof Element && Boolean(node.closest('.sidebar-rail-label'));

export default function Sidebar() {
  const activeInvestigation=useActiveInvestigationId();
  const investigationTrigger=React.useRef<HTMLButtonElement>(null);
  React.useEffect(()=>{const open=(event:Event)=>{const id=(event as CustomEvent<{conversationId?:string}>).detail?.conversationId;if(id)selectInvestigation(id);setIsShortcutsOpen(false);setIsNotificationsOpen(false);setIsInvestigationOpen(true);};window.addEventListener('gods-eye:open-investigation',open);return()=>window.removeEventListener('gods-eye:open-investigation',open);},[]);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const isCompactViewport = useCompactViewport();
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isInvestigationOpen, setIsInvestigationOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  // Open sessions. The button always stands here (26 Dec 2026): it came only with a second session, and nothing said how to open one.
  const otherSessions = useOtherSessions();
  const [isSessionsOpen, setIsSessionsOpen] = useState(false);
  const sessionsTrigger = React.useRef<HTMLButtonElement>(null);
  const closeSessions = React.useCallback(() => { setIsSessionsOpen(false); sessionsTrigger.current?.focus(); }, []);
  // One sidebar panel at a time: another panel opening closes this one.
  React.useEffect(() => { if (isShortcutsOpen || isInvestigationOpen || isNotificationsOpen) setIsSessionsOpen(false); }, [isShortcutsOpen, isInvestigationOpen, isNotificationsOpen]);
  const notificationsTrigger = React.useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  // Switching screens closes the notifications menu (26 Nov 2026: it stayed open over the next screen).
  React.useEffect(() => { setIsNotificationsOpen(false); }, [pathname]);
  // Escape or the close button returns focus to the bell; a screen change leaves focus on the new screen.
  const closeNotifications = React.useCallback(() => { setIsNotificationsOpen(false); notificationsTrigger.current?.focus(); }, []);
  const closeInvestigation = React.useCallback(() => { setIsInvestigationOpen(false); investigationTrigger.current?.focus(); }, []);
  const openWindow = useAppStore(state => state.openWindow);
  const closeWindow = useAppStore(state => state.closeWindow);
  const windowTokens = useAppStore(useShallow(state => state.windows.map(w => `${w.type}|${w.id}|${w.isMinimized ? 1 : 0}`)));
  const privacyBlur = useAppStore(state => state.privacyBlur);
  // Unread alerts beside Alerts (7 Dec 2026): the watcher's event stream keeps the count; no request from here.
  const alertCounts = useAlertCounts();
  // Running work, by feature: its row says so (owner, 6 Dec 2026: "Running work should flag a user that things are running").
  const running = useRunningWorkList();
  const workByFeature = useMemo(() => { const found = new Map<string, string[]>(); for (const item of running) { const where = item.host.kind === 'app' ? item.feature : item.host.feature || item.feature; found.set(where, [...(found.get(where) || []), item.label]); } return found; }, [running]);
  const togglePrivacyBlur = useAppStore(state => state.togglePrivacyBlur);
  const customLogo = useAppStore(state => state.customLogo);
  // The bell counts what its panel lists: unread notices, and waiting mail and messages once each.
  const inboxCounts = useHubCounts(), unreadNotices = useNotificationStore((state) => state.history.filter((notification) => !notification.readAt && notification.action?.type !== 'hub').length);
  const unreadNotifications = unreadNotices + inboxCounts.total;
  // In small windows, borrow space over the page while choosing a section. The
  // feature viewport and the desktop preference stay put when the drawer opens.
  const [peek, setPeek] = useState(false);
  const compactOpen = isCompactViewport && peek;
  const sidebarCollapsed = isCompactViewport ? !peek : isCollapsed;
  const railSpace = isCompactViewport || isCollapsed;
  // The window dock keeps to the right of the sidebar, open or collapsed.
  React.useLayoutEffect(() => { setSidebarRoom(railSpace ? COLLAPSED_REM : 13.5); return () => setSidebarRoom(0); }, [railSpace]);
  // The collapsed rail shows a row's name, with Open in window, in a label beside the rail.
  const railLabel = useRailLabel(sidebarCollapsed);
  React.useEffect(() => { if (sidebarCollapsed) void SidebarRailLabel.preload(); }, [sidebarCollapsed]);
  // Pointing at Open in window fetches the window's content host and the feature together, so the window opens without
  // waiting for one and then the other.
  const windowIntent = (type: string) => { void preloadWindowContent(); prefetchRouteModuleOnIntent(type); };
  // Expanding and collapsing (sidebarMotion.ts): the page lays out once, at the click, and every moving part follows one
  // 320 ms clock off the main thread. While it moves, the panel keeps its open layout and is clipped to the edge.
  const shellRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => { setPeek(false); }, [pathname, isCompactViewport]);
  React.useEffect(() => {
    if (!compactOpen || isNotificationsOpen || isSessionsOpen || isInvestigationOpen || isShortcutsOpen) return;
    const shell = shellRef.current;
    if (!shell) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !shell.contains(event.target)) setPeek(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setPeek(false);
      shell.querySelector<HTMLButtonElement>('[data-testid="sidebar-toggle"]')?.focus();
    };
    const host = shell.ownerDocument;
    host.addEventListener('pointerdown', dismiss, true);
    host.addEventListener('focusin', dismiss);
    host.addEventListener('keydown', escape, true);
    return () => {
      host.removeEventListener('pointerdown', dismiss, true);
      host.removeEventListener('focusin', dismiss);
      host.removeEventListener('keydown', escape, true);
    };
  }, [compactOpen, isNotificationsOpen, isSessionsOpen, isInvestigationOpen, isShortcutsOpen]);
  const [motion, setMotion] = useState<{ from: number; to: number; foot: SidebarFootPlace | null; rehearse?: boolean } | null>(null);
  const moving = motion !== null;
  const finishMotion = React.useRef<() => void>(() => {});
  React.useLayoutEffect(() => {
    const root = shellRef.current;
    if (!motion || !root) return;
    markSidebarMotion(true);
    const played = playSidebarMotion({ ...motion, root });
    let done = false, live = true;
    finishMotion.current = () => { if (!done) played.finish(); };
    // Each part holds its last frame until the commit that draws the rest form (this effect's cleanup releases them).
    void played.finished.then(() => { done = true; if (live) setMotion(null); });
    // A finished, replaced or unmounted motion lets go of its parts in the commit that changes the sidebar; a replaced one
    // completes first, and the next one (if any) marks itself again in the same commit.
    return () => { live = false; if (!done) played.finish(); done = true; played.release(); markSidebarMotion(false); };
  }, [motion]);
  // The first moves of a new build waited for the graphics system: they are practised once, where the sidebar stands.
  const standsAt = React.useRef(0);
  standsAt.current = sidebarCollapsed ? SIDEBAR_CLOSED : SIDEBAR_OPEN;
  React.useEffect(() => whenLoaded(() => import('../../platform/drawingRehearsal'), rehearsal => rehearsal.rehearseWhenStill(() => setMotion(now => now ?? { from: standsAt.current - SIDEBAR_REHEARSAL, to: standsAt.current, foot: measureSidebarFoot(shellRef.current), rehearse: true }), 1_800)), []);
  const windowByType = useMemo(() => {
    const map = new Map<string, string>();
    windowTokens.forEach((token) => {
      const [type, id] = token.split('|');
      if (type && id) map.set(type, id);
    });
    return map;
  }, [windowTokens]);

  const settingsWindowId = windowByType.get('settings');
  const allMenuItems = useMemo(() => menuItems.flatMap((section) => section.items), []);

  React.useEffect(() => {
    if (!isCompactViewport) return;
    setIsSessionsOpen(false);
    setIsShortcutsOpen(false);
    setIsInvestigationOpen(false);
    setIsNotificationsOpen(false);
  }, [isCompactViewport]);

  React.useEffect(() => {
    // One at a time once the screen has settled, so none of the six waits for code when it is pressed.
    const work = [SidebarNotificationsPanel.preload, ShortcutsPopup.preload, InvestigationWorkspace.preload, preloadSettingsModal];
    let timer = window.setTimeout(function next() { work.shift()?.(); if (work.length) timer = window.setTimeout(next, 250); }, 900);
    return () => window.clearTimeout(timer);
  }, []);


  // The open feature's row is always whole in the list: a feature opened from elsewhere can sit half under the foot.
  const navigation = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    const list = navigation.current, row = list?.querySelector<HTMLElement>('.sidebar-nav-item[aria-current="page"]')?.parentElement;
    if (!list || !row) return;
    const space = 8, box = list.getBoundingClientRect(), at = row.getBoundingClientRect(), scale = list.offsetHeight ? box.height / list.offsetHeight : 1;
    const under = at.bottom + space - box.bottom, over = box.top + space - at.top;
    if (under > 0) list.scrollTop += under / scale; else if (over > 0) list.scrollTop -= over / scale;
  }, [pathname]);

  const overviewOpen = useWindowOverview();
  const inFront = useSidebarInFront(shellRef);
  const handleSettingsClick = () => {
    // Settings behind other windows comes to the front; in front, the same press closes it.
    if (settingsWindowId && useAppStore.getState().activeWindowId !== settingsWindowId) {
      useAppStore.getState().restoreWindow(settingsWindowId);
      useAppStore.getState().focusWindow(settingsWindowId);
    } else if (settingsWindowId) {
      closeWindowSmoothly(settingsWindowId, closeWindow);
    } else {
      openWindow('settings', 'Settings', null, { width: 800, height: 600 });
    }
  };

  const handleIconClick = (e: React.MouseEvent, item: any) => {
    e.preventDefault();
    e.stopPropagation();
    
    const type = item.path === '/dashboard' ? 'dashboard' : item.path.replace('/dashboard/', '');
    if (!type) return;

    const existingWindowId = windowByType.get(type);
    
    if (existingWindowId) {
      closeWindowSmoothly(existingWindowId, closeWindow);
    } else {
      const requestId = createMemoryRequestId();
      rememberMemoryRequestId(requestId);
      markMemory(MEMORY_PERF_MARKS.click, { route: type, requestId });
      openWindow(type, item.name);
    }
  };

  const handleAppClick = (e: React.MouseEvent, item: any) => {
    if (compactOpen) setPeek(false);
    const type = item.path === '/dashboard' ? 'dashboard' : item.path.replace('/dashboard/', '');
    if (!type) return;

    const existingWindowId = windowByType.get(type);
    if (existingWindowId) {
      // Pop in: close window and let NavLink navigate to route
      closeWindow(existingWindowId);
    } else if (pathname === item.path && (type === 'world-map' || type === 'neural-map')
      && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
      // Preserve the current map view. Replacing the same location wakes every route subscriber.
      e.preventDefault();
    }
  };

  const handleSidebarToggle = () => {
    setIsSessionsOpen(false);
    setIsShortcutsOpen(false);
    setIsInvestigationOpen(false);
    setIsNotificationsOpen(false);
    // A second press while the sidebar moves completes the first motion, then starts the next from rest.
    finishMotion.current();
    const from = sidebarCollapsed ? SIDEBAR_CLOSED : SIDEBAR_OPEN, to = sidebarCollapsed ? SIDEBAR_OPEN : SIDEBAR_CLOSED;
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) setMotion({ from, to, foot: measureSidebarFoot(shellRef.current) });
    railLabel.hide(true);
    if (isCompactViewport) setPeek(!peek);
    else setIsCollapsed(!isCollapsed);
  };

  const showRailLabel = (row: HTMLElement, item: { name: string; path: string }, type: string) => {
    if (!type) return;
    railLabel.show({
      key: type, name: item.name, open: windowByType.has(type), row,
      onToggle: event => handleIconClick(event, item),
      onNavigate: () => row.querySelector<HTMLAnchorElement>('a')?.click(),
      onIntent: () => windowIntent(type),
    });
  };

  // Built on each render, so the label's action reads the current window state (open or close).
  const railItem = railLabel.target ? allMenuItems.find(item => (item.path === '/dashboard' ? 'dashboard' : item.path.replace('/dashboard/', '')) === railLabel.target!.key) : undefined;
  const railTarget = railLabel.target && railItem
    ? { ...railLabel.target, open: windowByType.has(railLabel.target.key), onToggle: (event: React.MouseEvent) => handleIconClick(event, railItem) }
    : null;

  const renderSidebarPanel = (collapsed: boolean, narrow: boolean) => (
	    <div className="sidebar-panel flex h-full flex-col overflow-hidden font-sans" data-folded={collapsed || undefined}>
	      
		      {/* Header */}
	      <Link to="/" aria-label="God’s Eye home" className="sidebar-head relative z-10 flex h-20 shrink-0 items-center justify-center overflow-hidden border-b border-cyan-200/10">
	        <div className={`sidebar-logo pointer-events-none absolute top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center transition-[opacity,transform] ease-[cubic-bezier(0.22,1,0.36,1)] ${collapsed ? 'scale-100 opacity-100 duration-[240ms] delay-[80ms]' : 'scale-90 opacity-0 duration-[160ms] delay-0'}`}>
	          {/* EXACT Logo image uploaded by user */}
	          <div className="relative flex h-full w-full shrink-0 items-center justify-center">
	            <img 
	              src={customLogo || "/logo-128.png"}
	              srcSet={customLogo ? undefined : "/logo-128.png 128w, /logo-256.png 256w, /logo-512.png 512w, /logo.png 1024w"}
	              sizes="96px"
	              alt="God's Eye Logo"
	              data-app-mark={customLogo ? undefined : ''}
	              loading="eager"
	              decoding="async"
	              fetchPriority="high"
	              className="absolute left-1/2 top-1/2 h-24 w-24 max-w-none -translate-x-1/2 -translate-y-1/2 object-cover opacity-90 drop-shadow-[0_0_8px_rgba(105,220,255,0.36)]"
	              style={{ mixBlendMode: 'screen' }}
	              onError={(e) => {
	                if (!customLogo && !e.currentTarget.dataset.originalFallback) {
	                  e.currentTarget.dataset.originalFallback = 'true';
	                  e.currentTarget.removeAttribute('srcset');
	                  e.currentTarget.src = '/logo.png';
	                  return;
	                }
	                e.currentTarget.style.display = 'none';
	                e.currentTarget.parentElement?.classList.add('fallback-sidebar-logo');
	              }}
	            />
	            <style>{`
	              .fallback-sidebar-logo::before {
	                content: '';
	                position: absolute;
	                inset: 2px;
	                border: 2px solid rgba(125,211,252,0.48);
	                border-radius: 50%;
	                box-shadow: 0 0 12px rgba(34,211,238,0.24), inset 0 0 10px rgba(34,211,238,0.18);
	              }
	              .fallback-sidebar-logo::after {
	                content: '';
	                position: absolute;
	                width: 14px;
	                height: 14px;
	                background-color: rgba(125,211,252,0.62);
	                clip-path: polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%);
	                box-shadow: 0 0 8px rgba(34,211,238,0.46);
	              }
	            `}</style>
	          </div>
	        </div>
	        {/* Its box holds the words only: over the panel's round corner the fade would need a drawing of its own. */}
	        <span className={`pointer-events-none absolute whitespace-nowrap inset-x-4 top-1/2 -mt-3 flex h-6 items-center justify-center text-center text-[1rem] font-bold tracking-[0.25em] text-slate-200/90 transition-[opacity,transform,color] ease-[cubic-bezier(0.22,1,0.36,1)] ${collapsed ? '-translate-x-2 scale-[0.98] opacity-0 duration-[160ms] delay-0' : 'translate-x-0 scale-100 opacity-100 duration-[200ms] delay-[60ms]'}`}>GOD'S EYE</span>
	      </Link>

      {/* Navigation */}
      <nav ref={navigation} aria-label="App navigation" data-rail={collapsed && !moving ? '' : undefined} className="sidebar-navigation flex-1 py-2 overflow-y-auto custom-scrollbar">
        <ul className="sidebar-navigation-list" style={{'--sidebar-items':allMenuItems.length} as React.CSSProperties}>
          {allMenuItems.map((item, itemIdx) => {
            const type = item.path === '/dashboard' ? 'dashboard' : item.path.replace('/dashboard/', '');
            const isWindowOpen = type && windowByType.has(type);
            const work = workByFeature.get(type) || [];

            return (
              <li key={item.featureId || itemIdx} className="sidebar-nav-row relative group/sidebar-item" data-rail-label={railLabel.target?.key === type || undefined}
                onPointerEnter={collapsed ? event => showRailLabel(event.currentTarget, item, type) : undefined}
                onPointerLeave={collapsed ? () => railLabel.hide() : undefined}>
                <NavLink
                  to={item.path}
                  end={item.path === '/dashboard'}
                  onPointerEnter={() => prefetchRouteModuleOnIntent(type)}
                  onFocus={event => { prefetchRouteModuleOnIntent(type); if (collapsed && event.currentTarget.matches(':focus-visible')) showRailLabel(event.currentTarget.parentElement!, item, type); }}
                  onBlur={collapsed ? event => { if (!isInsideRailLabel(event.relatedTarget) && !event.currentTarget.parentElement?.matches(':hover')) railLabel.hide(true); } : undefined}
                  onKeyDown={collapsed ? event => {
                    // From a row in the collapsed rail, the right arrow goes to its Open in window action.
                    if (event.key !== 'ArrowRight') return;
                    event.preventDefault();
                    showRailLabel(event.currentTarget.parentElement!, item, type);
                    window.requestAnimationFrame(() => document.querySelector<HTMLElement>('.sidebar-rail-label-window')?.focus());
                  } : undefined}
                  onClick={(e) => handleAppClick(e, item)}
                  data-testid={`sidebar-nav-${type}`}
                  aria-label={work.length ? `${item.name}, ${work.length === 1 ? 'work is running' : `${work.length} pieces of work are running`}` : type === 'alerts' && alertCounts.unseen ? `${item.name}, ${alertCounts.unseen} new` : item.name}
                  title={work.length && !privacyBlur ? `Running: ${work.join(', ')}` : undefined}
                  aria-keyshortcuts={collapsed ? 'ArrowRight' : undefined}
                  className={({ isActive }) =>
                    `sidebar-nav-item flex items-center h-9 text-[13px] relative group ${
                      isActive || isWindowOpen
                        ? 'liquid-active text-cyan-50 border-r-0 mx-2 rounded-[1.25rem]'
                        : 'text-slate-500 hover:text-slate-200 border-r-0 mx-2 rounded-[1.25rem]'
                    }`
                  }
                >
                  {({ isActive }) => <>
                  {/* While the sidebar moves, the selected row's highlight is a fill in a sliding box and a cap. */}
                  {moving && (isActive || isWindowOpen) && <>
                    <span data-sidebar-row-cut="" className="sidebar-row-cut" aria-hidden="true"><span data-sidebar-row-fill="" className="sidebar-row-fill" /></span>
                    <span data-sidebar-row-line-cut="" className="sidebar-row-line-cut" aria-hidden="true"><span data-sidebar-row-line="" className="sidebar-row-line" /></span>
                    <span data-sidebar-row-cap="" className="sidebar-row-cap" aria-hidden="true" />
                  </>}
                  {/* The icon has one place in both widths (the middle of the closed rail's highlight), so it never moves. */}
                  <div className={`${narrow ? 'w-full' : 'w-[3.5rem]'} flex items-center justify-center shrink-0 pointer-events-none`}>
                    <span className="sidebar-nav-icon-box relative w-8 h-8 flex items-center justify-center" aria-hidden="true">
                      <item.icon className="sidebar-nav-icon w-5 h-5" />
                      {work.length > 0 && <span className="sidebar-running-ring" data-testid={`sidebar-running-${type}`} />}
                    </span>
                  </div>
                  {/* One line: the expanded sidebar fits every name. While the sidebar moves the names fade with its edge;
                      nothing is cut at rest. The right padding keeps the name clear of the window bead. */}
                  {!narrow && <span className="sidebar-nav-name min-w-0 flex-1 whitespace-nowrap" aria-hidden={collapsed || undefined}>{item.name}{type === 'alerts' && alertCounts.unseen > 0 && !privacyBlur && <b className="sidebar-nav-count" data-interrupt={alertCounts.unseenInterrupts > 0 || undefined}>{alertCounts.unseen}</b>}</span>}
                  </>}
                </NavLink>
                {!collapsed && !moving && type && (
                  <SidebarWindowBead name={item.name} open={Boolean(isWindowOpen)} onToggle={event => handleIconClick(event, item)} onIntent={() => windowIntent(type)} />
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Footer Actions */}
      <div data-sidebar-foot="" data-moving={moving || undefined} className="sidebar-foot shrink-0 relative">
        {moving && <span data-sidebar-foot-ground="" className="sidebar-foot-ground" style={{minHeight: motion?.foot?.height}} aria-hidden="true"><span data-sidebar-foot-glass="" className="sidebar-foot-glass" /></span>}
        <span data-sidebar-foot-rule="" className="sidebar-foot-rule" aria-hidden="true" />
        <SidebarFlyout open={isShortcutsOpen} from="below">{() => <Suspense fallback={null}><ShortcutsPopup onClose={() => setIsShortcutsOpen(false)} isSidebarCollapsed={collapsed} /></Suspense>}</SidebarFlyout>

        <div data-sidebar-foot-body="" className={collapsed ? 'flex w-[4.625rem] flex-col items-center gap-1.5 px-2 py-4' : `grid grid-cols-4 gap-x-1 gap-y-0 px-2 items-center py-2`}>
          <button data-sidebar-foot-item="" 
            data-testid="sidebar-shortcuts"
            onPointerEnter={ShortcutsPopup.preload}
            onFocus={ShortcutsPopup.preload}
            onClick={() => {
              setIsInvestigationOpen(false);
              setIsNotificationsOpen(false);
              setIsShortcutsOpen(!isShortcutsOpen);
            }}
            className={`sidebar-action-button flex ${collapsed ? 'h-8 w-8' : 'h-10 w-full'} items-center justify-center rounded-xl transition-colors duration-150 ${
              isShortcutsOpen ? 'liquid-active text-cyan-50' : 'liquid-pill text-slate-400 hover:text-cyan-100'
            }`} 
            title="Shortcuts" aria-label="Shortcuts"
          >
            <Plus className={`w-5 h-5 transition-transform duration-300 ${isShortcutsOpen ? 'rotate-45 text-cyan-100' : ''}`} />
          </button>
          <button data-sidebar-foot-item=""
            data-testid="sidebar-investigations"
            ref={investigationTrigger}
            aria-label="Investigation workspace"
            aria-expanded={isInvestigationOpen}
            onPointerEnter={InvestigationWorkspace.preload}
            onFocus={InvestigationWorkspace.preload}
            onClick={() => {
              setIsShortcutsOpen(false);
              setIsNotificationsOpen(false);
              setIsInvestigationOpen(!isInvestigationOpen);
            }}
            className={`sidebar-action-button relative flex ${collapsed ? 'h-8 w-8' : 'h-10 w-full'} items-center justify-center rounded-xl transition-colors duration-150 ${
              isInvestigationOpen ? 'liquid-active text-cyan-50' : 'liquid-pill text-slate-400 hover:text-cyan-100'
            }`}
            title={activeInvestigation?"Investigation workspace · shared scope active":"Investigation workspace"}
          >
            <FolderSearch className={`w-5 h-5 transition-transform duration-300 ${isInvestigationOpen ? 'scale-105 text-cyan-100' : ''}`} />
            {activeInvestigation&&<span className="sidebar-investigation-active" aria-hidden="true"/>}
          </button>
          <button data-sidebar-foot-item=""
            ref={notificationsTrigger}
            data-testid="sidebar-notifications"
            onPointerEnter={SidebarNotificationsPanel.preload}
            onFocus={SidebarNotificationsPanel.preload}
            aria-expanded={isNotificationsOpen}
            onClick={() => {
              setIsShortcutsOpen(false);
              setIsInvestigationOpen(false);
              setIsNotificationsOpen((value) => !value);
            }}
            className={`sidebar-action-button relative !overflow-visible flex ${collapsed ? 'h-8 w-8' : 'h-10 w-full'} items-center justify-center rounded-xl transition-colors duration-150 ${
              isNotificationsOpen ? 'liquid-active text-cyan-50' : 'liquid-pill text-slate-400 hover:text-slate-200'
            }`}
            title="Notifications"
            aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : 'Notifications'}
          >
            <span className="sidebar-bell" data-rail={collapsed || undefined}>
              <Bell className="w-5 h-5" />
              {unreadNotifications > 0 && (
                <span className="sidebar-unread" aria-hidden="true">
                  {unreadNotifications > 99 ? '99+' : unreadNotifications}
                </span>
              )}
            </span>
          </button>
          <button data-sidebar-foot-item=""
            ref={sessionsTrigger}
            data-testid="sidebar-sessions"
            aria-label={otherSessions === 'working' ? 'Open sessions, another one is working' : 'Open sessions'}
            aria-expanded={isSessionsOpen}
            onPointerEnter={SessionsPanel.preload}
            onFocus={SessionsPanel.preload}
            onClick={() => { setIsShortcutsOpen(false); setIsInvestigationOpen(false); setIsNotificationsOpen(false); setIsSessionsOpen(value => !value); }}
            className={`sidebar-action-button flex ${collapsed ? 'h-8 w-8' : 'h-10 w-full'} items-center justify-center rounded-xl transition-colors duration-150 ${
              isSessionsOpen ? 'liquid-active text-cyan-50' : 'liquid-pill text-slate-400 hover:text-slate-200'
            }`}
            title="Open sessions"
          >
            <span className="relative grid h-8 w-8 place-items-center"><SquareStack className={otherSessions === 'working' ? 'w-4 h-4' : 'w-5 h-5'} />{otherSessions === 'working' && <span className="sidebar-running-ring" aria-hidden="true" />}</span>
          </button>
          <button data-sidebar-foot-item=""
            data-testid="sidebar-windows"
            aria-label={windowTokens.length ? `Show all windows, ${windowTokens.length} open` : 'Show all windows'}
            aria-expanded={overviewOpen}
            onPointerEnter={preloadWindowOverview}
            onFocus={preloadWindowOverview}
            onClick={() => {
              setIsShortcutsOpen(false); setIsInvestigationOpen(false); setIsNotificationsOpen(false); setIsSessionsOpen(false);
              if (overviewOpen) document.querySelector<HTMLElement>('.window-overview-done')?.click(); else setWindowOverview(true);
            }}
            className={`sidebar-action-button relative !overflow-visible flex ${collapsed ? 'h-8 w-8' : 'h-10 w-full'} items-center justify-center rounded-xl transition-colors duration-150 ${
              overviewOpen ? 'liquid-active text-cyan-50' : 'liquid-pill text-slate-400 hover:text-slate-200'
            }`}
            title="Show all windows"
          >
            <span className="relative flex h-5 w-5 shrink-0 items-center justify-center !overflow-visible">
              {windowTokens.length ? <span className="sidebar-window-count" aria-hidden="true">{windowTokens.length}</span> : <WindowsMark className="w-5 h-5" />}
            </span>
          </button>
          <button data-sidebar-foot-item="" 
            data-testid="sidebar-settings"
            onPointerEnter={preloadSettingsModal}
            onFocus={preloadSettingsModal}
            onMouseDown={preloadSettingsModal}
            className={`sidebar-action-button flex ${collapsed ? 'h-8 w-8' : 'h-10 w-full'} items-center justify-center rounded-xl transition-colors duration-150 ${
              settingsWindowId ? 'liquid-active text-cyan-50' : 'liquid-pill text-slate-400 hover:text-slate-200'
            }`} 
            title="Settings"
            onClick={handleSettingsClick}
          >
            <Settings className="w-5 h-5" />
          </button>
          <button data-sidebar-foot-item="" 
            data-testid="sidebar-privacy-blur"
            aria-pressed={privacyBlur}
            onClick={togglePrivacyBlur}
            className={`sidebar-action-button flex ${collapsed ? 'h-8 w-8' : 'h-10 w-full'} items-center justify-center rounded-xl transition-colors duration-150 ${
              privacyBlur ? 'bg-red-500/15 text-red-300 border border-red-300/20' : 'liquid-pill text-slate-400 hover:text-slate-200'
            }`} 
            title={privacyBlur ? "Disable Privacy Blur" : "Enable Privacy Blur"}
          >
            <span className="sidebar-action-swap" aria-hidden="true"><Eye className="w-5 h-5" data-shown={!privacyBlur}/><EyeOff className="w-5 h-5" data-shown={privacyBlur}/></span>
          </button>
          <button data-sidebar-foot-item="" 
            data-testid="sidebar-toggle"
            aria-expanded={!collapsed}
            onClick={handleSidebarToggle}
            className={`sidebar-action-button flex ${collapsed ? 'h-8 w-8' : 'h-10 w-full'} items-center justify-center rounded-xl transition-colors duration-150 liquid-pill text-slate-400 hover:text-slate-200`}
            title={collapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          >
            <span className="sidebar-action-swap" aria-hidden="true"><PanelLeftClose className="w-5 h-5" data-shown={!collapsed}/><PanelLeftOpen className="w-5 h-5" data-shown={collapsed}/></span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
	    <div ref={shellRef}
	        className={`sidebar-shell relative ${compactOpen||isInvestigationOpen||isSessionsOpen||isNotificationsOpen||isShortcutsOpen||inFront||overviewOpen?'z-[10040]':'z-40'} m-2 mr-0 h-[calc(100vh-var(--ge-strip,0px)-1rem)] shrink-0 overflow-visible rounded-[36px] sm:m-3 sm:mr-0 sm:h-[calc(100vh-var(--ge-strip,0px)-1.5rem)] ${railSpace ? 'w-[4.75rem]' : 'w-[13.5rem]'}`}
      >
        {/* At rest this box changes nothing; while the sidebar moves it cuts the open-width glass at the edge. */}
        <div data-sidebar-cut="" data-moving={moving || undefined} className="sidebar-cut">
	      <aside data-sidebar-glass="" data-moving={moving || undefined}
          className={`sidebar-glass absolute inset-y-0 left-0 overflow-hidden rounded-[36px] border [contain:layout_paint_style] ${moving || !sidebarCollapsed ? 'w-[13.5rem]' : 'w-[4.75rem]'}`}
        >
          {renderSidebarPanel(sidebarCollapsed, sidebarCollapsed && !moving)}
        </aside>
        </div>
        {/* While it moves: the outline up to the right end, then the right end (see sidebarMotion.ts). They meet and never lie on each other. */}
        {moving && <span data-sidebar-shade-cut="" className="sidebar-shade-cut" aria-hidden="true"><span data-sidebar-shade="" className="sidebar-shade" /></span>}
        {moving && <span data-sidebar-edge="" className="sidebar-edge" aria-hidden="true" />}
        {railTarget && <Suspense fallback={null}><SidebarRailLabel target={railTarget} railRem={COLLAPSED_REM} onHold={railLabel.hold} onLeave={(now?: boolean) => railLabel.hide(now)} /></Suspense>}
        <SidebarFlyout open={isInvestigationOpen}>{() => <Suspense fallback={null}><InvestigationWorkspace onClose={closeInvestigation}/></Suspense>}</SidebarFlyout>
        <SidebarFlyout open={isNotificationsOpen}>{() => <Suspense fallback={null}><SidebarNotificationsPanel onClose={closeNotifications} /></Suspense>}</SidebarFlyout>
        <SidebarFlyout open={isSessionsOpen}>{() => <Suspense fallback={null}><SessionsPanel onClose={closeSessions} /></Suspense>}</SidebarFlyout>
      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .custom-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
      `}</style>
    </div>
  );
}
