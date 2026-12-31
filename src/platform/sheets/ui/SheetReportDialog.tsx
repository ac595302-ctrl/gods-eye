import { Suspense, cloneElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type ReactElement } from 'react';
import { X } from 'lucide-react';
import type { DatasetBlock } from '../../datasets/shared/datasetBlock';
import type { SheetDatasetLink } from '../../datasets/shared/datasetContract';
import type { TableColumnMeaning } from '../shared/sheetMeanings';
import { reportBlockDraft, reportColumns, reportDraftBlock, reportViewChoices, type ReportBlockDraft } from '../shared/sheetUseIn';

/**
 * Use in > Report (F-407 C1d-2d, plan section 12, item 3): a table's live dataset as a table, a chart, one figure or a
 * comparison in a new or saved report, at its end or at the end of one of its sections, following each new version or
 * kept on this one. The preview is the block itself, drawn by the same renderer the report uses, from the dataset's
 * accepted rows; nothing is added until Add to report. The report and its renderer belong to the host (Report Studio).
 */

export type SheetReportChoice = { id: string; title: string; updatedAt: number; sections: Array<{ index: number; level: number; title: string }> };
export type SheetReportHost = {
  /** Saved reports, newest first. */
  reports(): SheetReportChoice[];
  /** Adds the block to the report (a new one when `reportId` is null) and opens it; rejects with a reason to show. */
  add(input: { reportId: string | null; title: string; after?: number; block: DatasetBlock; from: { sheet: string; table: string } }): Promise<void>;
  /** The report's own live dataset block, for the preview. */
  Preview: ComponentType<{ code: string }>;
};

const NEW = 'new';
const PREVIEW_WAIT_MS = 250;

