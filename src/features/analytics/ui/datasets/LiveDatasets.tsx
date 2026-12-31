import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, LayoutTemplate, Plus, Search, Table2 } from 'lucide-react';
import { datasetClient, relativeTime, subscribeDatasetEvents } from '../../../../platform/datasets/client/datasetClient';
import type { DatasetGraph, DatasetSummary } from '../../../../platform/datasets/shared/datasetContract';
import { datasetTemplate } from '../../../../platform/datasets/shared/datasetTemplates';
import { DETAIL_TABS, DatasetDetail, type DetailTab } from './DatasetDetail';
import { DatasetSetup } from './DatasetSetup';
import { TemplateGallery, TemplateSetup } from './DatasetTemplates';
import { TRANSACTION_TEXT, plural, statusOf } from './datasetFormat';
import './liveData.css';

/**
 * Live data in Analytics (F-407 Phase A): every table that keeps updating, set up once and followed from here. A row
 * opens the dataset; "Add live data" sets one up from a file, a watched file or a web address. The list follows the
 * event stream, so a new version or a waiting one shows without a reload.
 */
const preferenceKey = 'analytics-live-data-v1';
const SOURCE_WORDS: Record<DatasetSummary['source'], string> = { upload: 'Updated by upload', file: 'Watched file', url: 'Web address', filings: 'SEC filings', sheet: 'Sheet table' };

type Mode = { view: 'list' } | { view: 'setup'; file?: File } | { view: 'detail'; id: string; tab?: DetailTab; graph?: { graph: DatasetGraph; from: string }; /** A new request for a section opens it again, wherever the operator went. */ token?: number } | { view: 'templates' } | { view: 'template'; id: string };
/** A section another feature asks for, when it is one. */
const detailTab = (value: string | undefined): DetailTab | undefined => (DETAIL_TABS as readonly string[]).includes(value ?? '') ? value as DetailTab : undefined;

export type DatasetSnapshot = { at: number; rows: DatasetSummary[] };

