import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Bell, ChevronLeft, ChevronRight, Download, Pause, Play, RefreshCw, Sheet, Upload } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import UniversalHandoffMenu from '../../../unified-memory/ui/UniversalHandoffMenu';
import { datasetClient, datasetSourceLabel, relativeTime, subscribeDatasetEvents, type DatasetDetail as Detail, type PendingOutcome, type RevisionOutcome } from '../../../../platform/datasets/client/datasetClient';
import type { DatasetCheck, DatasetColumn, DatasetGraph, DatasetRevision, DatasetRowsPage, LiveDataset } from '../../../../platform/datasets/shared/datasetContract';
import { ColumnMenu, DatasetGrid, type ColumnDraft } from './DatasetGrid';
import { CheckEditor } from './DatasetChecks';
import { DatasetGraphPanel } from './DatasetGraphPanel';
import { DatasetPlacesSection } from './DatasetPlacesSection';
import { placesPoint } from '../../../../platform/datasets/shared/datasetPlaces';
import { stopConfirmText, stopWhereText, stopsWhereListed } from '../../../../platform/datasets/shared/datasetUses';
import { TRANSACTION_TEXT, checkText, count, diffText, meaningText, plural, revisionOriginText, revisionStatusText, statusOf } from './datasetFormat';

/**
 * One live dataset (F-407): its rows at any accepted revision, what each new version changed, the versions waiting for
 * the operator, its columns, checks, what uses it and where it comes from. The view follows the event stream, so a new
 * version appears without a reload. Nothing here runs a model.
 */
export type DetailTab = 'rows' | 'changes' | 'columns' | 'checks' | 'graph' | 'uses' | 'settings';
type Tab = DetailTab;
export const DETAIL_TABS: readonly DetailTab[] = ['rows', 'changes', 'columns', 'checks', 'graph', 'uses', 'settings'];
const TABS: Array<{ id: Tab; label: string }> = [{ id: 'rows', label: 'Rows' }, { id: 'changes', label: 'Changes' }, { id: 'columns', label: 'Columns' }, { id: 'checks', label: 'Checks' }, { id: 'graph', label: 'Neural Map' }, { id: 'uses', label: 'Used in' }, { id: 'settings', label: 'Settings' }];
const PAGE = 100;
const FEATURE_LABELS: Record<string, string> = { 'report-studio': 'Report Studio', 'world-map': 'World Map', 'neural-map': 'Neural Map', alerts: 'Alerts', 'intel-search': 'Intel Search', analytics: 'Analytics' };

const columnEdit = (column: ColumnDraft, before: DatasetColumn) => ({
  id: column.id,
  ...(column.name !== before.name ? { name: column.name } : {}),
  ...(column.type !== before.type ? { type: column.type } : {}),
  ...(column.role !== before.role ? { role: column.role } : {}),
  unit: column.unit ?? null, direction: column.direction ?? null, place: column.place ?? null, entity: column.entity ?? null, confirmed: true,
});

export function outcomeText(outcome: RevisionOutcome | PendingOutcome): string {
  if ('pending' in outcome && outcome.pending) return 'Saving the rows. The new version appears here when it is ready.';
  const result = outcome as RevisionOutcome;
  if (result.unchanged) return 'This file is the same as the latest version; nothing changed.';
  const revision = result.revision;
  if (!revision) return 'Saved.';
  if (revision.status === 'held') return `Version ${revision.revision} waits for you: ${(revision.heldReasons[0] ?? 'it changes something in use').replace(/\.$/, '')}.`;
  if (revision.status === 'accepted') return `Version ${revision.revision} accepted: ${diffText({ ...revision.diff, ignored: revision.transaction === 'append' ? revision.diff.ignored : 0 })}.`;
  return `Version ${revision.revision}: ${revisionStatusText(revision)}.`;
}

/** The short line after an action. A held version has its own banner with "Review it", so it gets no second line. */
const noticeFor = (outcome: RevisionOutcome | PendingOutcome) => !('pending' in outcome && outcome.pending) && (outcome as RevisionOutcome).revision?.status === 'held' ? '' : outcomeText(outcome);

