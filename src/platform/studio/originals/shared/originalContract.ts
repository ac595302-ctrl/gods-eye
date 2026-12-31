import type { OriginalKind } from './originalKinds';
import type { SaveLoss } from './packageParts';

/** What the window and the server say to each other about a document's original file (21 Dec 2026). */

/** One loss as the person saw it: a yes is for exactly this one, not for the next of its kind. */
export function lossKey({ what, detail }: SaveLoss): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const letter of `${what}\u0001${detail}`) { const code = letter.codePointAt(0)!; a = Math.imul(a ^ code, 2654435761); b = Math.imul(b ^ code, 1597334677); }
  return (4294967296 * (2097151 & (b ^ (b >>> 13))) + ((a ^ (a >>> 16)) >>> 0)).toString(36);
}

/** Where the original is: a file on this computer (also in a folder a cloud app keeps the same), or a file in an account. */
export type OriginalProvider = 'file' | 'google' | 'microsoft';
/** What a person sees of the link. */
export type OriginalView = {
  provider: OriginalProvider; name: string;
  /** Which state of the file the document was last alike with. A window sends the one it knows with every save, so an
   * older window never writes over what a newer one saved. */
  version: string;
  /** The folder's name, for a file on this computer. */
  folder?: string;
  /** The file's page in its account. */
  webUrl?: string;
  savedAt?: number;
  /** An earlier version is kept, so the last save can be undone. */
  canUndo: boolean;
  /** The file was changed by someone else since it was opened or saved here (as far as a quick look tells). */
  changed?: boolean;
  /** Why the file cannot be written now, in words. */
  problem?: string;
};
export type OriginalSaveResult =
  | { state: 'saved'; view: OriginalView; unchanged: boolean; /** Something to know although it is saved. */ notice?: string }
  /** The file holds changes that are not in the document. */
  | { state: 'changed'; view: OriginalView; changedAt?: number; changedBy?: string }
  /** Something needs the person's yes before the file is written. */
  | { state: 'ask'; view: OriginalView; losses: SaveLoss[] }
  /** The file is gone, or may not be written: it can be saved as a copy. */
  | { state: 'blocked'; view: OriginalView; reason: string; missing?: boolean };
/** The file's own content now, and the last content that was the same on both sides. */
export type OriginalTheirs = { doc: unknown; base: unknown | null; version: string; name: string };
export type OriginalLinkRequest = { kind: OriginalKind; name: string; ids: string[]; sha256: string;
  /** Where the file is on this computer; absent for one that was opened from an account (`provider`). */
  path?: string; provider?: OriginalProvider;
  /** The file came back with changes that are reviewed first: the document is not alike with it yet. */
  review?: boolean };
