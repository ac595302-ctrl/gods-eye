import { formatValue } from '../format';
import { parseFormula } from '../formula/parse';
import { isError, type Scalar } from '../formula/values';
import {
  parseAddress, parseArea, sheetDocumentWorkbook, storedToScalar,
  type BorderLine, type CellStyle, type FidelityNote, type RuleStyle, type SheetCell, type SheetData, type SheetDocument, type SheetLine, type FilterRule, type SheetValidation,
} from '../sheetDocument';
import type { Workbook } from '../workbook';
import { xmlEscapeAttr, xmlEscapeText } from '../xml';
import { charactersWidthPoints, daysDuration, ODF, ODF_DECLARATIONS, ODS_MEDIA_TYPE, paragraphsXml, pointsLength, serialIsoDate } from './odf';
import { writeDataStyle, type ValueType } from './odfNumberStyles';
import { toOpenFormula } from './openFormula';
import { structuredToCells, tableIndex } from '../sheetTables';
import { odsFilterXml } from './filterRules';
import { odsFormatRulesXml, type OdsStyleMapEntry } from './formatRuleFiles';
import { odsRuleXml, ruleSegments, type RuleSegment } from './validationRules';
import type { Area } from '../sheetGeometry';

/** Our own writer of OpenDocument spreadsheets (.ods; OASIS ODF 1.3), F-407 C1b. It writes our Sheet document as the
 * parts of an ODF package (mimetype first, then the manifest, content, styles, meta and settings) and reports what the
 * file kept. Formulas are written in OpenFormula; formulas that spill become array formulas over the area they fill
 * now. The document's ID goes in the file's own metadata, so a returning file is matched to its document. */

export type OdsWriteOptions = { workbook?: Workbook; now?: Date };

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const DEFAULT_COLUMN_CHARACTERS = 8.43;
const DEFAULT_ROW_POINTS = 15;
const quoteSheet = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
const fontFamily = (name: string) => (/[\s,]/.test(name) ? `'${name}'` : name);

type StyleInfo = { code?: string; valueType: ValueType; currency?: string };
type Entry = { cell?: SheetCell; spilled?: Scalar; covered?: true; span?: { rows: number; columns: number }; matrix?: { rows: number; columns: number } };

class Counter {
  private readonly counts = new Map<string, number>();
  add(key: string, by = 1) { this.counts.set(key, (this.counts.get(key) ?? 0) + by); }
  get(key: string) { return this.counts.get(key) ?? 0; }
}

