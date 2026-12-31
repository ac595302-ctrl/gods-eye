import ReadProblem from '../../../../shared/ui/ReadProblem';
import { useEffect, useMemo, useState } from 'react';
import { datasetClient } from '../../../../platform/datasets/client/datasetClient';
import type { DatasetColumn, DatasetPlaces, DatasetSummary, LiveDataset } from '../../../../platform/datasets/shared/datasetContract';
import type { DatasetLayerPlaced } from '../../../../platform/datasets/shared/datasetLayer';
import { isPlacesRef, placesPoint, placesRefColumn } from '../../../../platform/datasets/shared/datasetPlaces';
import { count } from './datasetFormat';

/**
 * Places from another dataset (F-407 B2), in the dataset's Columns tab. Rows that name a place only by a code (a port
 * ID, a UN/LOCODE) take their World Map points from a places list: another live dataset with that code, a latitude and
 * a longitude on each row. Matching is by an exact code, never by a name. Saving reads the match once and says how many
 * rows have a point; nothing is guessed for the rest.
 */
type Check = { placed: DatasetLayerPlaced; total: number } | { problem: string };

const isName = (column: DatasetColumn) => (column.role === 'place' && column.place?.match === 'name') || (column.role === 'entity' && column.entity?.scheme === 'name');
/** Columns that can hold a code: present, text or number, not a point and not a name. */
const codeColumns = (columns: readonly DatasetColumn[]) => columns.filter(column => column.missingSince === undefined && (column.type === 'text' || column.type === 'number') && column.role !== 'latitude' && column.role !== 'longitude' && !isName(column));
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The list column most likely to hold the same codes: the same header, then the same kind of place code, then its key. */
function likelyKey(list: LiveDataset, column: DatasetColumn | undefined): string {
  const options = codeColumns(list.columns);
  if (!column) return options[0]?.id ?? '';
  return (options.find(option => same(option.name, column.name) || same(option.sourceHeader, column.sourceHeader))
    ?? (column.place ? options.find(option => option.place?.match === column.place!.match) : undefined)
    ?? options.find(option => list.key.includes(option.id))
    ?? options[0])?.id ?? '';
}

