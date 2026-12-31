import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../../platform/lazyView';
import type { ChatTurn } from './ResearchPanel';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import {splitAnswerVisuals} from '../../runtime/answerVisuals';
const SceneSurface = lazy(() => import('../SceneSurface'));

/** One active visual per conversation. Old answers remain readable without
 * retaining a display/computation frame for every historical message.
 * Large is the same drawing in the same place of the page, shown over the whole view (22 Dec 2026): a second one would
 * start again and lose what the reader chose. */
export default function InlineResearchScene({ code, frameTitle, turn, active, onActivate, onOpenCitation, fallback, quote, later=false, release=false, largeCode, onEnlarge }: {
  code: string; frameTitle?: string; turn: ChatTurn; active: boolean; onActivate(): void;
  onOpenCitation(citation: ResearchCitation): void;
  fallback?: React.ReactNode;
  quote?: string;
  /** Not the first drawing of the answer: its frame is made when the reader comes near it. */ later?: boolean;
  /** One of many: its frame is given back when the reader is far from it, and its place keeps its height. */ release?: boolean;
  /** The drawing of this answer that has the whole view. */ largeCode?: string;
  /** Shows this drawing over the whole view; null goes back to its answer. */ onEnlarge?(code: string | null): void;
}) {
  const place = useRef<HTMLParagraphElement>(null), [near, setNear] = useState(!later);
  useEffect(() => {
    if (near || !active || !place.current) return;
    const Observer = place.current.ownerDocument.defaultView?.IntersectionObserver;
    if (!Observer) { setNear(true); return; }
    const watch = new Observer(entries => { if (entries.some(entry => entry.isIntersecting)) setNear(true); }, { rootMargin: '700px 0px' });
    watch.observe(place.current); return () => watch.disconnect();
  }, [near, active]);
  const stage = useRef<HTMLDivElement>(null), kept = useRef(0), scrolled = useRef(0), wasLarge = useRef(false);
  const large = active && largeCode === code;
  useEffect(() => {
    const box = stage.current;
    if (!release || !near || !active || large || !box) return;
    const Observer = box.ownerDocument.defaultView?.IntersectionObserver; if (!Observer) return;
    const watch = new Observer(entries => { const last = entries.at(-1); if (last && !last.isIntersecting && last.boundingClientRect.height > 40) { kept.current = Math.round(last.boundingClientRect.height); setNear(false); } }, { rootMargin: '2600px 0px' });
    watch.observe(box); return () => watch.disconnect();
  }, [release, near, active, large]);
  // A drawing that comes back keeps its room until it has its own height again, so the page does not jump.
  useEffect(() => {
    if (!near || !kept.current) return;
    const timer = setTimeout(() => { if (stage.current) stage.current.style.minHeight = ''; }, 2500);
    return () => clearTimeout(timer);
  }, [near]);
  const scroller = () => stage.current?.closest<HTMLElement>('.research-panel-scroll');
  useLayoutEffect(() => {
    if (wasLarge.current === large) return;
    wasLarge.current = large;
    const box = stage.current; if (!box) return;
    if (large) { box.focus({ preventScroll: true }); return; }
    // Back to the line where the reader was; the keyboard goes back to the drawing's own menu.
    const list = scroller(); if (list) list.scrollTop = scrolled.current;
    if (box.ownerDocument.activeElement === box) box.querySelector<HTMLElement>('.ask-scene-options > button')?.focus({ preventScroll: true });
  }, [large]);
  const [assets, setAssets] = useState<import('../../runtime/sceneProgram').SceneAssets | null>(null);
  useEffect(() => {
    if (!active || !near || !/data-scene-world-(?:land|relief)/.test(code)) return;
    let current = true;
    void Promise.all([import('../../../world-map/widgets/worldLand'),code.includes('data-scene-world-relief')?import('../../../world-map/runtime/worldReliefAsset').then(module=>module.loadWorldReliefDataUrl()):null]).then(([module,relief]) => {
      if (current) setAssets({ worldLandPaths: module.WORLD_LAND_PATHS,worldReliefDataUrl:relief });
    });
    return () => { current = false; };
  }, [active, near, code]);
  const snapshot = useMemo(() => ({
    turns: [{ ...turn, answer: (quote ?? [turn.answer,...(turn.messages || []).map(item=>item.text)].flatMap(text=>splitAnswerVisuals(text).visuals).find(item=>item.language==='godseye-scene'&&item.content===code)?.quote ?? '')+'\n\n```godseye-scene\n' + code + '\n```', messages: [] }],
    conversation: null, running: false, model: '', effort: '', mode: 'default' as const,
    mediaMode: 'rich' as const, plugins: 0, attachments: 0, pendingRequests: 0,
  }), [turn, code, quote]);
  if (!active) return <div className="research-previous-visual"><span>This answer has a drawing.</span><button type="button" onClick={onActivate}>Open the drawing</button></div>;
  if (!near) return <p ref={place} className="research-partial-label" style={kept.current ? { height: kept.current, margin: 0 } : undefined}>Drawing</p>;
  return <div ref={stage} style={kept.current && !large ? { minHeight: kept.current } : undefined} className={large ? 'research-immersive-stage' : undefined} {...(large ? { 'aria-label': 'Expanded answer view', tabIndex: -1, onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); onEnlarge?.(null); } } } : {})}>
    <React.Suspense fallback={<p className="research-partial-label" role="status">Opening the drawing…</p>}>
      <SceneSurface embedded={!large} snapshot={snapshot} frameTitle={frameTitle} title={frameTitle ?? (large ? 'Large drawing' : 'Drawing in this answer')} assets={assets} fallback={fallback}
        onOpenCitation={onOpenCitation} onEnlarge={onEnlarge && (() => { scrolled.current = scroller()?.scrollTop ?? 0; onEnlarge(code); })} onBack={() => onEnlarge?.(null)}/>
    </React.Suspense>
  </div>;
}
