import type React from 'react';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, Building2, CalendarDays, Check, ChevronRight, Globe2, Hash, Layers, LoaderCircle, MapPin, MessageSquareText, Network, Shapes, Timer, UserRound, X, Search } from 'lucide-react';
import type { MapResearchAction, MapResearchPoint, MapResearchSnapshot } from '../../../shared/mapResearch';
import type { ResearchWorkspaceSnapshot } from '../../ask-ai/ui/research/ResearchPanel';
import { collapseSteps, formatClock, runPhaseLabel, runSteps, stepLabel } from '../../ask-ai/ui/research/runCardModel';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { askMapHudModel, pointKind, type HudModel, type HudSignal } from '../runtime/askMapHudModel';
import { coverageModel, leadingRelations, placesCentre, recordsBetween, recordsByLayer, relationGroups, timelineModel, type CoverageRow, type RelationGroup, type RelationStory, type SharedLink, type TimelineSpan } from '../runtime/askMapViewModel';
import { resetAskMapScene, updateAskMapScene, type AskMapCallout, type AskMapPointKind } from './askMapScene';
import { answerExcerpt } from './askMapAnswer';
import type { AnswerPlace } from '../runtime/askMapAnswerPlaces';
import { layerSymbolOf } from './mapLayerSymbol';
import { MAP_SYMBOL_ICONS } from './components/MapLayerGlyph';
import './askMapFullView.css';

/** Ask Map's full view (owner, 29 Nov 2026; the layout follows the owner's reference: one frame, the globe at its
 * centre, the data around it, tabs and a wide message bar along the bottom). The live map stays the core: every tab
 * reads the captured snapshot or Unified Memory and picks records out on the globe itself. Opening the view, or a tab,
 * never runs a model; only Send does. The message bar and the conversation are the shared research panel (askMap.css
 * places them); this file draws everything else. */

export type AskMapTab = 'map' | 'coverage' | 'relations' | 'timeline' | 'analysis';
export type AskMapStory = RelationStory & { articleIds: readonly string[]; url?: string; layerIds?: readonly string[] };
const TABS: ReadonlyArray<{ id: AskMapTab; label: string; icon: typeof Globe2 }> = [
  { id: 'map', label: 'Map', icon: Globe2 }, { id: 'coverage', label: 'Layers', icon: Layers }, { id: 'relations', label: 'Relations', icon: Network },
  { id: 'timeline', label: 'Timeline', icon: Timer }, { id: 'analysis', label: 'Analysis', icon: MessageSquareText },
];

type Props = {
  snapshot: MapResearchSnapshot | null; capturedAt: number; stories: readonly AskMapStory[]; leaving: boolean; recordOpen?: boolean;
  tab: AskMapTab; onTab(tab: AskMapTab): void; research: ResearchWorkspaceSnapshot | null;
  answerPlaces: readonly AnswerPlace[];
  onRecord(id: string): void; onFocus(place: { lat: number; lng: number }): void;
  /** Turns the globe to a place at the height it has now. */
  onTurn(place: { lat: number; lng: number }): void; onLayer(change: Extract<MapResearchAction, { action: 'map-layer' }>): void;
};

const clock = (time: number) => new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayClock = (time: number) => new Date(time).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
/** The widest card at the lower right with its margin: the run (322) and the frame's padding. */
const SIDE_WIDTH = 350;
const order = (index: number) => ({ '--i': index } as CSSProperties);

