import type { DeckDocument, DeckElement, DeckSlide } from '../../../decks/shared/deckModel';
import type { DocBlock, StudioDocument, TextRun } from '../../../documents/shared/docModel';
import { matchLines } from '../../../sheets/shared/files/lineMatch';
import { listOf, ROOT, shownIn, type Fields, type Outline, type OutlineState } from './outlineShared';

/** Documents and decks as the parts that are edited together, and back (21 Dec 2026). A table's rows and columns have no
 * name in a document, so they are matched with the ones that are there: by place while their number is the same, else
 * by what they say. What an outline makes is always a document the editor can open. */

const plain = (runs: readonly TextRun[]) => runs.map(run => run.text).join('');
const without = (value: object, ...names: string[]): Fields => Object.fromEntries(Object.entries(value).filter(([key, item]) => !names.includes(key) && item !== undefined));

/** Names for the rows or columns of a table. */
function names(state: OutlineState | null, list: string, keysNow: string[], keysThen: (ids: string[]) => string[], fresh: (at: number) => string): string[] {
  const then = state ? shownIn(state, list) : [];
  if (then.length === keysNow.length) return then;
  const map = matchLines(keysThen(then), keysNow), used = new Set<string>();
  return keysNow.map((_key, at) => { const was = map.before(at), id = was >= 0 && was < then.length ? then[was] : ''; if (!id || used.has(id)) return fresh(at); used.add(id); return id; });
}
class Builder {
  readonly out: Outline = { lists: new Map(), parts: new Map() };
  /** `fresh(n)` gives a name nobody else gives. */
  constructor(readonly state: OutlineState | null, private readonly fresh: () => string) {}
  part(list: string, id: string, fields: Fields, texts: Record<string, TextRun[]> = {}): string {
    let own = id;
    for (let n = 2; this.out.parts.has(own); n++) own = `${id}~${n}`; // two parts of one name in a damaged document
    this.out.parts.set(own, { list, fields, texts });
    const ids = this.out.lists.get(list); if (ids) ids.push(own); else this.out.lists.set(list, [own]);
    return own;
  }
  table(owner: string, headers: TextRun[][], rows: TextRun[][][]) {
    const columnList = listOf('columns', owner), rowList = listOf('rows', owner), { state } = this, first = !state?.lists.has(columnList);
    const thenText = (row: string, key: string) => plain(state?.parts.get(row)?.texts[key]?.runs ?? []);
    const thenRows = state ? shownIn(state, rowList) : [];
    const columns = names(state, columnList, headers.map((cell, at) => [plain(cell), ...rows.slice(0, 200).map(row => plain(row[at] ?? []))].join('\u0001')), ids => ids.map(id => [thenText(owner, `h:${id}`), ...thenRows.slice(0, 200).map(row => thenText(row, id))].join('\u0001')), at => (first ? `${owner}:c${at}` : this.fresh()));
    const thenColumns = state ? shownIn(state, columnList) : [];
    const rowIds = names(state, rowList, rows.map(row => row.map(plain).join('\u0001')), ids => ids.map(id => thenColumns.map(column => thenText(id, column)).join('\u0001')), at => (first ? `${owner}:r${at}` : this.fresh()));
    this.out.lists.set(columnList, []); this.out.lists.set(rowList, []);
    const own = columns.map(id => this.part(columnList, id, {}));
    const part = this.out.parts.get(owner)!;
    own.forEach((id, at) => { part.texts[`h:${id}`] = headers[at] ?? []; });
    rows.forEach((row, index) => { this.part(rowList, rowIds[index], {}, Object.fromEntries(own.map((id, at) => [id, row[at] ?? []]))); });
  }
}
const tableOf = (outline: Outline, owner: string) => {
  const columns = outline.lists.get(listOf('columns', owner)) ?? [], texts = outline.parts.get(owner)!.texts;
  return { headers: columns.map(id => texts[`h:${id}`] ?? []), rows: (outline.lists.get(listOf('rows', owner)) ?? []).map(row => columns.map(id => outline.parts.get(row)!.texts[id] ?? [])) };
};

