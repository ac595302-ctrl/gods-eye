import type { PackageSource } from '../../../sheets/shared/files/xlsxRead';
import { referenceLines, takeReferenceList } from './referenceList';
import { xmlChild, xmlChildren, xmlEscapeAttr, xmlEscapeText, xmlTree, type XmlSourceElement } from '../../../sheets/shared/xml';
import {
  DOC_SCHEMA,
  newDocBlockId,
  normalizeRuns,
  runsPlainText,
  type DocBlock,
  type DocComment,
  type DocFidelityNote,
  type HiddenContentItem,
  type StudioDocument,
  type TextAlign,
  type TextRun,
} from '../docModel';

/**
 * Clean-room WordprocessingML (.docx) translator (F-407 C2, ECMA-376 / ISO 29500 Part 1).
 * - Reads & writes headings (H1–H4), paragraphs, bold/italic/underline/strike/code/color/highlight/hyperlinks,
 *   bulleted & numbered lists, quotes, callouts, fixed-width tables, page setup, headers/footers, comments,
 *   and citations.
 * - Writes `GodsEyeDocumentId` in `docProps/custom.xml` so returning files edited in Word, Docs, or LibreOffice
 *   match their original document without overwriting silently.
 * - Quarantines hidden text (w:vanish, white-on-white without shading, <= 1pt text) into `doc.hiddenContent`.
 * - Reports an honest fidelity table on every open and save.
 */

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CUSTOM_PROPS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties';
const VT_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W_DECL = `xmlns:w="${W_NS}" xmlns:r="${R_NS}"`;

const dec = new TextDecoder();

/** Where the file wrote what the reader shows, for saving back into the same file (docxPatch). */
export type DocxTrace = {
  /** word/document.xml and its body. */
  text: string; body: XmlSourceElement | undefined;
  /** What the reader shows of each run; a run that is not here shows nothing (a picture, hidden text). */
  shown: Map<XmlSourceElement, TextRun>;
  /** Each block's elements in the file's order: a paragraph or a table, or one paragraph for each list item. */
  units: Array<{ block: DocBlock; elements: XmlSourceElement[] }>;
  /** Blocks that were the References list at the end. */
  references: DocBlock[];
  roles: StyleRoles;
};
export const newDocxTrace = (): DocxTrace => ({ text: '', body: undefined, shown: new Map(), units: [], references: [], roles: new Map() });
/** What a paragraph style stands for, by its id: its own name, else the style it is based on. Word names a heading
 * "heading 1" in every language, while the id follows the language of the app that wrote the file. */
export type StyleRole = 'heading1' | 'heading2' | 'heading3' | 'heading4' | 'title' | 'subtitle' | 'quote' | 'other';
export type StyleRoles = Map<string, StyleRole>;
const ROLE_NAMES: Record<string, StyleRole> = { 'heading 1': 'heading1', 'heading 2': 'heading2', 'heading 3': 'heading3', 'heading 4': 'heading4', title: 'title', subtitle: 'subtitle', quote: 'quote', 'intense quote': 'quote' };
function readStyleRoles(pkg: PackageSource): StyleRoles {
  const out: StyleRoles = new Map(), text = readPartText(pkg, 'word/styles.xml');
  if (!text) return out;
  try {
    const own = new Map(xmlChildren(xmlTree(text), 'style').filter(style => (attrOf(style, 'type') ?? 'paragraph') === 'paragraph').map(style => [attrOf(style, 'styleId') ?? '', {
      role: ROLE_NAMES[(attrOf(xmlChild(style, 'name'), 'val') ?? '').toLowerCase()], basedOn: attrOf(xmlChild(style, 'basedOn'), 'val'),
      // Level 10 (9 in the file) is body text: the heading above a table of contents is one.
      body: attrOf(xmlChild(xmlChild(style, 'pPr'), 'outlineLvl'), 'val') === '9',
    }]));
    for (const id of own.keys()) for (let at: string | undefined = id, depth = 0; at && depth < 8; at = own.get(at)?.basedOn, depth++) {
      const style = own.get(at);
      if (style?.body) break;
      if (style?.role) { out.set(id, style.role); break; }
    }
  } catch { /* an unreadable styles part names nothing */ }
  return out;
}
/** The text a run's own child shows; undefined for something that is not text (a picture, a field, a page break). */
export function runPartText(part: XmlSourceElement): string | undefined {
  switch (part.local) {
    case 't': return part.text;
    case 'tab': return '\t';
    case 'br': return attrOf(part, 'type') === 'page' || attrOf(part, 'type') === 'column' ? undefined : '\n';
    case 'cr': return '\n';
    case 'noBreakHyphen': return '\u2011';
    default: return undefined;
  }
}
/** Elements that hold runs whose text is read; a moved or deleted text's old place is not. */
export const DOCX_HOLDERS: ReadonlySet<string> = new Set(['hyperlink', 'ins', 'moveTo', 'sdt', 'smartTag', 'customXml', 'fldSimple', 'bdo', 'dir']);

