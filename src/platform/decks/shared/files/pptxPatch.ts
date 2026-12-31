import { matchLines } from '../../../sheets/shared/files/lineMatch';
import { setCoreTitle } from '../../../sheets/shared/files/xlsxPatch';
import type { PackageSource } from '../../../sheets/shared/files/xlsxRead';
import { applyXmlEdits, xmlChild, xmlChildren, xmlEscapeAttr, xmlEscapeText, xmlTagWith, xmlTree, type XmlEdit, type XmlSourceElement } from '../../../sheets/shared/xml';
import { elementWith, flowEdits, patchInline, type FlowLine, type InlinePiece } from '../../../studio/originals/shared/inlinePatch';
import { insertInside, PackageParts, type PatchedParts, type SaveLoss } from '../../../studio/originals/shared/packageParts';
import type { DeckDocument, DeckElement, DeckSlide } from '../deckModel';
import { deckIds, withDeckIds } from './deckIds';
import { newPptxTrace, readPptx, type PptxTrace, type ShapePlace } from './pptxTranslator';

/** Saving a slide deck back into the .pptx file it came from (21 Dec 2026). The file is read again and compared with the
 * deck, slide by slide and shape by shape. Slides that did not change stay byte for byte; in a changed one only the
 * words, places and shapes that differ are written, so its pictures, charts, animations, master, theme and fonts stay. */

export { deckIds, withDeckIds };
export type DeckPatchOptions = { ids?: readonly string[]; now?: Date };
export type DeckPatched = PatchedParts & { before: DeckDocument };
const PRESENTATION = 'ppt/presentation.xml', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', TYPE = 'application/vnd.openxmlformats-officedocument.presentationml';
const NAMES = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const P_ORDER = ['lnSpc', 'spcBef', 'spcAft', 'buClrTx', 'buClr', 'buSzTx', 'buSzPct', 'buSzPts', 'buFontTx', 'buFont', 'buNone', 'buAutoNum', 'buChar', 'buBlip', 'tabLst', 'defRPr', 'extLst'];
const R_ORDER = ['ln', 'noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill', 'effectLst', 'effectDag', 'highlight', 'uLnTx', 'uLn', 'uFillTx', 'uFill', 'latin', 'ea', 'cs', 'sym', 'hlinkClick', 'hlinkMouseOver', 'rtl', 'extLst'];
const kindOf = (type: string) => type.slice(type.lastIndexOf('/') + 1);

type Look = { fontSize?: number; bold?: boolean; italic?: boolean; align?: string; color?: string };
type OldSlide = PptxTrace['slides'][number];

export function patchPptx(pkg: PackageSource, deck: DeckDocument, options: DeckPatchOptions = {}): DeckPatched {
  const trace = newPptxTrace(), before = readPptx(pkg, { id: deck.id, name: deck.source?.name, trace });
  withDeckIds(before, options.ids);
  const parts = new PackageParts(pkg), losses: SaveLoss[] = [];
  const lose = (what: string, detail: string) => { if (!losses.some(item => item.what === what && item.detail === detail)) losses.push({ what, detail }); };
  const root = xmlTree(parts.text(PRESENTATION)!);
  if (root.name !== 'p:presentation' || !root.ns.startsWith('http://schemas.openxmlformats.org/')) throw new Error('This file is written in a form of the format that this app does not write back. Save it as a new file instead.');
  if (deck.aspect !== before.aspect) lose('Slide size', 'The file keeps its own slide size.');
  if (deck.theme !== before.theme) lose('Slide design', 'The file keeps its own design. The colours chosen here stay in this app.');

  const bySlide = new Map(before.slides.map((slide, index) => [slide.id, trace.slides[index]]));
  matchByTitle(deck, before, bySlide, trace);
  const paths: string[] = [];
  for (const slide of deck.slides) {
    const old = bySlide.get(slide.id);
    for (const element of slide.elements) if (element.kind === 'live-dataset') lose('Live data', `“${element.title}” is written as its name. The live table stays in this app.`);
    if (old) { new SlideWork(parts, trace, old, lose).patch(slide); paths.push(old.path); }
    else paths.push(addSlide(parts, trace, slide, paths[paths.length - 1] ?? trace.slides[0]?.path));
  }
  const kept = new Set(paths);
  for (const old of trace.slides) if (!kept.has(old.path)) {
    if (/<p:pic\b|<p:graphicFrame\b[^]*?drawingml\/2006\/(?:chart|diagram)/.test(old.text)) lose('Pictures and charts', `The slide “${old.slide.title || 'without a title'}” that you removed also held pictures or charts.`);
    for (const rel of parts.relations(old.path)) if (kindOf(rel.type) === 'notesSlide') parts.remove(rel.path);
  }
  orderSlides(parts, trace, paths);
  if (deck.title !== before.title) setCoreTitle(parts, deck.title, options.now ?? new Date());
  return { changes: parts.changes, losses, before };
}
/** A slide with an id that the file's list does not know is the one with the same title at the first free place. When none
 * is known by id, it can also be the one at the same place. */
