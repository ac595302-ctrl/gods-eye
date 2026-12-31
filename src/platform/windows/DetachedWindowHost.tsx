import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { WindowGlyph } from '../../shared/ui/WindowGlyph';
import { useAppStore } from '../../store/useAppStore';
import { currentWindowTitle } from '../featureCompatibility';
import { getWindowIcon } from '../featurePresentationRegistry';
import { createFeatureViewport, FeatureViewportContext } from '../FeatureViewport';
import { askBeforeStopping, stopWorkFor, useStopPrompt, workStoppedBy } from '../sessions/runningWork';
import WindowRenderer from '../../components/windows/WindowRenderer';
import { watchDrawnWindow } from '../../utils/visibilityScheduler';
import { OwnerWindowContext } from './ownerWindow';
import { prepareFeatureHostTransition } from '../windowLeaveGuard';
import { useLocation } from 'react-router-dom';
import { closingAllPoppedOut, forgetPoppedOutWindow, poppedOutWindow, returnPoppedOutWindow } from './popOut';
import './detachedWindow.css';
import { ShellLiquidGlassFilters } from '../../shared/ui/shellDecor';

/** How the OS draws the window's own buttons: inset traffic lights (macOS), drawn over the bar (Windows, Linux), or a
 * browser's own frame. The bar leaves their room free. */
function windowChrome(): 'mac' | 'overlay' | 'browser' {
  if (!('desktopWindows' in globalThis)) return 'browser';
  return /Mac/i.test(navigator.platform) ? 'mac' : 'overlay';
}

/** The app's style sheets, kept the same in the other window's document (a feature loaded later brings its own). */
function mirrorStyles(target: Document): () => void {
  const copies = new Map<Node, Node>();
  const isStyle = (node: Node): node is HTMLElement => node.nodeType === 1
    && ((node as Element).localName === 'style' || ((node as Element).localName === 'link' && (node as HTMLLinkElement).rel === 'stylesheet'));
  const copy = (node: Node) => {
    if (!isStyle(node) || copies.has(node)) return;
    const clone = target.importNode(node, true);
    copies.set(node, clone);
    target.head.appendChild(clone);
  };
  for (const node of Array.from(document.head.childNodes)) copy(node);
  const sync = () => { target.documentElement.lang = document.documentElement.lang; target.documentElement.className = document.documentElement.className; };
  sync();
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') { sync(); continue; }
      for (const node of Array.from(record.addedNodes)) copy(node);
      for (const node of Array.from(record.removedNodes)) { copies.get(node)?.parentNode?.removeChild(copies.get(node)!); copies.delete(node); }
      // A style element whose text changed (development reloads): copy its text.
      const owner = record.target.nodeType === 1 ? record.target : record.target.parentNode;
      if (owner && copies.has(owner)) copies.get(owner)!.textContent = owner.textContent;
    }
  });
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'lang'] });
  return () => observer.disconnect();
}

/**
 * A feature window shown in its own OS window. This page draws the feature into that window's document: one feature state,
 * one copy of the app. The OS moves, snaps, resizes and shows it full screen; Back to app returns it to its place here.
 */
// Kept here, not in popOut.ts: every window frame loads popOut.ts, and the shared route bundles have fixed size budgets.
/** True while the person works in this OS window: it has focus and was clicked or typed in a moment ago (a browser keeps
 * that "user activation" for a few seconds). Automatic work in the app does not count. */
function inUseNow(child: Window | null | undefined): boolean {
  if (!child || child.closed) return false;
  try { return child.document.hasFocus() && Boolean(child.navigator.userActivation?.isActive); } catch { return false; }
}

/**
 * Brings the app window to the front: a handoff made in an OS window (Ask Intel Search, Open saved record, a question that
 * needs an answer) shows in the app window, which was behind it (owner, 16 Dec 2026: "send to Intel Search doesn't work in
 * a window"). The desktop app does it for its own window; a browser page can only ask.
 */
function bringAppWindowForward() {
  const desktop = (globalThis as { desktopWindows?: { focus?: () => Promise<boolean> } }).desktopWindows;
  if (typeof desktop?.focus === 'function') { void desktop.focus().catch(() => window.focus()); return; }
  window.focus();
}

