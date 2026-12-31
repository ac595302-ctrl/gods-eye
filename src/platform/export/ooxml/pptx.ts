import { storedZip } from '../../../shared/storedZip';
import { inlineText, markdownBlocks, xmlText, type Inline, type FilePicture } from './markdownBlocks';
import type { DocReference } from './docx';

/** A PowerPoint deck from Markdown (7 Dec 2026): a title slide, one slide for each section (a level 1 or 2 heading),
 * and a numbered Sources slide with each source's check result. Text is never cut or shrunk: a section that does not fit
 * goes on to a "(continued)" slide, a long paragraph breaks at a sentence, and a long table repeats its header row.
 * Hand-written Office Open XML in a stored ZIP: no package, nothing sent anywhere. PowerPoint, Keynote, Google Slides
 * and LibreOffice open it. */
export type DeckOptions = { subtitle?: string; references?: DocReference[]; created?: Date; pictures?: ReadonlyMap<string, FilePicture> };

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const IN = 914400, SLIDE_W = 12192000, SLIDE_H = 6858000;
const LEFT_IN = 0.7, WIDTH_IN = 11.93, BODY_BOTTOM_IN = 6.72;
const INK = '1F2937', NAVY = '10263D', HEADING = '1C3D5E', MUTED = '5B6B7B', ACCENT = '2B70C7', LINK = '1F5F99', RULE = 'B8C4D0', HEADER_FILL = 'E8EEF4';

type ParaStyle = 'text' | 'quote' | 'subhead' | 'bullet' | 'number' | 'reference';
type Para = { kind: 'para'; style: ParaStyle; inlines: Inline[]; label?: string; continued?: boolean };
type Table = { kind: 'table'; header: Inline[][]; rows: Inline[][][] };
/** Its height on the slide in inches; the width follows its shape. */
type Picture = { kind: 'picture'; picture: FilePicture; alt: string; height: number };
type Item = Para | Table | Picture;
type Slide = { kicker?: string; title: string; items: Item[] };

const STYLE: Record<ParaStyle, { pt: number; indent: number; after: number; before?: number; hang?: boolean; bold?: boolean; italic?: boolean; color: string }> = {
  text: { pt: 18, indent: 0, after: 8, color: INK },
  quote: { pt: 18, indent: 0.35, after: 8, italic: true, color: '3B4B5B' },
  subhead: { pt: 20, indent: 0, after: 4, before: 8, bold: true, color: HEADING },
  bullet: { pt: 18, indent: 0.32, after: 6, hang: true, color: INK },
  number: { pt: 18, indent: 0.42, after: 6, hang: true, color: INK },
  reference: { pt: 14, indent: 0.5, after: 6, hang: true, color: INK },
};
const TABLE_PT = 14;

// Text measurement: an average Arial character is about 0.53 em; 0.9 of a full line allows for words that wrap early.
const perLine = (pt: number, widthIn: number) => Math.max(8, Math.floor(0.9 * widthIn / (pt * 0.53 / 72)));
const lineCount = (text: string, chars: number) => Math.max(1, Math.ceil(text.length / chars));
const lineHeight = (pt: number) => pt * 1.2 / 72;
const paraHeight = (item: Para) => {
  const style = STYLE[item.style];
  return lineCount(inlineText(item.inlines), perLine(style.pt, WIDTH_IN - style.indent)) * lineHeight(style.pt) + (style.after + (style.before || 0)) / 72;
};
const columnsOf = (table: Table) => Math.max(table.header.length, ...table.rows.map(row => row.length), 1);
const rowHeight = (cells: Inline[][], columns: number) => {
  const chars = perLine(TABLE_PT, WIDTH_IN / columns - 0.2);
  return Math.max(1, ...cells.map(cell => lineCount(inlineText(cell), chars))) * lineHeight(TABLE_PT) + 0.12;
};
const tableHeight = (table: Table) => [table.header, ...table.rows].reduce((sum, row) => sum + rowHeight(row, columnsOf(table)), 0) + 0.12;
const PICTURE_GAP = 0.14;
const heightOf = (item: Item) => item.kind === 'para' ? paraHeight(item) : item.kind === 'picture' ? item.height + PICTURE_GAP : tableHeight(item);

