import { setCoreTitle } from '../../../sheets/shared/files/xlsxPatch';
import { matchLines } from '../../../sheets/shared/files/lineMatch';
import type { PackageSource } from '../../../sheets/shared/files/xlsxRead';
import { applyXmlEdits, xmlChild, xmlChildren, xmlEscapeAttr, xmlEscapeText, xmlTree, type XmlEdit, type XmlSourceElement } from '../../../sheets/shared/xml';
import { elementWith, flowEdits, patchInline, type FlowLine, type InlinePiece, type InlineWriter } from '../../../studio/originals/shared/inlinePatch';
import { insertInside, PackageParts, type PatchedParts, type SaveLoss } from '../../../studio/originals/shared/packageParts';
import { runsPlainText, type DocBlock, type DocComment, type StudioDocument, type TextRun } from '../docModel';
import { documentIds, fileLines, withDocumentIds, type FileLine } from './fileForm';
import { DOCX_HOLDERS, newDocxTrace, readDocx, runPartText, type DocxTrace } from './docxTranslator';

/** Saving a document back into the .docx file it came from (21 Dec 2026). The file is read again and compared with the
 * document paragraph by paragraph. A paragraph that did not change stays character for character; in one that did, only
 * the changed letters are written, in the look of the letters beside them. Pictures, fields, footnotes, bookmarks,
 * tracked changes, sections, styles and themes stay where they are. */

export { documentIds, withDocumentIds };
export type DocPatchOptions = { ids?: readonly string[]; now?: Date };
export type DocPatched = PatchedParts & { before: StudioDocument };
const MAIN = 'word/document.xml', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const P_ORDER = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr', 'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap',
  'overflowPunct', 'topLinePunct', 'autoSpaceDE', 'autoSpaceDN', 'bidi', 'adjustRightInd', 'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection',
  'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'];
const R_ORDER = ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike', 'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color', 'spacing', 'w',
  'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText', 'vertAlign', 'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath', 'rPrChange'];
const CALLOUT_FILLS: Record<string, string> = { info: 'EEF3F8', warning: 'FFF4E5', evidence: 'E8F4FA' };
const attr = (element: XmlSourceElement | undefined, name: string) => element?.attrs[`w:${name}`];
const val = (element: XmlSourceElement | undefined, local: string) => attr(xmlChild(element, local), 'val');

export function patchDocx(pkg: PackageSource, doc: StudioDocument, options: DocPatchOptions = {}): DocPatched {
  const trace = newDocxTrace(), before = readDocx(pkg, { id: doc.id, name: doc.source?.name, trace });
  withDocumentIds(before, options.ids);
  const parts = new PackageParts(pkg), root = xmlTree(trace.text);
  if (root.name !== 'w:document' || !root.ns.startsWith('http://schemas.openxmlformats.org/')) throw new Error('This file is written in a form of the format that this app does not write back. Save it as a new file instead.');
  const work = new DocxWork(parts, trace, before, doc);
  work.body();
  if ((before.page?.header ?? '') !== (doc.page?.header?.trim() ?? '')) work.margin('header', doc.page?.header?.trim() ?? '');
  if ((before.page?.footer ?? '') !== (doc.page?.footer?.trim() ?? '')) work.margin('footer', doc.page?.footer?.trim() ?? '');
  work.finish();
  if (doc.title !== before.title) setCoreTitle(parts, doc.title, options.now ?? new Date());
  return { changes: parts.changes, losses: work.losses, before };
}

/** One paragraph, list item or table as the file has it now. */
type OldLine = FileLine & { element: XmlSourceElement; block: DocBlock };

class DocxWork {
  readonly losses: SaveLoss[] = [];
  private readonly source: string;
  private readonly edits: XmlEdit[] = [];
  private readonly holders = new Map<XmlSourceElement, XmlSourceElement>();
  private readonly links = new Map<string, string>();
  private readonly hrefOf = new Map<string, string>();
  private hyperlinkStyle?: string;
  constructor(private readonly parts: PackageParts, private readonly trace: DocxTrace, private readonly before: StudioDocument, private readonly doc: StudioDocument) {
    this.source = trace.text;
    for (const rel of parts.relations(MAIN)) if (rel.type.endsWith('/hyperlink')) { this.hrefOf.set(rel.id, rel.target); if (!this.links.has(rel.target)) this.links.set(rel.target, rel.id); }
    for (const top of trace.body?.children ?? []) this.hold(top, top);
  }
  private hold(element: XmlSourceElement, top: XmlSourceElement) {
    this.holders.set(element, top);
    if (element.local === 'sdt' || element.local === 'sdtContent' || element.local === 'customXml') for (const child of element.children) this.hold(child, top);
  }
  private lose(what: string, detail: string) { if (!this.losses.some(item => item.what === what && item.detail === detail)) this.losses.push({ what, detail }); }
  private slice(element: XmlSourceElement) { return this.source.slice(element.start, element.end); }

