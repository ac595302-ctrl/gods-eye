import { insertInside, PackageParts, type PatchedParts, type SaveLoss } from '../../../studio/originals/shared/packageParts';
import { fileFormula } from '../formula/print';
import { referencePieces } from '../formula/references';
import { hasCalendarDate } from '../format';
import type { Scalar } from '../formula/values';
import {
  areaText, cellAddress, parseAddress, parseArea, scalarToStored, sheetDocumentWorkbook, storedToScalar,
  type CellStyle, type SheetCell, type SheetData, type SheetDocument, type SheetLine, type SheetTable, type StoredScalar,
} from '../sheetDocument';
import type { Workbook } from '../workbook';
import { applyXmlEdits, xmlChild, xmlChildren, xmlDecode, xmlEscapeAttr, xmlEscapeText, xmlScan, xmlTagWith, xmlTree, type XmlEdit, type XmlSourceElement } from '../xml';
import { matchLines, moveSpan, SAME_LINES, type LineMap } from './lineMatch';
import { NS, relsPathOf } from './spreadsheetMl';
import { newXlsxTrace, readXlsx, SheetFileError, type PackageSource } from './xlsxRead';
import { stableKey, withNamespace, XlsxStylePatch } from './xlsxStylePatch';
import { cellXml, prefixUnreadFormula, quoteSheet, sheetGrid, writeXlsx, XLSX_CONTENT_TYPES } from './xlsxWrite';

/** Saving a workbook back into the .xlsx file it came from (21 Dec 2026). The file is read again, compared with the
 * Sheet, and only what differs is written over it: a cell typed anew, a look, a merged area. Every other row, sheet and
 * part stays character for character, so charts, pictures, pivots, macros and whatever this Sheet does not know stay.
 * Rows and columns put in or taken out move what the file keeps beside them (charts and the cells they read). */

export type XlsxPatchOptions = {
  /** The document's sheet ids in the file's sheet order, from when the two were last alike (default s1, s2, …). */
  sheetIds?: readonly string[];
  now?: Date;
};
export type XlsxPatched = PatchedParts & { before: SheetDocument };

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** A worksheet's elements in the order the format asks for. */
const ORDER = ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter', 'sortState',
  'dataConsolidate', 'customSheetViews', 'mergeCells', 'phoneticPr', 'conditionalFormatting', 'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter',
  'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls',
  'webPublishItems', 'tableParts', 'extLst'];
const RULES_EXT = '{78C0D931-6437-407D-A8EE-F0AAD7539E65}', VALIDATIONS_EXT = '{CCE6A557-97BC-4B89-ADB6-D9C93CAAB3DF}';
const kindOf = (type: string) => type.slice(type.lastIndexOf('/') + 1);
const same = (a: unknown, b: unknown) => stableKey(a ?? null) === stableKey(b ?? null);
/** A table without what only this app keeps for it. */
const fileTable = (table: SheetTable) => ({ ...table, id: undefined, totals: table.totals || undefined, buttons: table.buttons,
  fields: Object.fromEntries(Object.entries(table.fields ?? {}).flatMap(([key, field]) => (field.filter ? [[key, field.filter]] : []))) });

type SheetMove = { from: string; to: string | null; rows: LineMap; columns: LineMap };

export function patchXlsx(pkg: PackageSource, doc: SheetDocument, options: XlsxPatchOptions = {}): XlsxPatched {
  const trace = newXlsxTrace();
  const before = readXlsx(pkg, { id: doc.id, name: doc.source?.name, trace });
  options.sheetIds?.forEach((id, index) => { if (before.sheets[index]) before.sheets[index].id = id; });
  const parts = new PackageParts(pkg);
  if (xmlTree(parts.text(trace.workbook)!).ns === NS.strictMain) throw new SheetFileError('This file uses the strict form of the format, which this app does not write back. Save it as a new file instead.');
  const losses: SaveLoss[] = [];
  const lose = (what: string, detail: string) => { if (!losses.some(item => item.what === what && item.detail === detail)) losses.push({ what, detail }); };
  const unread = (part: string) => before.fidelity?.some(note => note.part === part && note.status === 'not-kept');
  const workbook = sheetDocumentWorkbook(doc);
  const styles = new XlsxStylePatch(parts, trace.styles ?? 'xl/styles.xml', doc.font ?? before.font);
  const looks = new Looks(before, doc, trace.formats, styles);

  const wasById = new Map(before.sheets.map((sheet, index) => [sheet.id, { sheet, index }]));
  const moves: SheetMove[] = [];
  const pieces = elementPieces(doc, workbook, styles, lose);
  const added: Array<{ sheet: SheetData; path: string }> = [];
  let cellsChanged = false;
  doc.sheets.forEach((sheet, index) => {
    const was = wasById.get(sheet.id);
    let path: string, old: SheetData, text: string;
    if (was) { ({ path } = trace.sheets[was.index]); old = was.sheet; text = parts.text(path)!; }
    else {
      path = parts.free('xl/worksheets/sheet', '.xml'); old = { id: sheet.id, name: sheet.name, cells: {} };
      text = `${HEAD}<worksheet xmlns="${NS.main}" xmlns:r="${NS.rel}"><sheetData/></worksheet>`;
      parts.set(path, text); parts.setType(path, XLSX_CONTENT_TYPES().worksheet);
      added.push({ sheet, path });
    }
    const active = (doc.active ?? 0) === index, wasActive = was ? (before.active ?? 0) === was.index : false;
    const out = patchSheet({ parts, path, text, old, sheet, doc, before, workbook, looks, pieces: () => pieces(index), lose, unread: part => Boolean(unread(part)), date1904: trace.date1904, active, wasActive });
    if (was) moves.push({ from: was.sheet.name, to: sheet.name, rows: out.rows, columns: out.columns });
    if (out.cellsChanged) cellsChanged = true;
  });
  const kept = new Set(doc.sheets.map(sheet => sheet.id));
  before.sheets.forEach((sheet, index) => {
    if (kept.has(sheet.id)) return;
    const path = trace.sheets[index].path;
    if (parts.relations(path).some(rel => ['drawing', 'pivotTable'].includes(kindOf(rel.type)))) lose('Charts and pictures', `The sheet “${sheet.name}” that you removed also held charts, pictures or a pivot table.`);
    for (const rel of parts.relations(path)) if (['table', 'comments', 'threadedComment', 'vmlDrawing'].includes(kindOf(rel.type)) && rel.path) parts.remove(rel.path);
    parts.remove(path);
    moves.push({ from: sheet.name, to: null, rows: SAME_LINES, columns: SAME_LINES });
    cellsChanged = true;
  });
  for (const sheet of doc.sheets) if (sheet.charts?.length) lose('Charts made here', `${sheet.charts.length === 1 ? 'The chart' : `The ${sheet.charts.length} charts`} you made on “${sheet.name}” ${sheet.charts.length === 1 ? 'stays' : 'stay'} in this app. The file keeps its own charts.`);

  if (moves.some(move => move.from !== move.to || !move.rows.same || !move.columns.same)) followMoves(parts, moves);
  patchWorkbook({ parts, path: trace.workbook, doc, before, relations: trace.sheets.map(item => item.relation), added, cellsChanged });
  if (doc.title !== before.title) setCoreTitle(parts, doc.title, options.now ?? new Date());
  styles.finish();
  return { changes: parts.changes, losses, before };
}