function matchByTitle(deck: DeckDocument, before: DeckDocument, bySlide: Map<string, OldSlide>, trace: PptxTrace) {
  const known = new Set(deck.slides.filter(slide => bySlide.has(slide.id)).map(slide => slide.id)), free = new Set(before.slides.flatMap((slide, index) => (known.has(slide.id) ? [] : [index])));
  if (!free.size) return;
  deck.slides.forEach((slide, place) => {
    if (known.has(slide.id)) return;
    const index = [place, ...free].find(at => free.has(at) && before.slides[at].title === slide.title && (!known.size || slide.title.trim())) ?? (!known.size && deck.slides.length === before.slides.length && free.has(place) ? place : undefined);
    if (index === undefined) return;
    free.delete(index); bySlide.set(slide.id, trace.slides[index]);
    const was = before.slides[index];
    if (was.elements.length === slide.elements.length) was.elements.forEach((element, at) => { if (element.kind === slide.elements[at].kind) element.id = slide.elements[at].id; });
  });
}

class SlideWork {
  private readonly source: string;
  private readonly edits: XmlEdit[] = [];
  constructor(private readonly parts: PackageParts, private readonly trace: PptxTrace, private readonly old: OldSlide, private readonly lose: (what: string, detail: string) => void) { this.source = old.text; }
  private slice(element: XmlSourceElement) { return this.source.slice(element.start, element.end); }

  patch(slide: DeckSlide) {
    const { old, edits, trace } = this, was = old.slide, added: string[] = [];
    if (slide.title !== was.title) { if (old.title) edits.push(...this.oneText(xmlChild(old.title, 'txBody')!, slide.title)); else if (slide.title) added.push(titleShape(this.nextId(), slide.title, 'title', trace.size)); }
    if ((slide.subtitle ?? '') !== (was.subtitle ?? '')) { if (old.subtitle) edits.push(...this.oneText(xmlChild(old.subtitle, 'txBody')!, slide.subtitle ?? '')); else if (slide.subtitle) added.push(titleShape(this.nextId(), slide.subtitle, 'subTitle', trace.size)); }
    const byId = new Map(was.elements.map(element => [element.id, element]));
    const lines: FlowLine[] = slide.elements.map(element => {
      const own = byId.get(element.id), from = own && old.elements.get(own);
      if (!own || !from || own.kind !== element.kind) return { xml: newShape(element, this.nextId(), trace.size) };
      const changes = this.shape(from.el, from.place, own, element);
      return { element: from.el, ...(changes.length ? { xml: applyXmlEdits(this.slice(from.el), changes.map(edit => ({ start: edit.start - from.el.start, end: edit.end - from.el.start, text: edit.text }))) } : {}) };
    });
    const tree = old.tree;
    if (tree) {
      const olds = was.elements.map(element => old.elements.get(element)!.el), holders = new Map<XmlSourceElement, XmlSourceElement>();
      const hold = (element: XmlSourceElement, top: XmlSourceElement) => { holders.set(element, top); if (element.local === 'grpSp') element.children.forEach(child => hold(child, top)); };
      tree.children.forEach(child => hold(child, child));
      const end = xmlChild(tree, 'extLst')?.start ?? tree.closeStart;
      // A group keeps its pictures when a text in it goes: it is never taken out as a whole.
      const flow = flowEdits(this.source, olds, lines, element => holders.get(element) ?? element, end);
      const groups = new Set(tree.children.filter(child => child.local === 'grpSp'));
      const inGroup = (edit: XmlEdit) => edit.text === '' && [...groups].find(group => group.start === edit.start && group.end === edit.end);
      for (const edit of flow) { const group = inGroup(edit); if (group) edits.push(...olds.filter(element => holders.get(element) === group).map(element => ({ start: element.start, end: element.end, text: '' }))); else edits.push(edit); }
      if (added.length) edits.push({ start: end, end, text: added.join('') });
    }
    if (edits.length) this.parts.set(old.path, applyXmlEdits(this.source, edits));
    if (slide.notes.trim() !== was.notes.trim()) setNotes(this.parts, old.path, old.notes, slide.notes.trim());
  }
  private lastId = 0;
  private nextId() { this.lastId ||= Math.max(1, ...[...this.source.matchAll(/<p:cNvPr\b[^>]*?\sid="(\d+)"/g)].map(match => Number(match[1]))); return ++this.lastId; }

