import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Code2, Ellipsis, Maximize2, RotateCcw } from 'lucide-react';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import type { ResearchCitation } from '../../../shared/externalResearch';
import type { ChatTurn, ResearchWorkspaceSnapshot } from './research/ResearchPanel';
import { splitAnswerVisuals, focusAnswerQuote, scenePresentationText } from '../runtime/answerVisuals';
import { validSceneEvent, type SceneEvent, type SceneResult } from '../../../shared/researchScene';
import { executeSceneProgram, sceneProgramSource, usesSceneWidth, type SceneAssets } from '../runtime/sceneProgram';
import { sanitizeSceneMarkup } from '../runtime/sceneMarkup';
import { sceneMedia } from '../runtime/sceneMedia';
import { RESEARCH_DISPLAY_FRAME_URL } from '../../../shared/researchRuntimePaths';
import { onAppLookChange, shownLook } from '../../../platform/theme/appLook';
import { lookMarkup } from '../../../platform/theme/lookMarkup';
import './sceneSurface.css';
type Scene = { code: string; turnId: string; quote: string; citations: ResearchCitation[]; view?: ChatTurn['view'] };
const parsedScenes = new WeakMap<ChatTurn, Scene | null>();
function turnScene(turn: ChatTurn) {
  if (parsedScenes.has(turn)) return parsedScenes.get(turn) || null;
  const texts = [turn.answer, ...(turn.messages || []).filter(message => message.kind === 'assistant' && message.phase !== 'commentary').map(message => message.text)];
  for (const text of texts) { const output = splitAnswerVisuals(scenePresentationText(text)).visuals.find(item => item.language === 'godseye-scene'); if (output) { const scene = { code: output.content, turnId: turn.id, quote: output.quote, citations: turn.citations, view:turn.view }; parsedScenes.set(turn, scene); return scene; } }
  parsedScenes.set(turn, null); return null;
}

/** The height a drawing had when it was last on screen, so that an answer does not move when it opens again. */
const shownHeights = new Map<string, number>();
/** What the reader chose in a drawing, for when its answer opens again. */
const shownStates = new Map<string, Record<string, unknown>>();
const sceneKey = (scene: Scene) => scene.turnId + scene.code;
/** Only the last twelve drawings. */
function keepLast<T>(kept: Map<string, T>, key: string | undefined, value: T) {
  if (!key) return;
  kept.delete(key); kept.set(key, value);
  if (kept.size > 12) kept.delete(kept.keys().next().value as string);
}

