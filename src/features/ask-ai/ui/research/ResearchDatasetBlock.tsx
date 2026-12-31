import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { datasetBlockSpec, datasetBlockText, datasetCellText, datasetFigureText, parseDatasetBlock } from '../../../../platform/datasets/shared/datasetBlock';
import type { DatasetViewAnswer } from '../../../../platform/datasets/shared/datasetView';
import { datasetClient, relativeTime, subscribeDatasetEvents } from '../../../../platform/datasets/client/datasetClient';
import { resolveBlockDataset, type BlockCitation } from '../../../../platform/datasets/client/datasetBlockClient';
import { useAppStore } from '../../../../store/useAppStore';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import DatasetChart from './DatasetChart';

/**
 * A godseye-dataset block in a research answer or a report (F-407 A4): a live table or chart read from a live dataset.
 * It follows new accepted versions unless pinned, says which version it shows, and names anything it could not use (a
 * column that is not there, a filter that matches nothing). An invalid block stays visible as text; it is never turned
 * into a table. Opening the block reads the dataset only; it starts no model run and saves nothing.
 */
type State = { status: 'loading' } | { status: 'ready'; view: DatasetViewAnswer; datasetId: string } | { status: 'unavailable'; message: string };
const EVENTS = new Set(['revision-accepted', 'dataset-updated', 'dataset-withdrawn']);

