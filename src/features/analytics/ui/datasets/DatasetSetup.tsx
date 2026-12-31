import ReadProblem from '../../../../shared/ui/ReadProblem';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, FileSpreadsheet, Globe, HardDrive, Upload } from 'lucide-react';
import { datasetClient, type StagedOriginal } from '../../../../platform/datasets/client/datasetClient';
import { DATASET_LIMITS } from '../../../../platform/datasets/shared/datasetVocabulary';
import type { DatasetPreview, DatasetSource, DatasetTransaction, LiveDataset } from '../../../../platform/datasets/shared/datasetContract';
import { DatasetGrid, type ColumnDraft } from './DatasetGrid';
import { TRANSACTION_TEXT, count, plural } from './datasetFormat';

/**
 * Setting up a live dataset (F-407): where it comes from, how its file reads, what each column means and which columns
 * identify a row, then what a new file does. Every choice shows the app's suggestion first; nothing is saved until
 * "Create dataset". The rows are read on the server; this view shows the first rows only.
 */
type SourceChoice = 'upload' | 'file' | 'url';
const ACCEPT = '.csv,.tsv,.tab,.txt,.json,.xlsx,.xlsm';
const INTERVALS = [{ minutes: 15, label: 'Every 15 minutes' }, { minutes: 60, label: 'Every hour' }, { minutes: 360, label: 'Every 6 hours' }, { minutes: 1440, label: 'Every day' }, { minutes: 10080, label: 'Every week' }];
const desktopFiles = () => (window as unknown as { desktopFiles?: { pathForFile(file: File): string } }).desktopFiles;
const baseName = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, DATASET_LIMITS.nameChars) || 'Live dataset';