// ---------- looks ----------
/** The file's cell format for each of the document's styles. */
class Looks {
  private readonly byKey = new Map<string, number>();
  private readonly oldKeys: string[];
  readonly newKeys: string[];
  constructor(private readonly before: SheetDocument, private readonly doc: SheetDocument, formats: ReadonlyMap<number, number>, private readonly styles: XlsxStylePatch) {
    this.oldKeys = before.styles.map(stableKey);
    this.newKeys = doc.styles.map(stableKey);
    for (const [style, format] of formats) if (!this.byKey.has(this.oldKeys[style])) this.byKey.set(this.oldKeys[style], format);
  }
  keyBefore(style: number | undefined) { return this.oldKeys[style ?? 0]; }
  equal(old: number | undefined, next: number | undefined) { return this.oldKeys[old ?? 0] === this.newKeys[next ?? 0]; }
  /** The format to write for a style; `base` is the format the cell has now and `old` the style it showed. */
  of(style: number | undefined, base = 0, old = 0): number {
    if (this.equal(old, style)) return base;
    const key = this.newKeys[style ?? 0];
    let format = this.byKey.get(key);
    if (format === undefined) { format = this.styles.format(this.doc.styles[style ?? 0] ?? {}, base, (this.before.styles[old] ?? {}) as CellStyle); this.byKey.set(key, format); }
    return format;
  }
}

/** The elements beside the cells, as our writer makes them, made once and only when a sheet needs one. */
function elementPieces(doc: SheetDocument, workbook: Workbook, styles: XlsxStylePatch, lose: (what: string, detail: string) => void) {
  let made: { parts: Map<string, string>; dxfs: string[] } | undefined;
  const make = () => {
    if (made) return made;
    const light: SheetDocument = { ...doc, sheets: doc.sheets.map(sheet => ({ ...sheet, cells: Object.fromEntries(Object.entries(sheet.cells).filter(([, cell]) => cell.link || cell.note).map(([address, cell]) => [address, { link: cell.link, note: cell.note }])) })) };
    const written = writeXlsx(light, { workbook });
    for (const note of written.fidelity) if (note.status === 'not-kept' && note.part !== 'Column meanings') lose(note.part, note.detail);
    const parts = new Map(written.parts), stylesText = parts.get('xl/styles.xml')!, root = xmlTree(stylesText);
    made = { parts, dxfs: xmlChildren(xmlChild(root, 'dxfs'), 'dxf').map(item => ruleLookBody(item, stylesText, styles)) };
    return made;
  };
  return (index: number) => {
    const { parts, dxfs } = make();
    const path = `xl/worksheets/sheet${index + 1}.xml`, text = parts.get(path)!, root = xmlTree(text);
    const relations = new Map(xmlChildren(parts.has(relsPathOf(path)) ? xmlTree(parts.get(relsPathOf(path))!) : undefined, 'Relationship').map(item => [item.attrs.Id, item.attrs]));
    const slice = (local: string) => root.children.filter(item => item.local === local).map(item => text.slice(item.start, item.end)).join('');
    const ext = (uri: string) => (xmlChild(root, 'extLst')?.children ?? []).filter(item => (item.attrs.uri ?? '').toUpperCase() === uri).map(item => text.slice(item.start, item.end)).join('');
    /** A rule names its look by its place in the styles part: the looks are added to the file's own list. */
    const withLooks = (xml: string) => xml.replace(/ dxfId="(\d+)"/g, (_whole, id: string) => ` dxfId="${styles.ruleLook(dxfs[Number(id)] ?? '')}"`);
    return { slice, ext, withLooks, relations, part: (target: string) => parts.get(`xl/${target.replace(/^\.\.\//, '')}`) };
  };
}
type Pieces = ReturnType<ReturnType<typeof elementPieces>>;

/** A rule's look with its number format numbered in the file it goes to. */
function ruleLookBody(dxf: XmlSourceElement, text: string, styles: XlsxStylePatch): string {
  return dxf.children.map(item => (item.local === 'numFmt' ? `<numFmt numFmtId="${styles.numberFormat(item.attrs.formatCode)}" formatCode="${xmlEscapeAttr(item.attrs.formatCode ?? 'General')}"/>` : text.slice(item.start, item.end))).join('');
}

// ---------- one sheet ----------
type RowRange = { start: number; openEnd: number; closeStart: number; end: number };
type Layout = {
  root: { start: number; openEnd: number; name: string };
  children: Array<{ local: string; start: number; openEnd: number; closeStart: number; end: number }>;
  rows: Map<number, RowRange>;
  /** Formulas several cells share: the cell that holds the text, and the rows and cells that only point at it. */
  shared: Map<string, { master: string; cells: string[] }>;
};

/** Where a worksheet's elements, rows and shared formulas stand, found in one pass. */
function sheetLayout(text: string): Layout {
  const out: Layout = { root: { start: 0, openEnd: 0, name: '' }, children: [], rows: new Map(), shared: new Map() };
  let depth = 0, inData = false, row = -1, column = -1, address = '', open: RowRange | null = null;
  xmlScan(text, {
    open(element) {
      depth++;
      if (depth === 1) out.root = { start: element.start, openEnd: element.end, name: element.name };
      else if (depth === 2) { out.children.push({ local: element.local, start: element.start, openEnd: element.end, closeStart: element.end, end: element.end }); inData = element.local === 'sheetData'; }
      else if (inData && depth === 3 && element.local === 'row') { row = element.attrs.r ? Number(element.attrs.r) - 1 : row + 1; column = -1; open = { start: element.start, openEnd: element.end, closeStart: element.end, end: element.end }; out.rows.set(row, open); }
      else if (inData && depth === 4 && element.local === 'c') { const at = element.attrs.r ? parseAddress(element.attrs.r) : null; column = at?.column ?? column + 1; address = cellAddress(row, column); }
      else if (inData && depth === 5 && element.local === 'f' && element.attrs.t === 'shared') {
        const id = element.attrs.si ?? '', known = out.shared.get(id);
        if (element.attrs.ref || !known) out.shared.set(id, { master: address, cells: known?.cells ?? [] }); else known.cells.push(address);
      }
    },
    close(_local, _ns, start, end) {
      if (depth === 2) { const item = out.children[out.children.length - 1]; item.closeStart = start; item.end = end; inData = false; }
      else if (depth === 3 && open) { open.closeStart = start; open.end = end; open = null; }
      depth--;
    },
  });
  return out;
}

type SheetTask = {
  parts: PackageParts; path: string; text: string; old: SheetData; sheet: SheetData; doc: SheetDocument; before: SheetDocument; workbook: Workbook; looks: Looks;
  pieces(): Pieces; lose(what: string, detail: string): void; unread(part: string): boolean; date1904: boolean; active: boolean; wasActive: boolean;
};

