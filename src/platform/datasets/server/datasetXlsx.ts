import { createZipStream, type ZipSink } from '../../export/server/zipStream';
import { XLSX_STYLE, xlsxCell, xlsxPackageParts, xlsxRow, xlsxSheetHead, xlsxSheetName, xlsxSheetTail, xlsxWidth, type XlsxColumn, type XlsxValue } from '../../export/ooxml/xlsx';
import { columnMeaningLabel, DATASET_LIMITS } from '../shared/datasetVocabulary';
import type { DatasetColumn, DatasetRevision, LiveDataset } from '../shared/datasetContract';
import type { LiveDatasetStore } from './datasetStore';

/** One accepted version of a live dataset as an Excel file (F-407 A5): a "Rows" sheet with the version's rows (numbers,
 * dates and true/false as real values, the header kept in view and filtered) and an "About" sheet that says what the
 * file is a copy of: the dataset, the version and when it was accepted, the source and original file, the key, the checks
 * and every column's type, meaning and unit. The rows are read slice by slice and written as they are read, compressed;
 * a 250,000-row version never sits in memory whole. Reading only: nothing in the dataset changes. */
const SLICE_ROWS = 2_000;
const failure = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

/** The columns the version's own file had (its profile), in the dataset's order; a column added later is left out. */
export function revisionColumns(dataset: Pick<LiveDataset, 'columns'>, record: Pick<DatasetRevision, 'revision' | 'profile'>): DatasetColumn[] {
  if (record.profile && Object.keys(record.profile).length) return dataset.columns.filter(column => record.profile![column.id] !== undefined);
  return dataset.columns.filter(column => column.missingSince === undefined || column.missingSince > record.revision);
}

const sourceText = (dataset: LiveDataset) => dataset.source.kind === 'file' ? `A watched file: ${dataset.source.path.split(/[\\/]/).pop()}`
  : dataset.source.kind === 'url' ? (() => { try { return `A web address on ${new URL(dataset.source.url).host}, read every ${dataset.source.everyMinutes} minutes`; } catch { return 'A web address'; } })()
  : dataset.source.kind === 'filings' ? `SEC EDGAR company facts for ${dataset.source.name} (CIK ${dataset.source.cik}), read every ${Math.round(dataset.source.everyMinutes / 60)} hours`
  : 'Uploaded files';
const typeText: Record<DatasetColumn['type'], string> = { number: 'Number', text: 'Text', boolean: 'True or false', date: 'Date', datetime: 'Date and time (UTC)' };

/** The file name a download offers: the dataset's name and version, with characters file systems refuse replaced. */
export const datasetXlsxName = (dataset: Pick<LiveDataset, 'name'>, revision: number) =>
  `${dataset.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Dataset'} - version ${revision}.xlsx`;

export async function writeDatasetXlsx(store: LiveDatasetStore, datasetId: string, revision: number, sink: ZipSink,
  options: { signal?: AbortSignal; now?: Date; pause?: () => Promise<void> } = {}): Promise<{ rows: number; bytes: number }> {
  const dataset = store.get(datasetId);
  const record = store.revision(datasetId, revision);
  if (!record || record.status !== 'accepted') throw failure('That version has no accepted rows.', 404);
  const columns = revisionColumns(dataset, record);
  const pause = options.pause ?? (() => new Promise<void>(resolve => setImmediate(resolve)));
  const now = options.now ?? new Date();
  const check = () => { if (options.signal?.aborted) throw failure('The download was closed.', 499); };

  // The first slice is read before anything is written: a version whose rows are no longer kept fails as a normal answer.
  const first = store.rowSlice(datasetId, revision, 0, SLICE_ROWS);
  if (!first.rows.length && record.rows > 0) throw failure('The rows of that version are no longer kept (only the newest 30 versions and pinned ones are).', 410);
  const sheetColumns: XlsxColumn[] = columns.map(column => ({ name: column.name, kind: column.type,
    width: xlsxWidth(column.name, first.rows.slice(0, 500).map(row => row.values[column.id] as XlsxValue), column.type) }));
  const sheets = [{ name: xlsxSheetName('Rows') }, { name: xlsxSheetName('About', new Set(['Rows'])) }];
  const zip = createZipStream(sink, { modified: now });
  const parts = new Map<string, string>();
  let written = 0;

  const rowsSheet = async function* () {
    yield xlsxSheetHead(sheetColumns, { frozenHeader: true });
    yield xlsxRow(1, sheetColumns.map(column => column.name), sheetColumns.map(() => ({ name: '', kind: 'text' as const })), XLSX_STYLE.header);
    let slice = first;
    for (;;) {
      let chunk = '';
      for (const row of slice.rows) chunk += xlsxRow(++written + 1, columns.map(column => row.values[column.id] as XlsxValue), sheetColumns);
      if (chunk) yield chunk;
      if (slice.last === null) break;
      check();
      await pause();
      slice = store.rowSlice(datasetId, revision, slice.last, SLICE_ROWS);
    }
    yield xlsxSheetTail(sheetColumns.length, written + 1, { filter: true });
  };

  // [Content_Types].xml first, as Office writes it; the workbook part names the filter range, so it follows the rows.
  const finalParts = () => xlsxPackageParts([{ name: sheets[0].name, filter: { columns: sheetColumns.length, lastRow: written + 1 } }, { name: sheets[1].name }],
    { title: `${dataset.name}, version ${revision}`, created: now, description: `A copy of version ${revision} of the live dataset “${dataset.name}”, written by God's Eye.` });
  for (const [name, xml] of finalParts()) parts.set(name, xml);
  await zip.add('[Content_Types].xml', [parts.get('[Content_Types].xml')!]);
  await zip.add('xl/worksheets/sheet1.xml', rowsSheet());
  check();
  await zip.add('xl/worksheets/sheet2.xml', [aboutSheet(dataset, record, columns, written, now)]);
  for (const [name, xml] of finalParts()) if (name !== '[Content_Types].xml') await zip.add(name, [xml]);
  await zip.finish();
  return { rows: written, bytes: zip.bytes };
}