export function SheetReportDialog({ meanings, link, table, sheet, host, onClose }: {
  meanings: readonly TableColumnMeaning[]; link: Pick<SheetDatasetLink, 'dataset' | 'uses'>; table: string; sheet: string; host: SheetReportHost;
  onClose(focusGrid: boolean): void;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const first = useRef<HTMLSelectElement | null>(null);
  useLayoutEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  const { dataset } = link;
  const [reports] = useState(() => host.reports());
  // A report that shows this dataset already is the likely one: the last block went there.
  const [target, setTarget] = useState(() => link.uses.find(use => use.feature === 'report-studio' && reports.some(report => report.id === use.consumer))?.consumer ?? NEW);
  const [newTitle, setNewTitle] = useState(dataset.name);
  const [after, setAfter] = useState('');
  const [draft, setDraft] = useState<ReportBlockDraft>(() => reportBlockDraft(meanings));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const choices = useMemo(() => reportViewChoices(meanings, draft), [meanings, draft]);
  const columns = useMemo(() => reportColumns(meanings), [meanings]);
  const report = reports.find(item => item.id === target);
  const block = useMemo(() => reportDraftBlock(draft, dataset.id), [draft, dataset.id]);
  // The preview follows the choices after a short wait, so typing a title does not read the rows at each key.
  const code = JSON.stringify(block);
  const [shown, setShown] = useState(code);
  useEffect(() => { const timer = setTimeout(() => setShown(code), PREVIEW_WAIT_MS); return () => clearTimeout(timer); }, [code]);

  const set = <K extends 'table' | 'chart' | 'number' | 'compare'>(view: K, change: Partial<ReportBlockDraft[K]>) => { setError(''); setDraft(current => ({ ...current, [view]: { ...current[view], ...change } })); };
  const reportTitle = target === NEW ? newTitle.trim() : report?.title ?? '';
  const add = async () => {
    if (busy) return;
    if (target === NEW && !newTitle.trim()) { setError('Give the new report a title.'); return; }
    setBusy(true); setError('');
    try {
      await host.add({ reportId: target === NEW ? null : target, title: newTitle.trim(), ...(target !== NEW && after !== '' ? { after: Number(after) } : {}), block, from: { sheet, table } });
      if (live.current) onClose(false);
    } catch (problem) {
      if (live.current) setError(`Nothing was added: ${(problem as Error).message}`);
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && (event.target as HTMLInputElement).type === 'text') { event.preventDefault(); event.stopPropagation(); void add(); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const controls = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), select:not([disabled]), input:not([disabled])') ?? [])]
      // A radio group is one stop: its checked choice (no instanceof: the sheet may be drawn in another window).
      .filter(control => !(control.tagName === 'INPUT' && (control as HTMLInputElement).type === 'radio' && !(control as HTMLInputElement).checked));
    const index = controls.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1)?.focus(); }
    else if (!event.shiftKey && index === controls.length - 1) { event.preventDefault(); controls[0]?.focus(); }
  };
  // The label names its control by id, so the control's name is the label alone (not the label and its chosen option).
  const field = (label: string, control: ReactElement<{ id?: string }>, wide = false) => {
    // "field-" keeps a field's ID apart from the heading's (`${id}-title`): a "Title" field must not point its label at it.
    const fieldId = `${id}-field-${label.replace(/\W+/g, '-').toLowerCase()}`;
    return <div className={`ge-sheet-report-field${wide ? ' is-wide' : ''}`}><label htmlFor={fieldId}>{label}</label>{cloneElement(control, { id: fieldId })}</div>;
  };
  const options = (names: readonly string[], none?: string) => <>{none !== undefined && <option value="">{none}</option>}{names.map(name => <option key={name} value={name}>{name}</option>)}</>;
  const { Preview } = host;
  const chartOverTime = columns.times.includes(draft.chart.x);
  const groupWord = draft.chart.kind === 'bar' ? 'A bar for each' : 'A line for each';

  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog ge-sheet-report" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={keyDown}>
        <header>
          <h2 id={`${id}-title`}>{`Add ${table} to a report`}</h2>
          <button type="button" className="ge-sheet-help-close" aria-label="Close" onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body ge-sheet-report-body">
          <div className="ge-sheet-report-controls">
            <div className="ge-sheet-report-row">
              {field('Report', <select ref={first} value={target} onChange={event => { setTarget(event.target.value); setAfter(''); setError(''); }}>
                <option value={NEW}>A new report</option>
                {reports.map(item => <option key={item.id} value={item.id}>{`${item.title} · ${new Date(item.updatedAt).toLocaleDateString()}`}</option>)}
              </select>, true)}
              {target === NEW
                ? field('Title of the new report', <input type="text" value={newTitle} maxLength={200} onChange={event => { setNewTitle(event.target.value); setError(''); }} />, true)
                : report && report.sections.length > 0 && field('Where', <select value={after} onChange={event => setAfter(event.target.value)}>
                  <option value="">At the end</option>
                  {report.sections.map(section => <option key={section.index} value={String(section.index)}>{`At the end of “${section.title}”`}</option>)}
                </select>, true)}
            </div>
            <fieldset className="ge-sheet-report-views">
              <legend>Show as</legend>
              {choices.map(choice => (
                <label key={choice.view} className={choice.ready ? undefined : 'is-off'}>
                  <input type="radio" name={`${id}-view`} value={choice.view} checked={draft.view === choice.view} disabled={!choice.ready} onChange={() => { setError(''); setDraft(current => ({ ...current, view: choice.view })); }} />
                  <span><strong>{choice.label}</strong><small className={choice.ready ? undefined : 'is-needs'}>{choice.hint}</small></span>
                </label>
              ))}
            </fieldset>
            <div className="ge-sheet-report-row" role="group" aria-label={`${choices.find(choice => choice.view === draft.view)?.label} choices`}>
              {draft.view === 'table' && <>
                {field('Sort by', <select value={draft.table.sort} onChange={event => set('table', { sort: event.target.value })}>{options(columns.all, 'The table’s order')}</select>)}
                {draft.table.sort && field('Order', <select value={draft.table.order} onChange={event => set('table', { order: event.target.value as 'asc' | 'desc' })}>
                  <option value="desc">Largest or latest first</option><option value="asc">Smallest or earliest first</option>
                </select>)}
                {field('Rows shown', <select value={String(draft.table.rows)} onChange={event => set('table', { rows: Number(event.target.value) })}>
                  {[10, 20, 50, 100, 200].map(count => <option key={count} value={String(count)}>{`At most ${count}`}</option>)}
                </select>)}
              </>}
              {draft.view === 'chart' && <>
                {field('Value', <select value={draft.chart.y} onChange={event => set('chart', { y: event.target.value })}>{options(columns.numbers)}</select>)}
                {field('Across', <select value={draft.chart.x} onChange={event => {
                  const x = event.target.value, overTime = columns.times.includes(x);
                  set('chart', { x, kind: overTime ? draft.chart.kind : 'bar', ...(draft.chart.series === x ? { series: '' } : {}) });
                }}>{options([...columns.times, ...columns.groups])}</select>)}
                {field(groupWord, <select value={draft.chart.series} onChange={event => set('chart', { series: event.target.value })}>{options(columns.groups.filter(name => name !== draft.chart.x), 'One for all rows')}</select>)}
                {field('Rows at one point', <select value={draft.chart.aggregate} onChange={event => set('chart', { aggregate: event.target.value as ReportBlockDraft['chart']['aggregate'] })}>
                  <option value="sum">Added up</option><option value="mean">Averaged</option><option value="last">The latest one</option>
                </select>)}
                {chartOverTime && field('Kind', <select value={draft.chart.kind} onChange={event => set('chart', { kind: event.target.value as 'line' | 'bar' })}>
                  <option value="line">Line</option><option value="bar">Bars</option>
                </select>)}
              </>}
              {draft.view === 'number' && <>
                {field('Value', <select value={draft.number.value} onChange={event => set('number', { value: event.target.value })}>{options(columns.numbers)}</select>)}
                {field('Figure', <select value={draft.number.aggregate} onChange={event => set('number', { aggregate: event.target.value as ReportBlockDraft['number']['aggregate'] })}>
                  <option value="sum">Total</option><option value="mean">Average</option><option value="min">Lowest</option><option value="max">Highest</option>
                </select>)}
                {field('Of', <select value={draft.number.over} onChange={event => set('number', { over: event.target.value as ReportBlockDraft['number']['over'] })}>
                  <option value="all">All rows</option>
                  {columns.times.length > 0 && <><option value="latest-day">The latest day’s rows</option><option value="latest-week">The latest week’s rows</option></>}
                </select>)}
                {draft.number.over !== 'all' && columns.times.length > 1 && field('Day from', <select value={draft.number.time} onChange={event => set('number', { time: event.target.value })}>{options(columns.times)}</select>)}
              </>}
              {draft.view === 'compare' && <>
                {field('Value', <select value={draft.compare.value} onChange={event => set('compare', { value: event.target.value })}>{options(columns.numbers)}</select>)}
                {columns.times.length > 1 && field('Time', <select value={draft.compare.time} onChange={event => set('compare', { time: event.target.value })}>{options(columns.times)}</select>)}
                {field('For each', <select value={draft.compare.by} onChange={event => set('compare', { by: event.target.value })}>{options(columns.groups, 'All rows together')}</select>)}
                {field('Against', <select value={draft.compare.against} onChange={event => set('compare', { against: event.target.value as 'average' | 'year-ago' })}>
                  <option value="average">Its 28-day average</option><option value="year-ago">52 weeks earlier</option>
                </select>)}
              </>}
            </div>
            {field('Title shown above it', <input type="text" value={draft.title} maxLength={160} placeholder="As in the preview" onChange={event => { setError(''); setDraft(current => ({ ...current, title: event.target.value })); }} />, true)}
          </div>
          <section className="ge-sheet-report-preview" aria-label="Preview">
            <h3>Preview</h3>
            <Suspense fallback={<p className="ge-sheet-dialog-hint" role="status">Reading the live dataset…</p>}><Preview code={shown} /></Suspense>
            <fieldset className="ge-sheet-report-views is-follow">
              <legend>Versions</legend>
              <label>
                <input type="radio" name={`${id}-pin`} checked={!draft.pin} onChange={() => setDraft(current => ({ ...current, pin: undefined }))} />
                <span><strong>Follow each new version</strong><small>The report shows the rows Analytics accepted last.</small></span>
              </label>
              <label className={dataset.acceptedRevision ? undefined : 'is-off'}>
                <input type="radio" name={`${id}-pin`} checked={Boolean(draft.pin)} disabled={!dataset.acceptedRevision} onChange={() => setDraft(current => ({ ...current, pin: dataset.acceptedRevision }))} />
                <span>{dataset.acceptedRevision
                  ? <><strong>{`Stay on version ${dataset.acceptedRevision}`}</strong><small>The report keeps these rows when a newer version is accepted.</small></>
                  : <><strong>Stay on this version</strong><small className="is-needs">No version is accepted yet.</small></>}</span>
              </label>
            </fieldset>
            <p className="ge-sheet-dialog-hint">{target === NEW
              ? `A new report, “${reportTitle || 'Untitled'}”, with this ${draft.view === 'number' ? 'figure' : draft.view === 'compare' ? 'comparison' : draft.view}. It opens when it is added.`
              : `Added to “${reportTitle}”${after !== '' && report ? ` at the end of “${report.sections.find(section => String(section.index) === after)?.title}”` : ' at its end'}. The report opens when it is added.`}</p>
          </section>
        </div>
        {error && <p className="ge-sheet-filter-problem ge-sheet-report-problem" role="alert">{error}</p>}
        <footer className="ge-sheet-filter-foot">
          {busy && <span className="ge-sheet-dialog-hint" role="status">Adding…</span>}
          <span className="ge-sheet-filter-gap" />
          <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
          <button type="button" className="ge-sheet-filter-button is-primary" disabled={busy} onClick={() => void add()}>Add to report</button>
        </footer>
      </div>
    </div>
  );
}
