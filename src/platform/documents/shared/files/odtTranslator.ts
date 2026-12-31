import type { PackageSource } from '../../../sheets/shared/files/xlsxRead';
import { referenceLines, takeReferenceList } from './referenceList';
import { xmlEscapeAttr, xmlEscapeText, xmlScan } from '../../../sheets/shared/xml';
import {
  DOC_SCHEMA,
  newDocBlockId,
  normalizeRuns,
  type DocBlock,
  type DocComment,
  type DocFidelityNote,
  type HiddenContentItem,
  type StudioDocument,
  type TextAlign,
  type TextRun,
} from '../docModel';

/**
 * Clean-room OpenDocument Text (.odt) translator (F-407 C2, OASIS ODF 1.3).
 * - Reads & writes headings, paragraphs, inline text styles (bold/italic/underline/strike/code/color),
 *   hyperlinks, bulleted & numbered lists, quotes, tables, annotations/comments, and `GodsEyeDocumentId`
 *   in `meta.xml` (`<meta:user-defined meta:name="GodsEyeDocumentId">`).
 * - Quarantines hidden text (`text:display="none"`, white-on-white without background) into `doc.hiddenContent`.
 * - Produces an honest fidelity table on every open and save.
 */

export const ODT_MEDIA_TYPE = 'application/vnd.oasis.opendocument.text';
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const dec = new TextDecoder();

