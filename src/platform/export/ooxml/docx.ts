import { storedZip } from '../../../shared/storedZip';
import { markdownBlocks, xmlText, type Block, type FilePicture, type Inline } from './markdownBlocks';

/** A Word document from Markdown (7 Dec 2026): the title, the text with its headings, lists, quotes, tables and links,
 * and an optional numbered reference list with each source's check result. Hand-written Office Open XML in a stored
 * ZIP: no package, nothing sent anywhere. Word, Pages, LibreOffice and Google Docs open it. */
export type DocReference = { label: string; url?: string; note?: string };
export type DocOptions = { subtitle?: string; references?: DocReference[]; created?: Date; pictures?: ReadonlyMap<string, FilePicture> };

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const DRAW = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
// The widest and tallest picture on a page, in EMU (914,400 to the inch).
const PICTURE_W = 5_860_000, PICTURE_H = 7_700_000;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
// Borders and a fixed full width on the table itself as well as in its style: some readers (Quick Look, older converters)
// ignore table styles and shrink an automatic table to its content.
const TABLE_BORDERS = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/>`).join('')}</w:tblBorders>`;

function writer(pictures: ReadonlyMap<string, FilePicture> = new Map()) {
  const links: string[] = [], used: FilePicture[] = [];
  let numbering = 2; // 1 = bullets; each numbered list gets its own instance so it starts again at its own number.
  const numbered: Array<{ id: number; start: number }> = [];
  const run = (part: Inline) => {
    const props = `${part.bold ? '<w:b/>' : ''}${part.italic ? '<w:i/>' : ''}${part.code ? '<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo" w:cs="Menlo"/><w:sz w:val="19"/>' : ''}${part.href ? '<w:rStyle w:val="Hyperlink"/>' : ''}`;
    const body = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlText(part.text)}</w:t></w:r>`;
    if (!part.href) return body;
    links.push(part.href);
    return `<w:hyperlink r:id="rLink${links.length}" w:history="1">${body}</w:hyperlink>`;
  };
  const runs = (inlines: Inline[]) => inlines.map(run).join('');
  const paragraph = (inlines: Inline[], style?: string, extra = '') => `<w:p>${style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>` : ''}${runs(inlines)}</w:p>`;
  const block = (item: Block): string => {
    if (item.kind === 'heading') return paragraph(item.inlines, `Heading${item.level}`);
    if (item.kind === 'paragraph') return paragraph(item.inlines);
    if (item.kind === 'quote') return paragraph(item.inlines, 'Quote');
    if (item.kind === 'picture') {
      const picture = pictures.get(item.id); if (!picture) return '';
      used.push(picture);
      const share = Math.min(PICTURE_W / picture.width, PICTURE_H / picture.height), cx = Math.round(picture.width * share), cy = Math.round(picture.height * share), id = used.length, name = xmlText(item.alt || `Picture ${id}`);
      return `<w:p><w:r><w:drawing><wp:inline ${DRAW} distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${name}" descr="${name}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rPicture${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
    }
    if (item.kind === 'rule') return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="A6B4C2"/></w:pBdr></w:pPr></w:p>';
    if (item.kind === 'list') {
      let id = 1;
      if (item.ordered) { id = numbering++; numbered.push({ id, start: item.start }); }
      return item.items.map(inlines => paragraph(inlines, 'ListParagraph', `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`)).join('');
    }
    const columns = Math.max(item.header.length, ...item.rows.map(row => row.length), 1);
    const width = Math.floor(9000 / columns);
    const cell = (inlines: Inline[], header: boolean) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:color="auto" w:fill="E8EEF4"/>' : ''}</w:tcPr>${paragraph(header ? inlines.map(part => ({ ...part, bold: true })) : inlines, 'TableText')}</w:tc>`;
    const row = (values: Inline[][], header: boolean) => `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${Array.from({ length: columns }, (_, index) => cell(values[index] || [], header)).join('')}</w:tr>`;
    return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${width * columns}" w:type="dxa"/>${TABLE_BORDERS}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${row(item.header, true)}${item.rows.map(values => row(values, false)).join('')}</w:tbl><w:p/>`;
  };
  return { block, paragraph, links, numbered, used };
}

const STYLES = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:color w:val="10263D"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="5B6B7B"/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="10263D"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="260" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="1C3D5E"/><w:sz w:val="27"/><w:szCs w:val="27"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:color w:val="1C3D5E"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="60"/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:i/><w:color w:val="1C3D5E"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="567"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="9FB4C8"/></w:pBdr></w:pPr><w:rPr><w:i/><w:color w:val="3B4B5B"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Reference"><w:name w:val="Reference"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/><w:ind w:left="567" w:hanging="567"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:rPr><w:color w:val="1F5F99"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/><w:left w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/><w:right w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="B8C4D0"/></w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

const level = (format: 'bullet' | 'decimal') => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${format === 'bullet' ? '•' : '%1.'}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>`;
const numberingXml = (numbered: Array<{ id: number; start: number }>) => `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>${level('bullet')}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/>${level('decimal')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${numbered.map(item => `<w:num w:numId="${item.id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${item.start}"/></w:lvlOverride></w:num>`).join('')}</w:numbering>`;

export function markdownDocxBytes(title: string, markdown: string, options: DocOptions = {}): ArrayBuffer {
  const write = writer(options.pictures);
  const body: string[] = [write.paragraph([{ text: title }], 'Title')];
  if (options.subtitle) body.push(write.paragraph([{ text: options.subtitle }], 'Subtitle'));
  for (const item of markdownBlocks(markdown)) body.push(write.block(item));
  if (options.references?.length) {
    body.push(write.paragraph([{ text: 'Sources' }], 'Heading1'));
    options.references.forEach((reference, index) => {
      const parts: Inline[] = [{ text: `[${index + 1}]\t` }, reference.url ? { text: reference.label, href: reference.url } : { text: reference.label }];
      if (reference.note) parts.push({ text: ` · ${reference.note}`, italic: true });
      body.push(write.paragraph(parts, 'Reference'));
    });
  }
  const created = (options.created || new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const document = `${HEAD}<w:document ${W}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const rels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${write.links.map((href, index) => `<Relationship Id="rLink${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlText(href)}" TargetMode="External"/>`).join('')}${write.used.map((_, index) => `<Relationship Id="rPicture${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/picture${index + 1}.png"/>`).join('')}</Relationships>`;
  return storedZip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${write.used.length ? '<Default Extension="png" ContentType="image/png"/>' : ''}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`],
    ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(title)}</dc:title><dc:creator>God's Eye</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${created}</dcterms:modified></cp:coreProperties>`],
    ['docProps/app.xml', `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>God's Eye</Application></Properties>`],
    ['word/_rels/document.xml.rels', rels],
    ['word/document.xml', document],
    ['word/styles.xml', STYLES],
    ['word/numbering.xml', numberingXml(write.numbered)],
    ...write.used.map((picture, index) => [`word/media/picture${index + 1}.png`, picture.bytes] as const),
  ]);
}

export async function markdownDocx(title: string, markdown: string, options: DocOptions = {}): Promise<Blob> {
  return new Blob([markdownDocxBytes(title, markdown, options)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