export default function AskMapFullView({ snapshot, capturedAt, stories, leaving, tab, onTab, recordOpen, research, answerPlaces, onRecord, onFocus, onTurn, onLayer }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const at = capturedAt || Date.now();
  const model = useMemo(() => askMapHudModel(snapshot, at), [snapshot, at]);
  const placeOf = useMemo(() => new Map(stories.map(story => [story.id, story.place])), [stories]);
  const layersOf = useMemo(() => new Map(stories.flatMap(story => story.layerIds?.length ? [[story.id, story.layerIds] as const] : [])), [stories]);
  const [allSignals, setAllSignals] = useState(false);
  const column = useRef<HTMLDivElement>(null), rows = useSignalRows(column);
  const [window_, setWindow] = useState<{ from: number; to: number } | null>(null);
  const [span, setSpan] = useState<TimelineSpan>(24);
  const [layer, setLayer] = useState<string | null>(null);
  const [relation, setRelation] = useState<string | null>(null);
  // Memory's links are read once the view has opened (never a model), so the Map tab can show the strongest of them.
  const [settled, setSettled] = useState(false);
  useEffect(() => { const timer = window.setTimeout(() => setSettled(true), 1200); return () => window.clearTimeout(timer); }, []);
  const shared = useSharedLinks(stories, tab === 'relations' || (tab === 'map' && settled));
  const groups = useMemo(() => shared.status === 'ready' ? relationGroups(shared.links, stories) : [], [shared, stories]);
  const chosen = groups.find(group => group.id === relation) || null;
  const leading = useMemo(() => leadingRelations(groups), [groups]);
  const [traced, setTraced] = useState(0);
  const tracedGroup = leading[traced] || leading[0] || null;
  // Choosing a relation is asking to see it: the globe turns so its places come into the free part beside the sheet.
  const chooseRelation = useCallback((id: string | null) => {
    setRelation(id);
    const group = id ? groups.find(item => item.id === id) : null, centre = group && placesCentre(group.stories);
    // Beside the Relations sheet the free part is left of the globe's middle; on the Map tab it is the middle.
    const aside = tab === 'relations' ? 22 * Math.min(1, (snapshot?.camera?.range ?? 20_000_000) / 20_000_000) : 0;
    // Places around the world have their middle near a pole, a view no one reads: the turn stays in the middle latitudes.
    if (centre) onTurn({ lat: Math.max(-40, Math.min(48, centre.lat)), lng: ((centre.lng + aside + 540) % 360) - 180 });
  }, [groups, onTurn, snapshot, tab]);
  useEffect(() => { setWindow(null); }, [span, snapshot]);
  const turn = research?.turns.at(-1);
  // Closing the answer card puts the map back to the view itself; the answer stays in Analysis.
  const [closedRun, setClosedRun] = useState<string | null>(null);
  const runShown = Boolean(turn?.startedAt && !turn.restored && (turn.state === 'running' || closedRun !== turn.id));
  const answerShown = tab === 'analysis' || runShown;
  // The links card explains the lines on the Map tab: without it (a narrow frame, a run in its place) there are no lines.
  const [tight, setTight] = useState(false);
  // A record's card opens over the same corner, so the links wait until it closes.
  const linksShown = tab === 'map' && !runShown && !tight && !recordOpen && leading.length > 0;

  // ---- What the globe shows for this tab (askMapScene): records as points, the picked ones bright, cards and lines.
  const records = useMemo(() => (snapshot?.points || []).map(point => ({ id: point.id, lat: point.lat, lng: point.lng, kind: pointKind(point) as AskMapPointKind })), [snapshot]);
  const openRecord = useRef(onRecord); openRecord.current = onRecord;
  const storyCallout = useCallback((story: { id: string; title: string; lat: number; lng: number; source?: string; place?: string; layerId?: string }, badge?: string): AskMapCallout => ({
    symbol: story.layerId ? layerSymbolOf(story.layerId) : 'news', id: story.id, lat: story.lat, lng: story.lng, title: story.title, source: story.source, meta: [story.place, story.source].filter(Boolean).join(' · '), badge, onSelect: () => openRecord.current(story.id) }), []);
  const layerRecords = useMemo(() => recordsByLayer(snapshot, layersOf), [snapshot, layersOf]);
  const windowRecords = useMemo(() => tab === 'timeline' && window_ ? recordsBetween(snapshot, window_.from, window_.to) : [], [tab, window_, snapshot]);
  useEffect(() => { updateAskMapScene({ points: records }); }, [records]);
  useEffect(() => {
    if (tab === 'coverage') updateAskMapScene({ highlight: layer ? new Set((layerRecords.get(layer) || []).map(point => point.id)) : null, lines: [],
      callouts: layer ? newestPlaces(layerRecords.get(layer) || []).slice(0, 6).map(point => storyCallout({ id: point.id, title: point.title, lat: point.lat, lng: point.lng, source: point.source, place: placeOf.get(point.id), layerId: point.layerId })) : null });
    else if (tab === 'relations') updateAskMapScene(chosen ? relationScene(chosen, storyCallout) : { highlight: null, callouts: [], lines: [] });
    else if (tab === 'timeline') updateAskMapScene({ highlight: window_ ? new Set(windowRecords.map(point => point.id)) : null, lines: [],
      callouts: window_ ? onePerPlace(windowRecords).slice(0, 7).map(point => storyCallout({ id: point.id, title: point.title, lat: point.lat, lng: point.lng, source: point.source, place: placeOf.get(point.id), layerId: point.layerId })) : null });
    else if (answerPlaces.length && answerShown) updateAskMapScene({ highlight: new Set(answerPlaces.map(place => place.id)), lines: [], callouts: onePerPlace(answerPlaces).map(place => storyCallout(place)) });
    else if (linksShown && chosen) updateAskMapScene(relationScene(chosen, storyCallout));
    else updateAskMapScene({ highlight: null, callouts: null, lines: linksShown && tracedGroup ? relationLines(tracedGroup) : [] });
  }, [tab, layer, layerRecords, chosen, tracedGroup, linksShown, window_, windowRecords, answerPlaces, answerShown, placeOf, storyCallout]);
  useEffect(() => () => resetAskMapScene(), []);

  // Where a column (the left one, or the card at the lower right) would reach the tabs, it stops above them.
  useLayoutEffect(() => {
    const element = root.current; if (!element) return;
    const read = () => { const tabs = element.querySelector<HTMLElement>('.askv-tabs'), left = element.querySelector<HTMLElement>('.askv-left'); if (tabs && left) setTight(Math.max(left.offsetLeft + left.offsetWidth, SIDE_WIDTH) + 16 > element.clientWidth / 2 - tabs.offsetWidth / 2); };
    const observer = new ResizeObserver(read); observer.observe(element); read();
    return () => observer.disconnect();
  }, [research?.turns.length]);

  // ---- Story cards stay out of the view's own panels: their boxes, in the map frame's pixels.
  useLayoutEffect(() => {
    const element = root.current; if (!element) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const origin = (element.parentElement ?? element).getBoundingClientRect();
      const boxes = [...element.querySelectorAll<HTMLElement>('[data-keep-out]'), ...(element.parentElement?.parentElement?.querySelectorAll<HTMLElement>('.world-map-detail-popup') || []),
        ...(element.parentElement?.querySelectorAll<HTMLElement>('.ask-map-dock .research-panel-header, .ask-map-dock .research-composer, .ask-map-dock[data-tab=analysis] .research-panel-scroll') || [])]
        .filter(node => node.getClientRects().length).map(node => { const box = node.getBoundingClientRect(); return { left: box.left - origin.left, top: box.top - origin.top, right: box.right - origin.left, bottom: box.bottom - origin.top }; });
      updateAskMapScene({ keepOut: boxes });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const observer = new ResizeObserver(schedule);
    observer.observe(element); element.querySelectorAll('[data-keep-out]').forEach(node => observer.observe(node));
    measure();
    const settled = window.setTimeout(measure, 900);
    // A record's card opens and closes outside this view: watch for it.
    const chrome = element.parentElement?.parentElement, popups = chrome ? new MutationObserver(entries => { if (entries.some(entry => [...entry.addedNodes, ...entry.removedNodes].some(node => node instanceof HTMLElement && node.matches('.world-map-detail-popup')))) { schedule(); window.setTimeout(measure, 450); } }) : null;
    if (chrome) popups?.observe(chrome, { childList: true, subtree: true });
    return () => { cancelAnimationFrame(frame); window.clearTimeout(settled); observer.disconnect(); popups?.disconnect(); };
  }, [tab, allSignals, layer, relation, window_, span, research?.running, research?.turns.length, groups.length, runShown]);

  const listed = tab === 'timeline' && window_ ? windowRecords.slice(0, 60).map((point): HudSignal => ({ id: point.id, title: point.title, source: point.source, image: point.image, lat: point.lat, lng: point.lng, at: Date.parse(point.date!) })) : model.signals;
  return <div ref={root} className="askv" data-tab={tab} data-tight={tight || undefined} data-leaving={leaving || undefined} inert={leaving} role="region" aria-label="Ask Map view of the map">
    <div className="askv-frame" aria-hidden="true"/>
    <header className="askv-head askv-piece" style={order(0)} data-keep-out>
      <h2>Ask Map</h2>
      <p role="status">{capturedAt ? `Captured ${clock(capturedAt)} · ${model.layersOn} layers with records` : 'Reading the map'}</p>
    </header>
    {/* First in order, so the keyboard reaches the tabs before the rows of the open one. */}
    <Tabs tab={tab} onTab={onTab} answers={research?.turns.length || 0} running={Boolean(research?.running)}/>
    <div ref={column} className="askv-left">
      {!allSignals && (snapshot ? <OnTheMap model={model}/> : <Waiting/>)}
      <section className="askv-card askv-signals askv-piece" style={order(2)} data-keep-out data-all={allSignals || undefined} data-fill={listed.length > rows || undefined} aria-label={tab === 'timeline' && window_ ? 'Records in the chosen time' : 'Newest signals'}>
        <header><h3>{tab === 'timeline' && window_ ? `${dayClock(window_.from)} – ${clock(window_.to)}` : 'Newest signals'}</h3>
          {allSignals && <button type="button" className="askv-icon" aria-label="Close the signal list" onClick={() => setAllSignals(false)}><X size={14}/></button>}</header>
        <SignalList signals={listed} all={allSignals} rows={rows} placeOf={placeOf} onRecord={onRecord}
          empty={!snapshot ? 'Waiting for the first records.' : tab === 'timeline' && window_ ? 'No dated records in this time.' : 'No dated stories or events on the map yet.'}/>
        {!allSignals && <MoreSignals shown={Math.min(rows, listed.length)} total={tab === 'timeline' && window_ ? windowRecords.length : model.signalTotal} onOpen={() => setAllSignals(true)}/>}
      </section>
    </div>
    {tab === 'coverage' && <Coverage snapshot={snapshot} layersOf={layersOf} at={at} layer={layer} onPick={setLayer} onLayer={onLayer}/>}
    {tab === 'relations' && <Relations state={shared} groups={groups} chosen={chosen} onChoose={chooseRelation} onRecord={onRecord}/>}
    {tab === 'timeline' && <Timeline snapshot={snapshot} at={at} span={span} onSpan={setSpan} chosen={window_} onChoose={setWindow}/>}
    {(tab === 'map' || tab === 'timeline') && runShown && <RunCard key={turn!.id} research={research!} places={answerPlaces} onFocus={onFocus} onRead={() => onTab('analysis')} onClose={() => setClosedRun(turn!.id)}/>}
    {linksShown && <Links groups={leading} total={groups.length} traced={tracedGroup?.id} chosen={chosen?.id} onTrace={setTraced} onChoose={chooseRelation} onAll={() => onTab('relations')}/>}
  </div>;
}