/** The parts of an .ods package (in the order they are written; "mimetype" must be stored first and uncompressed). */
export function writeOds(doc: SheetDocument, options: OdsWriteOptions = {}): { parts: Array<[string, string]>; fidelity: FidelityNote[] } {
  const workbook = options.workbook ?? sheetDocumentWorkbook(doc);
  const now = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, '');
  const count = new Counter();
  const tableShapes = tableIndex(doc);
  const filterLost = new Set<string>();
  const baseFont = doc.font ?? { name: 'Calibri', size: 11 };

  // Fonts, number formats and cell styles.
  const fonts = new Set<string>([baseFont.name]);
  doc.styles.forEach(style => { if (style.font?.name) fonts.add(style.font.name); });
  const fontDecls = `<office:font-face-decls>${[...fonts].map(name => `<style:font-face style:name="${xmlEscapeAttr(name)}" svg:font-family="${xmlEscapeAttr(fontFamily(name))}"/>`).join('')}</office:font-face-decls>`;
  const dataStyles: string[] = [];
  const formatNames = new Map<string, { name: string; info: StyleInfo }>();
  const infos: Array<StyleInfo | undefined> = doc.styles.map(style => {
    const code = style.numFmt;
    if (!code || /^general$/i.test(code)) return undefined;
    let known = formatNames.get(code);
    if (!known) {
      const written = writeDataStyle(code, `N${formatNames.size + 1}`);
      if (!written) return undefined;
      if (written.approximate) count.add('approximateFormats');
      dataStyles.push(written.xml);
      known = { name: `N${formatNames.size + 1}`, info: { code, valueType: written.valueType, ...(written.currency ? { currency: written.currency } : {}) } };
      formatNames.set(code, known);
    }
    return known.info;
  });
  const cellStyles = doc.styles.map((style, index) => (index === 0 ? '' : cellStyleXml(style, `ce${index}`, formatNames.get(style.numFmt ?? '')?.name, baseFont, count))).join('');

  // Common styles for conditional formatting (in styles.xml) and automatic carrier styles for ODF 1.3 style:map.
  const stylePartDataStyles: string[] = [];
  const stylePartFormatNames = new Map<string, string>();
  const ruleStylesXml: string[] = [];
  const ruleStyleNames = new Map<string, string>();
  const ruleStyleName = (style: RuleStyle): string => {
    const key = JSON.stringify(style);
    const known = ruleStyleNames.get(key);
    if (known) return known;
    let dataStyle: string | undefined;
    if (style.numFmt && !/^general$/i.test(style.numFmt)) {
      dataStyle = stylePartFormatNames.get(style.numFmt);
      if (!dataStyle) {
        const nextName = `CFN${stylePartFormatNames.size + 1}`;
        const written = writeDataStyle(style.numFmt, nextName);
        if (written) {
          if (written.approximate) count.add('approximateFormats');
          stylePartDataStyles.push(written.xml);
          stylePartFormatNames.set(style.numFmt, nextName);
          dataStyle = nextName;
        }
      }
    }
    const name = `CF${ruleStyleNames.size + 1}`;
    ruleStyleNames.set(key, name);
    ruleStylesXml.push(ruleStyleXml(style, name, dataStyle));
    return name;
  };
  const mapStylesXml: string[] = [];
  const mapStyleNames = new Map<string, string>();
  const styleWithMaps = (baseIndex: number, maps: OdsStyleMapEntry[]): string => {
    const key = `${baseIndex}\u0000${maps.map(item => `${item.condition}\u0001${item.applyStyleName}\u0001${item.baseCellAddress ?? ''}`).join('\u0002')}`;
    const known = mapStyleNames.get(key);
    if (known) return known;
    const name = `cm${mapStyleNames.size + 1}`;
    mapStyleNames.set(key, name);
    const baseStyle = baseIndex > 0 ? doc.styles[baseIndex] : undefined;
    const dataStyle = baseStyle ? formatNames.get(baseStyle.numFmt ?? '')?.name : undefined;
    const body = baseStyle ? cellStyleBody(baseStyle, baseFont, new Counter()) : '';
    const mapsXml = maps.map(item => `<style:map style:condition="${xmlEscapeAttr(item.condition)}" style:apply-style-name="${xmlEscapeAttr(item.applyStyleName)}"${item.baseCellAddress ? ` style:base-cell-address="${xmlEscapeAttr(item.baseCellAddress)}"` : ''}/>`).join('');
    mapStylesXml.push(`<style:style style:name="${name}" style:family="table-cell" style:parent-style-name="Default"${dataStyle ? ` style:data-style-name="${dataStyle}"` : ''}>${body}${mapsXml}</style:style>`);
    return name;
  };
  const formatRuleChanged = new Set<string>();
  const formatRuleLeft = new Set<string>();
  let formatRuleCount = 0;

  // Column, row and sheet styles, numbered as they are first needed.
  const columnStyles = new Map<number, string>(), rowStyles = new Map<string, string>(), tableStyles = new Map<string, string>();
  const columnStyle = (characters: number) => {
    const key = Math.round(characters * 100) / 100;
    let name = columnStyles.get(key);
    if (!name) { name = `co${columnStyles.size + 1}`; columnStyles.set(key, name); }
    return name;
  };
  // A fitted height is written as the optimal height it is (the reader fits it again), others as set by hand.
  const rowStyle = (points: number | undefined, fit?: boolean) => {
    const key = points === undefined ? 'optimal' : `${fit ? 'optimal:' : ''}${Math.round(points * 100) / 100}`;
    let name = rowStyles.get(key);
    if (!name) { name = `ro${rowStyles.size + 1}`; rowStyles.set(key, name); }
    return name;
  };
  const tableStyle = (sheet: SheetData) => {
    const key = `${sheet.state ? 'hidden' : 'shown'}\u0000${sheet.tabColor ?? ''}`;
    let name = tableStyles.get(key);
    if (!name) { name = `ta${tableStyles.size + 1}`; tableStyles.set(key, name); }
    return name;
  };

  // Cell rules: each is named once in the spreadsheet's content validations, and each cell it covers names it.
  const ruleNames = new Map<SheetValidation, string>();
  const rulesXml: string[] = [];
  for (const sheet of doc.sheets) for (const rule of sheet.validations ?? []) {
    const name = `val${ruleNames.size + 1}`;
    const xml = odsRuleXml(rule, name, sheet.name);
    if (!xml) { count.add('rulesLost'); continue; }
    ruleNames.set(rule, name);
    rulesXml.push(xml);
    count.add('rules');
  }
  const tables = doc.sheets.map(sheet => sheetXml(sheet));
  const globalNames = namesXml(doc.names.filter(name => !name.sheet));
  const ranges = doc.sheets.flatMap((sheet, index) => {
    const out: string[] = [];
    const address = (ref: string) => { const area = parseArea(ref); return area ? `${quoteSheet(sheet.name)}.${ref.split(':')[0]}:${quoteSheet(sheet.name)}.${ref.split(':')[1] ?? ref.split(':')[0]}` : null; };
    if (sheet.filter && address(sheet.filter)) {
      const area = parseArea(sheet.filter)!;
      const { xml: filterXml, lost } = odsFilterXml(sheet.filterRules ?? {}, area.left);
      if (lost.length) { for (const item of lost) filterLost.add(item); count.add('filterLost', lost.length); }
      const open = `<table:database-range table:name="__Anonymous_Sheet_DB__${index}" table:target-range-address="${xmlEscapeAttr(address(sheet.filter)!)}" table:display-filter-buttons="true" table:contains-header="true"`;
      out.push(filterXml ? `${open}>${filterXml}</table:database-range>` : `${open}/>`);
    }
    for (const table of sheet.tables ?? []) {
      const target = address(table.ref);
      const area = parseArea(table.ref);
      if (!target || !area) continue;
      count.add('tables');
      for (const field of Object.values(table.fields ?? {})) if (field.meaning) count.add('meanings');
      // The table's own filter: its buttons and its rules (by column on the sheet, as this format keeps them).
      const rules: Record<string, FilterRule> = {};
      table.columns.forEach((name, offset) => { const rule = table.fields?.[name.toLowerCase()]?.filter; if (rule) rules[String(area.left + offset)] = rule; });
      const { xml: filterXml, lost } = table.header && table.buttons !== false ? odsFilterXml(rules, area.left) : { xml: null, lost: [] };
      if (lost.length) { for (const item of lost) filterLost.add(item); count.add('filterLost', lost.length); }
      const buttons = table.header ? (table.buttons === false ? '' : ' table:display-filter-buttons="true"') : ' table:contains-header="false"';
      const open = `<table:database-range table:name="${xmlEscapeAttr(table.name)}" table:target-range-address="${xmlEscapeAttr(target)}"${buttons}`;
      out.push(filterXml ? `${open}>${filterXml}</table:database-range>` : `${open}/>`);
    }
    return out;
  });

  const automatic = [
    ...[...columnStyles.entries()].map(([characters, name]) => `<style:style style:name="${name}" style:family="table-column"><style:table-column-properties fo:break-before="auto" style:column-width="${pointsLength(charactersWidthPoints(characters))}"/></style:style>`),
    ...[...rowStyles.entries()].map(([key, name]) => `<style:style style:name="${name}" style:family="table-row"><style:table-row-properties style:row-height="${pointsLength(key === 'optimal' ? DEFAULT_ROW_POINTS : Number(key.replace('optimal:', '')))}" fo:break-before="auto" style:use-optimal-row-height="${key.startsWith('optimal')}"/></style:style>`),
    ...[...tableStyles.keys()].map(key => {
      const [state, color] = key.split('\u0000');
      return `<style:style style:name="${tableStyles.get(key)}" style:family="table" style:master-page-name="Default"><style:table-properties table:display="${state !== 'hidden'}" style:writing-mode="lr-tb"${color ? ` tableooo:tab-color="${color}"` : ''}/></style:style>`;
    }),
    ...dataStyles,
    cellStyles,
    ...mapStylesXml,
  ].join('');

  const content = `${HEAD}<office:document-content ${ODF_DECLARATIONS} office:version="1.3">${fontDecls}<office:automatic-styles>${automatic}</office:automatic-styles>`
    + '<office:body><office:spreadsheet>'
    // Text compares without case and criteria use wildcards, as here (the format's own defaults differ).
    + '<table:calculation-settings table:case-sensitive="false" table:search-criteria-must-apply-to-whole-cell="true" table:use-wildcards="true" table:use-regular-expressions="false" table:automatic-find-labels="false"/>'
    + `${rulesXml.length ? `<table:content-validations>${rulesXml.join('')}</table:content-validations>` : ''}${tables.join('')}${globalNames}${ranges.length ? `<table:database-ranges>${ranges.join('')}</table:database-ranges>` : ''}`
    + '</office:spreadsheet></office:body></office:document-content>';

  const styles = `${HEAD}<office:document-styles ${ODF_DECLARATIONS} office:version="1.3">${fontDecls}<office:styles>`
    + `<style:default-style style:family="table-cell"><style:paragraph-properties style:tab-stop-distance="1.25cm"/><style:text-properties style:font-name="${xmlEscapeAttr(baseFont.name)}" fo:font-size="${baseFont.size}pt"/></style:default-style>`
    + '<style:style style:name="Default" style:family="table-cell"/>'
    + `${stylePartDataStyles.join('')}${ruleStylesXml.join('')}`
    + '</office:styles><office:automatic-styles><style:page-layout style:name="pm1"/></office:automatic-styles>'
    + '<office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>';

  const meta = `${HEAD}<office:document-meta xmlns:office="${ODF.office}" xmlns:meta="${ODF.meta}" xmlns:dc="${ODF.dc}" office:version="1.3"><office:meta>`
    + `<meta:generator>God's Eye</meta:generator><dc:title>${xmlEscapeText(doc.title)}</dc:title><meta:creation-date>${now}</meta:creation-date><dc:date>${now}</dc:date>`
    + `<meta:user-defined meta:name="GodsEyeDocumentId">${xmlEscapeText(doc.id)}</meta:user-defined></office:meta></office:document-meta>`;

  const manifest = `${HEAD}<manifest:manifest xmlns:manifest="${ODF.manifest}" manifest:version="1.3">`
    + `<manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${ODS_MEDIA_TYPE}"/>`
    + ['content.xml', 'styles.xml', 'meta.xml', 'settings.xml'].map(path => `<manifest:file-entry manifest:full-path="${path}" manifest:media-type="text/xml"/>`).join('')
    + '</manifest:manifest>';

  const parts: Array<[string, string]> = [
    ['mimetype', ODS_MEDIA_TYPE],
    ['META-INF/manifest.xml', manifest],
    ['content.xml', content],
    ['styles.xml', styles],
    ['meta.xml', meta],
    ['settings.xml', settingsXml(doc)],
  ];

  const fidelity: FidelityNote[] = [{ part: 'Sheets', status: 'kept', detail: 'Values, formulas, number formats, fonts, fills, borders, alignment, sizes, hidden rows and columns, merged cells, frozen panes, names, filter areas and links.', count: doc.sheets.length }];
  const note = (key: string, part: string, status: FidelityNote['status'], detail: string) => { const n = count.get(key); if (n) fidelity.push({ part, status, detail, count: n }); };
  note('notes', 'Notes', 'kept', 'Notes are written as the format’s cell comments, with the name of who wrote them when a file gave one.');
  if (formatRuleCount) fidelity.push({ part: 'Conditional formatting', status: 'kept', detail: 'Rules that colour cells, draw bars, colour scales and icons by cell values are written (with standard cell style maps for value and formula rules so other spreadsheet apps read them too).', count: formatRuleCount });
  if (formatRuleChanged.size) fidelity.push({ part: 'Conditional formatting details', status: 'kept', detail: `Some rule details are written in a simpler form (${[...formatRuleChanged].join('; ')}).`, count: formatRuleChanged.size });
  if (formatRuleLeft.size) fidelity.push({ part: 'Conditional formatting not written', status: 'not-kept', detail: `Some rules were left out (${[...formatRuleLeft].join('; ')}).`, count: formatRuleLeft.size });
  note('rules', 'Data validation', 'kept', 'Lists to choose from and rules for what cells take are written as the format’s content validations, with their help and error messages.');
  note('rulesLost', 'Data validation limits', 'not-kept', 'Rules whose values use spill references (A1#) or a function value called at once are left out.');
  note('spills', 'Formulas that spill', 'kept', 'Written as array formulas over the area they fill now. Other apps do not grow or shrink that area when the data changes.');
  note('newer', 'Newer functions', 'kept', 'Functions newer than the OpenDocument formula standard are written with the name space other suites read them by. An app that does not have one cannot compute it.');
  note('unwritten', 'Formulas', 'not-kept', 'Formulas that use spill references (A1#) or a function value called at once are written as their values.');
  note('tableReferences', 'Table references', 'kept', 'This format names a table’s area, not its columns: formulas that name a table or its columns (Orders[Amount]) are written with the cells they name now, so they do not follow the table when it grows.');
  note('tables', 'Tables', 'kept', 'Written as named data ranges with their filter buttons and rules. Table styles and total rows are not part of this format.');
  note('meanings', 'Column meanings', 'not-kept', 'What table columns mean to the other features (a number, a time, a place, a thing) stays in this app; this format has no place for it. The sheet opened again from Memory keeps it.');
  note('approximateFormats', 'Number format details', 'kept', 'Spaces as wide as a character (as in _) of accounting formats) are written as plain spaces; the numbers show the same.');
  note('alignment', 'Alignment', 'kept', 'Fill, centre-across and distributed alignment are written as the nearest alignment the format has.');
  note('stacked', 'Stacked text', 'not-kept', 'Text stacked letter by letter is written level.');
  note('hiddenNames', 'Hidden names', 'kept', 'This format has no hidden names: they are written as ordinary names.');
  note('printNames', 'Print areas and titles', 'not-kept', 'Print areas and titles are not written yet.');
  note('names', 'Names', 'not-kept', 'Names whose formulas cannot be written in this format are left out.');
  note('filterLost', 'Filter rules', 'not-kept', `Some filter tests are not written (${[...filterLost].join('; ')}); this format cannot hold them. The rows they hide stay hidden.`);
  if (doc.sheets.some(sheet => sheet.state === 'veryHidden')) fidelity.push({ part: 'Very hidden sheets', status: 'kept', detail: 'Written as hidden sheets (this format has one kind of hidden sheet).' });
  return { parts, fidelity };

  // ---------- one sheet ----------
  function sheetXml(sheet: SheetData): string {
    const byRow = new Map<number, Map<number, Entry>>();
    const entry = (row: number, column: number) => {
      let line = byRow.get(row);
      if (!line) { line = new Map(); byRow.set(row, line); }
      let item = line.get(column);
      if (!item) { item = {}; line.set(column, item); }
      return item;
    };
    let maxRow = -1, maxColumn = -1;
    const reach = (row: number, column: number) => { maxRow = Math.max(maxRow, row); maxColumn = Math.max(maxColumn, column); };
    for (const [address, cell] of Object.entries(sheet.cells)) {
      const at = parseAddress(address);
      if (!at) continue;
      entry(at.row, at.column).cell = cell;
      reach(at.row, at.column);
      if (cell.f === undefined) continue;
      const spill = workbook.spillArea(sheet.name, at.row, at.column);
      if (spill && (spill.bottom > spill.top || spill.right > spill.left)) {
        entry(at.row, at.column).matrix = { rows: spill.bottom - spill.top + 1, columns: spill.right - spill.left + 1 };
        count.add('spills');
        for (let r = spill.top; r <= spill.bottom; r++) for (let c = spill.left; c <= spill.right; c++) {
          if (r === at.row && c === at.column) continue;
          entry(r, c).spilled = workbook.get(sheet.name, r, c).value;
          reach(r, c);
        }
      } else if (!cell.legacy && !workbook.computesAlikeInOlderApps(sheet.name, at.row, at.column)) entry(at.row, at.column).matrix = { rows: 1, columns: 1 };
    }
    for (const merge of sheet.merges ?? []) {
      const area = parseArea(merge);
      if (!area) continue;
      entry(area.top, area.left).span = { rows: area.bottom - area.top + 1, columns: area.right - area.left + 1 };
      for (let r = area.top; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) if (r !== area.top || c !== area.left) entry(r, c).covered = true;
      reach(area.bottom, area.right);
    }
    // The cells each rule covers, written with its name (empty ones too, in runs).
    const ruleAreas: Array<{ area: Area; name: string }> = [];
    for (const rule of sheet.validations ?? []) {
      const name = ruleNames.get(rule);
      if (!name) continue;
      for (const text of rule.areas) { const area = parseArea(text); if (area) { ruleAreas.push({ area, name }); reach(area.bottom, area.right); } }
    }
    const formatWritten = odsFormatRulesXml(sheet.name, sheet.formatRules ?? [], {
      ruleStyle: ruleStyleName,
      changed: reason => formatRuleChanged.add(reason),
      left: reason => formatRuleLeft.add(reason),
    });
    formatRuleCount += formatWritten.count;
    const mapAreas: Array<{ area: Area; map: OdsStyleMapEntry }> = [];
    for (const target of formatWritten.styleMaps) {
      for (const area of target.areas) { mapAreas.push({ area, map: target.map }); reach(area.bottom, area.right); }
    }
    const lines = sheet.rows ?? {};
    for (const key of Object.keys(lines)) maxRow = Math.max(maxRow, Number(key));
    for (const key of Object.keys(sheet.columns ?? {})) maxColumn = Math.max(maxColumn, Number(key));

    // Columns, in runs of equal settings.
    const columnXml: string[] = [];
    const columnKey = (index: number) => { const line = sheet.columns?.[String(index)]; return `${line?.size ?? sheet.defaultColumnWidth ?? DEFAULT_COLUMN_CHARACTERS}\u0000${line?.hidden ? 1 : 0}\u0000${line?.style ?? 0}`; };
    for (let column = 0; column <= Math.max(0, maxColumn);) {
      const key = columnKey(column);
      let end = column + 1;
      while (end <= maxColumn && columnKey(end) === key) end++;
      const [size, hidden, style] = key.split('\u0000');
      columnXml.push(`<table:table-column table:style-name="${columnStyle(Number(size))}"${end - column > 1 ? ` table:number-columns-repeated="${end - column}"` : ''}${hidden === '1' ? ' table:visibility="collapse"' : ''} table:default-cell-style-name="${style !== '0' ? `ce${style}` : 'Default'}"/>`);
      column = end;
    }

    // Rows: empty rows with the same settings are written once with a repeat count.
    const rowXml: string[] = [];
    const lineKey = (line: SheetLine | undefined) => `${line?.size ?? ''}\u0000${line?.filtered ? 2 : line?.hidden ? 1 : 0}\u0000${line?.style ?? 0}`;
    const rowOpen = (row: number, line: SheetLine | undefined, repeat: number) => {
      const visibility = line?.filtered ? 'filter' : line?.hidden ? 'collapse' : null;
      return `<table:table-row table:style-name="${rowStyle(line?.size, line?.fit)}"${repeat > 1 ? ` table:number-rows-repeated="${repeat}"` : ''}${visibility ? ` table:visibility="${visibility}"` : ''}${line?.style ? ` table:default-cell-style-name="ce${line.style}"` : ''}>`;
    };
    // Rows where something changes: a row with cells, a row with its own settings (and the one after it), and a rule's
    // first row (and the one after its last). Empty rows between them are written as one repeated row.
    const sortedRows = (rows: Iterable<number>) => [...new Set(rows)].sort((a, b) => a - b);
    const cellRows = sortedRows(byRow.keys());
    const lineRows = sortedRows(Object.keys(lines).flatMap(key => [Number(key), Number(key) + 1]));
    const ruleRows = sortedRows([...ruleAreas, ...mapAreas].flatMap(item => [item.area.top, item.area.bottom + 1]));
    const after = (sorted: number[], row: number) => {
      let low = 0, high = sorted.length;
      while (low < high) { const middle = (low + high) >> 1; if (sorted[middle] <= row) low = middle + 1; else high = middle; }
      return low < sorted.length ? sorted[low] : Infinity;
    };
    const runEnd = (row: number) => Math.min(after(cellRows, row), after(lineRows, row), after(ruleRows, row), maxRow + 1);
    const segmentsKey = (segments: RuleSegment[], maps: MapSegment[]) => `${segments.map(item => `${item.left}:${item.right}:${item.name}`).join(',')}\u0000${maps.map(item => `${item.left}:${item.right}:${item.styleName}`).join(',')}`;
    for (let row = 0; row <= Math.max(0, maxRow);) {
      const line = lines[String(row)];
      const cells = byRow.get(row);
      const segments = ruleSegments(ruleAreas, row);
      const rowMaps = mapSegments(mapAreas, row, maps => styleWithMaps(0, maps));
      if (!cells) {
        const key = segmentsKey(segments, rowMaps);
        let end = runEnd(row);
        while (end <= maxRow && !byRow.has(end) && lineKey(lines[String(end)]) === lineKey(line) && segmentsKey(ruleSegments(ruleAreas, end), mapSegments(mapAreas, end, maps => styleWithMaps(0, maps))) === key) end = runEnd(end);
        const lastRight = Math.max(segments[segments.length - 1]?.right ?? -1, rowMaps[rowMaps.length - 1]?.right ?? -1);
        rowXml.push(`${rowOpen(row, line, end - row)}${lastRight >= 0 ? gapXml(0, lastRight + 1, segments, rowMaps) : '<table:table-cell/>'}</table:table-row>`);
        row = end;
        continue;
      }
      let xml = rowOpen(row, line, 1);
      let next = 0;
      for (const column of [...cells.keys()].sort((a, b) => a - b)) {
        if (column > next) xml += gapXml(next, column, segments, rowMaps);
        const cellMaps = rowMaps.find(item => column >= item.left && column <= item.right)?.maps;
        xml += entryXml(sheet, row, column, cells.get(column)!, segments.find(item => column >= item.left && column <= item.right)?.name, cellMaps);
        next = column + 1;
      }
      const lastRight = Math.max(segments[segments.length - 1]?.right ?? -1, rowMaps[rowMaps.length - 1]?.right ?? -1);
      if (lastRight >= next) xml += gapXml(next, lastRight + 1, segments, rowMaps);
      rowXml.push(`${xml}</table:table-row>`);
      row++;
    }
    const localNames = namesXml(doc.names.filter(name => name.sheet === sheet.name));
    return `<table:table table:name="${xmlEscapeAttr(sheet.name)}" table:style-name="${tableStyle(sheet)}">${columnXml.join('')}${rowXml.join('')}${localNames}${formatWritten.xml}</table:table>`;
  }

  /** Empty cells from column `from` up to (not including) `to`, with validation rules and style:map carrier styles. */
  function gapXml(from: number, to: number, segments: RuleSegment[], maps: MapSegment[]): string {
    if (from >= to) return '';
    const cuts = new Set<number>([from, to]);
    for (const seg of segments) {
      if (seg.right < from || seg.left >= to) continue;
      cuts.add(Math.max(seg.left, from));
      cuts.add(Math.min(seg.right + 1, to));
    }
    for (const seg of maps) {
      if (seg.right < from || seg.left >= to) continue;
      cuts.add(Math.max(seg.left, from));
      cuts.add(Math.min(seg.right + 1, to));
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    let xml = '';
    for (let i = 0; i < sorted.length - 1; i++) {
      const start = sorted[i], stop = sorted[i + 1], countCells = stop - start;
      if (countCells <= 0) continue;
      const valName = segments.find(item => start >= item.left && start <= item.right)?.name;
      const mapStyle = maps.find(item => start >= item.left && start <= item.right)?.styleName;
      xml += `<table:table-cell${countCells > 1 ? ` table:number-columns-repeated="${countCells}"` : ''}${mapStyle ? ` table:style-name="${xmlEscapeAttr(mapStyle)}"` : ''}${valName ? ` table:content-validation-name="${xmlEscapeAttr(valName)}"` : ''}/>`;
    }
    return xml;
  }

  function entryXml(sheet: SheetData, row: number, column: number, item: Entry, rule?: string, cellMaps?: OdsStyleMapEntry[]): string {
    const tag = item.covered ? 'table:covered-table-cell' : 'table:table-cell';
    const cell = item.cell;
    const attrs: string[] = [];
    if (cellMaps?.length) attrs.push(`table:style-name="${styleWithMaps(cell?.s ?? 0, cellMaps)}"`);
    else if (cell?.s) attrs.push(`table:style-name="ce${cell.s}"`);
    if (rule) attrs.push(`table:content-validation-name="${xmlEscapeAttr(rule)}"`);
    if (item.span && !item.covered) attrs.push(`table:number-columns-spanned="${item.span.columns}" table:number-rows-spanned="${item.span.rows}"`);
    let value: Scalar = null;
    let formula = false;
    if (cell?.f !== undefined && !item.covered) {
      const kept = /^of:=/i.test(cell.f);
      // This format names a table's area, not its columns: structured references are written as the cells they name.
      const plain = kept ? cell.f : structuredToCells(cell.f, tableShapes, sheet.name, row, column);
      if (plain !== cell.f) count.add('tableReferences');
      const written = kept ? cell.f : toOpenFormula(plain);
      value = workbook.get(sheet.name, row, column).value;
      if (written === null) count.add('unwritten');
      else {
        formula = true;
        if (/COM\.MICROSOFT\./.test(written)) count.add('newer');
        attrs.push(`table:formula="${xmlEscapeAttr(written)}"`);
        if (item.matrix) attrs.push(`table:number-matrix-columns-spanned="${item.matrix.columns}" table:number-matrix-rows-spanned="${item.matrix.rows}"`);
      }
    } else if (item.spilled !== undefined) value = item.spilled;
    else if (cell) value = storedToScalar(cell.v);
    const shown = valueXml(value, infos[cell?.s ?? 0], formula);
    if (shown.attrs) attrs.push(shown.attrs);
    const link = cell?.link ? odfLink(cell.link) : undefined;
    // A note is the cell's annotation, before its text (the format's order).
    const note = cell?.note?.text && !item.covered ? cell.note : undefined;
    if (note) count.add('notes');
    const annotation = note ? `<office:annotation>${note.author ? `<dc:creator>${xmlEscapeText(note.author)}</dc:creator>` : ''}${paragraphsXml(note.text)}</office:annotation>` : '';
    const body = annotation + (shown.text !== null ? paragraphsXml(shown.text, link) : link ? paragraphsXml(link, link) : '');
    const open = `<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}`;
    return body ? `${open}>${body}</${tag}>` : `${open}/>`;
  }

  function namesXml(names: SheetDocument['names']): string {
    const items: string[] = [];
    for (const name of names) {
      if (/^_xlnm\./i.test(name.name)) { count.add('printNames'); continue; }
      if (name.hidden) count.add('hiddenNames');
      const plain = structuredToCells(name.formula, tableShapes, '', 0, 0);
      if (plain !== name.formula) count.add('tableReferences');
      const written = toOpenFormula(plain);
      if (!written) { count.add('names'); continue; }
      const base = `$${quoteSheet(name.sheet ?? doc.sheets[0].name)}.$A$1`;
      let node: ReturnType<typeof parseFormula> | null = null;
      try { node = parseFormula(name.formula); } catch { node = null; }
      const plainRange = node && (node.type === 'cell' || node.type === 'area') && node.sheet !== null;
      items.push(plainRange
        ? `<table:named-range table:name="${xmlEscapeAttr(name.name)}" table:base-cell-address="${xmlEscapeAttr(base)}" table:cell-range-address="${xmlEscapeAttr(written.slice(5, -1))}"/>`
        : `<table:named-expression table:name="${xmlEscapeAttr(name.name)}" table:base-cell-address="${xmlEscapeAttr(base)}" table:expression="${xmlEscapeAttr(written)}"/>`);
    }
    return items.length ? `<table:named-expressions>${items.join('')}</table:named-expressions>` : '';
  }
}

