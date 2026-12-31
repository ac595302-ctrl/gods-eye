import type { LiveDisplay } from '../../datasets/shared/liveBlock';
/**
 * Clean-room Presentation / Deck model for Report Studio (F-407 C3, plan section 14).
 * Slide coordinates use normalized percentages (0..100) of the slide canvas (16:9 default = 12192000 x 6858000 EMU).
 * Plain JSON, deterministic, zero external packages.
 */

export const DECK_SCHEMA = 'gods-eye.deck.v1' as const;

export type SlideLayoutKind = 'title' | 'title-body' | 'two-column' | 'metrics' | 'table' | 'blank';
export type DeckThemeId = 'gods-eye-navy' | 'midnight-slate' | 'executive-light';

export type DeckElement =
  | { id: string; kind: 'text'; x: number; y: number; w: number; h: number; text: string; fontSize?: number; bold?: boolean; italic?: boolean; align?: 'left' | 'center' | 'right'; color?: string }
  | { id: string; kind: 'bullets'; x: number; y: number; w: number; h: number; items: string[]; ordered?: boolean }
  | { id: string; kind: 'metric'; x: number; y: number; w: number; h: number; label: string; value: string; delta?: string }
  | { id: string; kind: 'table'; x: number; y: number; w: number; h: number; headers: string[]; rows: string[][] }
  | { id: string; kind: 'shape'; x: number; y: number; w: number; h: number; shape: 'rect' | 'callout'; text?: string; fill?: string }
  | { id: string; kind: 'live-dataset'; x: number; y: number; w: number; h: number; datasetId: string; title: string; mode: 'latest' | { pinned: number }; display?: LiveDisplay };

export type DeckSlide = {
  id: string;
  layout: SlideLayoutKind;
  title: string;
  subtitle?: string;
  elements: DeckElement[];
  notes: string;
  background?: string;
};

export type DeckHiddenItem = {
  slideIndex: number;
  source: 'tiny-font' | 'same-color' | 'off-slide' | 'hidden-shape' | 'hidden-slide';
  text: string;
};

export type DeckFidelityNote = {
  what: string;
  status: 'kept' | 'read-only' | 'lost';
  detail: string;
};

export type DeckSource = {
  format: 'pptx' | 'odp';
  name?: string;
  sha256?: string;
  originalId?: string;
  documentId?: string;
};

export type DeckDocument = {
  schema: typeof DECK_SCHEMA;
  id: string;
  title: string;
  aspect: '16:9' | '4:3';
  theme: DeckThemeId;
  slides: DeckSlide[];
  hiddenContent?: DeckHiddenItem[];
  source?: DeckSource;
  fidelity?: DeckFidelityNote[];
  updatedAt: number;
};

let seq = 0;
export function newDeckId(prefix = 'sld'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

export function makeLayoutSlide(layout: SlideLayoutKind, title?: string): DeckSlide {
  const id = newDeckId('sld');
  if (layout === 'title') {
    return {
      id,
      layout,
      title: title || '',
      subtitle: '',
      elements: [],
      notes: '',
    };
  }
  if (layout === 'two-column') {
    return {
      id,
      layout,
      title: title || '',
      elements: [
        { id: newDeckId('el'), kind: 'bullets', x: 6, y: 24, w: 42, h: 64, items: [''] },
        { id: newDeckId('el'), kind: 'bullets', x: 52, y: 24, w: 42, h: 64, items: [''] },
      ],
      notes: '',
    };
  }
  if (layout === 'metrics') {
    return {
      id,
      layout,
      title: title || '',
      elements: [
        { id: newDeckId('el'), kind: 'metric', x: 6, y: 28, w: 27, h: 36, label: '', value: '' },
        { id: newDeckId('el'), kind: 'metric', x: 36.5, y: 28, w: 27, h: 36, label: '', value: '' },
        { id: newDeckId('el'), kind: 'metric', x: 67, y: 28, w: 27, h: 36, label: '', value: '' },
      ],
      notes: '',
    };
  }
  if (layout === 'table') {
    return {
      id,
      layout,
      title: title || '',
      elements: [
        {
          id: newDeckId('el'),
          kind: 'table',
          x: 6,
          y: 24,
          w: 88,
          h: 62,
          headers: ['Column 1', 'Column 2', 'Column 3'],
          rows: [
            ['', '', ''],
            ['', '', ''],
          ],
        },
      ],
      notes: '',
    };
  }
  if (layout === 'blank') {
    return {
      id,
      layout,
      title: title || '',
      elements: [],
      notes: '',
    };
  }
  return {
    id,
    layout: 'title-body',
    title: title || '',
    elements: [
      { id: newDeckId('el'), kind: 'bullets', x: 6, y: 24, w: 88, h: 64, items: [''] },
    ],
    notes: '',
  };
}

export function emptyDeckDocument(id: string, title = 'Untitled deck'): DeckDocument {
  return {
    schema: DECK_SCHEMA,
    id,
    title,
    aspect: '16:9',
    theme: 'gods-eye-navy',
    slides: [
      makeLayoutSlide('title', title),
      makeLayoutSlide('title-body', 'Executive Summary'),
    ],
    updatedAt: Date.now(),
  };
}

export function slidePlainText(slide: DeckSlide): string {
  const parts: string[] = [slide.title];
  if (slide.subtitle) parts.push(slide.subtitle);
  for (const el of slide.elements) {
    if (el.kind === 'text') parts.push(el.text);
    else if (el.kind === 'bullets') parts.push(el.items.filter(item => item.trim()).join('\n'));
    else if (el.kind === 'metric') parts.push([[el.label.trim(), el.value.trim()].filter(Boolean).join(': '), el.delta?.trim() ? `(${el.delta.trim()})` : ''].filter(Boolean).join(' '));
    else if (el.kind === 'table') parts.push([el.headers.join('\t'), ...el.rows.map(r => r.join('\t'))].join('\n'));
    else if (el.kind === 'shape' && el.text) parts.push(el.text);
    else if (el.kind === 'live-dataset') parts.push(el.title);
  }
  if (slide.notes.trim()) parts.push(`Notes: ${slide.notes}`);
  return parts.filter(Boolean).join('\n');
}

export function deckStats(deck: DeckDocument): { slides: number; elements: number; words: number } {
  let elements = 0;
  let words = 0;
  for (const slide of deck.slides) {
    elements += slide.elements.length;
    const matched = slidePlainText(slide).trim().match(/\S+/g);
    if (matched) words += matched.length;
  }
  return { slides: deck.slides.length, elements, words };
}

export function checkDeckDocument(value: unknown): DeckDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a deck object.');
  const raw = value as Partial<DeckDocument>;
  if (typeof raw.id !== 'string' || !raw.id.trim()) throw new Error('Deck is missing its ID.');
  if (typeof raw.title !== 'string') throw new Error('Deck is missing its title.');
  if (!Array.isArray(raw.slides) || !raw.slides.length) throw new Error('Deck must have at least one slide.');
  return {
    schema: DECK_SCHEMA,
    id: raw.id,
    title: raw.title || 'Untitled deck',
    aspect: raw.aspect === '4:3' ? '4:3' : '16:9',
    theme: raw.theme === 'midnight-slate' || raw.theme === 'executive-light' ? raw.theme : 'gods-eye-navy',
    slides: raw.slides,
    ...(Array.isArray(raw.hiddenContent) && raw.hiddenContent.length ? { hiddenContent: raw.hiddenContent } : {}),
    ...(raw.source ? { source: raw.source } : {}),
    ...(Array.isArray(raw.fidelity) ? { fidelity: raw.fidelity } : {}),
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}
