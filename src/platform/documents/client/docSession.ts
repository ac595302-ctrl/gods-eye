import type { StudioDocument } from '../shared/docModel';
import type { DocPatch } from '../shared/docOps';
import { commitStudioDocument, docBody, saveLocalDocDraft } from './docStorage';
import { DraftKeeper } from '../../studio/shared/draftKeeper';
import { continuesTyping } from '../../studio/shared/typingSteps';
import type { SharedPaper } from '../../studio/together/client/sharedPaper';

/**
 * Interactive editing session for one Report Studio Document (F-407 C2):
 * manages the document state, bounded Undo/Redo stack, debounced local drafts, and explicit Memory checkpoints.
 */

export type DocSaveState =
  | { phase: 'new' }
  | { phase: 'draft' }
  | { phase: 'saving' }
  | { phase: 'saved'; at: number; confirmed: boolean }
  | { phase: 'failed'; message: string };

const MAX_UNDO = 120;

export class DocSession {
  doc: StudioDocument;
  private undoStack: DocPatch[] = [];
  private redoStack: DocPatch[] = [];
  /** The last step is still open to more typing; Undo and Redo close it. */
  private typing = false;
  private listeners = new Set<() => void>();
  private committedSha256?: string;
  private readonly draft = new DraftKeeper(() => this.keep(), () => saveLocalDocDraft(this.doc, ''));
  save: DocSaveState = { phase: 'new' };
  version = 0;

  constructor(initial: StudioDocument, options: { committedSha256?: string; saved?: boolean } = {}) {
    this.doc = structuredClone(initial);
    this.committedSha256 = options.committedSha256;
    if (options.committedSha256) this.save = options.saved === false ? { phase: 'draft' } : { phase: 'saved', at: initial.updatedAt, confirmed: true };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = () => this.version;
  get canUndo() { return this.shared ? this.shared.canUndo : this.undoStack.length > 0; }
  get canRedo() { return this.shared ? this.shared.canRedo : this.redoStack.length > 0; }
  get undoLabel() { return this.shared ? this.shared.undoLabel : this.undoStack[this.undoStack.length - 1]?.label; }
  get redoLabel() { return this.shared ? this.shared.redoLabel : this.redoStack[this.redoStack.length - 1]?.label; }

  /** While the document is edited together every change goes through this copy, and Undo takes back only one's own. */
  shared: SharedPaper<StudioDocument> | null = null;
  share(shared: SharedPaper<StudioDocument> | null) {
    this.shared = shared; this.undoStack = []; this.redoStack = []; this.typing = false;
    if (shared) this.show(shared.shown(this.doc)); else this.notify();
  }
  /** Shows the document as it is now, and keeps it. */
  show(now: StudioDocument | null): boolean {
    if (!now) return false;
    this.doc = now;
    this.save = { phase: 'draft' };
    this.scheduleDraft();
    this.notify();
    return true;
  }

  private notify() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  private scheduleDraft() { this.draft.changed(); }
  /** The page goes away with changes that are not on this device yet: they are written now, without a checksum, so the
   * draft counts as not in Memory. */
  keepDraftOnLeave() { this.draft.left(); }
  /** Writes the draft with the checksum of exactly what it holds. */
  private async keep(blank = false): Promise<number> {
    const { doc } = this, body = await docBody(doc);
    saveLocalDocDraft(doc, body.sha256, undefined, blank);
    return body.text.length;
  }

  apply(patch: DocPatch | null): boolean {
    if (!patch) return false;
    if (this.shared) return this.show(this.shared.change(this.doc, patch));
    this.doc = patch.after;
    const last = this.undoStack[this.undoStack.length - 1];
    if (this.typing && last && continuesTyping(last, patch)) this.undoStack[this.undoStack.length - 1] = { ...patch, before: last.before };
    else this.undoStack.push(patch);
    this.typing = true;
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
    this.save = { phase: 'draft' };
    this.scheduleDraft();
    this.notify();
    return true;
  }

  undo(): boolean {
    if (this.shared) return this.show(this.shared.undo(this.doc));
    const patch = this.undoStack.pop();
    if (!patch) return false;
    this.typing = false;
    this.doc = patch.before;
    this.redoStack.push(patch);
    this.save = { phase: 'draft' };
    this.scheduleDraft();
    this.notify();
    return true;
  }

  redo(): boolean {
    if (this.shared) return this.show(this.shared.redo(this.doc));
    const patch = this.redoStack.pop();
    if (!patch) return false;
    this.typing = false;
    this.doc = patch.after;
    this.undoStack.push(patch);
    this.save = { phase: 'draft' };
    this.scheduleDraft();
    this.notify();
    return true;
  }

  async saveToMemory(): Promise<boolean> {
    this.save = { phase: 'saving' };
    this.notify();
    const { doc } = this;
    try {
      const res = await commitStudioDocument(doc, this.committedSha256);
      // Only a confirmed checkpoint counts: after one Memory has not confirmed, the next Save sends it again.
      if (res.status !== 'queued') this.committedSha256 = res.sha256;
      // What was written while it was saved is not in Memory yet, and its draft is kept again.
      if (this.doc !== doc) { this.save = { phase: 'draft' }; this.scheduleDraft(); }
      else this.save = { phase: 'saved', at: res.at, confirmed: res.status !== 'queued' };
      this.notify();
      return true;
    } catch (problem) {
      this.save = { phase: 'failed', message: problem instanceof Error ? problem.message : String(problem) };
      this.notify();
      return false;
    }
  }

  dispose() {
    // What is typed in the next host is its own step to undo.
    this.typing = false;
    this.draft.stop();
    // Still stored so its tab can reopen it, but a blank nobody typed in is not listed in the library.
    const blank = this.save.phase === 'new' && !this.doc.source;
    void this.keep(blank).catch(() => undefined);
  }
}
