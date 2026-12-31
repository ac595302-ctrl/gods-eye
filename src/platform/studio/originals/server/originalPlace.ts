import type { SaveLoss } from '../shared/packageParts';

/** A place that holds originals (21 Dec 2026): this computer, or an account. The link store and its conflict rules are
 * the same for each; a place only reads, writes with a check of the version, and makes a copy. */

/** What the store kept about the file when the two sides were last alike. */
export type KnownState = { version: string; mark?: FileMark };
/** A quick sign that a file on this computer is the same. */
export type FileMark = { size: number; mtimeMs: number };
export type CurrentState<Ref = unknown> = {
  version: string; same: boolean; name: string;
  /** Where it really is, when that is not where the reference says (a link on this computer leads elsewhere). */
  ref?: Ref;
  /** The content, when reading it was needed to know the version (files on this computer). */
  bytes?: Buffer; sha256?: string;
  changedAt?: number; changedBy?: string; webUrl?: string;
  /** Why it may not be written. */
  readOnly?: string;
  /** What the person must agree to before it is written, each time. */
  asks: SaveLoss[];
  /** What saving into this kind of file always loses: agreed to once. */
  losses?: SaveLoss[];
  mark?: FileMark;
};
export type WrittenState = { version: string; name: string; mark?: FileMark; webUrl?: string;
  /** Something the person should know although the file is saved. */
  notice?: string };
/** A file's content. `fileName` says its format when the name does not; `ref` is the reference to keep. */
export type ReadFile<Ref = unknown> = { bytes: Buffer; version: string; name: string; fileName?: string; webUrl?: string; ref?: Ref };
export interface OriginalPlace<Ref> {
  /** The file as it is now. Throws with `statusCode` 404 when it is gone. */
  current(ref: Ref, known: KnownState, signal?: AbortSignal): Promise<CurrentState<Ref>>;
  /** The content, for a place whose `current` does not bring it. */
  read?(ref: Ref, signal?: AbortSignal): Promise<ReadFile<Ref>>;
  /** A cheap look when the document is opened: never the content, never a wait. Absent for accounts. */
  look?(ref: Ref, known: KnownState): Promise<{ name: string; changed: boolean; problem?: string }>;
  /** Writes in place of `current`; throws with `changed: true` when the file is another one by now. */
  write(ref: Ref, bytes: Buffer, sha256: string, current: CurrentState, signal?: AbortSignal): Promise<WrittenState>;
  /** Writes a new file beside it. */
  copy(ref: Ref, bytes: Buffer, sha256: string, signal?: AbortSignal): Promise<WrittenState & { ref: Ref }>;
}