export function DatasetDetail({ datasetId, onBack, onMissing, initialTab, suggestedGraph }: {
  datasetId: string; onBack(): void; /** A saved dataset that no longer exists. */ onMissing?(): void;
  /** The section to open on: Neural Map from a template's results (with its graph as a draft to preview), or the
   * section another feature asks for (a Sheet's Use in: Columns for its places, Neural Map for a graph). */
  initialTab?: Tab; suggestedGraph?: { graph: DatasetGraph; from: string };
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab ?? 'rows');
  const [focusRevision, setFocusRevision] = useState<number | null>(null);
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState('');
  const [reloadRows, setReloadRows] = useState(0);
  const upload = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const missing = useRef(onMissing);
  missing.current = onMissing;

  const load = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const value = await datasetClient.detail(datasetId);
      if (mine === generation.current) { setDetail(value); setError(''); }
    } catch (reason) {
      if (mine !== generation.current) return;
      if ((reason as { status?: number })?.status === 404) { missing.current?.(); return; }
      setError(reason instanceof Error ? reason.message : 'The dataset could not be read.');
    }
  }, [datasetId]);
  const firstTab = useRef(initialTab ?? 'rows');
  useEffect(() => { setDetail(null); setTab(firstTab.current); firstTab.current = 'rows'; setNotice(''); void load(); }, [load]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = subscribeDatasetEvents(event => {
      if (event.datasetId !== datasetId) return;
      if (event.kind === 'revision-accepted') setReloadRows(value => value + 1);
      if (event.kind === 'source-error' && event.message) setNotice(event.message);
      if (!timer) timer = setTimeout(() => { timer = null; void load(); }, 300);
    });
    return () => { stop(); if (timer) clearTimeout(timer); };
  }, [datasetId, load]);

  const act = async (label: string, work: () => Promise<void>) => {
    setBusy(label); setError('');
    try { await work(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'That did not work.'); } finally { setBusy(''); }
  };
  const dataset = detail?.dataset;
  const summary = useMemo(() => dataset && statusOf({ status: dataset.status, held: detail!.held.length, stale: Boolean(dataset.sourceState.staleSince), lastError: dataset.sourceState.lastError, acceptedRevision: dataset.acceptedRevision }), [dataset, detail]);
  if (!detail || !dataset || !summary) return <section className="live-data-detail" aria-label="Live dataset">
    <header className="live-data-subhead"><button type="button" className="analytics-text-button" onClick={onBack}><ArrowLeft size={15} />All live data</button></header>
    {error ? <p className="live-data-error" role="alert">{error}</p> : <p className="live-data-progress" role="status">Opening the dataset…</p>}
  </section>;

  const withdrawn = dataset.status === 'withdrawn';
  const accepted = detail.revisions.find(revision => revision.revision === dataset.acceptedRevision);
  const saveColumn = async (column: ColumnDraft) => {
    const before = dataset.columns.find(entry => entry.id === column.id)!;
    const outcome = await datasetClient.editColumns(dataset.id, [columnEdit(column, before)]);
    if ('revision' in outcome && outcome.revision) setNotice(noticeFor(outcome));
    await load();
    setReloadRows(value => value + 1);
  };
  /** The sheet a table's dataset follows, in Report Studio (it opens from this device or from Memory). Read from the
   * store when clicked: this runs after the loading return, where a hook may not be called. */
  const openSheet = (source: LiveDataset['source']) => { if (source.kind === 'sheet') useAppStore.getState().openWindow('report-studio', 'Report Studio', { sheet: { id: source.document, title: source.title || source.name } }, { width: 1240, height: 780 }); };
  const uploadVersion = (file: File) => act('Uploading the new version', async () => {
    const outcome = await datasetClient.uploadRevision(dataset.id, file);
    setNotice(noticeFor(outcome));
    await load();
  });

  return <section className="live-data-detail" aria-label={dataset.name}>
    <header className="live-data-subhead"><button type="button" className="analytics-text-button" onClick={onBack}><ArrowLeft size={15} />All live data</button></header>
    <div className="live-data-detail-top">
      <div className="live-data-detail-title">
        <h2>{dataset.name}</h2>
        <p>{accepted ? `${plural(accepted.rows, 'row')} · version ${dataset.acceptedRevision}` : 'No accepted version yet'} · {datasetSourceLabel(dataset.source)}{dataset.sourceState.lastChangedAt ? ` · changed ${relativeTime(dataset.sourceState.lastChangedAt)}` : accepted ? ` · ${relativeTime(accepted.decidedAt ?? accepted.receivedAt)}` : ''}</p>
        <span className={`live-data-status is-${summary.tone}`}>{summary.text}</span>
      </div>
      <div className="live-data-detail-actions">
        {!withdrawn && dataset.source.kind !== 'upload' && dataset.source.kind !== 'sheet' && <button type="button" className="analytics-secondary" disabled={Boolean(busy)} onClick={() => void act('Checking the source', async () => { const value = await datasetClient.checkNow(dataset.id); setNotice(value.dataset.sourceState.lastError ? `The check failed: ${value.dataset.sourceState.lastError}` : value.dataset.acceptedRevision !== dataset.acceptedRevision || value.dataset.latestRevision !== dataset.latestRevision ? 'Checked: a new version arrived.' : 'Checked: nothing changed.'); await load(); })}><RefreshCw size={15} />Check now</button>}
        {!withdrawn && dataset.source.kind !== 'sheet' && <button type="button" className="analytics-secondary" disabled={Boolean(busy)} onClick={() => upload.current?.click()}><Upload size={15} />Upload a new version</button>}
        {dataset.source.kind === 'sheet' && <button type="button" className="analytics-secondary" onClick={() => openSheet(dataset.source)}><Sheet size={15} />Open the sheet</button>}
        <input ref={upload} type="file" accept=".csv,.tsv,.tab,.txt,.json,.xlsx,.xlsm" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void uploadVersion(file); }} />
        {detail.memory && <UniversalHandoffMenu key={detail.memory.id + ':' + detail.memory.revision} records={[detail.memory]} origin="analytics" label="Use in" className="analytics-secondary" destinations={['files', 'world-map', 'neural-map', 'intel-search', 'report-studio']} />}
      </div>
    </div>
    {busy && <p className="live-data-progress" role="status">{busy}…</p>}
    {notice && <p className="live-data-notice" role="status">{notice}<button type="button" className="live-data-link" onClick={() => setNotice('')}>Dismiss</button></p>}
    {error && <p className="live-data-error" role="alert">{error}</p>}
    {detail.held.map(revision => <div key={revision.revision} className="live-data-banner is-wait">
      <AlertTriangle size={16} aria-hidden="true" />
      <p><strong>Version {revision.revision} waits for you.</strong> {revision.heldReasons.join(' ')}</p>
      <button type="button" className="analytics-primary" onClick={() => { setFocusRevision(revision.revision); setTab('changes'); }}>Review it</button>
    </div>)}
    {dataset.sourceState.lastError && !withdrawn && <div className="live-data-banner is-warn"><AlertTriangle size={16} aria-hidden="true" /><p><strong>The last check failed {relativeTime(dataset.sourceState.lastErrorAt)}.</strong> {dataset.sourceState.lastError} The rows shown are from the latest accepted version.</p></div>}
    {dataset.sourceState.staleSince && !withdrawn && <div className="live-data-banner is-warn"><AlertTriangle size={16} aria-hidden="true" /><p><strong>No new data on time.</strong> Expected within {dataset.cadence ? plural(dataset.cadence.staleAfterHours, 'hour') : 'its usual time'}; the latest change was {relativeTime(dataset.sourceState.lastChangedAt ?? dataset.createdAt)}.</p></div>}
    {withdrawn && <div className="live-data-banner is-off"><p><strong>Withdrawn.</strong> Its rows stay readable at their versions; it takes no new versions and is not in Memory.</p></div>}

    <nav className="live-data-tabs" aria-label={`${dataset.name} sections`}>
      {TABS.map(item => <button type="button" key={item.id} aria-pressed={tab === item.id} onClick={() => setTab(item.id)}>{item.label}{item.id === 'changes' && detail.held.length > 0 && <span className="live-data-count">{detail.held.length}</span>}{item.id === 'uses' && detail.bindings.length > 0 && <span className="live-data-count is-quiet">{detail.bindings.length}</span>}</button>)}
    </nav>
    <div className="live-data-panel">
      {tab === 'rows' && <RowsPanel dataset={dataset} revisions={detail.revisions} reload={reloadRows} onEdit={withdrawn ? undefined : saveColumn} />}
      {tab === 'changes' && <ChangesPanel dataset={dataset} initial={detail.revisions} focus={focusRevision} onDecided={async outcome => { setNotice(noticeFor(outcome)); setFocusRevision(null); await load(); setReloadRows(value => value + 1); }} />}
      {tab === 'columns' && <ColumnsPanel dataset={dataset} revision={accepted} onEdit={withdrawn ? undefined : saveColumn} onChanged={load} />}
      {tab === 'checks' && <ChecksPanel dataset={dataset} revision={accepted} disabled={withdrawn} onSaved={load} />}
      {tab === 'graph' && <DatasetGraphPanel detail={detail} onChanged={load} onOpenColumns={() => setTab('columns')} suggested={suggestedGraph} />}
      {tab === 'uses' && <UsesPanel detail={detail} onChanged={load} onOpenGraph={() => setTab('graph')} />}
      {tab === 'settings' && <SettingsPanel dataset={dataset} onSaved={load} onWithdrawn={async () => { await load(); setTab('rows'); }} />}
    </div>
  </section>;
}

