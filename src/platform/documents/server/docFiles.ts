import { createHash } from 'node:crypto';
import { listZipEntries, readZipEntry, type ZipEntryInfo } from '../../../features/world-map/server/datasets/zipEntries';
import { createZipStream } from '../../export/server/zipStream';
import type { PackageSource } from '../../sheets/shared/files/xlsxRead';
import { checkStudioDocument, type DocFidelityNote, type StudioDocument } from '../shared/docModel';
import { readDocx, writeDocx } from '../shared/files/docxTranslator';
import { ODT_MEDIA_TYPE, readOdt, writeOdt } from '../shared/files/odtTranslator';

/** Server-side safe ZIP open & save for Report Studio Documents (.docx, .odt) — F-407 C2. */

export const DOC_FILE_LIMITS = { bytes: 80 * 1024 * 1024, entries: 4_000, entryBytes: 64 * 1024 * 1024 } as const;
export type DocFileFormat = 'docx' | 'odt';

export class DocFileError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'DocFileError';
  }
}

export function docZipPackage(bytes: Buffer): PackageSource {
  if (bytes.length > DOC_FILE_LIMITS.bytes) throw new DocFileError(`The file is larger than ${DOC_FILE_LIMITS.bytes / 1024 / 1024} MB.`);
  let entries: ZipEntryInfo[];
  try {
    entries = listZipEntries(bytes, { entries: DOC_FILE_LIMITS.entries, entryBytes: DOC_FILE_LIMITS.entryBytes });
  } catch (problem) {
    throw new DocFileError(`The file is not a readable package: ${(problem as Error).message}`);
  }
  const byName = new Map(entries.map(entry => [entry.name, entry]));
  return {
    names: entries.map(entry => entry.name),
    read(name) {
      const entry = byName.get(name);
      return entry ? readZipEntry(bytes, entry) : undefined;
    },
  };
}

export function docFileFormat(bytes: Buffer, name: string): DocFileFormat | null {
  const isZip = bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (!isZip) return null;
  if (/\.docx$/i.test(name)) return 'docx';
  if (/\.odt$/i.test(name)) return 'odt';
  try {
    const pkg = docZipPackage(bytes);
    if (pkg.names.some(entry => /^word\/document\.xml$/i.test(entry))) return 'docx';
    const mime = pkg.read('mimetype');
    if (mime && new TextDecoder().decode(mime).trim() === ODT_MEDIA_TYPE) return 'odt';
  } catch {
    return null;
  }
  return null;
}

export function openDocFile(bytes: Buffer, name: string, id: string): StudioDocument {
  const format = docFileFormat(bytes, name);
  if (!format) throw new DocFileError('This file is not a supported document (.docx and .odt are supported).');
  const pkg = docZipPackage(bytes);
  const doc = format === 'docx' ? readDocx(pkg, { id, name }) : readOdt(pkg, { id, name });
  doc.source = { ...doc.source!, sha256: createHash('sha256').update(bytes).digest('hex') };
  return doc;
}

export async function saveDocxFile(doc: StudioDocument, options: { now?: Date } = {}): Promise<{ bytes: Buffer; fidelity: DocFidelityNote[] }> {
  const checked = checkStudioDocument(doc);
  const { parts, fidelity } = writeDocx(checked, options);
  const chunks: Buffer[] = [];
  const zip = createZipStream({ async write(chunk) { chunks.push(chunk); } }, { modified: options.now });
  for (const [name, text] of parts) await zip.add(name, [text]);
  await zip.finish();
  return { bytes: Buffer.concat(chunks), fidelity };
}

export async function saveOdtFile(doc: StudioDocument, options: { now?: Date } = {}): Promise<{ bytes: Buffer; fidelity: DocFidelityNote[] }> {
  const checked = checkStudioDocument(doc);
  const { parts, fidelity } = writeOdt(checked, options);
  const chunks: Buffer[] = [];
  const zip = createZipStream({ async write(chunk) { chunks.push(chunk); } }, { modified: options.now });
  const mime = parts.get('mimetype');
  if (mime) await zip.addStored('mimetype', mime);
  for (const [name, text] of parts) {
    if (name !== 'mimetype') await zip.add(name, [text]);
  }
  await zip.finish();
  return { bytes: Buffer.concat(chunks), fidelity };
}
