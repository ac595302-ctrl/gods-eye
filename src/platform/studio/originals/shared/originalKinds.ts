import { documentIds } from '../../../documents/shared/files/fileForm';
import type { StudioDocument } from '../../../documents/shared/docModel';
import { deckIds } from '../../../decks/shared/files/deckIds';
import type { DeckDocument } from '../../../decks/shared/deckModel';
import type { SheetDocument } from '../../../sheets/shared/sheetDocument';

/** The files a workspace document can be saved back into (21 Dec 2026): the ones this app opens and can write without
 * losing what it does not know. */
export type OriginalKind = 'sheet' | 'document' | 'deck';
export type OriginalFormat = 'xlsx' | 'ods' | 'csv' | 'docx' | 'odt' | 'pptx';
const FORMATS: Record<string, { kind: OriginalKind; format: OriginalFormat }> = {
  xlsx: { kind: 'sheet', format: 'xlsx' }, xlsm: { kind: 'sheet', format: 'xlsx' }, ods: { kind: 'sheet', format: 'ods' }, csv: { kind: 'sheet', format: 'csv' }, tsv: { kind: 'sheet', format: 'csv' },
  docx: { kind: 'document', format: 'docx' }, odt: { kind: 'document', format: 'odt' }, pptx: { kind: 'deck', format: 'pptx' },
};
/** What a file's name says about saving back into it; null when this app does not write that kind back. */
export const originalOf = (name: string) => FORMATS[/\.([a-z]+)$/i.exec(name)?.[1].toLowerCase() ?? ''] ?? null;

export type OriginalDocument = SheetDocument | StudioDocument | DeckDocument;
/** The document's sheets, blocks or slides in the file's order: the link to a file keeps them, so a later save knows
 * each one again. */
export function originalIds(kind: OriginalKind, doc: OriginalDocument): string[] {
  return kind === 'sheet' ? (doc as SheetDocument).sheets.map(sheet => sheet.id) : kind === 'document' ? documentIds(doc as StudioDocument) : deckIds(doc as DeckDocument);
}