/** Splits runs into pieces of at most maxChars characters, at a sentence end where one is near, else at a space. */
export function splitInlines(inlines: Inline[], maxChars: number): Inline[][] {
  const pieces: Inline[][] = [];
  let current: Inline[] = [], used = 0;
  const queue = inlines.map(part => ({ ...part }));
  while (queue.length) {
    const part = queue.shift()!;
    const room = maxChars - used;
    if (part.text.length <= room) { current.push(part); used += part.text.length; continue; }
    const window = part.text.slice(0, room);
    let cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! ')) + 1;
    if (cut < room * 0.5) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = used ? 0 : room; // a word longer than a whole piece is the only break inside a word
    if (cut > 0) current.push({ ...part, text: part.text.slice(0, cut).trimEnd() });
    pieces.push(current.filter(item => item.text));
    current = []; used = 0;
    queue.unshift({ ...part, text: part.text.slice(cut).trimStart() });
  }
  if (current.some(item => item.text)) pieces.push(current.filter(item => item.text));
  return pieces.filter(piece => piece.length);
}

/** One item made to fit a body of maxHeight inches: a paragraph by sentences, a table by rows with its header again. */
function fit(item: Item, maxHeight: number): Item[] {
  if (heightOf(item) <= maxHeight) return [item];
  if (item.kind === 'picture') return [{ ...item, height: maxHeight - PICTURE_GAP }];
  if (item.kind === 'para') {
    const style = STYLE[item.style];
    const lines = Math.max(1, Math.floor((maxHeight - (style.after + (style.before || 0)) / 72) / lineHeight(style.pt)));
    return splitInlines(item.inlines, lines * perLine(style.pt, WIDTH_IN - style.indent)).map((inlines, index) => ({ ...item, inlines, continued: item.continued || index > 0 }));
  }
  const columns = columnsOf(item), parts: Table[] = [];
  let rows: Inline[][][] = [], used = rowHeight(item.header, columns) + 0.12;
  for (const row of item.rows) {
    const height = rowHeight(row, columns);
    if (rows.length && used + height > maxHeight) { parts.push({ ...item, rows }); rows = []; used = rowHeight(item.header, columns) + 0.12; }
    rows.push(row); used += height;
  }
  if (rows.length) parts.push({ ...item, rows });
  return parts;
}

const titleLines = (text: string, pt: number) => lineCount(text, perLine(pt, WIDTH_IN));
const TITLE_PT = 28;
const bodyTop = (slide: { kicker?: string; title: string }) => 0.45 + (slide.kicker ? 0.32 : 0) + titleLines(slide.title, TITLE_PT) * lineHeight(TITLE_PT) + 0.42;

