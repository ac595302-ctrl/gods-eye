import { createHash } from 'node:crypto';
import { openSheetFile, zipPackage } from '../../../sheets/server/sheetFiles';
import { outsideAsText } from '../../../sheets/shared/outsideFormulas';
import { checkSheetDocument, type SheetDocument } from '../../../sheets/shared/sheetDocument';
import { patchCsv } from '../../../sheets/shared/files/csvPatch';
import { patchOds } from '../../../sheets/shared/files/odsPatch';
import { patchXlsx, sheetDifferences } from '../../../sheets/shared/files/xlsxPatch';
import { docZipPackage, openDocFile } from '../../../documents/server/docFiles';
import { checkStudioDocument, newDocBlockId, type StudioDocument } from '../../../documents/shared/docModel';
import { patchDocx, withDocumentIds } from '../../../documents/shared/files/docxPatch';
import { documentDifferences, fileLines } from '../../../documents/shared/files/fileForm';
import { patchOdt } from '../../../documents/shared/files/odtPatch';
import { deckZipPackage, openDeckFile } from '../../../decks/server/deckFiles';
import { checkDeckDocument, newDeckId, type DeckDocument } from '../../../decks/shared/deckModel';
import { deckDifferences, patchPptx, withDeckIds } from '../../../decks/shared/files/pptxPatch';
import { originalIds, originalOf, type OriginalDocument, type OriginalKind } from '../shared/originalKinds';
import type { SaveLoss } from '../shared/packageParts';
import { withPartChanges } from './originalPackage';

/** One save into an original (21 Dec 2026), run in the file worker: the file's new bytes, checked by opening them again
 * as this app would. A file that does not read back as the document is refused, so nothing wrong is ever written. */

export type PatchedOriginal = { bytes: Buffer; changed: boolean; losses: SaveLoss[]; ids: string[] };
const failure = (message: string, statusCode = 422) => Object.assign(new Error(message), { statusCode });

export function checkOriginalDocument(kind: OriginalKind, value: unknown): OriginalDocument {
  return kind === 'sheet' ? checkSheetDocument(value) : kind === 'document' ? checkStudioDocument(value) : checkDeckDocument(value);
}

/** The file as this app opens it, with the ids its parts had when the two were last alike. */
export function openOriginal(bytes: Buffer, name: string, kind: OriginalKind, id: string, ids?: readonly string[]): OriginalDocument {
  if (kind === 'sheet') { const doc = openSheetFile(bytes, name, id); ids?.forEach((own, index) => { if (doc.sheets[index]) doc.sheets[index].id = own; }); return doc; }
  if (kind === 'document') { const doc = openDocFile(bytes, name, id); withDocumentIds(doc, ids); return doc; }
  const deck = openDeckFile(bytes, name, id); withDeckIds(deck, ids); return deck;
}

export async function patchOriginal(original: Buffer, name: string, kind: OriginalKind, doc: OriginalDocument, options: { ids?: readonly string[]; now?: Date } = {}): Promise<PatchedOriginal> {
  const { ids } = options, now = options.now ?? new Date(), own = originalOf(name);
  if (!own || own.kind !== kind) throw failure('This app does not write this kind of file back. Save it as a new file instead.');
  let bytes = original, losses: SaveLoss[], said: string | null = null;
  if (kind === 'sheet' && own.format !== 'csv') ({ doc, said } = outsideAsText(doc as SheetDocument, () => openOriginal(original, name, kind, doc.id, ids) as SheetDocument));
  if (own.format === 'csv') { const patched = patchCsv(original, name, doc as SheetDocument, { sheetIds: ids }); bytes = Buffer.from(patched.bytes.buffer, patched.bytes.byteOffset, patched.bytes.byteLength); losses = patched.losses; }
  else {
    const patched = own.format === 'xlsx' ? patchXlsx(zipPackage(original), doc as SheetDocument, { sheetIds: ids, now }) : own.format === 'ods' ? patchOds(zipPackage(original), doc as SheetDocument, { sheetIds: ids, now })
      : own.format === 'docx' ? patchDocx(docZipPackage(original), doc as StudioDocument, { ids, now }) : own.format === 'odt' ? patchOdt(docZipPackage(original), doc as StudioDocument, { ids, now })
        : patchPptx(deckZipPackage(original), doc as DeckDocument, { ids, now });
    losses = said ? [{ what: 'Formulas', detail: said }, ...patched.losses] : patched.losses;
    if (patched.changes.size) {
      bytes = await withPartChanges(original, patched.changes, now);
      if (zipPackage(original).names.some(name => /^(?:_xmlsignatures\/|META-INF\/documentsignatures\.xml$)/i.test(name))) losses.push({ what: 'Signature', detail: 'This file is signed. The signature is for the content as it was, so it is no longer valid after this save.' });
    }
  }
  const changed = bytes !== original && !bytes.equals(original);
  if (own.format === 'csv') { const sheet = (doc as SheetDocument).sheets.find(item => item.id === ids?.[0]) ?? (doc as SheetDocument).sheets[0]; return { bytes, changed, losses, ids: [sheet.id] }; }
  // The file is opened again, as the next reader will.
  const saved = openOriginal(bytes, name, kind, doc.id);
  const { serious, minor } = kind === 'sheet' ? sheetDifferences(saved as SheetDocument, doc as SheetDocument) : kind === 'document' ? documentDifferences(saved as StudioDocument, doc as StudioDocument) : deckDifferences(saved as DeckDocument, doc as DeckDocument);
  if (serious.length) throw failure(`The file would not hold ${serious.slice(0, 3).join(', ')} as you see it here. Nothing was written. Save it as a new file instead.`);
  if (minor.length && !losses.length) losses.push({ what: 'Looks', detail: `The file will not hold ${minor.join(', ')} exactly as you see it here.` });
  return { bytes, changed, losses, ids: savedIds(kind, saved, doc) };
}

/** The ids of the saved file's parts in its order. A part the file holds in another way than the document (two lists it
 * reads as one) takes the id of the first line in it. */
function savedIds(kind: OriginalKind, saved: OriginalDocument, doc: OriginalDocument): string[] {
  if (kind === 'sheet') return originalIds(kind, doc);
  const used = new Set<string>(), own = (id: string | undefined, fresh: () => string) => { const next = id && !used.has(id) ? id : fresh(); used.add(next); return next; };
  if (kind === 'document') {
    const lines = (doc as StudioDocument).blocks.flatMap(block => fileLines(block).map(line => ({ line: line.id, block: block.id })));
    let at = 0;
    return (saved as StudioDocument).blocks.flatMap(block => {
      const count = fileLines(block).length, here = lines.slice(at, at + count); at += count;
      const first = own(here[0]?.block, () => newDocBlockId('blk'));
      return block.kind === 'list' ? [first, ...block.items.map((_, index) => own(here[index]?.line === here[index]?.block ? undefined : here[index]?.line, () => newDocBlockId('li')))] : [first];
    });
  }
  return (saved as DeckDocument).slides.flatMap((slide, index) => {
    const mine = (doc as DeckDocument).slides[index], shown = mine.elements.filter(element => element.kind !== 'bullets' || element.items.some(item => item.trim()));
    return [own(mine.id, () => newDeckId('sld')), ...slide.elements.map((_, at) => own(shown[at]?.id, () => newDeckId('el')))];
  });
}
export const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
