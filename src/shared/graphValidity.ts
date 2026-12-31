import type { ValidityPrecision } from './memoryHierarchy';

interface GraphWindow {
  validFrom?: string | null;
  validFromPrecision?: ValidityPrecision;
  validTo?: string | null;
  validToPrecision?: ValidityPrecision;
}

function boundaryLabel(value: string, precision?: ValidityPrecision) {
  if (precision === 'year') return value.slice(0, 4);
  if (precision === 'month') return value.slice(0, 7);
  if (precision === 'unknown') return value + ' (precision unknown)';
  return value;
}

/** Graph windows include the start and exclude the end. A missing endpoint
 * must never appear on the wrong side of a range. */
export function graphValidity(edge: GraphWindow) {
  const parts: string[] = [];
  if (edge.validFrom) parts.push('From ' + boundaryLabel(edge.validFrom, edge.validFromPrecision));
  if (edge.validTo) parts.push('Before ' + boundaryLabel(edge.validTo, edge.validToPrecision));
  return parts.join(' · ') || 'Unspecified';
}
