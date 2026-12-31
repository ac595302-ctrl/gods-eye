export type SavedChart = { title: string; type: 'bar' | 'line' | 'pie'; data: { name: string; value: number }[] };

const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** The chart of a saved report: its own values, one colour, each value written next to its mark. A saved pie reads as
 * bars in order of size, with each part's share when every part is positive. */
export function SavedReportChart({ chart }: { chart: SavedChart }) {
  const points = chart.data.filter(point => Number.isFinite(point.value));
  if (!points.length) return <p className="saved-chart-empty">This chart has no values.</p>;
  if (chart.type === 'line' && points.length > 1) {
    const values = points.map(point => point.value), low = Math.min(...values), high = Math.max(...values), range = high - low || 1;
    const x = (index: number) => (index / (points.length - 1)) * 100, y = (value: number) => 38 - ((value - low) / range) * 36;
    return <figure className="saved-chart">
      <div className="saved-chart-plot">
        <span>{number(high)}</span><span>{number(low)}</span>
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`${chart.title}: from ${number(values[0])} at ${points[0].name} to ${number(values[values.length - 1])} at ${points[points.length - 1].name}, lowest ${number(low)}, highest ${number(high)}`}>
          <path className="saved-chart-grid" d="M0 2H100M0 38H100" vectorEffect="non-scaling-stroke"/>
          <path className="saved-chart-line" d={points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(2)} ${y(point.value).toFixed(2)}`).join('')} vectorEffect="non-scaling-stroke"/>
        </svg>
      </div>
      <figcaption><span>{points[0].name}</span><span>{points[points.length - 1].name}</span></figcaption>
    </figure>;
  }
  const parts = chart.type === 'pie' ? [...points].sort((a, b) => b.value - a.value) : points;
  const top = Math.max(0, ...parts.map(point => point.value)), bottom = Math.min(0, ...parts.map(point => point.value)), span = top - bottom || 1;
  const total = chart.type === 'pie' && bottom === 0 ? parts.reduce((sum, point) => sum + point.value, 0) : 0;
  return <ul className="saved-chart saved-chart-bars" aria-label={chart.title}>
    {parts.map((point, index) => <li key={`${point.name}-${index}`}>
      <span>{point.name}</span>
      <i aria-hidden="true"><b style={{ left: `${((Math.min(0, point.value) - bottom) / span) * 100}%`, width: `${(Math.abs(point.value) / span) * 100}%` }}/></i>
      <strong>{number(point.value)}{total > 0 && <small>{Math.round((point.value / total) * 100)}%</small>}</strong>
    </li>)}
  </ul>;
}