export default function LiveDatasets({ isActive, snapshot, droppedFile, onDropHandled, openDatasetId, openTab, openToken, openTemplate }: { isActive: boolean; snapshot: { current: DatasetSnapshot | null }; droppedFile?: File | null; onDropHandled?(): void; openDatasetId?: string; openTab?: string; openToken?: number;
  /** "gallery" opens the template gallery; a template ID opens its setup (from Report Studio). */
  openTemplate?: string }) {
  const [datasets, setDatasets] = useState<DatasetSummary[] | null>(() => {
    const last = snapshot.current;
    return last && Date.now() - last.at < 30_000 ? last.rows : null;
  });
  const latest = useRef<AbortController | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [showWithdrawn, setShowWithdrawn] = useState(false);
  const [mode, setMode] = useState<Mode>(() => {
    if (openDatasetId) return { view: 'detail', id: openDatasetId, tab: detailTab(openTab) };
    if (openTemplate) return datasetTemplate(openTemplate) ? { view: 'template', id: openTemplate } : { view: 'templates' };
    try { const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}') as { datasetId?: string }; if (saved.datasetId) return { view: 'detail', id: saved.datasetId }; } catch { /* no saved view */ }
    return { view: 'list' };
  });
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [detailEpoch, setDetailEpoch] = useState(0);
  const load = useCallback(async () => {
    if (refreshTimer.current !== null) { clearTimeout(refreshTimer.current); refreshTimer.current = null; }
    latest.current?.abort();
    const request = new AbortController();
    latest.current = request;
    setError('');
    try {
      const { datasets: rows } = await datasetClient.list(request.signal);
      if (request.signal.aborted) return;
      snapshot.current = rows.length <= 250 ? { at: Date.now(), rows } : null;
      setDatasets(rows);
      setError('');
    } catch (reason) {
      if (!request.signal.aborted) {
        snapshot.current = null;
        setDatasets(null);
        setError(reason instanceof Error ? reason.message : 'Live data could not be read.');
      }
    }
  }, [snapshot]);
  useEffect(() => { void load(); return () => latest.current?.abort(); }, [load]);
  useEffect(() => {
    const invalidate = () => {
      latest.current?.abort();
      snapshot.current = null;
      setDatasets(null);
      setError('');
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => { refreshTimer.current = null; void load(); }, 200);
    };
    const stop = subscribeDatasetEvents(event => {
      const current = modeRef.current;
      if (event.kind === 'dataset-withdrawn' && current.view === 'detail' && current.id === event.datasetId) {
        setDetailEpoch(value => value + 1);
      }
      invalidate();
    });
    window.addEventListener('world-memory:invalidated', invalidate);
    return () => { stop(); window.removeEventListener('world-memory:invalidated', invalidate); if (refreshTimer.current !== null) clearTimeout(refreshTimer.current); refreshTimer.current = null; };
  }, [load, snapshot]);
  // Opening the same dataset again (a new token) returns to it from wherever the operator went in Live data.
  useEffect(() => { if (openDatasetId) setMode({ view: 'detail', id: openDatasetId, tab: detailTab(openTab), token: openToken }); }, [openDatasetId, openTab, openToken]);
  useEffect(() => { if (openTemplate && !openDatasetId) setMode(datasetTemplate(openTemplate) ? { view: 'template', id: openTemplate } : { view: 'templates' }); }, [openTemplate, openDatasetId, openToken]);
  useEffect(() => { if (droppedFile) { setMode({ view: 'setup', file: droppedFile }); onDropHandled?.(); } }, [droppedFile, onDropHandled]);
  useEffect(() => { try { localStorage.setItem(preferenceKey, JSON.stringify(mode.view === 'detail' ? { datasetId: mode.id } : {})); } catch { /* storage full or off */ } }, [mode]);

  // Setup and detail can own body-level column menus; remove them with their view when another tab is shown.
  if (!isActive && mode.view !== 'list') return null;
  if (mode.view === 'setup') return <main className="live-data" aria-label="Live data"><DatasetSetup key={mode.file?.name ?? 'new'} initialFile={mode.file} onCancel={() => setMode({ view: 'list' })} onCreated={dataset => { void load(); setMode({ view: 'detail', id: dataset.id }); }} /></main>;
  if (mode.view === 'detail') return <main className="live-data" aria-label="Live data"><DatasetDetail key={`${mode.id}:${mode.tab ?? ''}:${mode.tab ? mode.token ?? 0 : 0}:${detailEpoch}`} datasetId={mode.id} initialTab={mode.tab} suggestedGraph={mode.graph} onBack={() => { void load(); setMode({ view: 'list' }); }} onMissing={() => setMode({ view: 'list' })} /></main>;
  if (mode.view === 'templates') return <main className="live-data" aria-label="Live data"><TemplateGallery onBack={() => setMode({ view: 'list' })} onChoose={id => setMode({ view: 'template', id })} /></main>;
  if (mode.view === 'template') {
    const template = datasetTemplate(mode.id);
    if (template) return <main className="live-data" aria-label="Live data"><TemplateSetup key={template.id} template={template} onBack={() => { void load(); setMode({ view: 'templates' }); }}
      onOpenDataset={(id, options) => { void load(); setMode({ view: 'detail', id, ...(options ? { tab: options.tab, graph: options.graph } : {}) }); }} /></main>;
  }

  // Never paint the populated-list toolbar for an answer that has not arrived.
  if (!datasets && !error) return <div className="analytics-source-wait" role="status">Opening live data…</div>;
  const active = (datasets ?? []).filter(dataset => dataset.status !== 'withdrawn'), withdrawn = (datasets ?? []).filter(dataset => dataset.status === 'withdrawn');
  const shown = (showWithdrawn ? datasets ?? [] : active).filter(dataset => dataset.name.toLowerCase().includes(query.trim().toLowerCase()));
  const waiting = active.reduce((sum, dataset) => sum + dataset.held, 0);
  return <main className="live-data" aria-label="Live data">
    {!error && datasets && datasets.length === 0
      ? <section className="ge-start">
        <h2>No live data yet</h2>
        <p>Add a table from a synced folder, a web address or a file: CSV, TSV, JSON or Excel. Maps, reports and alerts that use it follow each new version.</p>
        <div className="ge-start-actions">
          <button type="button" className="ge-btn ge-btn-primary" onClick={() => setMode({ view: 'setup' })}><Plus size={15} aria-hidden="true" />Add live data</button>
          <button type="button" className="ge-btn" onClick={() => setMode({ view: 'templates' })}><LayoutTemplate size={15} aria-hidden="true" />Start from a template</button>
        </div>
      </section>
      : <section className="live-data-list-view">
        <div className="live-data-list-head">
          <div><h2 className="sr-only">Live data</h2><p>{datasets ? `${plural(active.length, 'dataset')}${waiting ? ` · ${plural(waiting, 'version')} waiting for you` : ''}` : 'Live data unavailable'}</p></div>
          <label className="analytics-search"><Search size={15} /><input aria-label="Find live data" placeholder="Find live data" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <button type="button" className="analytics-secondary" onClick={() => setMode({ view: 'templates' })}><LayoutTemplate size={16} />Templates</button>
          <button type="button" className="analytics-primary" onClick={() => setMode({ view: 'setup' })}><Plus size={16} />Add live data</button>
        </div>
        {error && <p className="live-data-error" role="alert">{error}<button type="button" className="live-data-link" onClick={() => void load()}>Try again</button></p>}
        <ul className="live-data-list" aria-label="Live datasets">{shown.map(dataset => {
          const status = statusOf(dataset);
          return <li key={dataset.id}><button type="button" className="live-data-list-item" onClick={() => setMode({ view: 'detail', id: dataset.id })} aria-label={`Open ${dataset.name}`}>
            <Table2 size={18} aria-hidden="true" />
            <span className="live-data-list-main"><strong>{dataset.name}</strong><small>{dataset.acceptedRevision ? `${plural(dataset.rows, 'row')} · ${plural(dataset.columns, 'column')} · version ${dataset.acceptedRevision}` : 'Saving the first rows'} · {SOURCE_WORDS[dataset.source]} · {TRANSACTION_TEXT[dataset.transaction].label.toLowerCase()}</small></span>
            <span className="live-data-list-side"><span className={`live-data-status is-${status.tone}`}>{status.text}</span><small>{dataset.bindings ? `Used in ${plural(dataset.bindings, 'place')} · ` : ''}{relativeTime(dataset.updatedAt)}</small></span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </button></li>;
        })}</ul>
        {datasets && !shown.length && <p className="live-data-empty">{query ? `No live data matches “${query}”.` : 'No live data yet.'}</p>}
        {withdrawn.length > 0 && <button type="button" className="live-data-link" onClick={() => setShowWithdrawn(value => !value)}>{showWithdrawn ? 'Hide withdrawn datasets' : `Show ${plural(withdrawn.length, 'withdrawn dataset')}`}</button>}
        <p className="live-data-hint">Drop a CSV, TSV, JSON or Excel file here to add it.</p>
      </section>}
  </main>;
}