function patchSheet(task: SheetTask): { rows: LineMap; columns: LineMap; cellsChanged: boolean } {
  const { parts, path, old, sheet, looks, lose } = task;
  const text = withNamespace(withNamespace(task.text, '', NS.main), 'r', NS.rel);
  const layout = sheetLayout(text);
  const grid = sheetGrid(sheet, task.workbook);
  const { rows, columns } = lineMaps(old, sheet, looks);
  const moved = !rows.same || !columns.same;
  const edits: XmlEdit[] = [];
  const own = (local: string) => layout.children.filter(item => item.local === local);
  const sliceOf = (item: { start: number; end: number }) => text.slice(item.start, item.end);
  /** Writes an element in place of the file's own, or at its place in the format's order. */
  const put = (local: string, xml: string) => {
    const items = own(local);
    if (items.length) { items.forEach((item, index) => edits.push({ start: item.start, end: item.end, text: index ? '' : xml })); return; }
    if (!xml) return;
    const rank = ORDER.indexOf(local);
    const next = layout.children.find(item => { const at = ORDER.indexOf(item.local); return at > rank; });
    const at = next ? next.start : layout.children.length ? layout.children[layout.children.length - 1].end : layout.root.openEnd;
    edits.push({ start: at, end: at, text: xml });
  };

  // Cells.
  const data = patchRows(task, text, layout, grid, rows, columns);
  if (data !== null) put('sheetData', `<sheetData>${data}</sheetData>`);
  if (data !== null) { const area = usedArea(grid.byRow); if (own('dimension').length || area) put('dimension', `<dimension ref="${area ?? 'A1'}"/>`); }

  // The sheet's own settings.
  if (old.tabColor !== sheet.tabColor) {
    const colour = sheet.tabColor ? `<tabColor rgb="FF${sheet.tabColor.slice(1).toUpperCase()}"/>` : '', pr = own('sheetPr')[0];
    if (!pr) put('sheetPr', colour ? `<sheetPr>${colour}</sheetPr>` : '');
    else {
      const tag = text.slice(pr.start, pr.openEnd).replace(/\s*\/?>$/, ''), inner = text.slice(pr.openEnd, pr.closeStart).replace(/<(?:\w+:)?tabColor\b[^>]*?(?:\/>|>[^]*?<\/(?:\w+:)?tabColor>)/, '');
      put('sheetPr', colour + inner ? `${tag}>${colour}${inner}</${tagName(tag)}>` : `${tag}/>`);
    }
  }
  const freezeChanged = !same(old.freeze, sheet.freeze);
  if (freezeChanged || old.gridlines !== sheet.gridlines || old.zoom !== sheet.zoom || task.active !== task.wasActive) {
    const views = own('sheetViews')[0], xml = views ? sliceOf(views) : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
    const root = xmlTree(rootless(text, layout, xml)).children[0], view = root.children.find(item => item.local === 'sheetView');
    if (view) {
      const at = text.slice(layout.root.start, layout.root.openEnd).length, whole = rootless(text, layout, xml);
      const tag = xmlTagWith(whole.slice(view.start, view.openEnd), { showGridLines: sheet.gridlines === false ? 0 : null, zoomScale: sheet.zoom ?? null, zoomScaleNormal: sheet.zoom ?? null, tabSelected: task.active ? 1 : null });
      let inner = whole.slice(view.openEnd, view.closeStart);
      if (freezeChanged) {
        const pane = xmlTree(rootless(text, layout, task.pieces().slice('sheetViews'))).children[0]?.children[0];
        const source = rootless(text, layout, task.pieces().slice('sheetViews'));
        inner = pane ? source.slice(pane.openEnd, pane.closeStart) : '';
      }
      const next = `${tag.replace(/\s*\/?>$/, '')}${inner ? `>${inner}</${view.name}>` : '/>'}`;
      put('sheetViews', applyXmlEdits(whole, [{ start: view.start, end: view.end, text: next }]).slice(at, -`</${layout.root.name}>`.length));
    }
  }
  if (old.defaultColumnWidth !== sheet.defaultColumnWidth || old.defaultRowHeight !== sheet.defaultRowHeight) {
    const format = own('sheetFormatPr')[0];
    put('sheetFormatPr', xmlTagWith(format ? sliceOf(format) : '<sheetFormatPr defaultRowHeight="15"/>', { defaultColWidth: sheet.defaultColumnWidth ?? null, defaultRowHeight: sheet.defaultRowHeight ?? 15, customHeight: sheet.defaultRowHeight ? 1 : null }));
  }
  if (!sameLines(old.columns, sheet.columns, looks)) {
    const cols = own('cols')[0];
    if (cols && /\soutlineLevel="[1-9]/.test(sliceOf(cols))) lose('Groups of columns', `The columns of “${sheet.name}” are written without the file’s groups, because their sizes changed here.`);
    put('cols', columnsXml(sheet, looks));
  }

  // Filters, merged cells, rules, links, tables and notes.
  if (!same(old.filter, sheet.filter) || !same(old.filterRules, sheet.filterRules)) {
    if (task.unread('Filter rules')) lose('Filter rules', 'Filter tests that this app does not read, such as colours, are left out on the sheet whose filter you changed.');
    put('autoFilter', task.pieces().slice('autoFilter'));
    if (own('sortState').length) put('sortState', '');
  }
  if (!same(old.merges, sheet.merges)) put('mergeCells', task.pieces().slice('mergeCells'));
  const extensions: Array<{ uri: string; xml: string }> = [];
  if (!same(old.formatRules, sheet.formatRules)) {
    if (task.unread('Conditional formatting not read')) lose('Conditional formatting', 'Rules that this app does not read are left out on the sheet whose rules you changed.');
    const from = task.pieces();
    put('conditionalFormatting', from.withLooks(from.slice('conditionalFormatting')));
    extensions.push({ uri: RULES_EXT, xml: from.withLooks(from.ext(RULES_EXT)) });
  }
  if (!same(old.validations, sheet.validations)) {
    if (task.unread('Data validation not read')) lose('Data validation', 'Cell rules that this app does not read are left out on the sheet whose rules you changed.');
    put('dataValidations', task.pieces().slice('dataValidations'));
    extensions.push({ uri: VALIDATIONS_EXT, xml: '' });
  }
  const linksOf = (item: SheetData) => Object.entries(item.cells).flatMap(([address, cell]) => (cell.link ? [[address, cell.link]] : [])).sort();
  if (!same(linksOf(old), linksOf(sheet))) {
    for (const rel of parts.relations(path)) if (kindOf(rel.type) === 'hyperlink') parts.unrelate(path, rel.id);
    put('hyperlinks', related(task.pieces(), task.pieces().slice('hyperlinks'), parts, path));
  }
  patchTables(task, put);
  patchNotes(task, put, layout, text);
  if (moved) {
    for (const local of ['rowBreaks', 'colBreaks'] as const) for (const item of own(local)) {
      const map = local === 'rowBreaks' ? rows : columns;
      put(local, sliceOf(item).replace(/(<(?:\w+:)?brk\b[^>]*?\sid=")(\d+)"/g, (_whole, head: string, id: string) => `${head}${Math.max(1, map.after(Number(id) - 1) + 1 || Number(id))}"`));
    }
    if (own('ignoredErrors').length) put('ignoredErrors', '');
  }
  if (extensions.length) {
    const list = own('extLst')[0];
    if (!list) { const xml = extensions.map(item => item.xml).join(''); if (xml) put('extLst', `<extLst>${xml}</extLst>`); }
    else {
      const whole = rootless(text, layout, sliceOf(list)), root = xmlTree(whole).children[0], at = layout.root.openEnd - layout.root.start;
      const uris = new Set(extensions.map(item => item.uri));
      const changed = applyXmlEdits(whole, [...root.children.filter(item => uris.has((item.attrs.uri ?? '').toUpperCase())).map(item => ({ start: item.start, end: item.end, text: '' })),
        { start: root.closeStart, end: root.closeStart, text: extensions.map(item => item.xml).join('') }]).slice(at, -`</${layout.root.name}>`.length);
      put('extLst', /<(?:\w+:)?ext\b/.test(changed) ? changed : '');
    }
  }
  if (edits.length) parts.set(path, applyXmlEdits(text, edits));
  return { rows, columns, cellsChanged: data !== null };
}
const tagName = (tag: string) => /^<([^\s/>]+)/.exec(tag)![1];
/** A piece of a part inside the part's own tag, so its prefixes are read as they are there. */
const rootless = (text: string, layout: Layout, piece: string) => `${text.slice(layout.root.start, layout.root.openEnd).replace(/\/>$/, '>')}${piece}</${layout.root.name}>`;

/** An element whose relations are made in this part, with the ids they get here. */
function related(pieces: Pieces, xml: string, parts: PackageParts, path: string): string {
  return xml.replace(/ r:id="([^"]+)"/g, (_whole, id: string) => { const rel = pieces.relations.get(id)!; return ` r:id="${parts.relate(path, rel.Type, rel.Target, rel.TargetMode === 'External')}"`; });
}

/** Which rows and columns were put in or taken out. */
export function lineMaps(old: SheetData, sheet: SheetData, looks: Pick<Looks, 'keyBefore' | 'newKeys'>): { rows: LineMap; columns: LineMap } {
  const keys = (data: SheetData, styleKeys: (style: number | undefined) => string) => {
    const rows: string[] = [], columns: string[] = [];
    let lastRow = -1, lastColumn = -1;
    const byRow = new Map<number, string[]>(), byColumn = new Map<number, string[]>();
    for (const [address, cell] of Object.entries(data.cells)) {
      const at = parseAddress(address);
      if (!at) continue;
      // A formula's text changes when rows move, so only that there is one counts.
      const mark = `${cell.f !== undefined ? '=' : stableKey(cell.v)}|${styleKeys(cell.s)}`;
      let line = byRow.get(at.row); if (!line) byRow.set(at.row, line = []); line.push(`${at.column}:${mark}`);
      line = byColumn.get(at.column); if (!line) byColumn.set(at.column, line = []); line.push(`${at.row}:${mark}`);
      lastRow = Math.max(lastRow, at.row); lastColumn = Math.max(lastColumn, at.column);
    }
    for (let row = 0; row <= lastRow; row++) rows.push((byRow.get(row) ?? []).sort().join('\u0001'));
    for (let column = 0; column <= lastColumn; column++) columns.push((byColumn.get(column) ?? []).sort().join('\u0001'));
    return { rows, columns };
  };
  const a = keys(old, style => looks.keyBefore(style)), b = keys(sheet, style => looks.newKeys[style ?? 0]);
  const rows = matchLines(a.rows, b.rows);
  // Columns are compared only while the rows are the same ones: with both moved, each cell is written by its address.
  const columns = rows.same && a.rows.length === b.rows.length && a.columns.length !== b.columns.length ? matchLines(a.columns, b.columns) : SAME_LINES;
  return { rows, columns };
}

function sameLines(a: Record<string, SheetLine> | undefined, b: Record<string, SheetLine> | undefined, looks: Looks): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const key of keys) if (!sameLine(a?.[key], b?.[key], looks)) return false;
  return true;
}
const sameLine = (a: SheetLine | undefined, b: SheetLine | undefined, looks: Looks) =>
  a === b || ((a?.size ?? 0) === (b?.size ?? 0) && Boolean(a?.fit) === Boolean(b?.fit) && Boolean(a?.hidden || a?.filtered) === Boolean(b?.hidden || b?.filtered) && looks.equal(a?.style, b?.style));

