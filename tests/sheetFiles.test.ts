import assert from 'node:assert/strict';

// Our own Sheet file translations (F-407 C1b). The xlsx fixtures below are written by hand from ECMA-376 Part 1 and
// the published notes on dynamic arrays (the way the suites store each feature), not by our writer, so the reader is
// checked against the format rather than against itself. Expected colours are the suites' documented theme shades.
const { xmlScan, xmlTree, XmlSyntaxError } = await import('../src/platform/sheets/shared/xml');
const { readXlsx } = await import('../src/platform/sheets/shared/files/xlsxRead');
const { writeXlsx } = await import('../src/platform/sheets/shared/files/xlsxWrite');
const { applyTint, decodeXString, encodeXString } = await import('../src/platform/sheets/shared/files/spreadsheetMl');
const { sheetDocumentWorkbook, checkSheetDocument, emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { openSheetFile, saveXlsxFile, zipPackage } = await import('../src/platform/sheets/server/sheetFiles');
const { storedZip } = await import('../src/shared/storedZip');

const failures: string[] = [];
const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};

// ---------- XML ----------
{
  const tree = xmlTree('<?xml version="1.0"?>\n<!-- note --><a xmlns="urn:x" xmlns:p="urn:p" p:id="1" v="x &amp; y&#10;z" w=\'q"\'><b>1 &lt; 2 &#x263A;</b><p:c/><![CDATA[<raw>]]></a>');
  same([tree.local, tree.ns, tree.attrs['p:id'], tree.attrs.v, tree.attrs.w], ['a', 'urn:x', '1', 'x & y\nz', 'q"'], 'XML element, namespace and attributes');
  same([tree.children[0].text, tree.children[1].ns, tree.text], ['1 < 2 ☺', 'urn:p', '<raw>'], 'XML text, prefixed child and CDATA');
  for (const [bad, why] of [['<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>', 'a document type'], ['<a><b></a>', 'a wrong end tag'], ['<a>', 'an open element'], ['<p:a/>', 'an undeclared prefix'], ['<a b=c/>', 'an unquoted value']]) {
    let thrown = false;
    try { xmlScan(bad, {}); } catch (problem) { thrown = problem instanceof XmlSyntaxError; }
    check(thrown, `XML with ${why} is refused`);
  }
}
same([applyTint('#4472c4', 0.39997558519241921), applyTint('#ed7d31', -0.249977111117893), applyTint('#ffffff', -0.0499893185216834)], ['#8faadc', '#c55a11', '#f2f2f2'], 'theme tints give the documented shades');
same([decodeXString('Line_x000D_break'), encodeXString('a\u0001b_x0041_')], ['Line\rbreak', 'a_x0001_b_x005F_x0041_'], 'string escapes');
same(decodeXString(encodeXString('keep _x0041_ and \u0007 bell')), 'keep _x0041_ and \u0007 bell', 'string escapes round trip');

// ---------- a hand-written workbook ----------
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const enc = new TextEncoder();
const pkgOf = (parts: Record<string, string>) => ({ names: Object.keys(parts), read: (name: string) => (parts[name] === undefined ? undefined : enc.encode(parts[name])) });
const rels = (items: Array<[string, string, string, boolean?]>) => `<Relationships xmlns="${PKG}">${items.map(([id, type, target, external]) => `<Relationship Id="${id}" Type="${type.includes('/') ? type : `${REL}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