function readPartText(pkg: PackageSource, name: string): string | undefined {
  const bytes = pkg.read(name) ?? pkg.read(name.replace(/^\//, ''));
  return bytes ? dec.decode(bytes) : undefined;
}

function attrOf(el: XmlSourceElement | undefined, name: string): string | undefined {
  if (!el) return undefined;
  return el.attrs[`w:${name}`] ?? el.attrs[name] ?? el.attrs[`r:${name}`];
}

function parseColorHex(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/^#/, '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toLowerCase()}`;
  return undefined;
}

function mapAlign(raw: string | undefined): TextAlign | undefined {
  if (raw === 'left' || raw === 'start') return 'left';
  if (raw === 'center') return 'center';
  if (raw === 'right' || raw === 'end') return 'right';
  if (raw === 'both' || raw === 'distribute') return 'justify';
  return undefined;
}

function textInside(el: XmlSourceElement): string {
  let out = el.text || '';
  for (const child of el.children) {
    if (child.local === 'tab') out += '\t';
    else if (child.local === 'br' || child.local === 'cr') out += '\n';
    else out += textInside(child);
  }
  return out;
}

function readRels(pkg: PackageSource, path: string): Map<string, string> {
  const out = new Map<string, string>();
  const text = readPartText(pkg, path);
  if (!text) return out;
  try {
    const root = xmlTree(text);
    for (const rel of xmlChildren(root, 'Relationship')) {
      const id = rel.attrs.Id;
      const target = rel.attrs.Target;
      if (id && target) out.set(id, target);
    }
  } catch { /* unreadable rels handled as missing links */ }
  return out;
}

function readNumberingKinds(pkg: PackageSource): Map<string, { ordered: boolean; start: number }> {
  const result = new Map<string, { ordered: boolean; start: number }>();
  const text = readPartText(pkg, 'word/numbering.xml');
  if (!text) return result;
  try {
    const root = xmlTree(text);
    const abstractMap = new Map<string, { ordered: boolean; start: number }>();
    for (const abs of xmlChildren(root, 'abstractNum')) {
      const absId = attrOf(abs, 'abstractNumId');
      if (!absId) continue;
      const lvl = xmlChildren(abs, 'lvl').find(l => attrOf(l, 'ilvl') === '0') ?? xmlChild(abs, 'lvl');
      const numFmt = attrOf(xmlChild(lvl, 'numFmt'), 'val') ?? 'bullet';
      const start = Number(attrOf(xmlChild(lvl, 'start'), 'val') ?? '1') || 1;
      abstractMap.set(absId, { ordered: numFmt !== 'bullet' && numFmt !== 'none', start });
    }
    for (const num of xmlChildren(root, 'num')) {
      const numId = attrOf(num, 'numId');
      const absId = attrOf(xmlChild(num, 'abstractNumId'), 'val');
      if (!numId || !absId) continue;
      const base = abstractMap.get(absId) ?? { ordered: false, start: 1 };
      const override = xmlChild(num, 'lvlOverride');
      const startOverride = Number(attrOf(xmlChild(override, 'startOverride'), 'val') ?? '0');
      result.set(numId, { ordered: base.ordered, start: startOverride > 0 ? startOverride : base.start });
    }
  } catch { /* fallback to bullet lists */ }
  return result;
}

function readCustomDocumentId(pkg: PackageSource): string | undefined {
  const text = readPartText(pkg, 'docProps/custom.xml');
  if (!text) return undefined;
  try {
    const root = xmlTree(text);
    for (const prop of xmlChildren(root, 'property')) {
      if (prop.attrs.name === 'GodsEyeDocumentId') {
        const val = textInside(prop).trim();
        if (val) return val;
      }
    }
  } catch { /* ignore malformed custom props */ }
  return undefined;
}

function readCoreTitle(pkg: PackageSource): string | undefined {
  const text = readPartText(pkg, 'docProps/core.xml');
  if (!text) return undefined;
  try {
    const root = xmlTree(text);
    const titleEl = xmlChild(root, 'title');
    const title = titleEl ? textInside(titleEl).trim() : '';
    return title || undefined;
  } catch {
    return undefined;
  }
}

function readComments(pkg: PackageSource): Map<string, { author?: string; text: string; createdAt: number }> {
  const map = new Map<string, { author?: string; text: string; createdAt: number }>();
  const text = readPartText(pkg, 'word/comments.xml');
  if (!text) return map;
  try {
    const root = xmlTree(text);
    for (const c of xmlChildren(root, 'comment')) {
      const id = attrOf(c, 'id');
      if (!id) continue;
      const author = attrOf(c, 'author');
      const dateRaw = attrOf(c, 'date');
      const createdAt = dateRaw && Number.isFinite(Date.parse(dateRaw)) ? Date.parse(dateRaw) : Date.now();
      const commentText = xmlChildren(c, 'p').map(textInside).join('\n').trim();
      if (commentText) map.set(id, { author, text: commentText, createdAt });
    }
  } catch { /* skip broken comments part */ }
  return map;
}

/** Styles that hide their text: vanished, or near-white with no fill behind it. Resolved through basedOn. */
type HidingStyles = { vanish: Set<string>; white: Set<string> };

function readHidingStyles(pkg: PackageSource): HidingStyles {
  const out: HidingStyles = { vanish: new Set(), white: new Set() };
  const text = readPartText(pkg, 'word/styles.xml');
  if (!text) return out;
  try {
    const own = new Map<string, { basedOn?: string; vanish?: boolean; white?: boolean }>();
    for (const style of xmlChildren(xmlTree(text), 'style')) {
      const id = attrOf(style, 'styleId');
      if (!id) continue;
      const rPr = xmlChild(style, 'rPr');
      const vanishEl = xmlChild(rPr, 'vanish');
      const color = parseColorHex(attrOf(xmlChild(rPr, 'color'), 'val'));
      own.set(id, {
        basedOn: attrOf(xmlChild(style, 'basedOn'), 'val'),
        ...(vanishEl ? { vanish: attrOf(vanishEl, 'val') !== '0' && attrOf(vanishEl, 'val') !== 'false' } : {}),
        ...(color ? { white: isNearWhite(color) } : {}),
      });
    }
    for (const id of own.keys()) {
      let vanish: boolean | undefined;
      let white: boolean | undefined;
      for (let at: string | undefined = id, depth = 0; at && depth < 8; at = own.get(at)?.basedOn, depth++) {
        const style = own.get(at);
        if (vanish === undefined && style?.vanish !== undefined) vanish = style.vanish;
        if (white === undefined && style?.white !== undefined) white = style.white;
      }
      if (vanish) out.vanish.add(id);
      if (white) out.white.add(id);
    }
  } catch { /* an unreadable styles part hides nothing */ }
  return out;
}

/** Text a reader cannot see on white paper: every channel at or above 0xF0. */
function isNearWhite(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) >= 0xf0 && ((n >> 8) & 255) >= 0xf0 && (n & 255) >= 0xf0;
}

function extractRunsFromParagraph(
  p: XmlSourceElement,
  rels: Map<string, string>,
  blockIndex: number,
  hiddenOut: HiddenContentItem[],
  commentIdsOut: Set<string>,
  warnings: Set<string>,
  hiding: HidingStyles = { vanish: new Set(), white: new Set() },
  /** The fill of the table cell the paragraph sits in, if any. */
  cellFill?: string,
  shown?: Map<XmlSourceElement, TextRun>,
): TextRun[] {
  const runs: TextRun[] = [];
  const paragraphStyle = attrOf(xmlChild(xmlChild(p, 'pPr'), 'pStyle'), 'val');
  // What the text is drawn on: the run's own shading, else the paragraph's, else the table cell's (white paper if none).
  const paragraphFill = parseColorHex(attrOf(xmlChild(xmlChild(p, 'pPr'), 'shd'), 'fill'));

  const handleRun = (r: XmlSourceElement, href?: string) => {
    const rPr = xmlChild(r, 'rPr');
    const txt = r.children.map(part => runPartText(part) ?? '').join('');
    if (xmlChild(r, 'drawing') || xmlChild(r, 'pict') || xmlChild(r, 'object')) {
      warnings.add('images-drawings');
    }
    if (!txt) return;

    const boldEl = xmlChild(rPr, 'b');
    const bold = Boolean(boldEl && attrOf(boldEl, 'val') !== '0' && attrOf(boldEl, 'val') !== 'false');
    const italicEl = xmlChild(rPr, 'i');
    const italic = Boolean(italicEl && attrOf(italicEl, 'val') !== '0' && attrOf(italicEl, 'val') !== 'false');
    const uEl = xmlChild(rPr, 'u');
    const underline = Boolean(uEl && attrOf(uEl, 'val') !== 'none');
    const strikeEl = xmlChild(rPr, 'strike') ?? xmlChild(rPr, 'dstrike');
    const strike = Boolean(strikeEl && attrOf(strikeEl, 'val') !== '0' && attrOf(strikeEl, 'val') !== 'false');
    const fontEl = xmlChild(rPr, 'rFonts');
    const fontName = (attrOf(fontEl, 'ascii') ?? attrOf(fontEl, 'hAnsi') ?? '').toLowerCase();
    const code = /mono|menlo|courier|consolas|fira code/.test(fontName);
    const color = parseColorHex(attrOf(xmlChild(rPr, 'color'), 'val'));
    const highlight = attrOf(xmlChild(rPr, 'highlight'), 'val');
    const shdFill = parseColorHex(attrOf(xmlChild(rPr, 'shd'), 'fill'));
    const vanishEl = xmlChild(rPr, 'vanish');
    const runStyle = attrOf(xmlChild(rPr, 'rStyle'), 'val');
    const styled = (set: Set<string>) => Boolean((runStyle && set.has(runStyle)) || (paragraphStyle && set.has(paragraphStyle)));
    // The run's own setting wins; otherwise its character style, then its paragraph style.
    const isVanish = vanishEl ? attrOf(vanishEl, 'val') !== '0' && attrOf(vanishEl, 'val') !== 'false' : styled(hiding.vanish);
    const looksWhite = color ? isNearWhite(color) : styled(hiding.white);
    const szHalfPts = Number(attrOf(xmlChild(rPr, 'sz'), 'val') ?? '0');

    // Hidden-content quarantine (Plan §7): vanish, <= 1pt text, or near-white text on white paper or a white fill
    if (isVanish) {
      hiddenOut.push({ source: 'hidden-run', blockIndex, text: txt });
      return;
    }
    if (szHalfPts > 0 && szHalfPts <= 2) {
      hiddenOut.push({ source: 'zero-size', blockIndex, text: txt });
      return;
    }
    const ground = shdFill ?? paragraphFill ?? cellFill;
    if (looksWhite && (!ground || isNearWhite(ground)) && (!highlight || highlight === 'white' || highlight === 'none')) {
      hiddenOut.push({ source: 'white-text', blockIndex, text: txt });
      return;
    }

    const run: TextRun = {
      text: txt,
      ...(bold ? { bold: true } : {}),
      ...(italic ? { italic: true } : {}),
      ...(underline ? { underline: true } : {}),
      ...(strike ? { strike: true } : {}),
      ...(code ? { code: true } : {}),
      ...(color ? { color } : {}),
      ...(highlight ? { highlight } : {}),
      ...(href ? { href } : {}),
    };
    runs.push(run);
    shown?.set(r, run);
  };

  // Runs may sit inside content controls, smart tags, custom XML and simple fields: their text is read too.
  const walk = (children: XmlSourceElement[], href?: string) => {
    for (const child of children) {
      if (child.local === 'r') {
        handleRun(child, href);
      } else if (child.local === 'hyperlink') {
        const rId = attrOf(child, 'id');
        walk(child.children, rId ? rels.get(rId) : href);
      } else if (child.local === 'commentRangeStart') {
        const cid = attrOf(child, 'id');
        if (cid) commentIdsOut.add(cid);
      } else if (['ins', 'del', 'moveTo', 'moveFrom'].includes(child.local)) {
        warnings.add('tracked-changes');
        if (DOCX_HOLDERS.has(child.local)) walk(child.children, href);
      } else if (child.local === 'sdt') {
        walk(xmlChild(child, 'sdtContent')?.children ?? [], href);
      } else if (DOCX_HOLDERS.has(child.local)) {
        walk(child.children, href);
      }
    }
  };
  walk(p.children);

  return normalizeRuns(runs);
}

export function readDocx(pkg: PackageSource, options: { id: string; name?: string; trace?: DocxTrace }): StudioDocument {
  const docXml = readPartText(pkg, 'word/document.xml');
  if (!docXml) throw new Error('This file does not contain a Word document body (word/document.xml).');

  const root = xmlTree(docXml);
  const body = xmlChild(root, 'body');
  if (!body) throw new Error('word/document.xml has no <w:body> element.');

  const rels = readRels(pkg, 'word/_rels/document.xml.rels');
  const numKinds = readNumberingKinds(pkg);
  const commentsMap = readComments(pkg);
  const documentId = readCustomDocumentId(pkg);
  const coreTitle = readCoreTitle(pkg);
  const hiding = readHidingStyles(pkg), roles = readStyleRoles(pkg);
  const { trace } = options;
  if (trace) { trace.text = docXml; trace.body = body; trace.roles = roles; }
  const shown = trace?.shown;
  const from = (block: DocBlock, element: XmlSourceElement) => { trace?.units.push({ block, elements: [element] }); };

  const blocks: DocBlock[] = [];
  const comments: DocComment[] = [];
  const hiddenContent: HiddenContentItem[] = [];
  const warnings = new Set<string>();
  let titleFromDoc = coreTitle ?? '';
  let subtitle: string | undefined;

  let activeList: { numId: string; block: Extract<DocBlock, { kind: 'list' }> } | null = null;

  // Block-level content controls and custom XML wrap ordinary paragraphs and tables: read what they hold.
  const bodyItems = (children: XmlSourceElement[]): XmlSourceElement[] => children.flatMap(item => {
    if (item.local === 'sdt') return bodyItems(xmlChild(item, 'sdtContent')?.children ?? []);
    if (item.local === 'customXml') return bodyItems(item.children);
    return [item];
  });
  for (const child of bodyItems(body.children)) {

    if (child.local === 'p') {
      const pPr = xmlChild(child, 'pPr');
      const styleVal = attrOf(xmlChild(pPr, 'pStyle'), 'val') ?? '';
      const align = mapAlign(attrOf(xmlChild(pPr, 'jc'), 'val'));
      const numPr = xmlChild(pPr, 'numPr');
      const numId = attrOf(xmlChild(numPr, 'numId'), 'val');
      const pBdr = xmlChild(pPr, 'pBdr');
      const commentIds = new Set<string>();
      const runs = extractRunsFromParagraph(child, rels, blocks.length, hiddenContent, commentIds, warnings, hiding, undefined, shown);
      const plain = runsPlainText(runs);

      // Horizontal rule paragraph (empty paragraph with bottom border)
      if (!plain.trim() && xmlChild(pBdr, 'bottom')) {
        activeList = null;
        blocks.push({ id: newDocBlockId('hr'), kind: 'divider' });
        from(blocks[blocks.length - 1], child);
        continue;
      }

      const role = roles.get(styleVal) ?? (styleVal === 'Title' ? 'title' : styleVal === 'Subtitle' ? 'subtitle' : /^Quote|IntenseQuote$/i.test(styleVal) ? 'quote' : /^Heading[1-4]$/i.test(styleVal) ? (styleVal.toLowerCase() as StyleRole) : 'other');
      if (role === 'title' && plain.trim()) {
        activeList = null;
        if (!titleFromDoc) titleFromDoc = plain.trim();
        blocks.push({ id: newDocBlockId('h'), kind: 'heading', level: 1, ...(align ? { align } : {}), runs });
        from(blocks[blocks.length - 1], child);
        attachComments(blocks[blocks.length - 1].id, commentIds, commentsMap, comments);
        continue;
      }
      if (role === 'subtitle' && plain.trim()) {
        activeList = null;
        subtitle = plain.trim();
        blocks.push({ id: newDocBlockId('p'), kind: 'paragraph', ...(align ? { align } : {}), runs });
        from(blocks[blocks.length - 1], child);
        attachComments(blocks[blocks.length - 1].id, commentIds, commentsMap, comments);
        continue;
      }

      const headingMatch = /^heading([1-4])$/.exec(role);
      const outlineLvl = attrOf(xmlChild(pPr, 'outlineLvl'), 'val');
      const headingLevel = headingMatch
        ? (Number(headingMatch[1]) as 1 | 2 | 3 | 4)
        : outlineLvl !== undefined && Number(outlineLvl) >= 0 && Number(outlineLvl) <= 3
          ? ((Number(outlineLvl) + 1) as 1 | 2 | 3 | 4)
          : null;

      if (headingLevel) {
        activeList = null;
        const id = newDocBlockId('h');
        blocks.push({ id, kind: 'heading', level: headingLevel, ...(align ? { align } : {}), runs });
        from(blocks[blocks.length - 1], child);
        attachComments(id, commentIds, commentsMap, comments);
        continue;
      }

      if (numId && numId !== '0') {
        const info = numKinds.get(numId) ?? { ordered: false, start: 1 };
        if (activeList && activeList.numId === numId) {
          activeList.block.items.push({ id: newDocBlockId('li'), runs });
          trace?.units[trace.units.length - 1].elements.push(child);
        } else {
          const listBlock: Extract<DocBlock, { kind: 'list' }> = {
            id: newDocBlockId('list'),
            kind: 'list',
            ordered: info.ordered,
            ...(info.ordered && info.start !== 1 ? { start: info.start } : {}),
            items: [{ id: newDocBlockId('li'), runs }],
          };
          blocks.push(listBlock);
          from(listBlock, child);
          activeList = { numId, block: listBlock };
        }
        attachComments(activeList.block.id, commentIds, commentsMap, comments);
        continue;
      }

      activeList = null;
      if (role === 'quote') {
        const id = newDocBlockId('q');
        blocks.push({ id, kind: 'quote', ...(align ? { align } : {}), runs });
        from(blocks[blocks.length - 1], child);
        attachComments(id, commentIds, commentsMap, comments);
      } else {
        const id = newDocBlockId('p');
        blocks.push({ id, kind: 'paragraph', ...(align ? { align } : {}), runs });
        from(blocks[blocks.length - 1], child);
        attachComments(id, commentIds, commentsMap, comments);
      }
    } else if (child.local === 'tbl') {
      activeList = null;
      const trs = xmlChildren(child, 'tr');
      const gridRows: TextRun[][][] = [];
      const commentIds = new Set<string>();
      for (const tr of trs) {
        const cells: TextRun[][] = [];
        for (const tc of xmlChildren(tr, 'tc')) {
          const ps = xmlChildren(tc, 'p');
          const merged: TextRun[] = [];
          const cellFill = parseColorHex(attrOf(xmlChild(xmlChild(tc, 'tcPr'), 'shd'), 'fill'));
          ps.forEach((p, idx) => {
            if (idx > 0) merged.push({ text: '\n' });
            merged.push(...extractRunsFromParagraph(p, rels, blocks.length, hiddenContent, commentIds, warnings, hiding, cellFill, shown));
          });
          cells.push(normalizeRuns(merged));
        }
        if (cells.length) gridRows.push(cells);
      }
      if (gridRows.length) {
        const colCount = Math.max(...gridRows.map(r => r.length), 1);
        const pad = (row: TextRun[][]) => Array.from({ length: colCount }, (_, i) => row[i] ?? [{ text: '' }]);
        const headers = pad(gridRows[0]);
        const rows = gridRows.slice(1).map(pad);
        blocks.push({ id: newDocBlockId('tbl'), kind: 'table', headers, rows });
        from(blocks[blocks.length - 1], child);
        attachComments(blocks[blocks.length - 1].id, commentIds, commentsMap, comments);
      }
    }
  }

  // Page setup from <w:sectPr>
  const sectPr = xmlChild(body, 'sectPr');
  const pgSz = xmlChild(sectPr, 'pgSz');
  const pgW = Number(attrOf(pgSz, 'w') ?? '12240');
  const pgOrient = attrOf(pgSz, 'orient') === 'landscape' ? 'landscape' : 'portrait';
  const pageSize: 'letter' | 'a4' = Math.abs(pgW - 11906) < 200 ? 'a4' : 'letter';

  // Read header & footer text if present
  const headerText = readHeaderFooterText(pkg, 'word/header1.xml');
  const footerText = readHeaderFooterText(pkg, 'word/footer1.xml');

  // Check unsupported parts honestly
  if (pkg.names.some(n => /^word\/footnotes\.xml$/i.test(n))) warnings.add('footnotes');
  if (pkg.names.some(n => /^word\/endnotes\.xml$/i.test(n))) warnings.add('endnotes');
  if (pkg.names.some(n => /^word\/charts\//i.test(n))) warnings.add('charts');

  const fidelity: DocFidelityNote[] = [
    { what: 'Text, headings, lists, quotes, tables and hyperlinks', status: 'kept', detail: 'Read from WordprocessingML (ECMA-376) with inline formatting.' },
  ];
  if (comments.length) {
    fidelity.push({ what: 'Comments', status: 'kept', detail: `${comments.length} ${comments.length === 1 ? 'comment' : 'comments'} read from word/comments.xml.` });
  }
  if (hiddenContent.length) {
    fidelity.push({ what: 'Hidden text quarantined', status: 'read-only', detail: `${hiddenContent.length} hidden/vanished/white-on-white text ${hiddenContent.length === 1 ? 'run' : 'runs'} isolated in Hidden content.` });
  }
  if (warnings.has('images-drawings')) {
    fidelity.push({ what: 'Embedded drawings and images', status: 'lost', detail: 'DrawingML images and shapes are not rendered in the block editor yet.' });
  }
  if (warnings.has('tracked-changes')) {
    fidelity.push({ what: 'Tracked changes', status: 'read-only', detail: 'Inserted text was read; deleted spans were omitted and tracked-change markup is not preserved.' });
  }
  if (warnings.has('footnotes') || warnings.has('endnotes')) {
    fidelity.push({ what: 'Footnotes and endnotes', status: 'lost', detail: 'Footnote/endnote XML parts are not yet imported into blocks.' });
  }
  if (warnings.has('charts')) {
    fidelity.push({ what: 'Embedded OOXML charts', status: 'lost', detail: 'Embedded Office charts are not yet imported.' });
  }

  const before = [...blocks];
  const citations = takeReferenceList(blocks);
  if (trace && citations.length) trace.references = before.slice(before.findIndex((block, index) => blocks[index] !== block));
  if (citations.length) {
    fidelity.push({ what: 'Citations', status: 'kept', detail: `${citations.length} ${citations.length === 1 ? 'citation' : 'citations'} read back from the References list.` });
  }
  const fallbackTitle = options.name ? options.name.replace(/\.[^.]+$/, '') : 'Untitled document';
  return {
    schema: DOC_SCHEMA,
    id: options.id,
    title: titleFromDoc || fallbackTitle,
    ...(subtitle ? { subtitle } : {}),
    blocks: blocks.length ? blocks : [{ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] }],
    citations,
    comments,
    ...(hiddenContent.length ? { hiddenContent } : {}),
    page: {
      size: pageSize,
      orientation: pgOrient,
      ...(headerText ? { header: headerText } : {}),
      ...(footerText ? { footer: footerText } : {}),
    },
    source: {
      format: 'docx',
      ...(options.name ? { name: options.name } : {}),
      ...(documentId ? { documentId } : {}),
    },
    fidelity,
    updatedAt: Date.now(),
  };
}

function attachComments(
  blockId: string,
  ids: Set<string>,
  commentsMap: Map<string, { author?: string; text: string; createdAt: number }>,
  out: DocComment[],
) {
  for (const cid of ids) {
    const found = commentsMap.get(cid);
    if (!found) continue;
    out.push({
      id: `cmt-${cid}`,
      blockId,
      author: found.author,
      text: found.text,
      createdAt: found.createdAt,
    });
  }
}

function readHeaderFooterText(pkg: PackageSource, partName: string): string | undefined {
  const xml = readPartText(pkg, partName);
  if (!xml) return undefined;
  try {
    const text = xmlChildren(xmlTree(xml), 'p').map(p => runsPlainText(extractRunsFromParagraph(p, new Map(), 0, [], new Set(), new Set()))).join(' ').trim();
    return text || undefined;
  } catch {
    return undefined;
  }
}

// ---------- DOCX Writer (ECMA-376 / ISO 29500 Part 1) ----------

const DOCX_STYLES = `${HEAD}<w:styles ${W_DECL}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="10263D"/><w:sz w:val="34"/><w:szCs w:val="34"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="260" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="1C3D5E"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:color w:val="1C3D5E"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="60"/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:i/><w:color w:val="1C3D5E"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="567"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="5FA8D3"/></w:pBdr></w:pPr><w:rPr><w:i/><w:color w:val="3B4B5B"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:semiHidden/></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:rPr><w:color w:val="1F5F99"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;

const TABLE_BORDERS = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
  .map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/>`)
  .join('')}</w:tblBorders>`;

export function writeDocx(doc: StudioDocument, options: { now?: Date } = {}): { parts: Map<string, string>; fidelity: DocFidelityNote[] } {
  const links: string[] = [];
  const numbered: Array<{ id: number; start: number }> = [];
  let nextNumId = 2;

  const commentsByBlock = new Map<string, Array<{ numericId: number; comment: DocComment }>>();
  const orderedComments: Array<{ numericId: number; comment: DocComment }> = [];
  doc.comments.forEach((comment, idx) => {
    const entry = { numericId: idx + 1, comment };
    orderedComments.push(entry);
    const list = commentsByBlock.get(comment.blockId) ?? [];
    list.push(entry);
    commentsByBlock.set(comment.blockId, list);
  });

  const renderRun = (run: TextRun): string => {
    const colorHex = run.color ? run.color.replace(/^#/, '').toUpperCase() : '';
    // In the order the format asks for.
    const rPr = [
      run.href ? '<w:rStyle w:val="Hyperlink"/>' : '',
      run.code ? '<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo" w:cs="Menlo"/>' : '',
      run.bold ? '<w:b/>' : '',
      run.italic ? '<w:i/>' : '',
      run.strike ? '<w:strike/>' : '',
      colorHex && /^[0-9A-F]{6}$/.test(colorHex) ? `<w:color w:val="${colorHex}"/>` : '',
      run.code ? '<w:sz w:val="19"/>' : '',
      run.highlight ? `<w:highlight w:val="${xmlEscapeAttr(run.highlight)}"/>` : '',
      run.underline ? '<w:u w:val="single"/>' : '',
    ].join('');
    const parts = run.text.split('\n');
    const content = parts
      .map((segment, idx) => `${idx > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEscapeText(segment)}</w:t>`)
      .join('');
    const rXml = `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${content}</w:r>`;
    if (!run.href) return rXml;
    links.push(run.href);
    return `<w:hyperlink r:id="rLink${links.length}" w:history="1">${rXml}</w:hyperlink>`;
  };

  const renderParagraph = (runs: readonly TextRun[], style?: string, align?: TextAlign, extraPPr = '', blockId?: string): string => {
    const jc = align ? `<w:jc w:val="${align === 'justify' ? 'both' : align}"/>` : '';
    const pPr = `${style ? `<w:pStyle w:val="${style}"/>` : ''}${extraPPr}${jc}`;
    const cList = blockId ? (commentsByBlock.get(blockId) ?? []) : [];
    const cStarts = cList.map(c => `<w:commentRangeStart w:id="${c.numericId}"/>`).join('');
    const cEnds = cList.map(c => `<w:commentRangeEnd w:id="${c.numericId}"/><w:r><w:commentReference w:id="${c.numericId}"/></w:r>`).join('');
    return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${cStarts}${runs.map(renderRun).join('')}${cEnds}</w:p>`;
  };

  let liveDatasetCount = 0;
  const bodyXml: string[] = [];

  for (const block of doc.blocks) {
    if (block.kind === 'heading') {
      bodyXml.push(renderParagraph(block.runs, `Heading${block.level}`, block.align, '', block.id));
    } else if (block.kind === 'paragraph') {
      bodyXml.push(renderParagraph(block.runs, undefined, block.align, '', block.id));
    } else if (block.kind === 'quote') {
      bodyXml.push(renderParagraph(block.runs, 'Quote', block.align, '', block.id));
    } else if (block.kind === 'callout') {
      const fill = block.tone === 'warning' ? 'FFF4E5' : block.tone === 'evidence' ? 'E8F4FA' : 'EEF3F8';
      const runs = block.title ? [{ text: `${block.title}: `, bold: true }, ...block.runs] : block.runs;
      bodyXml.push(renderParagraph(runs, undefined, undefined, `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/><w:ind w:left="360" w:right="360"/>`, block.id));
    } else if (block.kind === 'divider') {
      bodyXml.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="A6B4C2"/></w:pBdr></w:pPr></w:p>');
    } else if (block.kind === 'list') {
      let numId = 1;
      if (block.ordered) {
        numId = nextNumId++;
        numbered.push({ id: numId, start: block.start ?? 1 });
      }
      block.items.forEach((item, idx) => {
        bodyXml.push(renderParagraph(item.runs, 'ListParagraph', undefined, `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>`, idx === 0 ? block.id : undefined));
      });
    } else if (block.kind === 'table') {
      const cols = Math.max(block.headers.length, ...block.rows.map(r => r.length), 1);
      const colW = Math.floor(9000 / cols);
      const cell = (runs: TextRun[], header: boolean) =>
        `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:color="auto" w:fill="E8EEF4"/>' : ''}</w:tcPr>${renderParagraph(header ? runs.map(r => ({ ...r, bold: true })) : runs, 'TableText')}</w:tc>`;
      const row = (cells: TextRun[][], header: boolean) =>
        `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${Array.from({ length: cols }, (_, i) => cell(cells[i] ?? [{ text: '' }], header)).join('')}</w:tr>`;
      bodyXml.push(
        `<w:tbl><w:tblPr><w:tblW w:w="${colW * cols}" w:type="dxa"/>${TABLE_BORDERS}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${colW}"/>`).join('')}</w:tblGrid>${row(block.headers, true)}${block.rows.map(r => row(r, false)).join('')}</w:tbl><w:p/>`,
      );
    } else if (block.kind === 'live-dataset') {
      liveDatasetCount += 1;
      bodyXml.push(
        renderParagraph(
          [{ text: `[Live Dataset: ${block.title}]`, bold: true }, { text: ` (${typeof block.mode === 'object' ? `pinned rev ${block.mode.pinned}` : 'live latest'})`, italic: true }],
          'Quote',
        ),
      );
    }
  }

  if (doc.citations.length) {
    bodyXml.push(renderParagraph([{ text: 'References' }], 'Heading2'));
    for (const line of referenceLines(doc.citations)) bodyXml.push(renderParagraph(line));
  }

  const pageSize = doc.page?.size === 'a4' ? { w: 11906, h: 16838 } : { w: 12240, h: 15840 };
  const landscape = doc.page?.orientation === 'landscape';
  const pgW = landscape ? pageSize.h : pageSize.w;
  const pgH = landscape ? pageSize.w : pageSize.h;
  const hasHeader = Boolean(doc.page?.header?.trim());
  const hasFooter = Boolean(doc.page?.footer?.trim());
  const sectRefs = `${hasHeader ? '<w:headerReference w:type="default" r:id="rHeader1"/>' : ''}${hasFooter ? '<w:footerReference w:type="default" r:id="rFooter1"/>' : ''}`;
  const sectPr = `<w:sectPr>${sectRefs}<w:pgSz w:w="${pgW}" w:h="${pgH}"${landscape ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`;

  const nowIso = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const lvl = (fmt: 'bullet' | 'decimal') => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${fmt === 'bullet' ? '•' : '%1.'}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>`;
  const numberingXml = `${HEAD}<w:numbering ${W_DECL}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>${lvl('bullet')}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/>${lvl('decimal')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${numbered.map(n => `<w:num w:numId="${n.id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${n.start}"/></w:lvlOverride></w:num>`).join('')}</w:numbering>`;

  const parts = new Map<string, string>();
  const overrides: string[] = [
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
    '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>',
  ];
  const docRels: string[] = [
    '<Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '<Relationship Id="rNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>',
  ];

  if (orderedComments.length) {
    overrides.push('<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>');
    docRels.push('<Relationship Id="rComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>');
    parts.set(
      'word/comments.xml',
      `${HEAD}<w:comments ${W_DECL}>${orderedComments
        .map(
          ({ numericId, comment }) =>
            `<w:comment w:id="${numericId}" w:author="${xmlEscapeAttr(comment.author ?? 'Operator')}" w:date="${new Date(comment.createdAt).toISOString().replace(/\.\d{3}Z$/, 'Z')}"><w:p><w:r><w:t xml:space="preserve">${xmlEscapeText(comment.text)}</w:t></w:r></w:p></w:comment>`,
        )
        .join('')}</w:comments>`,
    );
  }
  if (hasHeader) {
    overrides.push('<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>');
    docRels.push('<Relationship Id="rHeader1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>');
    parts.set('word/header1.xml', `${HEAD}<w:hdr ${W_DECL}><w:p><w:r><w:t xml:space="preserve">${xmlEscapeText(doc.page!.header!)}</w:t></w:r></w:p></w:hdr>`);
  }
  if (hasFooter) {
    overrides.push('<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>');
    docRels.push('<Relationship Id="rFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>');
    parts.set('word/footer1.xml', `${HEAD}<w:ftr ${W_DECL}><w:p><w:r><w:t xml:space="preserve">${xmlEscapeText(doc.page!.footer!)}</w:t></w:r></w:p></w:ftr>`);
  }

  links.forEach((href, index) => {
    docRels.push(`<Relationship Id="rLink${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEscapeAttr(href)}" TargetMode="External"/>`);
  });

  parts.set(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>`,
  );
  parts.set(
    '_rels/.rels',
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>`,
  );
  parts.set(
    'docProps/core.xml',
    `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscapeText(doc.title)}</dc:title><dc:creator>God's Eye</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified></cp:coreProperties>`,
  );
  parts.set(
    'docProps/app.xml',
    `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>God's Eye Report Studio</Application></Properties>`,
  );
  parts.set(
    'docProps/custom.xml',
    `${HEAD}<Properties xmlns="${CUSTOM_PROPS_NS}" xmlns:vt="${VT_NS}"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="GodsEyeDocumentId"><vt:lpwstr>${xmlEscapeText(doc.id)}</vt:lpwstr></property></Properties>`,
  );
  parts.set('word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${docRels.join('')}</Relationships>`);
  parts.set('word/styles.xml', DOCX_STYLES);
  parts.set('word/numbering.xml', numberingXml);
  parts.set('word/document.xml', `${HEAD}<w:document ${W_DECL}><w:body>${bodyXml.join('')}${sectPr}</w:body></w:document>`);

  const fidelity: DocFidelityNote[] = [
    { what: 'Headings, text, formatting, lists, quotes, tables, comments and links', status: 'kept', detail: 'Saved as ECMA-376 WordprocessingML (.docx) with GodsEyeDocumentId in custom properties.' },
  ];
  if (liveDatasetCount > 0) {
    fidelity.push({ what: 'Live dataset bindings', status: 'read-only', detail: `${liveDatasetCount} live dataset ${liveDatasetCount === 1 ? 'block' : 'blocks'} written as static summary callouts in .docx; live links remain in Unified Memory.` });
  }

  return { parts, fidelity };
}
