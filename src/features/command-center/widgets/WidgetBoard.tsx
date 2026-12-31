import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, Check, Grip, History, Plus, RefreshCw, RotateCcw, Rows3, Settings2, X } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { widgetRegistry } from './widgetRegistry';
import { DEFAULT_WIDGET_LAYOUT, EARLIER_OVERVIEW_WIDGETS, INTRODUCED_WIDGETS, WIDGET_IDS, WIDGET_LAYOUT_KEY, WIDGET_WIDTHS, dropWidget, introduceWidgets, lastRowWidths, moveWidget, overviewWidth, parseWidgetLayout, stepWidth, type WidgetId, type WidgetPlacement } from './widgetLayout';
import './widgets.css';
import { WidgetHead, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { useFeatureHost } from '../../../platform/sessions/runningWork';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { WidgetInViewContext } from '../../../platform/widgets/inView';
import { releaseAnswers } from '../../../platform/widgets/widgetRead';
import { currentFeatureLabel } from '../../../platform/featureCompatibility';
import { poppedOutWindow } from '../../../platform/windows/popOut';

/** The overview: sections of one page, each drawn by the feature that owns it (22 Dec 2026).
 *
 * At rest a widget with nothing to show takes no room; the foot of the page names it. A widget's code and its reads start
 * when it comes near the view, so opening the page costs only what is on screen, and nothing here runs on a timer.
 * Customize is one state: drag a section (or use the arrow keys on its handle), choose its width, take it away, add
 * another; the arrangement is kept on this device under `storageKey`. */
const SAVED = 'Layout saved on this device.', DRAG_TYPE = 'application/x-gods-eye-widget', EMPTY_KEY = 'gods-eye:widgets:empty', FIRST_ON_SCREEN = 4, NEAR = '400px', HOLD_MS = 1_200;

function savedLayout(storageKey: string, defaults: readonly WidgetPlacement[]) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw || raw.length > 4000) return parseWidgetLayout(defaults);
    // A saved layout gains a newly added widget once; the layout is saved so removing it later sticks.
    const { layout, introduced } = introduceWidgets(parseWidgetLayout(JSON.parse(raw), defaults), defaults, flag => localStorage.getItem(flag) === '1');
    for (const flag of introduced) localStorage.setItem(flag, '1');
    if (introduced.length) localStorage.setItem(storageKey, JSON.stringify(layout));
    return layout;
  } catch { return parseWidgetLayout(defaults); }
}
/** Which widgets had nothing to show when last read, so that the page opens in the form it had. A display hint only. */
function rememberedEmpty(): Partial<Record<WidgetId, boolean>> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(EMPTY_KEY) || '[]');
    return Object.fromEntries((Array.isArray(saved) ? saved : []).filter(id => WIDGET_IDS.includes(id)).map(id => [id, true]));
  } catch { return {}; }
}
function onScreen(node:Element) {
  const owner=node.ownerDocument.defaultView;
  if(!owner)return false;
  let {top,bottom,left,right}=node.getBoundingClientRect();
  top=Math.max(0,top);bottom=Math.min(bottom,owner.innerHeight);
  left=Math.max(0,left);right=Math.min(right,owner.innerWidth);
  // A native viewport may also contain a shorter, separately scrolled board.
  if(top>=bottom||left>=right)return false;
  for(let parent=node.parentElement;parent;parent=parent.parentElement){
    const {overflowX,overflowY}=owner.getComputedStyle(parent);
    if(overflowX==='visible'&&overflowY==='visible')continue;
    const clip=parent.getBoundingClientRect();
    if(overflowY!=='visible'){top=Math.max(top,clip.top);bottom=Math.min(bottom,clip.bottom);}
    if(overflowX!=='visible'){left=Math.max(left,clip.left);right=Math.min(right,clip.right);}
    if(top>=bottom||left>=right)return false;
  }
  return true;
}
/** Nothing is known yet of what each widget shows: the first opening on this computer. */
const neverOpened = () => { try { return localStorage.getItem(EMPTY_KEY) === null; } catch { return false; } };
/** The first opening is one picture (owner, 24 Dec 2026: "Fix the jump"). Which widgets have nothing to show is known only
 * after they were read, so the page is held, unseen, until the ones on screen answered, and never longer than HOLD_MS.
 * Every later opening knows it from the one before and holds nothing. */
