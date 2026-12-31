import React from 'react';
import { EyeOff, X } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAppStore, type WindowState } from '../../store/useAppStore';
import { currentWindowTitle } from '../../platform/featureCompatibility';
import { getWindowIcon } from '../../platform/featurePresentationRegistry';
import { titleStripHeight } from '../../platform/windowGeometry';
import { setWindowOverview } from '../../platform/windows/windowOverview';
import { closeEveryWindow, overviewSlots, reopenWindows, type OverviewSlot } from '../../platform/windows/windowOverviewRooms';
import './windowOverview.css';

const MOVE: KeyframeAnimationOptions = { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'both' };
const REOPEN_MS = 12_000;
const frameOf = (id: string) => document.querySelector<HTMLElement>(`.window-container[data-window-id="${CSS.escape(id)}"]`);
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Every open window at once. The windows themselves move to their places, by transform only: nothing is laid out, painted
 * or loaded again, and what is live in a window goes on. A layer above them takes the pointer, so a press chooses a window. */
export default function WindowOverview({ open }: { open: boolean }) {
  const windows = useAppStore(state => state.windows);
  const activeWindowId = useAppStore(state => state.activeWindowId);
  const privacy = useAppStore(state => state.privacyBlur);
  const { pathname } = useLocation();
  const inApp = React.useMemo(() => windows.filter(item => !item.isMinimized && !item.detached), [windows]);
  const aside = React.useMemo(() => windows.filter(item => item.isMinimized || item.detached), [windows]);
  const [slots, setSlots] = React.useState<Map<string, OverviewSlot & { rested: boolean }>>(new Map());
  const [room, setRoom] = React.useState({ left: 0, top: 0 });
  const [leaving, setLeaving] = React.useState(false);
  const [kept, setKept] = React.useState(0);
  const [closed, setClosed] = React.useState<WindowState[]>([]);
  const moves = React.useRef(new Map<HTMLElement, Animation[]>());
  const layer = React.useRef<HTMLDivElement>(null);
  const ids = inApp.map(item => item.id).join('|'), asideCount = aside.length;

  const move = React.useCallback((element: HTMLElement, transform: string) => {
    const animation = element.animate({ transform }, still() ? { ...MOVE, duration: 1 } : MOVE);
    moves.current.set(element, [...(moves.current.get(element) || []), animation]);
    return animation;
  }, []);
  const release = React.useCallback(() => { for (const list of moves.current.values()) for (const animation of list) animation.cancel(); moves.current.clear(); }, []);

  // The places, again when a window goes or the app window changes its size.
  React.useLayoutEffect(() => {
    if (!open || leaving) return;
    let frame = 0;
    const place = () => {
      const sidebar = document.querySelector('.sidebar-shell')?.getBoundingClientRect(), strip = titleStripHeight();
      const left = Math.round(Math.max(0, sidebar?.right ?? 0)), top = strip + 76, foot = asideCount ? 108 : 28;
      const found = ids ? ids.split('|').flatMap(id => { const element = frameOf(id); return element ? [{ id, element }] : []; }) : [];
      const places = overviewSlots(found.map(({ element }) => ({ width: element.offsetWidth, height: element.offsetHeight })), { x: left + 32, y: top, width: Math.max(120, window.innerWidth - left - 64), height: Math.max(120, window.innerHeight - top - foot) });
      const next = new Map<string, OverviewSlot & { rested: boolean }>();
      found.forEach(({ id, element }, index) => {
        const slot = places[index];
        if (!slot) return;
        // The frame scales around its middle, so its middle goes to the middle of its place.
        move(element, `translate3d(${slot.x + slot.width / 2 - element.offsetWidth / 2}px, ${slot.y + slot.height / 2 - element.offsetHeight / 2 - strip}px, 0) scale(${slot.scale})`);
        next.set(id, { ...slot, rested: Boolean(element.querySelector('[data-window-rested]')) });
      });
      setRoom({ left, top: strip }); setSlots(next);
    };
    place();
    const resized = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    window.addEventListener('resize', resized);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', resized); };
  }, [open, leaving, ids, asideCount, move]);

  const leave = React.useCallback((choose?: string) => {
    const store = useAppStore.getState();
    if (choose) { if (store.windows.find(item => item.id === choose)?.isMinimized) store.restoreWindow(choose); store.focusWindow(choose); }
    setLeaving(true);
    const back = [...moves.current.keys()].filter(element => element.isConnected).map(element => move(element, element.style.transform || 'none').finished.catch(() => undefined));
    void Promise.all(back).then(() => { release(); setWindowOverview(false); setLeaving(false); setKept(0); });
  }, [move, release]);
  React.useEffect(() => release, [release]);

  // Another screen, or a window that opened meanwhile: that is what the person wants to see.
  const known = React.useRef<{ path: string; ids: Set<string> } | null>(null);
  React.useEffect(() => {
    if (!open) { known.current = null; return; }
    const now = new Set(windows.map(item => item.id));
    if (!known.current) known.current = { path: pathname, ids: now };
    else if (!leaving && (known.current.path !== pathname || windows.some(item => !known.current!.ids.has(item.id)))) leave();
  }, [open, windows, pathname, leaving, leave]);

  React.useEffect(() => {
    if (!open) return;
    layer.current?.querySelector<HTMLElement>('[data-front] , .window-overview-done')?.focus();
    document.documentElement.dataset.windowOverview = 'true';
    return () => { delete document.documentElement.dataset.windowOverview; };
  }, [open]);
  React.useEffect(() => { if (!closed.length) return; const timer = window.setTimeout(() => setClosed([]), REOPEN_MS); return () => window.clearTimeout(timer); }, [closed]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); return leave(); }
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step && event.key !== 'Tab') return;
    // The windows below the layer are out of reach, so Tab stays on the layer's own buttons.
    const all = [...layer.current!.querySelectorAll<HTMLElement>(step ? '[data-choose]' : 'button')], at = all.indexOf(document.activeElement as HTMLElement);
    if (!all.length) return;
    event.preventDefault();
    all[(at + (step || (event.shiftKey ? -1 : 1)) + all.length) % all.length].focus();
  };
  const closeAll = () => {
    const result = closeEveryWindow();
    setClosed(result.closed); setKept(result.kept);
    if (!result.kept) leave();
  };
  const minimizeAll = () => { const store = useAppStore.getState(); leave(); for (const item of store.windows) if (!item.isMinimized && !item.detached) store.minimizeWindow(item.id); };
  const name = (item: WindowState) => privacy ? 'Hidden window' : currentWindowTitle(item.type, item.title);

  return <>
    {open && <>
      <div className="window-overview-ground" data-leaving={leaving || undefined} aria-hidden="true" />
      <div ref={layer} className="window-overview liquid-app-scope" role="dialog" aria-modal="true" aria-label="All open windows" data-leaving={leaving || undefined} style={{ left: room.left }} onKeyDown={onKeyDown}
        onClick={event => { if (event.target === event.currentTarget) leave(); }}>
        <header style={{ top: room.top }}>
          <div><h2>{windows.length === 0 ? 'No windows are open' : windows.length === 1 ? '1 window' : `${windows.length} windows`}</h2>
            <p role="status">{kept ? `${kept === 1 ? '1 window stays' : `${kept} windows stay`} open: work is running there or something is not saved.` : windows.length ? 'Choose the one you want in front.' : 'Point at a feature in the sidebar and choose Open in window.'}</p></div>
          {inApp.length > 0 && <button type="button" className="ge-btn ge-btn-small" onClick={minimizeAll}>Minimize all</button>}
          {windows.length > 0 && <button type="button" className="ge-btn ge-btn-small" onClick={closeAll}>Close all</button>}
          <button type="button" className="ge-btn ge-btn-small window-overview-done" onClick={() => leave()}>Done</button>
        </header>
        {inApp.map(item => {
          const slot = slots.get(item.id), Icon = privacy ? EyeOff : getWindowIcon(item.type);
          return slot && <div key={item.id} className="window-overview-item" style={{ left: slot.x - room.left, top: slot.y, width: slot.width }}>
            <button type="button" data-choose="" data-front={item.id === activeWindowId || undefined} className="window-overview-window" style={{ height: slot.height }} aria-label={`Show ${name(item)}`} onClick={() => leave(item.id)}>
              {(slot.rested || privacy) && <Icon aria-hidden="true" />}
            </button>
            <button type="button" className="window-overview-close" aria-label={`Close ${name(item)}`} title="Close" onClick={() => useAppStore.getState().closeWindow(item.id)}><X size={14} aria-hidden="true" /></button>
            <span className="window-overview-name"><Icon aria-hidden="true" />{name(item)}</span>
          </div>;
        })}
        {aside.length > 0 && <div className="window-overview-aside">
          {aside.map(item => {
            const Icon = privacy ? EyeOff : getWindowIcon(item.type);
            return <div key={item.id}>
              <button type="button" data-choose="" onClick={() => leave(item.id)}><Icon aria-hidden="true" /><span>{name(item)}<small>{item.detached ? 'On your desktop' : 'Minimized'}</small></span></button>
              <button type="button" aria-label={`Close ${name(item)}`} title="Close" onClick={() => useAppStore.getState().closeWindow(item.id)}><X size={14} aria-hidden="true" /></button>
            </div>;
          })}
        </div>}
      </div>
    </>}
    {closed.length > 0 && !open && <div className="window-overview-reopen liquid-app-scope" role="status" style={{ left: room.left }}>
      <span>{closed.length === 1 ? '1 window closed' : `${closed.length} windows closed`}</span>
      <button type="button" className="ge-btn ge-btn-small" onClick={() => { reopenWindows(closed); setClosed([]); }}>Open again</button>
    </div>}
  </>;
}
