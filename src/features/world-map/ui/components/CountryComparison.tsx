import { useMemo } from 'react';
import { Search } from 'lucide-react';
import { outcomeColor } from '../../../../components/visual/dataVisuals';
import { measuredPointSymbol } from '../../runtime/mapPointStyles';
import type { LayerPoint, LayerTable } from '../../runtime/computedLayer';

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 4 });
const exact = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 16 });
const searchTerm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

// These are the observed endpoints of each populated symbol class. Count countries,
// never sum a rate. Searching the list leaves the rule, export and globe unchanged.
export function countryBands(points: readonly LayerPoint[]) {
  const bands = new Map<number, { count: number; low: number; high: number; tone: number }>();
  for (const point of points) {
    const symbol = measuredPointSymbol(point.tone);
    const band = bands.get(symbol) ?? { count: 0, low: point.value, high: point.value, tone: 0 };
    band.count++;
    band.low = Math.min(band.low, point.value);
    band.high = Math.max(band.high, point.value);
    band.tone += point.tone;
    bands.set(symbol, band);
  }
  return [...bands].sort(([a], [b]) => a - b);
}

export function CountryComparison({ table, points, query, onSearch, onPick }: {
  table: LayerTable; points: LayerPoint[]; query: string;
  onSearch(value: string): void; onPick(point: LayerPoint): void;
}) {
  const bands = useMemo(() => countryBands(points), [points]);
  const max = Math.max(1, ...bands.map(([, band]) => band.count));
  const term = searchTerm(query);
  const rows = term ? points.filter(p => searchTerm(p.label).includes(term) ||
    table.rows[p.row]?.[1]?.toLowerCase() === term) : points;
  const period = table.headers.indexOf('reference period');
  return <>
    {!!bands.length && <section className="country-value-key" aria-label="Countries by mapped value">
      <h4>Mapped values <span>Countries</span></h4>
      {bands.map(([symbol, { low, high, count, tone }]) => {
        const color = outcomeColor(tone / count);
        const size = 8 + 2 * (symbol - 6);
        const range = low === high ? exact.format(low) : exact.format(low) + ' – ' + exact.format(high);
        return <div key={symbol} title={range} aria-label={range + ', ' + count + (count === 1 ? ' country' : ' countries')}>
          <i style={{ width: size, height: size, background: color }}/>
          <span>{compact.format(low) === compact.format(high) ? range : compact.format(low) + ' – ' + compact.format(high)}</span>
          <span className="country-bar"><i style={{ width: 100 * count / max + '%', background: color }}/></span>
          <b>{count}</b>
        </div>;
      })}
    </section>}
    <label className="country-find"><Search size={15}/><input type="search" value={query} placeholder="Find a country or code"
      aria-label="Find a country or code" onChange={event => onSearch(event.target.value)}/></label>
    {term && <p role="status" className="computed-layer-note">{rows.length ? rows.length + ' of ' + points.length + ' in this list' : 'No matching countries in this list.'}</p>}
    <ol className="computed-layer-list country-list">{rows.map(point => {
      const year = table.rows[point.row]?.[period];
      return <li key={point.id}><button type="button" onClick={() => onPick(point)}>
        <i style={{ background: outcomeColor(point.tone) }}/>
        <span>{point.label}{year && <small> · {year}</small>}</span>
        <b>{exact.format(point.value)}</b>
      </button></li>;
    })}</ol>
  </>;
}