function readPartText(pkg: PackageSource, name: string): string | undefined {
  const bytes = pkg.read(name) ?? pkg.read(name.replace(/^\//, ''));
  return bytes ? dec.decode(bytes) : undefined;
}

/** An element with its texts and elements in order, and where each stands in the part. */
export type MixedEl = { name: string; local: string; attrs: Readonly<Record<string, string>>; children: Array<string | MixedEl>; at: Array<[number, number]>; start: number; openEnd: number; closeStart: number; end: number };
/** Where the file wrote what the reader shows, for saving back into the same file (odtPatch). */
export type OdtTrace = {
  text: string; root: MixedEl | undefined; body: MixedEl | undefined;
  /** What the reader shows of an element's own texts and spaces, by their place among its children. */
  shown: Map<MixedEl, Map<number, TextRun>>;
  /** Each block's element, and for a list the paragraphs of each item. */
  units: Array<{ block: DocBlock; element: MixedEl; items?: Array<{ item: MixedEl; paragraphs: MixedEl[] }> }>;
  references: DocBlock[];
};
export const newOdtTrace = (): OdtTrace => ({ text: '', root: undefined, body: undefined, shown: new Map(), units: [], references: [] });

export function odtTree(text: string): MixedEl {
  const stack: MixedEl[] = [];
  let root: MixedEl | null = null;
  xmlScan(text, {
    open(el) {
      const node: MixedEl = { name: el.name, local: el.local, attrs: el.attrs, children: [], at: [], start: el.start, openEnd: el.end, closeStart: el.end, end: el.end };
      if (stack.length) { const parent = stack[stack.length - 1]; parent.children.push(node); parent.at.push([el.start, el.end]); }
      else root = node;
      stack.push(node);
    },
    close(_local, _ns, start, end) { const node = stack.pop()!, parent = stack[stack.length - 1]; node.closeStart = start; node.end = end; if (parent) parent.at[parent.at.length - 1][1] = end; },
    text(value, start, end) { if (stack.length && value) { stack[stack.length - 1].children.push(value); stack[stack.length - 1].at.push([start, end]); } },
  });
  if (!root) throw new Error('XML part has no root element.');
  return root;
}

export function odtChild(el: MixedEl | undefined, local: string): MixedEl | undefined {
  return el?.children.find((c): c is MixedEl => typeof c !== 'string' && c.local === local);
}

export function odtChildren(el: MixedEl | undefined, local: string): MixedEl[] {
  return (el?.children.filter((c): c is MixedEl => typeof c !== 'string' && c.local === local)) ?? [];
}

type TextStyleInfo = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  bg?: string;
  hidden?: boolean;
};

type ParaStyleInfo = {
  align?: TextAlign;
  quote?: boolean;
  /** A line under the paragraph: an empty one is a divider. */
  rule?: boolean;
};

function parseAutoStyles(root: MixedEl): { text: Map<string, TextStyleInfo>; para: Map<string, ParaStyleInfo>; listOrdered: Map<string, boolean> } {
  const text = new Map<string, TextStyleInfo>();
  const para = new Map<string, ParaStyleInfo>();
  const listOrdered = new Map<string, boolean>();
  const auto = odtChild(root, 'automatic-styles');
  if (!auto) return { text, para, listOrdered };

  for (const style of odtChildren(auto, 'style')) {
    const name = style.attrs['style:name'];
    const family = style.attrs['style:family'];
    if (!name) continue;
    if (family === 'text') {
      const tp = odtChild(style, 'text-properties');
      if (!tp) continue;
      const font = (tp.attrs['style:font-name'] ?? tp.attrs['fo:font-family'] ?? '').toLowerCase();
      text.set(name, {
        bold: tp.attrs['fo:font-weight'] === 'bold',
        italic: tp.attrs['fo:font-style'] === 'italic',
        underline: Boolean(tp.attrs['style:text-underline-style'] && tp.attrs['style:text-underline-style'] !== 'none'),
        strike: Boolean(tp.attrs['style:text-line-through-style'] && tp.attrs['style:text-line-through-style'] !== 'none'),
        code: /mono|menlo|courier|consolas/.test(font),
        color: /^#[0-9a-fA-F]{6}$/.test(tp.attrs['fo:color'] ?? '') ? tp.attrs['fo:color'].toLowerCase() : undefined,
        bg: /^#[0-9a-fA-F]{6}$/.test(tp.attrs['fo:background-color'] ?? '') ? tp.attrs['fo:background-color'].toLowerCase() : undefined,
        hidden: tp.attrs['text:display'] === 'none',
      });
    } else if (family === 'paragraph') {
      const pp = odtChild(style, 'paragraph-properties');
      const alignRaw = pp?.attrs['fo:text-align'];
      const align: TextAlign | undefined =
        alignRaw === 'start' || alignRaw === 'left' ? 'left'
          : alignRaw === 'center' ? 'center'
            : alignRaw === 'end' || alignRaw === 'right' ? 'right'
              : alignRaw === 'justify' ? 'justify'
                : undefined;
      const parent = (style.attrs['style:parent-style-name'] ?? '').toLowerCase();
      para.set(name, { align, quote: parent.includes('quot') || Boolean(pp?.attrs['fo:border-left']), rule: parent.includes('horizontal_20_line') || !/^(?:none)?$/.test(pp?.attrs['fo:border-bottom'] ?? '') });
    }
  }
  for (const ls of odtChildren(auto, 'list-style')) {
    const name = ls.attrs['style:name'];
    if (!name) continue;
    listOrdered.set(name, Boolean(odtChild(ls, 'list-level-style-number')));
  }
  return { text, para, listOrdered };
}

export const ODT_FIELDS: ReadonlySet<string> = new Set(['meta', 'meta-field', 'date', 'time', 'page-number', 'page-count', 'title', 'subject', 'author-name', 'author-initials', 'chapter', 'file-name', 'sequence', 'bookmark-ref', 'reference-ref',
  'user-field-get', 'user-defined', 'variable-get', 'variable-set', 'expression', 'placeholder', 'creation-date', 'modification-date', 'word-count', 'character-count']);
function collectOdtRuns(
  el: MixedEl,
  styles: Map<string, TextStyleInfo>,
  blockIndex: number,
  hiddenOut: HiddenContentItem[],
  commentsOut: Array<{ author?: string; text: string; createdAt: number }>,
  inherited: TextStyleInfo = {},
  href?: string,
  shown?: OdtTrace['shown'],
): TextRun[] {
  const out: TextRun[] = [];
  const own = new Map<number, TextRun>();
  shown?.set(el, own);
  const show = (index: number, text: string) => {
    const run: TextRun = {
      text,
      ...(inherited.bold ? { bold: true } : {}),
      ...(inherited.italic ? { italic: true } : {}),
      ...(inherited.underline ? { underline: true } : {}),
      ...(inherited.strike ? { strike: true } : {}),
      ...(inherited.code ? { code: true } : {}),
      ...(inherited.color ? { color: inherited.color } : {}),
      ...(href ? { href } : {}),
    };
    out.push(run); own.set(index, run);
  };
  for (const [index, child] of el.children.entries()) {
    if (typeof child === 'string') {
      if (!child) continue;
      if (inherited.hidden) {
        hiddenOut.push({ source: 'hidden-run', blockIndex, text: child });
        continue;
      }
      if (inherited.color === '#ffffff' && !inherited.bg) {
        hiddenOut.push({ source: 'white-text', blockIndex, text: child });
        continue;
      }
      show(index, child);
      continue;
    }
    if (child.local === 's') {
      const count = Math.max(1, Number(child.attrs['text:c'] ?? '1') || 1);
      show(index, ' '.repeat(count));
    } else if (child.local === 'tab') {
      show(index, '\t');
    } else if (child.local === 'line-break') {
      show(index, '\n');
    } else if (child.local === 'span') {
      const style = styles.get(child.attrs['text:style-name'] ?? '') ?? {};
      const next: TextStyleInfo = {
        bold: inherited.bold || style.bold,
        italic: inherited.italic || style.italic,
        underline: inherited.underline || style.underline,
        strike: inherited.strike || style.strike,
        code: inherited.code || style.code,
        color: style.color ?? inherited.color,
        bg: style.bg ?? inherited.bg,
        hidden: inherited.hidden || style.hidden,
      };
      out.push(...collectOdtRuns(child, styles, blockIndex, hiddenOut, commentsOut, next, href, shown));
    } else if (child.local === 'a') {
      const nextHref = child.attrs['xlink:href'] ?? href;
      out.push(...collectOdtRuns(child, styles, blockIndex, hiddenOut, commentsOut, inherited, nextHref, shown));
    } else if (ODT_FIELDS.has(child.local)) {
      // A field shows what it stands for now: a date, a page number, a title.
      out.push(...collectOdtRuns(child, styles, blockIndex, hiddenOut, commentsOut, inherited, href, shown));
    } else if (child.local === 'annotation') {
      const creatorEl = odtChild(child, 'creator');
      const dateEl = odtChild(child, 'date');
      const author = creatorEl?.children.filter(c => typeof c === 'string').join('').trim() || undefined;
      const dateText = dateEl?.children.filter(c => typeof c === 'string').join('').trim();
      const createdAt = dateText && Number.isFinite(Date.parse(dateText)) ? Date.parse(dateText) : Date.now();
      const bodyText = odtChildren(child, 'p').map(p => p.children.filter(c => typeof c === 'string').join('')).join('\n').trim();
      if (bodyText) commentsOut.push({ author, text: bodyText, createdAt });
    }
  }
  return normalizeRuns(out);
}

/** A table's rows in order; the heading rows that repeat on each page stand in an element of their own. */
export const odtRows = (table: MixedEl): MixedEl[] => table.children.flatMap(item => (typeof item === 'string' ? [] : item.local === 'table-row' ? [item] : ['table-header-rows', 'table-rows', 'table-row-group'].includes(item.local) ? odtRows(item) : []));

export function readOdt(pkg: PackageSource, options: { id: string; name?: string; trace?: OdtTrace }): StudioDocument {
  const contentXml = readPartText(pkg, 'content.xml');
  if (!contentXml) throw new Error('This file does not contain an OpenDocument content.xml part.');

  const root = odtTree(contentXml);
  const body = odtChild(root, 'body');
  const textBody = odtChild(body, 'text');
  if (!textBody) throw new Error('content.xml has no <office:text> body.');

  let metaTitle: string | undefined;
  let documentId: string | undefined;
  const metaXml = readPartText(pkg, 'meta.xml');
  if (metaXml) {
    try {
      const metaRoot = odtTree(metaXml);
      const officeMeta = odtChild(metaRoot, 'meta');
      const titleEl = odtChild(officeMeta, 'title');
      if (titleEl) metaTitle = titleEl.children.filter(c => typeof c === 'string').join('').trim() || undefined;
      for (const ud of odtChildren(officeMeta, 'user-defined')) {
        if (ud.attrs['meta:name'] === 'GodsEyeDocumentId') {
          documentId = ud.children.filter(c => typeof c === 'string').join('').trim() || undefined;
        }
      }
    } catch { /* ignore malformed meta.xml */ }
  }

  const { text: textStyles, para: paraStyles, listOrdered } = parseAutoStyles(root);
  const blocks: DocBlock[] = [];
  const comments: DocComment[] = [];
  const hiddenContent: HiddenContentItem[] = [];
  let hasDrawings = false;
  const { trace } = options, shown = trace?.shown;
  if (trace) { trace.text = contentXml; trace.root = root; trace.body = textBody; }
  const from = (element: MixedEl, items?: Array<{ item: MixedEl; paragraphs: MixedEl[] }>) => { trace?.units.push({ block: blocks[blocks.length - 1], element, ...(items ? { items } : {}) }); };
  // Sections hold ordinary paragraphs.
  const bodyItems = (element: MixedEl): MixedEl[] => element.children.flatMap(item => (typeof item === 'string' ? [] : item.local === 'section' ? bodyItems(item) : [item]));

  for (const child of bodyItems(textBody)) {
    const foundComments: Array<{ author?: string; text: string; createdAt: number }> = [];

    if (child.local === 'h') {
      const rawLevel = Number(child.attrs['text:outline-level'] ?? '1') || 1;
      const level = Math.max(1, Math.min(4, rawLevel)) as 1 | 2 | 3 | 4;
      const pStyle = paraStyles.get(child.attrs['text:style-name'] ?? '');
      const runs = collectOdtRuns(child, textStyles, blocks.length, hiddenContent, foundComments, {}, undefined, shown);
      const id = newDocBlockId('h');
      blocks.push({ id, kind: 'heading', level, ...(pStyle?.align ? { align: pStyle.align } : {}), runs });
      from(child);
      foundComments.forEach((c, idx) => comments.push({ id: `odt-cmt-${id}-${idx}`, blockId: id, ...c }));
    } else if (child.local === 'p') {
      if (odtChild(child, 'frame')) hasDrawings = true;
      const styleName = child.attrs['text:style-name'] ?? '';
      const pStyle = paraStyles.get(styleName);
      const runs = collectOdtRuns(child, textStyles, blocks.length, hiddenContent, foundComments, {}, undefined, shown);
      if ((pStyle?.rule || /^Horizontal_20_Line$/i.test(styleName)) && !pStyle?.quote && !runs.some(run => run.text.trim()) && !odtChild(child, 'frame')) {
        blocks.push({ id: newDocBlockId('hr'), kind: 'divider' });
        from(child);
        continue;
      }
      const quote = pStyle?.quote || /quot/i.test(styleName);
      const id = newDocBlockId(quote ? 'q' : 'p');
      blocks.push({
        id,
        kind: quote ? 'quote' : 'paragraph',
        ...(pStyle?.align ? { align: pStyle.align } : {}),
        runs,
      });
      from(child);
      foundComments.forEach((c, idx) => comments.push({ id: `odt-cmt-${id}-${idx}`, blockId: id, ...c }));
    } else if (child.local === 'list') {
      const styleName = child.attrs['text:style-name'] ?? '';
      const ordered = listOrdered.get(styleName) ?? /num|order/i.test(styleName);
      // The items of a list inside an item follow it: our lists have one level.
      const places: Array<{ item: MixedEl; paragraphs: MixedEl[] }> = [];
      const itemsOf = (list: MixedEl): MixedEl[] => list.children.flatMap(li => (typeof li === 'string' || li.local !== 'list-item' && li.local !== 'list-header' ? [] : [li, ...odtChildren(li, 'list').flatMap(itemsOf)]));
      const items = itemsOf(child).flatMap(li => {
        const ps = li.children.filter((p): p is MixedEl => typeof p !== 'string' && (p.local === 'p' || p.local === 'h'));
        if (!ps.length) return [];
        const runs = ps.flatMap((p, idx) => [
          ...(idx > 0 ? [{ text: '\n' }] : []),
          ...collectOdtRuns(p, textStyles, blocks.length, hiddenContent, foundComments, {}, undefined, shown),
        ]);
        places.push({ item: li, paragraphs: ps });
        return [{ id: newDocBlockId('li'), runs: normalizeRuns(runs) }];
      });
      if (items.length) {
        const id = newDocBlockId('list');
        blocks.push({ id, kind: 'list', ordered, items });
        from(child, places);
        foundComments.forEach((c, idx) => comments.push({ id: `odt-cmt-${id}-${idx}`, blockId: id, ...c }));
      }
    } else if (child.local === 'table') {
      const rows: TextRun[][][] = [];
      for (const tr of odtRows(child)) {
        const cells: TextRun[][] = [];
        for (const tc of odtChildren(tr, 'table-cell')) {
          const ps = odtChildren(tc, 'p');
          const runs = ps.flatMap((p, idx) => [
            ...(idx > 0 ? [{ text: '\n' }] : []),
            ...collectOdtRuns(p, textStyles, blocks.length, hiddenContent, foundComments, {}, undefined, shown),
          ]);
          cells.push(normalizeRuns(runs));
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length) {
        const cols = Math.max(...rows.map(r => r.length), 1);
        const pad = (r: TextRun[][]) => Array.from({ length: cols }, (_, i) => r[i] ?? [{ text: '' }]);
        blocks.push({ id: newDocBlockId('tbl'), kind: 'table', headers: pad(rows[0]), rows: rows.slice(1).map(pad) });
        from(child);
        foundComments.forEach((c, idx) => comments.push({ id: `odt-cmt-${blocks[blocks.length - 1].id}-${idx}`, blockId: blocks[blocks.length - 1].id, ...c }));
      }
    }
  }

  const fidelity: DocFidelityNote[] = [
    { what: 'Headings, paragraphs, formatting, lists, tables, links and annotations', status: 'kept', detail: 'Read from OpenDocument 1.3 (.odt) content.xml.' },
  ];
  if (hiddenContent.length) {
    fidelity.push({ what: 'Hidden text quarantined', status: 'read-only', detail: `${hiddenContent.length} hidden text ${hiddenContent.length === 1 ? 'run' : 'runs'} isolated in Hidden content.` });
  }
  if (hasDrawings) {
    fidelity.push({ what: 'Frames and images', status: 'lost', detail: 'Embedded draw:frame elements are not yet rendered in the block editor.' });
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
    title: metaTitle || fallbackTitle,
    blocks: blocks.length ? blocks : [{ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] }],
    citations,
    comments,
    ...(hiddenContent.length ? { hiddenContent } : {}),
    source: {
      format: 'odt',
      ...(options.name ? { name: options.name } : {}),
      ...(documentId ? { documentId } : {}),
    },
    fidelity,
    updatedAt: Date.now(),
  };
}

/** Text as the format holds it: more than one space, tabs and breaks are elements (spaces in a row would read as one). */
export const odtText = (text: string) => text.split(/( {2,}|^ | $|[\t\n])/).filter(Boolean).map(part => (part === '\t' ? '<text:tab/>' : part === '\n' ? '<text:line-break/>' : /^ +$/.test(part) ? (part.length === 1 ? LONE_SPACE : `<text:s text:c="${part.length}"/>`) : xmlEscapeText(part))).join('');
/** One space at the end of a piece: a plain space where words stand on both sides, else an element. The sign is not allowed in XML, so no file holds it. */
const LONE_SPACE = '\uFFFF', INLINE = '(?:</?text:(?:span|a)\\b[^>]*>)*';
export const settleSpaces = (xml: string) => xml.replace(new RegExp(`(?<=[^\\s>\uFFFF]${INLINE})\uFFFF(?=${INLINE}[^\\s<\uFFFF])`, 'g'), ' ').replace(/\uFFFF/g, '<text:s/>');

// ---------- ODT Writer (OASIS OpenDocument 1.3) ----------

export function writeOdt(doc: StudioDocument, options: { now?: Date } = {}): { parts: Map<string, string>; fidelity: DocFidelityNote[] } {
  const autoStyles: string[] = [];
  const textStyleCache = new Map<string, string>();
  const paraStyleCache = new Map<string, string>();
  let nextT = 1;
  let nextP = 1;

  const textStyleName = (run: TextRun): string | undefined => {
    const key = JSON.stringify([Boolean(run.bold), Boolean(run.italic), Boolean(run.underline), Boolean(run.strike), Boolean(run.code), run.color ?? '']);
    if (key === '[false,false,false,false,false,""]') return undefined;
    const cached = textStyleCache.get(key);
    if (cached) return cached;
    const name = `T${nextT++}`;
    const attrs = [
      run.bold ? 'fo:font-weight="bold"' : '',
      run.italic ? 'fo:font-style="italic"' : '',
      run.underline ? 'style:text-underline-style="solid" style:text-underline-width="auto"' : '',
      run.strike ? 'style:text-line-through-style="solid"' : '',
      run.code ? 'fo:font-family="Menlo, monospace"' : '',
      run.color && /^#[0-9a-fA-F]{6}$/.test(run.color) ? `fo:color="${run.color}"` : '',
    ].filter(Boolean).join(' ');
    autoStyles.push(`<style:style style:name="${name}" style:family="text"><style:text-properties ${attrs}/></style:style>`);
    textStyleCache.set(key, name);
    return name;
  };

  const paraStyleName = (align?: TextAlign, quote?: boolean): string | undefined => {
    if (!align && !quote) return undefined;
    const key = `${align ?? ''}|${quote ? 'q' : ''}`;
    const cached = paraStyleCache.get(key);
    if (cached) return cached;
    const name = `P${nextP++}`;
    const attrs = [
      align ? `fo:text-align="${align === 'left' ? 'start' : align === 'right' ? 'end' : align}"` : '',
      quote ? 'fo:margin-left="0.5in" fo:border-left="2pt solid #5FA8D3" fo:padding-left="0.15in"' : '',
    ].filter(Boolean).join(' ');
    autoStyles.push(`<style:style style:name="${name}" style:family="paragraph"${quote ? ' style:parent-style-name="Quotations"' : ''}><style:paragraph-properties ${attrs}/></style:style>`);
    paraStyleCache.set(key, name);
    return name;
  };

  const commentsByBlock = new Map<string, DocComment[]>();
  for (const comment of doc.comments) {
    const list = commentsByBlock.get(comment.blockId) ?? [];
    list.push(comment);
    commentsByBlock.set(comment.blockId, list);
  }

  const renderRuns = (runs: readonly TextRun[]): string =>
    runs
      .map(run => {
        const sName = textStyleName(run);
        const escaped = odtText(run.text);
        const inner = sName ? `<text:span text:style-name="${sName}">${escaped}</text:span>` : escaped;
        return run.href ? `<text:a xlink:type="simple" xlink:href="${xmlEscapeAttr(run.href)}">${inner}</text:a>` : inner;
      })
      .join('');

  const renderAnnotations = (blockId?: string): string => {
    if (!blockId) return '';
    const list = commentsByBlock.get(blockId);
    if (!list?.length) return '';
    return list
      .map(
        c =>
          `<office:annotation><dc:creator>${xmlEscapeText(c.author ?? 'Operator')}</dc:creator><dc:date>${new Date(c.createdAt).toISOString()}</dc:date><text:p>${xmlEscapeText(c.text)}</text:p></office:annotation>`,
      )
      .join('');
  };

  const body: string[] = [];
  let liveDatasetCount = 0;
  for (const block of doc.blocks) {
    if (block.kind === 'heading') {
      const ps = paraStyleName(block.align);
      body.push(`<text:h text:outline-level="${block.level}"${ps ? ` text:style-name="${ps}"` : ''}>${renderAnnotations(block.id)}${renderRuns(block.runs)}</text:h>`);
    } else if (block.kind === 'paragraph') {
      const ps = paraStyleName(block.align);
      body.push(`<text:p${ps ? ` text:style-name="${ps}"` : ''}>${renderAnnotations(block.id)}${renderRuns(block.runs)}</text:p>`);
    } else if (block.kind === 'quote') {
      const ps = paraStyleName(block.align, true);
      body.push(`<text:p${ps ? ` text:style-name="${ps}"` : ''}>${renderAnnotations(block.id)}${renderRuns(block.runs)}</text:p>`);
    } else if (block.kind === 'callout') {
      const runs = block.title ? [{ text: `${block.title}: `, bold: true }, ...block.runs] : block.runs;
      const ps = paraStyleName(undefined, true);
      body.push(`<text:p${ps ? ` text:style-name="${ps}"` : ''}>${renderAnnotations(block.id)}${renderRuns(runs)}</text:p>`);
    } else if (block.kind === 'divider') {
      if (!autoStyles.some(style => style.includes('style:name="Rule"'))) autoStyles.push('<style:style style:name="Rule" style:family="paragraph"><style:paragraph-properties fo:border-bottom="0.5pt solid #A6B4C2" fo:padding-bottom="0.04in"/></style:style>');
      body.push('<text:p text:style-name="Rule"/>');
    } else if (block.kind === 'list') {
      const styleName = block.ordered ? 'LOrdered' : 'LBullet';
      body.push(
        `<text:list text:style-name="${styleName}">${block.items
          .map((item, idx) => `<text:list-item><text:p>${idx === 0 ? renderAnnotations(block.id) : ''}${renderRuns(item.runs)}</text:p></text:list-item>`)
          .join('')}</text:list>`,
      );
    } else if (block.kind === 'table') {
      const cols = Math.max(block.headers.length, ...block.rows.map(r => r.length), 1);
      const rowXml = (cells: TextRun[][]) =>
        `<table:table-row>${Array.from({ length: cols }, (_, i) => `<table:table-cell office:value-type="string"><text:p>${renderRuns(cells[i] ?? [{ text: '' }])}</text:p></table:table-cell>`).join('')}</table:table-row>`;
      body.push(
        `<table:table table:name="${xmlEscapeAttr(block.id)}">${Array.from({ length: cols }, () => '<table:table-column/>').join('')}${rowXml(block.headers)}${block.rows.map(rowXml).join('')}</table:table>`,
      );
    } else if (block.kind === 'live-dataset') {
      liveDatasetCount += 1;
      body.push(`<text:p>[Live Dataset: ${xmlEscapeText(block.title)}]</text:p>`);
    }
  }

  if (doc.citations.length) {
    body.push('<text:h text:outline-level="2">References</text:h>');
    for (const line of referenceLines(doc.citations)) body.push(`<text:p>${renderRuns(line)}</text:p>`);
  }

  autoStyles.push(
    '<text:list-style style:name="LBullet"><text:list-level-style-bullet text:level="1" text:bullet-char="•"/></text:list-style>',
    '<text:list-style style:name="LOrdered"><text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1"/></text:list-style>',
  );

  const nowIso = (options.now ?? new Date()).toISOString();
  const parts = new Map<string, string>();
  parts.set('mimetype', ODT_MEDIA_TYPE);
  parts.set(
    'META-INF/manifest.xml',
    `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="${ODT_MEDIA_TYPE}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
  );
  parts.set(
    'meta.xml',
    `${HEAD}<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.3"><office:meta><dc:title>${xmlEscapeText(doc.title)}</dc:title><dc:date>${nowIso}</dc:date><meta:generator>God's Eye Report Studio</meta:generator><meta:user-defined meta:name="GodsEyeDocumentId">${xmlEscapeText(doc.id)}</meta:user-defined></office:meta></office:document-meta>`,
  );
  parts.set(
    'styles.xml',
    `${HEAD}<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" office:version="1.3"><office:styles><style:style style:name="Standard" style:family="paragraph"/><style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard"/></office:styles></office:document-styles>`,
  );
  parts.set(
    'content.xml',
    settleSpaces(`${HEAD}<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.3"><office:automatic-styles>${autoStyles.join('')}</office:automatic-styles><office:body><office:text>${body.join('')}</office:text></office:body></office:document-content>`),
  );

  const fidelity: DocFidelityNote[] = [
    { what: 'Headings, paragraphs, formatting, lists, quotes, tables, links and annotations', status: 'kept', detail: 'Saved as OpenDocument 1.3 (.odt) with GodsEyeDocumentId in meta.xml.' },
  ];
  if (doc.citations.length) {
    fidelity.push({ what: 'Citations', status: 'kept', detail: `${doc.citations.length} ${doc.citations.length === 1 ? 'citation' : 'citations'} written as a References list at the end; they come back as citations when the file returns.` });
  }
  if (liveDatasetCount > 0) {
    fidelity.push({ what: 'Live dataset bindings', status: 'read-only', detail: `${liveDatasetCount} live dataset ${liveDatasetCount === 1 ? 'block' : 'blocks'} written as static summary text in .odt; live links remain in Unified Memory.` });
  }
  return { parts, fidelity };
}
