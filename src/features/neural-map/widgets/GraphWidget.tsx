import React, { useEffect, useMemo, useState } from 'react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { GRAPH_WIDGET_PAGE_LIMIT, graphWidgetEmptyReason, graphWidgetPage, graphWidgetView, type GraphWidgetPage } from './graphWidgetModel';

type Read = { status: 'loading' | 'ready' | 'failed'; page?: GraphWidgetPage; error?: string };
const READ_TIMEOUT_MS = 20_000;

/** A bounded preview of the Neural Map: the same canonical Unified Memory page its Load reads (graphWidgetModel.ts).
 * A local read only; opening Command Center never starts a model run. Refresh reads again and keeps the last page on
 * screen until the new one arrives. Names are shown whole (below the drawing and as each node's tooltip), never cut. */
export default React.memo(function GraphWidget({ variant, onOpen, refreshKey }: FeatureWidgetProps) {
  const [read, setRead] = useState<Read>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [focus, setFocus] = useState('');
  useEffect(() => {
    const owner = new AbortController();
    const timer = window.setTimeout(() => owner.abort(new DOMException('Unified Memory did not answer within 20 seconds.', 'TimeoutError')), READ_TIMEOUT_MS);
    setRead((current) => ({ status: 'loading', page: current.page }));
    void (async () => {
      try {
        const { intelRuntimeClient } = await import('../../../application/clients/intelRuntimeClient');
        const raw = await intelRuntimeClient.getWorldMemoryGraphV2({ limit: GRAPH_WIDGET_PAGE_LIMIT, policyProfile: 'investigative', signal: owner.signal });
        if (!owner.signal.aborted) setRead({ status: 'ready', page: graphWidgetPage(raw) });
      } catch (error) {
        const reason: unknown = owner.signal.reason;
        const timedOut = reason instanceof DOMException && reason.name === 'TimeoutError';
        if (owner.signal.aborted && !timedOut) return;
        const message = timedOut ? (reason as DOMException).message : error instanceof Error ? error.message : 'Unified Memory could not be read.';
        setRead((current) => ({ status: 'failed', page: current.page, error: message }));
      } finally { window.clearTimeout(timer); }
    })();
    return () => { window.clearTimeout(timer); owner.abort(new DOMException('The widget closed.', 'AbortError')); };
  }, [refreshKey, attempt]);

  const view = useMemo(() => read.page ? graphWidgetView(read.page, focus, variant) : null, [read.page, focus, variant]);
  const retry = <button type="button" className="cw-inline" onClick={() => setAttempt((value) => value + 1)}>Try again</button>;
  if (!read.page) {
    return <div className="widget-neural-map">{read.status === 'failed'
      ? <p className="cw-quiet" role="alert">Unified Memory did not answer. {read.error} {retry}</p>
      : <WidgetWaiting label="Reading Unified Memory" rows={1} height={230} />}</div>;
  }
  if (!view?.center) {
    return <div className="widget-neural-map"><p className="cw-quiet">{graphWidgetEmptyReason(read.page)} <button type="button" className="cw-inline" onClick={() => onOpen()}>Open Neural Map</button></p></div>;
  }
  const { center, nodes, links } = view;
  const ring = Math.max(1, nodes.length - 1);
  const at = new Map(nodes.map((node, index) => {
    if (!index) return [node.id, { x: 160, y: 92 }] as const;
    const angle = -Math.PI / 2 + (index - 1) * Math.PI * 2 / ring;
    return [node.id, { x: 160 + 122 * Math.cos(angle), y: 92 + 68 * Math.sin(angle) }] as const;
  }));
  const linkWord = (count: number) => `${count} recorded link${count === 1 ? '' : 's'}`;
  // A link between two outer records bends away from the centre, so it never seems to pass through the chosen record.
  const linkPath = (a: { x: number; y: number }, b: { x: number; y: number }, touchesCenter: boolean) => {
    if (touchesCenter) return `M${a.x},${a.y} L${b.x},${b.y}`;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, span = Math.hypot(b.x - a.x, b.y - a.y);
    let dx = mx - 160, dy = my - 92, length = Math.hypot(dx, dy);
    if (length < 1) { dx = a.y - b.y; dy = b.x - a.x; length = Math.hypot(dx, dy) || 1; }
    const bend = 0.6 * span;
    return `M${a.x},${a.y} Q${mx + dx / length * bend},${my + dy / length * bend} ${b.x},${b.y}`;
  };
  return <div className="widget-neural-map">
    <svg viewBox="0 0 320 184" role="group" aria-label="Unified Memory records and their recorded links">
      {links.map((link) => { const a = at.get(link.source)!, b = at.get(link.target)!;
        return <path key={link.id} d={linkPath(a, b, link.source === center.id || link.target === center.id)} fill="none" stroke="var(--ge-ink-4)" strokeWidth={1.2} strokeDasharray={link.inferred ? '4 3' : undefined}><title>{link.label}</title></path>; })}
      {nodes.map((node) => { const p = at.get(node.id)!, chosen = node.id === center.id;
        return <g key={node.id} tabIndex={0} role="button" aria-pressed={chosen} aria-label={`Show ${node.name}`} onClick={() => setFocus(node.id)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setFocus(node.id); } }}>
          <title>{`${node.name} · ${node.typeLabel}`}</title>
          <circle cx={p.x} cy={p.y} r={chosen ? 15 : 9} fill="var(--ge-bg-2)" stroke={node.color} strokeWidth={chosen ? 2 : 1.5} />
        </g>; })}
    </svg>
    <div className="widget-neural-focus">
      <strong>{center.name}</strong>
      <small>{center.typeLabel}, {center.links ? linkWord(center.links) : 'no recorded links on this page'}</small>
    </div>
    <button type="button" className="cw-inline" onClick={() => onOpen({ initialEntityId: center.objectId, initialEntityLabel: center.name, initialIncludeNeighbours: true })}>Open in Neural Map</button>
    {read.status === 'failed' && <p className="cw-quiet" role="alert">Could not read it again: {read.error} {retry}</p>}
  </div>;
});