function RowsPanel({ dataset, revisions, reload, onEdit }: { dataset: LiveDataset; revisions: DatasetRevision[]; reload: number; onEdit?: (column: ColumnDraft) => Promise<void> }) {
  const [revision, setRevision] = useState<number | 'latest'>('latest');
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<DatasetRowsPage | null>(null);
  const [error, setError] = useState('');
  const wanted = revision === 'latest' ? dataset.acceptedRevision : revision;
  useEffect(() => { setOffset(0); }, [wanted]);
  useEffect(() => {
    if (!wanted) { setPage(null); return; }
    const controller = new AbortController();
    datasetClient.rows(dataset.id, { revision: wanted, offset, limit: PAGE }, controller.signal)
      .then(value => { if (!controller.signal.aborted) { setPage(value); setError(''); } })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'The rows could not be read.'); });
    return () => controller.abort();
  }, [dataset.id, wanted, offset, reload]);
  const acceptedRevisions = revisions.filter(entry => entry.status === 'accepted');
  if (!dataset.acceptedRevision) return <p className="live-data-progress" role="status">The first rows are being saved…</p>;
  // The page's columns are the dataset's current names and meanings; a column the selected version did not have shows blank.
  const columns = dataset.columns.filter(column => column.missingSince === undefined || (page?.rows.some(row => row.values[column.id] !== undefined && row.values[column.id] !== null) ?? false));
  return <div className="live-data-rows">
    <div className="live-data-rows-bar">
      <label className="live-data-field inline"><span>Showing</span><select aria-label="Showing" value={revision} onChange={event => setRevision(event.target.value === 'latest' ? 'latest' : Number(event.target.value))}>
        <option value="latest">Latest version ({dataset.acceptedRevision})</option>
        {acceptedRevisions.filter(entry => entry.revision !== dataset.acceptedRevision).map(entry => <option key={entry.revision} value={entry.revision}>Version {entry.revision} · {relativeTime(entry.decidedAt ?? entry.receivedAt)}</option>)}
      </select></label>
      {page && page.total > 0 && <a className="live-data-link live-data-export" href={datasetClient.xlsxUrl(dataset.id, page.revision)} download><Download size={13} aria-hidden="true" />Excel file of version {page.revision}</a>}
      {page && <div className="live-data-pager"><button type="button" className="analytics-icon-button" aria-label="Previous rows" disabled={offset === 0} onClick={() => setOffset(value => Math.max(0, value - PAGE))}><ChevronLeft size={16} /></button><span>{page.total ? `${count(offset + 1)}–${count(Math.min(offset + PAGE, page.total))} of ${count(page.total)}` : 'No rows'}</span><button type="button" className="analytics-icon-button" aria-label="Next rows" disabled={offset + PAGE >= page.total} onClick={() => setOffset(value => value + PAGE)}><ChevronRight size={16} /></button></div>}
    </div>
    {error && <p className="live-data-error" role="alert">{error}</p>}
    {page && <DatasetGrid caption={`${dataset.name}, version ${page.revision}`} columns={columns} rows={page.rows} keyColumns={dataset.key} onEdit={wanted === dataset.acceptedRevision ? onEdit : undefined}
      empty={<p className="live-data-empty">This version has no rows.</p>} />}
    {revision !== 'latest' && <p className="live-data-hint">An older version shows its own rows with today’s column names. Columns are changed on the latest version.</p>}
  </div>;
}

