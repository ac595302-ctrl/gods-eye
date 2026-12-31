import { requireIndependentWorkbook } from '../shared/sheetGraphReference';
import type {NativeGraphFormat} from '../../../shared/desktopGraphExport';
import { parentPort } from 'node:worker_threads';
import type { SaveLoss } from '../../studio/originals/shared/packageParts';
import { checkSheetDocument } from '../shared/sheetDocument';
import { SheetFileError } from '../shared/files/xlsxRead';
import { openSheetFile, saveCsvFile, saveOdsFile, saveXlsxFile, type SheetFileFormat } from './sheetFiles';
import { openDocFile, saveDocxFile, saveOdtFile, type DocFileFormat } from '../../documents/server/docFiles';
import { checkStudioDocument } from '../../documents/shared/docModel';
import { openDeckFile, saveOdpFile, savePptxFile, type DeckFileFormat } from '../../decks/server/deckFiles';
import { checkDeckDocument } from '../../decks/shared/deckModel';
import { checkOriginalDocument, openOriginal, patchOriginal, sha256Of } from '../../studio/originals/server/patchOriginal';
import { originalIds, type OriginalKind } from '../../studio/originals/shared/originalKinds';

/** The Report Studio file worker (F-407 C1c, C2, C3): opens a workbook, document or deck file as our document, or saves
 * our document as a file, in its own thread, so a large file never holds the server. It reads no database and writes
 * no file: bytes in, bytes out. The reply is already the response body (JSON or file bytes), so the server's thread
 * does no parsing either. */

export type SheetFileJob =
  | { operation: 'save-graph'; bytes: Uint8Array; format: NativeGraphFormat }
  | { operation: 'open'; bytes: Uint8Array; name: string; id: string }
  | { operation: 'save'; bytes: Uint8Array; format: SheetFileFormat; sheet?: number }
  | { operation: 'open-document'; bytes: Uint8Array; name: string; id: string }
  | { operation: 'open-deck'; bytes: Uint8Array; name: string; id: string }
  | { operation: 'save-document'; bytes: Uint8Array; format: DocFileFormat }
  | { operation: 'save-deck'; bytes: Uint8Array; format: DeckFileFormat }
  /** A file as our document, with the ids its parts had when it was last alike with the document. */
  | { operation: 'open-original'; bytes: Uint8Array; name: string; id: string; kind: OriginalKind; ids?: string[] }
  /** `bytes` is the document; `original` the file it is written back into. */
  | { operation: 'patch-original'; bytes: Uint8Array; original: Uint8Array; name: string; kind: OriginalKind; ids?: string[] };
export type SheetFileResult = { body: Uint8Array; fidelity?: unknown; title?: string; patched?: { changed: boolean; losses: SaveLoss[]; ids: string[]; sha256: string } };
export type SheetFileReply = SheetFileResult | { error: string; statusCode: number };

/** The document sent to be saved, checked; anything unreadable is the request's fault (400). */
function sentDocument<T>(bytes: Buffer, check: (value: unknown) => T, what: string): T {
  try { return check(JSON.parse(bytes.toString('utf8'))); }
  catch (problem) { throw Object.assign(new Error(problem instanceof SyntaxError ? `The ${what} sent to be saved is not readable.` : (problem as Error).message), { statusCode: 400 }); }
}
const jsonBody = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

async function run(job: SheetFileJob): Promise<SheetFileResult> {
  const bytes = Buffer.from(job.bytes.buffer, job.bytes.byteOffset, job.bytes.byteLength);
  if (job.operation === 'save-graph') {
    const {encodeGraphFile}=await import('../../export/graph/encodeGraphFile');
    return {body:await encodeGraphFile(bytes,job.format)};
  }
  if (job.operation === 'open') return { body: jsonBody({ doc: openSheetFile(bytes, job.name, job.id) }) };
  if (job.operation === 'open-document') return { body: jsonBody({ doc: openDocFile(bytes, job.name, job.id) }) };
  if (job.operation === 'open-deck') return { body: jsonBody({ deck: openDeckFile(bytes, job.name, job.id) }) };
  if (job.operation === 'open-original') { const doc = openOriginal(bytes, job.name, job.kind, job.id, job.ids); return { body: jsonBody({ doc, ids: originalIds(job.kind, doc) }) }; }
  if (job.operation === 'patch-original') {
    const doc = sentDocument(bytes, value => checkOriginalDocument(job.kind, value), 'document');
    const { bytes: file, ...patched } = await patchOriginal(Buffer.from(job.original.buffer, job.original.byteOffset, job.original.byteLength), job.name, job.kind, doc, { ids: job.ids });
    return { body: new Uint8Array(file), title: doc.title, patched: { ...patched, sha256: sha256Of(file) } };
  }
  if (job.operation === 'save-document') {
    const doc = sentDocument(bytes, checkStudioDocument, 'document');
    const saved = job.format === 'docx' ? await saveDocxFile(doc) : await saveOdtFile(doc);
    return { body: new Uint8Array(saved.bytes), fidelity: saved.fidelity, title: doc.title };
  }
  if (job.operation === 'save-deck') {
    const deck = sentDocument(bytes, checkDeckDocument, 'deck');
    const saved = job.format === 'pptx' ? await savePptxFile(deck) : await saveOdpFile(deck);
    return { body: new Uint8Array(saved.bytes), fidelity: saved.fidelity, title: deck.title };
  }
  const doc = sentDocument(bytes, checkSheetDocument, 'sheet');
  try {requireIndependentWorkbook(doc);} catch(problem){throw Object.assign(problem as Error,{statusCode:403});}
  const saved = job.format === 'xlsx' ? await saveXlsxFile(doc) : job.format === 'ods' ? await saveOdsFile(doc) : saveCsvFile(doc, { sheet: job.sheet ?? doc.active ?? 0 });
  // A copy in its own memory: a small Buffer shares Node's pool, which cannot be transferred.
  return { body: new Uint8Array(saved.bytes), fidelity: saved.fidelity, title: doc.title };
}

parentPort!.once('message', (job: SheetFileJob) => {
  run(job).then(
    reply => {
      try { parentPort!.postMessage(reply, [reply.body.buffer as ArrayBuffer]); }
      catch (problem) { parentPort!.postMessage({ error: `The file could not be sent back: ${(problem as Error).message}`, statusCode: 500 } satisfies SheetFileReply); }
    },
    (error: unknown) => parentPort!.postMessage({
      error: error instanceof Error ? error.message : String(error),
      statusCode: (error as { statusCode?: number })?.statusCode ?? (error instanceof SheetFileError ? 422 : 500),
    } satisfies SheetFileReply),
  );
});
