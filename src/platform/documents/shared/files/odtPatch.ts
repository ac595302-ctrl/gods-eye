import { matchLines } from '../../../sheets/shared/files/lineMatch';
import { setMetaTitle } from '../../../sheets/shared/files/odsPatch';
import type { PackageSource } from '../../../sheets/shared/files/xlsxRead';
import { applyXmlEdits, xmlEscapeAttr, xmlEscapeText, xmlTagWith, type XmlEdit } from '../../../sheets/shared/xml';
import { flowEdits, longestRising, patchInline, type FlowLine, type InlinePiece, type InlineWriter } from '../../../studio/originals/shared/inlinePatch';
import { PackageParts, type PatchedParts, type SaveLoss } from '../../../studio/originals/shared/packageParts';
import { runsPlainText, type DocBlock, type DocComment, type StudioDocument, type TextAlign, type TextRun } from '../docModel';
import { pairLines, sameLook, splitLines, withDocumentIds, type DocPatchOptions } from './docxPatch';
import { fileLines, type FileLine, type FileRole } from './fileForm';
import { newOdtTrace, ODT_FIELDS, odtChild, odtChildren, odtRows, odtText, odtTree, readOdt, settleSpaces, type MixedEl, type OdtTrace } from './odtTranslator';

/** Saving a document back into the .odt file it came from (21 Dec 2026), as docxPatch does for .docx: only changed
 * paragraphs are written, and in them only the changed letters; pictures, notes, fields, sections, styles and page
 * design stay. A look the file has no style for gets one of its own among the document's automatic styles. */