/** A value's attributes and the text shown for it. */
function valueXml(value: Scalar, info: StyleInfo | undefined, formula: boolean): { attrs: string; text: string | null } {
  if (value === null) return { attrs: '', text: null };
  if (isError(value)) return { attrs: 'office:value-type="string" office:string-value="" calcext:value-type="error"', text: value.code };
  if (typeof value === 'boolean') return { attrs: `office:value-type="boolean" office:boolean-value="${value}"`, text: value ? 'TRUE' : 'FALSE' };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { attrs: 'office:value-type="string" office:string-value="" calcext:value-type="error"', text: '#NUM!' };
    const text = formatValue(value, info?.code ?? 'General').text;
    switch (info?.valueType) {
      case 'date': if (value >= 0) return { attrs: `office:value-type="date" office:date-value="${serialIsoDate(value)}"`, text }; break;
      case 'time': return { attrs: `office:value-type="time" office:time-value="${daysDuration(value)}"`, text };
      case 'percentage': return { attrs: `office:value-type="percentage" office:value="${value}"`, text };
      case 'currency': return { attrs: `office:value-type="currency"${info.currency ? ` office:currency="${info.currency}"` : ''} office:value="${value}"`, text };
      default: break;
    }
    return { attrs: `office:value-type="float" office:value="${value}"`, text };
  }
  return { attrs: `office:value-type="string"${formula ? ` office:string-value="${xmlEscapeAttr(value)}"` : ''}`, text: value };
}