const fixture: Record<string, string> = {
  '_rels/.rels': rels([['rId1', 'officeDocument', 'xl/workbook.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['rId3', 'custom-properties', 'docProps/custom.xml']]),
  'docProps/core.xml': '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Quarterly model</dc:title></cp:coreProperties>',
  'docProps/custom.xml': '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="GodsEyeDocumentId"><vt:lpwstr>doc-abc</vt:lpwstr></property></Properties>',
  'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><workbookPr/><bookViews><workbookView activeTab="1"/></bookViews><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Summary &amp; Notes" sheetId="2" r:id="rId2"/><sheet name="Hidden" sheetId="3" state="hidden" r:id="rId3"/><sheet name="Chart1" sheetId="4" r:id="rId9"/></sheets><definedNames><definedName name="Rate">Data!$B$1</definedName><definedName name="Local" localSheetId="1">0.5</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$D$10</definedName><definedName name="Twice">_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2)</definedName></definedNames><calcPr calcId="191029"/></workbook>`,
  'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'worksheet', 'worksheets/sheet3.xml'], ['rId9', 'chartsheet', 'chartsheets/sheet1.xml'], ['rId4', 'styles', 'styles.xml'], ['rId5', 'sharedStrings', 'sharedStrings.xml'], ['rId6', 'theme', 'theme/theme1.xml'], ['rId7', 'sheetMetadata', 'metadata.xml']]),
  'xl/theme/theme1.xml': '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>',
  'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="3"><font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font><font><b/><sz val="14"/><color theme="4" tint="0.39997558519241921"/><name val="Calibri"/></font><font><i/><u/><sz val="11"/><color rgb="FFFF0000"/><name val="Arial"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor indexed="13"/><bgColor indexed="64"/></patternFill></fill><fill><gradientFill degree="90"><stop position="0"><color theme="0"/></stop><stop position="1"><color theme="4"/></stop></gradientFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color indexed="64"/></left><right/><top/><bottom style="double"><color rgb="FF0000FF"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf><xf numFmtId="10" fontId="2" fillId="3" borderId="0" xfId="0"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="20" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="2"><cellStyle name="Normal" xfId="0" builtinId="0"/><cellStyle name="Heading 1" xfId="0" builtinId="16"/></cellStyles></styleSheet>`,
  'xl/sharedStrings.xml': `<sst xmlns="${MAIN}" count="9" uniqueCount="8"><si><t>Region</t></si><si><t>Amount</t></si><si><r><rPr><b/></rPr><t>Bold</t></r><r><t xml:space="preserve"> and plain</t></r></si><si><t>Line_x000D_break</t></si><si><t>漢字</t><rPh sb="0" eb="2"><t>カンジ</t></rPh></si><si><t xml:space="preserve">  padded  </t></si><si><t>North</t></si><si><t>South</t></si></sst>`,
  'xl/metadata.xml': `<metadata xmlns="${MAIN}" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`,
  'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}" xmlns:r="${REL}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac" mc:Ignorable="x14ac"><sheetPr><tabColor rgb="FF00B050"/></sheetPr><dimension ref="A1:F11"/><sheetViews><sheetView showGridLines="0" zoomScale="125" workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="B2" sqref="B2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15" x14ac:dyDescent="0.25"/><cols><col min="1" max="1" width="18.7109375" customWidth="1"/><col min="3" max="3" width="9.140625" hidden="1"/></cols><sheetData>
<row r="1" spans="1:6" ht="24" customHeight="1"><c r="A1" t="s" s="3"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Inline</t></is></c><c r="D1" t="b"><v>1</v></c><c r="E1" t="e"><v>#N/A</v></c><c r="F1" t="e"><v>#BLOCKED!</v></c></row>
<row r="2"><c r="A2" t="s"><v>6</v></c><c r="B2" s="1"><v>1250.5</v></c><c r="C2" s="2"><v>45000</v></c><c r="D2" t="e"><f>B2*Rate</f><v>#VALUE!</v></c><c r="E2"><f t="shared" ref="E2:E4" si="0">B2+$B$2</f><v>2501</v></c></row>
<row r="3"><c r="A3" t="s"><v>7</v></c><c r="B3" s="1"><v>99.5</v></c><c r="E3"><f t="shared" si="0"/><v>1350</v></c></row>
<row r="4" hidden="1"><c r="B4"><v>10</v></c><c r="E4"><f t="shared" si="0"/><v>1260.5</v></c></row>
<row r="5"><c r="A5" t="str"><f>_xlfn.CONCAT(A2,"-",A3)</f><v>North-South</v></c><c r="B5"><f>SUM(B2:B4)</f><v>1360</v></c><c r="C5" t="d"><v>2023-03-15T12:00:00</v></c><c r="D5"><f>VDB(2400,300,10,0,1)</f><v>480</v></c></row>
<row r="6"><c r="A6" cm="1"><f t="array" ref="A6:A8">_xlfn.SEQUENCE(3)</f><v>1</v></c><c r="B6"><f t="array" ref="B6:C6">B2:C2*2</f><v>2501</v></c><c r="C6"><v>90000</v></c><c r="E6"><f>SUM(Table1[Amount])</f><v>1360</v></c><c r="F6"><f>[1]Prices!A1*2</f><v>14</v></c></row>
<row r="7"><c r="A7"><v>2</v></c><c r="C7" t="s"><v>5</v></c><c r="F7" s="5"><v>45001</v></c></row>
<row r="8"><c r="A8"><v>3</v></c><c r="B8" t="s"><v>2</v></c><c r="C8" t="s"><v>3</v></c><c r="D8" t="s"><v>4</v></c><c r="F8" s="6"><v>0.75</v></c></row>
<row r="10"><c r="A10" t="str" cm="1"><f t="array" ref="A10:B11">_xlfn.GROUPBY(A2:A3,B2:B3,_xleta.SUM)</f><v>North</v></c><c r="B10"><v>1250.5</v></c></row>
<row r="11"><c r="A11" t="str"><v>South</v></c><c r="B11"><v>99.5</v></c><c r="D11" s="4"><v>0.125</v></c></row>
</sheetData><mergeCells count="1"><mergeCell ref="C7:D7"/></mergeCells><conditionalFormatting sqref="B2:B4"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>100</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="list" sqref="A2:A3"><formula1>"North,South"</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A2" r:id="rId1"/><hyperlink ref="A3" location="'Summary &amp; Notes'!A1" display="Go"/></hyperlinks><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><drawing r:id="rId2"/><tableParts count="1"><tablePart r:id="rId3"/></tableParts></worksheet>`,
  'xl/worksheets/_rels/sheet1.xml.rels': rels([['rId1', 'hyperlink', 'https://example.org/report?id=1&amp;x=2', true], ['rId2', 'drawing', '../drawings/drawing1.xml'], ['rId3', 'table', '../tables/table1.xml']]),
  'xl/tables/table1.xml': `<table xmlns="${MAIN}" id="1" name="Table1" displayName="Table1" ref="A1:B4" totalsRowShown="0"><autoFilter ref="A1:B4"/><tableColumns count="2"><tableColumn id="1" name="Region"/><tableColumn id="2" name="Amount"/></tableColumns><tableStyleInfo name="TableStyleMedium9" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`,
  'xl/worksheets/sheet2.xml': `<worksheet xmlns="${MAIN}"><sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData><row r="1"><c r="A1"><f>Data!B5*Local</f><v>680</v></c><c r="B1"><f>Twice(21)</f><v>42</v></c></row><row r="2"><c r="A2"><v>5</v></c></row><row r="3"><c r="A3"><v>7</v></c></row><row r="4" hidden="1"><c r="A4"><v>100</v></c></row><row r="5"><c r="A5"><f>SUBTOTAL(9,A2:A4)</f><v>12</v></c><c r="B5"><f>SUBTOTAL(109,A2:A4)</f><v>12</v></c><c r="C5"><f>SUM(A2:A4)</f><v>112</v></c></row></sheetData><sheetProtection sheet="1"/><autoFilter ref="A1:A4"><filterColumn colId="0"><customFilters><customFilter operator="lessThan" val="50"/></customFilters></filterColumn></autoFilter><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`,
  'xl/worksheets/sheet3.xml': `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`,
  'xl/vbaProject.bin': 'not code',
  'xl/pivotTables/pivotTable1.xml': `<pivotTableDefinition xmlns="${MAIN}"/>`,
};

const doc = readXlsx(pkgOf(fixture), { id: 'opened-1', name: 'model.xlsx' });
checkSheetDocument(doc);
const data = doc.sheets[0], summary = doc.sheets[1];
same(doc.sheets.map(sheet => [sheet.name, sheet.state ?? 'visible']), [['Data', 'visible'], ['Summary & Notes', 'visible'], ['Hidden', 'hidden']], 'sheets, without the chart sheet');
same([doc.title, doc.active, doc.source?.documentId, doc.font], ['Quarterly model', 1, 'doc-abc', { name: 'Calibri', size: 11 }], 'title, active sheet, document ID and default font');
same(doc.names, [{ name: 'Rate', formula: 'Data!$B$1' }, { name: 'Local', formula: '0.5', sheet: 'Summary & Notes' }, { name: '_xlnm.Print_Area', formula: 'Data!$A$1:$D$10', sheet: 'Data' }, { name: 'Twice', formula: 'LAMBDA(x,x*2)' }], 'defined names in the display form');
const style = (address: string) => doc.styles[data.cells[address]?.s ?? 0];
same(style('A1'), { font: { bold: true, size: 14, color: '#8faadc' }, fill: { color: '#ffff00' }, border: { left: { style: 'thin', color: '#000000' }, bottom: { style: 'double', color: '#0000ff' } }, align: { horizontal: 'center', vertical: 'top', wrap: true } }, 'theme font colour with tint, indexed fill, borders and alignment');
same([style('B2').numFmt, style('C2'), style('F7').numFmt, style('D11')], ['"$"#,##0.00', { numFmt: 'm/d/yyyy', numFmtId: 14 }, 'yyyy\\-mm\\-dd', { numFmt: '0.00%', numFmtId: 10, font: { name: 'Arial', italic: true, underline: 'single', color: '#ff0000' } }], 'custom, regional and built-in number formats');
same([data.cells.A1.v, data.cells.C1.v, data.cells.D1.v, data.cells.E1.v, data.cells.F1.v], ['Region', 'Inline', true, { e: '#N/A' }, { e: '#N/A' }], 'shared, inline, boolean and error values');
same([data.cells.B8.v, data.cells.C8.v, data.cells.D8.v, data.cells.C7.v], ['Bold and plain', 'Line\rbreak', '漢字', '  padded  '], 'rich text joined, escapes read, phonetic guide left out, spaces kept');
same([data.cells.E3.f, data.cells.E4.f, data.cells.E3.legacy], ['B3+$B$2', 'B4+$B$2', true], 'shared formulas moved to each cell');
same([data.cells.A5.f, data.cells.A6.f, data.cells.A7, data.cells.C6], ['CONCAT(A2,"-",A3)', 'SEQUENCE(3)', undefined, undefined], 'file prefixes removed; cached spill values dropped');
same([data.cells.D5.kept, data.cells.F6.kept, data.cells.A10.kept], [480, 14, [['North', 1250.5], ['South', 99.5]]], 'values kept for functions and forms not here yet');
same([data.cells.E6.f, data.cells.E6.kept], ['SUM(Table1[Amount])', undefined], 'a table reference is read, so its value is computed, not kept');
check(typeof data.cells.C5.v === 'number' && Math.abs((data.cells.C5.v as number) - 45000.5) < 1e-9, `an ISO date cell is a date value (${data.cells.C5.v})`);
same([data.cells.A2.link, data.cells.A3.link], ['https://example.org/report?id=1&x=2', "#'Summary & Notes'!A1"], 'external and internal links');
same([data.freeze, data.gridlines, data.zoom, data.tabColor, data.merges], [{ rows: 1, columns: 1 }, false, 125, '#00b050', ['C7:D7']], 'view settings, tab colour and merges');
same([data.columns?.['0'], data.columns?.['2'], data.rows?.['0'], data.rows?.['3']], [{ size: 18.7109375 }, { size: 9.140625, hidden: true }, { size: 24 }, { hidden: true }], 'column widths, hidden column, row height, hidden row');
same(data.tables, [{ name: 'Table1', ref: 'A1:B4', header: true, columns: ['Region', 'Amount'], style: 'TableStyleMedium9' }], 'tables');
same(summary.filter, 'A1:A4', 'filter area');
{
  // The filter's rule is kept, and the row it hid is filtered (not hidden by hand), so SUBTOTAL 9 leaves it out.
  const local = doc.sheets.find(item => item.name !== 'Data' && item.filter)!;
  same(local.filterRules, { '0': { conditions: [{ kind: 'lt', value: '50' }] } }, 'the file\'s filter rule (less than 50) is kept');
  same(local.rows?.['3'], { filtered: true }, 'the row the filter hid is marked filtered');
}

const fidelity = Object.fromEntries((doc.fidelity ?? []).map(note => [note.part, [note.status, note.count]]));
same({
  'Chart sheets': fidelity['Chart sheets'], 'Macros': fidelity.Macros, 'Pivot tables': fidelity['Pivot tables'], 'Named cell styles': fidelity['Named cell styles'],
  'Mixed formatting inside a cell': fidelity['Mixed formatting inside a cell'], 'Gradient fills': fidelity['Gradient fills'], 'Conditional formatting': fidelity['Conditional formatting'],
  'Data validation': fidelity['Data validation'], 'Charts, pictures and shapes': fidelity['Charts, pictures and shapes'], 'Errors not known here': fidelity['Errors not known here'],
  'Older array formulas': fidelity['Older array formulas'], 'Functions not here yet': fidelity['Functions not here yet'], 'Formula forms not read yet': fidelity['Formula forms not read yet'],
  'Filter rules': fidelity['Filter rules'], 'Sheet protection': fidelity['Sheet protection'], 'Print areas and titles': fidelity['Print areas and titles'],
}, {
  'Chart sheets': ['not-kept', 1], 'Macros': ['not-kept', 1], 'Pivot tables': ['read-only', 1], 'Named cell styles': ['not-kept', 1],
  'Mixed formatting inside a cell': ['not-kept', 1], 'Gradient fills': ['not-kept', 1], 'Conditional formatting': ['kept', 1],
  'Data validation': ['kept', 1], 'Charts, pictures and shapes': ['not-kept', 1], 'Errors not known here': ['read-only', 1],
  'Older array formulas': ['kept', 1], 'Functions not here yet': ['read-only', 2], 'Formula forms not read yet': ['read-only', 1],
  'Filter rules': undefined, 'Sheet protection': ['not-kept', 1], 'Print areas and titles': ['read-only', 1],
}, 'fidelity table');
// The list rule is kept as the file says: no allowBlank and no showErrorMessage, so any value is taken and marked.
same(doc.sheets[0].validations, [{ areas: ['A2:A3'], kind: 'list', items: ['North', 'South'], invalid: 'quiet', blank: false }], 'the data validation list is read');
check(!(doc.fidelity ?? []).some(note => /GROUPBY/.test(note.detail)) || (doc.fidelity ?? []).some(note => note.part === 'Functions not here yet' && /GROUPBY/.test(note.detail) && /VDB/.test(note.detail)), 'the fidelity note names the missing functions');

// The engine computes the opened document as the file's own app did.
{
  const wb = sheetDocumentWorkbook(doc, { now: () => 46_000 });
  const value = (sheet: string, address: string) => { const m = /^([A-Z]+)(\d+)$/.exec(address)!; return wb.get(sheet, Number(m[2]) - 1, m[1].charCodeAt(0) - 65).value; };
  same([value('Data', 'E2'), value('Data', 'E3'), value('Data', 'E4'), value('Data', 'B5'), value('Data', 'A5')], [2501, 1350, 1260.5, 1360, 'North-South'], 'shared formulas and functions compute');
  same([value('Data', 'A6'), value('Data', 'A7'), value('Data', 'A8'), value('Data', 'B6'), value('Data', 'C6')], [1, 2, 3, 2501, 90000], 'dynamic and older array formulas spill');
  same([value('Data', 'D5'), value('Data', 'F6'), value('Data', 'A10'), value('Data', 'B11')], [480, 14, 'North', 99.5], 'kept values show for missing functions and unread forms');
  same(value('Data', 'E6'), 1360, 'a table column reference sums the table’s data rows, the hidden row too');
  check(/VDB/.test(wb.get('Data', 4, 3).note ?? ''), 'a kept value says why');
  check(typeof value('Data', 'D2') === 'object', 'B2*Rate reads the text in B1 as an error (#VALUE!), as the file’s app does');
  same([value('Summary & Notes', 'A1'), value('Summary & Notes', 'B1')], [680, 42], 'sheet-scoped name and a workbook LAMBDA name');
  same([value('Summary & Notes', 'A5'), value('Summary & Notes', 'B5'), value('Summary & Notes', 'C5')], [12, 12, 112], 'rows hidden by the filter are filtered out for SUBTOTAL');
}

// ---------- 1904 dates ----------
{
  const parts = { ...fixture };
  parts['xl/workbook.xml'] = parts['xl/workbook.xml'].replace('<workbookPr/>', '<workbookPr date1904="1"/>');
  parts['xl/worksheets/sheet3.xml'] = `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" s="5"><v>43539</v></c><c r="B1" s="6"><v>0.5</v></c><c r="C1" t="d" s="5"><v>2023-03-16</v></c><c r="D1"><v>43539</v></c></row></sheetData></worksheet>`;
  const hidden = readXlsx(pkgOf(parts), { id: 'opened-2' }).sheets[2];
  same([hidden.cells.A1.v, hidden.cells.B1.v, hidden.cells.C1.v, hidden.cells.D1.v], [45001, 0.5, 45001, 43539], '1904 dates move to the 1900 count; times and plain numbers stay');
}

// ---------- writing, and reading our own file back ----------
{
  const written = writeXlsx(doc, { now: new Date('2026-12-08T10:00:00Z') });
  const parts = Object.fromEntries(written.parts);
  const sheet1 = parts['xl/worksheets/sheet1.xml'];
  check(sheet1.includes('<c r="A6" cm="1"><f t="array" ref="A6:A8">_xlfn.SEQUENCE(3)</f><v>1</v></c>'), 'a spilling formula is written as a dynamic array with its area');
  check(/<c r="A7"><v>2<\/v><\/c>/.test(sheet1), 'the cells a spill fills carry its values');
  check(sheet1.includes('<f>VDB(2400,300,10,0,1)</f><v>480</v>'), 'a formula with a missing function keeps its saved value');
  check(sheet1.includes('<f>[1]Prices!A1*2</f><v>14</v>'), 'a formula not read here is written back as it was');
  check(sheet1.includes('<f>SUM(Table1[Amount])</f><v>1360</v>'), 'a table formula is written in the file form with its result');
  check(sheet1.includes('<c r="A5" t="str"><f>_xlfn.CONCAT(A2,"-",A3)</f><v>North-South</v></c>'), 'newer functions get their prefix back; text results are typed');
  check(Boolean(parts['xl/metadata.xml']?.includes('fDynamic="1"')), 'dynamic array metadata is written');
  check(parts['docProps/custom.xml'].includes('<vt:lpwstr>opened-1</vt:lpwstr>'), 'the document ID is in the custom properties');
  check(parts['xl/workbook.xml'].includes('<definedName name="Twice">_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2)</definedName>'), 'names are written in the file form');
  check(parts['xl/workbook.xml'].includes('fullCalcOnLoad="1"'), 'the opening app recalculates');
  const back = readXlsx(pkgOf(parts), { id: 'opened-3' });
  for (const [index, sheet] of doc.sheets.entries()) {
    const other = back.sheets[index];
    same(other.name, sheet.name, `sheet ${index} name round trip`);
    for (const key of ['freeze', 'gridlines', 'zoom', 'tabColor', 'merges', 'filter', 'tables', 'columns', 'rows', 'state'] as const) same(other[key], sheet[key], `${sheet.name} ${key} round trip`);
    const cells = (target: typeof sheet, styles: typeof doc.styles) => Object.fromEntries(Object.entries(target.cells).map(([address, cell]) => [address, { ...cell, s: undefined, style: styles[cell.s ?? 0] }]));
    const before = cells(sheet, doc.styles), after = cells(other, back.styles);
    for (const address of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const a = before[address], b = after[address];
      // Formulas from the file keep their kind: plain formulas stay plain (legacy) and arrays stay arrays.
      same(b ? { ...b, legacy: b.legacy } : b, a ? { ...a, legacy: a.legacy } : a, `${sheet.name}!${address} round trip`);
    }
  }
  same(back.names, doc.names, 'names round trip');
  same([back.title, back.active, back.source?.documentId], [doc.title, doc.active, 'opened-1'], 'title, active sheet and ID round trip');
}

// ---------- dynamic formulas typed here ----------
{
  const made = emptySheetDocument('made-1', 'Made here');
  const cells = made.sheets[0].cells;
  cells.A1 = { v: 1 }; cells.A2 = { v: 2 }; cells.A3 = { v: 3 };
  cells.B1 = { f: 'SUM(A1:A3)' };
  cells.B2 = { f: 'SUM(A1:A3*2)' };
  cells.B3 = { f: 'A1:A3*10' };
  cells.C1 = { f: 'XLOOKUP(2,A1:A3,A1:A3)' };
  cells.C2 = { f: 'LET(x,A1,x+1)' };
  const parts = Object.fromEntries(writeXlsx(made).parts);
  const sheet = parts['xl/worksheets/sheet1.xml'];
  check(sheet.includes('<c r="B1"><f>SUM(A1:A3)</f><v>6</v></c>'), 'a formula older apps compute the same way is written plainly');
  check(sheet.includes('<c r="B2" cm="1"><f t="array" ref="B2">SUM(A1:A3*2)</f><v>12</v></c>'), 'a formula older apps would compute differently is written as a one-cell dynamic array');
  check(sheet.includes('<f t="array" ref="B3:B5">A1:A3*10</f>'), 'a spilling formula is written with its whole area');
  check(sheet.includes('<f>_xlfn.XLOOKUP(2,A1:A3,A1:A3)</f><v>2</v>') && sheet.includes('<f>_xlfn.LET(_xlpm.x,A1,_xlpm.x+1)</f><v>2</v>'), 'newer functions and LET names carry their prefixes');
  const back = readXlsx(pkgOf(parts), { id: 'made-2' });
  const wb = sheetDocumentWorkbook(back);
  same([wb.get('Sheet1', 0, 1).value, wb.get('Sheet1', 1, 1).value, wb.get('Sheet1', 3, 1).value, wb.get('Sheet1', 4, 1).value], [6, 12, 20, 30], 'our file computes the same when read back');
}

// ---------- zip packages in the server ----------
{
  const { bytes, fidelity: saved } = await saveXlsxFile(doc, { now: new Date('2026-12-08T10:00:00Z') });
  check(bytes.readUInt32LE(0) === 0x04034b50 && bytes.length < 20_000, `the saved file is a compressed zip (${bytes.length} bytes)`);
  check(saved.some(note => note.part === 'Dynamic array formulas'), 'saving reports what it wrote');
  const reopened = openSheetFile(bytes, 'model.xlsx', 'opened-4');
  same([reopened.sheets.length, reopened.source?.format, reopened.source?.documentId, reopened.source?.sha256?.length], [3, 'xlsx', 'opened-1', 64], 'a saved file opens again with its ID and checksum');
  const stored = Buffer.from(storedZip(Object.entries(fixture)));
  same(openSheetFile(stored, 'model.xlsx', 'opened-5').sheets[0].cells.E3.f, 'B3+$B$2', 'an uncompressed package opens');
  let refused = '';
  try { zipPackage(Buffer.from('not a zip at all')); } catch (problem) { refused = (problem as Error).message; }
  check(/not a readable package/.test(refused), `a broken package is refused in words (${refused})`);
}

// ---------- size ----------
{
  const big = emptySheetDocument('big', 'Big');
  const cells = big.sheets[0].cells;
  for (let row = 0; row < 50_000; row++) { cells[`A${row + 1}`] = { v: row }; cells[`B${row + 1}`] = { v: `Item ${row % 500}` }; cells[`C${row + 1}`] = { f: `A${row + 1}*2` }; }
  const started = performance.now();
  const parts = writeXlsx(big).parts;
  const wrote = performance.now() - started;
  const back = readXlsx(pkgOf(Object.fromEntries(parts)), { id: 'big-2' });
  const total = performance.now() - started;
  same(Object.keys(back.sheets[0].cells).length, 150_000, '150,000 cells round trip');
  check(total < 15_000, `150,000 cells write and read in ${Math.round(wrote)} + ${Math.round(total - wrote)} ms (limit 15 s)`);
  console.log(`  150,000 cells: write ${Math.round(wrote)} ms, read ${Math.round(total - wrote)} ms`);
}

assert.deepEqual(failures, [], `${failures.length} sheet file checks failed:\n${failures.join('\n')}`);
console.log('sheet files: xml, xlsx reading, writing and round trips pass');