  // ---------- text ----------
  /** The paragraph as pieces: its letters with their runs, and between them everything our editor does not show. */
  private pieces(paragraph: XmlSourceElement): InlinePiece<TextRun>[] {
    const out: InlinePiece<TextRun>[] = [];
    const shows = (element: XmlSourceElement): boolean => (element.local === 'r' ? this.trace.shown.has(element) : (DOCX_HOLDERS.has(element.local) || element.local === 'sdtContent') && element.children.some(shows));
    const walk = (children: readonly XmlSourceElement[], path: readonly XmlSourceElement[]) => {
      for (const child of children) {
        if (child.local === 'pPr' && !path.length) continue;
        const shown = this.trace.shown.get(child);
        if (shown) {
          const rPr = xmlChild(child, 'rPr'), look = rPr ? this.slice(rPr) : '', inner = child.children.filter(item => item !== rPr);
          const group = inner.length > 1 ? { xml: this.slice(child), count: inner.length } : undefined;
          for (const item of inner) out.push({ path, text: runPartText(item) ?? '', style: shown, xml: group ? `<w:r>${look}${this.slice(item)}</w:r>` : this.slice(child), ...(group ? { group } : {}) });
          this.looks.set(shown, rPr);
        } else if (child.local !== 'r' && shows(child)) {
          const holder = child.local === 'sdt' ? xmlChild(child, 'sdtContent')! : child;
          this.opened.set(holder, [this.source.slice(child.start, holder.openEnd), this.source.slice(holder.closeStart, child.end)]);
          walk(holder.children, [...path, holder]);
        } else out.push({ path, text: '', style: { text: '' }, xml: this.slice(child) });
      }
    };
    walk(paragraph.children, []);
    return out;
  }
  private readonly looks = new Map<TextRun, XmlSourceElement | undefined>();
  private readonly opened = new Map<XmlSourceElement, [string, string]>();
  private linkOf(path: readonly XmlSourceElement[]): string | undefined {
    const link = path.find(item => item.local === 'hyperlink');
    return link ? this.hrefOf.get(link.attrs['r:id'] ?? '') : undefined;
  }
  private readonly writer: InlineWriter<TextRun> = {
    same: sameLook,
    within: (path, style) => path.filter(item => item.local !== 'hyperlink' || this.linkOf([item]) === style.href),
    open: element => this.opened.get(element)![0],
    close: element => this.opened.get(element)![1],
    wrap: (xml, style, path) => (style.href && this.linkOf(path) !== style.href ? `<w:hyperlink r:id="${this.link(style.href)}" w:history="1">${xml}</w:hyperlink>` : xml),
    text: (text, style, base) => `<w:r>${this.look(style, base?.style)}${textXml(text)}</w:r>`,
  };
  private link(href: string): string {
    let id = this.links.get(href);
    if (!id) { id = this.parts.relate(MAIN, `${REL}/hyperlink`, href, true); this.links.set(href, id); }
    return id;
  }
  /** A run's properties: those of the letters beside it, with what differs set. */
  private look(style: TextRun, base: TextRun | undefined): string {
    const own = base && this.looks.get(base), was = base ?? { text: '' }, changes: Record<string, string> = {};
    const toggle = (now: boolean | undefined, then: boolean | undefined, local: string, xml: string, also?: string) => { if (Boolean(now) !== Boolean(then)) { changes[local] = now ? xml : ''; if (also) changes[also] = now ? xml.replace(local, also) : ''; } };
    toggle(style.bold, was.bold, 'b', '<w:b/>', 'bCs');
    toggle(style.italic, was.italic, 'i', '<w:i/>', 'iCs');
    toggle(style.underline, was.underline, 'u', '<w:u w:val="single"/>');
    toggle(style.strike, was.strike, 'strike', '<w:strike/>');
    if (!style.strike && was.strike) changes.dstrike = '';
    toggle(style.code, was.code, 'rFonts', '<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo" w:cs="Menlo"/>');
    if ((style.color ?? '') !== (was.color ?? '')) changes.color = style.color ? `<w:color w:val="${xmlEscapeAttr(style.color.replace('#', '').toUpperCase())}"/>` : '';
    if ((style.highlight ?? '') !== (was.highlight ?? '')) changes.highlight = style.highlight ? `<w:highlight w:val="${xmlEscapeAttr(style.highlight)}"/>` : '';
    if (Boolean(style.href) !== Boolean(was.href)) {
      if (style.href) changes.rStyle = `<w:rStyle w:val="${this.linkStyle()}"/>`;
      else if (own && val(own, 'rStyle') === this.linkStyle()) changes.rStyle = '';
    }
    if (!Object.keys(changes).length) return own ? this.slice(own) : '';
    const xml = elementWith(this.source, own, '<w:rPr', changes, R_ORDER);
    return xml === '<w:rPr/>' ? '' : xml;
  }
  private linkStyle(): string {
    if (this.hyperlinkStyle) return this.hyperlinkStyle;
    const root = this.parts.has('word/styles.xml') ? xmlTree(this.parts.text('word/styles.xml')!) : undefined;
    const own = xmlChildren(root, 'style').find(style => (val(style, 'name') ?? '').toLowerCase() === 'hyperlink');
    if (!own && root) this.addStyle('<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F5F99"/><w:u w:val="single"/></w:rPr></w:style>');
    return (this.hyperlinkStyle = attr(own, 'styleId') ?? 'Hyperlink');
  }
  private addStyle(xml: string) { this.parts.set('word/styles.xml', insertInside(this.parts.text('word/styles.xml')!, xml)); }
  /** The id of the style that stands for a role, made when the file has none. */
  private styleOf(role: string): string {
    const known = this.roleStyles.get(role);
    if (known) return known;
    // The style with the role's own name before one that is only based on it: it is the shortest list of steps.
    const root = this.parts.has('word/styles.xml') ? xmlTree(this.parts.text('word/styles.xml')!) : undefined;
    const name = { heading1: 'heading 1', heading2: 'heading 2', heading3: 'heading 3', heading4: 'heading 4', quote: 'quote', item: 'list paragraph' }[role]!;
    let id = attr(xmlChildren(root, 'style').find(style => (val(style, 'name') ?? '').toLowerCase() === name), 'styleId');
    if (!id) {
      id = { heading1: 'Heading1', heading2: 'Heading2', heading3: 'Heading3', heading4: 'Heading4', quote: 'Quote', item: 'ListParagraph' }[role]!;
      const level = Number(role.slice(-1));
      const normal = attr(xmlChildren(root, 'style').find(style => attr(style, 'type') === 'paragraph' && attr(style, 'default') === '1'), 'styleId');
      const inner = level ? `<w:next w:val="${normal ?? 'Normal'}"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${360 - level * 50}" w:after="100"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${36 - level * 4}"/></w:rPr>`
        : role === 'quote' ? '<w:qFormat/><w:pPr><w:ind w:left="567"/></w:pPr><w:rPr><w:i/></w:rPr>' : '<w:qFormat/><w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr>';
      if (root) this.addStyle(`<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${normal ? `<w:basedOn w:val="${normal}"/>` : ''}${inner}</w:style>`);
    }
    this.roleStyles.set(role, id);
    return id;
  }
  private readonly roleStyles = new Map<string, string>();