function columnsXml(sheet: SheetData, looks: Looks): string {
  const entries = Object.entries(sheet.columns ?? {}).map(([index, line]) => [Number(index), line] as const).sort((a, b) => a[0] - b[0]);
  let out = '';
  for (let index = 0; index < entries.length;) {
    const [start, line] = entries[index];
    let end = start;
    while (index + 1 < entries.length && entries[index + 1][0] === end + 1 && same(entries[index + 1][1], line)) { index++; end++; }
    index++;
    out += `<col min="${start + 1}" max="${end + 1}" width="${line.size ?? sheet.defaultColumnWidth ?? 8.43}"${line.size ? ' customWidth="1"' : ''}${line.hidden ? ' hidden="1"' : ''}${line.style ? ` style="${looks.of(line.style)}"` : ''}/>`;
  }
  return out ? `<cols>${out}</cols>` : '';
}

function usedArea(byRow: ReadonlyMap<number, ReadonlyMap<number, unknown>>): string | null {
  let top = Infinity, left = Infinity, bottom = -1, right = -1;
  for (const [row, cells] of byRow) for (const column of cells.keys()) { top = Math.min(top, row); bottom = Math.max(bottom, row); left = Math.min(left, column); right = Math.max(right, column); }
  return bottom < 0 ? null : areaText({ top, left, bottom, right });
}

// ---------- rows and cells ----------
type OldCell = { xml: string; tag: string; format: number; type: string; formula: { type: string; shared?: string } | null; value: string };
type NewCell = { row: number; column: number; cell?: SheetCell; spilled?: Scalar };

/** The sheet's rows with the changed ones written anew, or null when no cell and no row changed. */
function patchRows(task: SheetTask, text: string, layout: Layout, grid: ReturnType<typeof sheetGrid>, rows: LineMap, columns: LineMap): string | null {
  const { old, sheet, looks, workbook } = task;
  const oldByRow = new Map<number, Map<number, SheetCell>>();
  for (const [address, cell] of Object.entries(old.cells)) {
    const at = parseAddress(address);
    if (!at) continue;
    let line = oldByRow.get(at.row);
    if (!line) oldByRow.set(at.row, line = new Map());
    line.set(at.column, cell);
  }
  const moved = !rows.same || !columns.same;
  /** What stands in a cell: unchanged, only its result changed, or changed. */
  const compare = (a: SheetCell | undefined, b: NewCell | undefined): 'same' | 'look' | 'result' | 'changed' => {
    const cell = b?.cell;
    if (b?.spilled !== undefined && b.spilled !== null) return 'result';
    if ((a?.f ?? null) !== (cell?.f ?? null)) return 'changed';
    if (a?.f !== undefined) { if (!closeTo(a.v, scalarToStored(workbook.get(sheet.name, b!.row, b!.column).value))) return 'result'; }
    else if (!sameValue(a?.v, cell?.v)) return 'changed';
    return looks.equal(a?.s, cell?.s) ? 'same' : 'look';
  };
  // Formulas that several cells share stay shared only while the cell that holds the text is as it was.
  const loose = new Set<string>();
  for (const { master, cells } of layout.shared.values()) {
    const at = parseAddress(master)!;
    if (!moved && old.cells[master]?.f === sheet.cells[master]?.f && old.cells[master]?.f !== undefined && ['same', 'look'].includes(compare(old.cells[master], grid.byRow.get(at.row)?.get(at.column)))) continue;
    loose.add(master);
    for (const cell of cells) loose.add(cell);
  }
  const looseRows = new Set([...loose].map(address => parseAddress(address)!.row));

  const wanted = new Set<number>(grid.byRow.keys());
  for (const key of Object.keys(sheet.rows ?? {})) wanted.add(Number(key));
  const source = new Map<number, number>();
  for (const row of layout.rows.keys()) { const at = rows.after(row); if (at >= 0) { wanted.add(at); source.set(at, row); } }
  const out: string[] = [];
  let changed = rows.same ? false : true;
  for (const row of [...wanted].sort((a, b) => a - b)) {
    const from = source.get(row) ?? (rows.same ? row : rows.before(row));
    const range = layout.rows.get(from), was = oldByRow.get(from), now = grid.byRow.get(row);
    const lineSame = sameLine(old.rows?.[String(from)], sheet.rows?.[String(row)], looks);
    let plain = Boolean(range) && !moved && lineSame && !looseRows.has(from);
    if (plain) {
      for (const [column, cell] of was ?? []) if (compare(cell, now?.get(column)) !== 'same') { plain = false; break; }
      if (plain) for (const column of now?.keys() ?? []) if (!was?.has(column)) { plain = false; break; }
    }
    if (plain) { out.push(text.slice(range!.start, range!.end)); continue; }
    const cells = range ? rowCells(text, layout, range) : new Map<number, OldCell>();
    const order = new Set<number>(now?.keys());
    for (const column of cells.keys()) { const at = columns.after(column); if (at >= 0) order.add(at); }
    let rowText = '', rowChanged = !range || moved || !lineSame;
    for (const column of [...order].sort((a, b) => a - b)) {
      const wasColumn = columns.before(column), own = cells.get(wasColumn), a = was?.get(wasColumn), b = now?.get(column);
      const address = cellAddress(row, column);
      if (!b) {
        // A cell our Sheet had nothing for stays; one it had and has no more goes.
        if (own && !a) rowText += moveCell(own, address); else rowChanged = true;
        continue;
      }
      const state = compare(a, b), isLoose = loose.has(cellAddress(from, wasColumn)) || (moved && own?.formula !== null && own?.formula !== undefined && own.formula.type !== 'normal');
      if (own && !isLoose && (state === 'same' || state === 'look')) {
        const format = looks.of(b.cell?.s, own.format, a?.s);
        rowText += format === own.format ? moveCell(own, address) : moveCell({ ...own, xml: xmlTagWith(own.tag, { s: format || null }) + own.xml.slice(own.tag.length) }, address, true);
        if (format !== own.format) rowChanged = true;
        continue;
      }
      const cell = b.cell ? { ...b.cell, s: looks.of(b.cell.s, own?.format, a?.s) } : own?.format ? { s: own.format } : undefined;
      if (cell && task.date1904 && typeof cell.v === 'number' && cell.f === undefined && hasCalendarDate(task.doc.styles[b.cell?.s ?? 0]?.numFmt ?? 'General')) cell.v = cell.v - 1462;
      const xml = cellXml({ ...b, cell }, sheet, workbook, { of: () => 0, inline: true }, grid.arrays, { dynamic: () => undefined, unread: () => undefined, foreign: () => undefined });
      // A result that is the one the file already shows leaves the cell as it was written.
      if (own && !isLoose && state === 'result' && resultOf(xml) === own.value && (own.type || 'n') === (typeOf(xml) || 'n')) { rowText += moveCell(own, address); continue; }
      rowText += dynamicCell(xml, own, task);
      rowChanged = true;
    }
    if (!rowChanged) { out.push(text.slice(range!.start, range!.end)); continue; }
    changed = true;
    const line = sheet.rows?.[String(row)];
    const tag = xmlTagWith(range ? text.slice(range.start, range.openEnd) : '<row>', {
      r: row + 1, spans: null,
      ...(lineSame && range ? {} : { ht: line?.size ?? null, customHeight: line?.size && !line.fit ? 1 : null, hidden: line?.hidden || line?.filtered ? 1 : null, s: line?.style ? looks.of(line.style) : null, customFormat: line?.style ? 1 : null }),
    }).replace(/\s*\/?>$/, '');
    // A row that is empty and has no setting of its own needs no element.
    if (rowText || (range ? Object.keys(line ?? {}).length || lineSame : Object.keys(line ?? {}).length)) out.push(rowText ? `${tag}>${rowText}</${tagName(tag)}>` : `${tag}/>`);
  }
  return changed ? out.join('') : null;
}