/** Markdown into titled sections, then sections into slides that fit. */
function layout(title: string, markdown: string, pictures: ReadonlyMap<string, FilePicture> = new Map()): Slide[] {
  const sections: Array<{ kicker?: string; title: string; items: Item[] }> = [];
  let kicker: string | undefined;
  let section: { kicker?: string; title: string; items: Item[] } | null = null;
  const open = (name: string) => { section = { kicker, title: name, items: [] }; sections.push(section); };
  const add = (item: Item) => { if (!section) open('Overview'); section!.items.push(item); };
  const blocks = markdownBlocks(markdown);
  blocks.forEach((block, index) => {
    if (block.kind === 'heading' && block.level <= 2) {
      const name = inlineText(block.inlines).trim();
      if (block.level === 1) {
        kicker = undefined;
        // A report's own first heading is usually its title, which the title slide already shows.
        if (index === 0 && name.toLowerCase() === title.trim().toLowerCase()) return;
        const next = blocks[index + 1];
        if (next?.kind === 'heading' && next.level === 2) { kicker = name; return; }
      }
      open(name || 'Section');
      return;
    }
    if (block.kind === 'heading') add({ kind: 'para', style: 'subhead', inlines: block.inlines });
    else if (block.kind === 'paragraph') add({ kind: 'para', style: 'text', inlines: block.inlines });
    else if (block.kind === 'quote') add({ kind: 'para', style: 'quote', inlines: block.inlines });
    else if (block.kind === 'list') block.items.forEach((inlines, offset) => add({ kind: 'para', style: block.ordered ? 'number' : 'bullet', inlines, label: block.ordered ? `${block.start + offset}.` : undefined }));
    else if (block.kind === 'table') add({ kind: 'table', header: block.header, rows: block.rows });
    else if (block.kind === 'picture') { const picture = pictures.get(block.id); if (picture) add({ kind: 'picture', picture, alt: block.alt, height: WIDTH_IN * picture.height / picture.width }); }
  });
  const slides: Slide[] = [];
  for (const part of sections as Array<{ kicker?: string; title: string; items: Item[] }>) {
    if (!part.items.length) continue;
    const longest = { kicker: part.kicker, title: `${part.title} (continued)` };
    const room = BODY_BOTTOM_IN - bodyTop(longest);
    let current: Item[] = [], used = 0, first = true;
    const push = () => { slides.push({ kicker: part.kicker, title: first ? part.title : `${part.title} (continued)`, items: current }); current = []; used = 0; first = false; };
    for (const item of part.items) for (const piece of fit(item, room)) {
      const height = heightOf(piece);
      if (current.length && used + height > room) push();
      current.push(piece); used += height;
    }
    if (current.length) push();
  }
  return slides;
}

