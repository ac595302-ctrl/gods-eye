import { createHash } from 'node:crypto';
import { listZipEntries, readZipEntry, type ZipEntryInfo } from '../../../features/world-map/server/datasets/zipEntries';
import { createZipStream } from '../../export/server/zipStream';
import { readCsv, writeCsv, type CsvDelimiter } from '../shared/files/csv';
import { ODS_MEDIA_TYPE, ODS_TEMPLATE_MEDIA_TYPE } from '../shared/files/odf';
import { readOds } from '../shared/files/odsRead';
import { writeOds } from '../shared/files/odsWrite';
import { readXlsx, SheetFileError, type PackageSource } from '../shared/files/xlsxRead';
import { writeXlsx } from '../shared/files/xlsxWrite';
import { outsideAsText } from '../shared/outsideFormulas';
import type { FidelityNote, SheetDocument } from '../shared/sheetDocument';
import type { Workbook } from '../shared/workbook';

/** Opening and saving Sheet files in the server (F-407 C1b): the package is unzipped here with limits (each part's size
 * and checksum checked, no part name ever used as a path), translated by our own readers and writers, and zipped with
 * compression. The original bytes stay with the caller, which keeps them in Unified Memory beside the document. */

export const SHEET_FILE_LIMITS = { bytes: 200 * 1024 * 1024, entries: 4_000, entryBytes: 256 * 1024 * 1024 } as const;
export type SheetFileFormat = 'xlsx' | 'ods' | 'csv';

/** The parts of a zip package, read only when asked for. */
export function zipPackage(bytes: Buffer): PackageSource {
  if (bytes.length > SHEET_FILE_LIMITS.bytes) throw new SheetFileError(`The file is larger than ${SHEET_FILE_LIMITS.bytes / 1024 / 1024} MB.`);
  let entries: ZipEntryInfo[];
  try { entries = listZipEntries(bytes, { entries: SHEET_FILE_LIMITS.entries, entryBytes: SHEET_FILE_LIMITS.entryBytes }); }
  catch (problem) { throw new SheetFileError(`The file is not a readable package: ${(problem as Error).message}`); }
  const byName = new Map(entries.map(entry => [entry.name, entry]));
  return {
    names: entries.map(entry => entry.name),
    read(name) { const entry = byName.get(name); return entry ? readZipEntry(bytes, entry) : undefined; },
  };
}

/** The kind of a file from its first bytes and name. */
export function sheetFileFormat(bytes: Buffer, name: string): SheetFileFormat | null {
  const zip = bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (zip && /\.(xlsx|xlsm|xltx|xltm)$/i.test(name)) return 'xlsx';
  if (zip && /\.(ods|ots)$/i.test(name)) return 'ods';
  if (zip) {
    try {
      const pkg = zipPackage(bytes);
      if (pkg.names.some(entry => /^xl\/workbook\.xml$/i.test(entry))) return 'xlsx';
      // An OpenDocument package names its kind in its first entry, "mimetype".
      const mimetype = pkg.read('mimetype');
      const kind = mimetype ? new TextDecoder().decode(mimetype).trim() : '';
      if (kind === ODS_MEDIA_TYPE || kind === ODS_TEMPLATE_MEDIA_TYPE) return 'ods';
    } catch { return null; }
    return null;
  }
  if (/\.(csv|tsv|txt)$/i.test(name)) return 'csv';
  return null;
}

/** Opens a file as our document, with its fidelity table and the original's checksum. */
export function openSheetFile(bytes: Buffer, name: string, id: string): SheetDocument {
  const format = sheetFileFormat(bytes, name);
  if (!format) throw new SheetFileError('This file is not a workbook this app opens yet (xlsx, xlsm, ods and csv open now).');
  const doc = format === 'xlsx' ? readXlsx(zipPackage(bytes), { id, name }) : format === 'ods' ? readOds(zipPackage(bytes), { id, name }) : readCsv(bytes, { id, name, ...(/\.tsv$/i.test(name) ? { delimiter: '\t' as const } : {}) });
  doc.source = { ...doc.source!, sha256: createHash('sha256').update(bytes).digest('hex') };
  return doc;
}

/** What is said when a formula that asks outside went into the file as text. */
const asText = (said: string | null): FidelityNote[] => (said ? [{ part: 'Formulas that ask outside', status: 'not-kept', detail: said }] : []);

/** Saves a document as an .xlsx file: its bytes and what the file kept. */
export async function saveXlsxFile(doc: SheetDocument, options: { workbook?: Workbook; now?: Date } = {}): Promise<{ bytes: Buffer; fidelity: FidelityNote[] }> {
  const out = outsideAsText(doc), { parts, fidelity } = writeXlsx(out.doc, out.said ? { ...options, workbook: undefined } : options);
  const chunks: Buffer[] = [];
  const zip = createZipStream({ async write(chunk) { chunks.push(chunk); } }, { modified: options.now });
  for (const [name, text] of parts) await zip.add(name, [text]);
  await zip.finish();
  return { bytes: Buffer.concat(chunks), fidelity: [...asText(out.said), ...fidelity] };
}

/** Saves a document as an .ods file: "mimetype" first and uncompressed (as the format asks), the other parts compressed. */
export async function saveOdsFile(doc: SheetDocument, options: { workbook?: Workbook; now?: Date } = {}): Promise<{ bytes: Buffer; fidelity: FidelityNote[] }> {
  const out = outsideAsText(doc), { parts, fidelity } = writeOds(out.doc, out.said ? { ...options, workbook: undefined } : options);
  const chunks: Buffer[] = [];
  const zip = createZipStream({ async write(chunk) { chunks.push(chunk); } }, { modified: options.now });
  for (const [name, text] of parts) {
    if (name === 'mimetype') await zip.addStored(name, text);
    else await zip.add(name, [text]);
  }
  await zip.finish();
  return { bytes: Buffer.concat(chunks), fidelity: [...asText(out.said), ...fidelity] };
}

/** Saves one sheet of a document as a CSV file (UTF-8 with its mark): its bytes and what the file kept. */
export function saveCsvFile(doc: SheetDocument, options: { sheet?: number; delimiter?: CsvDelimiter; workbook?: Workbook } = {}): { bytes: Buffer; fidelity: FidelityNote[] } {
  const { text, fidelity } = writeCsv(doc, options);
  return { bytes: Buffer.from(text, 'utf8'), fidelity };
}