  // ---------- one shape ----------
  private shape(el: XmlSourceElement, place: ShapePlace, was: DeckElement, now: DeckElement): XmlEdit[] {
    const out = this.moved(el, place, was, now);
    if (was.kind === 'table' && now.kind === 'table') return [...out, ...this.table(el, was, now)];
    const body = xmlChild(el, 'txBody');
    if (!body) return out;
    if (was.kind === 'text' && now.kind === 'text') {
      const look: Look = {};
      if ((was.fontSize ?? 18) !== (now.fontSize ?? 18)) look.fontSize = now.fontSize ?? 18;
      if (Boolean(was.bold) !== Boolean(now.bold)) look.bold = Boolean(now.bold);
      if (Boolean(was.italic) !== Boolean(now.italic)) look.italic = Boolean(now.italic);
      if ((was.align ?? 'left') !== (now.align ?? 'left')) look.align = now.align ?? 'left';
      if ((was.color ?? '') !== (now.color ?? '') && now.color) look.color = now.color;
      return [...out, ...(Object.keys(look).length || was.text !== now.text ? this.lines(body, [now.text], look) : [])];
    }
    if (was.kind === 'bullets' && now.kind === 'bullets') {
      if (JSON.stringify(was.items) !== JSON.stringify(now.items) || Boolean(was.ordered) !== Boolean(now.ordered)) out.push(...this.lines(body, now.items.filter(item => item.trim()), {}, Boolean(was.ordered) !== Boolean(now.ordered) ? Boolean(now.ordered) : undefined));
      return out;
    }
    if (was.kind === 'metric' && now.kind === 'metric') {
      const next = [now.label, now.value, ...(now.delta ? [now.delta] : [])];
      if (JSON.stringify([was.label, was.value, was.delta ?? '']) !== JSON.stringify([now.label, now.value, now.delta ?? ''])) out.push(...this.lines(body, next, {}, undefined, true));
      return out;
    }
    if (was.kind === 'shape' && now.kind === 'shape' && (was.text ?? '') !== (now.text ?? '')) out.push(...this.lines(body, [now.text ?? ''], {}));
    return out;
  }
  private moved(el: XmlSourceElement, place: ShapePlace, was: DeckElement, now: DeckElement): XmlEdit[] {
    if (was.x === now.x && was.y === now.y && was.w === now.w && was.h === now.h) return [];
    const frame = el.local === 'graphicFrame', holder = frame ? el : xmlChild(el, 'spPr'), own = xmlChild(holder, 'xfrm'), size = this.trace.size;
    const off = xmlChild(own, 'off'), ext = xmlChild(own, 'ext');
    // The place inside a group is worked out from two points of it.
    const at = (x: number, y: number, cx: number, cy: number) => place({ attrs: { x: String(x), y: String(y) } } as never, { attrs: { cx: String(cx), cy: String(cy) } } as never);
    const zero = at(0, 0, 0, 0), one = at(1000, 1000, 1000, 1000), sx = (one.x - zero.x) / 1000 || 1, sy = (one.y - zero.y) / 1000 || 1;
    const value = (changed: boolean, kept: string | undefined, next: number) => (changed || kept === undefined ? Math.round(next) : kept);
    const x = value(was.x !== now.x, off?.attrs.x, ((now.x / 100) * size.w - zero.x) / sx), y = value(was.y !== now.y, off?.attrs.y, ((now.y / 100) * size.h - zero.y) / sy);
    const cx = value(was.w !== now.w, ext?.attrs.cx, ((now.w / 100) * size.w) / sx), cy = value(was.h !== now.h, ext?.attrs.cy, ((now.h / 100) * size.h) / sy);
    const tag = own ? this.source.slice(own.start, own.openEnd) : frame ? '<p:xfrm>' : '<a:xfrm>', name = own?.name ?? (frame ? 'p:xfrm' : 'a:xfrm');
    const rest = own ? own.children.filter(child => child !== off && child !== ext).map(child => this.slice(child)).join('') : '';
    const xml = `${tag.replace(/\s*\/?>$/, '')}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/>${rest}</${name}>`;
    if (own) return [{ start: own.start, end: own.end, text: xml }];
    if (holder && holder.closeStart === holder.end && !frame) return [{ start: holder.start, end: holder.end, text: `${this.source.slice(holder.start, holder.openEnd).replace(/\s*\/>$/, '')}>${xml}</${holder.name}>` }];
    return holder ? [{ start: holder.openEnd, end: holder.openEnd, text: xml }] : [];
  }

