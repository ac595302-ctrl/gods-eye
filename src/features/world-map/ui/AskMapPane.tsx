import { takeAskHandoff, useAskHandoffPending } from '../../../platform/navigation/askHandoff';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import { browserGeometryEnvironment, createPointerGeometrySession } from '../../../platform/pointerGeometrySession';
import { createPortal } from 'react-dom';
import { ArrowUp, Plus, Sparkles, X } from 'lucide-react';
import ResearchPanel, { ResearchPanelSkeleton } from '../../ask-ai/ui/research/DeferredResearchPanel';
import type { researchClient as ResearchClient } from '../../ask-ai/ui/research/researchClient';
import type { ResearchCitation } from '../../../shared/externalResearch';
import type { MapResearchAction, MapResearchSnapshot } from '../../../shared/mapResearch';
import '../../ask-ai/ui/research/research.css';
import '../../ask-ai/ui/research/agentActivity.css';
import './askMap.css';
import './worldMapMaterial.css';
import { ASK_MAP_DEFAULT_WIDTH, ASK_MAP_FULL_VIEW_WIDTH, askMapLayout } from './askMapLayout';
import { useMapLane, useMapLaneRoot, useMapObstruction } from './mapLane';
import { setAskMapFocus, setMapHologram } from './mapThemes';
import { activeSituation, useActiveSituation } from './situationStore';
import { confirmedWorldViewRecord, readSituationPin } from './worldViewsMemory';
import type { WorldScene } from './worldScenes';
import type { ResearchWorkspaceSnapshot } from '../../ask-ai/ui/research/ResearchPanel';
import type { AskMapStory, AskMapTab } from './AskMapFullView';
import { askMapAnswerPlaces, type AnswerPlace } from '../runtime/askMapAnswerPlaces';
import './components/worldMapBar.css';
// Loaded with the full view, not with the map (World Map route closure budget).
const AskMapFullView = lazy(() => import('./AskMapFullView'));
const AskMapQuestions = lazy(() => import('./AskMapQuestions'));
const NO_STORIES: readonly AskMapStory[] = [], NO_PLACES: readonly AnswerPlace[] = [];