/** What the file is a copy of, for a reader who has only the file. */
function aboutSheet(dataset: LiveDataset, record: DatasetRevision, columns: DatasetColumn[], rows: number, now: Date): string {
  // One set of widths serves both parts: the label and its text above, the column table below.
  const table: XlsxColumn[] = [{ name: 'Column', kind: 'text', width: 26 }, { name: 'Type', kind: 'text', width: 60 }, { name: 'Meaning', kind: 'text', width: 28 }, { name: 'Unit', kind: 'text', width: 12 }, { name: 'Header in the original', kind: 'text', width: 30 }];
  const checks = record.checks.length ? ['pass', 'warn', 'fail'].map(result => [result, record.checks.filter(item => item.result === result).length] as const).filter(([, count]) => count)
    .map(([result, count]) => `${count} ${result === 'pass' ? 'passed' : result === 'warn' ? 'warned' : 'failed'}`).join(', ') : 'No checks were set';
  const keyNames = dataset.key.map(id => dataset.columns.find(column => column.id === id)?.name).filter(Boolean).join(', ');
  const lines: Array<[string, string]> = [
    ['Dataset', dataset.name],
    ...(dataset.description ? [['Description', dataset.description] as [string, string]] : []),
    ['Version', `${record.revision}, accepted ${(record.decidedAt ?? record.receivedAt).slice(0, 16).replace('T', ' ')} UTC`],
    ['Source', sourceText(dataset)],
    ['Original file', `${record.originalName}${record.sheet ? `, sheet “${record.sheet}”` : ''}, observed ${record.observedAt.slice(0, 16).replace('T', ' ')} UTC`],
    ['Rows', String(rows)],
    ['Each row is identified by', keyNames || 'Its position'],
    ['Checks', checks],
    ...record.notes.slice(0, 10).map((note, index) => [index ? '' : 'Reader notes', note] as [string, string]),
    ['Dates and times', 'Dates are calendar dates. Times are written in UTC.'],
    ['This file', `Written by God's Eye on ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC. It is a copy: the live dataset keeps its versions, this file does not change.`],
  ];
  let xml = xlsxSheetHead(table, { frozenHeader: false });
  let at = 0;
  for (const [label, value] of lines) { at++; xml += `<row r="${at}">${xlsxCell(`A${at}`, label, 'text', XLSX_STYLE.header)}${xlsxCell(`B${at}`, value, 'text', XLSX_STYLE.wrap)}</row>`; }
  at++;
  xml += xlsxRow(++at, table.map(column => column.name), table, XLSX_STYLE.header);
  for (const column of columns.slice(0, DATASET_LIMITS.columns)) {
    xml += xlsxRow(++at, [column.name, typeText[column.type], `${columnMeaningLabel(column)}${column.confirmed ? '' : ' (suggested, not confirmed)'}`, column.unit ?? '', column.sourceHeader], table, XLSX_STYLE.wrap);
  }
  return xml + xlsxSheetTail(table.length, at);
}
