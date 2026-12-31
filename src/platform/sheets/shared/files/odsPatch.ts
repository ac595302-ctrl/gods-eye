import { PackageParts, type PatchedParts, type SaveLoss } from '../../../studio/originals/shared/packageParts';
import { areaText, parseArea, sheetDocumentWorkbook, type SheetDocument } from '../sheetDocument';
import type { Area } from '../sheetGeometry';
import { applyXmlEdits, xmlChild, xmlChildren, xmlDecode, xmlEscapeAttr, xmlEscapeText, xmlScan, xmlTagWith, xmlTree, type XmlEdit, type XmlSourceElement } from '../xml';
import { moveSpan, SAME_LINES, type LineMap } from './lineMatch';
import { ODF, pointsLength } from './odf';
import { readOds } from './odsRead';
import { writeOds } from './odsWrite';
import { lineMaps } from './xlsxPatch';
import { SheetFileError, type PackageSource } from './xlsxRead';
import { stableKey } from './xlsxStylePatch';

/** Saving a workbook back into the .ods file it came from (21 Dec 2026). The file is read again; the workbook as it was
 * and as it is now are both put in our writer's words, and only where those two differ is the file written over: a
 * cell, a row's height, a colour rule. Everything else stays character for character, so charts, pictures, forms and
 * whatever this Sheet does not know stay. */

export type OdsPatchOptions = { sheetIds?: readonly string[]; now?: Date };
export type OdsPatched = PatchedParts & { before: SheetDocument };
type Span = { start: number; openEnd: number; closeStart: number; end: number };
/** A row, column or cell with how many times it stands there. */
type Run = Span & { count: number; at: number };
type Table = Span & { name: string; columns: Run[]; rows: Run[]; children: Array<Span & { local: string }> };
type Layout = { text: string; root: Span; tables: Table[]; children: Array<Span & { local: string }>; styles?: Span; body: Span };
const MAX_ROWS = 1_048_576, MAX_COLUMNS = 16_384;
const WRAPPERS = /^table-(?:row-group|header-rows|rows|column-group|header-columns|columns)$/;
const repeatOf = (attrs: Readonly<Record<string, string>>, name: string) => Math.max(1, Number(attrs[name]) || 1);

function odsLayout(text: string): Layout {
  const out: Layout = { text, root: { start: 0, openEnd: 0, closeStart: 0, end: 0 }, tables: [], children: [], body: { start: 0, openEnd: 0, closeStart: 0, end: 0 } };
  const stack: Array<{ local: string; span?: Span }> = [];
  let table: Table | null = null, tableDepth = 0, inside = 0, rows = 0, columns = 0;
  xmlScan(text, {
    open(element) {
      const span: Span = { start: element.start, openEnd: element.end, closeStart: element.end, end: element.end }, { local } = element, depth = stack.length;
      let keep = false;
      if (!depth) { out.root = span; keep = true; }
      else if (depth === 1 && local === 'automatic-styles') { out.styles = span; keep = true; }
      else if (local === 'spreadsheet' && !table) { out.body = span; keep = true; inside = depth + 1; }
      else if (table) {
        const nested = stack.slice(tableDepth).every(item => WRAPPERS.test(item.local));
        if (nested && local === 'table-row') { const count = repeatOf(element.attrs, 'table:number-rows-repeated'), run = Object.assign(span, { count, at: rows }); rows += count; table.rows.push(run); keep = true; }
        else if (nested && local === 'table-column') { const count = repeatOf(element.attrs, 'table:number-columns-repeated'), run = Object.assign(span, { count, at: columns }); columns += count; table.columns.push(run); keep = true; }
        else if (depth === tableDepth) { table.children.push(Object.assign(span, { local })); keep = true; }
      } else if (inside && depth === inside) {
        if (local === 'table') { table = Object.assign(span, { name: element.attrs['table:name'] ?? '', columns: [], rows: [], children: [] }); tableDepth = depth + 1; rows = 0; columns = 0; out.tables.push(table); } else out.children.push(Object.assign(span, { local }));
        keep = true;
      }
      stack.push({ local, ...(keep ? { span } : {}) });
    },
    close(_local, _ns, start, end) { const item = stack.pop()!; if (item.span) { item.span.closeStart = start; item.span.end = end; if (item.span === table) table = null; } },
  });
  return out;
}
/** The cells of a row, by scanning only that row. */
function rowCells(layout: Layout, row: Run | undefined, declarations: string): Run[] {
  if (!row) return [];
  const shift = row.start - declarations.length, out: Run[] = [];
  let depth = 0, at = 0, open: Run | null = null;
  xmlScan(`${declarations}${layout.text.slice(row.start, row.end)}</x>`, {
    open(element) { if (++depth === 3) { const count = repeatOf(element.attrs, 'table:number-columns-repeated'); open = { start: element.start + shift, openEnd: element.end + shift, closeStart: element.end + shift, end: element.end + shift, count, at }; at += count; out.push(open); } },
    close(_local, _ns, start, end) { if (depth-- === 3) { open!.closeStart = start + shift; open!.end = end + shift; } },
  });
  return out;
}
const total = (runs: readonly Run[]) => (runs.length ? runs[runs.length - 1].at + runs[runs.length - 1].count : 0);
/** The run that holds a line; the search starts where the last one was found. */
class RunFinder {
  private last = 0;
  constructor(readonly runs: readonly Run[]) {}
  at(line: number): number {
    const { runs } = this;
    if (line < 0) return -1;
    if (runs[this.last] && line < runs[this.last].at) { let low = 0, high = this.last; while (low < high) { const middle = (low + high) >> 1; if (runs[middle].at + runs[middle].count <= line) low = middle + 1; else high = middle; } this.last = low; }
    while (this.last < runs.length && line >= runs[this.last].at + runs[this.last].count) this.last++;
    if (this.last < runs.length) return this.last;
    this.last = Math.max(0, runs.length - 1);
    return -1;
  }
}