const resultOf = (xml: string) => xmlDecode(/<v>([^<]*)<\/v>/.exec(xml)?.[1] ?? '');
const typeOf = (xml: string) => /^<c\b[^>]*?\st="(\w+)"/.exec(xml)?.[1] ?? '';
const sameValue = (a: StoredScalar | undefined, b: StoredScalar | undefined) => {
  if (a === b || ((a === undefined || a === null) && (b === undefined || b === null))) return true;
  return typeof a === 'object' && typeof b === 'object' && a !== null && b !== null && a.e === b.e;
};
/** Two results that are one: another program's last digit may differ from ours. */
const closeTo = (a: StoredScalar | undefined, b: StoredScalar | undefined) => sameValue(a, b)
  || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-12)
  || (a === '' && (b === undefined || b === null)) || (b === '' && (a === undefined || a === null));

/** The cells of one row as the file wrote them. */
function rowCells(text: string, layout: Layout, range: RowRange): Map<number, OldCell> {
  const piece = text.slice(range.start, range.end), whole = rootless(text, layout, piece);
  const out = new Map<number, OldCell>();
  let column = -1;
  for (const cell of xmlTree(whole).children[0].children) {
    if (cell.local !== 'c') continue;
    const at = cell.attrs.r ? parseAddress(cell.attrs.r) : null;
    column = at?.column ?? column + 1;
    const f = xmlChild(cell, 'f');
    out.set(column, { xml: whole.slice(cell.start, cell.end), tag: whole.slice(cell.start, cell.openEnd), format: Number(cell.attrs.s ?? 0), type: cell.attrs.t ?? '', value: xmlChild(cell, 'v')?.text ?? '',
      formula: f ? { type: f.attrs.t ?? 'normal', ...(f.attrs.si !== undefined ? { shared: f.attrs.si } : {}) } : null });
  }
  return out;
}
/** A cell as the file wrote it, at its address now. */
function moveCell(cell: OldCell, address: string, tagChanged = false): string {
  const tag = tagChanged ? /^<[^>]*(?:"[^"]*"[^>]*)*>/.exec(cell.xml)![0] : cell.tag;
  const at = /\sr="([^"]*)"/.exec(tag);
  if (at?.[1] === address) return cell.xml;
  return xmlTagWith(tag, { r: address }) + cell.xml.slice(tag.length);
}
/** A formula that fills more cells names an entry of the file's metadata part; the entry is found or made. */
function dynamicCell(xml: string, own: OldCell | undefined, task: SheetTask): string {
  if (!/^<c\b[^>]*\scm="1"/.test(xml)) return xml;
  const kept = own && /\scm="(\d+)"/.exec(own.tag)?.[1];
  if (kept) return xml.replace(/ cm="1"/, ` cm="${kept}"`);
  const { parts } = task;
  if (!parts.has('xl/metadata.xml')) {
    const metadata = new Map(writeXlsx({ format: task.doc.format, id: 'm', title: '', names: [], styles: [{}], sheets: [{ id: 'm', name: 'M', cells: { A1: { f: 'SEQUENCE(2)' } } }] }).parts).get('xl/metadata.xml')!;
    parts.set('xl/metadata.xml', metadata);
    parts.setType('xl/metadata.xml', XLSX_CONTENT_TYPES().metadata);
    parts.relate(workbookPart(parts), `${NS.rel}/sheetMetadata`, 'metadata.xml');
    return xml;
  }
  const entry = dynamicEntry(parts.text('xl/metadata.xml')!);
  // Without an entry for it, the formula is written as an area formula, which every office app computes the same.
  return entry ? xml.replace(/ cm="1"/, ` cm="${entry}"`) : xml.replace(/ cm="1"/, '');
}
const workbookPart = (parts: PackageParts) => parts.relations('').find(rel => kindOf(rel.type) === 'officeDocument')?.path ?? 'xl/workbook.xml';
function dynamicEntry(text: string): number | null {
  const root = xmlTree(text), types = xmlChildren(xmlChild(root, 'metadataTypes'), 'metadataType').map(item => item.attrs.name);
  const at = xmlChildren(xmlChild(root, 'cellMetadata'), 'bk').findIndex(item => { const rc = xmlChild(item, 'rc'); return rc && types[Number(rc.attrs.t) - 1] === 'XLDAPR'; });
  return at < 0 ? null : at + 1;
}

