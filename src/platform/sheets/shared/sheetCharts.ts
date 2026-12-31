import { formatValue } from './format';
import { isError, type Scalar } from './formula/values';
import { cellAddress, parseArea, type SheetData, type SheetDocument } from './sheetDocument';

/**
 * A chart on a sheet (F-407, AI Assist reads and changes them): it draws a block of cells. The block's first row names
 * the series when it holds text; its first column gives the labels along the bottom when it holds text or dates. Each
 * other column is one series, up to six. Hidden rows and columns are left out, as both desktop suites do by default.
 * The chart keeps only where its cells are, never their values, so it follows every edit.
 */

export type SheetChart = NonNullable<SheetData['charts']>[number];
export const SHEET_CHART_LIMITS = { rows: 500, series: 6, charts: 24 } as const;
/** A new chart's size at 100 % zoom, and the sizes a person may give it. */
export const SHEET_CHART_SIZE = { width: 480, height: 320, minWidth: 300, minHeight: 220, maxWidth: 1600, maxHeight: 1200 } as const;

/** What a chart reads: a cell's value and number format, from a recalculated workbook or the open Sheet's engine. */
export type ChartCells = { get(sheet: string, row: number, column: number): { value: Scalar; format?: string } };

/** A new chart: beside the cells it draws (one empty column after them) unless a cell is named. */
export function newSheetChart(sheet: string, title: string, kind: SheetChart['kind'], source: string, anchor?: { row: number; column: number } | null): SheetChart {
  const area = sheetChartSource(source, sheet)?.area;
  return {
    id: `chart-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    title, kind, source,
    anchor: anchor ?? (area ? { row: area.top, column: area.right + 2 } : { row: 0, column: 0 }),
    size: { width: SHEET_CHART_SIZE.width, height: SHEET_CHART_SIZE.height },
  };
}

export type SheetChartData = {
  /** The label of the first column, when it names one. */
  xName: string;
  categories: string[];
  series: Array<{ name: string; values: Array<number | null> }>;
  /** Series and rows past the limits; rows left out because they are hidden or kept from a reader. */
  hiddenSeries: number;
  moreRows: number;
  skippedRows: number;
  problems: string[];
};

/** "Sales!A1:C9", "'Port calls'!A1:C9" or "A1:C9" (on `fallback`). */
export function sheetChartSource(source: string, fallback: string): { sheet: string; area: { top: number; left: number; bottom: number; right: number } } | null {
  const match = /^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?([A-Za-z]{1,3}\d{1,7}(?::[A-Za-z]{1,3}\d{1,7})?)$/.exec(source.trim());
  if (!match) return null;
  const area = parseArea(match[3].toUpperCase());
  if (!area) return null;
  return { sheet: match[1] ? match[1].replace(/''/g, "'") : match[2] ?? fallback, area };
}

export function sheetChartSourceText(sheet: string, area: { top: number; left: number; bottom: number; right: number }): string {
  const name = /^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
  return `${name}!${cellAddress(area.top, area.left)}:${cellAddress(area.bottom, area.right)}`;
}

function shown(value: Scalar, format: string | undefined): string {
  if (value === null || value === undefined) return '';
  if (isError(value)) return value.code;
  if (typeof value === 'number' && format) return formatValue(value, format).text;
  return String(value);
}

/** The values a chart draws, read from a recalculated workbook. `skip` leaves out cells a reader may not see. */
export function sheetChartData(workbook: ChartCells, doc: SheetDocument, chart: SheetChart, onSheet: string, skip?: (sheet: string, row: number, column: number) => boolean): SheetChartData {
  const empty: SheetChartData = { xName: '', categories: [], series: [], hiddenSeries: 0, moreRows: 0, skippedRows: 0, problems: [] };
  const source = sheetChartSource(chart.source, onSheet);
  if (!source) return { ...empty, problems: [`The chart's cells (${chart.source}) are not a block of cells.`] };
  const sheet = doc.sheets.find(item => item.name === source.sheet);
  if (!sheet) return { ...empty, problems: [`The sheet "${source.sheet}" the chart draws from is not in this workbook.`] };
  const hiddenRow = (row: number) => Boolean(sheet.rows?.[String(row)]?.hidden);
  const hiddenColumn = (column: number) => Boolean(sheet.columns?.[String(column)]?.hidden);
  const { top, left, bottom, right } = source.area;
  const columns: number[] = [];
  for (let column = left; column <= right && columns.length < 64; column++) if (!hiddenColumn(column)) columns.push(column);
  if (!columns.length) return { ...empty, problems: ['Every column the chart draws from is hidden.'] };
  const read = (row: number, column: number) => { const view = workbook.get(sheet.name, row, column); return { value: view.value, format: view.format }; };
  const isText = (value: Scalar) => typeof value === 'string' && value.trim() !== '';
  // A names row: text over a column whose next row holds a number.
  const header = columns.some(column => isText(read(top, column).value)) && top < bottom;
  // A labels column: text or a date format in the first data rows.
  const firstData = header ? top + 1 : top;
  let labels = columns.length > 1;
  if (labels) {
    let seen = 0, textual = 0;
    for (let row = firstData; row <= bottom && seen < 8; row++) {
      const { value, format } = read(row, columns[0]);
      if (value === null || value === '') continue;
      seen++;
      if (isText(value) || (typeof value === 'number' && format && /[dmyhs]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]/g, '')))) textual++;
    }
    labels = seen > 0 && textual === seen;
  }
  const valueColumns = labels ? columns.slice(1) : columns;
  const kept = valueColumns.slice(0, SHEET_CHART_LIMITS.series);
  const data: SheetChartData = {
    ...empty,
    xName: labels && header ? shown(read(top, columns[0]).value, undefined) : '',
    series: kept.map((column, index) => ({ name: header ? shown(read(top, column).value, undefined) || `Series ${index + 1}` : `Series ${index + 1}`, values: [] })),
    hiddenSeries: valueColumns.length - kept.length,
  };
  for (let row = firstData; row <= bottom; row++) {
    if (hiddenRow(row)) continue;
    if (skip && columns.some(column => skip(sheet.name, row, column))) { data.skippedRows++; continue; }
    if (data.categories.length >= SHEET_CHART_LIMITS.rows) { data.moreRows++; continue; }
    const values = kept.map(column => { const { value } = read(row, column); return typeof value === 'number' && Number.isFinite(value) ? value : null; });
    const label = labels ? (() => { const { value, format } = read(row, columns[0]); return shown(value, format); })() : String(row - firstData + 1);
    if (!label && values.every(value => value === null)) continue;
    data.categories.push(label);
    values.forEach((value, index) => data.series[index].values.push(value));
  }
  if (!data.series.length) data.problems.push('The chart needs a column of numbers.');
  else if (data.series.every(item => item.values.every(value => value === null))) data.problems.push('The chart\'s cells hold no numbers yet.');
  return data;
}