export function DatasetPlacesSection({ dataset, disabled, onChanged }: { dataset: LiveDataset; disabled: boolean; onChanged(): Promise<void> }) {
  const places = dataset.places;
  const [lists, setLists] = useState<DatasetSummary[] | null>(null), [unread, setUnread] = useState(false);
  const [list, setList] = useState<LiveDataset | null>(null);
  const [editing, setEditing] = useState(false), [listUnread, setListUnread] = useState(false), [tries, setTries] = useState(0);
  const [draft, setDraft] = useState<DatasetPlaces | null>(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [check, setCheck] = useState<Check | null>(null);
  const own = codeColumns(dataset.columns);
  // List columns its Neural Map graph reads (B2b): while it reads them the list cannot be changed or stopped.
  const graphReads = [...new Set((dataset.graph?.nodes ?? []).flatMap(node => [node.column, node.label ?? '']).filter(isPlacesRef).map(placesRefColumn))];

  // The chosen list's columns (its name and code column for the summary, its columns for the form).
  const listId = editing ? draft?.from : places?.from;
  useEffect(() => {
    if (!listId) { setList(null); return; }
    const owner = new AbortController();
    void datasetClient.detail(listId, owner.signal).then(value => { if (!owner.signal.aborted) { setList(value.dataset); setListUnread(false); } }).catch(() => { if (!owner.signal.aborted) { setList(null); setListUnread(true); } });
    return () => owner.abort();
  }, [listId, tries]);

  useEffect(() => {
    if (!editing || lists) return;
    const owner = new AbortController();
    void datasetClient.list(owner.signal).then(value => { if (!owner.signal.aborted) setLists(value.datasets); }).catch(() => { if (!owner.signal.aborted) setUnread(true); });
    return () => owner.abort();
  }, [editing, lists, tries]);

  const candidates = useMemo(() => (lists ?? []).filter(item => item.id !== dataset.id && item.status !== 'withdrawn' && item.hasPoint), [lists, dataset.id]);

  const readMatch = async () => {
    setBusy('Reading the match'); setError('');
    try {
      const layer = await datasetClient.layer(dataset.id);
      setCheck(layer.placed && !layer.problem ? { placed: layer.placed, total: layer.total } : { problem: layer.problem ?? 'The match could not be read.' });
    } catch (reason) { setCheck({ problem: reason instanceof Error ? reason.message : 'The match could not be read.' }); }
    finally { setBusy(''); }
  };

  const start = () => {
    const column = own.find(item => item.role === 'place') ?? own.find(item => dataset.key.includes(item.id)) ?? own[0];
    setDraft(places ?? { from: '', column: column?.id ?? '', key: '' });
    setEditing(true); setError(''); setCheck(null);
  };
  const chooseList = (from: string) => setDraft(current => current && { ...current, from, key: '' });
  // A list's columns arrive after it is chosen: its likely code column is filled in then, once.
  useEffect(() => {
    if (!editing || !list || !draft || draft.from !== list.id || draft.key) return;
    setDraft({ ...draft, key: likelyKey(list, own.find(item => item.id === draft.column)) });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, list, draft?.from]);

  const save = async (next: DatasetPlaces | null) => {
    setBusy(next ? 'Saving the places list' : 'Stopping the places list'); setError('');
    try {
      await datasetClient.update(dataset.id, { places: next });
      setEditing(false);
      await onChanged();
      setBusy('');
      if (next) await readMatch(); else setCheck(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The places list could not be saved.'); setBusy(''); }
  };

  const columnName = (id: string | undefined, columns: readonly DatasetColumn[] | undefined) => columns?.find(column => column.id === id)?.name ?? 'a column that is gone';
  const ready = Boolean(draft?.from && draft.column && draft.key);

  return <section className="live-data-places" aria-labelledby={`places-${dataset.id}`}>
    <h3 id={`places-${dataset.id}`}>Places</h3>
    {!editing && places && <>
      <p>World Map points come from <strong>“{list?.name ?? 'its places list'}”</strong>: each row’s {columnName(places.column, dataset.columns)} is looked up in its {list ? `${columnName(places.key, list.columns)} column` : 'code column'}. Only an exact code matches; a code the list gives two different points for is not placed.</p>
      {graphReads.length > 0 && <p className="live-data-hint">Its Neural Map nodes also take {graphReads.map(id => columnName(id, list?.columns)).join(' and ')} from this list. To change or stop the list, take {graphReads.length === 1 ? 'that' : 'those'} off the graph in Neural Map first.</p>}
      {check && ('problem' in check
        ? <p className="live-data-error" role="alert">{check.problem}</p>
        : <p className="live-data-places-result" role="status">{count(check.placed.matched)} of {count(check.total)} rows have a point.{check.placed.unmatched ? ` ${count(check.placed.unmatched)} have none${check.placed.missing.length ? `, such as ${check.placed.missing.join(', ')}, which the list does not have` : ''}.` : ''}{check.placed.ambiguous ? ` ${count(check.placed.ambiguous)} ${check.placed.ambiguous === 1 ? 'code is' : 'codes are'} at two points in the list.` : ''}</p>)}
      {!disabled && <div className="live-data-places-actions">
        <button type="button" className="analytics-secondary" disabled={Boolean(busy)} onClick={() => void readMatch()}>Check the match</button>
        <button type="button" className="analytics-secondary" disabled={Boolean(busy) || graphReads.length > 0} onClick={start}>Change</button>
        <button type="button" className="analytics-secondary" disabled={Boolean(busy) || graphReads.length > 0} onClick={() => void save(null)}>Stop using it</button>
      </div>}
    </>}
    {!editing && !places && <>
      <p>World Map needs a point for each row. When rows name places by a code, such as a port ID or a UN/LOCODE, a places list can give the points: another live dataset with that code, a latitude and a longitude on each row.</p>
      {!disabled && <div className="live-data-places-actions"><button type="button" className="analytics-secondary" disabled={!own.length} onClick={start}>Choose a places list</button>{!own.length && <span className="live-data-hint">No column holds a code: mark one in the table above first.</span>}</div>}
    </>}
    {editing && draft && <div className="live-data-places-form">
      <div className="live-data-field-row">
        <label className="live-data-field"><span>Code in this dataset</span>
          <select value={draft.column} onChange={event => setDraft({ ...draft, column: event.target.value, ...(list ? { key: likelyKey(list, own.find(item => item.id === event.target.value)) } : {}) })}>
            {own.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
          </select></label>
        <label className="live-data-field"><span>Places list</span>
          <select value={draft.from} onChange={event => chooseList(event.target.value)} disabled={!lists}>
            <option value="">{lists ? candidates.length ? 'Choose a dataset' : 'No dataset has a latitude and a longitude' : unread ? 'The datasets could not be read' : 'Reading datasets…'}</option>
            {candidates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        <label className="live-data-field"><span>Its code column</span>
          <select value={draft.key} onChange={event => setDraft({ ...draft, key: event.target.value })} disabled={!list || list.id !== draft.from}>
            {!draft.key && <option value="">{draft.from ? 'Reading its columns…' : 'Choose a list first'}</option>}
            {list && list.id === draft.from && codeColumns(list.columns).map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
          </select></label>
      </div>
      {lists && !candidates.length && <p className="live-data-hint">Add a live dataset with a code, a latitude and a longitude on each row first, such as a ports table.</p>}
      {list && list.id === draft.from && !placesPoint(list.columns) && <p className="live-data-hint">“{list.name}” has no latitude and longitude columns.</p>}
      <div className="live-data-places-actions">
        <button type="button" className="analytics-primary" disabled={!ready || Boolean(busy)} onClick={() => void save(draft)}>Use this list</button>
        <button type="button" className="analytics-secondary" disabled={Boolean(busy)} onClick={() => { setEditing(false); setError(''); }}>Cancel</button>
      </div>
    </div>}
    {(listUnread && listId || unread && editing) && <ReadProblem onRetry={() => { setListUnread(false); setUnread(false); setTries(count => count + 1); }}>{unread && editing ? 'The list of datasets could not be read.' : 'The places list could not be read.'}</ReadProblem>}
    {busy && <p className="live-data-progress" role="status">{busy}…</p>}
    {error && <p className="live-data-error" role="alert">{error}</p>}
  </section>;
}
