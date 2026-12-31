import { csvField } from '../../shared/provenanceCsv';
import { splitRatio } from '../../shared/splits';

/** CSV of financial statements as filed, one row per value, with the provenance a reviewer needs: the filing (form,
 * accession, date, link), whether a later filing revised it, whether it was filed before a split, and how a derived
 * value was calculated (24 Nov 2026). SEC data is public domain, so export is allowed; the licence column says so. */
type Cell = { value: number; accession: string; form: string; filed: string; revised?: { first: number; firstFiled: string }; derived?: string; beforeSplit?: number } | null;
export type FinancialsExportInput = {
  symbol: string; cik: string; entityName: string; view: 'annual' | 'quarterly'; asOf: string; source: string;
  periods: Array<{ key: string; start?: string; end: string; basis: string }>;
  lines: Array<{ label: string; statement: string; unit: string; cells: Cell[] }>;
};
const COLUMNS = ['symbol', 'cik', 'entity', 'statement', 'line', 'unit', 'period_start', 'period_end', 'period_basis', 'value', 'form', 'accession', 'filed',
  'revised_from', 'revised_first_filed', 'filed_before_split', 'derived', 'filing_url', 'known_on', 'source', 'licence'] as const;
export function financialsCsv(input: FinancialsExportInput) {
  const rows = input.lines.flatMap((line) => line.cells.flatMap((cell, index) => {
    if (!cell) return [];
    const period = input.periods[index];
    return [[input.symbol, input.cik, input.entityName, line.statement, line.label, line.unit, period.start || '', period.end, period.basis === 'q4-derived' ? 'quarter (derived)' : period.basis,
      cell.value, cell.form, cell.accession, cell.filed, cell.revised?.first, cell.revised?.firstFiled, cell.beforeSplit ? splitRatio(cell.beforeSplit) : '', cell.derived || '',
      `https://www.sec.gov/Archives/edgar/data/${Number(input.cik)}/${cell.accession.replace(/-/g, '')}/`, input.asOf, input.source, 'public domain (SEC EDGAR)']];
  }));
  return [COLUMNS.join(','), ...rows.map((row) => row.map(csvField).join(','))].join('\r\n') + '\r\n';
}
export const financialsFileName = (input: Pick<FinancialsExportInput, 'symbol' | 'view' | 'asOf'>) => `${input.symbol}-financial-statements-${input.view}-known-${input.asOf}.csv`;