export default function ResearchDatasetBlock({ code, citations = [] }: { code: string; citations?: readonly BlockCitation[] }) {
  const parsed = useMemo(() => { try { return { block: parseDatasetBlock(code) }; } catch (error) { return { error: error instanceof Error ? error.message : 'Invalid live dataset block.' }; } }, [code]);
  const block = 'block' in parsed ? parsed.block : null;
  const citationKey = citations.map(citation => `${citation.id}:${citation.remoteId ?? ''}`).join('|');
  const [datasetId, setDatasetId] = useState<string | null>(null);
  const [state, setState] = useState<State>({ status: 'loading' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!block) return;
    const controller = new AbortController();
    setDatasetId(null); setState({ status: 'loading' });
    resolveBlockDataset(block.dataset, citations, controller.signal).then(id => { if (!controller.signal.aborted) setDatasetId(id); })
      .catch(() => { if (!controller.signal.aborted) setState({ status: 'unavailable', message: 'The live dataset this block names is not on this device, or it was withdrawn.' }); });
    return () => controller.abort();
    // The citations matter only through their IDs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block?.dataset, citationKey]);

  const spec = useMemo(() => block ? JSON.stringify(datasetBlockSpec(block)) : '', [block]);
  useEffect(() => {
    if (!block || !datasetId) return;
    const controller = new AbortController();
    datasetClient.view(datasetId, JSON.parse(spec), controller.signal).then(view => { if (!controller.signal.aborted) setState({ status: 'ready', view, datasetId }); })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status = (error as { status?: number }).status;
        setState({ status: 'unavailable', message: status === 404 ? 'The live dataset this block names is not on this device, or it was withdrawn.' : status === 410 ? 'The version this block is pinned to is no longer kept.' : 'The live dataset could not be read. Try again in a moment.' });
      });
    return () => controller.abort();
  }, [block, datasetId, spec, reload]);

  // A new accepted version, a column edit or a withdrawal redraws the block; other datasets' events are ignored.
  useEffect(() => {
    if (!datasetId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = subscribeDatasetEvents(event => {
      if (event.datasetId !== datasetId || !EVENTS.has(event.kind) || timer) return;
      timer = setTimeout(() => { timer = null; setReload(value => value + 1); }, 400);
    });
    return () => { stop(); if (timer) clearTimeout(timer); };
  }, [datasetId]);

  if (!block) return <p className="research-dataset-invalid">A live dataset block could not be read, so nothing is shown ({'error' in parsed ? parsed.error : ''}).</p>;
  if (state.status === 'loading') return <LoadingSkeleton label="Reading the live dataset" shape={block.view === 'chart' ? 'chart' : 'table'} height={block.view === 'chart' ? 240 : 160} />;
  if (state.status === 'unavailable') return <figure className="research-dataset is-unavailable" aria-label={block.title || 'Live dataset'}><header><div><strong>{block.title || 'Live dataset'}</strong></div></header><p className="research-dataset-note">{state.message}</p></figure>;

  const { view } = state;
  const dateText = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const text = datasetBlockText(block, view, dateText);
  const withdrawn = view.status === 'withdrawn';
  const version = withdrawn ? 'Withdrawn' : block.pin ? `Pinned to version ${view.revision}${view.latestRevision > view.revision ? ` · version ${view.latestRevision} is newer` : ''}` : `Live · version ${view.revision}${view.acceptedAt ? ` · accepted ${relativeTime(view.acceptedAt)}` : ''}`;
  const open = () => useAppStore.getState().openWindow('analytics', 'Analytics', { datasetId: state.datasetId, datasetOpen: Date.now() });
  const shownRows = view.table?.rows.length ?? 0;
  const compared = view.compare;
  const figure = view.number ? datasetFigureText(view.number, dateText) : null;
  const coverage = withdrawn ? '' : figure
    ? `${figure.rows.charAt(0).toUpperCase()}${figure.rows.slice(1)}${block.where || block.range ? ` · ${view.matched.toLocaleString()} of ${view.total.toLocaleString()} rows match the filter` : ''}`
    : compared
    ? `${compared.by.length ? `Each ${compared.by.map(column => column.name).join(' and ')}` : 'All rows'}: ${compared.period ? `latest ${compared.period}'s ${compared.aggregate === 'mean' ? 'average' : 'total'}` : 'latest'} ${compared.value.name} against ${compared.against === 'average' ? `its ${compared.days}-day average` : compared.period === 'week' ? 'the same week 52 weeks earlier' : 'the row 52 weeks earlier'} · ${shownRows < compared.groups ? `${shownRows.toLocaleString()} of ` : ''}${compared.groups.toLocaleString()} ${compared.groups === 1 ? 'group' : 'groups'} from ${view.matched.toLocaleString()} ${view.matched === 1 ? 'row' : 'rows'}${compared.notCompared ? ` · ${compared.notCompared.toLocaleString()} with nothing to compare` : ''}${compared.skippedRows ? ` · ${compared.skippedRows.toLocaleString()} rows without a date or value` : ''}`
    : view.chart
    ? `${view.matched.toLocaleString()} of ${view.total.toLocaleString()} rows${block.where ? ' match the filter' : ''}${view.chart.skippedRows ? ` · ${view.chart.skippedRows.toLocaleString()} without a value` : ''}${view.chart.hiddenSeries ? ` · ${view.chart.hiddenSeries} more series not drawn` : ''}${view.chart.hiddenCategories ? ` · ${view.chart.hiddenCategories} smaller categories not drawn` : ''}`
    : `${shownRows < view.matched ? `${shownRows.toLocaleString()} of ` : ''}${view.matched.toLocaleString()} ${view.matched === 1 ? 'row' : 'rows'}${block.where || block.range ? ` match the filter · ${view.total.toLocaleString()} in the dataset` : ''}`;
  const leftOut = !withdrawn && view.outOfRange && block.range ? ` · ${view.outOfRange.toLocaleString()} outside ${block.range.column} ${block.range.min !== undefined && block.range.max !== undefined ? `${block.range.min} to ${block.range.max}` : block.range.min !== undefined ? `at least ${block.range.min}` : `at most ${block.range.max}`} left out` : '';

  return <figure className="research-dataset" aria-label={text.title}>
    <header>
      <div><strong>{text.title}</strong><small>{view.name !== text.title ? `${view.name} · ` : ''}{version}</small></div>
      <button type="button" className="research-dataset-open" onClick={open}>Open in Analytics<ArrowUpRight size={13} aria-hidden="true" /></button>
    </header>
    {block.note && <p className="research-dataset-note">{block.note}</p>}
    {view.problems.length === 1 && <p className="research-dataset-problems is-single">{view.problems[0]}</p>}
    {view.problems.length > 1 && <ul className="research-dataset-problems">{view.problems.map(problem => <li key={problem}>{problem}</li>)}</ul>}
    {/* Without a title of its own the block's title says what the figure is; with one, the figure says it below. */}
    {!withdrawn && figure && <div className="research-dataset-figure"><span className="research-dataset-figure-value">{figure.value}</span>{block.title && <span className="research-dataset-figure-label">{figure.label}</span>}</div>}
    {!withdrawn && view.chart && (view.chart.lines.length ? <DatasetChart chart={view.chart} label={text.title} /> : <p className="research-dataset-note">No rows have a value to draw.</p>)}
    {!withdrawn && view.table && (view.table.rows.length
      ? <DatasetTable title={text.title} headings={text.headings} columns={view.columns} rows={view.table.rows} />
      : <p className="research-dataset-note">No rows match.</p>)}
    {coverage && <figcaption>{coverage}{leftOut}{view.complete ? '' : ' · not every row was read in time'}</figcaption>}
  </figure>;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/, ISO_PERIOD = /^(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/;
/** Break points inside a long word only (F-483: a filing number such as 0000000001-26-000030 or a concept name such as
 * EntityCommonStockSharesOutstanding could not wrap, so seven columns did not fit the report). After - _ / . and between
 * joined-up words; the text stays whole, it only may wrap there. */
const LONG_WORD = /(\S{16,})/;
export function breakableCellText(text: string): Array<string | { wbr: true }> {
  if (!LONG_WORD.test(text)) return [text];
  const out: Array<string | { wbr: true }> = [];
  for (const piece of text.split(LONG_WORD)) {
    if (!piece) continue;
    if (!LONG_WORD.test(piece)) { out.push(piece); continue; }
    piece.split(/(?<=[-_/.])(?=.)|(?<=[a-z])(?=[A-Z])/).forEach((part, index) => { if (index) out.push({ wbr: true }); out.push(part); });
  }
  return out;
}

/** A table that is wider or taller than the block scrolls; a soft fade on each side with more says it is there (no bar). A text
 * cell that holds an ISO date stays on one line, and an ISO period ("start/end") breaks only after its slash. */
function DatasetTable({ title, headings, columns, rows }: { title: string; headings: readonly string[]; columns: DatasetViewAnswer['columns']; rows: NonNullable<DatasetViewAnswer['table']>['rows'] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false, bottom: false });
  const measure = useCallback(() => {
    const node = scroller.current;
    if (!node) return;
    const next = { left: node.scrollLeft > 2, right: node.scrollLeft + node.clientWidth < node.scrollWidth - 2, bottom: node.scrollTop + node.clientHeight < node.scrollHeight - 2 };
    setEdges(current => current.left === next.left && current.right === next.right && current.bottom === next.bottom ? current : next);
  }, []);
  useLayoutEffect(measure, [measure, columns.length, rows.length]);
  const ownerWindow = useOwnerWindow();
  useEffect(() => {
    const node = scroller.current;
    const Observer = (ownerWindow as Window & typeof globalThis).ResizeObserver;
    if (!node || typeof Observer === 'undefined') return;
    const observer = new Observer(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ownerWindow, measure]);
  const cell = (text: string) => {
    const period = ISO_PERIOD.exec(text);
    if (period) return <><span className="research-dataset-day">{period[1]}/</span><wbr /><span className="research-dataset-day">{period[2]}</span></>;
    const parts = breakableCellText(text);
    return parts.length === 1 && typeof parts[0] === 'string' ? text : parts.map((part, index) => <Fragment key={index}>{typeof part === 'string' ? part : <wbr />}</Fragment>);
  };
  // Each side with more to scroll to fades out; the top never fades, because the column headings stay there.
  const across = `linear-gradient(to right, ${edges.left ? 'transparent 0, #000 32px' : '#000 0'}, ${edges.right ? '#000 calc(100% - 32px), transparent 100%' : '#000 100%'})`;
  const down = `linear-gradient(to bottom, #000 0, ${edges.bottom ? '#000 calc(100% - 28px), transparent 100%' : '#000 100%'})`;
  const mask = edges.left || edges.right || edges.bottom ? { maskImage: `${across}, ${down}`, maskComposite: 'intersect' } : undefined;
  return <div className="research-dataset-table" data-fade-left={edges.left || undefined} data-fade-right={edges.right || undefined} data-fade-bottom={edges.bottom || undefined}>
    <div className="research-dataset-table-scroll" ref={scroller} onScroll={measure} tabIndex={0} aria-label={`${title}, table`} style={mask}><table>
      <caption className="research-dataset-hidden">{title}</caption>
      <thead><tr>{columns.map((column, index) => <th key={column.id} scope="col" className={column.type === 'number' ? 'is-number' : undefined}>{headings[index]}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}>{columns.map(column => {
        const text = datasetCellText(row.values[column.id]);
        const time = column.type === 'date' || column.type === 'datetime' || ISO_DAY.test(text);
        return <td key={column.id} className={column.type === 'number' ? 'is-number' : time ? 'is-time' : undefined}>{cell(text)}</td>;
      })}</tr>)}</tbody>
    </table></div>
  </div>;
}