function slideWriter() {
  const links: string[] = [], pictures: FilePicture[] = [];
  let shapeId = 2;
  const nextId = () => shapeId++;
  const run = (part: Inline, pt: number, color: string, bold?: boolean, italic?: boolean) => {
    let rel = '';
    if (part.href) { links.push(part.href); rel = `<a:hlinkClick r:id="rIdLink${links.length}"/>`; }
    const attrs = `lang="en-GB" sz="${part.code ? Math.round(pt * 0.9) * 100 : pt * 100}"${part.bold || bold ? ' b="1"' : ''}${part.italic || italic ? ' i="1"' : ''}${part.href ? ' u="sng"' : ''} dirty="0"`;
    return `<a:r><a:rPr ${attrs}><a:solidFill><a:srgbClr val="${part.href ? LINK : color}"/></a:solidFill>${part.code ? '<a:latin typeface="Menlo"/><a:cs typeface="Menlo"/>' : '<a:latin typeface="Arial"/><a:cs typeface="Arial"/>'}${rel}</a:rPr><a:t>${xmlText(part.text)}</a:t></a:r>`;
  };
  const paragraph = (inlines: Inline[], options: { pt: number; color: string; bold?: boolean; italic?: boolean; after?: number; before?: number; indent?: number; hang?: boolean; bullet?: 'dot' | 'none'; label?: string; align?: 'l' | 'r' }) => {
    const indent = Math.round((options.indent || 0) * IN);
    const marks = options.bullet === 'dot' ? `<a:buClr><a:srgbClr val="${MUTED}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>` : '<a:buNone/>';
    const label = options.label ? run({ text: `${options.label}\t` }, options.pt, MUTED) : '';
    // A list item hangs (its mark at the margin, its text at the indent); a quote is indented as a whole.
    return `<a:p><a:pPr marL="${indent}" indent="${options.hang && indent ? -indent : 0}"${options.align === 'r' ? ' algn="r"' : ''}><a:lnSpc><a:spcPct val="100000"/></a:lnSpc>${options.before ? `<a:spcBef><a:spcPts val="${options.before * 100}"/></a:spcBef>` : ''}<a:spcAft><a:spcPts val="${(options.after || 0) * 100}"/></a:spcAft>${marks}</a:pPr>${label}${inlines.map(part => run(part, options.pt, options.color, options.bold, options.italic)).join('')}<a:endParaRPr lang="en-GB" sz="${options.pt * 100}" dirty="0"/></a:p>`;
  };
  const box = (name: string, x: number, y: number, w: number, h: number, body: string, anchor: 't' | 'b' | 'ctr' = 't') => `<p:sp><p:nvSpPr><p:cNvPr id="${nextId()}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(w)}" cy="${Math.round(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;
  const bar = (x: number, y: number, w: number, h: number) => `<p:sp><p:nvSpPr><p:cNvPr id="${nextId()}" name="Accent"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(w)}" cy="${Math.round(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${ACCENT}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
  const table = (item: Table, y: number) => {
    const columns = columnsOf(item), width = Math.round(WIDTH_IN * IN / columns);
    const line = (side: string) => `<a:${side} w="6350"><a:solidFill><a:srgbClr val="${RULE}"/></a:solidFill></a:${side}>`;
    const cell = (inlines: Inline[], header: boolean) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paragraph(inlines, { pt: TABLE_PT, color: header ? NAVY : INK, bold: header })}</a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720">${line('lnL')}${line('lnR')}${line('lnT')}${line('lnB')}${header ? `<a:solidFill><a:srgbClr val="${HEADER_FILL}"/></a:solidFill>` : '<a:noFill/>'}</a:tcPr></a:tc>`;
    const row = (values: Inline[][], header: boolean) => `<a:tr h="${Math.round(rowHeight(values, columns) * IN)}">${Array.from({ length: columns }, (_, index) => cell(values[index] || [], header)).join('')}</a:tr>`;
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${nextId()}" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(LEFT_IN * IN)}" y="${Math.round(y * IN)}"/><a:ext cx="${width * columns}" cy="${Math.round(tableHeight(item) * IN)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${Array.from({ length: columns }, () => `<a:gridCol w="${width}"/>`).join('')}</a:tblGrid>${row(item.header, true)}${item.rows.map(values => row(values, false)).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  };
  const item = (entry: Para) => {
    const style = STYLE[entry.style];
    const bullet = entry.style === 'bullet' && !entry.continued ? 'dot' : 'none';
    return paragraph(entry.inlines, { pt: style.pt, color: style.color, bold: style.bold, italic: style.italic, after: style.after, before: style.before, indent: style.indent, hang: style.hang, bullet, label: entry.continued ? undefined : entry.label });
  };
  const picture = (entry: Picture, y: number) => {
    pictures.push(entry.picture);
    const height = entry.height, width = height * entry.picture.width / entry.picture.height, name = xmlText(entry.alt || 'Picture');
    return `<p:pic><p:nvPicPr><p:cNvPr id="${nextId()}" name="${name}" descr="${name}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdPicture${pictures.length}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round((LEFT_IN + (WIDTH_IN - width) / 2) * IN)}" y="${Math.round(y * IN)}"/><a:ext cx="${Math.round(width * IN)}" cy="${Math.round(height * IN)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  };
  return { links, pictures, paragraph, box, bar, table, picture, item };
}

const slideXml = (shapes: string) => `${HEAD}<p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
const slideRels = (links: string[], pictures: readonly number[] = []) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>${links.map((href, index) => `<Relationship Id="rIdLink${index + 1}" Type="${REL}/hyperlink" Target="${xmlText(href)}" TargetMode="External"/>`).join('')}${pictures.map((number, index) => `<Relationship Id="rIdPicture${index + 1}" Type="${REL}/image" Target="../media/picture${number}.png"/>`).join('')}</Relationships>`;

function titleSlide(title: string, subtitle: string | undefined, created: Date) {
  const write = slideWriter();
  const pt = titleLines(title, 36) > 4 ? 28 : 36;
  const height = titleLines(title, pt) * lineHeight(pt);
  const top = Math.max(0.9, 3.1 - height / 2);
  const date = created.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const shapes = [
    write.bar(LEFT_IN * IN, (top - 0.32) * IN, 0.9 * IN, 0.05 * IN),
    write.box('Title', LEFT_IN * IN, top * IN, WIDTH_IN * IN, height * IN, write.paragraph([{ text: title }], { pt, color: NAVY, bold: true })),
    subtitle ? write.box('Subtitle', LEFT_IN * IN, (top + height + 0.25) * IN, WIDTH_IN * IN, (lineCount(subtitle, perLine(18, WIDTH_IN)) * lineHeight(18)) * IN, write.paragraph([{ text: subtitle }], { pt: 18, color: MUTED })) : '',
    write.box('Prepared', LEFT_IN * IN, 6.5 * IN, WIDTH_IN * IN, 0.3 * IN, write.paragraph([{ text: `Prepared ${date} with God's Eye` }], { pt: 12, color: MUTED }), 'b'),
  ];
  return { xml: slideXml(shapes.join('')), links: write.links, pictures: write.pictures };
}

function contentSlide(slide: Slide, deckTitle: string, page: number) {
  const write = slideWriter();
  let y = 0.45;
  const shapes: string[] = [];
  if (slide.kicker) { shapes.push(write.box('Section', LEFT_IN * IN, y * IN, WIDTH_IN * IN, 0.28 * IN, write.paragraph([{ text: slide.kicker }], { pt: 13, color: ACCENT, bold: true }))); y += 0.32; }
  const height = titleLines(slide.title, TITLE_PT) * lineHeight(TITLE_PT);
  shapes.push(write.box('Title', LEFT_IN * IN, y * IN, WIDTH_IN * IN, height * IN, write.paragraph([{ text: slide.title }], { pt: TITLE_PT, color: NAVY, bold: true }), 'b'));
  y += height + 0.14;
  shapes.push(write.bar(LEFT_IN * IN, y * IN, 0.6 * IN, 0.04 * IN));
  y += 0.28;
  // Consecutive paragraphs share one text box; a table sits between boxes at its own height.
  let run: Para[] = [];
  const flush = () => {
    if (!run.length) return;
    const total = run.reduce((sum, entry) => sum + paraHeight(entry), 0);
    shapes.push(write.box('Text', LEFT_IN * IN, y * IN, WIDTH_IN * IN, total * IN, run.map(write.item).join('')));
    y += total; run = [];
  };
  for (const entry of slide.items) {
    if (entry.kind === 'para') { run.push(entry); continue; }
    flush();
    shapes.push(entry.kind === 'picture' ? write.picture(entry, y) : write.table(entry, y));
    y += heightOf(entry);
  }
  flush();
  const footer = deckTitle.length <= 90 ? deckTitle : '';
  if (footer) shapes.push(write.box('Footer', LEFT_IN * IN, 6.95 * IN, (WIDTH_IN - 1) * IN, 0.28 * IN, write.paragraph([{ text: footer }], { pt: 11, color: MUTED })));
  shapes.push(write.box('Page', (LEFT_IN + WIDTH_IN - 1) * IN, 6.95 * IN, 1 * IN, 0.28 * IN, write.paragraph([{ text: String(page) }], { pt: 11, color: MUTED, align: 'r' })));
  return { xml: slideXml(shapes.join('')), links: write.links, pictures: write.pictures };
}

const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="God's Eye"><a:themeElements><a:clrScheme name="God's Eye"><a:dk1><a:srgbClr val="${INK}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="${NAVY}"/></a:dk2><a:lt2><a:srgbClr val="EEF2F6"/></a:lt2><a:accent1><a:srgbClr val="${ACCENT}"/></a:accent1><a:accent2><a:srgbClr val="1F8FB3"/></a:accent2><a:accent3><a:srgbClr val="C8873A"/></a:accent3><a:accent4><a:srgbClr val="${MUTED}"/></a:accent4><a:accent5><a:srgbClr val="7A9CC0"/></a:accent5><a:accent6><a:srgbClr val="3E7D5A"/></a:accent6><a:hlink><a:srgbClr val="${LINK}"/></a:hlink><a:folHlink><a:srgbClr val="5B4B8A"/></a:folHlink></a:clrScheme><a:fontScheme name="God's Eye"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="God's Eye"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const MASTER = `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
const LAYOUT = `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

export function markdownPptxBytes(title: string, markdown: string, options: DeckOptions = {}): ArrayBuffer {
  const created = options.created || new Date();
  const slides = layout(title, markdown, options.pictures);
  if (options.references?.length) {
    const items: Item[] = options.references.map((reference, index) => ({ kind: 'para', style: 'reference', label: `[${index + 1}]`, inlines: [reference.url ? { text: reference.label, href: reference.url } : { text: reference.label }, ...(reference.note ? [{ text: ` · ${reference.note}`, italic: true }] : [])] }));
    const room = BODY_BOTTOM_IN - bodyTop({ title: 'Sources (continued)' });
    let current: Item[] = [], used = 0;
    for (const item of items.flatMap(entry => fit(entry, room))) {
      const height = heightOf(item);
      if (current.length && used + height > room) { slides.push({ title: slides.some(slide => slide.title === 'Sources') ? 'Sources (continued)' : 'Sources', items: current }); current = []; used = 0; }
      current.push(item); used += height;
    }
    if (current.length) slides.push({ title: slides.some(slide => slide.title === 'Sources') ? 'Sources (continued)' : 'Sources', items: current });
  }
  const media: FilePicture[] = [], numberOf = (picture: FilePicture) => { if (!media.includes(picture)) media.push(picture); return media.indexOf(picture) + 1; };
  const rendered = [titleSlide(title, options.subtitle, created), ...slides.map((slide, index) => contentSlide(slide, title, index + 2))];
  const stamp = created.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const files: Array<readonly [string, string | Uint8Array]> = [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>${rendered.map((_, index) => `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`],
    ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(title)}</dc:title><dc:creator>God's Eye</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`],
    ['docProps/app.xml', `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>God's Eye</Application><Slides>${rendered.length}</Slides></Properties>`],
    ['ppt/presentation.xml', `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${rendered.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800"><a:latin typeface="Arial"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>`],
    ['ppt/_rels/presentation.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>${rendered.map((_, index) => `<Relationship Id="rId${index + 2}" Type="${REL}/slide" Target="slides/slide${index + 1}.xml"/>`).join('')}<Relationship Id="rIdTheme" Type="${REL}/theme" Target="theme/theme1.xml"/><Relationship Id="rIdProps" Type="${REL}/presProps" Target="presProps.xml"/><Relationship Id="rIdTables" Type="${REL}/tableStyles" Target="tableStyles.xml"/></Relationships>`],
    ['ppt/presProps.xml', `${HEAD}<p:presentationPr ${NS}/>`],
    ['ppt/tableStyles.xml', `${HEAD}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`],
    ['ppt/theme/theme1.xml', THEME],
    ['ppt/slideMasters/slideMaster1.xml', MASTER],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/theme" Target="../theme/theme1.xml"/></Relationships>`],
    ['ppt/slideLayouts/slideLayout1.xml', LAYOUT],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`],
    ...rendered.flatMap((slide, index) => [[`ppt/slides/slide${index + 1}.xml`, slide.xml], [`ppt/slides/_rels/slide${index + 1}.xml.rels`, slideRels(slide.links, slide.pictures.map(numberOf))]] as const),
    ...media.map((picture, index) => [`ppt/media/picture${index + 1}.png`, picture.bytes] as const),
  ];
  return storedZip(files);
}

export async function markdownPptx(title: string, markdown: string, options: DeckOptions = {}): Promise<Blob> {
  return new Blob([markdownPptxBytes(title, markdown, options)], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
}