function ChangesPanel({ dataset, initial, focus, onDecided }: { dataset: LiveDataset; initial: DatasetRevision[]; focus: number | null; onDecided(outcome: RevisionOutcome | PendingOutcome): Promise<void> }) {
  const [revisions, setRevisions] = useState(initial);
  const [selected, setSelected] = useState<number>(focus ?? initial[0]?.revision ?? 0);
  const [more, setMore] = useState(initial.length >= 20);
  const [loadingMore, setLoadingMore] = useState(false), [moreError, setMoreError] = useState('');
  useEffect(() => { setRevisions(current => { const known = new Set(initial.map(entry => entry.revision)); return [...initial, ...current.filter(entry => !known.has(entry.revision))].sort((a, b) => b.revision - a.revision); }); }, [initial]);
  useEffect(() => { if (focus) setSelected(focus); }, [focus]);
  const revision = revisions.find(entry => entry.revision === selected);
  const loadMore = async () => {
    const oldest = revisions.at(-1)?.revision;
    if (!oldest) return;
    setLoadingMore(true); setMoreError('');
    try {
      const value = await datasetClient.revisions(dataset.id, oldest);
      setRevisions(current => [...current, ...value.revisions.filter(entry => !current.some(known => known.revision === entry.revision))]);
      setMore(value.revisions.length >= 50);
    } catch (reason) { setMoreError(reason instanceof Error ? reason.message : 'Older versions could not be read.'); }
    finally { setLoadingMore(false); }
  };
  return <div className="live-data-changes">
    <ol className="live-data-revision-list" aria-label="Versions, newest first">
      {revisions.map(entry => <li key={entry.revision}><button type="button" aria-pressed={entry.revision === selected} onClick={() => setSelected(entry.revision)}>
        <span className="live-data-revision-head"><strong>Version {entry.revision}</strong><span className={`live-data-status is-${entry.status === 'held' ? 'wait' : entry.status === 'accepted' ? 'ok' : 'off'}`}>{revisionStatusText(entry)}</span></span>
        <small>{relativeTime(entry.receivedAt)} · {entry.status === 'held' || entry.status === 'accepted' ? diffText(entry.diff) : entry.originalName}</small>
      </button></li>)}
      {more && <li><button type="button" className="live-data-link" disabled={loadingMore} onClick={() => void loadMore()}>Older versions</button>{moreError && <p className="live-data-error" role="alert">{moreError}</p>}</li>}
    </ol>
    {revision ? <RevisionView key={revision.revision} dataset={dataset} revision={revision} onDecided={onDecided} /> : <p className="live-data-empty">No versions yet.</p>}
  </div>;
}

