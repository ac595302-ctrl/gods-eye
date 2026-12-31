import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import type { ColumnMeaning } from '../../datasets/shared/datasetMeanings';
import type { DatasetCreateInput, SheetDatasetLink } from '../../datasets/shared/datasetContract';
import { DATASET_LIMITS } from '../../datasets/shared/datasetVocabulary';
import type { SheetController } from '../client/sheetController';
import type { SheetSession } from '../client/sheetSession';
import { tableId, type SheetTable } from '../shared/sheetDocument';
import { sameColumnMeaning } from '../shared/sheetMeanings';
import { canIdentify, measureKey, tableDatasetColumns, tableDatasetKeys, tableDatasetReadiness, tableRowsInSteps, type TableCell, type TableRows } from '../shared/sheetTableData';
import { SheetMeaningFields } from './SheetMeaningFields';
import { liveStatus, datasetUseText } from './liveTableText';
import { MAKE_AND, afterMakeText, datasetUseRequest, openDatasetUseRequest, tableUseLines, type SheetDatasetRequest, type UseDestination } from '../shared/sheetUseIn';
import { stopConfirmText, stopWhereText, stopsWhereListed } from '../../datasets/shared/datasetUses';

/**
 * Data > Table > Live dataset, and Use in > Live dataset (F-407 C1d-2b, plan section 12). A table becomes a live dataset
 * in one step: the dialog reads its rows as the dataset will receive them, shows each column with its meaning (to check
 * or change in place), the columns that identify a row and who may read it. Make keeps every meaning shown with the
 * table (one step to undo), makes the dataset from those rows and saves the sheet, so the dataset can name it. A table
 * that is a live dataset opens the same dialog on where it stands: its version, its checks, what uses it.
 */

type Sensitivity = DatasetCreateInput['sensitivity'];
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** A few of a column's values, to recognise it by (long values are left out rather than cut). */
function examples(rows: TableRows, index: number): string {
  const seen = new Set<string>();
  for (const row of rows.rows) {
    const value: TableCell = row[index];
    if (value === null) continue;
    const text = typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value);
    if (text.length <= 32) seen.add(text);
    if (seen.size === 3) break;
  }
  return [...seen].join(', ');
}
/** A dataset name from the table's: a default table name says little, so the sheet's title goes with it. */
const defaultName = (table: string, title: string) => (/^Table\d+$/i.test(table) ? `${title} ${table}` : table).slice(0, DATASET_LIMITS.nameChars);
const timeText = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

type Read = { phase: 'reading' } | { phase: 'ready'; rows: TableRows } | { phase: 'problem'; text: string };

export function SheetLiveDatasetDialog({ session, controller, table, then, onClose, onUse, onReport }: {
  session: SheetSession; controller: SheetController; table: string;
  /** The feature chosen in Use in: Make continues there (or to what it still needs). */
  then?: UseDestination;
  onClose(focusGrid: boolean): void; onUse?(request: SheetDatasetRequest): void;
  /** Opens Add to report for the table, once it is a live dataset (Use in > Report). */
  onReport?(): void;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  useSyncExternalStore(session.live.subscribe, session.live.getVersion);
  const found = controller.sheet.tables?.find(item => item.name.toLowerCase() === table.toLowerCase());
  const link = found ? session.live.linkFor(found) : undefined;
  /** Why Make did not go on to the feature chosen, shown with where the new dataset stands. */
  const [made, setMade] = useState('');
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const controls = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), select:not([disabled]), input:not([disabled]), summary') ?? [])];
    const index = controls.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1)?.focus(); }
    else if (!event.shiftKey && index === controls.length - 1) { event.preventDefault(); controls[0]?.focus(); }
  };
  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog ge-sheet-live" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={keyDown}>
        {!found
          ? <Gone id={id} table={table} onClose={onClose} />
          : link
            ? <LiveStatus id={id} session={session} table={found} onClose={onClose} onUse={onUse} notice={made} />
            : <MakeLive id={id} session={session} controller={controller} table={found} then={then} onClose={onClose} onUse={onUse} onReport={onReport} onMade={setMade} />}
      </div>
    </div>
  );
}

