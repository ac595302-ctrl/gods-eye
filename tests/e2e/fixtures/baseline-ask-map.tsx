// Test-only exact pre-audit implementation from 2d350592beaba6c20a9e1342893de7f1072c3dc6; imports rebased.
import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import ResearchPanel from '../../../src/features/ask-ai/ui/research/DeferredResearchPanel';
import { researchClient } from '../../../src/features/ask-ai/ui/research/researchClient';
import type { ResearchCitation } from '../../../src/shared/externalResearch';
import type { MapResearchAction, MapResearchSnapshot } from '../../../src/shared/mapResearch';
import '../../../src/features/ask-ai/ui/research/research.css';
import '../../../src/features/ask-ai/ui/research/agentActivity.css';
import '../../../src/features/world-map/ui/askMap.css';
import '../../../src/features/world-map/ui/worldMapMaterial.css';
import { ASK_MAP_DEFAULT_WIDTH, askMapLayout } from '../../../src/features/world-map/ui/askMapLayout';

export default function AskMapPane({ getSnapshot, onAction, onCitation }: {
  getSnapshot(): MapResearchSnapshot; onAction(change: MapResearchAction): () => void; onCitation(citation: ResearchCitation): void;
}) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(ASK_MAP_DEFAULT_WIDTH);
  const [resizing, setResizing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0, left: 0, right: 0 });
  useLayoutEffect(() => {
    const parent = rootRef.current?.parentElement;
    if (!parent) return;
    const blockers = Array.from(parent.querySelectorAll<HTMLElement>('[data-map-obstruction]'));
    const measure = () => {
      const rect = parent.getBoundingClientRect();
      let left = 0, right = rect.width;
      for (const blocker of blockers) {
        if (blocker.dataset.visible !== 'true' || !blocker.getClientRects().length) continue;
        const size = blocker.offsetWidth;
        if (blocker.dataset.mapObstruction === 'left') left = size + 24;
        else right = rect.width - size - 24;
      }
      setBounds(previous => previous.width === rect.width && previous.height === rect.height && previous.left === left && previous.right === right
        ? previous : { width: rect.width, height: rect.height, left, right });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(parent); blockers.forEach(blocker => resize.observe(blocker));
    const visibility = new MutationObserver(measure);
    blockers.forEach(blocker => visibility.observe(blocker, { attributes: true, attributeFilter: ['data-visible'] }));
    measure();
    return () => { resize.disconnect(); visibility.disconnect(); };
  }, []);
  const frame = askMapLayout(bounds.width, bounds.height, bounds.left, bounds.right, width, expanded);
  const snapshot = open ? getSnapshot() : null;
  return <div ref={rootRef} className="ask-map-anchor" style={{ '--ask-map-left': `${frame.left}px`, '--ask-map-width': `${frame.width}px`, '--ask-map-height': `${frame.height}px` } as React.CSSProperties}>
    <button type="button" className="ask-map-pill absolute liquid-pill" aria-expanded={open} aria-controls="ask-map-floating-panel" onClick={() => { setOpen(value => !value); if (!open) { setOpened(true); void researchClient.getEngines().catch(() => undefined); } }}><Sparkles size={16} aria-hidden="true" /><span>Ask Map</span>{open ? <ChevronDown size={15} className="ask-map-pill-chevron" aria-hidden="true" /> : <ChevronUp size={15} className="ask-map-pill-chevron" aria-hidden="true" />}</button>
    <section id="ask-map-floating-panel" className="ask-map-dock" data-open={open} data-expanded={expanded} data-resizing={resizing} data-narrow={frame.narrow} aria-label="Ask Map research" inert={!open}>
      {open && !expanded && <div className="ask-map-resize" role="separator" tabIndex={0} aria-label="Resize Ask Map" aria-orientation="vertical" aria-valuemin={320} aria-valuemax={800} aria-valuenow={width} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setWidth(value => Math.max(320, Math.min(800, value + (event.key === 'ArrowRight' ? 30 : -30)))); } }} onPointerDown={event => {
        const start = event.clientX, initial = width, target = event.currentTarget;
        target.setPointerCapture(event.pointerId); setResizing(true);
        const move = (next: PointerEvent) => setWidth(Math.max(320, Math.min(800, initial + (next.clientX - start) * 2)));
        const stop = () => { setResizing(false); target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', stop); target.removeEventListener('pointercancel', stop); };
        target.addEventListener('pointermove', move); target.addEventListener('pointerup', stop); target.addEventListener('pointercancel', stop);
      }} />}
      {(open || opened) && <ResearchPanel active={open} client={researchClient} expanded={expanded} onToggleExpanded={() => setExpanded(value => !value)} onClose={() => setOpen(false)} onManageGrants={() => {}} onOpenCitation={onCitation} onMapAction={onAction}
        onPanelAction={change => { if (change.mode === 'close') setOpen(false); else setExpanded(change.mode === 'expand'); }}
        feed={{ surface: 'map', selectedIds: [], context: null, onClear() {},
          prepareContext: async signal => {
            const response = await fetch('/api/connectors/research/map/context', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(getSnapshot()), signal });
            if (!response.ok) throw new Error('Could not capture current map state. Retry; no map action was applied.');
            return (await response.json()).id;
          },
          sources: <div className="research-news-sources"><p>The entire available map snapshot and news index are searchable. Disabled or unloaded layers are labeled; they are not fabricated data.</p><p>{snapshot?.points.length || 0} available events · {snapshot?.layers.length || 0} layers</p>{snapshot?.layers.map(layer => <div className="ask-map-layer-row" key={layer.id}><span>{layer.name}</span><small>{layer.enabled ? 'On' : 'Off'} · {layer.loaded} loaded</small></div>)}</div>,
        }} />}
    </section>
  </div>;
}
