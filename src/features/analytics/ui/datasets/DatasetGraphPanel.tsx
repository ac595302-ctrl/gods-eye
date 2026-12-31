import ReadProblem from '../../../../shared/ui/ReadProblem';
import { noJson } from '../../../../shared/noJson';
import WaitButton from '../../../../shared/ui/WaitButton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { datasetClient, relativeTime, type DatasetDetail as Detail } from '../../../../platform/datasets/client/datasetClient';
import type { DatasetColumn, DatasetGraph, LiveDataset } from '../../../../platform/datasets/shared/datasetContract';
import { placesGraphColumns } from '../../../../platform/datasets/shared/datasetPlaces';
import { DATASET_LIMITS, columnMeaningLabel } from '../../../../platform/datasets/shared/datasetVocabulary';
import { graphMappingProblem, type DatasetGraphPreview } from '../../../../platform/datasets/shared/datasetGraph';
import { buildUniversalHandoffLaunch } from '../../../../shared/universalHandoff';
import { useAppStore } from '../../../../store/useAppStore';
import { plural } from './datasetFormat';

/**
 * A live dataset on Neural Map (F-407 A4, plan section 12): the operator picks which columns become nodes (each with an
 * optional column that names them), which pairs of them link and with what words, and which numbers each node carries
 * from its latest row. A preview reads the latest version and says what would join records already in Memory, what is
 * new and what stays with this dataset; nothing is written until "Add to Neural Map". Nothing here runs a model.
 */
type Draft = { nodes: Array<{ column: string; label?: string }>; links: Array<{ from: string; to: string; label: string }>; numbers: string[] };
const emptyDraft: Draft = { nodes: [], links: [], numbers: [] };
const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

