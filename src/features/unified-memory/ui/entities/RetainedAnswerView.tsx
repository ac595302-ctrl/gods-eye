import { noJson } from '../../../../shared/noJson';
import React, { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import { lazy } from '../../../../platform/lazyView';
import { useAppStore } from '../../../../store/useAppStore';

// The research answer renderer is loaded only for a record that kept visuals.
const ResearchAnswer = lazy(() => import('../../../ask-ai/ui/research/ResearchAnswer'));

type Retained = { answer: string; pictures: string[]; citations: Array<{ citation: string; id: string; version: string; coverage: string }>; visuals: unknown[]; capturedAt: string; engine: string; model: string; viewOmitted?: string; imagesOmitted?: string };

/** An Intel Search analysis as it was answered, with its views, scenes, charts and pictures (owner, 17 Dec 2026:
 * "Codex makes visuals inside Intel Search, and that doesn't seem to be sent over or saved in unified memory"). The
 * record's description stays the readable prose; this draws the whole answer from the body kept with the record. A
 * citation opens the retained record it stood for. */
export default function RetainedAnswerView({ objectId, title }: { objectId: string; title: string }) {
  const [made, setMade] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'failed'; body?: Retained; titles?: Map<string, string>; error?: string }>({ status: 'loading' });
  const openWindow = useAppStore(store => store.openWindow);
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    fetch(`/api/connectors/research/retained-answer/${encodeURIComponent(objectId)}`, { credentials: 'same-origin', signal: controller.signal })
      .then(async response => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body.error || 'The retained answer could not be read.'); return body as Retained; })
      // The cited records' own titles, so a citation reads as its source, never as an internal ID.
      .then(async body => {
        const ids = [...new Set(body.citations.map(item => item.id))].slice(0, 60);
        const found = ids.length ? await fetch(`/api/world-memory/objects/by-ids?ids=${ids.map(encodeURIComponent).join(',')}`, { credentials: 'same-origin', signal: controller.signal }).then(response => response.ok ? response.json() : { objects: [] }).catch(() => ({ objects: [] })) : { objects: [] };
        const titles = new Map<string, string>((found.objects || []).map((object: { id: string; displayLabel?: string }) => [object.id, object.displayLabel || '']));
        return { body, titles };
      })
      .then(({ body, titles }) => setState({ status: 'ready', body, titles }), error => { if (!controller.signal.aborted) setState({ status: 'failed', error: error instanceof Error ? error.message : 'The retained answer could not be read.' }); });
    return () => controller.abort();
  }, [objectId]);
  if (state.status === 'loading') return <p className="canonical-record-answer-status" role="status">Reading the answer and its visuals…</p>;
  if (state.status === 'failed' || !state.body) return <p className="canonical-record-answer-status" role="alert">{state.error}</p>;
  const body = state.body;
  const citations: ResearchCitation[] = body.citations.map(item => ({ id: item.citation, provider: 'memory', remoteId: item.id, title: state.titles?.get(item.id) || 'A retained source (removed or not readable now)' }));
  const text = [body.answer, ...body.pictures].join('\n\n');
  // A ready report from this answer as written, with its visuals and sources (owner, 17 Dec 2026: reports made from
  // Unified Memory got none of Intel Search's visuals). No model runs; the report opens in Report Studio.
  const makeReport = async () => {
    try {
      const [{ retainedAnswerReport }, { createReadyReport }] = await Promise.all([import('../../../report-studio/runtime/retainedAnswerReport'), import('../../../report-studio/runtime/reportCreate')]);
      const today = new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
      const report = createReadyReport(retainedAnswerReport({ objectId, title, body, titles: state.titles || new Map(), today }));
      openWindow('report-studio', 'Report Studio', { reportId: report.id }, { width: 1240, height: 780 });
      setMade({ kind: 'ok', text: `Report made with this answer and its visuals: ${report.title}. It is open in Report Studio.` });
    } catch (error) { setMade({ kind: 'error', text: error instanceof Error ? error.message : 'The report could not be made.' }); }
  };
  return <section className="canonical-record-answer" aria-label="Answer with its visuals">
    <header><h4>Answer as written</h4><small>{body.engine} · {body.model} · {new Date(body.capturedAt).toLocaleString()}</small>
      <button type="button" className="ge-btn ge-btn-small" onClick={() => void makeReport()}><FileText size={14} aria-hidden="true" />Make a report</button></header>
    {made && <p className="canonical-record-answer-status" role={made.kind === 'error' ? 'alert' : 'status'}>{made.text}</p>}
    <React.Suspense fallback={<p className="canonical-record-answer-status" role="status">Drawing the visuals…</p>}>
      <ResearchAnswer text={text} citations={citations} visualPlacement="document" onOpenCitation={citation => openWindow('database', 'UNIFIED MEMORY', { objectId: citation.remoteId })}/>
    </React.Suspense>
    {(body.imagesOmitted || body.viewOmitted) && <p className="canonical-record-answer-status">{[body.imagesOmitted, body.viewOmitted].filter(Boolean).join(' ')}</p>}
  </section>;
}