/** Free-form model code owns the scene composition. The host owns safety, provenance and the recoverable chat. */
export default React.memo(function SceneSurface({ snapshot, title, frameTitle, onOpenCitation, fallback, assets, embedded = false, onEnlarge, onBack }: {
  snapshot: ResearchWorkspaceSnapshot | null; title: string; frameTitle?: string; onOpenCitation(citation: ResearchCitation): void; fallback?: React.ReactNode; assets?: SceneAssets | null;
  /** A part of the answer; else the drawing has the whole view, with one way back. The frame stays when this changes. */ embedded?: boolean;
  onEnlarge?(): void; onBack?(): void;
}) {
  const scene = useMemo(() => {
    for (const turn of [...(snapshot?.turns || [])].reverse()) {
      if (turn.state !== 'completed') continue;
      // A new completed answer with no scene must not silently present an old answer's scene as current.
      return turnScene(turn);
    }
    return null;
  }, [snapshot?.turns]);
  const [status, setStatus] = useState(''), [error, setError] = useState(''), [showCode, setShowCode] = useState(false);
  // The rare actions of a drawing stand in a menu that shows on hover and by keyboard.
  const menu = useRef<HTMLDivElement>(null), [menuOpen, setMenuOpen] = useState(false);
  useCloseOnOutside(menu, menuOpen, () => setMenuOpen(false));
  // A press inside the drawing stays in its own frame; the page only notices that it lost the focus.
  useEffect(() => { const page = menu.current?.ownerDocument.defaultView; if (!menuOpen || !page) return; const close = () => setMenuOpen(false); page.addEventListener('blur', close); return () => page.removeEventListener('blur', close); }, [menuOpen]);
  const frame = useRef<HTMLIFrameElement>(null), bridge = useRef<MessagePort | null>(null), owner = useRef<AbortController | null>(null);
  const state = useRef<Record<string, unknown>>({}), result = useRef<SceneResult | null>(null), media = useRef<Record<string, string>>({});
  const latest = useRef(scene); latest.current = scene;
  const currentAssets = useRef(assets); currentAssets.current = assets;
  const onCitation = useRef(onOpenCitation); onCitation.current = onOpenCitation;
  const frameToken = useRef(0), ready = useRef(false), generation = useRef(0), resultGeneration = useRef(0);
  const working = useRef(false), pending = useRef<SceneEvent[]>([]);
  const [rendered, setRendered] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [frameHeight, setFrameHeight] = useState(() => shownHeights.get(scene?.code || '') || 420);
  const nativeResetRevision=useRef(0);
  // Large and back is only another size of the same running drawing: its frame hears it, nothing starts again.
  const inAnswer = useRef(embedded);
  useEffect(() => { if (inAnswer.current === embedded) return; inAnswer.current = embedded; if (ready.current) bridge.current?.postMessage({ type: 'place', token: frameToken.current, embedded }); }, [embedded]);
  const publish = useCallback(() => { const look = shownLook(); if (ready.current && result.current) bridge.current?.postMessage({ type: 'render', token: frameToken.current, generation: resultGeneration.current, nativeResetRevision:nativeResetRevision.current, embedded: inAnswer.current, look, html: lookMarkup(result.current.html, look), media: media.current, assets: currentAssets.current || {} }); }, []);
  const box = useRef<HTMLElement>(null), drawnWidth = useRef(0);
  const run = useCallback(async (event: SceneEvent | null = null, reset = false, quiet = false) => {
    const current = latest.current; if (!current) return;
    const column = box.current?.querySelector('iframe')?.clientWidth || box.current?.clientWidth || 760; drawnWidth.current = column;
    if(event && working.current && !reset){if(pending.current.length<16)pending.current.push(event);else setError('Too many queued scene interactions. Let this update finish.');return;}
    if(reset)pending.current=[];
    working.current=true;
    owner.current?.abort(); const control = new AbortController(); owner.current = control;
    const revision = ++generation.current;
    // Readiness describes this update, including the child's new hit region.
    // Keep the previous scene usable while its replacement is computed.
    setRendered(false); setStatus(quiet ? '' : event ? 'Updating scene…' : 'Building scene…'); setError('');
    try {
      const output = await executeSceneProgram(sceneProgramSource(current.code, current.citations, current.view?.surface || title, reset ? {} : state.current, event, currentAssets.current, current.view, column), control.signal);
      const html = sanitizeSceneMarkup(output.html, current.citations);
      if (control.signal.aborted || generation.current !== revision) return;
      state.current = output.state; keepLast(shownStates, sceneKey(current), output.state); result.current = { ...output, html }; resultGeneration.current=revision;if(reset)nativeResetRevision.current++;publish();
      setStatus('');
      working.current=false;
      const queued=pending.current.shift();if(queued)queueMicrotask(()=>void runRef.current(queued));
      // Media is secondary: first paint and interactions never wait for publisher images.
      const nextMedia = await sceneMedia(html, current.citations, control.signal, reset ? {} : media.current);
      if (!control.signal.aborted && generation.current === revision) { media.current = nextMedia; if(ready.current)bridge.current?.postMessage({type:'media',token:frameToken.current,media:nextMedia}); }
    } catch (failure) { if (!control.signal.aborted && generation.current === revision) { setStatus(''); setRendered(false); setError(failure instanceof Error ? failure.message : 'Scene could not be rendered.'); } }
    finally { if(generation.current===revision){working.current=false;const queued=pending.current.shift();if(queued)queueMicrotask(()=>void runRef.current(queued));} }
  }, [title, publish]);
  const runRef = useRef(run); runRef.current = run;
  const sceneCode = scene?.code;
  useEffect(() => { const kept = latest.current && shownStates.get(sceneKey(latest.current)); state.current = kept || {}; result.current = null; media.current = {}; pending.current=[];working.current=false;setRendered(false);setInteractive(false); setShowCode(false); if (sceneCode) void runRef.current(null, !kept); return () => { generation.current++; owner.current?.abort();pending.current=[];working.current=false;focusAnswerQuote(latest.current?.turnId || '', undefined, frame.current); }; }, [sceneCode, scene?.turnId, assets?.worldLandPaths]);
  useEffect(() => () => { bridge.current?.close(); bridge.current = null; }, []);
  useEffect(() => onAppLookChange(publish), [publish]);
  // A drawing that draws for its width is drawn again when its column has settled at another one; what the reader chose stays.
  useEffect(() => {
    const element = box.current, Observer = element?.ownerDocument.defaultView?.ResizeObserver;
    if (!element || !Observer || !sceneCode || !usesSceneWidth(sceneCode)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = new Observer(() => {
      const width = element.querySelector('iframe')?.clientWidth || element.clientWidth;
      if (!width || !drawnWidth.current || Math.abs(width - drawnWidth.current) < 12) { clearTimeout(timer); return; }
      clearTimeout(timer); timer = setTimeout(() => { if (working.current) return; void runRef.current(null, false, true); }, 180);
    });
    watch.observe(element); return () => { clearTimeout(timer); watch.disconnect(); };
  }, [sceneCode]);
  const connect = () => {
    bridge.current?.close(); ready.current = false;
    const channel = new MessageChannel(); bridge.current = channel.port1; const token = ++frameToken.current;
    channel.port1.onmessage = message => {
      const value = message.data; if (!value || value.token !== token) return;
      if (value.type === 'ready') { ready.current = true; publish(); }
      else if (value.type === 'rendered' && value.generation === generation.current && value.generation === resultGeneration.current) {
        // Commit the host hit-test region before publishing readiness. Opaque
        // child frames and the parent's compositor update on separate clocks.
        setInteractive(true);
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if(frame.current&&frameToken.current===token&&generation.current===value.generation)setRendered(true);
        }));
      }
      else if (inAnswer.current && value.type === 'layout' && value.generation === resultGeneration.current && Number.isSafeInteger(value.height) && value.height >= 40 && value.height <= 2400) { setFrameHeight(value.height); keepLast(shownHeights, latest.current?.code, value.height); }
      else if (value.type === 'event' && validSceneEvent(value.event)) void runRef.current(value.event);
      else if (value.type === 'source' && typeof value.id === 'string') { const citation = latest.current?.citations.find(item => item.id === value.id); if (citation) onCitation.current(citation); }
    };
    frame.current?.contentWindow?.postMessage({ type: 'connect', token }, '*', [channel.port2]);
  };
  return <section ref={box} className={'ask-scene-canvas'+(embedded?' research-embedded-scene':'')} aria-label={title} data-built={rendered}>
    {(() => {
      const options = scene && <div ref={menu} className="ask-scene-options" data-open={menuOpen || undefined}>
        <button type="button" aria-label="Options for this drawing" title="Options" aria-expanded={menuOpen} onClick={() => setMenuOpen(value => !value)}><Ellipsis size={17} aria-hidden="true"/></button>
        {menuOpen && <div className="ask-scene-menu" role="group" aria-label="Options for this drawing">
          {embedded && onEnlarge && <button type="button" onClick={() => { setMenuOpen(false); onEnlarge(); }}><Maximize2 size={15} aria-hidden="true"/>Open large</button>}
          <button type="button" onClick={() => { setMenuOpen(false); void run(null, true); }}><RotateCcw size={15} aria-hidden="true"/>Reset</button>
          <button type="button" aria-pressed={showCode} onClick={() => { setMenuOpen(false); setShowCode(value => !value); }}><Code2 size={15} aria-hidden="true"/>{showCode ? 'Hide code' : 'Show code'}</button>
        </div>}
      </div>;
      return embedded ? options : <header className="ask-scene-toolbar"><button type="button" onClick={onBack}><ArrowLeft size={16} aria-hidden="true"/>Back to the answer</button>{options}</header>;
    })()}
    {scene && !error ? <iframe ref={frame} title={frameTitle ?? 'Model-authored interactive scene'} aria-busy={!rendered} style={{pointerEvents:interactive?'auto':'none',opacity:interactive?1:0,...(embedded?{height:frameHeight}: {})}} sandbox="allow-scripts" referrerPolicy="no-referrer" src={RESEARCH_DISPLAY_FRAME_URL} onLoad={connect} {...(embedded ? {} : { onPointerEnter: (event: React.PointerEvent) => focusAnswerQuote(scene.turnId, scene.quote, event.currentTarget as Node), onPointerLeave: (event: React.PointerEvent) => focusAnswerQuote(scene.turnId, undefined, event.currentTarget as Node) })}/> : <div className="ask-scene-before">{fallback && <div className="ask-scene-original">{fallback}</div>}</div>}
    {(status || error) && <p className="ask-scene-status" data-error={error ? true : undefined} role={error ? 'alert' : 'status'}>{error || status}{error && <button onClick={() => void run()}>Retry scene</button>}</p>}
    {showCode && scene && <aside className="ask-scene-source"><h4>Code of this drawing</h4><pre><code>{scene.code}</code></pre><p>It runs alone: no network, no files and no permissions.</p></aside>}
  </section>;
});