function RevisionView({ dataset, revision, onDecided }: { dataset: LiveDataset; revision: DatasetRevision; onDecided(outcome: RevisionOutcome | PendingOutcome): Promise<void> }) {
  const [note, setNote] = useState('');
  const [renames, setRenames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const removed = revision.diff.schemaChanges.filter(change => change.kind === 'removed');
  const added = revision.diff.schemaChanges.filter(change => change.kind === 'added');
  const columns = useMemo(() => {
    const known = new Set(dataset.columns.map(column => column.id));
    return [...dataset.columns, ...added.filter(change => !known.has(change.column)).map(change => ({ id: change.column, name: change.header, sourceHeader: change.header, type: 'text', role: 'none', confirmed: false }) as DatasetColumn)];
  }, [dataset.columns, added]);
  const rows = revision.examples.map(example => {
    const before = example.before ?? {}, after = example.after ?? {};
    const changed = new Set(example.kind === 'changed' ? Object.keys({ ...before, ...after }).filter(id => JSON.stringify(before[id] ?? null) !== JSON.stringify(after[id] ?? null)) : []);
    return { key: example.key + example.kind, values: example.kind === 'removed' ? before : after, tone: example.kind, changed, before };
  });
  const decide = async (decision: 'accept' | 'reject') => {
    setBusy(true); setError('');
    try { await onDecided(await datasetClient.decide(dataset.id, revision.revision, { decision, ...(note.trim() ? { note: note.trim() } : {}), ...(decision === 'accept' && Object.keys(renames).length ? { renames } : {}) })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The decision was not saved.'); setBusy(false); }
  };
  const name = (id: string) => dataset.columns.find(column => column.id === id)?.name ?? 'a removed column';
  const reasons = revision.checks.length ? revision.heldReasons.filter(reason => !reason.startsWith('Check failed:')) : revision.heldReasons;
  return <article className="live-data-revision" aria-label={`Version ${revision.revision}`}>
    <header>
      <h3>Version {revision.revision} · {revisionStatusText(revision)}</h3>
      <p>{revisionOriginText(revision, dataset.source)} · received {relativeTime(revision.receivedAt)}{revision.observedAt !== revision.receivedAt ? ` · file time ${new Date(revision.observedAt).toLocaleString()}` : ''} · {TRANSACTION_TEXT[revision.transaction].label}</p>
      <p>{revision.originalName} · {plural(revision.rows, 'row')} after this version{revision.originalKept ? <> · <a className="live-data-link" href={datasetClient.originalUrl(dataset.id, revision.revision)} download><Download size={13} aria-hidden="true" />Original file</a></> : ' · original file no longer kept'}</p>
    </header>
    <dl className="live-data-diff">
      <div><dt>Added</dt><dd>{count(revision.diff.added)}</dd></div>
      <div><dt>Changed</dt><dd>{count(revision.diff.changed)}</dd></div>
      <div><dt>Removed</dt><dd>{count(revision.diff.removed)}</dd></div>
      <div><dt>Unchanged</dt><dd>{count(revision.diff.unchanged)}</dd></div>
      {revision.diff.ignored > 0 && <div><dt>Not applied</dt><dd>{count(revision.diff.ignored)}</dd></div>}
      {(revision.diff.blankKeys > 0 || revision.diff.repeatedKeys > 0) && <div><dt>Left out</dt><dd>{count(revision.diff.blankKeys + revision.diff.repeatedKeys)}</dd></div>}
    </dl>
    {(revision.diff.blankKeys > 0 || revision.diff.repeatedKeys > 0) && <p className="live-data-hint">{revision.diff.blankKeys ? `${plural(revision.diff.blankKeys, 'row')} had a blank key. ` : ''}{revision.diff.repeatedKeys ? `${plural(revision.diff.repeatedKeys, 'row')} repeated a key. ` : ''}They were left out, not matched by guess.</p>}
    {/* A failed check is listed once, with the check results below; the other reasons (a column in use is missing, the key
        changed, many rows dropped) show here. */}
    {reasons.length > 0 && <ul className="live-data-reasons" aria-label="Why it waits">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    {revision.diff.schemaChanges.length > 0 && <ul className="live-data-schema" aria-label="Column changes">{revision.diff.schemaChanges.map(change => <li key={change.kind + change.column}>{change.kind === 'added' ? `New column “${change.header}”` : change.kind === 'removed' ? `“${name(change.column)}” is missing${change.bound ? ' (something uses it)' : ''}` : change.kind === 'renamed' ? `“${change.from}” is now called “${change.to}” in the file` : `“${name(change.column)}” now reads as ${change.to}`}</li>)}</ul>}
    {revision.checks.length > 0 && <ul className="live-data-check-results" aria-label="Checks">{revision.checks.map(check => <li key={check.check} className={`is-${check.result}`}><strong>{check.result === 'pass' ? 'Passed' : check.result === 'warn' ? 'Warning' : 'Failed'}</strong> {check.label}{check.detail ? ` · ${check.detail}` : ''}</li>)}</ul>}
    {revision.notes.length > 0 && <ul className="live-data-notes" aria-label="What the reader noticed">{revision.notes.map(item => <li key={item}>{item}</li>)}</ul>}
    {revision.status === 'held' && <section className="live-data-decision" aria-label="Your decision">
      {removed.length > 0 && added.length > 0 && <div className="live-data-renames"><p>If a missing column was only renamed in the file, say which new column continues it; its history and uses stay.</p>
        {removed.map(change => <label key={change.column} className="live-data-field inline"><span>“{name(change.column)}” continues as</span><select aria-label={`${name(change.column)} continues as`} value={renames[change.column] ?? ''} onChange={event => setRenames(current => { const next = { ...current }; if (event.target.value) next[change.column] = event.target.value; else delete next[change.column]; return next; })}><option value="">Not renamed</option>{added.map(item => <option key={item.column} value={item.header}>{item.header}</option>)}</select></label>)}</div>}
      <label className="live-data-field"><span>Note (optional, kept with the version)</span><input value={note} maxLength={300} onChange={event => setNote(event.target.value)} placeholder="Why you accepted or rejected it" /></label>
      {error && <p className="live-data-error" role="alert">{error}</p>}
      <div className="live-data-form-actions"><button type="button" className="analytics-secondary" disabled={busy} onClick={() => void decide('reject')}>Reject</button><button type="button" className="analytics-primary" disabled={busy} onClick={() => void decide('accept')}>Accept version {revision.revision}</button></div>
      <p className="live-data-hint">Accepting makes it the latest version for everything that uses this dataset. Rejecting keeps version {dataset.acceptedRevision} and the file stays listed here.</p>
    </section>}
    {revision.note && <p className="live-data-hint">Your note: {revision.note}</p>}
    {rows.length > 0 && <>
      <h4>{revision.examples.length >= 200 ? 'The first 200 changed rows' : 'Changed rows'}</h4>
      <DatasetGrid caption={`Rows changed by version ${revision.revision}`} columns={columns} rows={rows} keyColumns={dataset.key}
        rowLabel={row => row.tone === 'added' ? 'Added' : row.tone === 'removed' ? 'Removed' : 'Changed'} />
      <p className="live-data-hint">A changed cell shows its old value under the new one; a removed row shows its last values.</p>
    </>}
  </article>;
}

function ColumnsPanel({ dataset, revision, onEdit, onChanged }: { dataset: LiveDataset; revision?: DatasetRevision; onEdit?: (column: ColumnDraft) => Promise<void>; onChanged(): Promise<void> }) {
  const [menu, setMenu] = useState<{ column: DatasetColumn; anchor: HTMLElement } | null>(null);
  const rows = revision?.rows ?? 0;
  return <div className="live-data-columns">
    <table className="live-data-list-table">
      <caption className="live-data-visually-hidden">Columns of {dataset.name}</caption>
      <thead><tr><th scope="col">Column</th><th scope="col">What it is</th><th scope="col">Filled</th><th scope="col">Values</th><th scope="col"><span className="live-data-visually-hidden">Change</span></th></tr></thead>
      <tbody>{dataset.columns.map(column => {
        const profile = revision?.profile?.[column.id];
        const values = !profile ? '' : profile.min !== undefined ? `${typeof profile.min === 'number' ? profile.min.toLocaleString() : profile.min} to ${typeof profile.max === 'number' ? profile.max.toLocaleString() : profile.max}` : profile.distinct !== undefined ? `${profile.distinctCapped ? 'over ' : ''}${count(profile.distinct)} different` : '';
        return <tr key={column.id} className={column.missingSince ? 'is-missing' : undefined}>
          <th scope="row">{column.name}{dataset.key.includes(column.id) && <span className="live-data-tag">Key</span>}{column.missingSince && <span className="live-data-tag is-warn">Missing since version {column.missingSince}</span>}{column.sourceHeader !== column.name && <small>In the file: “{column.sourceHeader}”</small>}</th>
          <td>{meaningText(column)}{!column.confirmed && <small>Suggested by the app</small>}</td>
          <td>{profile && rows ? `${Math.round(profile.filled / rows * 100)} %` : ''}</td>
          <td>{values}</td>
          <td>{onEdit && <button type="button" className="live-data-link" onClick={event => setMenu({ column, anchor: event.currentTarget })}>Change</button>}</td>
        </tr>;
      })}</tbody>
    </table>
    {menu && onEdit && <ColumnMenu column={menu.column} anchor={menu.anchor} keyed={dataset.key.includes(menu.column.id)} onClose={() => { const anchor = menu.anchor; setMenu(null); anchor.focus(); }} onSave={onEdit} />}
    <p className="live-data-hint">The key ({dataset.key.map(id => dataset.columns.find(column => column.id === id)?.name).join(' + ')}) stays fixed: every version is matched by it.</p>
    {/* A dataset with its own latitude and longitude needs no places list. */}
    {(dataset.places || !placesPoint(dataset.columns)) && <DatasetPlacesSection dataset={dataset} disabled={!onEdit} onChanged={onChanged} />}
  </div>;
}

function ChecksPanel({ dataset, revision, disabled, onSaved }: { dataset: LiveDataset; revision?: DatasetRevision; disabled: boolean; onSaved(): Promise<void> }) {
  const [adding, setAdding] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const save = async (checks: DatasetCheck[]) => {
    setBusy(true); setError('');
    try { await datasetClient.setChecks(dataset.id, checks); await onSaved(); setAdding(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The checks were not saved.'); }
    finally { setBusy(false); }
  };
  const nextId = () => { for (let n = 1; ; n++) if (!dataset.checks.some(check => check.id === `k${n}`)) return `k${n}`; };
  return <div className="live-data-checks">
    <p className="live-data-hint">Each new version is checked before it is used. A check that holds keeps the version waiting for you; a warning only marks it.</p>
    {dataset.checks.length ? <ul className="live-data-check-list">{dataset.checks.map(check => {
      const result = revision?.checks.find(entry => entry.check === check.id);
      return <li key={check.id}><span><strong>{checkText(check, dataset.columns)}</strong><small>{check.severity === 'hold' ? 'Holds the version' : 'Warns'}{result ? ` · latest version: ${result.result === 'pass' ? 'passed' : result.result === 'warn' ? 'warning' : 'failed'}` : ''}</small></span>
        {!disabled && <button type="button" className="live-data-link" disabled={busy} onClick={() => void save(dataset.checks.filter(entry => entry.id !== check.id))}>Remove</button>}</li>;
    })}</ul> : <p className="live-data-empty">No checks yet. The app already holds a version that removes a column in use, changes the key or a unit, or drops many rows.</p>}
    {error && <p className="live-data-error" role="alert">{error}</p>}
    {!disabled && (adding ? <CheckEditor id={nextId()} columns={dataset.columns.filter(column => column.missingSince === undefined)} onCancel={() => setAdding(false)} onSave={check => void save([...dataset.checks, check])} />
      : <button type="button" className="analytics-secondary" disabled={dataset.checks.length >= 40} onClick={() => setAdding(true)}>Add a check</button>)}
  </div>;
}

function UsesPanel({ detail, onChanged, onOpenGraph }: { detail: Detail; onChanged(): Promise<void>; onOpenGraph(): void }) {
  const [confirming, setConfirming] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const openWindow = useAppStore(store => store.openWindow);
  // Alerts opens a new data rule on this dataset; nothing is saved until the rule is.
  const addAlert = detail.dataset.status === 'withdrawn' ? null
    : <button type="button" className="analytics-secondary" onClick={() => openWindow('alerts', 'Alerts', { alertsRequest: { datasetRule: { datasetId: detail.dataset.id }, sequence: Date.now() } })}><Bell aria-hidden="true" />Add an alert</button>;
  /** Where a use that is stopped where it is can be seen and removed. */
  const openUse = (binding: Detail['bindings'][number]) => {
    const { feature, id } = binding.consumer;
    if (feature === 'report-studio') openWindow('report-studio', 'Report Studio', { reportId: id }, { width: 1240, height: 780 });
    else if (feature === 'world-map') openWindow('world-map', 'World Map', { table: { liveDatasetId: detail.dataset.id, name: detail.dataset.name } }, { width: 1400, height: 850 });
    else if (feature === 'neural-map') onOpenGraph();
  };
  const useOf = (binding: Detail['bindings'][number]) => ({ id: binding.id, feature: binding.consumer.feature, consumer: binding.consumer.id });
  if (!detail.bindings.length) return <div className="live-data-uses"><p className="live-data-empty">Nothing uses this dataset yet. Use it in a report, on World Map or in an alert; each use is listed here, with the columns it reads.</p>{addAlert}</div>;
  return <div className="live-data-uses">
    <ul className="live-data-use-list">{detail.bindings.map(binding => {
      const use = useOf(binding), here = stopsWhereListed(use);
      return <li key={binding.id}>
        <span><strong>{binding.consumer.label}</strong><small>{FEATURE_LABELS[binding.consumer.feature] ?? binding.consumer.feature} · {binding.mode === 'pinned' ? `kept at version ${binding.pinnedRevision}` : 'follows the latest version'}{binding.columns?.length ? ` · reads ${binding.columns.map(id => detail.dataset.columns.find(column => column.id === id)?.name ?? id).join(', ')}` : ''}</small>
          {!here && <small>{stopWhereText(use)}</small>}</span>
        {!here
          ? (binding.consumer.feature === 'report-studio' || binding.consumer.feature === 'world-map' || binding.consumer.feature === 'neural-map') && <button type="button" className="live-data-link" onClick={() => openUse(binding)}>Open</button>
          : confirming === binding.id
            ? <span className="live-data-confirm"><span>{stopConfirmText(use)}</span><button type="button" className="analytics-secondary" onClick={() => setConfirming('')}>Keep</button><button type="button" className="analytics-primary" disabled={busy} onClick={() => { setBusy(true); setError(''); void datasetClient.stopUse(detail.dataset.id, use).then(onChanged).then(() => setConfirming('')).catch(reason => setError(reason instanceof Error ? reason.message : 'The use was not removed.')).finally(() => setBusy(false)); }}>Stop this use</button></span>
            : <button type="button" className="live-data-link" onClick={() => setConfirming(binding.id)}>Stop this use</button>}
      </li>;
    })}</ul>
    {error && <p className="live-data-error" role="alert">{error}</p>}
    <p className="live-data-hint">A use reads only its columns. A new version that removes one of them waits for you.</p>
    {addAlert}
  </div>;
}

function SettingsPanel({ dataset, onSaved, onWithdrawn }: { dataset: LiveDataset; onSaved(): Promise<void>; onWithdrawn(): Promise<void> }) {
  const [name, setName] = useState(dataset.name), [description, setDescription] = useState(dataset.description ?? '');
  const [url, setUrl] = useState(dataset.source.kind === 'url' ? dataset.source.url : ''), [every, setEvery] = useState(dataset.source.kind === 'url' || dataset.source.kind === 'filings' ? dataset.source.everyMinutes : 60);
  const [stale, setStale] = useState(dataset.cadence ? String(dataset.cadence.staleAfterHours) : '');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState('');
  const withdrawn = dataset.status === 'withdrawn';
  const save = async () => {
    setBusy(true); setError(''); setSaved('');
    try {
      const staleHours = Number(stale);
      await datasetClient.update(dataset.id, {
        ...(name.trim() !== dataset.name ? { name: name.trim() } : {}),
        ...(description !== (dataset.description ?? '') ? { description } : {}),
        ...(dataset.source.kind === 'url' && (url !== dataset.source.url || every !== dataset.source.everyMinutes) ? { source: { kind: 'url', url: url.trim(), everyMinutes: every } } : {}),
        ...(dataset.source.kind === 'filings' && every !== dataset.source.everyMinutes ? { source: { ...dataset.source, everyMinutes: every } } : {}),
        cadence: Number.isFinite(staleHours) && staleHours > 0 ? { expectedHours: staleHours, staleAfterHours: staleHours } : null,
      });
      await onSaved();
      setSaved('Saved.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The settings were not saved.'); }
    finally { setBusy(false); }
  };
  const change = (work: () => Promise<void>, failed: string) => {
    setBusy(true); setError(''); setSaved('');
    void work().catch(reason => setError(reason instanceof Error ? reason.message : failed)).finally(() => setBusy(false));
  };
  return <form className="live-data-settings" onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={withdrawn || busy}>
      <label className="live-data-field"><span>Name</span><input value={name} maxLength={160} onChange={event => setName(event.target.value)} /></label>
      <label className="live-data-field"><span>What it holds</span><textarea rows={2} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></label>
      <div className="live-data-field"><span>Comes from</span><p>{datasetSourceLabel(dataset.source)}{dataset.source.kind === 'file' ? ` (${dataset.source.path})` : ''}{dataset.source.kind === 'filings' ? ` (CIK ${dataset.source.cik}), SEC EDGAR company facts${dataset.sourceState.newestFiled ? `. Newest filing read: ${dataset.sourceState.newestAccession}, filed ${dataset.sourceState.newestFiled}` : ''}.` : ''}{dataset.source.kind === 'sheet' ? '. Each save of the sheet sends the table’s rows as a new version; the column meanings kept in the sheet replace ones changed here.' : ''}</p></div>
      {dataset.source.kind === 'filings' && <label className="live-data-field"><span>Check</span><select aria-label="Check" value={every} onChange={event => setEvery(Number(event.target.value))}>{[360, 720, 1440, 10080].map(minutes => <option key={minutes} value={minutes}>{minutes === 360 ? 'Every 6 hours' : minutes === 720 ? 'Twice a day' : minutes === 1440 ? 'Every day' : 'Every week'}</option>)}</select></label>}
      {dataset.source.kind === 'url' && <div className="live-data-field-row">
        <label className="live-data-field"><span>Address</span><input type="url" value={url} onChange={event => setUrl(event.target.value)} /></label>
        <label className="live-data-field"><span>Check</span><select aria-label="Check" value={every} onChange={event => setEvery(Number(event.target.value))}>{[15, 60, 360, 1440, 10080].map(minutes => <option key={minutes} value={minutes}>{minutes < 60 ? `Every ${minutes} minutes` : minutes === 60 ? 'Every hour' : minutes < 1440 ? `Every ${minutes / 60} hours` : minutes === 1440 ? 'Every day' : 'Every week'}</option>)}</select></label>
      </div>}
      <label className="live-data-field"><span>Tell me when no new data arrives within (hours)</span><input type="number" min={1} max={8784} value={stale} placeholder="Never" onChange={event => setStale(event.target.value)} /></label>
      <div className="live-data-field"><span>Who may read it</span><p>{dataset.grants.sensitivity === 'normal' ? 'You, and research models when Analytics allows them' : dataset.grants.sensitivity === 'private' ? 'You only; models do not read it' : 'You only, on this computer'}</p></div>
      <div className="live-data-field"><span>When a new version arrives</span><p>{TRANSACTION_TEXT[dataset.transaction].label}. {TRANSACTION_TEXT[dataset.transaction].detail}</p></div>
      {saved && <p className="live-data-notice" role="status">{saved}</p>}
      {error && <p className="live-data-error" role="alert">{error}</p>}
      <div className="live-data-form-actions">
        {dataset.source.kind !== 'upload' && dataset.source.kind !== 'sheet' && <button type="button" className="analytics-secondary" onClick={() => change(async () => { await datasetClient.update(dataset.id, { status: dataset.status === 'paused' ? 'active' : 'paused' }); await onSaved(); }, 'Not saved.')}>{dataset.status === 'paused' ? <><Play size={15} />Resume checking</> : <><Pause size={15} />Pause checking</>}</button>}
        <button type="submit" className="analytics-primary">Save settings</button>
      </div>
    </fieldset>
    {!withdrawn && <section className="live-data-danger" aria-label="Withdraw">
      <h3>Withdraw this dataset</h3>
      <p>It stops taking new versions and leaves Memory. Its rows stay readable at their versions, and what used it keeps the last version it showed.</p>
      {confirmWithdraw
        ? <div className="live-data-form-actions"><button type="button" className="analytics-secondary" onClick={() => setConfirmWithdraw(false)}>Keep it</button><button type="button" className="analytics-primary is-danger" disabled={busy} onClick={() => change(async () => { await datasetClient.withdraw(dataset.id); await onWithdrawn(); }, 'Not withdrawn.')}>Withdraw {dataset.name}</button></div>
        : <button type="button" className="analytics-secondary" onClick={() => setConfirmWithdraw(true)}>Withdraw</button>}
    </section>}
  </form>;
}