export function DatasetGraphPanel({ detail, onChanged, onOpenColumns, suggested }: { detail: Detail; onChanged(): Promise<void>; onOpenColumns(): void;
  /** A template's suggestion, shown once as an unsaved draft when the dataset is not on Neural Map yet. */
  suggested?: { graph: DatasetGraph; from: string } }) {
  const { dataset } = detail;
  const withdrawn = dataset.status === 'withdrawn';
  // A dataset placed with a places list may also take nodes from the list's columns (B2b): a port-ID file then makes
  // port nodes keyed by the list's UN/LOCODE. Those columns are named after the list.
  const [list, setList] = useState<LiveDataset | null>(null);
  const [listRead, setListRead] = useState<string | null>(null), [listUnread, setListUnread] = useState(false), [listTry, setListTry] = useState(0);
  const listId = dataset.places?.from;
  // Until the list is read its columns are unknown: a suggested node from it is not called a problem meanwhile.
  const listLoading = Boolean(listId) && listRead !== listId;
  useEffect(() => {
    if (!listId) { setList(null); return; }
    const owner = new AbortController();
    setListUnread(false);
    const done = (value: LiveDataset | null) => { if (!owner.signal.aborted) { setList(value); setListRead(listId); } };
    void datasetClient.detail(listId, owner.signal).then(value => done(value.dataset.status === 'withdrawn' ? null : value.dataset)).catch(error => {
      // A list that is gone has no columns any more; one that only did not answer keeps its columns unknown.
      if ((error as { status?: number })?.status === 404) done(null); else if (!owner.signal.aborted) setListUnread(true);
    });
    return () => owner.abort();
  }, [listId, listTry]);
  const fromList = useMemo(() => list ? placesGraphColumns(list) : [], [list]);
  const own = useMemo(() => dataset.columns.filter(column => column.missingSince === undefined), [dataset.columns]);
  const present = useMemo(() => [...own, ...fromList], [own, fromList]);
  const candidates = present.filter(column => column.role === 'entity' || column.role === 'place');
  const texts = present.filter(column => column.type === 'text');
  const numbers = own.filter(column => column.type === 'number').sort((a, b) => Number(b.role === 'measure') - Number(a.role === 'measure'));
  const time = own.find(column => column.role === 'time' && ['date', 'datetime', 'number'].includes(column.type));
  const saved: Draft = dataset.graph ? { nodes: dataset.graph.nodes.map(node => ({ ...node })), links: dataset.graph.links.map(link => ({ ...link })), numbers: [...dataset.graph.numbers] } : emptyDraft;
  const [draft, setDraft] = useState<Draft>(saved);
  const [preview, setPreview] = useState<{ draft: Draft; value: DatasetGraphPreview } | null>(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [confirmRemove, setConfirmRemove] = useState(false);
  const read = useRef<AbortController | null>(null);
  const savedKey = JSON.stringify(dataset.graph ?? null);
  const suggestion = useRef(dataset.graph ? undefined : suggested);
  const [suggestedBy, setSuggestedBy] = useState(suggestion.current?.from ?? '');
  useEffect(() => {
    const offered = suggestion.current;
    suggestion.current = undefined;
    setDraft(dataset.graph ? JSON.parse(JSON.stringify(dataset.graph)) : offered ? JSON.parse(JSON.stringify(offered.graph)) : emptyDraft);
    if (!offered) setSuggestedBy('');
    setPreview(null);
  }, [savedKey]);
  useEffect(() => () => read.current?.abort(), []);

  const name = (id: string) => present.find(column => column.id === id)?.name ?? 'a removed column';
  const chosen = new Set(draft.nodes.map(node => node.column));
  const problem = draft.nodes.length && !listLoading ? graphMappingProblem([...dataset.columns, ...fromList], draft) : null;
  const changed = !same(draft, saved);
  const wordsMissing = draft.links.some(link => !link.label.trim());
  const previewed = preview && same(preview.draft, draft) ? preview.value : null;
  const edit = (next: Draft) => { setDraft(next); setError(''); };
  const toggleNode = (column: DatasetColumn) => {
    if (chosen.has(column.id)) edit({ ...draft, nodes: draft.nodes.filter(node => node.column !== column.id), links: draft.links.filter(link => link.from !== column.id && link.to !== column.id) });
    else edit({ ...draft, nodes: [...draft.nodes, { column: column.id }] });
  };
  const runPreview = async () => {
    const owner = new AbortController(); read.current?.abort(); read.current = owner;
    const asked = draft;
    setBusy('Reading the latest version'); setError('');
    try {
      const value = await datasetClient.graphPreview(dataset.id, asked as DatasetGraph, owner.signal);
      if (!owner.signal.aborted) setPreview({ draft: asked, value });
    } catch (reason) { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'The preview could not be read.'); }
    finally { if (!owner.signal.aborted) setBusy(''); }
  };
  const save = async (graph: DatasetGraph | null) => {
    setBusy(graph ? 'Adding to Neural Map' : 'Taking it off Neural Map'); setError('');
    try { await datasetClient.setGraph(dataset.id, graph); setConfirmRemove(false); await onChanged(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Not saved.'); }
    finally { setBusy(''); }
  };

  if (!candidates.length && !dataset.graph) return <div className="live-data-graph">
    <p className="live-data-empty">Neural Map needs at least one column marked as a Thing (a company, person, vessel or instrument) or a Place. Set a column’s meaning in Columns first.</p>
    <div><button type="button" className="analytics-secondary" onClick={onOpenColumns}>Open Columns</button></div>
  </div>;

  return <div className="live-data-graph">
    {suggestedBy && !dataset.graph && changed && <p className="live-data-notice">The {suggestedBy} template suggests these columns. Preview what they add, then add them; nothing is on Neural Map yet.</p>}
    {dataset.graph && !withdrawn && <GraphStatus detail={detail} busy={Boolean(busy)} confirmRemove={confirmRemove} setConfirmRemove={setConfirmRemove} onRemove={() => void save(null)} />}

    <section className="live-data-graph-part" aria-labelledby="graph-nodes">
      <h3 id="graph-nodes">Nodes</h3>
      <p className="live-data-hint">Each value of a chosen column becomes one node. A code (port, airport, IMO, LEI, CIK, FIGI) joins the record that any dataset or feature keyed by the same code; a name stays with this dataset and is never matched to other records by name.{list ? ` Columns from “${list.name}” are looked up by each row’s code in that places list; a row whose code the list does not have makes no node there.` : ''}</p>
      <ul className="live-data-graph-list">{candidates.map(column => {
        const node = draft.nodes.find(entry => entry.column === column.id);
        return <li key={column.id}>
          <label className="live-data-graph-check"><input type="checkbox" checked={Boolean(node)} disabled={withdrawn || (!node && draft.nodes.length >= DATASET_LIMITS.graphNodeColumns)} onChange={() => toggleNode(column)} />
            <span><strong>{column.name}</strong><small>{columnMeaningLabel(column)}</small></span></label>
          {node && <label className="live-data-field inline"><span>Named by</span>
            <select aria-label={`Column that names each ${column.name} node`} value={node.label ?? ''} disabled={withdrawn} onChange={event => edit({ ...draft, nodes: draft.nodes.map(entry => entry.column === column.id ? (event.target.value ? { ...entry, label: event.target.value } : { column: entry.column }) : entry) })}>
              <option value="">Its own value</option>
              {texts.filter(text => text.id !== column.id).map(text => <option key={text.id} value={text.id}>{text.name}</option>)}
            </select></label>}
        </li>;
      })}</ul>
    </section>

    <section className="live-data-graph-part" aria-labelledby="graph-links">
      <h3 id="graph-links">Links</h3>
      <p className="live-data-hint">{draft.nodes.length < 2 ? 'Choose two node columns to link them. A link joins the two values on each row.' : 'A link joins the two values on each row, with your words between them.'}</p>
      {draft.links.length > 0 && <ul className="live-data-graph-list">{draft.links.map((link, index) => <li key={index} className="live-data-graph-link">
        <select aria-label={`Link ${index + 1} from`} value={link.from} disabled={withdrawn} onChange={event => edit({ ...draft, links: draft.links.map((entry, at) => at === index ? { ...entry, from: event.target.value } : entry) })}>
          {draft.nodes.map(node => <option key={node.column} value={node.column}>{name(node.column)}</option>)}
        </select>
        <input aria-label={`Link ${index + 1} words`} value={link.label} maxLength={60} placeholder="operates at" disabled={withdrawn} onChange={event => edit({ ...draft, links: draft.links.map((entry, at) => at === index ? { ...entry, label: event.target.value } : entry) })} />
        <select aria-label={`Link ${index + 1} to`} value={link.to} disabled={withdrawn} onChange={event => edit({ ...draft, links: draft.links.map((entry, at) => at === index ? { ...entry, to: event.target.value } : entry) })}>
          {draft.nodes.map(node => <option key={node.column} value={node.column}>{name(node.column)}</option>)}
        </select>
        <button type="button" className="live-data-icon-button" aria-label={`Remove link ${index + 1}`} disabled={withdrawn} onClick={() => edit({ ...draft, links: draft.links.filter((_, at) => at !== index) })}><X size={14} /></button>
      </li>)}</ul>}
      {draft.nodes.length >= 2 && draft.links.length < DATASET_LIMITS.graphLinks && !withdrawn && <div><button type="button" className="analytics-secondary" onClick={() => {
        const [a, b] = draft.nodes;
        edit({ ...draft, links: [...draft.links, { from: a.column, to: b.column, label: '' }] });
      }}><Plus size={14} />Add a link</button></div>}
    </section>

    <section className="live-data-graph-part" aria-labelledby="graph-numbers">
      <h3 id="graph-numbers">Numbers on each node</h3>
      <p className="live-data-hint">{time ? `Each node shows these from its latest row by ${time.name}.` : 'This dataset has no time column, so a node that is on several rows shows no number (none is picked by file order).'}</p>
      {numbers.length ? <ul className="live-data-graph-list is-inline">{numbers.map(column => <li key={column.id}>
        <label className="live-data-graph-check"><input type="checkbox" checked={draft.numbers.includes(column.id)} disabled={withdrawn || (!draft.numbers.includes(column.id) && draft.numbers.length >= DATASET_LIMITS.graphNumbers)}
          onChange={() => edit({ ...draft, numbers: draft.numbers.includes(column.id) ? draft.numbers.filter(id => id !== column.id) : [...draft.numbers, column.id] })} />
          <span><strong>{column.name}</strong>{column.unit && !column.name.includes(column.unit) ? <small>{column.unit}</small> : null}</span></label>
      </li>)}</ul> : <p className="live-data-empty">No number columns.</p>}
    </section>

    {previewed && <GraphPreview preview={previewed} />}
    {listUnread && <ReadProblem onRetry={() => setListTry(count => count + 1)}>The places list could not be read, so its columns are not shown.</ReadProblem>}
    {problem && draft.nodes.length > 0 && <p className="live-data-error" role="alert">{problem}</p>}
    {error && <p className="live-data-error" role="alert">{error}</p>}
    {busy && <p className="live-data-progress" role="status">{busy}…</p>}
    {!withdrawn && (changed || !dataset.graph) && <div className="live-data-form-actions">
      {changed && dataset.graph && <button type="button" className="analytics-secondary" disabled={Boolean(busy)} onClick={() => { setDraft(saved); setPreview(null); }}>Undo changes</button>}
      <button type="button" className="analytics-secondary" disabled={Boolean(busy) || listLoading || !draft.nodes.length || Boolean(problem) || wordsMissing} onClick={() => void runPreview()}>{previewed ? 'Preview again' : 'Preview'}</button>
      <button type="button" className="analytics-primary" disabled={Boolean(busy) || !previewed || Boolean(previewed.problem)}
        title={!previewed ? 'Preview first: it shows what goes into Memory.' : undefined} onClick={() => void save(draft as DatasetGraph)}>{dataset.graph ? 'Save changes' : 'Add to Neural Map'}</button>
    </div>}
    {!withdrawn && !previewed && draft.nodes.length > 0 && !problem && <p className="live-data-hint is-end">{wordsMissing ? 'Write the words for each link, for example “operates at”.' : changed || !dataset.graph ? 'Preview first: it shows what goes into Memory before anything is written.' : ''}</p>}
  </div>;
}

function GraphPreview({ preview }: { preview: DatasetGraphPreview }) {
  if (preview.problem) return <p className="live-data-error" role="alert">{preview.problem}</p>;
  return <section className="live-data-graph-preview" aria-label="Preview">
    <h3>Preview · version {preview.revision} · {plural(preview.rows, 'row')}</h3>
    <ul>
      {preview.nodes.map(node => <li key={node.column}>
        <strong>{node.name}: {plural(node.total, 'node')}</strong>
        <span>{[
          node.found ? `${node.found.toLocaleString()} already in Memory` : '',
          node.created ? `${node.created.toLocaleString()} new, keyed by ${node.meaning.replace(/^Place · /, '')}` : '',
          node.kept ? `${node.kept.toLocaleString()} kept to this dataset${node.notCodes ? ` (${node.notCodes.toLocaleString()} not recognised as codes)` : ''}` : '',
        ].filter(Boolean).join(' · ')}.</span>
        {node.sameName > 0 && <span>{node.sameName.toLocaleString()} {node.sameName === 1 ? 'has' : 'have'} the same name as a record already in Memory. {node.sameName === 1 ? 'It is' : 'They are'} kept separate; review possible matches in the Library.</span>}
        {node.blank > 0 && <span>{plural(node.blank, 'row')} {node.blank === 1 ? 'has' : 'have'} no {node.name}.</span>}
        {node.examples.length > 0 && <small>For example: {node.examples.join(', ')}</small>}
      </li>)}
      {preview.links.map(link => <li key={link.from + link.to + link.label}><strong>{link.from} {link.label} {link.to}</strong><span>{plural(link.pairs, 'link')}.</span></li>)}
      {preview.numbers.length > 0 && <li><strong>Numbers</strong><span>{preview.numbers.map(item => `${item.name} on ${item.nodes.toLocaleString()} ${item.nodes === 1 ? 'node' : 'nodes'}`).join(', ')}{preview.latestBy ? `, from each node’s latest row by ${preview.latestBy}` : ''}.</span>
        {preview.unclearLatest > 0 && <span>{plural(preview.unclearLatest, 'node')} on several rows {preview.unclearLatest === 1 ? 'gets' : 'get'} no number: there is no time column to pick the latest row.</span>}</li>}
    </ul>
  </section>;
}

function GraphStatus({ detail, busy, confirmRemove, setConfirmRemove, onRemove }: { detail: Detail; busy: boolean; confirmRemove: boolean; setConfirmRemove(value: boolean): void; onRemove(): void }) {
  // Between saving and the first write the graph has no state yet: it reads as being added.
  const state = detail.graph ?? { status: 'waiting' as const, revision: 0, mappingHash: '', nodes: 0, links: 0, described: 0, found: 0, created: 0, kept: 0 };
  const openWindow = useAppStore(store => store.openWindow);
  const [error, setError] = useState('');
  const open = async () => {
    setError('');
    try {
      if (!detail.memory) throw Error('The dataset has no Memory record yet.');
      const response = await fetch('/api/world-memory/handoff', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: 1, origin: 'analytics', intent: 'open', destination: 'neural-map', records: [{ objectId: detail.memory.id, ...(typeof detail.memory.revision === 'number' ? { expectedRevision: detail.memory.revision } : {}) }] }) });
      const body = await response.json().catch(noJson);
      if (!response.ok) throw Error(body.error || `Neural Map did not open (${response.status}).`);
      const store = useAppStore.getState(), active = store.windows.find(window => window.id === store.activeWindowId);
      const launch = buildUniversalHandoffLaunch(body, { ...(active ? { windowId: active.id, appType: active.type } : {}), title: active?.title || 'Analytics' });
      openWindow(launch.type, launch.title, launch.data, launch.size);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Neural Map did not open.'); }
  };
  const written = state.status === 'written';
  const title = written ? `On Neural Map · version ${state.revision}${state.writtenAt ? ` · updated ${relativeTime(state.writtenAt)}` : ''}`
    : state.status === 'waiting' ? 'Adding to Neural Map…' : state.message ?? 'The graph was not written.';
  const numberNames = (detail.dataset.graph?.numbers ?? []).map(id => detail.dataset.columns.find(column => column.id === id)?.name).filter(Boolean).join(', ');
  const parts = [state.found ? `${state.found.toLocaleString()} joined records already in Memory` : '', state.created ? `${state.created.toLocaleString()} made by this dataset, keyed by code` : '', state.kept ? `${state.kept.toLocaleString()} kept to this dataset` : ''].filter(Boolean).join(' · ');
  const summary = written ? `${plural(state.nodes, 'node')}${parts ? ` (${parts})` : ''}, ${plural(state.links, 'link')}${state.described && numberNames ? `, ${numberNames} on ${state.described.toLocaleString()} ${state.described === 1 ? 'node' : 'nodes'}` : ''}.` : '';
  return <div className={`live-data-banner live-data-graph-status ${state.status === 'written' ? '' : state.status === 'waiting' ? 'is-wait' : 'is-warn'}`} role={state.status === 'written' || state.status === 'waiting' ? 'status' : 'alert'}>
    <div className="live-data-graph-status-text">
      <strong>{title}</strong>
      {written && <span>{summary}{state.message ? ` ${state.message}` : ''}</span>}
      {written && <small>New versions update the same nodes; links and numbers a version no longer has are removed.</small>}
    </div>
    <div className="live-data-banner-actions">
      {state.status === 'written' && detail.memory && <WaitButton className="analytics-secondary" disabled={busy} onPress={open} waiting="Opening…">Open on Neural Map</WaitButton>}
      {confirmRemove
        ? <><span>This dataset’s nodes, links and numbers leave Memory; a record another source also holds stays.</span><button type="button" className="analytics-secondary" onClick={() => setConfirmRemove(false)}>Keep</button><button type="button" className="analytics-primary" disabled={busy} onClick={onRemove}>Take off</button></>
        : <button type="button" className="analytics-secondary" disabled={busy} onClick={() => setConfirmRemove(true)}>Take off Neural Map</button>}
    </div>
    {error && <p className="live-data-error" role="alert">{error}</p>}
  </div>;
}
