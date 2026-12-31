import {
  makeLayoutSlide,
  newDeckId,
  slidePlainText,
  type DeckDocument,
  type DeckElement,
  type DeckSlide,
  type DeckThemeId,
  type SlideLayoutKind,
} from './deckModel';
import { keepAlike } from '../../studio/shared/keepAlike';
import { alignSequences, type AlignOp } from '../../studio/shared/sequenceAlign';

/**
 * Pure, reversible operations and slide-level diff/selective-merge engine for DeckDocument (F-407 C3). Before and after
 * share every part that did not change, and a deck is never changed in place.
 */

export type DeckPatch = {
  label: string;
  before: DeckDocument;
  after: DeckDocument;
};

export function makeDeckPatch(current: DeckDocument, label: string, mutate: (draft: DeckDocument) => void): DeckPatch | null {
  const draft = structuredClone(current);
  mutate(draft);
  draft.updatedAt = Date.now();
  const after = keepAlike(current, draft);
  if ((['title', 'aspect', 'theme', 'slides'] as const).every(part => after[part] === current[part])) return null;
  return { label, before: current, after };
}

export function replaceDeckDocument(current: DeckDocument, next: DeckDocument, label: string): DeckPatch {
  return { label, before: current, after: keepAlike(current, { ...structuredClone(next), id: current.id, updatedAt: Date.now() }) };
}

export function setDeckTitle(deck: DeckDocument, title: string): DeckPatch | null {
  // Kept as typed: trimming on each keystroke ate the space before the next word. The field tidies it on leaving.
  return makeDeckPatch(deck, 'Rename deck', draft => {
    draft.title = title.slice(0, 200);
  });
}

export function setDeckTheme(deck: DeckDocument, theme: DeckThemeId): DeckPatch | null {
  return makeDeckPatch(deck, `Theme: ${theme}`, draft => {
    draft.theme = theme;
  });
}

export function addDeckSlide(deck: DeckDocument, afterIndex: number, layout: SlideLayoutKind = 'title-body', title?: string): { patch: DeckPatch; slideId: string } {
  const slide = makeLayoutSlide(layout, title);
  const patch = makeDeckPatch(deck, 'Add slide', draft => {
    const at = Math.max(0, Math.min(draft.slides.length, afterIndex + 1));
    draft.slides.splice(at, 0, slide);
  })!;
  return { patch, slideId: slide.id };
}

export function duplicateDeckSlide(deck: DeckDocument, slideId: string): { patch: DeckPatch | null; slideId?: string } {
  const idx = deck.slides.findIndex(s => s.id === slideId);
  if (idx < 0) return { patch: null };
  const copy: DeckSlide = {
    ...structuredClone(deck.slides[idx]),
    id: newDeckId('sld'),
    elements: deck.slides[idx].elements.map(el => ({ ...structuredClone(el), id: newDeckId('el') })),
  };
  const patch = makeDeckPatch(deck, 'Duplicate slide', draft => {
    draft.slides.splice(idx + 1, 0, copy);
  });
  return { patch, slideId: copy.id };
}

export function deleteDeckSlide(deck: DeckDocument, slideId: string): DeckPatch | null {
  if (deck.slides.length <= 1) return null;
  return makeDeckPatch(deck, 'Delete slide', draft => {
    const idx = draft.slides.findIndex(s => s.id === slideId);
    if (idx >= 0) draft.slides.splice(idx, 1);
  });
}

export function moveDeckSlide(deck: DeckDocument, slideId: string, direction: -1 | 1): DeckPatch | null {
  return makeDeckPatch(deck, direction < 0 ? 'Move slide earlier' : 'Move slide later', draft => {
    const idx = draft.slides.findIndex(s => s.id === slideId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= draft.slides.length) return;
    const [moved] = draft.slides.splice(idx, 1);
    draft.slides.splice(target, 0, moved);
  });
}

export function updateSlideMeta(deck: DeckDocument, slideId: string, fields: { title?: string; subtitle?: string; notes?: string; layout?: SlideLayoutKind }): DeckPatch | null {
  return makeDeckPatch(deck, 'Edit slide', draft => {
    const slide = draft.slides.find(s => s.id === slideId);
    if (!slide) return;
    if (fields.title !== undefined) slide.title = fields.title;
    if (fields.subtitle !== undefined) slide.subtitle = fields.subtitle;
    if (fields.notes !== undefined) slide.notes = fields.notes;
    if (fields.layout !== undefined) slide.layout = fields.layout;
  });
}

export function addSlideElement(deck: DeckDocument, slideId: string, element: DeckElement): DeckPatch | null {
  return makeDeckPatch(deck, `Add ${element.kind}`, draft => {
    const slide = draft.slides.find(s => s.id === slideId);
    if (!slide) return;
    slide.elements.push(structuredClone(element));
  });
}

export function updateSlideElement(deck: DeckDocument, slideId: string, elementId: string, updater: (el: DeckElement) => DeckElement): DeckPatch | null {
  return makeDeckPatch(deck, 'Edit slide element', draft => {
    const slide = draft.slides.find(s => s.id === slideId);
    if (!slide) return;
    const idx = slide.elements.findIndex(e => e.id === elementId);
    if (idx >= 0) slide.elements[idx] = updater(slide.elements[idx]);
  });
}

