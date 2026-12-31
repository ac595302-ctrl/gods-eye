import { useMemo } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { AlcoScreenerCandidate, Quote } from '../lib/api';
import { NUMBER_FIELD_IDS, screenNumbers, type Screen } from '../../shared/screenRules';
import { SCREEN_COLUMNS, columnText, type ColumnId } from '../../shared/screenTable';
import { formatQuoteMove, QUOTE_MOVE_TONE_CLASS } from '../lib/quoteStatus';
import { priceText } from '../lib/marketNumbers';
import AssetIdentity from './AssetIdentity';

/** The numbers that a row was tested on; a screen saved by an earlier version holds the fields, not the numbers. */
export const rowNumbers = (row: AlcoScreenerCandidate) => row.numbers || screenNumbers(row);
const sortable = (id: ColumnId) => id === 'score' || (NUMBER_FIELD_IDS as string[]).includes(id);

/** A place in a range: the track is the lowest to the highest price of the year, the mark is now. */
export function RangeBar({ percent, label }: { percent: number | undefined; label: string }) {
  if (percent === undefined) return <>—</>;
  return <span className="desk-range" role="img" aria-label={`${label}: ${percent.toFixed(0)}%`} title={`${percent.toFixed(0)}% of the way from the lowest to the highest price of the year`}><i style={{ left: `${Math.min(100, Math.max(0, percent))}%` }} /></span>;
}

/** The matches in words and numbers. A head sorts, a row opens the company, the last box chooses a row. In a narrow view
 * each company takes two lines with named values, so nothing is cut and nothing needs a sideways scroll. */
export function ScreenTable({ rows, columns, screen, quotes, selected, onSort, onOpen, onSelect, onSelectAll }: {
  rows: AlcoScreenerCandidate[]; columns: ColumnId[]; screen: Screen; quotes: Record<string, Quote>; selected: ReadonlySet<string>;
  onSort(id: ColumnId): void; onOpen(symbol: string): void; onSelect(symbol: string): void; onSelectAll(all: boolean): void;
}) {
  const numbers = useMemo(() => new Map(rows.map((row) => [row.symbol, rowNumbers(row)])), [rows]), all = rows.length > 0 && rows.every((row) => selected.has(row.symbol));
  const cell = (row: AlcoScreenerCandidate, id: ColumnId) => {
    // A shown price and its move are the latest trade; the rules were tested on the source's own list.
    const live = quotes[row.symbol], values = numbers.get(row.symbol)!;
    if (id === 'price') return <span title={live ? `${live.source || 'Latest trade'}${live.session && live.session !== 'regular' ? ` · ${live.session}` : ''}` : 'The latest trade is not read yet'}>{live ? priceText(live.c) : '—'}</span>;
    if (id === 'change') { const move = formatQuoteMove(live?.dp, { signed: true, digits: 2 }); return <span className={QUOTE_MOVE_TONE_CLASS[move.tone]}>{move.label}</span>; }
    if (id === 'range') return <RangeBar percent={values.range} label="Place between the lowest and the highest price of the year" />;
    if (id === 'analystRating') return <>{columnText(id, values[id])}{row.analystLabel && values[id] !== undefined && <small>{row.analystLabel}</small>}</>;
    if (id === 'sector' || id === 'industry' || id === 'exchange') return row[id] || '—';
    return columnText(id, id === 'score' ? row.score : values[id]);
  };
  return <div className="desk-table-scroll"><table className="desk-table" data-many={columns.length > 6 || undefined}>
    <thead><tr><th scope="col">Company</th>
      {columns.map((id) => { const spec = SCREEN_COLUMNS[id], on = screen.sortBy === id; return <th scope="col" key={id} data-text={spec.text} title={spec.help} aria-sort={on ? screen.sortDir === 'asc' ? 'ascending' : 'descending' : undefined}>
        {sortable(id) ? <button type="button" aria-label={`Sort by ${spec.label}`} onClick={() => onSort(id)}>{spec.head}{on && (screen.sortDir === 'asc' ? <ArrowUp size={12} strokeWidth={1.5} aria-hidden="true" /> : <ArrowDown size={12} strokeWidth={1.5} aria-hidden="true" />)}</button> : spec.head}</th>; })}
      <th scope="col"><input type="checkbox" aria-label="Choose every company" checked={all} onChange={(event) => onSelectAll(event.target.checked)} /></th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.symbol} data-on={selected.has(row.symbol) || undefined} onClick={() => onOpen(row.symbol)}>
      <th scope="row"><button type="button" aria-label={`Open ${row.symbol}`} onClick={(event) => { event.stopPropagation(); onOpen(row.symbol); }}><AssetIdentity symbol={row.symbol} /><span><strong>{row.symbol}</strong><small>{row.name}</small></span></button></th>
      {columns.map((id) => <td key={id} data-label={SCREEN_COLUMNS[id].head} data-text={SCREEN_COLUMNS[id].text} data-column={id}>{cell(row, id)}</td>)}
      <td className="desk-table-pick" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`Select ${row.symbol}`} checked={selected.has(row.symbol)} onChange={() => onSelect(row.symbol)} /></td>
    </tr>)}</tbody>
  </table></div>;
}
