import { createHash } from 'node:crypto';
import { listZipEntries, readZipEntry, type ZipEntryInfo } from '../../../features/world-map/server/datasets/zipEntries';
import { createZipStream } from '../../export/server/zipStream';
import type { PackageSource } from '../../sheets/shared/files/xlsxRead';
import { checkDeckDocument, type DeckDocument, type DeckFidelityNote } from '../shared/deckModel';
import { ODP_MEDIA_TYPE, readOdp, writeOdp } from '../shared/files/odpTranslator';
import { readPptx, writePptx } from '../shared/files/pptxTranslator';

/** Server-side safe ZIP open & save for Report Studio Decks (.pptx, .odp) — F-407 C3. */

export const DECK_FILE_LIMITS = { bytes: 100 * 1024 * 1024, entries: 5_000, entryBytes: 64 * 1024 * 1024 } as const;
export type DeckFileFormat = 'pptx' | 'odp';

export class DeckFileError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'DeckFileError';
  }
}

export function deckZipPackage(bytes: Buffer): PackageSource {
  if (bytes.length > DECK_FILE_LIMITS.bytes) throw new DeckFileError(`The file is larger than ${DECK_FILE_LIMITS.bytes / 1024 / 1024} MB.`);
  let entries: ZipEntryInfo[];
  try {
    entries = listZipEntries(bytes, { entries: DECK_FILE_LIMITS.entries, entryBytes: DECK_FILE_LIMITS.entryBytes });
  } catch (problem) {
    throw new DeckFileError(`The file is not a readable package: ${(problem as Error).message}`);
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

export function deckFileFormat(bytes: Buffer, name: string): DeckFileFormat | null {
  const isZip = bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (!isZip) return null;
  if (/\.pptx$/i.test(name)) return 'pptx';
  if (/\.odp$/i.test(name)) return 'odp';
  try {
    const pkg = deckZipPackage(bytes);
    if (pkg.names.some(entry => /^ppt\/presentation\.xml$/i.test(entry))) return 'pptx';
    const mime = pkg.read('mimetype');
    if (mime && new TextDecoder().decode(mime).trim() === ODP_MEDIA_TYPE) return 'odp';
  } catch {
    return null;
  }
  return null;
}

export function openDeckFile(bytes: Buffer, name: string, id: string): DeckDocument {
  const format = deckFileFormat(bytes, name);
  if (!format) throw new DeckFileError('This file is not a supported presentation (.pptx and .odp are supported).');
  const pkg = deckZipPackage(bytes);
  const deck = format === 'pptx' ? readPptx(pkg, { id, name }) : readOdp(pkg, { id, name });
  deck.source = { ...deck.source!, sha256: createHash('sha256').update(bytes).digest('hex') };
  return deck;
}

export async function savePptxFile(deck: DeckDocument, options: { now?: Date } = {}): Promise<{ bytes: Buffer; fidelity: DeckFidelityNote[] }> {
  const checked = checkDeckDocument(deck);
  const { parts, fidelity } = writePptx(checked, options);
  const chunks: Buffer[] = [];
  const zip = createZipStream({ async write(chunk) { chunks.push(chunk); } }, { modified: options.now });
  for (const [name, text] of parts) await zip.add(name, [text]);
  await zip.finish();
  return { bytes: Buffer.concat(chunks), fidelity };
}

export async function saveOdpFile(deck: DeckDocument, options: { now?: Date } = {}): Promise<{ bytes: Buffer; fidelity: DeckFidelityNote[] }> {
  const checked = checkDeckDocument(deck);
  const { parts, fidelity } = writeOdp(checked, options);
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