  // ---------- text ----------
  private pieces(paragraph: XmlSourceElement): InlinePiece<XmlSourceElement | undefined>[] {
    return paragraph.children.filter(child => child.local !== 'pPr' && child.local !== 'endParaRPr').map(child => {
      const shown = this.trace.shown.has(child);
      return { path: [], text: !shown ? '' : child.local === 'br' ? '\n' : xmlChild(child, 't')?.text ?? '', style: xmlChild(child, 'rPr'), xml: this.slice(child) };
    });
  }
  private runs(text: string, rPr: string) { return text.split(/(\n)/).filter(Boolean).map(part => (part === '\n' ? '<a:br/>' : `<a:r>${rPr}<a:t>${xmlEscapeText(part)}</a:t></a:r>`)).join(''); }
  /** A paragraph with new words and, when asked, another look for all of them. */
  private paragraph(paragraph: XmlSourceElement, text: string, look: Look = {}, ordered?: boolean, fresh = false): string {
    const pieces = this.pieces(paragraph), was = pieces.map(piece => piece.text).join('');
    const first = pieces.find(piece => piece.text && piece.text !== '\n') ?? pieces.find(piece => piece.text), pPr = xmlChild(paragraph, 'pPr'), end = xmlChild(paragraph, 'endParaRPr');
    const rPrOf = (style: XmlSourceElement | undefined) => this.withLook(style, look, end);
    // Spaces at the ends are not shown; they stay as the file has them.
    const next = fresh ? text : was.trim() === text ? was : text;
    let inner: string;
    if (fresh) inner = this.runs(next, rPrOf(first?.style));
    else if (Object.keys(look).some(key => key !== 'align')) {
      // Every run takes the look; its letters are patched on the changed runs.
      const styled = pieces.map(piece => (piece.text && piece.text !== '\n' ? { ...piece, xml: `<a:r>${rPrOf(piece.style)}<a:t>${xmlEscapeText(piece.text)}</a:t></a:r>` } : piece));
      inner = patchInline(styled, [{ text: next, style: undefined }], this.writer(rPrOf)) ?? styled.map(piece => piece.xml).join('');
    } else inner = patchInline(pieces, [{ text: next, style: undefined }], this.writer(rPrOf)) ?? pieces.map(piece => piece.xml).join('');
    const changes: Record<string, string> = ordered === undefined ? {} : { buNone: '', buBlip: '', buChar: ordered ? '' : '<a:buChar char="•"/>', buAutoNum: ordered ? '<a:buAutoNum type="arabicPeriod"/>' : '' };
    let head = pPr ? this.slice(pPr) : '';
    if (ordered !== undefined) head = elementWith(this.source, pPr, '<a:pPr', changes, P_ORDER);
    if (look.align) { head ||= '<a:pPr/>'; const tag = /^<[^>]+>/.exec(head)![0]; head = xmlTagWith(tag, { algn: { left: 'l', center: 'ctr', right: 'r' }[look.align]! }) + head.slice(tag.length); }
    return `<a:p>${head}${inner}${end ? this.slice(end) : ''}</a:p>`;
  }
  private writer(rPrOf: (style: XmlSourceElement | undefined) => string) {
    return { same: () => true, within: () => [], wrap: (xml: string) => xml, open: () => '', close: () => '', text: (text: string, _style: unknown, base: InlinePiece<XmlSourceElement | undefined> | undefined) => this.runs(text, rPrOf(base?.style)) };
  }
  private withLook(own: XmlSourceElement | undefined, look: Look, end?: XmlSourceElement): string {
    const base = own ? this.slice(own) : end ? this.slice(end).replace(/^<a:endParaRPr/, '<a:rPr').replace(/<\/a:endParaRPr>$/, '</a:rPr>') : '';
    const attrs: Record<string, string | number | null> = {};
    if (look.fontSize) attrs.sz = Math.round(look.fontSize * 100);
    if (look.bold !== undefined) attrs.b = look.bold ? 1 : 0;
    if (look.italic !== undefined) attrs.i = look.italic ? 1 : 0;
    if (!Object.keys(attrs).length && !look.color) return base;
    let xml = look.color ? elementWith(this.source, own, '<a:rPr', { noFill: '', gradFill: '', blipFill: '', pattFill: '', grpFill: '', solidFill: `<a:solidFill><a:srgbClr val="${xmlEscapeAttr(look.color.replace('#', '').toUpperCase())}"/></a:solidFill>` }, R_ORDER) : base || '<a:rPr/>';
    const tag = /^<[^>]+>/.exec(xml)![0];
    xml = xmlTagWith(tag, attrs) + xml.slice(tag.length);
    return xml;
  }
  /** The paragraphs of a text with new lines; a new one looks like the one before it. `all`: empty ones count too. */
  private lines(body: XmlSourceElement, next: readonly string[], look: Look, ordered?: boolean, all = false): XmlEdit[] {
    const paragraphs = xmlChildren(body, 'p'), textOf = (item: XmlSourceElement) => this.pieces(item).map(piece => piece.text).join('').trim();
    const shown = paragraphs.map(item => ({ item, text: textOf(item) })).filter(entry => all || entry.text), out: XmlEdit[] = [];
    const map = shown.length === next.length ? undefined : matchLines(shown.map(entry => entry.text), next.map(line => line.trim()));
    const used = new Set<number>();
    let last = shown[0]?.item ?? paragraphs[0];
    next.forEach((line, index) => {
      const from = map ? map.before(index) : index, own = from >= 0 && from < shown.length && !used.has(from) ? shown[from] : undefined;
      if (own) {
        used.add(from); last = own.item;
        if (own.text !== line || Object.keys(look).length || ordered !== undefined) out.push({ start: own.item.start, end: own.item.end, text: this.paragraph(own.item, line, look, ordered) });
      } else out.push({ start: last ? last.end : body.closeStart, end: last ? last.end : body.closeStart, text: last ? this.paragraph(last, line, look, ordered, true) : `<a:p>${this.runs(line, '')}</a:p>` });
    });
    // A text needs one paragraph; the last one is only emptied.
    const gone = shown.filter((_, index) => !used.has(index));
    gone.forEach((entry, index) => out.push(!next.length && index === 0 ? { start: entry.item.start, end: entry.item.end, text: this.paragraph(entry.item, '', look) } : { start: entry.item.start, end: entry.item.end, text: '' }));
    return out;
  }
  /** Text our editor holds as one line, which the file may have in several paragraphs. */
  private oneText(body: XmlSourceElement, next: string): XmlEdit[] {
    const shown = xmlChildren(body, 'p').filter(item => this.pieces(item).some(piece => piece.text.trim()));
    if (!shown.length) { const first = xmlChild(body, 'p'); return first ? [{ start: first.start, end: first.end, text: this.paragraph(first, next, {}, undefined, true) }] : [{ start: body.closeStart, end: body.closeStart, text: `<a:p>${this.runs(next, '')}</a:p>` }]; }
    return shown.map((item, index) => ({ start: item.start, end: item.end, text: index ? '' : this.paragraph(item, next) }));
  }