// ---------- names our writer gives, made alike for both versions ----------
type Look = { kind: 'cell' | 'line' | 'rule' | 'check'; family: string; parent: string; dataStyle: string; inner: string; xml: string };
const NAMED = / (table:style-name|table:default-cell-style-name|table:content-validation-name|calcext:apply-style-name)="([^"]*)"/g;
class Names {
  readonly looks: Look[] = [];
  private readonly byKey = new Map<string, number>();
  private id(look: Look): string {
    const key = `${look.kind}\u0000${look.family}\u0000${look.parent}\u0000${look.dataStyle}\u0000${look.inner}`;
    let at = this.byKey.get(key);
    if (at === undefined) { at = this.looks.length; this.looks.push(look); this.byKey.set(key, at); }
    return `#${at}`;
  }
  of(name: string | undefined): Look | undefined { return name?.startsWith('#') ? this.looks[Number(name.slice(1))] : undefined; }
  /** The written workbook with every style and rule named by what it says. */
  read(parts: ReadonlyMap<string, string>): Layout {
    const text = parts.get('content.xml')!, layout = odsLayout(text), given = new Map<string, string>(), rules = new Map<string, string>();
    const styles = xmlTree(parts.get('styles.xml')!), common = xmlChild(styles, 'styles'), source = parts.get('styles.xml')!;
    const add = (tree: XmlSourceElement | undefined, xml: string, kind: 'cell' | 'rule') => {
      const data = new Map(tree?.children.filter(item => item.ns === ODF.number).map(item => [item.attrs['style:name'], xml.slice(item.start, item.end).replace(/ style:name="[^"]*"/, ' style:name=""')]));
      for (const style of xmlChildren(tree, 'style')) {
        const family = style.attrs['style:family'], inner = xml.slice(style.openEnd, style.closeStart).replace(/ style:apply-style-name="([^"]*)"/g, (_whole, name: string) => ` style:apply-style-name="${given.get(name) ?? name}"`);
        given.set(style.attrs['style:name'], this.id({ kind: kind === 'rule' ? 'rule' : family === 'table-cell' ? 'cell' : 'line', family, parent: style.attrs['style:parent-style-name'] ?? '', dataStyle: data.get(style.attrs['style:data-style-name'] ?? '') ?? '', inner, xml: '' }));
      }
    };
    add(common, source, 'rule');
    given.delete('Default');
    // The styles stand before the body, so this small tree is all that is read of them.
    const own = `${text.slice(0, layout.styles!.end)}</office:document-content>`;
    add(xmlChild(xmlTree(own), 'automatic-styles'), own, 'cell');
    const checks = layout.children.find(item => item.local === 'content-validations');
    if (checks) { const xml = `${text.slice(0, layout.root.openEnd)}${text.slice(checks.start, checks.end)}</office:document-content>`; for (const rule of xmlTree(xml).children[0].children) { const own = xml.slice(rule.start, rule.end); rules.set(rule.attrs['table:name'], this.id({ kind: 'check', family: '', parent: '', dataStyle: '', inner: own.replace(/ table:name="[^"]*"/, ' table:name=""'), xml: '' })); } }
    const next = text.slice(layout.body.start).replace(/<(?:table|calcext):[\w-]+(?: [\w:-]+="[^"]*")*/g, tag => tag.replace(NAMED, (whole, attr: string, name: string) => { const known = (attr === 'table:content-validation-name' ? rules : given).get(name); return known ? ` ${attr}="${known}"` : whole; }));
    return odsLayout(text.slice(0, layout.body.start) + next);
  }
}

export function patchOds(pkg: PackageSource, doc: SheetDocument, options: OdsPatchOptions = {}): OdsPatched {
  const before = readOds(pkg, { id: doc.id, name: doc.source?.name }), parts = new PackageParts(pkg), losses: SaveLoss[] = [];
  options.sheetIds?.forEach((id, index) => { if (before.sheets[index]) before.sheets[index].id = id; });
  const lose = (what: string, detail: string) => { if (!losses.some(item => item.what === what && item.detail === detail)) losses.push({ what, detail }); };
  const written = writeOds(doc, { workbook: sheetDocumentWorkbook(doc) });
  const had = new Set(before.fidelity?.map(note => note.part));
  for (const note of written.fidelity) if (note.status === 'not-kept' && note.part !== 'Column meanings' && !had.has(note.part)) lose(note.part, note.detail);
  for (const sheet of doc.sheets) if (sheet.charts?.length) lose('Charts made here', `${sheet.charts.length === 1 ? 'The chart' : `The ${sheet.charts.length} charts`} you made on “${sheet.name}” ${sheet.charts.length === 1 ? 'stays' : 'stay'} in this app. The file keeps its own charts.`);
  const names = new Names(), nowParts = new Map(written.parts), wasParts = new Map(writeOds(before).parts);
  const patch = new OdsPatch(parts, names, names.read(wasParts), names.read(nowParts), before, doc, lose);
  patch.run();
  patchSettings(parts, before, doc, wasParts.get('settings.xml')!, nowParts.get('settings.xml')!);
  if (doc.title !== before.title) setMetaTitle(parts, doc.title, options.now ?? new Date());
  return { changes: parts.changes, losses, before };
}

class OdsPatch {
  private readonly file: Layout;
  private readonly declarations: string;
  private readonly root: XmlSourceElement;
  private readonly own = new Map<string, XmlSourceElement>();
  private readonly byBody = new Map<string, string>();
  private readonly added: string[] = [];
  private readonly made = new Map<string, string>();
  private readonly taken = new Set<string>();
  private readonly checks: string[] = [];
  private readonly rules: string[] = [];
  private readonly head: string;
  private readonly plainRow: string;
  constructor(private readonly parts: PackageParts, private readonly names: Names, private readonly was: Layout, private readonly now: Layout, private readonly before: SheetDocument, private readonly doc: SheetDocument, private readonly lose: (what: string, detail: string) => void) {
    let text = parts.text('content.xml')!;
    // The names we write in: added to the file's own when it does not have them.
    const root = /<office:document-content\b[^>]*>/.exec(text)?.[0];
    if (!root) throw new SheetFileError('This file is written in a form of the format that this app does not write back. Save it as a new file instead.');
    const missing: Record<string, string> = {};
    for (const prefix of ['office', 'style', 'text', 'table', 'fo', 'number', 'svg', 'xlink', 'dc', 'of', 'calcext', 'tableooo', 'loext'] as const) {
      const own = new RegExp(`\\sxmlns:${prefix}="([^"]*)"`).exec(root)?.[1];
      if (own === undefined) missing[`xmlns:${prefix}`] = ODF[prefix]; else if (own !== ODF[prefix]) throw new SheetFileError('This file is written in a form of the format that this app does not write back. Save it as a new file instead.');
    }
    if (Object.keys(missing).length) text = text.replace(root, xmlTagWith(root, missing));
    this.file = odsLayout(text);
    this.declarations = `<x ${[...text.slice(this.file.root.start, this.file.root.openEnd).matchAll(/xmlns(?::[\w-]+)?="[^"]*"/g)].map(item => item[0]).join(' ')}>`;
    this.head = this.file.styles ? `${text.slice(0, this.file.styles.end)}</office:document-content>` : `${text.slice(0, this.file.root.openEnd)}<office:automatic-styles/></office:document-content>`;
    this.root = xmlTree(this.head);
    for (const style of xmlChild(this.root, 'automatic-styles')!.children) { const name = style.attrs['style:name']; if (!name) continue; this.taken.add(name); if (style.local === 'style') this.own.set(`${style.attrs['style:family']}|${name}`, style); this.byBody.set(this.head.slice(style.start, style.end).replace(/ style:name="[^"]*"/, ' style:name=""'), name); }
    this.plainRow = `#${names.looks.findIndex(look => look.family === 'table-row' && look.inner.includes(`style:row-height="${pointsLength(15)}"`) && look.inner.includes('use-optimal-row-height="true"'))}`;
  }

  run() {
    const { file, was, now, before, doc } = this, edits: XmlEdit[] = [], place = new Map(before.sheets.map((sheet, index) => [sheet.id, index]));
    const moves: Move[] = [], keys = { keyBefore: (style: number | undefined) => stableKey(before.styles[style ?? 0]), newKeys: doc.styles.map(stableKey) };
    const tables = doc.sheets.map((sheet, index) => {
      const at = place.get(sheet.id), to = now.tables[index];
      if (at === undefined || !file.tables[at]) return this.resolved(now.text.slice(to.start, to.end));
      const old = before.sheets[at], own = file.tables[at], maps = lineMaps(old, sheet, keys);
      moves.push({ from: old.name, to: sheet.name, ...maps });
      return this.table(own, was.tables[at], to, maps.rows, maps.columns);
    });
    const kept = new Set(doc.sheets.map(sheet => sheet.id));
    before.sheets.forEach((sheet, index) => {
      if (kept.has(sheet.id)) return;
      moves.push({ from: sheet.name, to: null, rows: SAME_LINES, columns: SAME_LINES });
      if (/<draw:(?:object|image|frame)\b/.test(file.text.slice(file.tables[index].start, file.tables[index].end))) this.lose('Charts and pictures', `The sheet “${sheet.name}” that you removed also held charts or pictures.`);
    });
    file.tables.forEach((own, index) => { const next = (tables[index] ?? '') + (index === file.tables.length - 1 ? tables.slice(file.tables.length).join('') : ''); if (next !== file.text.slice(own.start, own.end)) edits.push({ start: own.start, end: own.end, text: next }); });
    const last = file.tables[file.tables.length - 1];
    this.named('named-expressions', file.children, was.children, now.children, last.end, edits);
    this.named('database-ranges', file.children, was.children, now.children, file.children.find(item => item.local === 'named-expressions')?.end ?? last.end, edits);
    if (this.checks.length) {
      const own = file.children.find(item => item.local === 'content-validations'), xml = this.checks.join('');
      edits.push(own && own.closeStart < own.end ? { start: own.closeStart, end: own.closeStart, text: xml } : { start: file.tables[0].start, end: file.tables[0].start, text: `<table:content-validations>${xml}</table:content-validations>` });
    }
    if (this.added.length) {
      const own = file.styles, xml = this.added.join('');
      if (own) edits.push(own.closeStart === own.end ? { start: own.start, end: own.end, text: `<office:automatic-styles>${xml}</office:automatic-styles>` } : { start: own.closeStart, end: own.closeStart, text: xml }); else edits.push({ start: file.root.openEnd, end: file.root.openEnd, text: `<office:automatic-styles>${xml}</office:automatic-styles>` });
      const fonts = xmlChild(this.root, 'font-face-decls'), known = new Set(xmlChildren(fonts, 'font-face').map(item => item.attrs['style:name'])), needed = [...new Set([...xml.matchAll(/ style:font-name="([^"]*)"/g)].map(item => xmlDecode(item[1])))].filter(name => !known.has(name));
      const faces = needed.map(name => new RegExp(`<style:font-face style:name="${xmlEscapeAttr(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*/>`).exec(now.text)?.[0] ?? '').join('');
      if (faces) edits.push(fonts && fonts.closeStart < fonts.end ? { start: fonts.closeStart, end: fonts.closeStart, text: faces } : { start: file.root.openEnd, end: file.root.openEnd, text: `<office:font-face-decls>${faces}</office:font-face-decls>` });
    }
    if (edits.length) this.parts.set('content.xml', applyXmlEdits(file.text, edits).replace(/<table:(table-row-group|table-header-rows|table-rows|table-column-group|table-header-columns|table-columns)\b[^>]*><\/table:\1>/g, ''));
    if (this.rules.length) { const text = this.parts.text('styles.xml')!, styles = xmlChild(xmlTree(text), 'styles')!; this.parts.edit('styles.xml', [{ start: styles.closeStart, end: styles.closeStart, text: this.rules.join('') }]); }
    if (moves.some(move => move.from !== move.to || !move.rows.same || !move.columns.same)) followMoves(this.parts, moves);
  }

  // ---------- looks ----------
  private freeName(prefix: string) { for (let n = 1; ; n++) if (!this.taken.has(`${prefix}${n}`)) { this.taken.add(`${prefix}${n}`); return `${prefix}${n}`; } }
  private add(xml: string, prefix: string): string {
    const known = this.byBody.get(xml);
    if (known) return known;
    const name = this.freeName(prefix);
    this.byBody.set(xml, name); this.added.push(xml.replace(' style:name=""', ` style:name="${name}"`));
    return name;
  }
  /** The file's name for a look that our writer has now; `base` is the file's style there and `was` the look it showed. */
  private look(next: string | undefined, family: string, base?: string, was?: string): string | undefined {
    if (next === was) return base;
    const look = this.names.of(next), old = this.names.of(was);
    if (next && !look) return next;
    const key = `${family}|${base ?? ''}|${was ?? ''}|${next ?? ''}`, known = this.made.get(key);
    if (known) return known;
    const own = base ? this.own.get(`${family}|${base}`) : undefined, data = (look?.dataStyle ?? '') === (old?.dataStyle ?? '') ? undefined : look?.dataStyle ? this.add(look.dataStyle, 'GN') : null;
    let head = own ? this.head.slice(own.start, own.openEnd).replace(/\s*\/?>$/, '').replace(/ style:name="[^"]*"/, ' style:name=""') : `<style:style style:name="" style:family="${family}"${base || look?.parent ? ` style:parent-style-name="${xmlEscapeAttr(base ?? look!.parent)}"` : ''}`;
    if (data !== undefined) head = xmlTagWith(`${head}>`, { 'style:data-style-name': data }).slice(0, -1);
    const name = this.add(`${head}>${this.properties(own, old?.inner ?? '', look?.inner ?? '')}</style:style>`, 'G');
    this.made.set(key, name);
    return name;
  }
  /** A style's own properties with only what changed between two looks set or taken away. */
  private properties(own: XmlSourceElement | undefined, was: string, now: string): string {
    const read = (inner: string) => { const tree = xmlTree(`${this.declarations}${inner}</x>`); return new Map(tree.children.filter(item => item.local.endsWith('-properties')).map(item => [item.name, item.attrs])); };
    const a = read(was), b = read(now), out: string[] = [], seen = new Set<string>();
    const changes = (name: string) => { const left = a.get(name) ?? {}, right = b.get(name) ?? {}, set: Record<string, string | null> = {}; for (const attr of new Set([...Object.keys(left), ...Object.keys(right)])) if (left[attr] !== right[attr]) set[attr] = right[attr] ?? null; return set; };
    const maps = (inner: string) => [...inner.matchAll(/<style:map\b[^>]*\/>/g)].map(item => item[0]).join('');
    const order = ['style:table-cell-properties', 'style:paragraph-properties', 'style:text-properties'];
    for (const child of own?.children ?? []) {
      if (child.local === 'map') continue;
      seen.add(child.name);
      const tag = xmlTagWith(this.head.slice(child.start, child.openEnd), changes(child.name));
      out.push(tag + this.head.slice(child.openEnd, child.end));
    }
    for (const name of [...b.keys()].sort((x, y) => order.indexOf(x) - order.indexOf(y))) if (!seen.has(name)) { const tag = xmlTagWith(`<${name}/>`, changes(name)); if (tag !== `<${name}/>`) { const at = out.findIndex(item => order.indexOf(/^<([\w:-]+)/.exec(item)![1]) > order.indexOf(name)); out.splice(at < 0 ? out.length : at, 0, tag); } }
    const ownMaps = maps(was) === maps(now) ? (own?.children ?? []).filter(item => item.local === 'map').map(item => this.head.slice(item.start, item.end)).join('') : maps(now).replace(/ style:apply-style-name="(#\d+)"/g, (_whole, name: string) => ` style:apply-style-name="${this.rule(name)}"`);
    return out.join('') + ownMaps;
  }
  /** The look of a colour rule: a common style in the styles part. */
  private rule(name: string): string {
    const known = this.made.get(name);
    if (known) return known;
    const look = this.names.of(name)!, text = this.parts.text('styles.xml')!, styles = xmlChild(xmlTree(text), 'styles');
    let own = xmlChildren(styles, 'style').find(item => item.attrs['style:name']?.startsWith('GodsRule') && !item.attrs['style:data-style-name'] && !look.dataStyle && text.slice(item.openEnd, item.closeStart) === look.inner)?.attrs['style:name'];
    if (!own) {
      let n = this.rules.length + 1; while (text.includes(`style:name="GodsRule${n}"`) || this.rules.some(item => item.includes(`style:name="GodsRule${n}"`))) n++;
      own = `GodsRule${n}`;
      this.rules.push(`${look.dataStyle ? look.dataStyle.replace(' style:name=""', ` style:name="${own}N"`) : ''}<style:style style:name="${own}" style:family="table-cell" style:parent-style-name="Default"${look.dataStyle ? ` style:data-style-name="${own}N"` : ''}>${look.inner}</style:style>`);
    }
    this.made.set(name, own);
    return own;
  }
  private check(name: string): string {
    const known = this.made.get(name);
    if (known) return known;
    const look = this.names.of(name)!, used = this.file.children.find(item => item.local === 'content-validations'), text = used ? this.file.text.slice(used.start, used.end) : '';
    let n = this.checks.length + 1; while (text.includes(`table:name="gval${n}"`)) n++;
    this.checks.push(look.inner.replace(' table:name=""', ` table:name="gval${n}"`));
    this.made.set(name, `gval${n}`);
    return `gval${n}`;
  }
  /** Written XML with the names of this file. */
  private resolved(xml: string): string {
    if (!xml.includes('"#')) return xml;
    return xml.replace(/<(?:table|calcext):[\w-]+(?: [\w:-]+="[^"]*")*/g, tag => tag.replace(NAMED, (whole, attr: string, name: string) => {
      const look = this.names.of(name);
      return look ? ` ${attr}="${look.kind === 'check' ? this.check(name) : look.kind === 'rule' ? this.rule(name) : this.look(name, look.family)}"` : whole;
    }));
  }

  // ---------- one sheet ----------
  private table(own: Table, was: Table, now: Table, rows: LineMap, columns: LineMap): string {
    const { file } = this, before = this.was.text.slice(was.start, was.end), after = this.now.text.slice(now.start, now.end);
    if (before === after) return file.text.slice(own.start, own.end);
    const edits: XmlEdit[] = [], tagOf = (layout: Layout, span: Span) => layout.text.slice(span.start, span.openEnd), attr = (tag: string, name: string) => { const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]; return found === undefined ? undefined : xmlDecode(found); };
    const ownTag = tagOf(file, own), wasTag = tagOf(this.was, was), nowTag = tagOf(this.now, now);
    const areas = attr(ownTag, 'table:print-ranges'), printed = areas && (!rows.same || !columns.same || own.name !== now.name) ? movedRanges(areas, [{ from: own.name, to: now.name, rows, columns }]) : areas;
    const tag = xmlTagWith(ownTag, { 'table:name': now.name, 'table:style-name': this.look(attr(nowTag, 'table:style-name'), 'table', attr(ownTag, 'table:style-name'), attr(wasTag, 'table:style-name')) ?? null, ...(printed !== areas ? { 'table:print-ranges': printed || null } : {}) });
    if (now.name !== own.name || tagStyle(tag) !== tagStyle(ownTag) || printed !== areas) edits.push({ start: own.start, end: own.openEnd, text: tag });

    // Columns: their widths, and the look their empty cells have.
    const defaults = new Map<number, string>();
    const columnsNow = this.now.text.slice(now.columns[0]?.start ?? 0, now.columns[now.columns.length - 1]?.end ?? 0), columnsWas = this.was.text.slice(was.columns[0]?.start ?? 0, was.columns[was.columns.length - 1]?.end ?? 0);
    if (columnsNow !== columnsWas || !columns.same) this.lines(own.columns, was.columns, now.columns, columns, MAX_COLUMNS, edits, own.rows[0]?.start ?? own.openEnd, 'table:number-columns-repeated', (o, a, b, count, line) => {
      const text = o && file.text.slice(o.start, o.end), aTag = a && tagOf(this.was, a), bTag = b ? tagOf(this.now, b) : undefined;
      if (!b && text) return xmlTagWith(text, { 'table:number-columns-repeated': count > 1 ? count : null });
      if (!text) return bTag ? xmlTagWith(this.resolved(bTag), { 'table:number-columns-repeated': count > 1 ? count : null }) : '';
      const set: Record<string, string | number | null> = { 'table:number-columns-repeated': count > 1 ? count : null };
      if (attr(aTag ?? '', 'table:style-name') !== attr(bTag!, 'table:style-name')) set['table:style-name'] = this.look(attr(bTag!, 'table:style-name'), 'table-column', attr(text, 'table:style-name'), attr(aTag ?? '', 'table:style-name')) ?? null;
      if ((attr(aTag ?? '', 'table:visibility') ?? '') !== (attr(bTag!, 'table:visibility') ?? '')) set['table:visibility'] = attr(bTag!, 'table:visibility') ?? null;
      const wasLook = attr(aTag ?? '', 'table:default-cell-style-name') ?? 'Default', nowLook = attr(bTag!, 'table:default-cell-style-name') ?? 'Default', had = attr(text, 'table:default-cell-style-name');
      if (wasLook !== nowLook) { set['table:default-cell-style-name'] = this.look(nowLook, 'table-cell', had, wasLook) ?? null; for (let at = line; at < line + count && at < line + 1_024; at++) defaults.set(at, had ?? 'Default'); }
      return xmlTagWith(text, set);
    });

    this.lines(own.rows, was.rows, now.rows, rows, MAX_ROWS, edits, own.columns[own.columns.length - 1]?.end ?? own.openEnd, 'table:number-rows-repeated', (o, a, b, count) => {
      const text = o ? file.text.slice(o.start, o.end) : undefined, set = { 'table:number-rows-repeated': count > 1 ? count : null };
      const aText = a ? this.was.text.slice(a.start, a.end) : undefined, bText = b ? this.now.text.slice(b.start, b.end) : undefined;
      const repeat = (xml: string) => { const open = /^<[\w:-]+(?:\s+[\w:-]+=(?:"[^"]*"|'[^']*'))*\s*\/?>/.exec(xml)![0]; return xmlTagWith(open, set) + xml.slice(open.length); };
      if (!text) return bText ? repeat(this.resolved(bText)) : '';
      const plain = (xml: string | undefined) => xml?.replace(/ table:number-rows-repeated="\d+"/, '');
      if (columns.same && !defaults.size && (!bText && !aText || plain(aText) === plain(bText))) return repeat(text);
      const ownTag = file.text.slice(o!.start, o!.openEnd), aTag = a ? tagOf(this.was, a) : `<table:table-row table:style-name="${this.plainRow}">`, bTag = b ? tagOf(this.now, b) : `<table:table-row table:style-name="${this.plainRow}">`, changes: Record<string, string | number | null> = { ...set };
      for (const [name, family] of [['table:style-name', 'table-row'], ['table:default-cell-style-name', 'table-cell']] as const) if (attr(aTag, name) !== attr(bTag, name)) changes[name] = this.look(attr(bTag, name), family, attr(ownTag, name), attr(aTag, name)) ?? null;
      if ((attr(aTag, 'table:visibility') ?? '') !== (attr(bTag, 'table:visibility') ?? '')) changes['table:visibility'] = attr(bTag, 'table:visibility') ?? null;
      const open = xmlTagWith(ownTag, changes).replace(/\s*\/>$/, '>');
      return `${open}${this.cells(o!, a, b, columns, attr(ownTag, 'table:default-cell-style-name') ? undefined : defaults)}</table:table-row>`;
    });
    this.named('named-expressions', own.children, was.children, now.children, own.closeStart, edits);
    const formats = (layout: Layout, table: Table) => { const item = table.children.find(entry => entry.local === 'conditional-formats'); return item ? layout.text.slice(item.start, item.end) : ''; };
    if (formats(this.was, was) !== formats(this.now, now)) {
      const item = own.children.find(entry => entry.local === 'conditional-formats'), at = item?.start ?? own.closeStart;
      if (this.before.fidelity?.some(note => /^Conditional formatting/.test(note.part) && note.status === 'not-kept')) this.lose('Colour rules', `Colour rules that this app does not read are left out on “${now.name}”, because its rules were changed here.`);
      edits.push({ start: at, end: item?.end ?? at, text: this.resolved(formats(this.now, now)) });
    }
    return applyXmlEdits(file.text.slice(own.start, own.end), edits.map(edit => ({ start: edit.start - own.start, end: edit.end - own.start, text: edit.text })));
  }
  /** Walks the new lines in runs that are one line in the file, in the old version and in the new one, and writes each. */
  private lines(own: readonly Run[], was: readonly Run[], now: readonly Run[], map: LineMap, limit: number, edits: XmlEdit[], first: number, _repeat: string, write: (own: Run | undefined, was: Run | undefined, now: Run | undefined, count: number, line: number) => string) {
    const o = new RunFinder(own), a = new RunFinder(was), b = new RunFinder(now), text: string[] = own.map(() => ''), ownTotal = total(own), nowTotal = total(now), wasTotal = total(was);
    let head = '', last = -1;
    const left = (runs: readonly Run[], index: number, line: number) => (index < 0 ? Infinity : runs[index].at + runs[index].count - line);
    for (let line = 0; line < limit;) {
      const old = map.before(line), at = old < 0 ? -1 : o.at(old);
      if (line >= nowTotal && (old < 0 || old >= ownTotal)) break;
      const wasAt = old < 0 ? -1 : a.at(old), nowAt = b.at(line);
      let count = Math.min(left(own, at, old), left(was, wasAt, old), left(now, nowAt, line), limit - line);
      // A line is one that was put in until the next one that was there; past the end of a version there is one long line.
      if (count === Infinity) count = 1;
      if (at < 0 && old >= 0 && old < ownTotal) count = 1;
      if (wasAt < 0 && old >= 0 && old < wasTotal) count = 1;
      if (nowAt < 0 && line < nowTotal) count = Math.min(count, nowTotal - line);
      if (wasAt >= 0 && nowAt < 0) count = Math.min(count, wasTotal - old);
      if (!map.same && line < Math.max(nowTotal, wasTotal)) { let steps = 1; while (steps < count && map.before(line + steps) === (old < 0 ? -1 : old + steps)) steps++; count = steps; }
      const xml = write(own[at], was[wasAt], now[nowAt], count, line);
      if (at >= 0) { text[at] += xml; last = at; } else if (last >= 0) text[last] += xml; else head += xml;
      line += count;
    }
    own.forEach((run, index) => { const next = (index ? '' : head) + text[index]; if (next !== this.file.text.slice(run.start, run.end)) edits.push({ start: run.start, end: run.end, text: next }); });
    if (!own.length && head) edits.push({ start: first, end: first, text: head });
  }

  private cells(own: Run, was: Run | undefined, now: Run | undefined, columns: LineMap, defaults: ReadonlyMap<number, string> | undefined): string {
    const o = rowCells(this.file, own, this.declarations), a = rowCells(this.was, was, this.declarations), b = rowCells(this.now, now, this.declarations), edits: XmlEdit[] = [];
    const plain = (layout: Layout, cell: Run | undefined) => (cell ? layout.text.slice(cell.start, cell.end).replace(/ table:number-columns-repeated="\d+"/, '') : '<table:table-cell/>');
    this.lines(o, a, b, columns, MAX_COLUMNS, edits, own.openEnd, 'table:number-columns-repeated', (cell, old, next, count, column) => {
      const set = { 'table:number-columns-repeated': count > 1 ? count : null }, before = plain(this.was, old), after = plain(this.now, next);
      const repeat = (xml: string) => { const open = /^<[\w:-]+(?:\s+[\w:-]+=(?:"[^"]*"|'[^']*'))*\s*\/?>/.exec(xml)![0]; return xmlTagWith(open, open.includes('table:style-name=') || !defaults?.has(column) ? set : { ...set, 'table:style-name': defaults.get(column)! }) + xml.slice(open.length); };
      if (!cell) return repeat(this.resolved(after));
      const source = this.file.text.slice(cell.start, cell.end);
      return repeat(before === after ? source : this.cell(source, before, after));
    });
    return applyXmlEdits(this.file.text.slice(own.openEnd, own.closeStart), edits.map(edit => ({ start: edit.start - own.openEnd, end: edit.end - own.openEnd, text: edit.text })));
  }
  /** A cell with what changed between two versions of it; its pictures, its drawings and what we do not read stay. */
  private cell(source: string, was: string, now: string): string {
    const read = (xml: string) => { const text = `${this.declarations}${xml}</x>`, element = xmlTree(text).children[0]; return { element, attrs: element.attrs, slice: (item: XmlSourceElement) => text.slice(item.start, item.end), open: text.slice(element.start, element.openEnd), kind: (item: XmlSourceElement) => (item.name === 'office:annotation' ? 'note' : item.name === 'text:p' || item.name === 'text:h' ? 'text' : 'other') }; };
    const o = read(source), a = read(was), b = read(now), changes: Record<string, string | null> = {};
    for (const name of new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])) {
      const next = b.attrs[name];
      if (a.attrs[name] === next || name === 'table:number-columns-repeated') continue;
      if (name === 'table:style-name') changes[name] = this.look(next, 'table-cell', o.attrs[name], a.attrs[name]) ?? null;
      else changes[name] = next === undefined ? null : name === 'table:content-validation-name' && next.startsWith('#') ? this.check(next) : next;
    }
    const list = (cell: ReturnType<typeof read>, kind: string) => cell.element.children.filter(item => cell.kind(item) === kind).map(cell.slice).join('');
    const value = ['office:value-type', 'office:value', 'office:date-value', 'office:time-value', 'office:boolean-value', 'office:string-value', 'table:formula'].some(name => a.attrs[name] !== b.attrs[name]) || list(a, 'text') !== list(b, 'text');
    if (value) for (const name of ['calcext:value-type', 'office:value', 'office:date-value', 'office:time-value', 'office:boolean-value', 'office:string-value', 'office:value-type', 'office:currency']) { const next = b.attrs[name] ?? (name === 'calcext:value-type' && o.attrs[name] !== undefined ? b.attrs['office:value-type'] : undefined); if (next !== undefined) changes[name] = next; else if (o.attrs[name] !== undefined) changes[name] = null; }
    const inner = (list(a, 'note') === list(b, 'note') ? list(o, 'note') : list(b, 'note')) + list(value ? b : o, 'text') + list(o, 'other');
    const name = b.element.name === a.element.name ? o.element.name : b.element.name, tag = xmlTagWith(o.open, changes).replace(/^<[\w:-]+/, `<${name}`).replace(/\s*\/?>$/, '');
    return inner ? `${tag}>${inner}</${name}>` : `${tag}/>`;
  }

  // ---------- lists of named things ----------
  private named(local: string, own: Table['children'], was: Table['children'], now: Table['children'], place: number, edits: XmlEdit[]) {
    const read = (layout: Layout, children: Table['children']) => { const item = children.find(entry => entry.local === local); const text = item ? `${this.declarations}${layout.text.slice(item.start, item.end)}</x>` : ''; return { item, text, entries: item ? xmlTree(text).children[0].children.map(entry => ({ entry, name: entry.attrs['table:name'] ?? '', xml: text.slice(entry.start, entry.end) })) : [] }; };
    const a = read(this.was, was), b = read(this.now, now);
    if (JSON.stringify(a.entries.map(entry => entry.xml)) === JSON.stringify(b.entries.map(entry => entry.xml))) return;
    const o = read(this.file, own), find = (list: typeof a, name: string) => list.entries.find(entry => entry.name === name), out: string[] = [];
    // An unnamed filter area is known by the area it covers: its number may differ from ours.
    const same = (x: (typeof a.entries)[number], y: (typeof a.entries)[number]) => x.name === y.name || (x.name.startsWith('__Anonymous') && y.name.startsWith('__Anonymous') && rangeKey(x.entry.attrs['table:target-range-address']) === rangeKey(y.entry.attrs['table:target-range-address']));
    for (const entry of o.entries) {
      const old = a.entries.find(item => same(item, entry));
      if (!old) { out.push(entry.xml); continue; }
      const next = find(b, old.name);
      if (next) out.push(next.xml === old.xml ? entry.xml : next.xml);
    }
    for (const entry of b.entries) if (!find(a, entry.name)) out.push(entry.xml);
    const xml = out.length ? `<table:${local}>${out.join('')}</table:${local}>` : '';
    edits.push(o.item ? { start: o.item.start, end: o.item.end, text: xml } : { start: place, end: place, text: xml });
  }
}
const tagStyle = (tag: string) => /\stable:style-name="([^"]*)"/.exec(tag)?.[1];
const rangeKey = (address: string | undefined) => (address ?? '').replace(/[$'\s]/g, '').toLowerCase();

// ---------- charts and other parts that read cells ----------
type Move = { from: string; to: string | null; rows: LineMap; columns: LineMap };
const quoted = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
/** Range addresses ("Data.A1:Data.B4 Data.D1:.D4") after rows, columns or names moved; an area that is gone is left out. */
function movedRanges(text: string, moves: readonly Move[]): string {
  return text.split(/ (?=(?:[^']*'[^']*')*[^']*$)/).map(item => {
    const match = /^(\$?(?:'(?:[^']|'')*'|[^'.:]+))\.(\$?[A-Z]+\$?\d+)(?::(?:\$?(?:'(?:[^']|'')*'|[^'.:]*))?\.?(\$?[A-Z]+\$?\d+))?$/i.exec(item);
    if (!match) return item;
    const name = match[1].replace(/^\$/, '').replace(/^'|'$/g, '').replace(/''/g, "'"), move = moves.find(entry => entry.from.toLowerCase() === name.toLowerCase()), area = parseArea(`${match[2]}${match[3] ? `:${match[3]}` : ''}`.replace(/\$/g, ''));
    if (!move || !area || (move.to === move.from && move.rows.same && move.columns.same)) return item;
    if (move.to === null) return '';
    const rows = moveSpan(move.rows, area.top, area.bottom), columns = moveSpan(move.columns, area.left, area.right);
    if (!rows || !columns) return '';
    const place: Area = { top: rows[0], bottom: rows[1], left: columns[0], right: columns[1] }, [from, to] = areaText(place).split(':'), sheet = `${match[1].startsWith('$') ? '$' : ''}${quoted(move.to)}`, fixed = (address: string, like: string) => (like.includes('$') ? address.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2') : address);
    return `${sheet}.${fixed(from, match[2])}${match[3] ? `:${item.slice(item.indexOf(':', match[1].length + 1) + 1).startsWith('.') ? '' : sheet}.${fixed(to ?? from, match[3])}` : ''}`;
  }).filter(Boolean).join(' ');
}
function followMoves(parts: PackageParts, moves: readonly Move[]) {
  const follow = (text: string) => text.replace(/ ((?:table:cell-range-address|chart:values-cell-range-address|chart:label-cell-address|table:end-cell-address|table:source-cell-range-addresses|draw:notify-on-update-of-ranges))="([^"]*)"/g, (whole, name: string, value: string) => { const old = xmlDecode(value), next = movedRanges(old, moves); return next === old ? whole : ` ${name}="${xmlEscapeAttr(next)}"`; });
  for (const name of parts.source.names) if (/^[^/]+\/content\.xml$/i.test(name)) { const text = parts.text(name)!; if (!/<chart:chart\b/.test(text)) continue; const next = follow(text); if (next !== text) parts.set(name, next); }
  // In the workbook itself only charts, pictures and pivot tables: its names and filters are written from the document.
  const text = parts.text('content.xml')!, next = text.replace(/<(?:draw:object|draw:frame|table:source-cell-range|draw:g)\b[^>]*>/g, follow);
  if (next !== text) parts.set('content.xml', next);
}

// ---------- view settings and the title ----------
const VIEW_ITEMS = ['HorizontalSplitMode', 'VerticalSplitMode', 'HorizontalSplitPosition', 'VerticalSplitPosition', 'PositionRight', 'PositionBottom', 'ZoomValue', 'ShowGrid'];
/** Frozen rows, zoom, grid lines and the sheet shown first, set in the file's own view settings. */
function patchSettings(parts: PackageParts, before: SheetDocument, doc: SheetDocument, was: string, now: string) {
  if (was === now) return;
  const text = parts.text('settings.xml');
  if (!text || !/config:name="Tables"/.test(text)) { if (text) parts.set('settings.xml', now); return; }
  const view = (source: string) => { const root = xmlTree(source); const find = (element: XmlSourceElement): XmlSourceElement | undefined => (element.attrs['config:name'] === 'Tables' ? element : element.children.map(find).find(Boolean)); const tables = find(root)!; const parent = (element: XmlSourceElement): XmlSourceElement | undefined => (element.children.includes(tables) ? element : element.children.map(parent).find(Boolean)); return { tables, holder: parent(root)!, item: (holder: XmlSourceElement | undefined, name: string) => holder?.children.find(child => child.local === 'config-item' && child.attrs['config:name'] === name) }; };
  const own = view(text), old = view(was), next = view(now), edits: XmlEdit[] = [], ids = new Map(before.sheets.map(sheet => [sheet.id, sheet.name]));
  const entries: string[] = [];
  doc.sheets.forEach((sheet, index) => {
    const name = ids.get(sheet.id), entry = own.tables.children.find(item => item.attrs['config:name'] === name), wasEntry = old.tables.children.find(item => item.attrs['config:name'] === name), nowEntry = next.tables.children[index];
    if (!entry || !wasEntry) { entries.push(now.slice(nowEntry.start, nowEntry.end)); return; }
    const changes: XmlEdit[] = [], open = { start: entry.start, end: entry.openEnd };
    if (sheet.name !== name) changes.push({ ...open, text: xmlTagWith(text.slice(open.start, open.end), { 'config:name': sheet.name }) });
    for (const key of VIEW_ITEMS) {
      const value = next.item(nowEntry, key), mine = own.item(entry, key);
      if (value!.text === old.item(wasEntry, key)!.text) continue;
      const xml = now.slice(value!.start, value!.end);
      changes.push(mine ? { start: mine.start, end: mine.end, text: xml } : { start: entry.closeStart, end: entry.closeStart, text: xml });
    }
    entries.push(applyXmlEdits(text.slice(entry.start, entry.end), changes.map(edit => ({ start: edit.start - entry.start, end: edit.end - entry.start, text: edit.text }))));
  });
  edits.push({ start: own.tables.openEnd, end: own.tables.closeStart, text: entries.join('') });
  const active = own.item(own.holder, 'ActiveTable'), shown = next.item(next.holder, 'ActiveTable')!;
  if (shown.text !== old.item(old.holder, 'ActiveTable')!.text) edits.push(active ? { start: active.openEnd, end: active.closeStart, text: xmlEscapeText(shown.text) } : { start: own.tables.end, end: own.tables.end, text: now.slice(shown.start, shown.end) });
  const out = applyXmlEdits(text, edits);
  if (out !== text) parts.set('settings.xml', out);
}
/** The title in the file's own details (the OpenDocument form). */
export function setMetaTitle(parts: PackageParts, title: string, now: Date) {
  const text = parts.text('meta.xml');
  if (!text) return;
  const meta = xmlChild(xmlTree(text), 'meta');
  if (!meta || meta.closeStart === meta.end) return;
  const own = xmlChild(meta, 'title'), date = xmlChild(meta, 'date'), edits: XmlEdit[] = [];
  edits.push(own ? { start: own.start, end: own.end, text: `<dc:title>${xmlEscapeText(title)}</dc:title>` } : { start: meta.openEnd, end: meta.openEnd, text: `<dc:title xmlns:dc="${ODF.dc}">${xmlEscapeText(title)}</dc:title>` });
  if (date) edits.push({ start: date.start, end: date.end, text: `<dc:date>${now.toISOString().slice(0, 19)}</dc:date>` });
  parts.set('meta.xml', applyXmlEdits(text, edits));
}