/** A link in our form ("#'Sheet 2'!A1" or a web address) as ODF writes it ("#Sheet 2.A1"). */
function odfLink(link: string): string {
  const internal = /^#(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(link);
  if (!internal) return link;
  const sheet = internal[1] !== undefined ? internal[1].replace(/''/g, "'") : internal[2];
  return `#${sheet}.${internal[3]}`;
}

function borderXml(line: BorderLine | undefined): string {
  if (!line) return 'none';
  const color = line.color ?? '#000000';
  switch (line.style) {
    case 'hair': return `0.06pt solid ${color}`;
    case 'medium': return `1.75pt solid ${color}`;
    case 'thick': return `2.5pt solid ${color}`;
    case 'double': return `2.5pt double ${color}`;
    case 'dotted': return `0.75pt dotted ${color}`;
    case 'dashed': case 'dashDot': case 'dashDotDot': return `0.75pt dashed ${color}`;
    case 'mediumDashed': case 'mediumDashDot': case 'mediumDashDotDot': case 'slantDashDot': return `1.75pt dashed ${color}`;
    default: return `0.75pt solid ${color}`;
  }
}

type MapSegment = { left: number; right: number; maps: OdsStyleMapEntry[]; styleName: string };

/** Splits a row's overlapping style:map areas into ordered non-overlapping column runs. */
function mapSegments(areas: Array<{ area: Area; map: OdsStyleMapEntry }>, row: number, styleFor: (maps: OdsStyleMapEntry[]) => string): MapSegment[] {
  const active = areas.filter(item => row >= item.area.top && row <= item.area.bottom);
  if (!active.length) return [];
  const cuts = [...new Set(active.flatMap(item => [item.area.left, item.area.right + 1]))].sort((a, b) => a - b);
  const out: MapSegment[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const left = cuts[i], right = cuts[i + 1] - 1;
    const maps = active.filter(item => left >= item.area.left && right <= item.area.right).map(item => item.map);
    if (!maps.length) continue;
    const styleName = styleFor(maps);
    const prev = out[out.length - 1];
    if (prev && prev.right + 1 === left && prev.styleName === styleName) prev.right = right;
    else out.push({ left, right, maps, styleName });
  }
  return out;
}