export function deleteSlideElement(deck: DeckDocument, slideId: string, elementId: string): DeckPatch | null {
  return makeDeckPatch(deck, 'Delete element', draft => {
    const slide = draft.slides.find(s => s.id === slideId);
    if (!slide) return;
    slide.elements = slide.elements.filter(e => e.id !== elementId);
  });
}

// ---------- Returning-file & version diffing (selective accept/reject) ----------

export type DeckDiffItem = {
  id: string;
  kind: 'added' | 'changed' | 'removed';
  slideIndex: number;
  label: string;
  beforeText: string;
  afterText: string;
  incomingSlide?: DeckSlide;
};

export type DeckDiff = {
  items: DeckDiffItem[];
  summary: { added: number; changed: number; removed: number; total: number };
};

/** What a slide says, without IDs, positions or empty placeholders (a file round trip does not keep those exactly). */
/** Slides with the same key say the same. */
export function slideContentKey(slide: DeckSlide): string {
  const elements = slide.elements.flatMap((el): unknown[][] => {
    if (el.kind === 'text') return el.text.trim() ? [['text', el.text.trim()]] : [];
    if (el.kind === 'bullets') { const items = el.items.map(item => item.trim()).filter(Boolean); return items.length ? [['bullets', el.ordered ?? false, items]] : []; }
    if (el.kind === 'metric') return el.label.trim() || el.value.trim() || (el.delta ?? '').trim() ? [['metric', el.label.trim(), el.value.trim(), (el.delta ?? '').trim()]] : [];
    if (el.kind === 'table') return el.rows.some(row => row.some(cell => String(cell ?? '').trim())) ? [['table', el.headers, el.rows]] : [];
    if (el.kind === 'shape') return [['shape', el.text ?? '']];
    return [['live-dataset', el.datasetId]];
  });
  return JSON.stringify([slide.title.trim(), (slide.subtitle ?? '').trim(), slide.notes.trim(), elements]);
}

/** `named`: a slide has the same id in both, so only a slide of the same id can be the changed one. */
function alignDeckSlides(base: DeckDocument, incoming: DeckDocument, named: boolean): AlignOp[] {
  return alignSequences(base.slides, incoming.slides, { key: named ? slide => `${slide.id} ${slideContentKey(slide)}` : slideContentKey, kind: slide => (named ? slide.id : 'slide'), text: slidePlainText });
}

export function diffDeckDocuments(base: DeckDocument, incoming: DeckDocument, named = false): DeckDiff {
  const items: DeckDiffItem[] = [];
  const name = (slide: DeckSlide, index: number) => (slide.title.trim() ? `Slide ${index + 1}: ${slide.title.trim()}` : `Slide ${index + 1}`);
  alignDeckSlides(base, incoming, named).forEach((op, n) => {
    if (op.op === 'add') {
      const slide = incoming.slides[op.incoming];
      items.push({ id: `sld-add-${n}`, kind: 'added', slideIndex: op.incoming, label: slide.title.trim() ? `New slide: ${slide.title.trim()}` : 'New slide', beforeText: '', afterText: slidePlainText(slide), incomingSlide: slide });
    } else if (op.op === 'remove') {
      const slide = base.slides[op.base];
      items.push({ id: `sld-rem-${n}`, kind: 'removed', slideIndex: op.base, label: `${name(slide, op.base)} · removed`, beforeText: slidePlainText(slide), afterText: '' });
    } else if (op.op === 'change') {
      const slide = incoming.slides[op.incoming];
      items.push({ id: `sld-chg-${n}`, kind: 'changed', slideIndex: op.base, label: name(base.slides[op.base], op.base), beforeText: slidePlainText(base.slides[op.base]), afterText: slidePlainText(slide), incomingSlide: slide });
    }
  });
  const count = (kind: DeckDiffItem['kind']) => items.filter(item => item.kind === kind).length;
  return { items, summary: { added: count('added'), changed: count('changed'), removed: count('removed'), total: items.length } };
}

export function applyDeckDiff(base: DeckDocument, incoming: DeckDocument, acceptedIds: ReadonlySet<string>, label = 'Accept deck revisions', named = false): DeckPatch | null {
  const diff = diffDeckDocuments(base, incoming, named);
  if (!diff.items.some(item => acceptedIds.has(item.id))) return null;
  const ops = alignDeckSlides(base, incoming, named), taken = new Set(base.slides.map(slide => slide.id));

  return makeDeckPatch(base, label, draft => {
    const nextSlides: DeckSlide[] = [];
    ops.forEach((op, n) => {
      if (op.op === 'keep') nextSlides.push(draft.slides[op.base]);
      else if (op.op === 'add') {
        if (acceptedIds.has(`sld-add-${n}`)) { const slide = incoming.slides[op.incoming]; nextSlides.push({ ...structuredClone(slide), id: named && !taken.has(slide.id) ? slide.id : newDeckId('sld') }); }
      } else if (op.op === 'remove') {
        if (!acceptedIds.has(`sld-rem-${n}`)) nextSlides.push(draft.slides[op.base]);
      } else if (acceptedIds.has(`sld-chg-${n}`)) {
        nextSlides.push({ ...structuredClone(incoming.slides[op.incoming]), id: draft.slides[op.base].id });
      } else nextSlides.push(draft.slides[op.base]);
    });
    draft.slides = nextSlides.length ? nextSlides : [makeLayoutSlide('title', draft.title)];
  });
}