// ---------- documents ----------
export function documentOutline(doc: StudioDocument, state: OutlineState | null, fresh: () => string): Outline {
  const build = new Builder(state, fresh), { out } = build, page = doc.page ?? { size: 'letter', orientation: 'portrait' };
  out.parts.set(ROOT, { list: ROOT, fields: { title: doc.title, ...(doc.subtitle ? { subtitle: doc.subtitle } : {}), 'page.size': page.size, 'page.orientation': page.orientation, ...(page.header ? { 'page.header': page.header } : {}), ...(page.footer ? { 'page.footer': page.footer } : {}) }, texts: {} });
  for (const list of ['blocks', 'sources', 'comments']) out.lists.set(list, []);
  for (const block of doc.blocks) {
    const id = build.part('blocks', block.id, without(block, 'id', 'runs', 'items', 'headers', ...(block.kind === 'table' ? ['rows'] : [])), 'runs' in block ? { words: block.runs } : {});
    if (block.kind === 'list') { const list = listOf('points', id); out.lists.set(list, []); for (const item of block.items) build.part(list, item.id, {}, { words: item.runs }); }
    if (block.kind === 'table') build.table(id, block.headers, block.rows);
  }
  for (const source of doc.citations) build.part('sources', `source:${source.id}`, without(source, 'id'));
  for (const comment of doc.comments) build.part('comments', `comment:${comment.id}`, without(comment, 'id'));
  return out;
}
/** The document the parts make; what is not shared (the file it came from) stays as `own` has it. */
export function outlineDocument(outline: Outline, own: StudioDocument): StudioDocument {
  const root = outline.parts.get(ROOT)!.fields, runs = (id: string) => { const list = outline.parts.get(id)!.texts.words ?? []; return list.length ? list : [{ text: '' }]; };
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  const blocks = (outline.lists.get('blocks') ?? []).map((id): DocBlock => {
    const { fields } = outline.parts.get(id)!, align = fields.align ? { align: fields.align as never } : {};
    switch (fields.kind) {
      case 'heading': return { id, kind: 'heading', level: [1, 2, 3, 4].includes(fields.level as number) ? fields.level as 1 : 2, ...align, runs: runs(id) };
      case 'quote': return { id, kind: 'quote', ...align, runs: runs(id) };
      case 'callout': return { id, kind: 'callout', tone: ['info', 'warning', 'evidence'].includes(fields.tone as string) ? fields.tone as 'info' : 'info', ...(text(fields.title) ? { title: fields.title as string } : {}), runs: runs(id) };
      case 'list': { const items = (outline.lists.get(listOf('points', id)) ?? []).map(item => ({ id: item, runs: runs(item) })); return { id, kind: 'list', ordered: fields.ordered === true, ...(typeof fields.start === 'number' ? { start: fields.start } : {}), items: items.length ? items : [{ id: `${id}-1`, runs: [{ text: '' }] }] }; }
      case 'table': { const { headers, rows } = tableOf(outline, id), full = (cell: TextRun[]) => (cell.length ? cell : [{ text: '' }]); return { id, kind: 'table', headers: (headers.length ? headers : [[]]).map(full), rows: (headers.length ? rows : rows.map(() => [[]])).map(row => row.map(full)) }; }
      case 'live-dataset': if (typeof fields.datasetId === 'string') return { ...fields, id, kind: 'live-dataset', datasetId: fields.datasetId, title: String(fields.title ?? ''), mode: (fields.mode ?? 'latest') as 'latest' }; break;
      case 'divider': return { id, kind: 'divider' };
    }
    return { id, kind: 'paragraph', ...align, runs: runs(id) };
  });
  const listed = (list: string) => (outline.lists.get(list) ?? []).map(id => ({ ...outline.parts.get(id)!.fields, id: id.slice(id.indexOf(':') + 1) }));
  const { subtitle: _subtitle, page: _page, ...kept } = own;
  return { ...kept, title: text(root.title) ?? 'Untitled document', ...(text(root.subtitle) ? { subtitle: root.subtitle as string } : {}),
    blocks: blocks.length ? blocks : [{ id: 'blank', kind: 'paragraph', runs: [{ text: '' }] }],
    citations: listed('sources') as StudioDocument['citations'], comments: listed('comments') as StudioDocument['comments'],
    page: { size: root['page.size'] === 'a4' ? 'a4' : 'letter', orientation: root['page.orientation'] === 'landscape' ? 'landscape' : 'portrait', ...(text(root['page.header']) ? { header: root['page.header'] as string } : {}), ...(text(root['page.footer']) ? { footer: root['page.footer'] as string } : {}) } };
}