  // ---------- tables ----------
  private table(el: XmlSourceElement, was: Extract<DeckElement, { kind: 'table' }>, now: Extract<DeckElement, { kind: 'table' }>): XmlEdit[] {
    const table = xmlChild(xmlChild(xmlChild(el, 'graphic'), 'graphicData'), 'tbl')!, rows = xmlChildren(table, 'tr').filter(row => xmlChild(row, 'tc'));
    const before = [was.headers, ...was.rows], width = Math.max(now.headers.length, ...now.rows.map(row => row.length)), after = [now.headers, ...now.rows].map(row => Array.from({ length: width }, (_, column) => row[column] ?? ''));
    const wasWidth = Math.max(...before.map(row => row.length));
    if (JSON.stringify(before.map(row => Array.from({ length: wasWidth }, (_, column) => row[column] ?? ''))) === JSON.stringify(after)) return [];
    const rowMap = matchLines(before.map(row => row.join('\u0001')), after.map(row => row.join('\u0001')));
    const columnKeys = (grid: string[][], count: number) => Array.from({ length: count }, (_, column) => grid.map(row => row?.[column] ?? '').join('\u0001'));
    const columnMap = wasWidth === width ? undefined : matchLines(columnKeys(before, wasWidth), columnKeys(rowMap.same && before.length === after.length ? after : before.map((_, index) => after[rowMap.after(index)] ?? []), width));
    const edits: XmlEdit[] = [];
    const cells = (row: XmlSourceElement, next: string[], had: string[] | undefined): XmlEdit[] => {
      const list = xmlChildren(row, 'tc'), out: XmlEdit[] = [];
      let last = list[0];
      next.forEach((text, column) => {
        const from = columnMap ? columnMap.before(column) : column, own = from >= 0 ? list[from] : undefined;
        if (own) { last = own; if (!had || (had[from] ?? '') !== text) out.push(...this.oneText(xmlChild(own, 'txBody')!, text)); return; }
        if (from >= 0 && from < wasWidth) { if (text) this.lose('Table', 'Text in a table cell that is joined with the one beside it in the file is not written.'); return; }
        const tag = xmlTagWith(this.source.slice(last.start, last.openEnd), { gridSpan: null, rowSpan: null, hMerge: null, vMerge: null }), edit = this.oneText(xmlChild(last, 'txBody')!, text);
        out.push({ start: last.end, end: last.end, text: tag + applyXmlEdits(this.source.slice(last.openEnd, last.end), edit.map(item => ({ start: item.start - last.openEnd, end: item.end - last.openEnd, text: item.text }))) });
      });
      if (columnMap) list.forEach((cell, column) => { if (columnMap.after(column) < 0) out.push({ start: cell.start, end: cell.end, text: '' }); });
      return out;
    };
    const kept = new Set<number>();
    let last = rows[0];
    after.forEach((row, index) => {
      const from = rowMap.before(index), own = from >= 0 ? rows[from] : undefined;
      if (own) { kept.add(from); last = own; edits.push(...cells(own, row, before[from])); return; }
      const like = last === rows[0] && rows[1] ? rows[1] : last;
      edits.push({ start: last.end, end: last.end, text: applyXmlEdits(this.slice(like), cells(like, row, undefined).map(edit => ({ start: edit.start - like.start, end: edit.end - like.start, text: edit.text }))).replace(/<a:extLst>[^]*?<\/a:extLst>(?=<\/a:tr>$)/, '') });
    });
    rows.forEach((row, index) => { if (!kept.has(index)) edits.push({ start: row.start, end: row.end, text: '' }); });
    const columns = xmlChildren(xmlChild(table, 'tblGrid'), 'gridCol');
    if (columnMap && columns.length === wasWidth) {
      let from = columns[0];
      for (let column = 0; column < width; column++) { const at = columnMap.before(column); if (at >= 0) from = columns[at]; else edits.push({ start: from.end, end: from.end, text: `<a:gridCol w="${from.attrs.w ?? 1_000_000}"/>` }); }
      columns.forEach((item, column) => { if (columnMap.after(column) < 0) edits.push({ start: item.start, end: item.end, text: '' }); });
    }
    return edits;
  }
}

