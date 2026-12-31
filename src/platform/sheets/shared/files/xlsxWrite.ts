import { fileFormula, FUTURE_FUNCTIONS } from '../formula/print';
import { tableAt } from '../sheetTables';
import { isError, type Scalar } from '../formula/values';
import {
  cellAddress, parseAddress, parseArea, sheetDocumentWorkbook, storedToScalar,
  type CellStyle, type FidelityNote, type RuleStyle, type SheetCell, type SheetData, type SheetDocument, type SheetLine,
} from '../sheetDocument';
import type { Workbook } from '../workbook';
import { xmlEscapeAttr, xmlEscapeText } from '../xml';
import { BUILT_IN_FORMATS, builtInFormatId, encodeXString, NS, REGIONAL_FORMATS } from './spreadsheetMl';
import { xlsxFilterColumnXml } from './filterRules';
import { xlsxRulesXml } from './validationRules';
import { dxfBody, xlsxFormatRulesXml } from './formatRuleFiles';

/** Our own writer of SpreadsheetML workbooks (.xlsx; ECMA-376 Part 1), F-407 C1b. Every value, formula, style, size,
 * merge, frozen pane, filter area, link, table and defined name of our Sheet document is written so the office suites
 * open it as they would their own file: formulas in the file form (with the prefixes newer functions need), each with
 * the result computed here, and formulas that spill (or that older apps would compute differently) written as dynamic
 * array formulas. The document's ID goes in the file's custom properties so a file that comes back is recognised. */

export type XlsxWriteOptions = { workbook?: Workbook; now?: Date };
export type XlsxWriteResult = { parts: Array<[string, string]>; fidelity: FidelityNote[] };

export const XLSX_CONTENT_TYPES = () => CONTENT;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const XDA = 'http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray';
const DYNAMIC_ARRAY_EXT = '{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}';
const CONTENT = {
  workbook: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  worksheet: 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
  styles: 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml',
  sharedStrings: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml',
  metadata: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml',
  table: 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml',
  app: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
  custom: 'application/vnd.openxmlformats-officedocument.custom-properties+xml',
  comments: 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml',
  vml: 'application/vnd.openxmlformats-officedocument.vmlDrawing',
};