function ruleStyleXml(style: RuleStyle, name: string, dataStyle: string | undefined): string {
  const cell: string[] = [], text: string[] = [];
  if (style.fill) cell.push(`fo:background-color="${style.fill}"`);
  if (style.border) cell.push(`fo:border="0.75pt solid ${style.border}"`);
  if (style.bold) text.push('fo:font-weight="bold"');
  if (style.italic) text.push('fo:font-style="italic"');
  if (style.underline) text.push('style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"');
  if (style.strike) text.push('style:text-line-through-style="solid" style:text-line-through-type="single"');
  if (style.color) text.push(`fo:color="${style.color}"`);
  const children = `${cell.length ? `<style:table-cell-properties ${cell.join(' ')}/>` : ''}${text.length ? `<style:text-properties ${text.join(' ')}/>` : ''}`;
  return `<style:style style:name="${name}" style:family="table-cell" style:parent-style-name="Default"${dataStyle ? ` style:data-style-name="${dataStyle}"` : ''}>${children}</style:style>`;
}

function cellStyleBody(style: CellStyle, base: { name: string; size: number }, count: Counter): string {
  const cell: string[] = [], paragraph: string[] = [], text: string[] = [];
  if (style.fill?.color) cell.push(`fo:background-color="${style.fill.color}"`);
  const border = style.border;
  if (border) {
    const sides = (['top', 'right', 'bottom', 'left'] as const).map(side => borderXml(border[side]));
    if (sides.every(side => side === sides[0])) { if (sides[0] !== 'none') cell.push(`fo:border="${sides[0]}"`); }
    else (['top', 'right', 'bottom', 'left'] as const).forEach((side, index) => cell.push(`fo:border-${side}="${sides[index]}"`));
  }
  const align = style.align;
  if (align?.wrap) cell.push('fo:wrap-option="wrap"');
  if (align?.vertical) {
    const vertical = { top: 'top', center: 'middle', bottom: 'bottom', justify: 'middle', distributed: 'middle' }[align.vertical];
    if (vertical) cell.push(`style:vertical-align="${vertical}"`);
    if (align.vertical === 'justify' || align.vertical === 'distributed') count.add('alignment');
  }
  if (align?.rotation) {
    if (align.rotation === 255) count.add('stacked');
    else cell.push(`style:rotation-angle="${align.rotation <= 90 ? align.rotation : 360 - (align.rotation - 90)}"`);
  }
  if (align?.shrink) cell.push('style:shrink-to-fit="true"');
  const horizontal = align?.horizontal ? { left: 'start', right: 'end', center: 'center', justify: 'justify', fill: 'start', centerContinuous: 'center', distributed: 'justify' }[align.horizontal] : undefined;
  if (align?.horizontal === 'fill' || align?.horizontal === 'centerContinuous' || align?.horizontal === 'distributed') count.add('alignment');
  if (horizontal) { cell.push('style:text-align-source="fix"', 'style:repeat-content="false"'); paragraph.push(`fo:text-align="${horizontal}"`); }
  if (align?.indent) paragraph.push(`fo:margin-left="${align.indent * 10}pt"`);
  const font = style.font;
  if (font) {
    if (font.name && font.name !== base.name) text.push(`style:font-name="${xmlEscapeAttr(font.name)}"`);
    if (font.size && font.size !== base.size) text.push(`fo:font-size="${font.size}pt"`);
    if (font.bold) text.push('fo:font-weight="bold"');
    if (font.italic) text.push('fo:font-style="italic"');
    if (font.underline) text.push(`style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"${font.underline === 'double' ? ' style:text-underline-type="double"' : ''}`);
    if (font.strike) text.push('style:text-line-through-style="solid" style:text-line-through-type="single"');
    if (font.color) text.push(`fo:color="${font.color}"`);
  }
  return `${cell.length ? `<style:table-cell-properties ${cell.join(' ')}/>` : ''}${paragraph.length ? `<style:paragraph-properties ${paragraph.join(' ')}/>` : ''}${text.length ? `<style:text-properties ${text.join(' ')}/>` : ''}`;
}