// ---------- tables and notes ----------
type Put = (local: string, xml: string) => void;
function patchTables(task: SheetTask, put: Put) {
  const { parts, path, old, sheet, lose } = task;
  const before = old.tables ?? [], after = sheet.tables ?? [];
  if (same(before.map(fileTable), after.map(fileTable))) return;
  const rels = parts.relations(path).filter(rel => kindOf(rel.type) === 'table');
  const partOf = new Map<string, { path: string; id: string }>();
  for (const rel of rels) { const text = parts.text(rel.path); if (!text) continue; const root = xmlTree(text); partOf.set((root.attrs.displayName ?? root.attrs.name ?? '').toLowerCase(), { path: rel.path, id: rel.id }); }
  const used = new Set<string>(), entries: string[] = [];
  const pieces = task.pieces();
  const made = [...pieces.relations.values()].filter(rel => kindOf(rel.Type) === 'table').map(rel => pieces.part(rel.Target)!).filter(Boolean);
  after.forEach((table, index) => {
    // A renamed table keeps its place in the list, so it is found there when its name is new.
    const was = before.find(item => item.name.toLowerCase() === table.name.toLowerCase()) ?? (before[index] && !after.some(item => item.name.toLowerCase() === before[index].name.toLowerCase()) ? before[index] : undefined);
    const own = was && partOf.get(was.name.toLowerCase());
    if (own && was && same(fileTable(was), fileTable(table))) { used.add(own.path); entries.push(own.id); return; }
    const next = made.find(text => xmlTree(text).attrs.displayName === table.name);
    if (!next) { lose('Tables', `The table “${table.name}” is written as plain cells, because its header cells do not match its column names.`); return; }
    if (own) { used.add(own.path); entries.push(own.id); parts.set(own.path, tableWithOwnParts(parts.text(own.path)!, next)); return; }
    const target = parts.free('xl/tables/table', '.xml');
    const ids = parts.source.names.concat([...parts.changes.keys()]).filter(name => /^xl\/tables\/[^/]+\.xml$/i.test(name) && parts.has(name)).map(name => Number(xmlTree(parts.text(name)!).attrs.id) || 0);
    parts.set(target, next.replace(/(<table\b[^>]*?\sid=")\d+"/, `$1${Math.max(0, ...ids) + 1}"`));
    parts.setType(target, XLSX_CONTENT_TYPES().table);
    entries.push(parts.relate(path, `${NS.rel}/table`, `../tables/${target.slice(target.lastIndexOf('/') + 1)}`));
  });
  for (const rel of rels) if (!used.has(rel.path)) { parts.unrelate(path, rel.id); parts.remove(rel.path); }
  put('tableParts', entries.length ? `<tableParts count="${entries.length}">${entries.map(id => `<tablePart r:id="${id}"/>`).join('')}</tableParts>` : '');
}
/** A changed table with what the file kept for it: its number, its look, and each column's own formula and total. */
function tableWithOwnParts(own: string, next: string): string {
  const a = xmlTree(own), b = xmlTree(next);
  const columns = new Map(xmlChildren(xmlChild(a, 'tableColumns'), 'tableColumn').map(item => [item.attrs.name, item]));
  let id = Math.max(0, ...[...columns.values()].map(item => Number(item.attrs.id) || 0));
  const list = xmlChildren(xmlChild(b, 'tableColumns'), 'tableColumn').map(item => {
    const kept = columns.get(item.attrs.name);
    return kept ? own.slice(kept.start, kept.end) : `<tableColumn id="${++id}" name="${xmlEscapeAttr(item.attrs.name)}"/>`;
  });
  const section = (root: XmlSourceElement, text: string, local: string) => { const item = xmlChild(root, local); return item ? text.slice(item.start, item.end) : ''; };
  const tag = xmlTagWith(own.slice(a.start, a.openEnd), { ref: b.attrs.ref, name: b.attrs.name, displayName: b.attrs.displayName, headerRowCount: b.attrs.headerRowCount ?? null, totalsRowCount: b.attrs.totalsRowCount ?? null });
  const style = xmlChild(a, 'tableStyleInfo');
  const look = style && style.attrs.name === xmlChild(b, 'tableStyleInfo')?.attrs.name ? own.slice(style.start, style.end) : section(b, next, 'tableStyleInfo');
  return `${own.slice(0, a.start)}${tag}${section(b, next, 'autoFilter')}<tableColumns count="${list.length}">${list.join('')}</tableColumns>${look}${section(a, own, 'extLst')}</${a.name}>`;
}

function patchNotes(task: SheetTask, put: Put, layout: Layout, text: string) {
  const { parts, path, old, sheet, lose } = task;
  const notesOf = (item: SheetData) => Object.entries(item.cells).flatMap(([address, cell]) => (cell.note?.text ? [[address, cell.note]] : [])).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  if (same(notesOf(old), notesOf(sheet))) return;
  const rels = parts.relations(path), threads = rels.filter(rel => kindOf(rel.type) === 'threadedComment');
  if (threads.length) lose('Comment threads', `The comment threads on “${sheet.name}” become notes, because you changed a note there. Their words and names stay.`);
  const drawing = rels.find(rel => kindOf(rel.type) === 'vmlDrawing' && layout.children.some(item => item.local === 'legacyDrawing' && text.slice(item.start, item.end).includes(`"${rel.id}"`)));
  const forms = drawing && /ObjectType="(?!Note")/.test(parts.text(drawing.path) ?? '');
  if (forms) lose('Buttons and form controls', `The form controls on “${sheet.name}” go away, because you changed a note there.`);
  for (const rel of [...threads, ...rels.filter(item => kindOf(item.type) === 'comments'), ...(drawing ? [drawing] : [])]) { parts.unrelate(path, rel.id); parts.remove(rel.path); }
  if (!notesOf(sheet).length) { put('legacyDrawing', ''); return; }
  const pieces = task.pieces(), of = (kind: string) => pieces.part([...pieces.relations.values()].find(rel => kindOf(rel.Type) === kind)!.Target)!;
  const comments = parts.free('xl/comments', '.xml'), vml = parts.free('xl/drawings/vmlDrawing', '.vml');
  parts.set(comments, of('comments')); parts.setType(comments, XLSX_CONTENT_TYPES().comments);
  parts.set(vml, of('vmlDrawing')); parts.setExtensionType('vml', XLSX_CONTENT_TYPES().vml);
  parts.relate(path, `${NS.rel}/comments`, `../${comments.slice(3)}`);
  put('legacyDrawing', `<legacyDrawing r:id="${parts.relate(path, `${NS.rel}/vmlDrawing`, `../${vml.slice(3)}`)}"/>`);
}