  // ---------- paragraphs ----------
  private paragraph(line: FileLine, old: OldLine | undefined, model: OldLine | undefined, numId: number | undefined): string | undefined {
    const from = old ?? model, element = from?.element, pPr = xmlChild(element, 'pPr'), changes: Record<string, string> = {};
    const wasRole = old?.role ?? (model ? model.role : 'paragraph');
    if (line.role !== wasRole || !from) {
      changes.pStyle = line.role === 'paragraph' || line.role === 'divider' || line.role === 'callout' ? (from && ['paragraph', 'callout'].includes(wasRole) ? this.keptStyle(pPr) : '') : `<w:pStyle w:val="${this.styleOf(line.role)}"/>`;
      if (val(pPr, 'outlineLvl') !== undefined) changes.outlineLvl = '';
      if (wasRole === 'item') { changes.numPr = ''; changes.ind = ''; }
      if (wasRole === 'divider') changes.pBdr = '';
    }
    if (line.role === 'item') {
      const numPr = xmlChild(pPr, 'numPr');
      if (val(numPr, 'numId') !== String(numId)) changes.numPr = `<w:numPr><w:ilvl w:val="${old && wasRole === 'item' ? val(numPr, 'ilvl') ?? '0' : '0'}"/><w:numId w:val="${numId}"/></w:numPr>`;
    }
    const fill = (attr(xmlChild(pPr, 'shd'), 'fill') ?? '').toUpperCase(), wasTone = Object.keys(CALLOUT_FILLS).find(tone => CALLOUT_FILLS[tone] === fill);
    if (line.role === 'callout' ? wasTone !== line.tone : wasTone) {
      changes.shd = line.role === 'callout' ? `<w:shd w:val="clear" w:color="auto" w:fill="${CALLOUT_FILLS[line.tone!]}"/>` : '';
      changes.ind = line.role === 'callout' ? '<w:ind w:left="360" w:right="360"/>' : '';
    }
    if (line.role === 'divider' && wasRole !== 'divider') changes.pBdr = '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="A6B4C2"/></w:pBdr>';
    if ((line.align ?? '') !== (from?.align ?? '')) changes.jc = line.align ? `<w:jc w:val="${line.align === 'justify' ? 'both' : line.align}"/>` : '';
    // A new paragraph takes the look of the one beside it, but not what stands there once: a section's end, a page break.
    if (!old) for (const local of ['sectPr', 'pageBreakBefore', 'framePr', 'pPrChange', 'cnfStyle', 'divId']) if (xmlChild(pPr, local)) changes[local] = '';
    const nothing = !Object.keys(changes).length;
    const inner = old ? patchInline(this.pieces(old.element), asRuns(line.runs), this.writer) : this.freshText(line.runs, model);
    if (old && inner === null && nothing) return undefined;
    const look = nothing && pPr ? this.slice(pPr) : elementWith(this.source, pPr, '<w:pPr', changes, P_ORDER);
    const tag = old ? this.source.slice(old.element.start, old.element.openEnd).replace(/\s*\/?>$/, '') : '<w:p';
    const rest = inner ?? this.source.slice(pPr ? pPr.end : old!.element.openEnd, old!.element.closeStart);
    const xml = `${tag}>${look === '<w:pPr/>' ? '' : look}${rest}</w:p>`;
    return old && xml === this.slice(old.element) ? undefined : xml;
  }
  /** A body style that is not a heading, list or quote stays on a body paragraph. */
  private keptStyle(pPr: XmlSourceElement | undefined) { const style = xmlChild(pPr, 'pStyle'); return style ? this.slice(style) : ''; }
  private freshText(runs: readonly TextRun[], model: OldLine | undefined): string {
    const base = model ? this.pieces(model.element).find(piece => piece.text && !piece.style.href) : undefined;
    // The letters' font and size come from the model; its bold or colour do not.
    const style = base ? base.style : undefined;
    return runs.filter(run => run.text).map(run => this.writer.wrap(this.writer.text(run.text, run, base && style ? { ...base, style } : undefined, []), run, [])).join('');
  }