function cellStyleXml(style: CellStyle, name: string, dataStyle: string | undefined, base: { name: string; size: number }, count: Counter): string {
  const children = cellStyleBody(style, base, count);
  return `<style:style style:name="${name}" style:family="table-cell" style:parent-style-name="Default"${dataStyle ? ` style:data-style-name="${dataStyle}"` : ''}>${children}</style:style>`;
}

/** View settings: frozen panes, zoom, grid lines by sheet, and the sheet shown first. */
function settingsXml(doc: SheetDocument): string {
  const item = (name: string, type: string, value: string | number | boolean) => `<config:config-item config:name="${name}" config:type="${type}">${xmlEscapeText(String(value))}</config:config-item>`;
  const tables = doc.sheets.map(sheet => {
    const rows = sheet.freeze?.rows ?? 0, columns = sheet.freeze?.columns ?? 0;
    return `<config:config-item-map-entry config:name="${xmlEscapeAttr(sheet.name)}">`
      + item('HorizontalSplitMode', 'short', columns ? 2 : 0) + item('VerticalSplitMode', 'short', rows ? 2 : 0)
      + item('HorizontalSplitPosition', 'int', columns) + item('VerticalSplitPosition', 'int', rows)
      + item('PositionLeft', 'int', 0) + item('PositionRight', 'int', columns) + item('PositionTop', 'int', 0) + item('PositionBottom', 'int', rows)
      + item('ZoomValue', 'int', sheet.zoom ?? 100) + item('ShowGrid', 'boolean', sheet.gridlines !== false)
      + '</config:config-item-map-entry>';
  }).join('');
  const active = doc.sheets[Math.min(Math.max(doc.active ?? 0, 0), doc.sheets.length - 1)];
  return `${HEAD}<office:document-settings xmlns:office="${ODF.office}" xmlns:config="${ODF.config}" office:version="1.3"><office:settings>`
    + '<config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry>'
    + item('ViewId', 'string', 'view1') + `<config:config-item-map-named config:name="Tables">${tables}</config:config-item-map-named>`
    + item('ActiveTable', 'string', active.name)
    + '</config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>';
}