// ---------- decks ----------
/** The words of a slide's parts, each joined by letter as in a document. */
const WORDS: Partial<Record<DeckElement['kind'], string[]>> = { text: ['text'], metric: ['label', 'value', 'delta'], shape: ['text'] };
const words = (text: string | undefined): TextRun[] => (text ? [{ text }] : []);
export function deckOutline(deck: DeckDocument, state: OutlineState | null, fresh: () => string): Outline {
  const build = new Builder(state, fresh), { out } = build;
  out.parts.set(ROOT, { list: ROOT, fields: { title: deck.title, aspect: deck.aspect, theme: deck.theme }, texts: {} });
  out.lists.set('slides', []);
  for (const slide of deck.slides) {
    const id = build.part('slides', slide.id, without(slide, 'id', 'title', 'subtitle', 'notes', 'elements'), { title: words(slide.title), subtitle: words(slide.subtitle), notes: words(slide.notes) }), list = listOf('shapes', id);
    out.lists.set(list, []);
    for (const element of slide.elements) {
      const keys = WORDS[element.kind] ?? [], own = element as unknown as Record<string, string>;
      const shape = build.part(list, element.id, without(element, 'id', 'items', 'headers', ...keys, ...(element.kind === 'table' ? ['rows'] : [])), element.kind === 'bullets' ? { points: words(element.items.join('\n')) } : Object.fromEntries(keys.map(key => [key, words(own[key])])));
      if (element.kind === 'table') build.table(shape, element.headers.map(words), element.rows.map(row => row.map(words)));
    }
  }
  return out;
}
export function outlineDeck(outline: Outline, own: DeckDocument): DeckDocument {
  const root = outline.parts.get(ROOT)!.fields;
  const slides = (outline.lists.get('slides') ?? []).map((id): DeckSlide => {
    const { fields, texts } = outline.parts.get(id)!, subtitle = plain(texts.subtitle ?? []);
    return { ...fields, id, layout: (fields.layout ?? 'blank') as DeckSlide['layout'], title: plain(texts.title ?? []), ...(subtitle ? { subtitle } : {}), notes: plain(texts.notes ?? []), elements: (outline.lists.get(listOf('shapes', id)) ?? []).map(item => shapeOf(outline, item)) };
  });
  return { ...own, title: typeof root.title === 'string' && root.title ? root.title : 'Untitled deck', aspect: root.aspect === '4:3' ? '4:3' : '16:9', theme: (root.theme ?? own.theme) as DeckDocument['theme'], slides: slides.length ? slides : [{ id: 'blank', layout: 'blank', title: '', elements: [], notes: '' }] };
}
function shapeOf(outline: Outline, id: string): DeckElement {
  const { fields, texts } = outline.parts.get(id)!, said = (key: string) => plain(texts[key] ?? []), number = (key: string, or: number) => (typeof fields[key] === 'number' ? fields[key] as number : or);
  const base = { ...fields, id, x: number('x', 5), y: number('y', 5), w: number('w', 30), h: number('h', 10) } as Fields & { id: string };
  switch (fields.kind) {
    case 'bullets': return { ...base, items: said('points').split('\n') } as unknown as DeckElement;
    case 'metric': return { ...base, label: said('label'), value: said('value'), ...(said('delta') ? { delta: said('delta') } : {}) } as unknown as DeckElement;
    case 'table': { const { headers, rows } = tableOf(outline, id); return { ...base, headers: headers.map(plain), rows: rows.map(row => row.map(plain)) } as unknown as DeckElement; }
    case 'shape': return { ...base, ...(said('text') ? { text: said('text') } : {}) } as unknown as DeckElement;
    case 'live-dataset': return base as unknown as DeckElement;
    default: return { ...base, kind: 'text', text: said('text') } as unknown as DeckElement;
  }
}