/** Dated records newest first, one per place; a layer with none dated gets no cards (its points are picked out alone). */
const newestPlaces = (rows: readonly MapResearchPoint[]) => onePerPlace(rows.filter(row => row.date).sort((a, b) => Date.parse(b.date!) - Date.parse(a.date!)));
const onePerPlace = <T extends { lat: number; lng: number }>(rows: readonly T[]) => [...new Map(rows.map(row => [`${row.lat.toFixed(1)},${row.lng.toFixed(1)}`, row] as const).reverse()).values()].reverse();

const relationLines = (group: RelationGroup) => group.lines.map(([from, to], index) => ({ key: `${group.id}:${index}`, from, to }));
const relationScene = (group: RelationGroup, card: (story: RelationStory) => AskMapCallout) => ({ highlight: new Set(group.stories.map(story => story.id)), callouts: onePerPlace(group.stories).slice(0, 8).map(story => card(story)), lines: relationLines(group) });

// ---------------------------------------------------------------- Map

const LINK_ICON: Record<string, typeof Globe2> = { person: UserRound, organization: Building2, event: CalendarDays, topic: Hash };
const LINK_TURN_MS = 6000;
/** What the stories on the map share in Unified Memory, beside the globe. The marked row's recorded links are the lines
 * on the globe. The mark goes through the rows once as the view opens, then rests; the pointer, the keyboard or a choice
 * stops it, and so does reduced motion. */