/** Adds _xlfn. to newer functions in a formula this engine cannot read (it is written back as the file had it). */
export function prefixUnreadFormula(text: string): string {
  return text.split('"').map((part, index) => (index % 2 ? part : part.replace(/(^|[^A-Za-z0-9_.])([A-Za-z][A-Za-z0-9.]*)\s*\(/g, (whole, before: string, name: string) => {
    const upper = name.toUpperCase();
    return FUTURE_FUNCTIONS.has(upper) ? `${before}_xlfn.${upper === 'FILTER' || upper === 'SORT' ? '_xlws.' : ''}${name}(` : whole;
  }))).join('"');
}

class Strings {
  private readonly index = new Map<string, number>();
  readonly list: string[] = [];
  readonly inline?: boolean;
  count = 0;
  of(text: string): number {
    this.count++;
    let at = this.index.get(text);
    if (at === undefined) { at = this.list.length; this.list.push(text); this.index.set(text, at); }
    return at;
  }
}

/** The file's number formats: built-in ones by their numbers, others numbered from 164 (cells and rules share them). */
class NumberFormats {
  readonly custom = new Map<string, number>();
  ofCode(code: string): number {
    if (code === 'General') return 0;
    const builtIn = builtInFormatId(code);
    if (builtIn !== undefined) return builtIn;
    let id = this.custom.get(code);
    if (id === undefined) { id = 164 + this.custom.size; this.custom.set(code, id); }
    return id;
  }
  ofStyle(style: CellStyle): number {
    if (!style.numFmt || style.numFmt === 'General') return 0;
    if (style.numFmtId !== undefined && style.numFmtId < 164 && REGIONAL_FORMATS.has(style.numFmtId) && BUILT_IN_FORMATS[style.numFmtId] === style.numFmt) return style.numFmtId;
    return this.ofCode(style.numFmt);
  }
}

/** The looks format rules lay over cells (differential formats), each written once. */
class RuleLooks {
  readonly list: string[] = [];
  private readonly known = new Map<string, number>();
  constructor(private readonly formats: NumberFormats) {}
  body(style: RuleStyle): string { return dxfBody(style, code => this.formats.ofCode(code)); }
  id(style: RuleStyle): number {
    const xml = this.body(style);
    let id = this.known.get(xml);
    if (id === undefined) { id = this.list.length; this.list.push(xml); this.known.set(xml, id); }
    return id;
  }
}

function stylesPart(doc: SheetDocument, numberFormats: NumberFormats, looks: RuleLooks): string {
  const font = doc.font ?? { name: 'Calibri', size: 11 };
  const formatId = (style: CellStyle): number => numberFormats.ofStyle(style);
  const fontKeys = new Map<string, number>(), fonts: string[] = [];
  const fontId = (style: CellStyle) => {
    const own = style.font ?? {};
    const xml = `<font>${own.bold ? '<b/>' : ''}${own.italic ? '<i/>' : ''}${own.strike ? '<strike/>' : ''}${own.underline ? (own.underline === 'double' ? '<u val="double"/>' : '<u/>') : ''}<sz val="${own.size ?? font.size}"/>${own.color ? `<color rgb="FF${own.color.slice(1).toUpperCase()}"/>` : '<color theme="1"/>'}<name val="${xmlEscapeAttr(own.name ?? font.name)}"/><family val="2"/></font>`;
    let id = fontKeys.get(xml);
    if (id === undefined) { id = fonts.length; fonts.push(xml); fontKeys.set(xml, id); }
    return id;
  };
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const fillKeys = new Map<string, number>();
  const fillId = (style: CellStyle) => {
    if (!style.fill) return 0;
    const xml = `<fill><patternFill patternType="solid"><fgColor rgb="FF${style.fill.color.slice(1).toUpperCase()}"/><bgColor indexed="64"/></patternFill></fill>`;
    let id = fillKeys.get(xml);
    if (id === undefined) { id = fills.length; fills.push(xml); fillKeys.set(xml, id); }
    return id;
  };
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const borderKeys = new Map<string, number>();
  const borderId = (style: CellStyle) => {
    if (!style.border) return 0;
    const side = (name: 'left' | 'right' | 'top' | 'bottom') => {
      const line = style.border?.[name];
      return line ? `<${name} style="${xmlEscapeAttr(line.style)}">${line.color ? `<color rgb="FF${line.color.slice(1).toUpperCase()}"/>` : '<color indexed="64"/>'}</${name}>` : `<${name}/>`;
    };
    const xml = `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`;
    let id = borderKeys.get(xml);
    if (id === undefined) { id = borders.length; borders.push(xml); borderKeys.set(xml, id); }
    return id;
  };
  fontId({});
  // One cell format per document style, in the same order, so a cell's style number is its format number.
  const xfs = doc.styles.map(style => {
    const numFmtId = formatId(style), font = fontId(style), fill = fillId(style), border = borderId(style);
    const align = style.align;
    const alignment = align ? `<alignment${align.horizontal ? ` horizontal="${xmlEscapeAttr(align.horizontal)}"` : ''}${align.vertical ? ` vertical="${xmlEscapeAttr(align.vertical)}"` : ''}${align.wrap ? ' wrapText="1"' : ''}${align.indent ? ` indent="${align.indent}"` : ''}${align.rotation ? ` textRotation="${align.rotation}"` : ''}${align.shrink ? ' shrinkToFit="1"' : ''}/>` : '';
    return `<xf numFmtId="${numFmtId}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${alignment ? ' applyAlignment="1">' + alignment + '</xf>' : '/>'}`;
  });
  const formats = numberFormats.custom;
  const numFmts = [...formats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${xmlEscapeAttr(code)}"/>`).join('');
  const dxfs = looks.list.length ? `<dxfs count="${looks.list.length}">${looks.list.map(body => `<dxf>${body}</dxf>`).join('')}</dxfs>` : '<dxfs count="0"/>';
  return `${HEAD}<styleSheet xmlns="${NS.main}">${formats.size ? `<numFmts count="${formats.size}">${numFmts}</numFmts>` : ''}<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${dxfs}<tableStyles count="0"/></styleSheet>`;
}

type SheetCount = {
  dynamic(): void; unread(): void; foreign(): void; tableId(): number; droppedTable(): void; filterLost(what: string): void; rules(count: number): void; rulesLost(what: string): void;
  looks: RuleLooks; formatRules(count: number, valueTests: number): void; formatRulesLeft(what: string): void;
};
type SheetOut = { xml: string; rels: Array<{ id: string; type: string; target: string; external?: boolean }>; tables: Array<{ path: string; xml: string }>; notes?: { comments: string; vml: string; count: number } };

/** Writes a document as the parts of an .xlsx package (zip them to make the file). */
export function writeXlsx(doc: SheetDocument, options: XlsxWriteOptions = {}): XlsxWriteResult {
  const workbook = options.workbook ?? sheetDocumentWorkbook(doc);
  const strings = new Strings();
  const notes: FidelityNote[] = [];
  const note = (part: string, status: FidelityNote['status'], detail: string, count: number) => { if (count) notes.push({ part, status, detail, count }); };
  let dynamicCount = 0, unreadCount = 0, foreignCount = 0, tableId = 0, droppedTables = 0, filterLostCount = 0, noteCount = 0, ruleCount = 0, rulesLostCount = 0;
  let formatRuleCount = 0, valueTestCount = 0, formatLeftCount = 0;
  const filterLost = new Set<string>(), rulesLost = new Set<string>(), formatLeft = new Set<string>();
  const numberFormats = new NumberFormats();
  const looks = new RuleLooks(numberFormats);
  const sheetsOut: SheetOut[] = doc.sheets.map((sheet, sheetIndex) => {
    const out = writeSheet(doc, sheet, sheetIndex, workbook, strings, {
      dynamic: () => dynamicCount++,
      unread: () => unreadCount++,
      foreign: () => foreignCount++,
      tableId: () => ++tableId,
      droppedTable: () => droppedTables++,
      filterLost: (what: string) => { filterLost.add(what); filterLostCount++; },
      rules: (count: number) => { ruleCount += count; },
      rulesLost: (what: string) => { rulesLost.add(what); rulesLostCount++; },
      looks,
      formatRules: (count: number, valueTests: number) => { formatRuleCount += count; valueTestCount += valueTests; },
      formatRulesLeft: (what: string) => { formatLeft.add(what); formatLeftCount++; },
    });
    return out;
  });
  note('Dynamic array formulas', 'kept', 'Formulas that spill, or that older apps would compute differently, are written as dynamic array formulas.', dynamicCount);
  note('Formulas not read here', 'read-only', 'Formulas this app could not read are written back as the file had them, with the values saved before.', unreadCount);
  note('Formulas from another format', 'not-kept', 'Formulas an OpenDocument file wrote in a form not read here are written as their saved values.', foreignCount);
  note('Tables', 'not-kept', 'Tables whose header cells do not match their column names are written as plain cells.', droppedTables);
  note('Filter rules', 'not-kept', `Some filter tests are not written (${[...filterLost].join('; ')}); this format cannot hold them. The rows they hide stay hidden.`, filterLostCount);
  note('Data validation', 'kept', 'Lists to choose from and rules for what cells take are written as the format’s data validation, with their help and error messages.', ruleCount);
  note('Data validation limits', 'not-kept', `Some rules do not fit this format: ${[...rulesLost].join('; ')}.`, rulesLostCount);
  note('Column meanings', 'not-kept', 'What table columns mean to the other features (a number, a time, a place, a thing) stays in this app; this format has no place for it. The sheet opened again from Memory keeps it.', meaningCount(doc));

  const now = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const parts: Array<[string, string]> = [];
  const overrides: string[] = [
    `<Override PartName="/xl/workbook.xml" ContentType="${CONTENT.workbook}"/>`,
    `<Override PartName="/xl/styles.xml" ContentType="${CONTENT.styles}"/>`,
    `<Override PartName="/xl/sharedStrings.xml" ContentType="${CONTENT.sharedStrings}"/>`,
    `<Override PartName="/docProps/core.xml" ContentType="${CONTENT.core}"/>`,
    `<Override PartName="/docProps/app.xml" ContentType="${CONTENT.app}"/>`,
    `<Override PartName="/docProps/custom.xml" ContentType="${CONTENT.custom}"/>`,
  ];
  const workbookRels: string[] = [];
  sheetsOut.forEach((sheet, index) => {
    const path = `xl/worksheets/sheet${index + 1}.xml`;
    parts.push([path, sheet.xml]);
    overrides.push(`<Override PartName="/${path}" ContentType="${CONTENT.worksheet}"/>`);
    workbookRels.push(`<Relationship Id="rId${index + 1}" Type="${NS.rel}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`);
    if (sheet.rels.length) parts.push([`xl/worksheets/_rels/sheet${index + 1}.xml.rels`, `${HEAD}<Relationships xmlns="${NS.pkg}">${sheet.rels.map(rel => `<Relationship Id="${rel.id}" Type="${rel.type}" Target="${xmlEscapeAttr(rel.target)}"${rel.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`]);
    for (const table of sheet.tables) { parts.push([table.path, table.xml]); overrides.push(`<Override PartName="/${table.path}" ContentType="${CONTENT.table}"/>`); }
    if (sheet.notes) {
      noteCount += sheet.notes.count;
      parts.push([`xl/comments${index + 1}.xml`, sheet.notes.comments], [`xl/drawings/vmlDrawing${index + 1}.vml`, sheet.notes.vml]);
      overrides.push(`<Override PartName="/xl/comments${index + 1}.xml" ContentType="${CONTENT.comments}"/>`);
    }
  });
  note('Notes', 'kept', 'Notes are written as the format’s notes, with the name of who wrote them when a file gave one.', noteCount);
  note('Conditional formatting', 'kept', 'Rules that colour cells by their values are written as the format’s conditional formatting, in the same order: value, text and date tests, blanks, errors, duplicates, top and bottom, averages and formulas, with colour scales, data bars and icon sets.', formatRuleCount);
  note('Conditional formatting value tests', 'kept', 'The other office apps count an empty cell as 0 in a value test, so a rule such as “less than 5” also marks empty cells there; here an empty cell never passes.', valueTestCount);
  note('Conditional formatting not written', 'not-kept', `Some rules are left out: ${[...formatLeft].join('; ')}.`, formatLeftCount);
  let next = sheetsOut.length + 1;
  workbookRels.push(`<Relationship Id="rId${next++}" Type="${NS.rel}/styles" Target="styles.xml"/>`);
  workbookRels.push(`<Relationship Id="rId${next++}" Type="${NS.rel}/sharedStrings" Target="sharedStrings.xml"/>`);
  if (dynamicCount) {
    workbookRels.push(`<Relationship Id="rId${next++}" Type="${NS.rel}/sheetMetadata" Target="metadata.xml"/>`);
    overrides.push(`<Override PartName="/xl/metadata.xml" ContentType="${CONTENT.metadata}"/>`);
    parts.push(['xl/metadata.xml', `${HEAD}<metadata xmlns="${NS.main}" xmlns:xda="${XDA}"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="${DYNAMIC_ARRAY_EXT}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`]);
  }

  // Defined names, with the hidden filter name each filtered sheet needs.
  const names = [...doc.names];
  doc.sheets.forEach(sheet => {
    if (sheet.filter && !names.some(name => name.name.toLowerCase() === '_xlnm._filterdatabase' && name.sheet === sheet.name)) {
      const area = parseArea(sheet.filter);
      if (area) names.push({ name: '_xlnm._FilterDatabase', formula: `${quoteSheet(sheet.name)}!${absolute(area.top, area.left)}:${absolute(area.bottom, area.right)}`, sheet: sheet.name, hidden: true });
    }
  });
  const definedNames = names.map(name => {
    const local = name.sheet !== undefined ? doc.sheets.findIndex(sheet => sheet.name.toLowerCase() === name.sheet!.toLowerCase()) : -1;
    const formula = fileFormula(name.formula) ?? prefixUnreadFormula(name.formula);
    return `<definedName name="${xmlEscapeAttr(name.name)}"${local >= 0 ? ` localSheetId="${local}"` : ''}${name.hidden ? ' hidden="1"' : ''}>${xmlEscapeText(formula)}</definedName>`;
  }).join('');
  const active = Math.min(Math.max(doc.active ?? 0, 0), doc.sheets.length - 1);
  parts.push(['xl/workbook.xml', `${HEAD}<workbook xmlns="${NS.main}" xmlns:r="${NS.rel}"><workbookPr/><bookViews><workbookView${active ? ` activeTab="${active}"` : ''}/></bookViews><sheets>${doc.sheets.map((sheet, index) => `<sheet name="${xmlEscapeAttr(sheet.name)}" sheetId="${index + 1}"${sheet.state ? ` state="${sheet.state}"` : ''} r:id="rId${index + 1}"/>`).join('')}</sheets>${definedNames ? `<definedNames>${definedNames}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`]);
  parts.push(['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${NS.pkg}">${workbookRels.join('')}</Relationships>`]);
  parts.push(['xl/styles.xml', stylesPart(doc, numberFormats, looks)]);
  parts.push(['xl/sharedStrings.xml', `${HEAD}<sst xmlns="${NS.main}" count="${strings.count}" uniqueCount="${strings.list.length}">${strings.list.map(text => `<si><t${/^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : ''}>${xmlEscapeText(encodeXString(text))}</t></si>`).join('')}</sst>`]);
  parts.push(['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscapeText(doc.title)}</dc:title><dc:creator>God's Eye</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`]);
  parts.push(['docProps/app.xml', `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>God's Eye</Application></Properties>`]);
  parts.push(['docProps/custom.xml', `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="GodsEyeDocumentId"><vt:lpwstr>${xmlEscapeText(doc.id)}</vt:lpwstr></property></Properties>`]);
  parts.unshift(['[Content_Types].xml', `${HEAD}<Types xmlns="${NS.types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${noteCount ? `<Default Extension="vml" ContentType="${CONTENT.vml}"/>` : ''}${overrides.join('')}</Types>`]);
  parts.splice(1, 0, ['_rels/.rels', `${HEAD}<Relationships xmlns="${NS.pkg}"><Relationship Id="rId1" Type="${NS.rel}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${NS.rel}/extended-properties" Target="docProps/app.xml"/><Relationship Id="rId4" Type="${NS.rel}/custom-properties" Target="docProps/custom.xml"/></Relationships>`]);
  notes.push({ part: 'Sheets', status: 'kept', detail: 'Values, formulas with their results, number formats, fonts, fills, borders, alignment, sizes, hidden rows and columns, merged cells, frozen panes, filter areas, links and defined names.', count: doc.sheets.length });
  return { parts, fidelity: notes };
}

/** A cell address with both parts fixed: $A$1. */
const absolute = (row: number, column: number) => { const address = cellAddress(row, column); const split = address.search(/\d/); return `$${address.slice(0, split)}$${address.slice(split)}`; };
export const quoteSheet = (name: string) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

type Out = { row: number; column: number; cell?: SheetCell; spilled?: Scalar };
/** Every cell to write: the document's own, plus the cells spills fill (written with their values, as the suites do);
 * and the area of each formula that fills more than its own cell. */
export function sheetGrid(sheet: SheetData, workbook: Workbook): { byRow: Map<number, Map<number, Out>>; arrays: Map<string, string> } {
  const byRow = new Map<number, Map<number, Out>>();
  const put = (row: number, column: number, item: Partial<Out>) => {
    let line = byRow.get(row);
    if (!line) { line = new Map(); byRow.set(row, line); }
    line.set(column, { ...(line.get(column) ?? { row, column }), ...item });
  };
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const at = parseAddress(address);
    if (at) put(at.row, at.column, { cell });
  }
  const arrays = new Map<string, string>(); // anchor address → ref of its area
  for (const [address, cell] of Object.entries(sheet.cells)) {
    if (cell.f === undefined) continue;
    const at = parseAddress(address)!;
    const spill = workbook.spillArea(sheet.name, at.row, at.column);
    if (spill) {
      arrays.set(address, `${cellAddress(spill.top, spill.left)}:${cellAddress(spill.bottom, spill.right)}`);
      for (let row = spill.top; row <= spill.bottom; row++) for (let column = spill.left; column <= spill.right; column++) {
        if (row === at.row && column === at.column) continue;
        put(row, column, { spilled: workbook.get(sheet.name, row, column).value });
      }
    } else if (!cell.legacy && !workbook.computesAlikeInOlderApps(sheet.name, at.row, at.column)) arrays.set(address, address);
  }
  return { byRow, arrays };
}

function writeSheet(doc: SheetDocument, sheet: SheetData, sheetIndex: number, workbook: Workbook, strings: Strings, count: SheetCount): SheetOut {
  const rels: SheetOut['rels'] = [];
  const tables: SheetOut['tables'] = [];
  const { byRow, arrays } = sheetGrid(sheet, workbook);

  let maxRow = -1, maxColumn = -1, minRow = Infinity, minColumn = Infinity;
  const rowLines = sheet.rows ?? {};
  const rowNumbers = new Set<number>([...byRow.keys(), ...Object.keys(rowLines).map(Number)]);
  const sorted = [...rowNumbers].sort((a, b) => a - b);
  let data = '';
  for (const row of sorted) {
    const line: SheetLine = rowLines[String(row)] ?? {};
    const cells = [...(byRow.get(row)?.values() ?? [])].sort((a, b) => a.column - b.column);
    let rowXml = '';
    for (const item of cells) {
      const xml = cellXml(item, sheet, workbook, strings, arrays, count);
      if (!xml) continue;
      rowXml += xml;
      minRow = Math.min(minRow, row); maxRow = Math.max(maxRow, row);
      minColumn = Math.min(minColumn, item.column); maxColumn = Math.max(maxColumn, item.column);
    }
    const attrs = `${line.size ? ` ht="${line.size}"${line.fit ? '' : ' customHeight="1"'}` : ''}${line.hidden || line.filtered ? ' hidden="1"' : ''}${line.style ? ` s="${line.style}" customFormat="1"` : ''}`;
    if (rowXml || attrs) data += `<row r="${row + 1}"${attrs}>${rowXml}</row>`;
  }
  const dimension = maxRow < 0 ? 'A1' : minRow === maxRow && minColumn === maxColumn ? cellAddress(minRow, minColumn) : `${cellAddress(minRow, minColumn)}:${cellAddress(maxRow, maxColumn)}`;

  // Columns: runs of equal settings.
  let cols = '';
  const columnEntries = Object.entries(sheet.columns ?? {}).map(([index, line]) => [Number(index), line] as const).sort((a, b) => a[0] - b[0]);
  for (let index = 0; index < columnEntries.length;) {
    const [start, line] = columnEntries[index];
    let end = start;
    while (index + 1 < columnEntries.length && columnEntries[index + 1][0] === end + 1 && JSON.stringify(columnEntries[index + 1][1]) === JSON.stringify(line)) { index++; end++; }
    index++;
    const width = line.size ?? sheet.defaultColumnWidth ?? 8.43;
    cols += `<col min="${start + 1}" max="${end + 1}" width="${width}"${line.size ? ' customWidth="1"' : ''}${line.hidden ? ' hidden="1"' : ''}${line.style ? ` style="${line.style}"` : ''}/>`;
  }

  const freeze = sheet.freeze && (sheet.freeze.rows > 0 || sheet.freeze.columns > 0) ? sheet.freeze : null;
  const pane = freeze ? (() => {
    const which = freeze.rows && freeze.columns ? 'bottomRight' : freeze.rows ? 'bottomLeft' : 'topRight';
    return `<pane${freeze.columns ? ` xSplit="${freeze.columns}"` : ''}${freeze.rows ? ` ySplit="${freeze.rows}"` : ''} topLeftCell="${cellAddress(freeze.rows, freeze.columns)}" activePane="${which}" state="frozen"/><selection pane="${which}"/>`;
  })() : '';
  const view = `<sheetViews><sheetView${sheetIndex === (doc.active ?? 0) ? ' tabSelected="1"' : ''}${sheet.gridlines === false ? ' showGridLines="0"' : ''}${sheet.zoom ? ` zoomScale="${sheet.zoom}" zoomScaleNormal="${sheet.zoom}"` : ''} workbookViewId="0">${pane}</sheetView></sheetViews>`;
  const format = `<sheetFormatPr${sheet.defaultColumnWidth ? ` defaultColWidth="${sheet.defaultColumnWidth}"` : ''} defaultRowHeight="${sheet.defaultRowHeight ?? 15}"${sheet.defaultRowHeight ? ' customHeight="1"' : ''}/>`;

  // Tables: written only when their header cells hold exactly their column names (the suites check this).
  const tableXml: string[] = [];
  let filterTaken = false;
  for (const table of sheet.tables ?? []) {
    const area = parseArea(table.ref);
    const columns = area ? area.right - area.left + 1 : 0;
    const headerOk = area && table.columns.length === columns && new Set(table.columns.map(name => name.toLowerCase())).size === columns && (!table.header || table.columns.every((name, offset) => {
      const value = workbook.get(sheet.name, area.top, area.left + offset).value;
      return typeof value === 'string' && value === name && name.trim() !== '';
    }));
    if (!area || !headerOk) { count.droppedTable(); continue; }
    const id = count.tableId();
    const path = `xl/tables/table${id}.xml`;
    const relId = `rId${rels.length + 1}`;
    rels.push({ id: relId, type: `${NS.rel}/table`, target: `../tables/table${id}.xml` });
    const filterRef = table.totals ? `${cellAddress(area.top, area.left)}:${cellAddress(area.bottom - 1, area.right)}` : table.ref;
    // The table's own filter: its buttons (an autoFilter) and its rules by column within the table.
    const rulesXml = table.columns.map((name, colId) => {
      const rule = table.fields?.[name.toLowerCase()]?.filter;
      if (!rule) return '';
      const out = xlsxFilterColumnXml(colId, rule);
      if (out.lost) count.filterLost(out.lost);
      return out.xml ?? '';
    }).join('');
    const autoFilter = table.header && table.buttons !== false ? (rulesXml ? `<autoFilter ref="${filterRef}">${rulesXml}</autoFilter>` : `<autoFilter ref="${filterRef}"/>`) : '';
    tables.push({ path, xml: `${HEAD}<table xmlns="${NS.main}" id="${id}" name="${xmlEscapeAttr(table.name)}" displayName="${xmlEscapeAttr(table.name)}" ref="${table.ref}"${table.header ? '' : ' headerRowCount="0"'}${table.totals ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>${autoFilter}<tableColumns count="${columns}">${table.columns.map((name, index) => `<tableColumn id="${index + 1}" name="${xmlEscapeAttr(encodeXString(name))}"/>`).join('')}</tableColumns><tableStyleInfo name="${xmlEscapeAttr(table.style ?? 'TableStyleMedium2')}" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>` });
    tableXml.push(`<tablePart r:id="${relId}"/>`);
    if (sheet.filter && parseArea(sheet.filter) && overlap(parseArea(sheet.filter)!, area)) filterTaken = true;
  }
  // The filter area and its rules, by column within the area.
  const filterArea = sheet.filter && !filterTaken ? parseArea(sheet.filter) : null;
  let filter = '';
  if (filterArea) {
    const columnsXml = Object.entries(sheet.filterRules ?? {})
      .map(([key, rule]) => ({ colId: Number(key) - filterArea.left, rule }))
      .filter(item => item.colId >= 0 && item.colId <= filterArea.right - filterArea.left)
      .sort((a, b) => a.colId - b.colId)
      .map(item => { const out = xlsxFilterColumnXml(item.colId, item.rule); if (out.lost) count.filterLost(out.lost); return out.xml ?? ''; })
      .join('');
    filter = columnsXml ? `<autoFilter ref="${sheet.filter}">${columnsXml}</autoFilter>` : `<autoFilter ref="${sheet.filter}"/>`;
  }
  const merges = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '';
  // Format rules, then cell rules, come after merged cells and before links (the worksheet's element order).
  const formatRules = xlsxFormatRulesXml(sheet.formatRules, sheetIndex, { dxf: style => count.looks.id(style), dxfInline: style => count.looks.body(style), left: count.formatRulesLeft });
  if (formatRules.count) count.formatRules(formatRules.count, formatRules.valueTests);
  const rules = xlsxRulesXml(sheet.validations, count.rulesLost);
  if (rules.count) count.rules(rules.count);
  const links: string[] = [];
  for (const [address, cell] of Object.entries(sheet.cells)) {
    if (!cell.link) continue;
    if (cell.link.startsWith('#')) links.push(`<hyperlink ref="${address}" location="${xmlEscapeAttr(cell.link.slice(1))}" display="${xmlEscapeAttr(cell.link.slice(1))}"/>`);
    else if (/^(https?:|mailto:)/i.test(cell.link)) {
      const relId = `rId${rels.length + 1}`;
      rels.push({ id: relId, type: `${NS.rel}/hyperlink`, target: cell.link, external: true });
      links.push(`<hyperlink ref="${address}" r:id="${relId}"/>`);
    }
  }
  const sheetPr = sheet.tabColor ? `<sheetPr><tabColor rgb="FF${sheet.tabColor.slice(1).toUpperCase()}"/></sheetPr>` : '';
  const notes = notesXml(sheet, sheetIndex);
  let legacyDrawing = '';
  if (notes) {
    rels.push({ id: `rId${rels.length + 1}`, type: `${NS.rel}/comments`, target: `../comments${sheetIndex + 1}.xml` });
    const vmlId = `rId${rels.length + 1}`;
    rels.push({ id: vmlId, type: `${NS.rel}/vmlDrawing`, target: `../drawings/vmlDrawing${sheetIndex + 1}.vml` });
    legacyDrawing = `<legacyDrawing r:id="${vmlId}"/>`;
  }
  const xml = `${HEAD}<worksheet xmlns="${NS.main}" xmlns:r="${NS.rel}">${sheetPr}<dimension ref="${dimension}"/>${view}${format}${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${data}</sheetData>${filter}${merges}${formatRules.xml}${rules.xml}${links.length ? `<hyperlinks>${links.join('')}</hyperlinks>` : ''}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>${legacyDrawing}${tableXml.length ? `<tableParts count="${tableXml.length}">${tableXml.join('')}</tableParts>` : ''}${formatRules.newer ? `<extLst>${formatRules.newer}</extLst>` : ''}</worksheet>`;
  return { xml, rels, tables, ...(notes ? { notes } : {}) };
}

/** A sheet's notes as the format keeps them: the comments part (each note's cell, author and text), and the legacy
 * drawing that gives each note its box (hidden until the pointer rests on the cell, both suites' notes). Shape ids are
 * the block of 1,024 the drawing's id map names, one block per sheet. Null when the sheet has no notes. */
function notesXml(sheet: SheetData, sheetIndex: number): { comments: string; vml: string; count: number } | null {
  const noted = Object.entries(sheet.cells)
    .flatMap(([address, cell]) => { const at = parseAddress(address); return at && cell.note?.text ? [{ at, address, note: cell.note }] : []; })
    .sort((a, b) => a.at.row - b.at.row || a.at.column - b.at.column);
  if (!noted.length) return null;
  const authors: string[] = [];
  const authorId = (name: string) => { let id = authors.indexOf(name); if (id < 0) { authors.push(name); id = authors.length - 1; } return id; };
  const list = noted.map(({ address, note }) => {
    const text = note.text.replace(/\r\n?/g, '\n');
    return `<comment ref="${address}" authorId="${authorId(note.author ?? '')}" shapeId="0"><text><t xml:space="preserve">${xmlEscapeText(encodeXString(text))}</t></text></comment>`;
  }).join('');
  const comments = `${HEAD}<comments xmlns="${NS.main}"><authors>${authors.map(name => `<author>${xmlEscapeText(encodeXString(name))}</author>`).join('')}</authors><commentList>${list}</commentList></comments>`;
  const block = sheetIndex + 1;
  const shapes = noted.map(({ at }, index) => {
    const top = Math.max(0, at.row - 1);
    return `<v:shape id="_x0000_s${block * 1024 + index + 1}" type="#_x0000_t202" style="position:absolute;margin-left:59.25pt;margin-top:1.5pt;width:108pt;height:59.25pt;z-index:${index + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto">`
      + '<v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>'
      + `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${at.column + 1}, 15, ${top}, 10, ${at.column + 3}, 15, ${top + 4}, 4</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${at.row}</x:Row><x:Column>${at.column}</x:Column></x:ClientData></v:shape>`;
  }).join('');
  const vml = '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">'
    + `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${block}"/></o:shapelayout>`
    + '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>'
    + `${shapes}</xml>`;
  return { comments, vml, count: noted.length };
}
const overlap = (a: { top: number; left: number; bottom: number; right: number }, b: typeof a) => a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;

/** One cell as the file writes it. With inline strings, its text stands in the cell and not in the shared list. */
export function cellXml(item: { row: number; column: number; cell?: SheetCell; spilled?: Scalar }, sheet: SheetData, workbook: Workbook, strings: Pick<Strings, 'of' | 'inline'>,
  arrays: Map<string, string>, count: { dynamic(): void; unread(): void; foreign(): void }): string {
  const address = cellAddress(item.row, item.column);
  const cell = item.cell;
  const style = cell?.s ? ` s="${cell.s}"` : '';
  const valueXml = (value: Scalar, formula: boolean): { t: string; v: string } | null => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? { t: '', v: String(value) } : { t: ' t="e"', v: '#NUM!' };
    if (typeof value === 'boolean') return { t: ' t="b"', v: value ? '1' : '0' };
    if (isError(value)) return { t: ' t="e"', v: value.code };
    if (formula) return { t: ' t="str"', v: xmlEscapeText(encodeXString(value)) };
    return strings.inline ? { t: ' t="inlineStr"', v: xmlEscapeText(encodeXString(value)) } : { t: ' t="s"', v: String(strings.of(value)) };
  };
  const held = (value: { t: string; v: string }) => (value.t === ' t="inlineStr"' ? `<is><t xml:space="preserve">${value.v}</t></is>` : `<v>${value.v}</v>`);
  if (cell?.f !== undefined) {
    const view = workbook.get(sheet.name, item.row, item.column);
    // A file names the table in each structured reference: the one holding this cell when the formula leaves it out.
    const written = fileFormula(cell.f, undefined, tableAt(sheet, item.row, item.column)?.table.name);
    // A formula kept as another format wrote it ("of:=…" from an OpenDocument file) is not SpreadsheetML: its value is written.
    if (written === null && /^[A-Za-z][\w.-]*:=/.test(cell.f)) {
      count.foreign();
      const value = valueXml(view.value, false);
      return value ? `<c r="${address}"${style}${value.t}>${held(value)}</c>` : style ? `<c r="${address}"${style}/>` : '';
    }
    if (written === null) count.unread();
    const text = xmlEscapeText(written ?? prefixUnreadFormula(cell.f));
    const ref = arrays.get(address);
    const value = valueXml(view.value, true);
    if (ref) {
      count.dynamic();
      return `<c r="${address}"${style}${value?.t ?? ''} cm="1"><f t="array" ref="${ref}">${text}</f>${value ? `<v>${value.v}</v>` : ''}</c>`;
    }
    return `<c r="${address}"${style}${value?.t ?? ''}><f>${text}</f>${value ? `<v>${value.v}</v>` : ''}</c>`;
  }
  if (item.spilled !== undefined) {
    const value = valueXml(item.spilled, false);
    return value ? `<c r="${address}"${style}${value.t}>${held(value)}</c>` : style ? `<c r="${address}"${style}/>` : '';
  }
  if (!cell) return '';
  const value = valueXml(storedToScalar(cell.v), false);
  if (!value) return style ? `<c r="${address}"${style}/>` : '';
  return `<c r="${address}"${style}${value.t}>${held(value)}</c>`;
}

/** How many table columns have a meaning kept (no file format holds it). */
function meaningCount(doc: SheetDocument): number {
  let n = 0;
  for (const sheet of doc.sheets) for (const table of sheet.tables ?? []) for (const field of Object.values(table.fields ?? {})) if (field.meaning) n++;
  return n;
}