const NAMES: Record<string, string> = { office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0', text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0', table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0', style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0', fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0', xlink: 'http://www.w3.org/1999/xlink', dc: 'http://purl.org/dc/elements/1.1/' };
const CALLOUT_FILLS: Record<string, string> = { info: '#eef3f8', warning: '#fff4e5', evidence: '#e8f4fa' };
type Piece = InlinePiece<TextRun, MixedEl>;
type Unit = OdtTrace['units'][number];
type Old = FileLine & { unit: Unit };
/** A block as one line: a list is one element here. */
const blockLine = (block: DocBlock): FileLine => (block.kind === 'list' ? { id: block.id, role: 'item', runs: [], text: block.items.map(item => runsPlainText(item.runs)).join('\n') } : fileLines(block)[0]);

export function patchOdt(pkg: PackageSource, doc: StudioDocument, options: DocPatchOptions = {}): PatchedParts & { before: StudioDocument } {
  const trace = newOdtTrace(), before = readOdt(pkg, { id: doc.id, name: doc.source?.name, trace });
  withDocumentIds(before, options.ids);
  if (trace.root!.name !== 'office:document-content') throw new Error('This file is written in a form of the format that this app does not write back. Save it as a new file instead.');
  const parts = new PackageParts(pkg), work = new OdtWork(parts, trace, before, doc);
  work.body();
  if (doc.page && (doc.page.header || doc.page.footer || doc.page.orientation === 'landscape')) work.lose('Page', 'The page size, header and footer chosen here stay in this app. The file keeps its own.');
  work.finish();
  if (doc.title !== before.title) setMetaTitle(parts, doc.title, options.now ?? new Date());
  return { changes: parts.changes, losses: work.losses, before };
}

class OdtWork {
  readonly losses: SaveLoss[] = [];
  private readonly source: string;
  private readonly edits: XmlEdit[] = [];
  private readonly styles: string[] = [];
  private readonly styleKeys = new Map<string, string>();
  private readonly automatic: Map<string, MixedEl>;
  private readonly named: Set<string>;
  private readonly spanStyle = new Map<MixedEl, MixedEl | undefined>();
  constructor(private readonly parts: PackageParts, private readonly trace: OdtTrace, private readonly before: StudioDocument, private readonly doc: StudioDocument) {
    this.source = trace.text;
    this.automatic = new Map(odtChildren(odtChild(trace.root, 'automatic-styles'), 'style').map(style => [`${style.attrs['style:family']}|${style.attrs['style:name']}`, style]));
    this.named = new Set([...(parts.text('styles.xml') ?? '').matchAll(/<style:style\b[^>]*?\sstyle:name="([^"]+)"/g)].map(item => item[1]));
  }
  lose(what: string, detail: string) { if (!this.losses.some(item => item.what === what && item.detail === detail)) this.losses.push({ what, detail }); }
  private slice(element: { start: number; end: number }) { return this.source.slice(element.start, element.end); }
  private tag(element: MixedEl) { return this.source.slice(element.start, element.openEnd).replace(/\s*\/?>$/, ''); }

  // ---------- text ----------
  private pieces(paragraph: MixedEl): Piece[] {
    const out: Piece[] = [];
    const walk = (element: MixedEl, path: readonly MixedEl[]) => element.children.forEach((child, index) => {
      const run = this.trace.shown.get(element)?.get(index), [start, end] = element.at[index];
      if (run) out.push({ path, text: run.text, style: run, xml: this.source.slice(start, end) });
      else if (typeof child !== 'string' && (child.local === 'span' || child.local === 'a' || ODT_FIELDS.has(child.local)) && child.children.length && this.shows(child)) walk(child, [...path, child]);
      else out.push({ path, text: '', style: { text: '' }, xml: this.source.slice(start, end) });
    });
    walk(paragraph, []);
    return out;
  }
  private shows(element: MixedEl): boolean { return Boolean(this.trace.shown.get(element)?.size) || element.children.some(child => typeof child !== 'string' && this.shows(child)); }
  private readonly writer: InlineWriter<TextRun, MixedEl> = {
    same: sameLook,
    // Another look leaves the file's own look; a link stays only for the same address.
    within: (path, style) => { const link = path.find(item => item.local === 'a'); return link && link.attrs['xlink:href'] === style.href ? path.slice(0, path.indexOf(link) + 1).filter(item => item.local === 'a') : []; },
    open: element => this.source.slice(element.start, element.openEnd),
    close: element => this.source.slice(element.closeStart, element.end),
    wrap: (xml, style, path) => (style.href && !path.some(item => item.local === 'a') ? `<text:a xlink:type="simple" xlink:href="${xmlEscapeAttr(style.href)}">${xml}</text:a>` : xml),
    text: (text, style, base, path) => {
      const inner = odtText(text);
      if (base && path === base.path) return inner;
      const name = this.textStyle(style, base);
      return name ? `<text:span text:style-name="${name}">${inner}</text:span>` : inner;
    },
  };
  /** The automatic style for letters that look like the ones beside them but for what was changed. */
  private textStyle(style: TextRun, base: Piece | undefined): string | undefined {
    const attrs: Record<string, string> = {}, was = base?.style ?? { text: '' };
    let parent = '';
    for (const span of base?.path ?? []) {
      const own = span.local === 'span' ? this.automatic.get(`text|${span.attrs['text:style-name'] ?? ''}`) : undefined;
      if (span.local === 'span' && !own) parent = span.attrs['text:style-name'] ?? parent;
      if (own) { parent = own.attrs['style:parent-style-name'] ?? parent; Object.assign(attrs, odtChild(own, 'text-properties')?.attrs); }
    }
    const set = (now: unknown, then: unknown, on: Record<string, string>, off: Record<string, string>) => { if (Boolean(now) !== Boolean(then)) for (const [name, value] of Object.entries(now ? on : off)) { if (value) attrs[name] = value; else delete attrs[name]; } };
    set(style.bold, was.bold, { 'fo:font-weight': 'bold' }, { 'fo:font-weight': parent ? 'normal' : '' });
    set(style.italic, was.italic, { 'fo:font-style': 'italic' }, { 'fo:font-style': parent ? 'normal' : '' });
    set(style.underline, was.underline, { 'style:text-underline-style': 'solid', 'style:text-underline-width': 'auto', 'style:text-underline-color': 'font-color' }, { 'style:text-underline-style': parent ? 'none' : '', 'style:text-underline-width': '', 'style:text-underline-color': '' });
    set(style.strike, was.strike, { 'style:text-line-through-style': 'solid' }, { 'style:text-line-through-style': parent ? 'none' : '', 'style:text-line-through-type': '' });
    set(style.code, was.code, { 'fo:font-family': 'Menlo, monospace', 'style:font-name': '' }, { 'fo:font-family': '', 'style:font-name': '' });
    if ((style.color ?? '') !== (was.color ?? '')) { if (style.color) attrs['fo:color'] = style.color; else delete attrs['fo:color']; }
    if (style.highlight) this.lose('Highlighting', 'Highlighted words are written without their highlight.');
    if (!Object.keys(attrs).length) return parent || undefined;
    return this.style('text', parent, `<style:text-properties${attrsXml(attrs)}/>`);
  }
  /** Adds an automatic style, or gives the one that is there already. */
  private style(family: 'text' | 'paragraph', parent: string, inner: string): string {
    const key = `${family}|${parent}|${inner}`, known = this.styleKeys.get(key);
    if (known) return known;
    for (const [name, own] of this.automatic) if (name.startsWith(`${family}|`) && (own.attrs['style:parent-style-name'] ?? '') === parent && this.source.slice(own.openEnd, own.closeStart) === inner && Object.keys(own.attrs).length === (parent ? 3 : 2)) { this.styleKeys.set(key, own.attrs['style:name']); return own.attrs['style:name']; }
    const name = this.freeName(family === 'text' ? 'GT' : 'GP');
    this.styles.push(`<style:style style:name="${name}" style:family="${family}"${parent ? ` style:parent-style-name="${xmlEscapeAttr(parent)}"` : ''}>${inner}</style:style>`);
    this.styleKeys.set(key, name);
    return name;
  }
  private names?: Set<string>;
  private freeName(prefix: string): string {
    this.names ??= new Set([...this.source.matchAll(/\sstyle:name="([^"]+)"/g)].map(item => item[1]));
    for (let n = 1; ; n++) if (!this.names.has(`${prefix}${n}`)) { this.names.add(`${prefix}${n}`); return `${prefix}${n}`; }
  }

  // ---------- paragraphs ----------
  /** The paragraph style for a role, alignment and note colour, going on from the style the paragraph has. */
  private paragraphStyle(own: string | undefined, line: FileLine, was: FileRole | undefined, wasAlign: TextAlign | undefined): string | undefined {
    const auto = own ? this.automatic.get(`paragraph|${own}`) : undefined;
    let name = own, base: MixedEl | undefined = auto;
    if (line.role !== was) {
      base = undefined;
      const role = line.role;
      if (role.startsWith('heading')) name = this.pick(`Heading_20_${role.slice(-1)}`) ?? this.style('paragraph', this.pick('Heading') ?? '', `<style:text-properties fo:font-weight="bold" fo:font-size="${20 - 2 * Number(role.slice(-1))}pt"/>`);
      else if (role === 'quote') name = this.pick('Quotations') ?? this.style('paragraph', '', '<style:paragraph-properties fo:margin-left="0.5in" fo:border-left="2pt solid #5FA8D3" fo:padding-left="0.15in"/>');
      else if (role === 'divider') name = this.pick('Horizontal_20_Line') ?? this.style('paragraph', '', '<style:paragraph-properties fo:padding-bottom="0.04in" fo:border-bottom="0.5pt solid #A6B4C2"/>');
      else if (role === 'callout') name = this.style('paragraph', this.pick('Text_20_body') ?? this.pick('Standard') ?? '', `<style:paragraph-properties fo:background-color="${CALLOUT_FILLS[line.tone!]}" fo:padding="0.06in"/>`);
      else name = this.pick('Text_20_body') ?? this.pick('Standard');
    } else if ((line.align ?? '') === (wasAlign ?? '')) return own;
    if (line.role !== was && !line.align) return name;
    const properties = { ...odtChild(base, 'paragraph-properties')?.attrs };
    if (line.align) properties['fo:text-align'] = { left: 'start', center: 'center', right: 'end', justify: 'justify' }[line.align]; else delete properties['fo:text-align'];
    const kept = base ? base.children.filter((child): child is MixedEl => typeof child !== 'string' && child.local !== 'paragraph-properties').map(child => this.slice(child)).join('') : '';
    const inside = odtChild(base, 'paragraph-properties'), deep = inside && inside.closeStart > inside.openEnd ? this.source.slice(inside.openEnd, inside.closeStart) : '';
    return this.style('paragraph', base ? base.attrs['style:parent-style-name'] ?? '' : this.isAutomatic(name) ? '' : name ?? '', `<style:paragraph-properties${attrsXml(properties)}${deep ? `>${deep}</style:paragraph-properties>` : '/>'}${kept}`);
  }
  private isAutomatic(name: string | undefined) { return Boolean(name && (this.automatic.has(`paragraph|${name}`) || this.names?.has(name))); }
  private pick(name: string): string | undefined { return this.named.has(name) ? name : undefined; }

  private paragraph(line: FileLine, own: Old | undefined, model: Old | undefined): string | undefined {
    const element = own?.unit.element ?? model?.unit.element, wasCallout = own && line.role === 'callout' && own.role === 'paragraph' && this.fillOf(own) === CALLOUT_FILLS[line.tone!];
    const wasRole = wasCallout ? 'callout' : own && this.fillOf(own) && line.role !== 'callout' && own.role === 'paragraph' ? undefined : (own ?? model)?.role;
    const style = this.paragraphStyle(element?.attrs['text:style-name'], line, wasRole, (own ?? model)?.align);
    const inner = own ? patchInline(this.pieces(own.unit.element), asRuns(line.runs), this.writer) : this.fresh(line.runs, model);
    if (own && inner === null && style === element!.attrs['text:style-name'] && line.role === wasRole) return undefined;
    const heading = line.role.startsWith('heading') ? line.role.slice(-1) : '', sameKind = own && line.role === wasRole;
    const start = sameKind ? xmlTagWith(`${this.tag(own.unit.element)}>`, { 'text:style-name': style ?? null }).slice(0, -1) : `<text:${heading ? 'h' : 'p'}${style ? ` text:style-name="${xmlEscapeAttr(style)}"` : ''}${heading ? ` text:outline-level="${heading}"` : ''}`;
    const body = inner ?? this.source.slice(own!.unit.element.openEnd, own!.unit.element.closeStart);
    return `${start}>${body}</${/^<([^\s>]+)/.exec(start)![1]}>`;
  }
  private fillOf(line: Old): string | undefined {
    const fill = odtChild(this.automatic.get(`paragraph|${line.unit.element.attrs['text:style-name'] ?? ''}`), 'paragraph-properties')?.attrs['fo:background-color']?.toLowerCase();
    return Object.values(CALLOUT_FILLS).find(item => item === fill);
  }
  private fresh(runs: readonly TextRun[], model?: Old): string {
    const base = model && model.role !== 'item' && model.role !== 'table' ? this.pieces(model.unit.element).find(piece => piece.text && !piece.style.href) : undefined;
    return runs.filter(run => run.text).map(run => this.writer.wrap(this.writer.text(run.text, run, base, []), run, [])).join('');
  }

  // ---------- the body ----------
  body() {
    const { before, doc, trace } = this, references = new Set(trace.references);
    const old: Old[] = trace.units.filter(unit => !references.has(unit.block)).map(unit => ({ ...blockLine(unit.block), unit }));
    const next = doc.blocks.map(blockLine), was = pairLines(old, next).map((own, index) => (own && (own.role === 'item') === (next[index].role === 'item') ? own : undefined));
    const lines: FlowLine<MixedEl>[] = next.map((line, index) => {
      const block = doc.blocks[index], own = was[index];
      const xml = block.kind === 'list' ? this.list(block, own) : block.kind === 'table' ? (own ? this.table(own.unit.element, own.unit.block as TableBlock, block) : this.newTable(block)) : this.paragraph(line, own, own ? undefined : like(was, index, line.role));
      return { element: own?.unit.element, ...(xml !== undefined ? { xml } : {}) };
    });
    const oldSources = trace.units.filter(unit => references.has(unit.block)).map(unit => unit.element), sources = doc.citations.length ? fileLines.sources(doc) : [], had = before.citations.length ? fileLines.sources(before) : [];
    if (JSON.stringify(sources) !== JSON.stringify(had)) sources.forEach((line, index) => lines.push(index === 0 && had.length ? { element: oldSources[0] } : { xml: this.paragraph(line, undefined, like(was, next.length, line.role))! }));
    else for (const element of oldSources) lines.push({ element });
    this.comments(lines);
    const holders = new Map<MixedEl, MixedEl>(), hold = (element: MixedEl, top: MixedEl) => { holders.set(element, top); if (element.local === 'section') for (const child of element.children) if (typeof child !== 'string') hold(child, top); };
    for (const child of trace.body!.children) if (typeof child !== 'string') hold(child, child);
    const all = [...old.map(line => line.unit.element), ...oldSources], kept = new Set(lines.map(line => line.element));
    for (const element of all) if (!kept.has(element) && /<draw:(?:frame|custom-shape|g)\b/.test(this.slice(element))) this.lose('Pictures', 'A paragraph that you removed also held a picture. The picture goes with it.');
    this.edits.push(...flowEdits(this.source, all, lines, element => holders.get(element) ?? element, all.length ? holders.get(all[0])!.start : trace.body!.closeStart));
    for (const block of doc.blocks) if (block.kind === 'live-dataset') this.lose('Live data', `“${block.title}” is written as its name. The live table stays in this app.`);
  }

  private list(block: Extract<DocBlock, { kind: 'list' }>, own: Old | undefined): string | undefined {
    const was = own?.unit.block as Extract<DocBlock, { kind: 'list' }> | undefined, items = own?.unit.items ?? [];
    const listStyle = () => { const name = block.ordered ? 'GLNumbers' : 'GLPoints'; if (!this.styleKeys.has(name) && !this.source.includes(`style:name="${name}"`)) this.styles.push(`<text:list-style style:name="${name}">${block.ordered ? '<text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1"/>' : '<text:list-level-style-bullet text:level="1" text:bullet-char="•"/>'}</text:list-style>`); this.styleKeys.set(name, name); return name; };
    const place = new Map(was?.items.map((item, index) => [item.id, index]));
    const from = block.items.map(item => place.get(item.id) ?? -1);
    // Items without a known id are found by their words.
    block.items.forEach((item, index) => { if (from[index] < 0 && was) { const at = was.items.findIndex((entry, n) => !from.includes(n) && runsPlainText(entry.runs) === runsPlainText(item.runs)); if (at >= 0) from[index] = at; } });
    const rising = longestRising(from).size === from.filter(at => at >= 0).length;
    const fresh = (runs: readonly TextRun[], paragraph: MixedEl | undefined, start?: number) => `<text:list-item${start && start !== 1 ? ` text:start-value="${start}"` : ''}><text:p${paragraph?.attrs['text:style-name'] ? ` text:style-name="${xmlEscapeAttr(paragraph.attrs['text:style-name'])}"` : ''}>${this.fresh(runs)}</text:p></text:list-item>`;
    if (!own || !rising || !from.some(at => at >= 0)) return `<text:list text:style-name="${own && was!.ordered === block.ordered ? xmlEscapeAttr(own.unit.element.attrs['text:style-name'] ?? listStyle()) : listStyle()}">${block.items.map((item, index) => fresh(item.runs, items[Math.max(0, from[index])]?.paragraphs[0], index ? undefined : block.start)).join('')}</text:list>`;
    const edits: XmlEdit[] = [], element = own.unit.element;
    let last = -1;
    block.items.forEach((item, index) => {
      const at = from[index];
      if (at >= 0) { last = at; edits.push(...this.paragraphs(items[at].paragraphs, item.runs)); return; }
      const beside = last >= 0 ? items[last].item : items[from.find(place => place >= 0)!].item;
      // After an item that holds a deeper list, the new one is that list's neighbour, not its first item.
      const xml = fresh(item.runs, items[Math.max(last, 0)].paragraphs[0]), spot = last >= 0 ? beside.end : beside.start;
      edits.push({ start: spot, end: spot, text: xml });
    });
    items.forEach(({ item, paragraphs }, index) => {
      if (from.includes(index)) return;
      const deeper = item.children.some(child => typeof child !== 'string' && child.local === 'list' && items.some((entry, n) => from.includes(n) && entry.item.start > child.start && entry.item.end < child.end));
      const inside = items.some((entry, n) => n !== index && !from.includes(n) && entry.item.start < item.start && entry.item.end > item.end && !this.holdsKept(entry.item, items, from));
      if (inside) return;
      if (deeper) for (const paragraph of paragraphs) edits.push({ start: paragraph.start, end: paragraph.end, text: '' }); else edits.push({ start: item.start, end: item.end, text: '' });
    });
    if (was!.ordered !== block.ordered) edits.push({ start: element.start, end: element.openEnd, text: xmlTagWith(this.source.slice(element.start, element.openEnd), { 'text:style-name': listStyle() }) });
    if (!edits.length) return undefined;
    return applyXmlEdits(this.slice(element), edits.filter(edit => !edits.some(other => other !== edit && !other.text && other.end > other.start && other.start <= edit.start && other.end >= edit.end && other.end - other.start > edit.end - edit.start)).map(edit => ({ start: edit.start - element.start, end: edit.end - element.start, text: edit.text })));
  }
  private holdsKept(item: MixedEl, items: ReadonlyArray<{ item: MixedEl }>, from: readonly number[]) { return items.some((entry, n) => from.includes(n) && entry.item.start > item.start && entry.item.end < item.end); }
  /** The paragraphs of one cell or list item with new text. */
  private paragraphs(paragraphs: readonly MixedEl[], runs: readonly TextRun[]): XmlEdit[] {
    const pieces = paragraphs.map(item => this.pieces(item)), texts = pieces.map(list => list.map(piece => piece.text).join('')), lines = splitLines(runs, texts), edits: XmlEdit[] = [];
    const map = lines.length === paragraphs.length ? undefined : matchLines(texts, lines.map(runsPlainText)), used = new Set<number>();
    let last = paragraphs[0];
    lines.forEach((line, index) => {
      const at = map ? map.before(index) : index, own = at >= 0 && at < paragraphs.length && !used.has(at) ? paragraphs[at] : undefined;
      if (own) { used.add(at); last = own; const inner = patchInline(pieces[at], asRuns(line), this.writer); if (inner !== null) edits.push({ start: own.start, end: own.end, text: `${this.tag(own)}>${inner}</${own.name}>` }); }
      else edits.push({ start: last.end, end: last.end, text: `${this.tag(last)}>${this.fresh(line)}</${last.name}>` });
    });
    paragraphs.forEach((item, index) => { if (!used.has(index)) edits.push({ start: item.start, end: item.end, text: '' }); });
    return edits;
  }

  private table(table: MixedEl, was: TableBlock, block: TableBlock): string | undefined {
    const before = [was.headers, ...was.rows], after = [block.headers, ...block.rows], rows = odtRows(table).filter(row => odtChild(row, 'table-cell'));
    const keys = (grid: TextRun[][][]) => grid.map(row => row.map(runsPlainText).join('\u0001')), wasWidth = before[0].length, width = after[0].length;
    const columnsOf = (grid: TextRun[][][], count: number) => Array.from({ length: count }, (_, column) => grid.map(row => runsPlainText(row?.[column] ?? [])).join('\u0001'));
    const rowMap = matchLines(keys(before), keys(after)), columnMap = wasWidth === width ? undefined : matchLines(columnsOf(before, wasWidth), columnsOf(rowMap.same && before.length === after.length ? after : before.map((_, index) => after[rowMap.after(index)] ?? []), width));
    const edits: XmlEdit[] = [], paragraphsOf = (cell: MixedEl) => cell.children.filter((child): child is MixedEl => typeof child !== 'string' && (child.local === 'p' || child.local === 'h'));
    const setCell = (cell: MixedEl, runs: readonly TextRun[]): XmlEdit[] => { const own = paragraphsOf(cell); return own.length ? this.paragraphs(own, runs) : [{ start: cell.start, end: cell.end, text: `${this.tag(cell)}><text:p>${this.fresh(runs)}</text:p></${cell.name}>` }]; };
    const cells = (row: MixedEl, next: TextRun[][], had: TextRun[][] | undefined): XmlEdit[] => {
      const list = odtChildren(row, 'table-cell'), out: XmlEdit[] = [];
      let last = list[0];
      next.forEach((runs, column) => {
        const from = columnMap ? columnMap.before(column) : column, own = from >= 0 ? list[from] : undefined;
        if (own) { last = own; if (!had || runsPlainText(had[from] ?? []) !== runsPlainText(runs) || !looksSame(had[from] ?? [], runs)) out.push(...setCell(own, runs)); return; }
        if (from >= 0 && from < wasWidth) { if (runsPlainText(runs)) this.lose('Table', 'Text in a table cell that is joined with the one beside it in the file is not written.'); return; }
        const tag = xmlTagWith(`${this.tag(last)}>`, { 'table:number-columns-spanned': null, 'table:number-rows-spanned': null, 'office:value': null, 'table:formula': null, 'office:value-type': 'string' }).slice(0, -1), first = paragraphsOf(last)[0];
        out.push({ start: last.end, end: last.end, text: `${tag}>${first ? this.tag(first) : '<text:p'}>${this.fresh(runs)}</text:p></${last.name}>` });
      });
      if (columnMap) list.forEach((cell, column) => { if (columnMap.after(column) < 0) out.push({ start: cell.start, end: cell.end, text: '' }); });
      return out;
    };
    const kept = new Set<number>();
    let last = rows[0];
    after.forEach((row, index) => {
      const from = rowMap.before(index), own = from >= 0 ? rows[from] : undefined;
      if (own) { kept.add(from); last = own; edits.push(...cells(own, row, before[from])); return; }
      const model = last === rows[0] && rows[1] ? rows[1] : last, text = applyXmlEdits(this.slice(model), cells(model, row, undefined).map(edit => ({ start: edit.start - model.start, end: edit.end - model.start, text: edit.text })));
      // After the heading rows' own element, not inside it.
      const heading = table.children.find((child): child is MixedEl => typeof child !== 'string' && child.local === 'table-header-rows' && child.start < last.start && child.end > last.end), spot = heading ? heading.end : last.end;
      edits.push({ start: spot, end: spot, text });
    });
    rows.forEach((row, index) => { if (!kept.has(index)) edits.push({ start: row.start, end: row.end, text: '' }); });
    for (const heading of odtChildren(table, 'table-header-rows')) if (!odtRows(heading).some(row => kept.has(rows.indexOf(row)))) { for (let n = edits.length - 1; n >= 0; n--) if (edits[n].start >= heading.start && edits[n].end <= heading.end && edits[n].end > edits[n].start) edits.splice(n, 1); edits.push({ start: heading.start, end: heading.end, text: '' }); }
    if (columnMap) {
      const columns = odtChildren(table, 'table-column'), counts = columns.map(column => Number(column.attrs['table:number-columns-repeated'] ?? 1) || 1);
      if (columns.length && counts.reduce((sum, count) => sum + count, 0) === wasWidth) {
        const each = columns.flatMap((column, index) => Array.from({ length: counts[index] }, () => xmlTagWith(this.slice(column), { 'table:number-columns-repeated': null })));
        columns.forEach((column, index) => edits.push({ start: column.start, end: column.end, text: index ? '' : Array.from({ length: width }, (_, at) => each[Math.max(0, columnMap.before(at))]).join('') }));
      }
    }
    if (!edits.length) return undefined;
    return applyXmlEdits(this.slice(table), edits.map(edit => ({ start: edit.start - table.start, end: edit.end - table.start, text: edit.text })));
  }
  private newTable(block: TableBlock): string {
    const columns = Math.max(block.headers.length, ...block.rows.map(row => row.length), 1), taken = new Set([...this.source.matchAll(/\stable:name="([^"]+)"/g)].map(item => item[1]));
    let n = 1; while (taken.has(`Table${n}`)) n++;
    const row = (cells: TextRun[][], bold: boolean) => `<table:table-row>${Array.from({ length: columns }, (_, column) => `<table:table-cell office:value-type="string"><text:p>${this.fresh((cells[column] ?? []).map(run => (bold ? { ...run, bold: true } : run)))}</text:p></table:table-cell>`).join('')}</table:table-row>`;
    return `<table:table table:name="Table${n}"><table:table-column table:number-columns-repeated="${columns}"/><table:table-header-rows>${row(block.headers, true)}</table:table-header-rows>${block.rows.map(cells => row(cells, false)).join('')}</table:table>`;
  }

  // ---------- comments ----------
  private comments(lines: FlowLine<MixedEl>[]) {
    const key = (comment: DocComment) => JSON.stringify([comment.blockId, comment.author ?? 'Operator', comment.text.trim()]), left = new Map<string, DocComment[]>();
    for (const comment of this.before.comments) left.set(key(comment), [...(left.get(key(comment)) ?? []), comment]);
    const added = this.doc.comments.filter(comment => { const own = left.get(key(comment)); if (!own?.length) return true; own.pop(); return false; }), removed = [...left.values()].flat();
    if (this.doc.comments.some(comment => comment.resolved)) this.lose('Comments', 'Comments marked as done show as open in the file.');
    for (const comment of removed) {
      const index = this.doc.blocks.findIndex(block => block.id === comment.blockId);
      if (index < 0) continue;
      const line = lines[index], text = line.xml ?? this.slice(line.element!);
      const next = text.replace(/<office:annotation\b[^>]*>[^]*?<\/office:annotation>/g, whole => (annotationText(whole) === comment.text.trim() ? '' : whole));
      if (next !== text) line.xml = next;
    }
    for (const comment of added) {
      const index = this.doc.blocks.findIndex(block => block.id === comment.blockId);
      if (index < 0) continue;
      const line = lines[index], text = line.xml ?? this.slice(line.element!), start = /<text:(?:p|h)\b[^>]*?(\/?)>/.exec(text);
      if (!start) continue;
      const note = `<office:annotation><dc:creator>${xmlEscapeText(comment.author ?? 'Operator')}</dc:creator><dc:date>${new Date(comment.createdAt).toISOString()}</dc:date>${comment.text.split('\n').map(item => `<text:p>${odtText(item)}</text:p>`).join('')}</office:annotation>`;
      const open = start[1] ? `${start[0].replace(/\s*\/>$/, '')}>${note}</text:${start[0].startsWith('<text:h') ? 'h' : 'p'}>` : start[0] + note;
      line.xml = text.slice(0, start.index) + open + text.slice(start.index + start[0].length);
    }
  }
  finish() {
    if (this.styles.length) {
      const own = odtChild(this.trace.root, 'automatic-styles'), all = this.styles.join('');
      if (own) this.edits.push(own.closeStart === own.end ? { start: own.start, end: own.end, text: `<office:automatic-styles>${all}</office:automatic-styles>` } : { start: own.closeStart, end: own.closeStart, text: all });
      else { const body = odtChild(this.trace.root, 'body')!; this.edits.push({ start: body.start, end: body.start, text: `<office:automatic-styles>${all}</office:automatic-styles>` }); }
    }
    if (!this.edits.length) return;
    const text = settleSpaces(applyXmlEdits(this.source, this.edits)), root = this.source.slice(this.trace.root!.start, this.trace.root!.openEnd);
    const missing = Object.entries(NAMES).filter(([prefix]) => !root.includes(`xmlns:${prefix}=`)).map(([prefix, ns]) => ` xmlns:${prefix}="${ns}"`).join('');
    this.parts.set('content.xml', missing ? text.replace('<office:document-content', `<office:document-content${missing}`) : text);
  }
}

type TableBlock = Extract<DocBlock, { kind: 'table' }>;
const asRuns = (runs: readonly TextRun[]) => runs.map(run => ({ text: run.text, style: run }));
const attrsXml = (attrs: Readonly<Record<string, string>>) => Object.entries(attrs).map(([name, value]) => ` ${name}="${xmlEscapeAttr(value)}"`).join('');
const looksSame = (a: readonly TextRun[], b: readonly TextRun[]) => { const spread = (runs: readonly TextRun[]) => runs.flatMap(run => Array.from({ length: run.text.length }, () => run)), left = spread(a), right = spread(b); return left.length === right.length && left.every((run, index) => sameLook(run, right[index])); };
/** An annotation's words as the reader gives them. */
function annotationText(xml: string): string {
  const element = odtTree(xml.replace(/^<office:annotation/, `<office:annotation${Object.entries({ ...NAMES, loext: 'urn:x', meta: 'urn:y' }).map(([prefix, ns]) => ` xmlns:${prefix}="${ns}"`).join('')}`));
  return odtChildren(element, 'p').map(p => p.children.filter(child => typeof child === 'string').join('')).join('\n').trim();
}
function like(was: ReadonlyArray<Old | undefined>, index: number, role: FileRole): Old | undefined {
  const plain = role === 'callout' || role === 'divider' ? 'paragraph' : role, fits = (line: Old | undefined) => (line && line.role === plain && line.text.trim() ? line : undefined);
  for (let at = index - 1; at >= 0; at--) { const found = fits(was[at]); if (found) return found; }
  for (let at = index + 1; at < was.length; at++) { const found = fits(was[at]); if (found) return found; }
  return undefined;
}
