import type { DeckDocument } from '../../../decks/shared/deckModel';
import type { StudioDocument } from '../../../documents/shared/docModel';
import { joinOriginal } from '../../originals/shared/joinOriginal';
import { keepAlike } from '../../shared/keepAlike';
import { continuesTyping } from '../../shared/typingSteps';
import { deckOutline, documentOutline, outlineDeck, outlineDocument } from '../shared/outlineDocuments';
import { outlineAdapter, outlineChanges, outlineOf, outlineState, type Outline, type OutlineOp, type OutlineState, type OutlineUndo } from '../shared/outlineShared';
import { keepField } from './keepField';
import { SharedCopy, type CopyHooks, type TogetherCalls } from './sharedCopy';

/** A document or a deck that is edited together, as its editor's session uses it (22 Dec 2026). A change comes in as the
 * whole document before and after, as ever; what it did is worked out here and sent as small steps. */
export type Paper = StudioDocument | DeckDocument;
export type PaperPatch<D> = { label: string; before: D; after: D };
type Kind = 'document' | 'deck';
const outlineFor = (kind: Kind, doc: Paper, state: OutlineState | null, fresh: () => string): Outline => (kind === 'document' ? documentOutline(doc as StudioDocument, state, fresh) : deckOutline(doc as DeckDocument, state, fresh));

export class SharedPaper<D extends Paper> {
  readonly copy: SharedCopy<OutlineState, OutlineOp, OutlineUndo>;
  /** The element that shows the document, while one does. */
  root: () => HTMLElement | null = () => null;
  /** Lets go of the document: the last changes go out first. */
  close: () => Promise<void> = async () => undefined;
  private last: PaperPatch<D> | null = null; private group = 0; private names = 0;
  private restore: ((now: OutlineState) => void) | null = null;
  /** What the session last showed: a patch made from something older is joined with it. */
  private shownAt = 0;

  constructor(readonly kind: Kind, docId: string, calls: TogetherCalls, private readonly own: () => D, hooks: Pick<CopyHooks, 'waiting' | 'left'> & { show(doc: D): void }) {
    this.copy = new SharedCopy(calls, kind, docId, outlineAdapter, {
      ...hooks,
      before: () => { this.restore = keepField(this.state, this.root()); },
      // What others write in between does not end the step of the person who types: Undo takes back words, not one letter.
      changed: () => { hooks.show(this.shown(this.own())); this.restore?.(this.state); this.restore = null; },
    });
  }
  private get state() { return this.copy.log.state; }
  /** What everyone starts from, made of a document that was only mine. */
  static begin(kind: Kind, doc: Paper): unknown { let count = 0; return JSON.parse(JSON.stringify(outlineAdapter.save(outlineState(outlineFor(kind, doc, null, () => `${doc.id.slice(0, 8)}.${count++}`))))); }
  private fresh = () => `${this.copy.log.me}.${this.names++}`;
  /** The document as everyone has it now; what is each person's own (the file it came from) stays. */
  shown(own: D): D {
    const outline = outlineOf(this.state), doc = (this.kind === 'document' ? outlineDocument(outline, own as StudioDocument) : outlineDeck(outline, own as DeckDocument)) as D;
    this.shownAt = doc.updatedAt = Math.max(Date.now(), this.shownAt + 1);
    return keepAlike(own, doc);
  }
  change(now: D, patch: PaperPatch<D>): D | null {
    // A change that was prepared before others wrote (a proposal, a file that was compared): both are kept.
    const after = patch.before.updatedAt === now.updatedAt ? patch.after : joinOriginal(this.kind, patch.before, now, patch.after).doc as D;
    if (!this.last || !continuesTyping(this.last, patch)) this.group++;
    this.last = patch;
    const { log } = this.copy, step = this.copy.change(outlineChanges(this.state, outlineFor(this.kind, after, this.state, this.fresh), log.next), { group: `typing ${this.group}`, what: patch.label });
    return step ? this.shown(now) : null;
  }
  undo(now: D): D | null { this.last = null; return this.copy.undo() ? this.shown(now) : null; }
  redo(now: D): D | null { this.last = null; return this.copy.redo() ? this.shown(now) : null; }
  get canUndo() { return this.copy.log.canUndo; }
  get canRedo() { return this.copy.log.canRedo; }
  get undoLabel() { return this.copy.log.undoWhat; }
  get redoLabel() { return this.copy.log.redoWhat; }
}
