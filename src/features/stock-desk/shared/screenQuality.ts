/** Missing data sorts last in either direction. Numeric order never depends on the metric's name. */
export function compareScreenMetrics(left: number | undefined, right: number | undefined, direction = 'desc', leftSymbol = '', rightSymbol = '') {
  const a = Number.isFinite(left), b = Number.isFinite(right);
  if (a !== b) return a ? -1 : 1;
  const difference = a && b ? (left! - right!) * (direction === 'asc' ? 1 : -1) : 0;
  return difference || leftSymbol.localeCompare(rightSymbol);
}