// ---------- what the file keeps beside the cells ----------
/** Charts, pictures and pivots follow the sheets, rows and columns that moved. */
function followMoves(parts: PackageParts, moves: readonly SheetMove[]) {
  const byName = new Map(moves.map(move => [move.from.toLowerCase(), move]));
  const names = [...new Set([...parts.source.names, ...parts.changes.keys()])].filter(name => parts.has(name));
  const follow = (formula: string): string => {
    const pieces = referencePieces(formula);
    if (!pieces) return formula;
    let out = formula;
    for (const piece of [...pieces].reverse()) {
      const move = piece.sheet ? byName.get(piece.sheet.toLowerCase()) : undefined;
      if (!move) continue;
      const area = parseArea(piece.text.replace(/\$/g, ''));
      let next = '#REF!';
      if (move.to !== null) {
        const place = area ? movedArea(move, area) : undefined;
        next = area && !place ? '#REF!' : `${quoteSheet(move.to)}!${place && area && !same(place, area) ? absoluteArea(place, piece.text) : piece.text}`;
      }
      out = out.slice(0, piece.start) + next + out.slice(piece.end);
    }
    return out;
  };
  for (const name of names) {
    if (/^xl\/charts\/[^/]+\.xml$/i.test(name) && !/\/(style|colors)\d*\.xml$/i.test(name)) {
      const text = parts.text(name)!;
      const next = text.replace(/(<((?:\w+:)?f)(?:\s[^>]*)?>)([^<]+)(<\/\2>)/g, (_whole, open: string, _tag, body: string, close: string) => open + xmlEscapeText(follow(xmlDecode(body))) + close);
      if (next !== text) parts.set(name, next);
    } else if (/^xl\/pivotCache\/pivotCacheDefinition[^/]*\.xml$/i.test(name)) {
      const text = parts.text(name)!;
      const next = text.replace(/<(?:\w+:)?worksheetSource\b[^>]*>/, tag => {
        const sheet = xmlDecode(/\ssheet="([^"]*)"/.exec(tag)?.[1] ?? ''), move = byName.get(sheet.toLowerCase()), ref = /\sref="([^"]*)"/.exec(tag)?.[1], area = ref ? parseArea(ref) : null;
        if (!move || move.to === null) return tag;
        const place = area && movedArea(move, area);
        return xmlTagWith(tag, { sheet: move.to, ...(place ? { ref: areaText(place) } : {}) });
      });
      if (next !== text) parts.set(name, next);
    }
  }
  // A sheet's own drawings and small charts in cells stand on rows and columns of that sheet.
  for (const move of moves) {
    if (move.to === null) continue;
    const sheetPath = names.find(name => /^xl\/worksheets\/[^/]+\.xml$/i.test(name) && sheetNameOf(parts, name) === move.from);
    if (!sheetPath) continue;
    const text = parts.text(sheetPath)!;
    const next = text.replace(/(<((?:\w+:)?(?:f|sqref))>)([^<]+)(<\/\2>)/g, (whole, open: string, tag: string, body: string, close: string, at: number) => {
      // Only inside the sheet's extensions (small charts); its cells and rules are written from the document.
      if (at < text.lastIndexOf('<extLst') || !/sparkline/i.test(text.slice(text.lastIndexOf('<extLst'), at))) return whole;
      if (tag.endsWith('sqref')) return open + body.split(/\s+/).map(ref => { const area = parseArea(ref), place = area && movedArea(move, area); return place ? areaText(place) : ref; }).join(' ') + close;
      return open + xmlEscapeText(follow(xmlDecode(body))) + close;
    });
    if (next !== text) parts.set(sheetPath, next);
    if (move.rows.same && move.columns.same) continue;
    for (const rel of parts.relations(sheetPath)) {
      if (kindOf(rel.type) !== 'drawing' || !rel.path || !parts.has(rel.path)) continue;
      const drawing = parts.text(rel.path)!;
      const shifted = drawing.replace(/<((?:\w+:)?(?:from|to))>[^]*?<\/\1>/g, corner => corner
        .replace(/(<((?:\w+:)?row)>)(\d+)(<\/\2>)/, (_whole, open: string, _tag, row: string, close: string) => open + nearest(move.rows, Number(row)) + close)
        .replace(/(<((?:\w+:)?col)>)(\d+)(<\/\2>)/, (_whole, open: string, _tag, column: string, close: string) => open + nearest(move.columns, Number(column)) + close));
      if (shifted !== drawing) parts.set(rel.path, shifted);
    }
  }
}
const nearest = (map: LineMap, line: number) => { for (let at = line; at >= 0; at--) { const next = map.after(at); if (next >= 0) return next + (at === line ? 0 : 1); } return 0; };
function movedArea(move: SheetMove, area: { top: number; left: number; bottom: number; right: number }) {
  const rows = moveSpan(move.rows, area.top, area.bottom), columns = moveSpan(move.columns, area.left, area.right);
  return rows && columns ? { top: rows[0], bottom: rows[1], left: columns[0], right: columns[1] } : null;
}
function absoluteArea(area: { top: number; left: number; bottom: number; right: number }, like: string): string {
  const fixed = (row: number, column: number) => { const text = cellAddress(row, column), at = text.search(/\d/); return like.includes('$') ? `$${text.slice(0, at)}$${text.slice(at)}` : text; };
  const first = fixed(area.top, area.left);
  return like.includes(':') ? `${first}:${fixed(area.bottom, area.right)}` : first;
}
/** The name a worksheet part has in the workbook as it was. */
function sheetNameOf(parts: PackageParts, path: string): string | undefined {
  const workbook = workbookPart(parts), relation = parts.relations(workbook).find(rel => rel.path.toLowerCase() === path.toLowerCase());
  const bytes = parts.source.read(parts.nameOf(workbook));
  if (!relation || !bytes) return undefined;
  const sheet = xmlChildren(xmlChild(xmlTree(new TextDecoder().decode(bytes)), 'sheets'), 'sheet').find(item => Object.entries(item.attrs).some(([name, value]) => /:id$/.test(name) && value === relation.id));
  return sheet?.attrs.name;
}

// ---------- the workbook part ----------
function patchWorkbook(task: { parts: PackageParts; path: string; doc: SheetDocument; before: SheetDocument; relations: string[]; added: Array<{ sheet: SheetData; path: string }>; cellsChanged: boolean }) {
  const { parts, path, doc, before, cellsChanged } = task;
  const text = withNamespace(withNamespace(parts.text(path)!, '', NS.main), 'r', NS.rel), root = xmlTree(text);
  const edits: XmlEdit[] = [];
  const list = xmlChild(root, 'sheets')!, entries = xmlChildren(list, 'sheet');
  const relationOf = (entry: XmlSourceElement) => Object.entries(entry.attrs).find(([name]) => /:id$/.test(name))?.[1] ?? '';
  const slice = (item: XmlSourceElement) => text.slice(item.start, item.end);
  const entryOf = new Map(before.sheets.map((sheet, index) => [sheet.id, entries.find(entry => relationOf(entry) === task.relations[index])!]));
  let sheetId = Math.max(0, ...entries.map(entry => Number(entry.attrs.sheetId) || 0));
  const folder = path.slice(0, path.lastIndexOf('/') + 1);
  const out: Array<{ entry?: XmlSourceElement; id?: string; xml: string }> = doc.sheets.map(sheet => {
    const entry = entryOf.get(sheet.id);
    if (!entry) {
      const part = task.added.find(item => item.sheet.id === sheet.id)!.path;
      const relation = parts.relate(path, `${NS.rel}/worksheet`, part.startsWith(folder) ? part.slice(folder.length) : `/${part}`);
      return { id: sheet.id, xml: `<sheet name="${xmlEscapeAttr(sheet.name)}" sheetId="${++sheetId}"${sheet.state ? ` state="${sheet.state}"` : ''} r:id="${relation}"/>` };
    }
    const was = before.sheets.find(item => item.id === sheet.id)!;
    return { entry, id: sheet.id, xml: was.name === sheet.name && was.state === sheet.state ? slice(entry) : xmlTagWith(slice(entry), { name: sheet.name, state: sheet.state ?? null }) };
  });
  // Sheets this app does not show (a sheet that is only a chart) stay after the sheet they followed.
  const known = new Set(entryOf.values());
  entries.forEach((entry, index) => {
    if (known.has(entry)) return;
    let at = -1;
    for (let back = index - 1; back >= 0 && at < 0; back--) at = out.findIndex(item => item.entry === entries[back]);
    out.splice(at + 1, 0, { entry, xml: slice(entry) });
  });
  for (const [index, sheet] of before.sheets.entries()) if (!doc.sheets.some(item => item.id === sheet.id)) parts.unrelate(path, task.relations[index]);
  const listChanged = out.length !== entries.length || out.some((item, index) => item.entry !== entries[index] || item.xml !== slice(entries[index]));
  if (listChanged) edits.push({ start: list.openEnd, end: list.closeStart, text: out.map(item => item.xml).join('') });

  // Names: the file's own entries where nothing changed, numbered by the sheet's place now.
  const placeOf = (name: string) => { const sheet = doc.sheets.find(item => item.name.toLowerCase() === name.toLowerCase()); return sheet ? out.findIndex(item => item.id === sheet.id) : -1; };
  const filtersChanged = doc.sheets.some(sheet => { const was = before.sheets.find(item => item.id === sheet.id); return (was?.filter ?? '') !== (sheet.filter ?? ''); });
  if (listChanged || filtersChanged || !same(before.names, doc.names)) {
    const section = xmlChild(root, 'definedNames'), old = xmlChildren(section, 'definedName');
    const entryIndex = (entry: XmlSourceElement) => (entry.attrs.localSheetId === undefined ? undefined : entries[Number(entry.attrs.localSheetId)]);
    const wasSheet = (entry: XmlSourceElement) => before.sheets.find(sheet => entryOf.get(sheet.id) === entryIndex(entry));
    const written: string[] = [];
    for (const name of doc.names) {
      const sheet = name.sheet !== undefined ? doc.sheets.find(item => item.name.toLowerCase() === name.sheet!.toLowerCase()) : undefined;
      const wasName = before.names.findIndex(item => item.name.toLowerCase() === name.name.toLowerCase() && (sheet ? before.sheets.find(entry => entry.name === item.sheet)?.id === sheet.id : item.sheet === undefined));
      const own = wasName >= 0 ? old.find(entry => (entry.attrs.name ?? '').toLowerCase() === name.name.toLowerCase() && wasSheet(entry)?.id === sheet?.id) : undefined;
      const place = name.sheet !== undefined ? placeOf(name.sheet) : -1;
      const formula = own && before.names[wasName].formula === name.formula ? text.slice(own.openEnd, own.closeStart) : xmlEscapeText(fileFormula(name.formula) ?? prefixUnreadFormula(name.formula));
      const tag = xmlTagWith(own ? text.slice(own.start, own.openEnd) : '<definedName>', { name: name.name, localSheetId: place >= 0 ? place : null, hidden: name.hidden ? 1 : null });
      written.push(`${tag}${formula}</${tagName(tag)}>`);
    }
    for (const sheet of doc.sheets) {
      const area = sheet.filter && !doc.names.some(name => /^_xlnm\._FilterDatabase$/i.test(name.name) && name.sheet === sheet.name) ? parseArea(sheet.filter) : null;
      if (area) written.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${placeOf(sheet.name)}" hidden="1">${xmlEscapeText(`${quoteSheet(sheet.name)}!${absoluteArea(area, '$:')}`)}</definedName>`);
    }
    // Hidden filter names of tables and sheets the reader leaves out are made again above; the rest is what the document holds.
    const xml = written.length ? `<definedNames>${written.join('')}</definedNames>` : '';
    if (section) edits.push({ start: section.start, end: section.end, text: xml });
    else if (xml) { const at = (xmlChild(root, 'externalReferences') ?? xmlChild(root, 'functionGroups') ?? list).end; edits.push({ start: at, end: at, text: xml }); }
  }
  const active = doc.sheets[Math.min(Math.max(doc.active ?? 0, 0), doc.sheets.length - 1)], place = out.findIndex(item => item.id === active.id);
  const view = xmlChild(xmlChild(root, 'bookViews'), 'workbookView');
  const wasActive = before.sheets[before.active ?? 0]?.id;
  if (view && (listChanged || wasActive !== active.id)) edits.push({ start: view.start, end: view.openEnd, text: xmlTagWith(text.slice(view.start, view.openEnd), { activeTab: place > 0 ? place : null, ...(listChanged ? { firstSheet: null } : {}) }) });
  if (cellsChanged) {
    // Other apps work out every formula when they open the file; the list of what to compute first is made again by them.
    const calc = xmlChild(root, 'calcPr');
    if (calc) edits.push({ start: calc.start, end: calc.openEnd, text: xmlTagWith(text.slice(calc.start, calc.openEnd), { fullCalcOnLoad: 1 }) });
    else { const at = ['definedNames', 'externalReferences', 'functionGroups', 'sheets'].map(name => xmlChild(root, name)).find(Boolean)!.end; edits.push({ start: at, end: at, text: '<calcPr fullCalcOnLoad="1"/>' }); }
    for (const rel of parts.relations(path)) if (kindOf(rel.type) === 'calcChain') { parts.unrelate(path, rel.id); parts.remove(rel.path); }
  }
  if (edits.length) parts.set(path, applyXmlEdits(text, edits));
}

/** The title in the file's own details, with the time of the change. */
export function setCoreTitle(parts: PackageParts, title: string, now: Date) {
  const path = parts.relations('').find(rel => kindOf(rel.type) === 'core-properties')?.path ?? 'docProps/core.xml', text = parts.text(path);
  if (!text) return;
  const root = xmlTree(text), own = xmlChild(root, 'title'), modified = xmlChild(root, 'modified'), dc = 'http://purl.org/dc/elements/1.1/';
  const edits: XmlEdit[] = [];
  if (own) edits.push({ start: own.start, end: own.end, text: `<${own.name}>${xmlEscapeText(title)}</${own.name}>` });
  if (modified) edits.push({ start: modified.openEnd, end: modified.closeStart, text: now.toISOString().replace(/\.\d{3}Z$/, 'Z') });
  parts.edit(path, edits);
  if (!own) parts.set(path, withNamespace(insertInside(parts.text(path)!, `<dc:title xmlns:dc="${dc}">${xmlEscapeText(title)}</dc:title>`), 'dc', dc));
}

// ---------- reading back ----------
/** What a saved file reads back as, compared with the document: the differences, in words. `serious` ones are values or
 * formulas: such a file is not kept. */
export function sheetDifferences(saved: SheetDocument, doc: SheetDocument): { serious: string[]; minor: string[] } {
  const serious: string[] = [], minor = new Set<string>();
  if (saved.sheets.length !== doc.sheets.length) return { serious: ['the number of sheets'], minor: [] };
  const savedKeys = saved.styles.map(style => shownLook(style, saved)), docKeys = doc.styles.map(style => shownLook(style, doc));
  const written = (formula: string | undefined) => (formula === undefined ? null : fileFormula(formula) ?? formula);
  const workbook = sheetDocumentWorkbook(doc);
  doc.sheets.forEach((sheet, index) => {
    const back = saved.sheets[index];
    if (back.name !== sheet.name) { serious.push(`the name of “${sheet.name}”`); return; }
    const spills = sheetGrid(sheet, workbook);
    for (const address of new Set([...Object.keys(sheet.cells), ...Object.keys(back.cells)])) {
      const a = back.cells[address], b = sheet.cells[address], at = parseAddress(address)!;
      const foreign = b?.f !== undefined && fileFormula(b.f) === null && /^[A-Za-z][\w.-]*:=/.test(b.f);
      if (!foreign && written(a?.f) !== written(b?.f) && !sameFormula(a?.f, b?.f)) serious.push(`${sheet.name}!${address}`);
      else if (b?.f === undefined && a?.f === undefined && spills.byRow.get(at.row)?.get(at.column)?.spilled === undefined && !sameValue(textValue(a?.v), textValue(b?.v))) serious.push(`${sheet.name}!${address}`);
      if (savedKeys[a?.s ?? 0] !== docKeys[b?.s ?? 0] && (a?.s || b?.s)) minor.add('the look of some cells');
      if ((a?.link ?? '') !== (b?.link ?? '')) minor.add('some links');
      if ((a?.note?.text ?? '').trim() !== (b?.note?.text ?? '').replace(/\r\n?/g, '\n').trim()) minor.add('some notes');
    }
    if (!same([...(back.merges ?? [])].sort(), [...(sheet.merges ?? [])].sort())) minor.add('merged cells');
    if (!same(back.freeze ?? { rows: 0, columns: 0 }, sheet.freeze ?? { rows: 0, columns: 0 })) minor.add('frozen rows and columns');
    if ((back.filter ?? '') !== (sheet.filter ?? '')) minor.add('the filter');
    if ((back.tables ?? []).length !== (sheet.tables ?? []).length) minor.add('a table');
    if ((back.validations ?? []).length !== (sheet.validations ?? []).length) minor.add('some cell rules');
    if ((back.formatRules ?? []).length !== (sheet.formatRules ?? []).length) minor.add('some colour rules');
  });
  return { serious, minor: [...minor] };
}
/** A style as it shows: a size, font or colour that is the workbook's own counts as none. */
function shownLook(style: CellStyle, doc: SheetDocument): string {
  const font = { ...style.font };
  if (font.size === (doc.font?.size ?? 11)) delete font.size;
  if (font.name === (doc.font?.name ?? 'Calibri')) delete font.name;
  if (font.color === '#000000') delete font.color;
  const align = { ...style.align };
  if (align.horizontal === 'general') delete align.horizontal;
  if (align.vertical === 'bottom') delete align.vertical;
  return stableKey({ ...style, numFmtId: undefined, numFmt: style.numFmt === 'General' ? undefined : style.numFmt, font: Object.keys(font).length ? font : undefined, align: Object.keys(align).length ? align : undefined });
}
const textValue = (value: StoredScalar | undefined) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : typeof value === 'number' ? storedToScalar(value) as number : value);
const sameFormula = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && a.replace(/\s+/g, '').toUpperCase() === b.replace(/\s+/g, '').toUpperCase();