function useFirstPicture(grid: React.RefObject<HTMLDivElement | null>, first: boolean) {
  const [held, setHeld] = useState(first);
  useEffect(() => {
    if (!held) return;
    let frame = 0, still = 0;
    const show = () => {
      cancelAnimationFrame(frame); clearTimeout(late); setHeld(false);
      try { if (localStorage.getItem(EMPTY_KEY) === null) localStorage.setItem(EMPTY_KEY, '[]'); } catch { /* held again next time */ }
    };
    const waits = () => [...grid.current?.querySelectorAll('.cw-waiting,[data-waiting]') || []].some(node => onScreen(node));
    // Three pictures without a waiting place: a widget says that it has nothing to show just after its answer.
    const look = () => { still = waits() ? 0 : still + 1; if (still > 2) show(); else frame = requestAnimationFrame(look); };
    const late = setTimeout(show, HOLD_MS);
    frame = requestAnimationFrame(look);
    return () => { cancelAnimationFrame(frame); clearTimeout(late); };
  }, [grid, held]);
  return held;
}
const preload = (id: WidgetId, mode: 'preload' | 'preloadIdle' = 'preload') => {
  const component = widgetRegistry[id].component as { preload?(): void; preloadIdle?(): void };
  void (component[mode] ?? component.preload)?.();
};
const firstOnScreen = (ids: readonly string[]) => { const empty = rememberedEmpty(); return ids.filter(id => !empty[id as WidgetId]).slice(0, FIRST_ON_SCREEN); };
/** Asks for the code of the widgets that the page opens with, so it comes as one picture; the rest follows (`settled`). */
export function preloadBoard(storageKey: string, defaults: readonly WidgetPlacement[]) {
  for (const id of firstOnScreen(savedLayout(storageKey, defaults).map(item => item.id))) preload(id as WidgetId);
}
class WidgetBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <p role="alert" className="cw-quiet">This widget could not load. Other widgets are still available. <button type="button" className="cw-inline" onClick={() => this.setState({ failed: false })}>Try again</button></p> : this.props.children;
  }
}

/** Unsaved arrangements by board: another feature may open meanwhile, and the edit is there on the way back. */
const unsavedLayouts = new Map<string, WidgetPlacement[]>();
/** The height each widget had in this session: its place keeps that room until it is drawn again. */
const drawnHeights = new Map<WidgetId, number>();

/** `near`: the widgets that came near the view; each is drawn from then on, and the ones below wait. `seen`: the ones that
 * are near it now. A widget that is not reads nothing and holds no player (platform/widgets/inView.ts). */
function useNearView(grid: React.RefObject<HTMLDivElement | null>, ids: string, held: boolean) {
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set(firstOnScreen(ids.split(','))));
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const host = grid.current, view = host?.ownerDocument.defaultView;
    if (!host || !view) return;
    if (!('IntersectionObserver' in view)) { const all = new Set(ids.split(',')); setNear(all); setSeen(all); return; }
    // While the first rows are still placeholders, prefetch margins can
    // mistake a distant radio or mail row for a visible one. During that
    // short phase load intersecting rows only, then restore normal lookahead.
    const margin = held ? '0px' : `${NEAR} 0px`;
    const observer = new view.IntersectionObserver(entries => {
      const id = (entry: IntersectionObserverEntry) => (entry.target as HTMLElement).dataset.widgetId!;
      const found = entries.filter(entry => entry.isIntersecting).map(id), left = new Set(entries.filter(entry => !entry.isIntersecting).map(id));
      if (found.length) setNear(current => found.every(item => current.has(item)) ? current : new Set([...current, ...found]));
      setSeen(current => found.every(item => current.has(item)) && ![...left].some(item => current.has(item)) ? current : new Set([...current].filter(item => !left.has(item)).concat(found)));
    // Measured against the window, with the same room around each list that scrolls inside it.
    }, { rootMargin: margin, scrollMargin: margin } as IntersectionObserverInit);
    for (const node of host.querySelectorAll('[data-widget-id]')) observer.observe(node);
    return () => observer.disconnect();
  }, [grid, ids, held]);
  return { near, seen };
}
/** The document and its internal windows have separate visibility signals. */
function useWindowSeen() {
  const doc = useOwnerWindow().document;
  const listen = React.useCallback((listener: () => void) => {
    doc.addEventListener('visibilitychange', listener);
    return () => doc.removeEventListener('visibilitychange', listener);
  }, [doc]);
  return useSyncExternalStore(listen, () => !doc.hidden, () => false);
}