export default function AskMapPane({ situationFeedRequest = 0, getSnapshot, getStories, onRecord, recordOpen = false, onTurn, onAction, onCitation,initialContextReady=true,hasReporting=false,renderConditions,renderTimeline,activitySlot,onCameraSlot }: {
  /** The map's bar holds Weather and the time there (null until it is drawn); undefined: this row holds them. */
  activitySlot?: HTMLElement | null;
  situationFeedRequest?: number;
  /** Where the map's camera controls stand, beside Ask Map. */
  onCameraSlot?: (node: HTMLDivElement | null) => void;
  /** The stories on the map with their places and canonical article IDs, for the full view (read with each capture). */
  getStories?(): readonly AskMapStory[];
  /** Opens a captured record's own card; without it, the record is focused on the map. */
  onRecord?(id: string): void;
  /** A record's card is open over the map. */
  recordOpen?: boolean;
  /** Turns the globe to a place at the height it has now. */
  onTurn?(place: { lat: number; lng: number }): void;
  renderConditions?(control:{expanded:boolean;onExpandedChange(expanded:boolean):void}):React.ReactNode;
  renderTimeline?(control:{open:boolean;onOpenChange(open:boolean):void}):React.ReactNode;
  initialContextReady?:boolean;
  hasReporting?: boolean;
  getSnapshot(): MapResearchSnapshot; onAction(change: MapResearchAction): () => void; onCitation(citation: ResearchCitation): void;
}) {
  const [open, setOpen] = useState(false);
  const watch = useActiveSituation();
  const available = useMemo(() => open && watch.confirmed && watch.scene?.watch && confirmedWorldViewRecord(watch.scene)
    ? watch.scene : null, [open, watch.confirmed, watch.scene]);
  // Each click is a distinct choice. An in-flight Send cannot follow a switch or remove-and-add.
  const [attachment, setAttachment] = useState<{ scene: WorldScene } | null>(null);
  const choice = useRef(attachment);
  const clearChoice = useCallback(() => { choice.current = null; setAttachment(null); }, []);
  useLayoutEffect(() => {
    if (attachment && (!available || JSON.stringify(attachment.scene) !== JSON.stringify(available))) clearChoice();
  }, [available, attachment, clearChoice]);
  useLayoutEffect(() => () => { choice.current = null; }, []);
  const previousFeedRequest = useRef(situationFeedRequest);
  useLayoutEffect(() => {
    if (previousFeedRequest.current !== situationFeedRequest) setOpen(false);
    previousFeedRequest.current = situationFeedRequest;
  }, [situationFeedRequest]);
  // The research client loads with Ask Map's first opening, not with the map (World Map route closure budget).
  const [client, setClient] = useState<typeof ResearchClient | null>(null);
  const loadClient = useCallback(() => import('../../ask-ai/ui/research/researchClient').then(module => { setClient(() => module.researchClient); return module.researchClient; }), []);
  useEffect(() => { if (open && !client) void loadClient().catch(() => undefined); }, [open, client, loadClient]);
  const [conditionsOpen,setConditionsOpen]=useState(false);
  const [timelineOpen,setTimelineOpen]=useState(false);
  const changeConditions=useCallback((expanded:boolean)=>{setConditionsOpen(expanded);if(expanded){setOpen(false);setTimelineOpen(false);}},[]);
  const changeTimeline=useCallback((expanded:boolean)=>{setTimelineOpen(expanded);if(expanded){setOpen(false);setConditionsOpen(false);}},[]);
  const [opened, setOpened] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(ASK_MAP_DEFAULT_WIDTH);
  const [resizing, setResizing] = useState(false);
  const [captured, setCaptured] = useState<{ snapshot: MapResearchSnapshot; stories: readonly AskMapStory[]; at: number } | null>(null);
  const [research, setResearch] = useState<ResearchWorkspaceSnapshot | null>(null);
  const snapshotReader = useRef(getSnapshot), storyReader = useRef(getStories);
  useLayoutEffect(() => { snapshotReader.current = getSnapshot; storyReader.current = getStories; }, [getSnapshot, getStories]);
  const capture = useCallback(() => { const snapshot = snapshotReader.current(); setCaptured({ snapshot, stories: storyReader.current?.() || NO_STORIES, at: Date.now() }); return snapshot; }, []);
  // An empty first render is ready before the first Memory page or its resolved places.
  // Recapture at the empty/nonempty boundary, without rebuilding the HUD on every arrival.
  useEffect(() => { if (open && initialContextReady) capture(); }, [open, capture, initialContextReady, hasReporting]);
  const recaptureFrame = useRef<number | null>(null);
  useEffect(() => () => { if(recaptureFrame.current!==null)cancelAnimationFrame(recaptureFrame.current); }, []);
  const applyAction = useCallback((action: MapResearchAction) => {
    const undo=onAction(action);
    if(recaptureFrame.current!==null)cancelAnimationFrame(recaptureFrame.current);
    recaptureFrame.current=requestAnimationFrame(()=>{recaptureFrame.current=null;capture();});
    return () => { undo(); if(recaptureFrame.current!==null)cancelAnimationFrame(recaptureFrame.current);recaptureFrame.current=requestAnimationFrame(()=>{recaptureFrame.current=null;capture();}); };
  }, [onAction, capture]);
  const latestTurn=research?.turns.at(-1);
  // The places of the latest finished answer form on the globe (paint only): what it cites and names, never what the run
  // only looked at (askMapAnswerPlaces). Read once, when the answer is there; not while its words arrive.
  const finished = latestTurn && latestTurn.state !== 'running' ? latestTurn : null;
  const answerPlaces = useMemo(() => finished?.answer ? askMapAnswerPlaces({ answer: finished.answer, citations: finished.citations, points: captured?.snapshot.points || [], stories: captured?.stories || NO_STORIES, view: finished.view?.surface === 'map' ? finished.view : null }) : NO_PLACES,
    [finished?.id, finished?.answer, finished?.citations, finished?.view, captured]);
  useEffect(() => { setAskMapFocus(answerPlaces.length && latestTurn ? { id: latestTurn.id, points: answerPlaces.map(point => ({ key: point.id, lat: point.lat, lng: point.lng })) } : null); }, [answerPlaces, latestTurn?.id]);
  useEffect(() => () => setAskMapFocus(null), []);
  // A question from the full view fills the composer; nothing runs until Send.
  const [prefill, setPrefill] = useState<{ sequence: number; label: string; text: string; question: string } | null>(null);
  const prefillSequence = useRef(0);
  const ask = useCallback((question: string) => setPrefill({ sequence: ++prefillSequence.current, label: '', text: '', question }), []);
  const turnTo = useRef(onTurn); turnTo.current = onTurn;
  const turn = useCallback((place: { lat: number; lng: number }) => turnTo.current?.(place), []);
  // Another feature's text for Ask Map (a radio station): opens Ask Map with it in the composer; nothing runs until Send.
  const handoffPending = useAskHandoffPending('world-map');
  useEffect(() => {
    if (!handoffPending) return;
    const context = takeAskHandoff('world-map');
    if (!context) return;
    clearChoice();
    setOpen(true);
    setPrefill({ sequence: ++prefillSequence.current, label: '', text: '', question: context.text });
    if (context.place) turnTo.current?.(context.place);
  }, [handoffPending, clearChoice]);
  const rootRef = useRef<HTMLDivElement>(null);
  const resizeOwner = useRef<{dispose(notify?:boolean):void}|null>(null);
  // The free lane between the map's rails (mapLane.ts) is measured once for the whole map; Ask Map reads it.
  // The lane is measured in the map host Ask Map sits in, so every host (the World Map, a fixture) has one.
  useMapLaneRoot(rootRef, true);
  const lane = useMapLane();
  const bounds = useMemo(() => ({ width: lane.width, height: lane.height, left: lane.left, right: lane.right || lane.width }), [lane]);
  const boundsRef=useRef(bounds);boundsRef.current=bounds;
  useEffect(()=>{if(!open||expanded)resizeOwner.current?.dispose(true);},[open,expanded]);
  useEffect(()=>()=>{resizeOwner.current?.dispose();},[]);
  const dockFrame = askMapLayout(bounds.width, bounds.height, bounds.left, bounds.right, width, expanded);
  // Expanded is Ask Map's full view (owner, 29 Nov 2026: the map is the core and Ask Map builds its interface around it).
  // The live map becomes the Construct globe, the map's own panels fold away, and the research panel's parts lie on the
  // map itself: its icons top right, its message bar along the bottom, its conversation in the Analysis tab (askMap.css).
  // AskMapFullView draws the rest. A narrow host keeps a tall dock.
  const wide = bounds.width >= ASK_MAP_FULL_VIEW_WIDTH;
  const frame = expanded && !wide ? { ...dockFrame, left: bounds.width / 2, width: Math.max(0, bounds.width - 24), height: Math.max(0, bounds.height - 150) } : dockFrame;
  const [tab, setTab] = useState<AskMapTab>('map');
  const hologram = open && expanded;
  const dockRef = useRef<HTMLElement | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const focusRequest = useRef<'composer' | 'opener' | null>(null);
  // The first workspace snapshot arrives when the lazy composer mounts. Do not
  // summon a touch keyboard or take focus back if the user has moved on.
  const composerReady = research !== null;
  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!open) {
      if (focusRequest.current === 'opener') opener.current?.focus({ preventScroll: true });
      focusRequest.current = null;
    } else if (focusRequest.current === 'composer' && composerReady && dock) {
      focusRequest.current = null;
      const doc = dock.ownerDocument;
      if (doc.activeElement === doc.body || doc.activeElement === opener.current) {
        dock.querySelector<HTMLTextAreaElement>('.research-composer textarea')?.focus({ preventScroll: true });
      }
    }
  }, [open, composerReady]);
  const backToMap = () => { focusRequest.current = 'opener'; setOpen(false); };
  const wasHologram = useRef(false);
  useEffect(() => {
    if (wasHologram.current === hologram) return;
    wasHologram.current = hologram;
    setMapHologram(hologram);
  }, [hologram]);
  useEffect(() => () => setMapHologram(false), []);
  // The globe sits a little right of and above the centre, clear of the left column and the message bar (mapThemes.css
  // widens the map's frame by twice these amounts; its left and bottom edges, with the map's attribution, stay put).
  useLayoutEffect(() => {
    const host = rootRef.current?.parentElement;
    if (!host) return;
    host.style.setProperty('--hologram-shift-x', hologram && wide ? '36px' : '0px');
    host.style.setProperty('--hologram-shift-y', hologram && wide ? '62px' : '0px');
  }, [hologram, wide]);
  // The tabs and the left column stand on the message bar, whose height follows what is typed and attached.
  useEffect(() => {
    const anchor = rootRef.current, bar = dockRef.current?.querySelector<HTMLElement>('.research-composer');
    if (!anchor || !bar || !(hologram && wide)) return;
    const read = () => anchor.style.setProperty('--askv-base', `${Math.round(bar.getBoundingClientRect().height) + 26}px`);
    const observer = new ResizeObserver(read); observer.observe(bar); read();
    return () => { observer.disconnect(); anchor.style.removeProperty('--askv-base'); };
  }, [hologram, wide, client]);
  // The surrounding pieces fold back before they leave (AskMapConstructHud's own animation).
  const [hud, setHud] = useState<'off' | 'on' | 'leaving'>('off');
  useEffect(() => {
    if (hologram && wide) { setHud('on'); return; }
    const reduced = rootRef.current?.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setHud(current => current === 'off' || reduced ? 'off' : 'leaving');
  }, [hologram, wide]);
  useEffect(() => {
    if (hud !== 'leaving' || (hologram && wide)) return;
    // One short exit; no timer when the full view was never opened.
    const host = rootRef.current?.ownerDocument.defaultView ?? window;
    const timer = host.setTimeout(() => setHud('off'), 160);
    return () => host.clearTimeout(timer);
  }, [hud, hologram, wide]);
  // A panel at the top of the map ends above Ask Map while it is open.
  useLayoutEffect(() => {
    const host = rootRef.current?.parentElement; if (!host) return;
    host.style.setProperty('--ask-map-occupied', open && !expanded ? `${Math.round(frame.height) + 92}px` : '0px');
  }, [open, expanded, frame.height]);
  const snapshot = captured?.snapshot;
  const withRecords = snapshot ? snapshot.layers.filter(layer => layer.enabled && layer.loaded > 0).length : 0;
  const openAskMap = (event: React.MouseEvent<HTMLButtonElement>) => {
    focusRequest.current = event.detail === 0 ? 'composer' : null;
    setOpen(true); setConditionsOpen(false); setTimelineOpen(false); setOpened(true);
    void loadClient().then(loaded => loaded.getEngines()).catch(() => undefined);
  };
  const activity = <div className="world-map-activity" role="group" aria-label="Map activity" data-place={activitySlot ? 'bar' : 'row'}>
    {renderConditions?.({ expanded: conditionsOpen, onExpandedChange: changeConditions })}
    {renderTimeline?.({ open: timelineOpen, onOpenChange: changeTimeline })}
  </div>;
  return <div ref={rootRef} className="ask-map-anchor" data-hologram={hologram && wide ? true : undefined} style={{ '--ask-map-left': `${frame.left}px`, '--ask-map-width': `${frame.width}px`, '--ask-map-height': `${frame.height}px` } as React.CSSProperties}>
    {/* Weather and the map's time: in the map's bar, or beside Ask Map where a host has no bar. */}
    {activitySlot ? createPortal(activity, activitySlot) : null}
    {/* The map's bottom row: Ask Map at rest is the message field every Ask has, and the camera stands beside it. While
        Ask Map is open its panel takes the field's place and the rest of the row stands on the panel. */}
    <div className="ask-map-row" data-map-obstruction="bottom" data-visible="true" data-open={open || undefined}>
      {activitySlot === undefined && activity}
      <button ref={opener} type="button" className="ask-map-pill ge-composer ge-composer-line" aria-label="Ask Map" title="Ask Map" aria-expanded={open} aria-controls="ask-map-floating-panel" onClick={openAskMap}>
        <Sparkles size={15} aria-hidden="true"/><strong>Ask Map</strong><span className="ask-map-hint"><span><i className="ge-composer-sep" aria-hidden="true"/>Ask about this view</span></span><em className="ge-composer-send" aria-hidden="true"><ArrowUp size={16}/></em>
      </button>
      {onCameraSlot && <div ref={onCameraSlot} className="ask-map-camera-slot"/>}
    </div>
    <section ref={dockRef} id="ask-map-floating-panel" className="ask-map-dock" data-tab={hologram && wide ? tab : undefined} data-open={open} data-expanded={expanded} data-resizing={resizing} data-narrow={frame.narrow} aria-label="Ask Map research" inert={!open}>
      {open && !expanded && <div className="ask-map-resize" role="separator" tabIndex={0} aria-label="Resize Ask Map" aria-orientation="vertical" aria-valuemin={320} aria-valuemax={800} aria-valuenow={width} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setWidth(value => Math.max(320, Math.min(800, value + (event.key === 'ArrowRight' ? 30 : -30)))); } }} onPointerDown={event => {
        if(event.button!==0||event.isPrimary===false)return;
        resizeOwner.current?.dispose(true);
        const start = event.clientX, initial = width, target = event.currentTarget;
        try{target.setPointerCapture(event.pointerId);}catch{/* A cancelled native pointer has no capture. */}
        event.preventDefault();setResizing(true);
        resizeOwner.current=createPointerGeometrySession<number>({
          ...browserGeometryEnvironment(),pointerId:event.pointerId,initial,
          derive:next=>Math.max(320,Math.min(800,initial+(next.clientX-start)*2)),
          preview:next=>{
            const b=boundsRef.current,live=askMapLayout(b.width,b.height,b.left,b.right,next,expanded),root=rootRef.current;
            root?.style.setProperty('--ask-map-left',live.left+'px');root?.style.setProperty('--ask-map-width',live.width+'px');root?.style.setProperty('--ask-map-height',live.height+'px');
            target.setAttribute('aria-valuenow',String(next));
          },
          commit:setWidth,end:()=>{setResizing(false);if(target.hasPointerCapture(event.pointerId))target.releasePointerCapture(event.pointerId);},
        });
      }} onLostPointerCapture={()=>resizeOwner.current?.dispose(true)} />}
      {open && !client && <ResearchPanelSkeleton/>}
      {(open || opened) && client && <ResearchPanel active={open} client={client} expanded={expanded} prefill={prefill} onToggleExpanded={() => setExpanded(value => !value)} onClose={backToMap} onManageGrants={() => {}} onOpenCitation={onCitation} onMapAction={applyAction}
        onWorkspaceSnapshot={setResearch} visualPlacement="inline"
        // In the full view the questions about this view wait in the conversation (Analysis); choosing one fills the bar.
        // Docked, the same questions wait under what Ask Map has read of this view.
        emptyState={{ title: hologram && wide ? 'Ask about this view' : 'Ask about this map', placeholder: 'Ask about this view of the map',
          description: hologram && wide ? 'Answers use this view of the map and the news index. The places an answer names light up on the globe.'
            : snapshot ? `${snapshot.points.length.toLocaleString()} ${snapshot.points.length === 1 ? 'record' : 'records'} on ${withRecords} ${withRecords === 1 ? 'layer' : 'layers'}, and the news index.` : 'Answers use this view of the map and the news index.',
          actions: <React.Suspense fallback={null}><AskMapQuestions snapshot={snapshot || null} capturedAt={captured?.at || 0} onAsk={ask}/></React.Suspense> }}
        onPanelAction={change => { if (change.mode === 'close') setOpen(false); else setExpanded(change.mode === 'expand'); }}
        feed={{ surface: 'map', selectedIds: [], onClear: clearChoice,
          context: available && <button type="button" className="research-composer-chip ask-map-situation"
            aria-pressed={!!attachment} disabled={!attachment && latestTurn?.state === 'running'}
            title={attachment ? 'Remove the saved summary from the next message' : 'Include this saved view, watch, question, answer and verified count only when you send the next message'}
            onClick={() => {
              if (attachment) return clearChoice();
              choice.current = { scene: available };
              setAttachment(choice.current);
            }}>
            {attachment ? <X size={14} aria-hidden="true"/> : <Plus size={14} aria-hidden="true"/>}
            <span>{attachment ? 'Remove situation' : 'Add situation'}</span>
            <span>{available.name}</span>
          </button>,
          prepareContext: async signal => {
            const check = () => {
              signal.throwIfAborted();
              if (!attachment) return;
              const now = activeSituation();
              if (choice.current !== attachment || !now.confirmed || JSON.stringify(now.scene) !== JSON.stringify(attachment.scene)) {
                throw Error('The selected situation changed. Review it and send again.');
              }
            };
            try {
              check();
              const situation = attachment ? await readSituationPin(attachment.scene, signal) : undefined;
              check();
              // Only the map is kept for the full view and for looking up answer places.
              const read = capture();
              const response = await fetch('/api/connectors/research/map/context', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...read, situation }), signal });
              if (!response.ok) throw new Error('Could not capture current map state. Retry; no map action was applied.');
              const { id } = await response.json();
              check();
              return id;
            } finally {
              if (attachment && choice.current === attachment) clearChoice();
            }
          },
          sources: <div className="research-news-sources"><p>{snapshot ? `${snapshot.points.length.toLocaleString()} ${snapshot.points.length === 1 ? 'record' : 'records'} on ${withRecords} of ${snapshot.layers.length} ${snapshot.layers.length === 1 ? 'layer' : 'layers'}, and the whole news index. Layers that are off or still loading are named as such in answers.` : 'The map is read when you ask.'}</p></div>
        }} />}
    </section>
    {hud !== 'off' && <React.Suspense fallback={null}><AskMapFullView snapshot={snapshot || null} capturedAt={captured?.at || 0} stories={captured?.stories || NO_STORIES} leaving={hud === 'leaving'}
      tab={tab} onTab={setTab} recordOpen={recordOpen} research={research} answerPlaces={answerPlaces} onLayer={applyAction}
      onRecord={id => { if (onRecord) onRecord(id); else { const point = snapshot?.points.find(item => item.id === id); if (point) applyAction({ action: 'map-focus', lat: point.lat, lng: point.lng }); } }}
      onTurn={turn} onFocus={place => { applyAction({ action: 'map-focus', lat: place.lat, lng: place.lng }); }}/></React.Suspense>}
  </div>;
}