function Links({ groups, total, traced, chosen, onTrace, onChoose, onAll }: { groups: readonly RelationGroup[]; total: number; traced?: string; chosen?: string; onTrace(index: number): void; onChoose(id: string | null): void; onAll(): void }) {
  const [held, setHeld] = useState(false);
  const step = useRef(0), seen = useScreenShown();
  useEffect(() => {
    if (!seen || held || chosen || groups.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = startVisibilityOwnedInterval(() => { if (step.current >= groups.length) { timer.stop(); return; } step.current += 1; onTrace(step.current % groups.length); }, LINK_TURN_MS);
    return () => timer.stop();
  }, [held, chosen, groups, onTrace, seen]);
  const more = total - groups.length, most = Math.max(...groups.map(group => group.stories.length));
  return <section className="askv-card askv-links askv-piece" style={order(3)} data-keep-out aria-label="Linked in Unified Memory" onPointerEnter={() => setHeld(true)}>
    <header><h3>Linked in Unified Memory</h3>{chosen ? <button type="button" className="askv-text" onClick={() => onChoose(null)}>Clear</button> : <small>Stories</small>}</header>
    <p className="askv-note">{groups.every(group => group.reviewStatus === 'verified') ? 'Recorded links' : 'Recorded links, not all reviewed'}</p>
    <ul>{groups.map((group, index) => { const Icon = LINK_ICON[group.kind] || Shapes; return <li key={group.id} data-on={(chosen ?? traced) === group.id || undefined}>
      <button type="button" aria-pressed={chosen === group.id} onPointerEnter={() => onTrace(index)} onFocus={() => { setHeld(true); onTrace(index); }} onClick={() => onChoose(chosen === group.id ? null : group.id)} title={`${group.label}: ${group.stories.length} stories in ${group.places} places`}>
        <Icon size={14} aria-hidden="true"/><span>{group.label}</span><small>{group.places} {group.places === 1 ? 'place' : 'places'}</small><b>{group.stories.length}</b><i className="askv-bar" data-kind="stories" style={{ '--share': group.stories.length / most } as CSSProperties} aria-hidden="true"/></button></li>; })}</ul>
    <button type="button" className="askv-more" onClick={onAll}><span>{more > 0 ? `${more.toLocaleString()} more ${more === 1 ? 'link' : 'links'}` : 'All relations'}</span><ChevronRight size={15} aria-hidden="true"/></button>
  </section>;
}

function OnTheMap({ model }: { model: HudModel }) {
  const total = Math.max(1, model.kinds.reduce((sum, kind) => sum + kind.value, 0)), peak = Math.max(1, ...model.hours);
  return <section className="askv-card askv-overview askv-piece" style={order(1)} data-keep-out aria-label="On the map">
    <header><h3>On the map</h3></header>
    <p className="askv-figure"><strong>{model.records.toLocaleString()}</strong><span>records</span></p>
    {model.near !== null && <p className="askv-note">{model.near.toLocaleString()} within about {model.nearKm!.toLocaleString()} km of the centre</p>}
    {model.kinds.length > 0 && <>
      <div className="askv-mix" role="img" aria-label={model.kinds.map(kind => `${kind.label} ${kind.value.toLocaleString()}`).join(', ')}>
        {model.kinds.map(kind => <i key={kind.kind} data-kind={kind.kind} style={{ '--share': kind.value / total } as CSSProperties}/>)}
      </div>
      <ul className="askv-legend">{model.kinds.map(kind => <li key={kind.kind}><i data-kind={kind.kind} aria-hidden="true"/><span>{kind.label}</span><b>{kind.value.toLocaleString()}</b></li>)}</ul>
    </>}
    <div className="askv-day"><span>Last 24 hours</span><b>{model.dated.toLocaleString()} dated</b></div>
    <div className="askv-hours" role="img" aria-label={`Stories and events per hour for the last 24 hours, at most ${Math.max(0, ...model.hours)}`}>{model.hours.map((value, index) => <i key={index} style={{ '--h': value / peak, '--s': value ? model.storyHours[index] / value : 1 } as CSSProperties} data-empty={!value || undefined}/>)}</div>
    {model.publishers.length > 0 && <dl className="askv-publishers"><dt>Most stories from</dt>{model.publishers.map(row => <dd key={row.label}><span>{row.label}</span><b>{row.value.toLocaleString()}</b></dd>)}</dl>}
  </section>;
}

/** Before the first capture: no zeros that look like a result. */
function Waiting() {
  return <section className="askv-card askv-overview askv-piece" style={order(1)} data-keep-out aria-label="On the map"><header><h3>On the map</h3></header>
    <p className="askv-empty"><LoaderCircle size={14} className="research-spin" aria-hidden="true"/>Reading the layers that are on</p></section>;
}

/** As many whole rows as the column has room for (never a cut row); the rest are behind "more signals". */
const SIGNAL_ROW = 65, SIGNAL_CHROME = 88;
/** How many whole rows fit under the overview: the column's height less the overview and the card's own header and foot. */
function useSignalRows(column: React.RefObject<HTMLDivElement | null>) {
  const [rows, setRows] = useState(3);
  useLayoutEffect(() => {
    const element = column.current; if (!element) return;
    const read = () => { const above = element.querySelector('.askv-overview'); setRows(Math.max(1, Math.min(8, Math.floor((element.clientHeight - (above ? above.getBoundingClientRect().height + 12 : 0) - SIGNAL_CHROME) / SIGNAL_ROW)))); };
    const observer = new ResizeObserver(read); observer.observe(element);
    const above = element.querySelector('.askv-overview'); if (above) observer.observe(above);
    read();
    return () => observer.disconnect();
  });
  return rows;
}
function SignalList({ signals, all, rows, placeOf, onRecord, empty }: { signals: readonly HudSignal[]; all: boolean; rows: number; placeOf: ReadonlyMap<string, string | undefined>; onRecord(id: string): void; empty: string }) {
  if (!signals.length) return <p className="askv-empty">{empty}</p>;
  return <ul className="askv-signal-list" data-all={all || undefined}>{(all ? signals : signals.slice(0, rows)).map(signal => <SignalRow key={signal.id} signal={signal} place={placeOf.get(signal.id)} onRecord={onRecord}/>)}</ul>;
}
function MoreSignals({ shown, total, onOpen }: { shown: number; total: number; onOpen(): void }) {
  const more = total - shown;
  return more > 0 ? <button type="button" className="askv-more" onClick={onOpen}><span>{more.toLocaleString()} more {more === 1 ? 'signal' : 'signals'}</span><ChevronRight size={15} aria-hidden="true"/></button> : null;
}
function SignalRow({ signal, place, onRecord }: { signal: HudSignal; place?: string; onRecord(id: string): void }) {
  const [failed, setFailed] = useState(false);
  // No picture, or one that failed: the text takes the whole row (no placeholder box).
  const pictured = Boolean(signal.image) && !failed;
  return <li><button type="button" onClick={() => onRecord(signal.id)} title={signal.title} data-pictured={pictured || undefined}>
    {pictured && <img src={signal.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>}
    <span><strong>{signal.title}</strong><small><span>{[place, signal.source].filter(Boolean).join(' · ')}</span>{signal.at ? <time>{clock(signal.at)}</time> : null}</small></span>
  </button></li>;
}

// ---------------------------------------------------------------- Layers

/** Every layer of the map with its switch (owner, 30 Nov 2026: "there isn't a way to click on data layers"). Layers that
 * are on say what they hold; layers that are off are listed under them, and the search reaches all of them. */
function Coverage({ snapshot, layersOf, at, layer, onPick, onLayer }: { snapshot: MapResearchSnapshot | null; layersOf: ReadonlyMap<string, readonly string[]>; at: number; layer: string | null; onPick(id: string | null): void; onLayer: Props['onLayer'] }) {
  const model = useMemo(() => coverageModel(snapshot, at, layersOf), [snapshot, at, layersOf]);
  const [query, setQuery] = useState('');
  const words = query.trim().toLocaleLowerCase(), match = (row: CoverageRow) => !words || row.name.toLocaleLowerCase().includes(words);
  const groups = model.groups.map(group => ({ ...group, rows: group.rows.filter(match) })).filter(group => group.rows.length), quiet = model.quiet.filter(match), off = model.off.filter(match);
  const on = model.groups.reduce((sum, group) => sum + group.rows.length, 0) + model.quiet.length, total = on + model.off.length;
  return <Sheet label="Layers" title="Layers" note={`${on} of ${total} on, ${on - model.quiet.length} with records. Choose one to see only its records.`}>
    <label className="askv-find"><Search size={14} aria-hidden="true"/><input type="search" aria-label="Find a layer" placeholder="Find a layer" value={query} onChange={event => setQuery(event.target.value)}/></label>
    {groups.map(group => <section key={group.kind} className="askv-group">
      <h4><i data-kind={group.kind} aria-hidden="true"/>{group.label}<b>{group.records.toLocaleString()}</b></h4>
      <ul className="askv-layers">{group.rows.map(row => <li key={row.id} data-on={layer === row.id || undefined}>
        <button type="button" aria-pressed={layer === row.id} onClick={() => onPick(layer === row.id ? null : row.id)}>
          <span className="askv-layer-name">{row.name}</span><b>{row.loaded.toLocaleString()}</b>
          <i className="askv-bar" data-kind={group.kind} style={{ '--share': row.loaded / Math.max(1, group.rows[0].loaded) } as CSSProperties}/>
          <small>{[row.lastDay ? `${row.lastDay.toLocaleString()} in 24 h` : '', row.sources > 1 ? `${row.sources} sources` : '', row.newest ? `newest ${newestLabel(row.newest, at)}` : group.kind === 'places' ? '' : 'no dates given'].filter(Boolean).join(' · ')}</small>
        </button>
        <LayerSwitch row={row} onLayer={onLayer}/>
      </li>)}</ul>
    </section>)}
    {quiet.length > 0 && <section className="askv-group"><h4>On, nothing loaded<b>{quiet.length}</b></h4>
      <ul className="askv-plain">{quiet.map(row => <li key={row.id}><span>{row.name}</span><LayerSwitch row={row} onLayer={onLayer}/></li>)}</ul></section>}
    {off.length > 0 && <section className="askv-group"><h4>Off<b>{off.length}</b></h4>
      <ul className="askv-plain">{off.map(row => <li key={row.id}><span>{row.name}</span><LayerSwitch row={row} onLayer={onLayer}/></li>)}</ul></section>}
    {!groups.length && !quiet.length && !off.length && <p className="askv-empty">No layer matches.</p>}
    {!words && model.notices.length > 0 && <section className="askv-group askv-notices"><h4>Limits of this capture</h4><ul>{model.notices.map(notice => <li key={notice}><AlertTriangle size={13} aria-hidden="true"/><span>{notice}</span></li>)}</ul></section>}
  </Sheet>;
}
function newestLabel(time: number, at: number) { const hours = Math.max(0, (at - time) / 3_600_000); return hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min ago` : hours < 48 ? `${Math.round(hours)} h ago` : `${Math.round(hours / 24)} days ago`; }
function LayerSwitch({ row, onLayer }: { row: CoverageRow; onLayer: Props['onLayer'] }) {
  return <button type="button" role="switch" aria-checked={row.enabled} aria-label={`${row.name} layer`} className="askv-switch" onClick={() => onLayer({ action: 'map-layer', layerId: row.id, enabled: !row.enabled })}><i aria-hidden="true"/></button>;
}

// ---------------------------------------------------------------- Relations

type SharedState = { status: 'idle' | 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; links: SharedLink[]; retained: number; asked: number; truncated: boolean };
/** What Unified Memory records the stories on the map are linked to. Read once per capture, when the tab opens. */
function useSharedLinks(stories: readonly AskMapStory[], active: boolean): SharedState {
  const [state, setState] = useState<{ key: string; value: SharedState }>({ key: '', value: { status: 'idle' } });
  const refs = useMemo(() => stories.filter(story => story.articleIds.length || story.url).slice(0, 600).map(story => ({ key: story.id, ...(story.articleIds.length ? { articleIds: story.articleIds.slice(0, 6) } : {}), ...(story.url ? { url: story.url.slice(0, 4000) } : {}) })), [stories]);
  const key = refs.map(ref => ref.key).join('|');
  useEffect(() => {
    if (!active || (state.key === key && state.value.status === 'ready')) return;
    if (refs.length < 2) { setState({ key, value: { status: 'ready', links: [], retained: 0, asked: refs.length, truncated: false } }); return; }
    const owner = new AbortController();
    setState({ key, value: { status: 'loading' } });
    fetch('/api/world-map/relations', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stories: refs }), signal: owner.signal })
      .then(async response => { if (!response.ok) throw Error((await response.json().catch(() => null))?.error || `Unified Memory answered ${response.status}.`); return response.json(); })
      .then(value => { if (!owner.signal.aborted) setState({ key, value: { status: 'ready', links: value.shared || [], retained: value.retained || 0, asked: value.asked || 0, truncated: Boolean(value.truncated) } }); })
      .catch(error => { if (!owner.signal.aborted) setState({ key, value: { status: 'failed', message: error instanceof Error ? error.message : 'Relations could not be read.' } }); });
    return () => owner.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);
  return state.key === key ? state.value : { status: active ? 'loading' : 'idle' };
}
const RELATION_SECTIONS: ReadonlyArray<{ label: string; kinds: readonly string[] }> = [
  { label: 'People, organisations and events', kinds: ['person', 'organization', 'event', 'other'] }, { label: 'Topics', kinds: ['topic'] }, { label: 'Places', kinds: ['place'] }];

function Relations({ state, groups, chosen, onChoose, onRecord }: { state: SharedState; groups: readonly RelationGroup[]; chosen: RelationGroup | null; onChoose(id: string | null): void; onRecord(id: string): void }) {
  if (chosen) return <Sheet label="Relations" title={chosen.label} back={() => onChoose(null)} note={`${chosen.stories.length} stories in ${chosen.places} ${chosen.places === 1 ? 'place' : 'places'} link to this in Unified Memory${chosen.reviewStatus === 'verified' ? '' : ' (unreviewed)'}. Lines join them; they show no order or cause.`}>
    <ul className="askv-story-list">{chosen.stories.map(story => <li key={story.id}><button type="button" onClick={() => onRecord(story.id)}><strong>{story.title}</strong><small>{[story.place, story.source, story.at ? dayClock(story.at) : ''].filter(Boolean).join(' · ')}</small></button></li>)}</ul>
  </Sheet>;
  return <Sheet label="Relations" title="What these stories share" note={state.status === 'ready' && state.asked > 0 ? `${state.retained.toLocaleString()} of the ${state.asked.toLocaleString()} stories on the map are in Unified Memory. Choose what some of them share to see them joined on the globe.` : undefined}>
    {(state.status === 'loading' || state.status === 'idle') && <p className="askv-empty" role="status"><LoaderCircle size={14} className="research-spin" aria-hidden="true"/>Reading Unified Memory</p>}
    {state.status === 'failed' && <p className="askv-empty" role="alert">{state.message}</p>}
    {state.status === 'ready' && !groups.length && <p className="askv-empty">{state.retained > 1 ? 'No two stories on this map link to the same person, organisation, topic or place in Unified Memory yet. Links appear as stories are analysed.' : 'The stories on this map are not in Unified Memory yet, so nothing recorded links them.'}</p>}
    {RELATION_SECTIONS.map(section => {
      const rows = groups.filter(group => section.kinds.includes(group.kind));
      return rows.length ? <section key={section.label} className="askv-group"><h4>{section.label}<b>{rows.length}</b></h4>
        <ul className="askv-relations">{rows.map(group => <li key={group.id}><button type="button" onClick={() => onChoose(group.id)}><span>{group.label}</span><small>{group.stories.length} stories · {group.places} {group.places === 1 ? 'place' : 'places'}</small><ChevronRight size={14} aria-hidden="true"/></button></li>)}</ul></section> : null;
    })}
  </Sheet>;
}

// ---------------------------------------------------------------- Timeline

function Timeline({ snapshot, at, span, onSpan, chosen, onChoose }: { snapshot: MapResearchSnapshot | null; at: number; span: TimelineSpan; onSpan(span: TimelineSpan): void; chosen: { from: number; to: number } | null; onChoose(window: { from: number; to: number } | null): void }) {
  const model = useMemo(() => timelineModel(snapshot, at, span), [snapshot, at, span]);
  const anchor = useRef<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const indexAt = (clientX: number) => { const box = bar.current!.getBoundingClientRect(); return Math.max(0, Math.min(model.buckets.length - 1, Math.floor((clientX - box.left) / box.width * model.buckets.length))); };
  const choose = (a: number, b: number) => { const low = Math.min(a, b), high = Math.max(a, b); onChoose({ from: model.buckets[low].start, to: model.buckets[high].start + model.step }); };
  const inWindow = (start: number) => !chosen || (start >= chosen.from && start < chosen.to);
  const hour = (time: number) => new Date(time).toLocaleTimeString([], { hour: 'numeric' }), day = (time: number) => new Date(time).toLocaleDateString([], { weekday: 'short', day: 'numeric' });
  return <section className="askv-timeline askv-piece" style={order(1)} data-keep-out aria-label="Timeline">
    <header><h3>When it was reported</h3>
      <p>{model.total.toLocaleString()} dated records{model.older ? ` · ${model.older.toLocaleString()} older` : ''}{model.undated ? ` · ${model.undated.toLocaleString()} undated` : ''}</p>
      {chosen && <button type="button" className="askv-text" onClick={() => onChoose(null)}>Clear selection</button>}
      <div className="askv-spans" role="group" aria-label="Time span">{([24, 72, 168] as const).map(value => <button key={value} type="button" aria-pressed={span === value} onClick={() => onSpan(value)}>{value === 24 ? '24 h' : value === 72 ? '3 days' : '7 days'}</button>)}</div></header>
    <div ref={bar} className="askv-buckets" role="group" aria-label="Records over time. Drag to choose a time." style={{ '--n': model.buckets.length } as CSSProperties}
      onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); const index = indexAt(event.clientX); anchor.current = index; choose(index, index); }}
      onPointerMove={event => { if (anchor.current !== null) choose(anchor.current, indexAt(event.clientX)); }}
      onPointerUp={() => { anchor.current = null; }} onPointerCancel={() => { anchor.current = null; }}>
      {model.buckets.map((bucket, index) => <button key={bucket.start} type="button" data-in={inWindow(bucket.start) || undefined} aria-label={`${dayClock(bucket.start)}: ${bucket.stories} stories, ${bucket.events} events`}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(index, index); } }}>
        <i data-kind="events" style={{ '--h': model.peak ? bucket.events / model.peak : 0 } as CSSProperties}/><i data-kind="stories" style={{ '--h': model.peak ? bucket.stories / model.peak : 0 } as CSSProperties}/>
      </button>)}
    </div>
    <div className="askv-axis" aria-hidden="true">{[0, .25, .5, .75].map(share => <span key={share} style={{ left: `${share * 100}%` }}>{span === 24 ? hour(model.start + share * (model.end - model.start)) : day(model.start + share * (model.end - model.start))}</span>)}<span style={{ right: 0 }}>Now</span></div>
  </section>;
}

// ---------------------------------------------------------------- Run and answer

/** The run while it works, from the steps the engine reports; then the answer in short, over the map. */
function RunCard({ research, places, onFocus, onRead, onClose }: { research: ResearchWorkspaceSnapshot; places: Props['answerPlaces']; onFocus: Props['onFocus']; onRead(): void; onClose(): void }) {
  const turn = research.turns.at(-1)!, running = turn.state === 'running';
  const [now, setNow] = useState(() => Date.now());
  const seen = useScreenShown();
  useEffect(() => { if (!running || !seen) return; const timer = startVisibilityOwnedInterval(() => setNow(Date.now()), 1000); return () => timer.stop(); }, [running, seen]);
  const steps = useMemo(() => runSteps(turn.traces, turn.stepTimes), [turn.traces, turn.stepTimes]);
  const waiting = running && research.pendingRequests > 0;
  if (running) {
    const shown = collapseSteps(steps).slice(-4);
    return <aside className="askv-card askv-run askv-piece" style={order(1)} data-keep-out aria-label="Ask Map run">
      <header><h3>{waiting ? 'Waiting for your answer' : turn.progress ? runPhaseLabel('map', turn.progress.phase) : 'Starting'}</h3><time>{formatClock(Math.max(0, now - (turn.startedAt || now)))}</time></header>
      <p className="askv-question">{turn.question}</p>
      {shown.length > 0 ? <ol className="askv-steps">{shown.map(step => <li key={step.id} data-state={step.state}>{step.state === 'running' ? <LoaderCircle size={14} className="research-spin" aria-hidden="true"/> : step.state === 'completed' ? <Check size={14} aria-hidden="true"/> : <AlertTriangle size={14} aria-hidden="true"/>}<span>{stepLabel(step)}</span>{typeof step.itemCount === 'number' && <small>{step.itemCount.toLocaleString()}</small>}</li>)}</ol>
        : <p className="askv-empty" role="status">{turn.progress?.lastActivity || 'Sending the captured view'}</p>}
      <footer><span>{turn.citations.length ? `${turn.citations.length} ${turn.citations.length === 1 ? 'source' : 'sources'} found` : ''}</span><button type="button" className="askv-text" onClick={onRead}>{waiting ? 'Review' : 'Open analysis'}</button></footer>
    </aside>;
  }
  const excerpt = answerExcerpt(turn.answer);
  return <aside className="askv-card askv-run askv-piece" style={order(1)} data-keep-out aria-label="Answer">
    <header><h3>{turn.state === 'completed' ? 'Answer' : turn.state === 'failed' ? 'The run failed' : 'Stopped'}</h3><button type="button" className="askv-icon" aria-label="Close the answer card" onClick={onClose}><X size={14}/></button></header>
    <p className="askv-question">{turn.question}</p>
    {turn.state === 'completed' ? <p className="askv-excerpt">{excerpt}</p> : turn.error && <p className="askv-empty">{turn.error}</p>}
    {places.length > 0 && <ul className="askv-places" aria-label="Places in the answer">{places.map(place => { const symbol = layerSymbolOf(place.layerId), Icon = !symbol || symbol === 'news' ? MapPin : MAP_SYMBOL_ICONS[symbol];
      return <li key={place.id}><button type="button" onClick={() => onFocus(place)} title={[place.title, place.source].filter(Boolean).join(' · ')}><Icon size={12} aria-hidden="true"/><span>{place.name}</span>{place.reports > 1 && <small>{place.reports}</small>}</button></li>; })}</ul>}
    <footer><span>{turn.citations.length ? `${turn.citations.length} ${turn.citations.length === 1 ? 'source' : 'sources'}` : ''}</span><button type="button" className="askv-text" onClick={onRead}>Read the full answer</button></footer>
  </aside>;
}

// ---------------------------------------------------------------- Shared pieces

function Sheet({ label, title, note, back, children }: { label: string; title: string; note?: string; back?(): void; children: ReactNode }) {
  return <section className="askv-card askv-sheet askv-piece" style={order(1)} data-keep-out aria-label={label}>
    <header>{back && <button type="button" className="askv-icon" aria-label="Back to all relations" onClick={back}><ArrowLeft size={15}/></button>}<h3>{title}</h3></header>
    {note && <p className="askv-note">{note}</p>}
    <div className="askv-sheet-body">{children}</div>
  </section>;
}

function Tabs({ tab, onTab, answers, running }: { tab: AskMapTab; onTab(tab: AskMapTab): void; answers: number; running: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const node = list.current?.querySelector<HTMLElement>('[aria-selected=true]');
    if (node) setMark({ left: node.offsetLeft, width: node.offsetWidth });
  }, [tab, answers, running]);
  return <div ref={list} className="askv-tabs askv-piece" style={{ ...order(3), '--mark-left': `${mark.left}px`, '--mark-width': `${mark.width}px` } as CSSProperties} role="tablist" aria-label="Ask Map views" data-keep-out
    onKeyDown={event => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0; if (!step) return;
      event.preventDefault();
      const next = TABS[(TABS.findIndex(item => item.id === tab) + step + TABS.length) % TABS.length];
      onTab(next.id); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tab-id=${next.id}]`)?.focus());
    }}>
    <i className="askv-tab-mark" aria-hidden="true"/>
    {TABS.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" data-tab-id={id} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => onTab(id)}>
      <Icon size={15} aria-hidden="true"/><span>{label}</span>{id === 'analysis' && (running ? <LoaderCircle size={12} className="research-spin" aria-label="Running"/> : answers > 0 ? <b>{answers}</b> : null)}
    </button>)}
  </div>;
}