function Header({ id, title, onClose }: { id: string; title: string; onClose(focusGrid: boolean): void }) {
  return (
    <header>
      <h2 id={`${id}-title`}>{title}</h2>
      <button type="button" className="ge-sheet-help-close" aria-label="Close" onClick={() => onClose(true)}><X size={15} /></button>
    </header>
  );
}

function Gone({ id, table, onClose }: { id: string; table: string; onClose(focusGrid: boolean): void }) {
  const close = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => { close.current?.focus({ preventScroll: true }); }, []);
  return <>
    <Header id={id} title="Live dataset" onClose={onClose} />
    <div className="ge-sheet-dialog-body"><p className="ge-sheet-dialog-hint">{`The table ${table} is not on this sheet any more.`}</p></div>
    <footer className="ge-sheet-filter-foot"><span className="ge-sheet-filter-gap" /><button ref={close} type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Close</button></footer>
  </>;
}

// ---------- making a table a live dataset ----------
function MakeLive({ id, session, controller, table, then, onClose, onUse, onReport, onMade }: {
  id: string; session: SheetSession; controller: SheetController; table: SheetTable; then?: UseDestination;
  onClose(focusGrid: boolean): void; onUse?(request: SheetDatasetRequest): void; onReport?(): void; onMade(notice: string): void;
}) {
  const [items] = useState(() => controller.tableMeanings(table.name));
  const [drafts, setDrafts] = useState<ColumnMeaning[]>(() => items.map(item => item.meaning));
  const [read, setRead] = useState<Read>({ phase: 'reading' });
  const [key, setKey] = useState<string[] | null>(null);
  const [name, setName] = useState(() => defaultName(table.name, session.doc.title));
  const [sensitivity, setSensitivity] = useState<Sensitivity>('normal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const nameRef = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => { nameRef.current?.focus({ preventScroll: true }); }, []);

  // The rows as the dataset receives them: after the formulas have their results, read in steps when the table is
  // large; read again when the sheet changes meanwhile.
  useEffect(() => {
    void (async () => {
      const sheet = controller.sheet;
      for (let attempt = 0; attempt < 3; attempt++) {
        await session.engine.whenIdle();
        if (!live.current) return;
        const start = session.changeCount;
        const rows = await tableRowsInSteps(session.doc, sheet, table, (row, column) => session.value(sheet.id, row, column), { stale: () => !live.current || session.changeCount !== start });
        if (!live.current) return;
        if (rows === null) continue;
        setRead('problem' in rows ? { phase: 'problem', text: rows.problem } : { phase: 'ready', rows });
        return;
      }
      setRead({ phase: 'problem', text: 'The sheet kept changing while its rows were read. Close this and try again.' });
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = read.phase === 'ready' ? read.rows : null;
  // Every column with the meaning shown for it: Make keeps them all, so the dataset reads them as kept meanings.
  const columns = useMemo(() => (rows ? tableDatasetColumns(rows, items.map((item, index) => ({ ...item, meaning: drafts[index], confirmed: true }))) : []), [rows, items, drafts]);
  // Which columns can identify a row changes only with a column's role or type, not with a unit or a direction.
  const shape = columns.map(column => `${column.role}:${column.type}`).join();
  const suggestions = useMemo(() => (rows && columns.length ? tableDatasetKeys(rows, columns) : []), [rows, shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = (key ?? suggestions[0]?.columns ?? []).filter(column => columns.some(entry => entry.id === column && canIdentify(entry)));
  const quality = useMemo(() => (rows && chosen.length ? measureKey(rows, columns, chosen) : null), [rows, shape, chosen.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const readiness = rows ? tableDatasetReadiness(rows, columns) : read.phase === 'problem' ? tableDatasetReadiness({ problem: read.text }, []) : null;
  const columnName = (column: string) => columns.find(entry => entry.id === column)?.name ?? column;
  const toggleKey = (column: string) => setKey(current => {
    const now = (current ?? chosen).filter(entry => entry !== column);
    return now.length === (current ?? chosen).length && now.length < DATASET_LIMITS.keyColumns ? [...now, column] : now;
  });

  const make = async () => {
    if (!rows || busy || !readiness?.ready) return;
    if (!name.trim()) { setError('Give the dataset a name.'); nameRef.current?.focus(); return; }
    if (!chosen.length) { setError('Choose at least one column that identifies a row.'); return; }
    setBusy(true); setError('');
    // The meanings shown are kept with the table, as one step to undo: the sheet and the dataset agree on them.
    const changes = items.flatMap((item, index) => (!item.confirmed || !sameColumnMeaning(drafts[index], item.meaning) ? [[item.name, drafts[index]] as const] : []));
    if (changes.length && !controller.setColumnMeanings(table.name, Object.fromEntries(changes), 'Column meanings')) { setBusy(false); setError(`What the columns mean was not saved: ${controller.message || 'the sheet did not accept it.'}`); return; }
    try {
      const current = controller.sheet.tables?.find(item => tableId(item) === tableId(table)) ?? table;
      await session.live.make(current, rows, columns, { name: name.trim(), key: chosen, sensitivity });
      // The dataset names this sheet; it is saved so "Open the sheet" in Analytics finds it.
      void session.checkpoint();
      // On to the feature chosen in Use in, or to what it still needs; otherwise the dialog shows where it stands.
      const link = session.live.linkFor(current);
      const line = then && link ? tableUseLines(controller.tableMeanings(current.name), link).find(item => item.to === then) : undefined;
      if (line?.to === 'report' && link && onReport) { onClose(false); onReport(); return; }
      if (line && line.to !== 'report' && link && onUse && (line.ready || line.fix === 'places')) {
        onClose(false);
        onUse(line.ready ? datasetUseRequest(line.to, link) : { to: 'analytics', datasetId: link.dataset.id, tab: 'columns' });
        return;
      }
      if (line) onMade(afterMakeText(line));
    } catch (problem) {
      if (live.current) setError(`The dataset was not made: ${(problem as Error).message}`);
    } finally {
      if (live.current) setBusy(false);
    }
  };

  // The feature chosen in Use in, as it will be with the meanings shown here and the readers chosen.
  const thenLine = then ? tableUseLines(items.map((item, index) => ({ ...item, meaning: drafts[index], confirmed: true }))).find(line => line.to === then) : undefined;
  const modelsRefused = then === 'ask' && sensitivity !== 'normal';
  const thenText = modelsRefused ? 'Intel Search does not read a dataset only you may read.' : thenLine ? afterMakeText(thenLine) : '';
  const goesOn = Boolean(thenLine && !modelsRefused && (thenLine.ready || thenLine.fix === 'places'));
  const makeLabel = !goesOn || !thenLine ? 'Make live dataset' : thenLine.ready ? MAKE_AND[thenLine.to] : 'Make and choose places';

  const facts = rows ? [
    `${plural(rows.rows.length, 'row')} · ${plural(rows.headers.length, 'column')}`,
    rows.blankRows ? `${plural(rows.blankRows, 'blank row')} left out` : '',
    rows.errors ? `${plural(rows.errors, 'cell')} showing an error sent blank` : '',
  ].filter(Boolean).join(' · ') : '';

  return <>
    <Header id={id} title={`Live dataset from ${table.name}`} onClose={onClose} />
    <div className="ge-sheet-dialog-body">
      <p className="ge-sheet-dialog-hint">Maps, charts, reports and alerts can use the table’s rows. Each save of this sheet sends them as a new version when they changed; Analytics checks each version and shows what changed.</p>
      <label className="ge-sheet-dialog-field">
        <span>Name</span>
        <input ref={nameRef} type="text" className="ge-sheet-live-name" value={name} maxLength={DATASET_LIMITS.nameChars} onChange={event => { setName(event.target.value); setError(''); }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void make(); } }} />
      </label>
      {read.phase === 'reading' && <p className="ge-sheet-dialog-hint" role="status">Reading the table’s rows…</p>}
      {readiness && readiness.ready === false && <p className="ge-sheet-filter-problem" role="alert">{readiness.reason}{readiness.fix === 'meanings' ? ' Change what a column means below.' : ''}</p>}
      {rows && <>
        <p className="ge-sheet-live-facts">{facts}</p>
        <section className="ge-sheet-live-section" aria-labelledby={`${id}-columns`}>
          <h3 id={`${id}-columns`}>What each column means</h3>
          <ul className="ge-sheet-meanings-list" aria-label="Columns">
            {items.map((item, index) => {
              const sample = examples(rows, index);
              return (
                <li key={item.name}>
                  <div className="ge-sheet-meanings-name">
                    <span>{item.name}</span>
                    {sample && <small>{sample}</small>}
                    {!item.confirmed && sameColumnMeaning(drafts[index], item.meaning) && <small>Suggested</small>}
                  </div>
                  <SheetMeaningFields meaning={drafts[index]} label={`${item.name} is`} idBase={`${id}-${index}`}
                    onChange={next => setDrafts(previous => previous.map((draft, at) => (at === index ? next : draft)))} />
                </li>
              );
            })}
          </ul>
        </section>
        <section className="ge-sheet-live-section" aria-labelledby={`${id}-key`}>
          <h3 id={`${id}-key`}>Each row is identified by</h3>
          <div className="ge-sheet-live-chips">
            {chosen.length
              ? chosen.map(column => <button key={column} type="button" className="ge-sheet-live-chip" aria-label={`Remove ${columnName(column)} from what identifies a row`} onClick={() => toggleKey(column)}>{columnName(column)}<span aria-hidden="true">×</span></button>)
              : <span className="ge-sheet-dialog-hint">No column yet. Choose one below.</span>}
          </div>
          {quality && <p className={`ge-sheet-dialog-hint${quality.repeated || quality.blank ? ' is-warning' : ''}`}>{quality.repeated || quality.blank
            ? `${[quality.repeated ? `${plural(quality.repeated, 'row')} share a value` : '', quality.blank ? `${plural(quality.blank, 'row')} have it blank` : ''].filter(Boolean).join('; ')}. Such rows are counted and left out of each version, never matched by guess.`
            : `All ${plural(quality.rows, 'row')} have a different value, so each version can say which rows were added, removed or changed.`}</p>}
          {suggestions.length > 1 && (
            <details className="ge-sheet-live-more">
              <summary>Other columns that work</summary>
              {suggestions.slice(0, 5).map(option => (
                <button key={option.columns.join()} type="button" className="ge-sheet-filter-link" onClick={() => setKey(option.columns)}>
                  {`${option.columns.map(columnName).join(' + ')} · ${option.repeated || option.blank ? `${plural(option.repeated + option.blank, 'row')} left out` : 'every row different'}`}
                </button>
              ))}
            </details>
          )}
          <details className="ge-sheet-live-more">
            <summary>Choose the columns</summary>
            <div className="ge-sheet-live-picks">
              {columns.map(column => {
                const on = chosen.includes(column.id);
                return (
                  <label key={column.id} className="ge-sheet-dialog-check">
                    <input type="checkbox" checked={on} disabled={!on && (!canIdentify(column) || chosen.length >= DATASET_LIMITS.keyColumns)} onChange={() => toggleKey(column.id)} />
                    <span>{column.name}</span>
                  </label>
                );
              })}
            </div>
          </details>
        </section>
        <label className="ge-sheet-dialog-field">
          <span>Who may read it</span>
          <select value={sensitivity} onChange={event => setSensitivity(event.target.value as Sensitivity)}>
            <option value="normal">Me, and research models when Analytics allows them</option>
            <option value="private">Me only; models do not read it</option>
            <option value="local_only">Me only, on this computer; never sent anywhere</option>
          </select>
        </label>
        <p className="ge-sheet-dialog-hint">Making it keeps each meaning above with the table and saves this sheet to Memory.</p>
        {thenText && <p className={`ge-sheet-dialog-hint${goesOn ? '' : ' is-warning'}`}>{thenText}</p>}
      </>}
      {error && <p className="ge-sheet-filter-problem" role="alert">{error}</p>}
    </div>
    <footer className="ge-sheet-filter-foot">
      {busy && <span className="ge-sheet-dialog-hint" role="status">Making the dataset…</span>}
      <span className="ge-sheet-filter-gap" />
      <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
      <button type="button" className="ge-sheet-filter-button is-primary" disabled={busy || !readiness?.ready || !chosen.length || !name.trim()} onClick={() => void make()}>{makeLabel}</button>
    </footer>
  </>;
}

// ---------- a table that is a live dataset ----------
function LiveStatus({ id, session, table, onClose, onUse, notice }: {
  id: string; session: SheetSession; table: SheetTable; onClose(focusGrid: boolean): void; onUse?(request: SheetDatasetRequest): void; notice?: string;
}) {
  const link = session.live.linkFor(table)!;
  const note = session.live.notes.get(tableId(table));
  const status = liveStatus(link);
  const first = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  // Uses are added and stopped in other features while the sheet is open: read them again when the dialog opens.
  useEffect(() => { void session.live.refresh(); }, [session]);
  const [confirming, setConfirming] = useState(''), [stopping, setStopping] = useState(false), [problem, setProblem] = useState('');
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof session.live.previewWriteback>> | null>(null);
  const [pushing, setPushing] = useState(false);
  useEffect(() => {
    let live = true;
    void session.live.previewWriteback(table).then(result => { if (live) setPreview(result); }, () => undefined);
    return () => { live = false; };
  }, [session, table, link.latest?.revision, link.latest?.sha256, session.changeCount]);
  const pushNow = async () => {
    setPushing(true);
    setProblem('');
    try {
      await session.live.sendNow(table);
      void session.checkpoint();
      const next = await session.live.previewWriteback(table);
      setPreview(next);
    } catch (reason) {
      setProblem(`Writeback failed: ${(reason as Error).message}`);
    } finally {
      setPushing(false);
    }
  };
  const review = link.dataset.held > 0;
  const go = (request: SheetDatasetRequest) => { if (!onUse) return; onClose(false); onUse(request); };
  const stop = async (use: SheetDatasetLink['uses'][number]) => {
    setStopping(true); setProblem('');
    // The buttons of the stopped use leave the dialog: focus goes to its main button, so the keys still reach it.
    try { await session.live.stopUse(link, use); setConfirming(''); first.current?.focus({ preventScroll: true }); }
    catch (reason) { setProblem(`The use was not stopped: ${(reason as Error).message}`); }
    finally { setStopping(false); }
  };
  return <>
    <Header id={id} title={`Live dataset: ${link.dataset.name}`} onClose={onClose} />
    <div className="ge-sheet-dialog-body">
      <p className="ge-sheet-live-state" data-tone={status.tone}>{status.text}</p>
      {preview?.state === 'pending' && (
        <p className="ge-sheet-dialog-note" role="status">
          {table.name} has changed since version {preview.currentRevision}
          {preview.columnChanges > 0 ? `, ${preview.columnChanges} column ${preview.columnChanges === 1 ? 'meaning' : 'meanings'} among the changes` : ''}. Write back now, or save the sheet, to send its {preview.rowCount.toLocaleString('en-US')} {preview.rowCount === 1 ? 'row' : 'rows'} as a new version; the dataset then says how many rows changed.
        </p>
      )}
      {preview?.state === 'up-to-date' && (
        <p className="ge-sheet-dialog-hint">
          In sync with version {preview.currentRevision} ({preview.rowCount.toLocaleString('en-US')} {preview.rowCount === 1 ? 'row' : 'rows'}).
        </p>
      )}
      {preview?.state === 'problem' && preview.reason && (
        <p className="ge-sheet-filter-problem" role="alert">{preview.reason}</p>
      )}
      {notice && <p className="ge-sheet-dialog-hint is-warning" role="status">{notice}</p>}
      {note && <p className={`ge-sheet-dialog-hint${note.kind === 'failed' || note.kind === 'held' ? ' is-warning' : ''}`}>{`${timeText(note.at)}: ${note.text}`}</p>}
      <dl className="ge-sheet-live-facts-list">
        <div><dt>Comes from</dt><dd>{`The table ${table.name} in this sheet. Each writeback or save sends its rows as a new operator revision when they changed.`}</dd></div>
        <div><dt>Each row is identified by</dt><dd>{link.dataset.keyNames.join(' + ') || 'No column yet'}</dd></div>
        <div><dt>Used in</dt><dd>{link.uses.length
          ? <ul className="ge-sheet-live-uses">{link.uses.map(use => {
            const here = stopsWhereListed(use);
            return <li key={use.id}>
              <span className="ge-sheet-live-use-text">{datasetUseText(use)}{!here && <small>{stopWhereText(use)}</small>}</span>
              {confirming === use.id
                ? <span className="ge-sheet-live-use-actions"><span>{stopConfirmText(use)}</span>
                  <button type="button" className="ge-sheet-filter-link" autoFocus disabled={stopping} onClick={() => { setConfirming(''); first.current?.focus({ preventScroll: true }); }}>Keep</button>
                  <button type="button" className="ge-sheet-filter-link is-danger" disabled={stopping} onClick={() => void stop(use)}>Stop this use</button></span>
                : <span className="ge-sheet-live-use-actions">
                  {onUse && <button type="button" className="ge-sheet-filter-link" aria-label={`Open ${datasetUseText(use)}`} onClick={() => go(openDatasetUseRequest(use, link))}>Open</button>}
                  {here && <button type="button" className="ge-sheet-filter-link" aria-label={`Stop ${datasetUseText(use)}`} onClick={() => setConfirming(use.id)}>Stop</button>}</span>}
            </li>;
          })}</ul>
          : 'Nothing uses it yet. Use in, in the tool row, puts it on World Map, in Neural Map, in an alert or in Ask; ticker tables also appear live in Stock Desk.'}</dd></div>
      </dl>
      {problem && <p className="ge-sheet-filter-problem" role="alert">{problem}</p>}
      <p className="ge-sheet-dialog-hint">Analytics checks each version. One that removes a column something uses, changes what identifies a row or drops many rows waits there for your review. Withdraw the dataset in Analytics to stop it.</p>
    </div>
    <footer className="ge-sheet-filter-foot">
      <span className="ge-sheet-filter-gap" />
      <button ref={onUse ? undefined : first} type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Close</button>
      {preview?.state === 'pending' && (
        <button type="button" className="ge-sheet-filter-button is-primary" disabled={pushing} onClick={() => void pushNow()}>
          {pushing ? 'Writing back…' : 'Write back now'}
        </button>
      )}
      {onUse && <button ref={first} type="button" className={`ge-sheet-filter-button${preview?.state === 'pending' ? '' : ' is-primary'}`} onClick={() => go({ to: 'analytics', datasetId: link.dataset.id, ...(review ? { tab: 'changes' as const } : {}) })}>{review ? 'Review in Analytics' : 'Open in Analytics'}</button>}
    </footer>
  </>;
}