interface BoardProps { storageKey?: string; defaults?: readonly WidgetPlacement[]; editingInitially?: boolean; mainView?: boolean; onSaved?(): void }

export default function WidgetBoard({ storageKey = WIDGET_LAYOUT_KEY, defaults = DEFAULT_WIDGET_LAYOUT, editingInitially = false, mainView = false, onSaved }: BoardProps) {
  const [layout, setLayout] = useState(() => savedLayout(storageKey, defaults));
  const [draft, setDraft] = useState<WidgetPlacement[] | null>(() => unsavedLayouts.get(storageKey) || (editingInitially ? savedLayout(storageKey, defaults) : null));
  const [catalog, setCatalog] = useState(false), [notice, setNotice] = useState(''), [moved, setMoved] = useState('');
  const [refreshKey, setRefreshKey] = useState(0), [refreshing, setRefreshing] = useState(false);
  const [empty, setEmpty] = useState(rememberedEmpty), [dragged, setDragged] = useState<WidgetId | null>(null), [over, setOver] = useState<WidgetId | null>(null);
  const openWindow = useAppStore(state => state.openWindow);
  const grid = useRef<HTMLDivElement>(null), catalogBox = useRef<HTMLDivElement>(null), added = useRef<WidgetId | null>(null), focusHandle = useRef<WidgetId | null>(null);
  const items = draft || layout, editing = draft !== null, ids = items.map(item => item.id).join(',');
  const held = useFirstPicture(grid, useState(() => mainView && neverOpened())[0]);
  const { near, seen } = useNearView(grid, ids, held), beside = useMemo(() => ids.split(','), [ids]);
  const routed = useFeatureHost().kind === 'route', shown = useScreenShown();
  const covered = useAppStore(state => routed && state.windows.some(w => !w.isMinimized && !w.detached &&
    (w.isMaximized || w.snapPosition === 'maximize')));
  const windowSeen = useWindowSeen() && shown && !covered;

  useEffect(() => { if (editingInitially) setDraft(current => current || layout.map(item => ({ ...item }))); }, [editingInitially]);
  useEffect(() => { if (draft) unsavedLayouts.set(storageKey, draft); else unsavedLayouts.delete(storageKey); }, [draft, storageKey]);
  // The confirmation leaves on its own; a failed save stays until Customize is opened again.
  useEffect(() => { if (notice !== SAVED) return; const timer = setTimeout(() => setNotice(''), 3500); return () => clearTimeout(timer); }, [notice]);
  // The catalog opens above the sections and a new widget lands at the end: bring each into view.
  useEffect(() => { if (catalog) catalogBox.current?.scrollIntoView({ block: 'start' }); }, [catalog]);
  useEffect(() => {
    if (added.current) { grid.current?.querySelector(`[data-widget-id="${added.current}"]`)?.scrollIntoView({ block: 'nearest' }); added.current = null; }
    if (focusHandle.current) { grid.current?.querySelector<HTMLElement>(`[data-widget-id="${focusHandle.current}"] .widget-edit-handle`)?.focus(); focusHandle.current = null; }
  }, [items]);

  // A widget remembered as empty is out of view, so it cannot come near it: read it once the page stands.
  const [settled, setSettled] = useState(false);
  useEffect(() => { const timer = setTimeout(() => { setSettled(true); for (const { id } of layout) preload(id, 'preloadIdle'); }, 1200); return () => clearTimeout(timer); }, []);
  const standing = useRef(!held);
  standing.current = !held;
  // A widget on screen that has nothing more to show keeps its place, with its own words, until the page opens again.
  const [stays, setStays] = useState<ReadonlySet<WidgetId>>(new Set()), gone = (id: WidgetId) => Boolean(empty[id]) && !stays.has(id);
  const keepPlace = (id: WidgetId) => {
    const node = standing.current && grid.current?.querySelector<HTMLElement>(`[data-widget-id="${id}"]`);
    if (node && onScreen(node)) setStays(current => current.has(id) ? current : new Set([...current, id]));
  };
  const reports = useRef(new Map<WidgetId, (value: boolean) => void>());
  const reportEmpty = (id: WidgetId) => {
    let report = reports.current.get(id);
    if (!report) reports.current.set(id, report = value => { if (value) keepPlace(id); setEmpty(current => {
      if (Boolean(current[id]) === value) return current;
      const next = { ...current, [id]: value };
      try { localStorage.setItem(EMPTY_KEY, JSON.stringify(WIDGET_IDS.filter(item => next[item]))); } catch { /* asked again next time */ }
      return next;
    }); });
    return report;
  };
  const reportRefresh = useCallback((busy: boolean) => setRefreshing(busy), []);

  // Sections glide to their new places while they are arranged.
  const priorRects = useRef(new Map<string, DOMRect>());
  const sections = () => Array.from(grid.current?.querySelectorAll<HTMLElement>('[data-widget-id]') || []);
  const prepareMotion = () => { priorRects.current = new Map(sections().map(node => [node.dataset.widgetId!, node.getBoundingClientRect()])); };
  useLayoutEffect(() => {
    if (!priorRects.current.size) return;
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) for (const node of sections()) {
      const before = priorRects.current.get(node.dataset.widgetId!);
      if (!before) continue;
      const after = node.getBoundingClientRect(), x = before.left - after.left, y = before.top - after.top;
      if ((x || y) && node.animate) node.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
    priorRects.current.clear();
  }, [items]);
  // The room each section took, for the next time the page opens. In a layout effect: at the end of a page a normal effect
  // runs after the page's elements are gone.
  useLayoutEffect(() => () => { for (const node of sections()) if (node.offsetHeight) drawnHeights.set(node.dataset.widgetId as WidgetId, node.offsetHeight); releaseAnswers(); }, []);

  const change = (next: (current: WidgetPlacement[]) => WidgetPlacement[]) => { prepareMotion(); setDraft(current => next(current || layout)); };
  const update = (id: WidgetId, patch: Partial<WidgetPlacement>) => change(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
  const step = (id: WidgetId, by: 1 | -1) => {
    const at = items.findIndex(item => item.id === id), other = items[at + by];
    if (!other) return;
    change(current => by < 0 ? moveWidget(current, id, other.id) : moveWidget(current, other.id, id));
    setMoved(`${widgetRegistry[id].title} is now ${at + by + 1} of ${items.length}.`);
  };
  const remove = (id: WidgetId) => { change(current => current.filter(item => item.id !== id)); setMoved(`${widgetRegistry[id].title} removed.`); };
  const handleKeys = (id: WidgetId, fixedSize: boolean) => (event: React.KeyboardEvent) => {
    const by = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0;
    if (by && event.shiftKey) { if (!fixedSize) update(id, { size: stepWidth(items.find(item => item.id === id)!.size, by) }); }
    else if (by) { step(id, by); focusHandle.current = id; }
    else if (event.key === 'Delete' || event.key === 'Backspace') remove(id);
    else return;
    event.preventDefault();
  };
  const open = (id: WidgetId, data?: unknown) => {
    const { app, title } = widgetRegistry[id], store = useAppStore.getState();
    // Another Unified Files window would only stack on the first: bring the open one forward instead.
    const files = app === 'files' && store.windows.find(item => item.type === 'files');
    if (!files) { openWindow(app, currentFeatureLabel(app, title), data); return; }
    if (data) store.updateWindow(files.id, { data: { ...files.data, ...(data as object) } });
    store.focusWindow(files.id); poppedOutWindow(files.id)?.focus();
  };
  const save = () => {
    // What this page offers now is known to who saved it: a widget that they took away does not come back as new.
    try { for (const item of INTRODUCED_WIDGETS) if (defaults.some(entry => entry.id === item.id)) localStorage.setItem(item.flag, '1'); localStorage.setItem(storageKey, JSON.stringify(draft)); setLayout(draft!); setDraft(null); setCatalog(false); setNotice(SAVED); onSaved?.(); }
    catch { setNotice('Could not save the layout. Your previous layout is unchanged.'); }
  };
  const add = (id: WidgetId) => {
    added.current = id;
    change(current => [...current, { id, size: defaults.find(item => item.id === id)?.size || (mainView ? 'column' : id === 'world-map' ? 'large' : 'small'), variant: 'summary' }]);
    setCatalog(false);
  };

  const controls = <div className="command-overview-customize-controls">
    {!editing && <button type="button" className={mainView ? 'cw-link' : 'ge-btn ge-btn-small'} aria-label={mainView ? 'Customize overview' : undefined} onClick={() => { setDraft(layout.map(item => ({ ...item }))); setNotice(''); }}><Settings2 />{mainView ? 'Customize' : 'Edit layout'}</button>}
    {editing && <>
      <button type="button" className="ge-btn ge-btn-small" onClick={() => setCatalog(value => !value)} aria-expanded={catalog}><Plus />Add widget</button>
      <button type="button" className="ge-btn ge-btn-small" onClick={() => change(() => parseWidgetLayout(defaults))}><RotateCcw />Reset layout</button>
      {mainView && <button type="button" className="ge-btn ge-btn-small" title="The Command Center as it was before the redesign" onClick={() => change(() => EARLIER_OVERVIEW_WIDGETS.map(item => ({ ...item })))}><History />Earlier layout</button>}
      <button type="button" className="ge-btn ge-btn-small" onClick={() => { setDraft(null); setCatalog(false); }}>Cancel</button>
      <button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={save}><Check />Save layout</button>
    </>}
  </div>;
  const inlineTools = mainView && !editing && items[0]?.id === 'for-you' && items[0]?.size === 'full';
  const tools = <div className="command-widget-tools">
    {!editing && <button type="button" className="cw-link" aria-label="Refresh Command Center feeds" aria-busy={refreshing} disabled={refreshing} onClick={() => { if (items.some(item => item.id === 'for-you')) setRefreshing(true); setRefreshKey(value => value + 1); }}><RefreshCw className={refreshing ? 'animate-spin' : undefined} />{refreshing ? 'Refreshing' : 'Refresh'}</button>}
    {controls}
  </div>;
  const offered = WIDGET_IDS.filter(id => !items.some(item => item.id === id) && !(id === 'intel-search' && items.some(item => item.id === 'reasoning')) && !(id === 'goals' && items.some(item => item.id === 'workspace')));
  const nothingNow = editing ? [] : items.filter(item => gone(item.id));
  // The last row at the wide and at the middle width of the page; Memory beside For You takes the third column there.
  const shownItems = items.filter(item => editing || !gone(item.id)), beside3 = (item: WidgetPlacement | undefined) => item?.id === 'memory' || item?.id === 'memory-days';
  const wideRow = mainView ? lastRowWidths(shownItems.map((item, index) => ({ id: item.id, columns: item.id === 'attention' ? 12 : item.size === 'full' && item.id === 'for-you' && beside3(shownItems[index + 1]) ? 8 : beside3(item) && shownItems[index - 1]?.id === 'for-you' && shownItems[index - 1].size === 'full' ? 4 : { column: 4, wide: 8, full: 12 }[overviewWidth(item.size)] }))) : {};
  const middleRow = mainView ? lastRowWidths(shownItems.map(item => ({ id: item.id, columns: overviewWidth(item.size) !== 'column' || beside3(item) || item.id === 'attention' ? 12 : 6 }))) : {};

  return <section className="command-widget-stage" aria-label="Command Center widgets">
    {!inlineTools && <header className="command-layout-toolbar" aria-label="Overview layout controls">
      <h2 className="cw-title">{editing ? 'Customize your overview' : 'Your overview'}</h2>
      {tools}
    </header>}
    {notice && <div role="status" className="widget-notice">{notice}</div>}
    <div role="status" className="sr-only">{editing ? moved : ''}</div>
    {catalog && <div ref={catalogBox} className="widget-catalog" role="region" aria-label="Widget catalog" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setCatalog(false); } }}>
      <header><h3>Add a widget</h3><button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label="Close widget catalog" onClick={() => setCatalog(false)}><X /></button></header>
      {offered.length ? <div>{offered.map(id => <button type="button" key={id} onClick={() => add(id)}><Plus aria-hidden="true" /><span><strong>{widgetRegistry[id].title}</strong><small>{widgetRegistry[id].description}</small></span></button>)}</div> : <p className="cw-quiet">Every widget is on the page.</p>}
    </div>}
    {held && <p className="widget-holding" role="status">Opening Command Center…</p>}
    <div ref={grid} data-held={held || undefined} className="command-widget-grid" data-layout={mainView ? 'original' : 'grid'} data-editing={editing}>{items.map((item, index) => {
      const definition = widgetRegistry[item.id], Component = definition.component as React.ComponentType<React.ComponentProps<(typeof widgetRegistry)['videos']['component']>>, chrome = 'chrome' in definition;
      // The page itself sets these two widths, so a size choice there would do nothing.
      const fixedSize = mainView && (item.id === 'attention' || ((item.id === 'memory' || item.id === 'memory-days') && items[index - 1]?.id === 'for-you' && items[index - 1].size === 'full'));
      const away = !editing && gone(item.id), drawn = near.has(item.id) || (away && settled);
      const height = drawnHeights.get(item.id);
      return <article className="command-feature-widget" key={item.id} data-widget-id={item.id} data-size={item.size} data-chrome={chrome ? 'feature' : undefined} data-over={over === item.id && dragged !== item.id || undefined} style={mainView ? { '--cw-last': wideRow[item.id] && `span ${wideRow[item.id]}`, '--cw-last-middle': middleRow[item.id] && `span ${middleRow[item.id]}` } as React.CSSProperties : undefined} data-dragged={dragged === item.id || undefined} hidden={away}
        draggable={editing} onDragStart={event => { if (!editing) return; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData(DRAG_TYPE, item.id); setDragged(item.id); }} onDragEnd={() => { setDragged(null); setOver(null); }}
        onDragOver={event => { if (editing && event.dataTransfer.types.includes(DRAG_TYPE)) { event.preventDefault(); setOver(item.id); } }}
        onDrop={event => { const id = event.dataTransfer.getData(DRAG_TYPE) as WidgetId; setDragged(null); setOver(null); if (!editing || !WIDGET_IDS.includes(id)) return; event.preventDefault(); change(current => dropWidget(current, id, item.id)); }}>
        {editing && <header className="widget-edit-line">
          <button type="button" className="widget-edit-handle" onKeyDown={handleKeys(item.id, fixedSize)} aria-label={`Drag ${definition.title}`} title="Drag, or use the arrow keys. Shift and an arrow changes the width, Delete removes it."><Grip aria-hidden="true" /></button>
          <h3>{definition.title}</h3>
          <div className="widget-edit-controls">
            {!fixedSize && (mainView
              ? <select aria-label={`${definition.title} size`} value={overviewWidth(item.size)} onChange={event => update(item.id, { size: event.target.value as WidgetPlacement['size'] })}>{WIDGET_WIDTHS.map(width => <option key={width.size} value={width.size}>{width.label}</option>)}</select>
              : <select aria-label={`${definition.title} size`} value={item.size} onChange={event => update(item.id, { size: event.target.value as WidgetPlacement['size'] })}><option value="small">Small</option><option value="wide">Wide</option><option value="large">Large</option><option value="full">Full width</option><option value="column">Column</option></select>)}
            {!('views' in definition) && <button type="button" aria-pressed={item.variant === 'detail'} aria-label={`More rows in ${definition.title}`} title="More rows" onClick={() => update(item.id, { variant: item.variant === 'detail' ? 'summary' : 'detail' })}><Rows3 /></button>}
            <button type="button" disabled={!index} aria-label={`Move ${definition.title} earlier`} onClick={() => step(item.id, -1)}><ArrowUp /></button>
            <button type="button" disabled={index === items.length - 1} aria-label={`Move ${definition.title} later`} onClick={() => step(item.id, 1)}><ArrowDown /></button>
            <button type="button" aria-label={`Remove ${definition.title} widget`} onClick={() => remove(item.id)}><X /></button>
          </div>
        </header>}
        <div className="command-widget-body" inert={editing} style={drawn ? undefined : { minHeight: height || 260 }}>
          {!chrome && !editing && <WidgetHead title={definition.title} onOpen={() => open(item.id)} />}
          {drawn && <WidgetInViewContext.Provider value={!windowSeen ? false : away ? 'check' : seen.has(item.id)}><WidgetBoundary><Suspense fallback={<WidgetWaiting label={`Loading ${definition.title}`} rows={1} height={height || 240} />}>
            <Component onRefreshStateChange={reportRefresh} headerActions={item.id === 'for-you' ? (inlineTools ? tools : <></>) : undefined} variant={item.variant} refreshKey={refreshKey} beside={beside} onEmpty={reportEmpty(item.id)} onOpen={data => open(item.id, data)} />
          </Suspense></WidgetBoundary></WidgetInViewContext.Provider>}
        </div>
      </article>;
    })}</div>
    {nothingNow.length > 0 && <p className="widget-nothing">Nothing to show now: {nothingNow.map((item, index) => <React.Fragment key={item.id}>{index ? ', ' : ''}<button type="button" className="cw-inline" onClick={() => open(item.id)}>{widgetRegistry[item.id].title}</button></React.Fragment>)}</p>}
    {!items.length && <div className="widget-empty"><p>Your widget view is empty.</p><button type="button" className="ge-btn ge-btn-small" onClick={() => { if (!draft) setDraft([]); setCatalog(true); }}>Add a widget</button></div>}
  </section>;
}