export function DatasetSetup({ initialFile, onCancel, onCreated }: { initialFile?: File; onCancel(): void; onCreated(dataset: LiveDataset): void }) {
  const [choice, setChoice] = useState<SourceChoice | null>(initialFile ? 'upload' : null);
  const [staged, setStaged] = useState<StagedOriginal | null>(null);
  const [source, setSource] = useState<DatasetSource>({ kind: 'upload' });
  const [preview, setPreview] = useState<DatasetPreview | null>(null);
  const [columns, setColumns] = useState<ColumnDraft[]>([]);
  const [key, setKey] = useState<string[]>([]);
  const [transaction, setTransaction] = useState<DatasetTransaction>('snapshot');
  const [name, setName] = useState(''), [description, setDescription] = useState('');
  const [sensitivity, setSensitivity] = useState<'normal' | 'private' | 'local_only'>('normal');
  const [url, setUrl] = useState(''), [everyMinutes, setEveryMinutes] = useState(60);
  const [staleHours, setStaleHours] = useState('');
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null), watchInput = useRef<HTMLInputElement>(null);
  const owner = useRef<AbortController | null>(null);
  const canWatch = Boolean(desktopFiles());

  useEffect(() => () => owner.current?.abort(), []);
  const run = async (label: string, work: (signal: AbortSignal) => Promise<void>) => {
    owner.current?.abort();
    const controller = new AbortController();
    owner.current = controller;
    setBusy(label); setError('');
    try { await work(controller.signal); }
    catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'That did not work.'); }
    finally { if (owner.current === controller) setBusy(''); }
  };

  const loadPreview = async (original: StagedOriginal, read: { sheet?: string; headerRow?: number } | undefined, signal: AbortSignal) => {
    const value = await datasetClient.preview(original.sha256, read, undefined, signal);
    if (signal.aborted) return;
    setPreview(value);
    setColumns(value.columns);
    setKey(value.keys[0]?.columns ?? []);
    setName(current => current || baseName(value.name));
  };
  const readPreview = (original: StagedOriginal, read?: { sheet?: string; headerRow?: number }) => run('Reading the file', signal => loadPreview(original, read, signal));
  const stage = (label: string, work: (signal: AbortSignal) => Promise<StagedOriginal>, next: DatasetSource) => run(label, async signal => {
    const original = await work(signal);
    if (signal.aborted) return;
    setStaged(original); setSource(next); setPreview(null);
    await loadPreview(original, undefined, signal);
  });
  const uploadFile = (file: File) => { setChoice('upload'); void stage('Uploading the file', signal => datasetClient.stageFile(file, signal), { kind: 'upload' }); };
  const watchFile = (file: File) => {
    const path = desktopFiles()?.pathForFile(file) || '';
    if (!path) { setError('This window cannot watch a file. Upload it instead, or use the desktop app.'); return; }
    setChoice('file');
    void stage('Reading the file', signal => datasetClient.stagePath(path, signal), { kind: 'file', path });
  };
  const readUrl = () => {
    const address = url.trim();
    if (!/^https?:\/\/\S+$/i.test(address)) { setError('Enter a web address that starts with https:// or http://.'); return; }
    void stage('Downloading the file', signal => datasetClient.stageUrl(address, signal), { kind: 'url', url: address, everyMinutes });
  };
  useEffect(() => { if (initialFile) uploadFile(initialFile); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const keyQuality = useMemo(() => {
    if (!preview || !key.length) return null;
    const known = preview.keys.find(entry => entry.columns.length === key.length && entry.columns.every(id => key.includes(id)));
    return known ?? null;
  }, [preview, key]);
  const [keyUnread, setKeyUnread] = useState(''), [keyTry, setKeyTry] = useState(0);
  // A changed key is measured on the server over all rows, not only the sample.
  useEffect(() => {
    if (!staged || !preview || !key.length || keyQuality) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void datasetClient.preview(staged.sha256, { format: preview.read.format, headerRow: preview.read.headerRow, ...(preview.read.sheet ? { sheet: preview.read.sheet } : {}) }, key, controller.signal)
        .then(value => { if (!controller.signal.aborted) setPreview(current => current && { ...current, keys: [...value.keys.filter(entry => !current.keys.some(known => known.columns.join() === entry.columns.join())), ...current.keys] }); })
        .catch(() => { if (!controller.signal.aborted) setKeyUnread(key.join()); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [staged, preview, key, keyQuality, keyTry]);

  const toggleKey = (id: string) => setKey(current => current.includes(id) ? current.filter(entry => entry !== id) : current.length >= DATASET_LIMITS.keyColumns ? current : [...current, id]);
  const sampleRows = useMemo(() => (preview?.sample ?? []).slice(0, 20).map(cells => ({ values: Object.fromEntries(columns.map((column, index) => [column.id, cells[index] ?? null])) })), [preview, columns]);
  const create = () => run('Saving the dataset', async () => {
    if (!preview || !staged) return;
    if (!name.trim()) throw new Error('Give the dataset a name.');
    if (!key.length) throw new Error('Choose at least one column that identifies a row (the key).');
    const stale = Number(staleHours);
    const outcome = await datasetClient.create({
      name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}), original: staged.sha256, read: preview.read, transaction,
      columns: columns.map(column => ({ ...column, confirmed: true })), key, source, checks: [], sensitivity,
      ...(Number.isFinite(stale) && stale > 0 ? { cadence: { expectedHours: stale, staleAfterHours: stale } } : {}),
    });
    if (outcome.dataset) onCreated(outcome.dataset);
  });

  if (!preview) return <section className="live-data-setup" aria-label="New live dataset">
    <header className="live-data-subhead"><button type="button" className="analytics-text-button" onClick={onCancel}><ArrowLeft size={15} />All live data</button></header>
    <div className="live-data-setup-intro"><h2>Add live data</h2><p>A table that keeps updating. Each new version is checked, numbered and shown with what changed; maps, reports and alerts that use it follow along.</p></div>
    <div className="live-data-source-choices">
      <article className="live-data-source-choice" aria-pressed={choice === 'upload'}>
        <Upload size={22} aria-hidden="true" /><h3>Upload a file</h3><p>CSV, TSV, JSON or Excel (.xlsx). Upload a new version by hand when it changes.</p>
        <button type="button" className="analytics-primary" disabled={Boolean(busy)} onClick={() => fileInput.current?.click()}>Choose a file</button>
        <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) uploadFile(file); }} />
      </article>
      <article className="live-data-source-choice" aria-pressed={choice === 'file'}>
        <HardDrive size={22} aria-hidden="true" /><h3>Watch a file on this computer</h3><p>Read again each time it is saved, also in a OneDrive, Google Drive or Dropbox folder.</p>
        <button type="button" className="analytics-secondary" disabled={Boolean(busy) || !canWatch} onClick={() => watchInput.current?.click()}>Choose the file to watch</button>
        {!canWatch && <small>Available in the desktop app.</small>}
        <input ref={watchInput} type="file" accept={ACCEPT} hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) watchFile(file); }} />
      </article>
      <article className="live-data-source-choice" aria-pressed={choice === 'url'}>
        <Globe size={22} aria-hidden="true" /><h3>Read a web address</h3><p>A public CSV, JSON or Excel file, checked on a schedule. An unchanged file costs one small request.</p>
        {choice === 'url'
          ? <form className="live-data-url-form" onSubmit={event => { event.preventDefault(); readUrl(); }}>
            <label className="live-data-field"><span>Address</span><input type="url" value={url} autoFocus placeholder="https://example.org/data.csv" onChange={event => setUrl(event.target.value)} /></label>
            <label className="live-data-field"><span>Check</span><select aria-label="Check" value={everyMinutes} onChange={event => setEveryMinutes(Number(event.target.value))}>{INTERVALS.map(item => <option key={item.minutes} value={item.minutes}>{item.label}</option>)}</select></label>
            <button type="submit" className="analytics-primary" disabled={Boolean(busy) || !url.trim()}>Read it</button>
          </form>
          : <button type="button" className="analytics-secondary" disabled={Boolean(busy)} onClick={() => setChoice('url')}>Enter an address</button>}
      </article>
    </div>
    {busy && <p className="live-data-progress" role="status">{busy}…</p>}
    {error && <p className="live-data-error" role="alert">{error}</p>}
  </section>;

  const sheetChoices = preview.sheets.length > 1;
  return <section className="live-data-setup" aria-label={`Set up ${preview.name}`}>
    <header className="live-data-subhead">
      <button type="button" className="analytics-text-button" onClick={() => { setPreview(null); setStaged(null); }}><ArrowLeft size={15} />Choose another source</button>
      <span className="live-data-subhead-facts"><FileSpreadsheet size={15} aria-hidden="true" />{preview.name} · {plural(preview.totalRows, 'row')} · {plural(preview.headers.length, 'column')}</span>
    </header>
    <div className="live-data-setup-body">
      <div className="live-data-setup-table">
        <div className="live-data-read-controls">
          {sheetChoices && <label className="live-data-field inline"><span>Sheet</span><select aria-label="Sheet" value={preview.read.sheet ?? preview.sheets[0]} disabled={Boolean(busy)} onChange={event => staged && void readPreview(staged, { sheet: event.target.value, headerRow: 1 })}>{preview.sheets.map(sheet => <option key={sheet} value={sheet}>{sheet}</option>)}</select></label>}
          <label className="live-data-field inline"><span>Field names are in row</span><input type="number" min={1} max={1000} value={preview.read.headerRow} disabled={Boolean(busy)} onChange={event => { const row = Math.max(1, Math.min(1000, Number(event.target.value) || 1)); if (staged) void readPreview(staged, { ...(preview.read.sheet ? { sheet: preview.read.sheet } : {}), headerRow: row }); }} /></label>
          <p className="live-data-hint">Open a column’s name to say what it means. The first {Math.min(20, preview.sample.length)} rows are shown.</p>
        </div>
        <DatasetGrid caption={`First rows of ${preview.name}`} columns={columns} rows={sampleRows} keyColumns={key} keyEditable onToggleKey={toggleKey}
          onEdit={next => setColumns(current => current.map(column => column.id === next.id ? { ...column, ...next } : column))} />
        {preview.notes.length > 0 && <ul className="live-data-notes" aria-label="What the reader noticed">{preview.notes.map(note => <li key={note}>{note}</li>)}</ul>}
      </div>
      <form className="live-data-setup-form" onSubmit={event => { event.preventDefault(); void create(); }}>
        <section aria-labelledby="live-data-key-title">
          <h3 id="live-data-key-title">Each row is identified by</h3>
          <div className="live-data-key-chips">{key.length ? key.map(id => <button type="button" key={id} className="live-data-chip" aria-label={`Remove ${columns.find(column => column.id === id)?.name} from the key`} onClick={() => toggleKey(id)}>{columns.find(column => column.id === id)?.name}<span aria-hidden="true">×</span></button>) : <span className="live-data-hint">No key yet. Choose columns below or in a column’s menu.</span>}</div>
          {!keyQuality && key.length > 0 && (keyUnread === key.join() ? <ReadProblem onRetry={() => { setKeyUnread(''); setKeyTry(count => count + 1); }}>This key could not be checked over all rows.</ReadProblem>
            : <p className="live-data-key-quality" role="status">Checking this key over all rows…</p>)}
          {keyQuality && <p className={'live-data-key-quality' + (keyQuality.repeated || keyQuality.blank ? ' is-warning' : '')}>{keyQuality.repeated || keyQuality.blank
            ? `${keyQuality.repeated ? `${plural(keyQuality.repeated, 'row')} repeat a key` : ''}${keyQuality.repeated && keyQuality.blank ? '; ' : ''}${keyQuality.blank ? `${plural(keyQuality.blank, 'row')} have it blank` : ''}. Such rows are counted and left out, never matched by guess.`
            : `All ${count(keyQuality.rows)} rows have a different key.`}</p>}
          {preview.keys.length > 1 && <details className="live-data-key-options"><summary>Other keys that work</summary>{preview.keys.slice(0, 5).map(option => <button type="button" key={option.columns.join()} className="live-data-link" onClick={() => setKey(option.columns)}>{option.columns.map(id => columns.find(column => column.id === id)?.name).join(' + ')} · {option.repeated || option.blank ? `${count(option.repeated + option.blank)} rows left out` : 'every row different'}</button>)}</details>}
          <details className="live-data-key-options"><summary>Choose key columns</summary><div className="live-data-key-picker">{columns.map(column => <label key={column.id} className="live-data-check"><input type="checkbox" checked={key.includes(column.id)} disabled={(!key.includes(column.id) && key.length >= DATASET_LIMITS.keyColumns) || (!key.includes(column.id) && (column.role === 'measure' || column.role === 'note'))} onChange={() => toggleKey(column.id)} /><span>{column.name}</span></label>)}</div></details>
        </section>
        <section aria-labelledby="live-data-change-title">
          <h3 id="live-data-change-title">When a new version arrives</h3>
          <div className="live-data-radio-list">{(Object.keys(TRANSACTION_TEXT) as DatasetTransaction[]).map(value => <label key={value} className="live-data-radio"><input type="radio" name="transaction" checked={transaction === value} onChange={() => setTransaction(value)} /><span><strong>{TRANSACTION_TEXT[value].label}</strong><small>{TRANSACTION_TEXT[value].detail}</small></span></label>)}</div>
          <p className="live-data-hint">A version that removes a column something uses, changes the key or drops many rows waits for you instead.</p>
        </section>
        <section aria-labelledby="live-data-name-title">
          <h3 id="live-data-name-title">Name</h3>
          <label className="live-data-field"><span className="live-data-visually-hidden">Dataset name</span><input value={name} maxLength={DATASET_LIMITS.nameChars} onChange={event => setName(event.target.value)} /></label>
          <label className="live-data-field"><span>What it holds (optional)</span><textarea rows={2} maxLength={2000} value={description} placeholder="Daily vessel calls by port, from the terminal operator’s export" onChange={event => setDescription(event.target.value)} /></label>
          {source.kind === 'url' && <label className="live-data-field"><span>Check the address</span><select aria-label="Check the address" value={source.everyMinutes} onChange={event => setSource({ ...source, everyMinutes: Number(event.target.value) })}>{INTERVALS.map(item => <option key={item.minutes} value={item.minutes}>{item.label}</option>)}</select></label>}
          <label className="live-data-field"><span>Tell me when no new data arrives within (hours, optional)</span><input type="number" min={1} max={8784} value={staleHours} placeholder="Never" onChange={event => setStaleHours(event.target.value)} /></label>
          <label className="live-data-field"><span>Who may read it</span><select aria-label="Who may read it" value={sensitivity} onChange={event => setSensitivity(event.target.value as typeof sensitivity)}>
            <option value="normal">Me, and research models when Analytics allows them</option>
            <option value="private">Me only; models do not read it</option>
            <option value="local_only">Me only, on this computer; never sent anywhere</option>
          </select></label>
        </section>
        {error && <p className="live-data-error" role="alert">{error}</p>}
        <div className="live-data-form-actions">
          <button type="button" className="analytics-secondary" onClick={onCancel}>Cancel</button>
          <button type="submit" className="analytics-primary" disabled={Boolean(busy) || !key.length || !name.trim()}>{busy === 'Saving the dataset' ? 'Saving…' : 'Create dataset'}</button>
        </div>
        {busy && busy !== 'Saving the dataset' && <p className="live-data-progress" role="status">{busy}…</p>}
      </form>
    </div>
  </section>;
}
