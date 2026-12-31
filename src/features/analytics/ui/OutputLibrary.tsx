import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Calculator, ChartNoAxesCombined, ChevronLeft, ChevronRight, RefreshCw, Workflow } from 'lucide-react';
import type { ArtifactContext } from '../../../shared/investigationContext';
import { buildUniversalHandoffLaunch, type ResolvedUniversalHandoff } from '../../../shared/universalHandoff';
import { useAppStore } from '../../../store/useAppStore';
import { useOpenAnalytics } from './openHere';
import './derivedOutput.css';

type WorkflowRow = { objectId: string; revision: number; title: string; updatedAt: string };
type OutputPage = { outputs: (ArtifactContext | WorkflowRow)[]; nextOffset: number | null };

export default function OutputLibrary({ onOpen }: { onOpen?(): void } = {}) {
  const [workflows, setWorkflows] = useState(false);
  const [rows, setRows] = useState<OutputPage['outputs']>([]);
  const [offset, setOffset] = useState(0);
  // Workflow pages may stop early to bound the cost of verifying parent access.
  const [previous, setPrevious] = useState<number[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState('');
  const [error, setError] = useState('');
  const [openError, setOpenError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const owner = new AbortController();
    const path = workflows ? '/api/analytics/workflow-outputs' : '/api/analytics/outputs';
    setLoading(true);
    setError('');
    setOpenError('');
    void fetch(path + '?offset=' + offset, {
      signal: owner.signal, credentials: 'same-origin', cache: 'no-store',
    }).then(async response => {
      const value = await response.json() as OutputPage & { error?: string };
      if (!response.ok) throw Error(value.error || 'Saved results could not be read.');
      if (!owner.signal.aborted) {
        setRows(value.outputs);
        setNext(value.nextOffset);
      }
    }).catch(reason => {
      if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'Saved results could not be read.');
    }).finally(() => {
      if (!owner.signal.aborted) setLoading(false);
    });
    return () => owner.abort();
  }, [offset, refresh, workflows]);

  const inspection = useRef<AbortController | null>(null);
  useEffect(() => () => inspection.current?.abort(), []);
  const openAnalytics = useOpenAnalytics();
  async function inspect(row: ArtifactContext | WorkflowRow) {
    const { openWindow } = useAppStore.getState();
    if ('artifactId' in row) {
      onOpen?.();
      openAnalytics(row.title, { artifactContext: row }, false);
      return;
    }
    inspection.current?.abort();
    const owner = new AbortController();
    inspection.current = owner;
    setOpening(row.objectId);
    setOpenError('');
    try {
      const response = await fetch('/api/world-memory/handoff', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([owner.signal, AbortSignal.timeout(12_000)]),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 1, origin: 'analytics', destination: 'analytics', intent: 'open',
          records: [{ objectId: row.objectId, expectedRevision: row.revision }],
        }),
      });
      const result = await response.json() as ResolvedUniversalHandoff & { error?: string };
      if (owner.signal.aborted) return;
      if (!response.ok) {
        if ([403, 404, 409, 410, 422].includes(response.status)) {
          setRows(items => items.filter(item => !('objectId' in item) || item.objectId !== row.objectId));
        }
        throw Error(result.error || 'The workflow output could not be opened.');
      }
      const launch = buildUniversalHandoffLaunch(result);
      onOpen?.();
      if (launch.type === 'analytics') openAnalytics(launch.title, launch.data, false);
      else openWindow(launch.type, launch.title, launch.data, launch.size);
    } catch (reason) {
      if (!owner.signal.aborted) setOpenError(reason instanceof Error ? reason.message : 'The workflow output could not be opened.');
    } finally {
      if (!owner.signal.aborted && inspection.current === owner) {
        inspection.current = null;
        setOpening('');
      }
    }
  }

  function select(workflowView: boolean) {
    setLoading(true);
    setPrevious([]);
    setOffset(0);
    setWorkflows(workflowView);
  }

  return <section className="derived-output derived-output-library" aria-label="Retained outputs">
    <header>
      <h1 className="sr-only">Retained outputs</h1>
      <div className="derived-output-actions">
        <div role="group" aria-label="Output type" className="derived-output-type">
          <button type="button" aria-pressed={!workflows} disabled={Boolean(opening)} onClick={() => { if (workflows) select(false); }}>Calculations &amp; charts</button>
          <button type="button" aria-pressed={workflows} disabled={Boolean(opening)} onClick={() => { if (!workflows) select(true); }}>Workflow outputs</button>
        </div>
        <button type="button" className="ge-btn ge-btn-icon" aria-label="Refresh outputs" title="Refresh" disabled={loading || Boolean(opening)} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={14} aria-hidden="true" /></button>
      </div>
    </header>
    {(error || openError) && <p role="alert">{error || openError}</p>}
    {loading ? <p role="status" className="derived-output-library-loading ge-late"><RefreshCw size={16} className="animate-spin" />Reading saved results…</p>
      : error ? null : !rows.length ? <div className="ge-start">
        <h2>{workflows ? 'No available workflow results on this page' : 'No saved results yet'}</h2>
        <p>{workflows ? 'Only outputs whose sources allow Analytics appear here. Check the original in Unified Files.' : 'Calculate from a source, then open the result or the chart to keep it here.'}</p>
      </div> : <ul>{rows.map(row => {
        const calculation = 'artifactId' in row;
        const id = calculation ? row.artifactId : row.objectId;
        const Icon = calculation ? row.artifactType === 'chart' ? ChartNoAxesCombined : Calculator : Workflow;
        return <li key={id}>
          <Icon size={20} />
          <div><strong>{row.title}</strong>{calculation && <p>{row.operation}</p>}
            <small>{calculation ? row.summary + ' · ' : ''}{new Date(calculation ? row.capturedAt : row.updatedAt).toLocaleString()}</small>
          </div>
          <button type="button" disabled={Boolean(opening)} onClick={() => void inspect(row)}>
            {opening === id ? 'Opening…' : 'Inspect output'} <ArrowUpRight size={13} />
          </button>
        </li>;
      })}</ul>}
    {!loading && !error && (rows.length > 0 || offset > 0 || next !== null) &&
      <nav aria-label="Pages of saved results">
        <button type="button" disabled={!offset || Boolean(opening)} onClick={() => {
          setOffset(previous.at(-1) ?? 0);
          setPrevious(pages => pages.slice(0, -1));
        }}><ChevronLeft size={14} />Previous</button>
        <small>{workflows ? `Page ${previous.length + 1}` : rows.length ? `${offset + 1}–${offset + rows.length} · keeps up to 500 results or 32 MB` : '0 outputs'}</small>
        <button type="button" disabled={next === null || Boolean(opening)} onClick={() => { if (next !== null) { setPrevious(pages => [...pages, offset]); setOffset(next); } }}>Next<ChevronRight size={14} /></button>
      </nav>}
  </section>;
}