// ---------- new shapes and slides ----------
type Size = { w: number; h: number };
const frameXml = (element: { x: number; y: number; w: number; h: number }, size: Size) => `<a:off x="${Math.round((element.x / 100) * size.w)}" y="${Math.round((element.y / 100) * size.h)}"/><a:ext cx="${Math.round((element.w / 100) * size.w)}" cy="${Math.round((element.h / 100) * size.h)}"/>`;
function titleShape(id: number, text: string, kind: 'title' | 'subTitle', size: Size): string {
  const place = kind === 'title' ? { x: 6, y: 6, w: 88, h: 13 } : { x: 6, y: 50, w: 88, h: 14 };
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${kind === 'title' ? 'Title' : 'Subtitle'}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${kind}"${kind === 'subTitle' ? ' idx="1"' : ''}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm>${frameXml(place, size)}</a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${xmlEscapeText(text)}</a:t></a:r></a:p></p:txBody></p:sp>`;
}
/** A shape made here, in the file's own colours. */
function newShape(element: DeckElement, id: number, size: Size): string {
  const frame = frameXml(element, size), run = (text: string, attrs = '', inner = '') => text.split('\n').map(line => `<a:r><a:rPr${attrs}${inner ? `>${inner}</a:rPr>` : '/>'}<a:t>${xmlEscapeText(line)}</a:t></a:r>`).join('<a:br/>');
  const shape = (name: string, body: string, card: boolean) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${card ? '' : ' txBox="1"'}/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${frame}</a:xfrm><a:prstGeom prst="${card ? 'roundRect' : 'rect'}"><a:avLst/></a:prstGeom>${card ? '<a:solidFill><a:schemeClr val="bg2"/></a:solidFill>' : '<a:noFill/>'}</p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${body}</p:txBody></p:sp>`;
  const ink = '<a:solidFill><a:schemeClr val="tx1"/></a:solidFill>';
  switch (element.kind) {
    case 'text': return shape('Text', `<a:p>${element.align && element.align !== 'left' ? `<a:pPr algn="${element.align === 'center' ? 'ctr' : 'r'}"/>` : ''}${run(element.text, ` sz="${Math.round((element.fontSize ?? 18) * 100)}"${element.bold ? ' b="1"' : ''}${element.italic ? ' i="1"' : ''}`, element.color ? `<a:solidFill><a:srgbClr val="${xmlEscapeAttr(element.color.replace('#', '').toUpperCase())}"/></a:solidFill>` : '')}</a:p>`, false);
    case 'bullets': return shape('Bullets', (element.items.some(item => item.trim()) ? element.items.filter(item => item.trim()) : ['']).map(item => `<a:p><a:pPr marL="285750" indent="-285750">${element.ordered ? '<a:buAutoNum type="arabicPeriod"/>' : '<a:buChar char="•"/>'}</a:pPr>${item ? run(item, ' sz="1800"') : ''}</a:p>`).join(''), false);
    case 'metric': return shape('Metric', [[element.label, ' sz="1300"'], [element.value, ' sz="2800" b="1"'], ...(element.delta ? [[element.delta, ' sz="1400"']] : [])].map(([text, attrs]) => `<a:p>${text ? run(text, attrs, ink) : ''}</a:p>`).join(''), true);
    case 'shape': return shape('Callout', `<a:p>${run(element.text ?? '', ' sz="1800"', ink)}</a:p>`, true);
    case 'live-dataset': return shape('LiveDataset', `<a:p>${run(`[Live Dataset: ${element.title}]`, ' sz="1600" b="1"', ink)}</a:p>`, true);
    case 'table': {
      const rows = [element.headers, ...element.rows], columns = Math.max(...rows.map(row => row.length), 1), width = Math.floor(((element.w / 100) * size.w) / columns), height = Math.max(360_000, Math.floor(((element.h / 100) * size.h) / rows.length));
      return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${frame}</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${`<a:gridCol w="${width}"/>`.repeat(columns)}</a:tblGrid>${rows.map((row, index) => `<a:tr h="${height}">${Array.from({ length: columns }, (_, column) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${row[column] ? run(row[column], ` sz="1400"${index ? '' : ' b="1"'}`) : ''}</a:p></a:txBody><a:tcPr/></a:tc>`).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    }
  }
}
function addSlide(parts: PackageParts, trace: PptxTrace, slide: DeckSlide, beside: string | undefined): string {
  const path = parts.free('ppt/slides/slide', '.xml');
  let id = 1;
  const shapes = [...(slide.title ? [titleShape(++id, slide.title, 'title', trace.size)] : []), ...(slide.subtitle ? [titleShape(++id, slide.subtitle, 'subTitle', trace.size)] : []), ...slide.elements.map(element => newShape(element, ++id, trace.size))];
  parts.set(path, `${HEAD}<p:sld ${NAMES}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
  parts.setType(path, `${TYPE}.slide+xml`);
  // The layout with only a title, else an empty one, else that of the slide beside it.
  const layouts = parts.source.names.filter(name => /^ppt\/slideLayouts\/[^/]+\.xml$/i.test(name)), typeOf = (name: string) => /<p:sldLayout\b[^>]*?\stype="(\w+)"/.exec(parts.text(name) ?? '')?.[1];
  const layout = layouts.find(name => typeOf(name) === 'titleOnly') ?? layouts.find(name => typeOf(name) === 'blank') ?? (beside && parts.relations(beside).find(rel => kindOf(rel.type) === 'slideLayout')?.path) ?? layouts[0];
  if (layout) parts.relate(path, `${REL}/slideLayout`, `../slideLayouts/${layout.slice(layout.lastIndexOf('/') + 1)}`);
  if (slide.notes.trim()) setNotes(parts, path, undefined, slide.notes.trim());
  return path;
}
/** The slide list in the deck's order. Slides hidden in the file are not in the deck: each stays after the one it followed. */
function orderSlides(parts: PackageParts, trace: PptxTrace, paths: readonly string[]) {
  const text = parts.text(PRESENTATION)!, root = xmlTree(text), list = xmlChild(root, 'sldIdLst');
  const relations = new Map(parts.relations(PRESENTATION).map(rel => [rel.id, rel.path])), entries = xmlChildren(list, 'sldId').map(item => ({ item, id: item.attrs.id, path: relations.get(item.attrs['r:id'] ?? '') ?? '' }));
  const read = new Set(trace.slides.map(slide => slide.path)), wanted = new Set(paths);
  const next: Array<{ path: string; id?: string; xml: string }> = paths.map(path => { const own = entries.find(entry => entry.path === path); return own ? { path, id: own.id, xml: text.slice(own.item.start, own.item.end) } : { path, xml: '' }; });
  entries.forEach((entry, index) => {
    if (read.has(entry.path) || wanted.has(entry.path)) return;
    let at = -1;
    for (let back = index - 1; back >= 0 && at < 0; back--) at = next.findIndex(item => item.path === entries[back].path);
    next.splice(at + 1, 0, { path: entry.path, id: entry.id, xml: text.slice(entry.item.start, entry.item.end) });
  });
  if (next.length === entries.length && next.every((item, index) => item.path === entries[index].path)) return;
  let id = Math.max(255, ...entries.map(entry => Number(entry.id) || 0));
  for (const item of next) if (!item.xml) { item.id = String(++id); item.xml = `<p:sldId id="${id}" r:id="${parts.relate(PRESENTATION, `${REL}/slide`, item.path.slice('ppt/'.length))}"/>`; }
  const gone = entries.filter(entry => !next.some(item => item.path === entry.path));
  const xml = `<p:sldIdLst>${next.map(item => item.xml).join('')}</p:sldIdLst>`;
  let out = list ? applyXmlEdits(text, [{ start: list.start, end: list.end, text: xml }]) : text.replace(/<\/p:sldMasterIdLst>/, whole => whole + xml);
  // The file's sections and own shows name slides too.
  for (const entry of gone) {
    const relation = entry.item.attrs['r:id'];
    out = out.replace(new RegExp(`<p14:sldId\\b[^>]*\\sid="${entry.id}"[^>]*/>`, 'g'), '').replace(new RegExp(`<p:sld\\s+r:id="${relation}"\\s*/>`, 'g'), '');
    parts.unrelate(PRESENTATION, relation); parts.remove(entry.path);
  }
  if (/<p14:sectionLst\b/.test(out)) next.forEach((item, index) => {
    if (new RegExp(`<p14:sldId\\b[^>]*\\sid="${item.id}"`).test(out)) return;
    const beside = index ? next[index - 1].id : undefined, own = beside && new RegExp(`<p14:sldId\\b[^>]*\\sid="${beside}"[^>]*/>`);
    out = own && own.test(out) ? out.replace(own, whole => `${whole}<p14:sldId id="${item.id}"/>`) : out.replace(/<p14:sldIdLst\s*\/>|<p14:sldIdLst>/, whole => (whole.endsWith('/>') ? `<p14:sldIdLst><p14:sldId id="${item.id}"/></p14:sldIdLst>` : `${whole}<p14:sldId id="${item.id}"/>`));
  });
  parts.set(PRESENTATION, out);
}

// ---------- speaker notes ----------
function setNotes(parts: PackageParts, slide: string, path: string | undefined, notes: string) {
  const lines = notes.split('\n').map(line => line.trim()).filter(Boolean);
  if (path && parts.has(path)) {
    const text = parts.text(path)!, tree = xmlChild(xmlChild(xmlTree(text), 'cSld'), 'spTree');
    const kind = (shape: XmlSourceElement) => xmlChild(xmlChild(xmlChild(shape, 'nvSpPr'), 'nvPr'), 'ph')?.attrs.type ?? '';
    const shapes = xmlChildren(tree, 'sp').filter(shape => !['sldNum', 'sldImg'].includes(kind(shape)) && xmlChild(shape, 'txBody')), own = shapes.find(shape => kind(shape) === 'body') ?? shapes[0];
    if (own) {
      const body = xmlChild(own, 'txBody')!, paragraphs = xmlChildren(body, 'p'), slice = (item: XmlSourceElement) => text.slice(item.start, item.end), words = (item: XmlSourceElement): string => (item.local === 'br' ? '\n' : item.text + item.children.map(words).join('')).trim();
      const map = matchLines(paragraphs.map(words), lines), edits: XmlEdit[] = [];
      const written = lines.map((line, index) => {
        const from = map.before(index), same = from >= 0 && paragraphs[from] && words(paragraphs[from]) === line ? paragraphs[from] : undefined;
        if (same) return slice(same);
        const like = paragraphs[from] ?? paragraphs[0], rPr = xmlChild(xmlChild(like, 'r'), 'rPr'), pPr = xmlChild(like, 'pPr');
        return `<a:p>${pPr ? slice(pPr) : ''}<a:r>${rPr ? slice(rPr) : ''}<a:t>${xmlEscapeText(line)}</a:t></a:r></a:p>`;
      });
      edits.push({ start: paragraphs[0]?.start ?? body.closeStart, end: paragraphs[paragraphs.length - 1]?.end ?? body.closeStart, text: written.join('') || '<a:p/>' });
      // Another shape's words were read as notes too: they are in the first one now.
      for (const other of shapes) if (other !== own && words(other)) { const at = xmlChild(other, 'txBody')!, all = xmlChildren(at, 'p'); if (all.length) edits.push({ start: all[0].start, end: all[all.length - 1].end, text: '<a:p/>' }); }
      parts.edit(path, edits);
      return;
    }
  }
  if (!lines.length) return;
  const target = parts.free('ppt/notesSlides/notesSlide', '.xml');
  parts.set(target, `${HEAD}<p:notes ${NAMES}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${lines.map(line => `<a:p><a:r><a:t>${xmlEscapeText(line)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`);
  parts.setType(target, `${TYPE}.notesSlide+xml`);
  const name = target.slice(target.lastIndexOf('/') + 1);
  parts.relate(slide, `${REL}/notesSlide`, `../notesSlides/${name}`);
  parts.relate(target, `${REL}/slide`, `../slides/${slide.slice(slide.lastIndexOf('/') + 1)}`);
  parts.relate(target, `${REL}/notesMaster`, `../notesMasters/${notesMaster(parts)}`);
}
/** The deck's master for notes pages; made, with the deck's own theme, when the file has none. */
function notesMaster(parts: PackageParts): string {
  const own = parts.relations(PRESENTATION).find(rel => kindOf(rel.type) === 'notesMaster')?.path;
  if (own) return own.slice(own.lastIndexOf('/') + 1);
  const path = parts.free('ppt/notesMasters/notesMaster', '.xml'), name = path.slice(path.lastIndexOf('/') + 1), theme = parts.free('ppt/theme/theme', '.xml');
  const holder = (id: number, title: string, type: string, x: number, y: number, cx: number, cy: number, body: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${title}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${type === 'body' ? ' idx="1"' : ''}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${body}</p:sp>`;
  parts.set(path, `${HEAD}<p:notesMaster ${NAMES}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${holder(2, 'Slide', 'sldImg', 685800, 1143000, 5486400, 3086100, '')}${holder(3, 'Notes', 'body', 685800, 4400550, 5486400, 3600450, '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr/></a:p></p:txBody>')}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`);
  parts.setType(path, `${TYPE}.notesMaster+xml`);
  const source = parts.source.names.find(item => /^ppt\/theme\/theme[^/]*\.xml$/i.test(item));
  if (source) { parts.set(theme, parts.text(source)!); parts.setType(theme, 'application/vnd.openxmlformats-officedocument.theme+xml'); parts.relate(path, `${REL}/theme`, `../theme/${theme.slice(theme.lastIndexOf('/') + 1)}`); }
  const id = parts.relate(PRESENTATION, `${REL}/notesMaster`, `notesMasters/${name}`), text = parts.text(PRESENTATION)!;
  const list = `<p:notesMasterIdLst><p:notesMasterId r:id="${id}"/></p:notesMasterIdLst>`, after = xmlChild(xmlTree(text), 'sldMasterIdLst');
  parts.set(PRESENTATION, after ? text.slice(0, after.end) + list + text.slice(after.end) : insertInside(text, list));
  return name;
}

// ---------- reading back ----------
/** What a saved deck reads back as, compared with the deck. `serious` differences are words: such a file is not kept. */
export function deckDifferences(saved: DeckDocument, deck: DeckDocument): { serious: string[]; minor: string[] } {
  const serious: string[] = [], minor = new Set<string>();
  if (saved.slides.length !== deck.slides.length) return { serious: ['the number of slides'], minor: [] };
  const words = (slide: DeckSlide) => [slide.title, slide.subtitle ?? '', slide.notes, ...slide.elements.flatMap(element => (element.kind === 'text' ? [element.text] : element.kind === 'bullets' ? element.items : element.kind === 'metric' ? [element.label, element.value, element.delta ?? ''] : element.kind === 'table' ? [...element.headers, ...element.rows.flat()] : element.kind === 'shape' ? [element.text ?? ''] : [`[Live Dataset: ${element.title}]`]))]
    .flatMap(text => text.split('\n')).map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean).sort().join('\n');
  deck.slides.forEach((slide, index) => {
    const back = saved.slides[index];
    if (words(back) !== words(slide)) serious.push(`slide ${index + 1}`);
    else if (back.title !== slide.title.trim() && back.title !== slide.title) minor.add('a slide title');
    else if (back.elements.length !== slide.elements.filter(element => element.kind !== 'bullets' || element.items.some(item => item.trim())).length) minor.add('an empty box');
  });
  return { serious, minor: [...minor] };
}