export default function DetachedWindowHost({ windowId, type, data, title }: { windowId: string; type: string; data?: any; title: string }) {
  const [child] = useState(() => poppedOutWindow(windowId) || null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const returning = useRef(false);
  const [viewport] = useState(() => createFeatureViewport(child ? child.innerWidth : null));

  // No OS window (it could not open, or the page was reloaded): the feature window stays in the app.
  useEffect(() => { if (!child) returnPoppedOutWindow(windowId); }, [child, windowId]);

  useLayoutEffect(() => {
    if (!child) return;
    const doc = child.document;
    const stopStyles = mirrorStyles(doc);
    doc.body.style.margin = '0';
    const element = doc.createElement('div');
    // The app shell's classes: the same navy ground and the rules features write against it (.app-performance-shell …).
    element.className = 'ge-detached-root app-performance-shell liquid-shell';
    doc.body.appendChild(element);
    setRoot(element);
    return () => {
      stopStyles();
      element.remove();
    };
  }, [child]);

  useEffect(() => {
    if (!child) return;
    // The OS window's close button: work running in it is named first (the desktop app asks in its own dialog).
    const ask = (event: BeforeUnloadEvent) => {
      if (returning.current || closingAllPoppedOut()) return;
      if (workStoppedBy({ kind: 'window', windowId }).length) { event.preventDefault(); event.returnValue = ''; }
    };
    const closed = () => {
      forgetPoppedOutWindow(windowId);
      if (returning.current || closingAllPoppedOut()) return;
      // The person closed the OS window (and chose to leave any running work): the feature window closes.
      stopWorkFor({ kind: 'window', windowId });
      useAppStore.getState().closeWindow(windowId);
      // A draft guard can decline close even though the OS window is already gone.
      const state = useAppStore.getState();
      if (state.windows.some(w => w.id === windowId && w.detached)) {
        returnPoppedOutWindow(windowId);
        state.focusWindow(windowId);
      }
    };
    const focused = () => useAppStore.getState().focusWindow(windowId);
    const resized = () => viewport.update(child.innerWidth);
    const unwatch = watchDrawnWindow(child);
    child.addEventListener('beforeunload', ask);
    child.addEventListener('pagehide', closed);
    child.addEventListener('focus', focused);
    child.addEventListener('resize', resized);
    return () => {
      child.removeEventListener('beforeunload', ask);
      child.removeEventListener('pagehide', closed);
      child.removeEventListener('focus', focused);
      child.removeEventListener('resize', resized);
      unwatch();
      // Back to app, or the feature window closed in the app: the OS window goes.
      returning.current = true;
      forgetPoppedOutWindow(windowId);
      if (!child.closed) child.close();
    };
  }, [child, windowId, viewport]);

  // Chosen again in the app (its sidebar row, Open in window, a handoff): the OS window comes to the front.
  useEffect(() => {
    if (!child) return;
    return useAppStore.subscribe((state, previous) => {
      if (state.activeWindowId === windowId && previous.activeWindowId !== windowId && !child.document.hasFocus()) child.focus();
    });
  }, [child, windowId]);

  // A handoff made here opens in the app window (a new feature window, a feature brought forward, a route): the app window
  // comes to the front so the person sees where it went. A feature already in its own OS window comes forward itself (above).
  useEffect(() => {
    if (!child) return;
    return useAppStore.subscribe((state, previous) => {
      if (state.activeWindowId === previous.activeWindowId || !state.activeWindowId || state.activeWindowId === windowId) return;
      const target = state.windows.find(item => item.id === state.activeWindowId);
      if (target && !target.detached && inUseNow(child)) bringAppWindowForward();
    });
  }, [child, windowId]);
  // A question asked because of an action here ("stop the running work?") shows in the app window too.
  const stopPrompt = useStopPrompt();
  useEffect(() => { if (stopPrompt && inUseNow(child)) bringAppWindowForward(); }, [child, stopPrompt]);
  const { pathname } = useLocation();
  const shownPath = useRef(pathname);
  useEffect(() => {
    if (pathname === shownPath.current) return;
    shownPath.current = pathname;
    if (inUseNow(child)) bringAppWindowForward();
  }, [child, pathname]);

  // Privacy covers this window too; its name on the desktop says nothing.
  const privacy = useAppStore(state => state.privacyBlur);
  const windowTitle = privacy ? 'Hidden window' : currentWindowTitle(type, title);
  useEffect(() => { if (child) child.document.title = windowTitle; }, [child, windowTitle]);

  if (!child || !root) return null;
  const Icon = getWindowIcon(type);
  return createPortal(
    <OwnerWindowContext.Provider value={child}>
      <Suspense fallback={null}><ShellLiquidGlassFilters /></Suspense>
      {/* The in-app window's glass (WindowBase: window-container liquid-glass), so the feature looks the same here and
          rules written for .window-container still apply. detachedWindow.css removes its sheen layer and outer frame. */}
      <div className="ge-detached-window window-container liquid-glass">
      <header className="ge-detached-bar liquid-glass-strong" data-chrome={windowChrome()}>
        <h1 className="ge-detached-title"><Icon aria-hidden="true" />{windowTitle}</h1>
        <button type="button" className="ge-detached-back ge-window-glyph-host" onClick={() => {
          const back = () => {
            if (!prepareFeatureHostTransition(type)) return;
            returning.current = true;
            returnPoppedOutWindow(windowId);
          };
          if (askBeforeStopping({ kind: 'window', windowId }, `Moving ${windowTitle} back to the app window`, back)) return back();
          // The question shows in the app window: bring it to the front.
          bringAppWindowForward();
        }}
          title={`Show ${windowTitle} in the app window again`}>
          {/* The feature is out in this window: pointing at Back to app slides its sheet back into the app's pane. */}
          <WindowGlyph out size={15} />Back to app
        </button>
      </header>
      <div className="window-body" data-private={privacy || undefined}>
        <div className="ge-detached-content ge-quiet liquid-app-scope" data-window-app={type} data-window-id={windowId} data-window-detached="true">
          <FeatureViewportContext.Provider value={viewport}>
            <React.Suspense fallback={<div className="min-h-0 flex-1" aria-hidden="true" />}>
              <WindowRenderer windowId={windowId} type={type} data={data} />
            </React.Suspense>
          </FeatureViewportContext.Provider>
        </div>
        <div className="privacy-mask pointer-events-none absolute inset-0 z-30" data-on={privacy} aria-hidden="true" />
      </div>
      </div>
    </OwnerWindowContext.Provider>,
    root,
  );
}