  // ---------- the body ----------
  body() {
    const { before, doc, trace } = this;
    const old: OldLine[] = [];
    const references = new Set(trace.references);
    for (const unit of trace.units) if (!references.has(unit.block)) fileLines(unit.block).forEach((line, index) => old.push({ ...line, element: unit.elements[index], block: unit.block }));
    const next = doc.blocks.flatMap(block => fileLines(block).map(line => ({ line, block })));
    const was = pairLines(old, next.map(item => item.line));
    const numbers = this.listNumbers(next, was);
    const lines: FlowLine[] = [];
    next.forEach(({ line, block }, index) => {
      const own = was[index];
      if (line.role === 'table') { lines.push(own ? { element: own.element, xml: this.table(own, block as TableBlock) } : { xml: newTable(this, block as TableBlock) }); return; }
      const model = own ?? nearest(old, was, index, line.role);
      const xml = this.paragraph(line, own, own ? undefined : model, line.role === 'item' ? numbers.get(block.id) : undefined);
      lines.push({ element: own?.element, ...(xml !== undefined ? { xml } : {}) });
    });
    // The list of sources at the end is written again only when it changed.
    const oldSources = trace.units.filter(unit => references.has(unit.block)), sources = sourceLines(doc), had = sourceLines(before);
    if (JSON.stringify(sources) !== JSON.stringify(had)) {
      sources.forEach((line, index) => { const own = index === 0 && had.length ? oldSources[0].elements[0] : undefined; lines.push(own ? { element: own } : { xml: this.paragraph(line, undefined, nearest(old, was, next.length, line.role), undefined)! }); });
    } else for (const unit of oldSources) lines.push({ element: unit.elements[0] });
    this.comments(lines, next.map(item => item.block));
    const all = [...old.map(item => item.element), ...oldSources.flatMap(unit => unit.elements)];
    const kept = new Set(lines.map(line => line.element));
    for (const element of all) if (!kept.has(element)) this.sayGone(element);
    // Text goes before the last section's settings, which end the body.
    const section = trace.body!.children.find(item => item.local === 'sectPr');
    this.edits.push(...flowEdits(this.source, all, lines, element => this.holders.get(element) ?? element, all.length ? this.holders.get(all[0])!.start : section?.start ?? trace.body!.closeStart));
    for (const block of doc.blocks) if (block.kind === 'live-dataset') this.lose('Live data', `“${block.title}” is written as its name. The live table stays in this app.`);
    this.section = section;
  }
  private sayGone(element: XmlSourceElement) {
    const text = this.slice(element);
    if (/<(?:w:drawing|w:pict|w:object)\b/.test(text)) this.lose('Pictures', 'A paragraph that you removed also held a picture. The picture goes with it.');
    if (/<w:sectPr\b/.test(text)) this.lose('Section', 'A paragraph that you removed also ended a section. Its page settings go with it.');
    if (/<w:(?:footnote|endnote)Reference\b/.test(text)) this.lose('Notes', 'Text that you removed also held a footnote or endnote mark.');
  }
  /** Each list's number in the file: the one its items have, or a new one. */
  private listNumbers(next: ReadonlyArray<{ line: FileLine; block: DocBlock }>, was: ReadonlyArray<OldLine | undefined>): Map<string, number> {
    const out = new Map<string, number>();
    let last: { block: string; number: number } | undefined;
    next.forEach(({ line, block }, index) => {
      if (line.role !== 'item' || block.kind !== 'list') { last = undefined; return; }
      if (out.has(block.id)) return;
      const own = next.map((item, at) => (item.block === block ? was[at] : undefined)).find(item => item?.block.kind === 'list' && item.block.ordered === block.ordered && (item.block.start ?? 1) === (block.start ?? 1));
      const current = own ? Number(val(xmlChild(xmlChild(own.element, 'pPr'), 'numPr'), 'numId')) : NaN;
      // Two lists in a row with one number would read as one list.
      const number = Number.isFinite(current) && last?.number !== current ? current : this.newNumber(block.ordered, block.ordered ? block.start ?? 1 : 1);
      out.set(block.id, number); last = { block: block.id, number };
    });
    return out;
  }
  private newNumber(ordered: boolean, start: number): number {
    const path = 'word/numbering.xml';
    if (!this.parts.has(path)) {
      this.parts.set(path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:numbering>`);
      this.parts.setType(path, `${TYPE}.numbering+xml`); this.parts.relate(MAIN, `${REL}/numbering`, 'numbering.xml');
    }
    const text = this.parts.text(path)!, root = xmlTree(text), nums = xmlChildren(root, 'num'), kinds = xmlChildren(root, 'abstractNum');
    const free = (items: XmlSourceElement[], name: string) => Math.max(0, ...items.map(item => Number(attr(item, name)) || 0)) + 1;
    const format = ordered ? 'decimal' : 'bullet';
    const kind = kinds.find(item => { const level = xmlChildren(item, 'lvl').find(entry => attr(entry, 'ilvl') === '0'); return val(level, 'numFmt') === format && (ordered ? val(level, 'lvlText') === '%1.' : true) && !xmlChild(item, 'numStyleLink'); });
    const number = free(nums, 'numId'), abstract = kind ? attr(kind, 'abstractNumId')! : String(free(kinds, 'abstractNumId'));
    const edits: XmlEdit[] = [];
    if (!kind) edits.push({ start: kinds[0]?.start ?? root.openEnd, end: kinds[0]?.start ?? root.openEnd, text: `<w:abstractNum w:abstractNumId="${abstract}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${ordered ? '%1.' : '•'}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>` });
    const at = nums.length ? nums[nums.length - 1].end : kinds.length ? kinds[kinds.length - 1].end : root.closeStart;
    edits.push({ start: at, end: at, text: `<w:num w:numId="${number}"><w:abstractNumId w:val="${abstract}"/>${ordered ? `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${start}"/></w:lvlOverride>` : ''}</w:num>` });
    this.parts.set(path, applyXmlEdits(text, edits));
    return number;
  }

  // ---------- tables ----------
  /** One cell's paragraphs with its new text; null when it did not change. */
  cell(cell: XmlSourceElement, runs: readonly TextRun[]): XmlEdit[] {
    const paragraphs = xmlChildren(cell, 'p'), pieces = paragraphs.map(item => this.pieces(item));
    const texts = pieces.map(list => list.map(piece => piece.text).join(''));
    const lines = splitLines(runs, texts.length > 1 || !runsPlainText(runs).includes('\n') ? texts : [runsPlainText(runs)]);
    const edits: XmlEdit[] = [];
    const map = lines.length === paragraphs.length ? undefined : matchLines(texts, lines.map(runsPlainText));
    const used = new Set<number>();
    let last = paragraphs[0];
    lines.forEach((line, index) => {
      const at = map ? map.before(index) : index, own = at >= 0 && at < paragraphs.length && !used.has(at) ? paragraphs[at] : undefined;
      if (own) {
        used.add(at); last = own;
        const inner = patchInline(pieces[at], asRuns(line), this.writer), pPr = xmlChild(own, 'pPr');
        if (inner !== null) edits.push({ start: own.start, end: own.end, text: `${this.source.slice(own.start, own.openEnd).replace(/\s*\/?>$/, '')}>${pPr ? this.slice(pPr) : ''}${inner}</w:p>` });
      } else {
        const pPr = xmlChild(last, 'pPr'), at2 = last ? last.end : cell.closeStart;
        edits.push({ start: at2, end: at2, text: `<w:p>${pPr ? this.slice(pPr) : ''}${this.freshText(line, undefined)}</w:p>` });
      }
    });
    paragraphs.forEach((item, index) => { if (!used.has(index)) edits.push({ start: item.start, end: item.end, text: '' }); });
    return edits;
  }
  private table(old: OldLine, block: TableBlock): string | undefined {
    const table = old.element, was = old.block as TableBlock;
    const before = [was.headers, ...was.rows], after = [block.headers, ...block.rows];
    const rows = xmlChildren(table, 'tr').filter(row => xmlChild(row, 'tc'));
    const keys = (grid: TextRun[][][]) => grid.map(row => row.map(runsPlainText).join('\u0001'));
    const columnsOf = (grid: TextRun[][][]) => Array.from({ length: grid[0]?.length ?? 0 }, (_, column) => grid.map(row => runsPlainText(row[column] ?? [])).join('\u0001'));
    const rowMap = matchLines(keys(before), keys(after)), widthBefore = before[0].length, widthAfter = after[0].length;
    const columnMap = widthBefore === widthAfter ? undefined : matchLines(columnsOf(before), columnsOf(rowMap.same && before.length === after.length ? after : before.map((_, index) => after[rowMap.after(index)] ?? [])));
    const edits: XmlEdit[] = [];
    const cellsOf = (row: XmlSourceElement) => xmlChildren(row, 'tc');
    const rowEdits = (row: XmlSourceElement, cells: TextRun[][], had: TextRun[][] | undefined): XmlEdit[] => {
      const list = cellsOf(row), out: XmlEdit[] = [];
      const left = new Set(list.map((_, index) => index));
      let last = list[0];
      cells.forEach((runs, column) => {
        const from = columnMap ? columnMap.before(column) : column, own = from >= 0 ? list[from] : undefined;
        if (own) { left.delete(from); last = own; if (!had || !sameRuns(had[from], runs)) out.push(...this.cell(own, runs)); }
        // A cell the row does not have stands in a joined one: only its text matters.
        else if (from >= 0 && from < widthBefore) { if (runsPlainText(runs)) this.lose('Table', 'Text in a table cell that is joined with the one beside it in the file is not written.'); }
        else out.push({ start: last.end, end: last.end, text: `<w:tc>${this.plainCell(last)}<w:p>${this.cellLook(last)}${this.freshText(runs, undefined)}</w:p></w:tc>` });
      });
      if (columnMap) for (const column of left) if (columnMap.after(column) < 0) out.push({ start: list[column].start, end: list[column].end, text: '' });
      return out;
    };
    const kept = new Set<number>();
    let last = rows[0];
    after.forEach((cells, index) => {
      const from = rowMap.before(index), own = from >= 0 ? rows[from] : undefined;
      if (own) { kept.add(from); last = own; edits.push(...rowEdits(own, cells, before[from])); return; }
      // A new row is made like the one before it, but it is not a heading row.
      const like = last === rows[0] && rows[1] ? rows[1] : last, base = like.start;
      const body = applyXmlEdits(this.slice(like), rowEdits(like, cells, undefined).map(edit => ({ start: edit.start - base, end: edit.end - base, text: edit.text })));
      edits.push({ start: last.end, end: last.end, text: body.replace(/<w:tblHeader\b[^>]*\/>/, '').replace(/ w14:(?:paraId|textId)="[^"]*"/g, '') });
    });
    rows.forEach((row, index) => { if (!kept.has(index)) edits.push({ start: row.start, end: row.end, text: '' }); });
    const grid = xmlChild(table, 'tblGrid'), gridColumns = xmlChildren(grid, 'gridCol');
    if (columnMap && gridColumns.length === widthBefore) {
      let from = gridColumns[0];
      for (let column = 0; column < widthAfter; column++) { const at = columnMap.before(column); if (at >= 0) from = gridColumns[at]; else edits.push({ start: from.end, end: from.end, text: this.slice(from) }); }
      gridColumns.forEach((item, column) => { if (columnMap.after(column) < 0) edits.push({ start: item.start, end: item.end, text: '' }); });
    }
    if (!edits.length) return undefined;
    return applyXmlEdits(this.slice(table), edits.map(edit => ({ start: edit.start - table.start, end: edit.end - table.start, text: edit.text })));
  }
  private plainCell(like: XmlSourceElement) { const pr = xmlChild(like, 'tcPr'); return pr ? elementWith(this.source, pr, '<w:tcPr', { gridSpan: '', vMerge: '', hMerge: '' }, []) : ''; }
  private cellLook(like: XmlSourceElement) { const pPr = xmlChild(xmlChild(like, 'p'), 'pPr'); return pPr ? this.slice(pPr) : ''; }
  freshCell(runs: readonly TextRun[]) { return this.freshText(runs, undefined); }

  // ---------- comments ----------
  private comments(lines: FlowLine[], blocks: readonly DocBlock[]) {
    const key = (comment: DocComment) => JSON.stringify([comment.blockId, comment.author ?? 'Operator', comment.text.trim()]);
    const left = new Map<string, DocComment[]>();
    for (const comment of this.before.comments) left.set(key(comment), [...(left.get(key(comment)) ?? []), comment]);
    const added = this.doc.comments.filter(comment => { const own = left.get(key(comment)); if (!own?.length) return true; own.pop(); return false; });
    if (this.doc.comments.some(comment => comment.resolved)) this.lose('Comments', 'Comments marked as done show as open in the file.');
    const removed = [...left.values()].flat().map(comment => comment.id.replace(/^cmt-/, ''));
    if (!added.length && !removed.length) return;
    const path = 'word/comments.xml';
    if (removed.length) {
      const gone = new Set(removed), root = xmlTree(this.parts.text(path)!);
      this.parts.edit(path, xmlChildren(root, 'comment').filter(item => gone.has(attr(item, 'id') ?? '')).map(item => ({ start: item.start, end: item.end, text: '' })));
      const marks = new RegExp(`<w:commentRange(?:Start|End)\\b[^>]*w:id="(?:${removed.map(escapeRegExp).join('|')})"[^>]*/>|<w:r\\b[^>]*>(?:<w:rPr>(?:(?!</w:r>)[^])*?</w:rPr>)?<w:commentReference\\b[^>]*w:id="(?:${removed.map(escapeRegExp).join('|')})"[^>]*/></w:r>`, 'g');
      for (const line of lines) { const text = line.xml ?? this.slice(line.element!), next = text.replace(marks, ''); if (next !== text) line.xml = next; }
    }
    if (!added.length) return;
    if (!this.parts.has(path)) {
      this.parts.set(path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:comments>`);
      this.parts.setType(path, `${TYPE}.comments+xml`); this.parts.relate(MAIN, `${REL}/comments`, 'comments.xml');
    }
    let id = Math.max(-1, ...xmlChildren(xmlTree(this.parts.text(path)!), 'comment').map(item => Number(attr(item, 'id')) || 0)) + 1;
    for (const comment of added) {
      const index = blocks.findIndex(block => block.id === comment.blockId);
      if (index < 0) { this.lose('Comments', 'A comment on a part that is no longer in the document is not written.'); continue; }
      const line = lines[index], text = line.xml ?? this.slice(line.element!);
      // At the block's first paragraph; in a table, the first cell's.
      const head = `<w:x${this.scope()}>`, whole = `${head}${text}</w:x>`, paragraph = descendants(xmlTree(whole)).find(item => item.local === 'p'), pPr = xmlChild(paragraph, 'pPr');
      if (!paragraph) continue;
      const open = whole.slice(paragraph.start, paragraph.openEnd).replace(/\s*\/>$/, '>');
      const marked = `${open}${pPr ? whole.slice(pPr.start, pPr.end) : ''}<w:commentRangeStart w:id="${id}"/>${whole.slice(pPr ? pPr.end : paragraph.openEnd, paragraph.closeStart)}<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r></w:p>`;
      line.xml = text.slice(0, paragraph.start - head.length) + marked + text.slice(paragraph.end - head.length);
      this.parts.set(path, insertInside(this.parts.text(path)!, `<w:comment w:id="${id}" w:author="${xmlEscapeAttr(comment.author ?? 'Operator')}" w:date="${new Date(comment.createdAt).toISOString().replace(/\.\d{3}Z$/, 'Z')}" w:initials="${xmlEscapeAttr((comment.author ?? 'Operator').slice(0, 1))}">${comment.text.split('\n').map(item => `<w:p><w:r>${textXml(item)}</w:r></w:p>`).join('')}</w:comment>`));
      id++;
    }
  }
  /** The prefixes the document declares, for reading one piece of it alone. */
  private scope() { return [...(this.trace.body?.scope ?? [])].filter(([prefix]) => prefix && prefix !== 'xml').map(([prefix, ns]) => ` xmlns:${prefix}="${xmlEscapeAttr(ns)}"`).join(''); }

  // ---------- the page ----------
  private references = '';
  private section?: XmlSourceElement;
  margin(kind: 'header' | 'footer', text: string) {
    const path = `word/${kind}1.xml`, tag = kind === 'header' ? 'w:hdr' : 'w:ftr';
    if (!this.parts.has(path)) {
      if (!text) return;
      this.parts.set(path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<${tag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r>${textXml(text)}</w:r></w:p></${tag}>`);
      this.parts.setType(path, `${TYPE}.${kind}+xml`);
      this.references += `<w:${kind}Reference w:type="default" r:id="${this.parts.relate(MAIN, `${REL}/${kind}`, `${kind}1.xml`)}"/>`;
      return;
    }
    // The first paragraph with letters takes the text; its picture, tabs and fields around the letters stay.
    const source = this.parts.text(path)!, root = xmlTree(source), paragraphs = xmlChildren(root, 'p');
    const letters = (item: XmlSourceElement) => descendants(item).filter(child => child.local === 'r' && child.children.some(part => runPartText(part) !== undefined));
    const own = paragraphs.filter(item => letters(item).length), target = own[0] ?? paragraphs[0], edits: XmlEdit[] = [];
    if (!target) { this.parts.set(path, insertInside(source, `<w:p><w:r>${textXml(text)}</w:r></w:p>`)); return; }
    for (const paragraph of own.length ? own : [target]) {
      const runs = letters(paragraph);
      runs.forEach((run, index) => { const rPr = xmlChild(run, 'rPr'); edits.push({ start: run.start, end: run.end, text: paragraph === target && !index && text ? `<w:r>${rPr ? source.slice(rPr.start, rPr.end) : ''}${textXml(text)}</w:r>` : '' }); });
      if (!runs.length && text) { const xml = `<w:r>${textXml(text)}</w:r>`; edits.push(paragraph.closeStart === paragraph.openEnd && source[paragraph.openEnd - 2] === '/' ? { start: paragraph.start, end: paragraph.end, text: `<w:p>${xml}</w:p>` } : { start: paragraph.closeStart, end: paragraph.closeStart, text: xml }); }
    }
    if (own.length > 1 || letters(target).length > 1) this.lose(kind === 'header' ? 'Header' : 'Footer', `The ${kind} is written as one line of text. Page numbers and other fields in it become plain text.`);
    this.parts.edit(path, edits);
  }
  finish() {
    const page = this.doc.page, was = this.before.page, turned = page && (page.size !== was?.size || page.orientation !== was?.orientation);
    if (this.references || turned) {
      const wide = page?.orientation === 'landscape', size = page?.size === 'a4' ? [11906, 16838] : [12240, 15840];
      const changes: Record<string, string> = turned ? { pgSz: elementWith(this.source, undefined, `<w:pgSz w:w="${size[wide ? 1 : 0]}" w:h="${size[wide ? 0 : 1]}"${wide ? ' w:orient="landscape"' : ''}`, {}, []) } : {};
      let xml = elementWith(this.source, this.section, '<w:sectPr', changes, ['headerReference', 'footerReference', 'footnotePr', 'endnotePr', 'type', 'pgSz', 'pgMar', 'paperSrc', 'pgBorders', 'lnNumType', 'pgNumType', 'cols', 'formProt', 'vAlign', 'noEndnote', 'titlePg', 'textDirection', 'bidi', 'rtlGutter', 'docGrid']);
      if (this.references) xml = xml.endsWith('/>') && !/<w:sectPr[^>]*[^/]>/.test(xml) ? xml.replace(/\s*\/>$/, `>${this.references}</w:sectPr>`) : xml.replace(/^<w:sectPr[^>]*>/, open => open + this.references);
      const at = this.section ? { start: this.section.start, end: this.section.end } : { start: this.trace.body!.closeStart, end: this.trace.body!.closeStart };
      this.edits.push({ ...at, text: xml });
    }
    if (!this.edits.length) return;
    let text = applyXmlEdits(this.source, this.edits);
    if (/\br:id="/.test(text) && !/\sxmlns:r=/.test(text.slice(0, text.indexOf('<w:body')))) text = text.replace(/<w:document\b/, `<w:document xmlns:r="${REL}"`);
    this.parts.set(MAIN, text);
  }
}

type TableBlock = Extract<DocBlock, { kind: 'table' }>;
export const sameLook = (a: TextRun, b: TextRun) => Boolean(a.bold) === Boolean(b.bold) && Boolean(a.italic) === Boolean(b.italic) && Boolean(a.underline) === Boolean(b.underline) && Boolean(a.strike) === Boolean(b.strike)
  && Boolean(a.code) === Boolean(b.code) && (a.color ?? '').toLowerCase() === (b.color ?? '').toLowerCase() && (a.highlight ?? '') === (b.highlight ?? '') && (a.href ?? '') === (b.href ?? '');
export const sameRuns = (a: readonly TextRun[], b: readonly TextRun[]) => { const left = a.filter(run => run.text), right = b.filter(run => run.text); return runsPlainText(a) === runsPlainText(b) && spread(left).every((run, at) => sameLook(run, spread(right)[at])); };
/** The look at each place where either list of runs changes; cheap for the short runs of a cell. */
const spread = (runs: readonly TextRun[]) => runs.flatMap(run => Array.from({ length: run.text.length }, () => run));
const asRuns = (runs: readonly TextRun[]) => runs.map(run => ({ text: run.text, style: run }));
const textXml = (text: string) => text.split(/([\t\n])/).filter(Boolean).map(part => (part === '\t' ? '<w:tab/>' : part === '\n' ? '<w:br/>' : `<w:t xml:space="preserve">${xmlEscapeText(part)}</w:t>`)).join('');
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const descendants = (element: XmlSourceElement): XmlSourceElement[] => element.children.flatMap(child => [child, ...descendants(child)]);

/** The runs split into lines; where the old texts have breaks of their own inside a paragraph, those stay in it. */
export function splitLines(runs: readonly TextRun[], paragraphs: readonly string[]): TextRun[][] {
  const text = runsPlainText(runs), inside = paragraphs.reduce((sum, item) => sum + item.split('\n').length - 1, 0), breaks = text.split('\n').length - 1;
  // Which of the breaks are between paragraphs: by order while their number is the same, else all of them.
  const between = new Set<number>();
  if (paragraphs.length === 1 && inside === breaks) return [[...runs]];
  if (inside && breaks === inside + paragraphs.length - 1) { let at = 0; for (const item of paragraphs.slice(0, -1)) { at += item.split('\n').length - 1; between.add(at++); } } else for (let n = 0; n < breaks; n++) between.add(n);
  const out: TextRun[][] = [[]];
  let count = 0;
  for (const run of runs) for (const part of run.text.split(/(\n)/)) {
    if (part === '\n' && between.has(count++)) out.push([]); else if (part) out[out.length - 1].push({ ...run, text: part });
  }
  return out;
}

/** The line each line of the document was in the file: by its id, else by the same text at the same place in the order. */
export function pairLines<T extends FileLine>(old: readonly T[], next: readonly FileLine[]): Array<T | undefined> {
  const byId = new Map(old.map(line => [line.id, line])), used = new Set<T>();
  const table = (line: FileLine) => line.role === 'table';
  const out = next.map(line => { const own = byId.get(line.id); if (!own || table(own) !== table(line) || used.has(own)) return undefined; used.add(own); return own; });
  const known = used.size > 0, free = old.filter(line => !used.has(line));
  if (!free.length) return out;
  const byText = new Map<string, T[]>();
  for (const line of free) { const key = `${table(line)}${line.text}`; byText.set(key, [...(byText.get(key) ?? []), line]); }
  next.forEach((line, index) => { if (!out[index] && line.text) out[index] = byText.get(`${table(line)}${line.text}`)?.shift(); });
  if (known) return out;
  // Without ids, one line left between two known ones is the same line with other words.
  const order = new Map(old.map((line, index) => [line, index])), taken = new Set(out.filter(Boolean) as T[]);
  next.forEach((line, index) => {
    if (out[index]) return;
    const from = index ? out[index - 1] : undefined, at = from ? order.get(from)! + 1 : index ? -1 : 0, candidate = at >= 0 ? old[at] : undefined;
    if (candidate && !taken.has(candidate) && !next.some(item => item.id === candidate.id) && candidate.role === line.role && !table(line)) { out[index] = candidate; taken.add(candidate); }
  });
  return out;
}
/** The line of the same kind before it that stays in the file, else the one after it: a new line is made like it. */
function nearest(old: readonly OldLine[], was: ReadonlyArray<OldLine | undefined>, index: number, role: string): OldLine | undefined {
  const plain = role === 'callout' || role === 'divider' ? 'paragraph' : role;
  const fits = (line: OldLine | undefined) => line && line.role === plain && line.text.trim() ? line : undefined;
  for (let at = index - 1; at >= 0; at--) { const found = fits(was[at]); if (found) return found; }
  for (let at = index + 1; at < was.length; at++) { const found = fits(was[at]); if (found) return found; }
  return old.find(line => fits(line));
}
function sourceLines(doc: StudioDocument): FileLine[] { return doc.citations.length ? fileLines.sources(doc) : []; }
function newTable(work: DocxWork, block: TableBlock): string {
  const columns = Math.max(block.headers.length, ...block.rows.map(row => row.length), 1), width = Math.floor(9000 / columns);
  const cell = (runs: readonly TextRun[], header: boolean) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:color="auto" w:fill="E8EEF4"/>' : ''}</w:tcPr><w:p>${work.freshCell(header ? runs.map(run => ({ ...run, bold: true })) : runs)}</w:p></w:tc>`;
  const row = (cells: TextRun[][], header: boolean) => `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${Array.from({ length: columns }, (_, column) => cell(cells[column] ?? [], header)).join('')}</w:tr>`;
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${width * columns}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(columns)}</w:tblGrid>${row(block.headers, true)}${block.rows.map(item => row(item, false)).join('')}</w:tbl>`;
}
