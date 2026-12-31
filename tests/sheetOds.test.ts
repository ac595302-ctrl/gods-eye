import assert from 'node:assert/strict';

// OpenDocument spreadsheets for our own Sheet engine (F-407 C1b). The fixture below is hand-written from the OASIS ODF
// 1.3 standard (parts 2 and 3) in the form spreadsheet apps write it: styles by name with parents, data styles with
// maps, repeated rows and cells, merged and covered cells, an array formula, comments, links, named ranges and
// expressions, filter and named data ranges, and view settings. Expected values are worked out by hand from the
// standard and the documented function behaviour; date serials were computed independently (days since 30 Dec 1899).
const { openSheetFile, saveOdsFile, saveXlsxFile, sheetFileFormat } = await import('../src/platform/sheets/server/sheetFiles');
const { readOds } = await import('../src/platform/sheets/shared/files/odsRead');
const { fromOpenFormula, toOpenFormula } = await import('../src/platform/sheets/shared/files/openFormula');
const { writeDataStyle, dataStyleCode } = await import('../src/platform/sheets/shared/files/odfNumberStyles');
const { paragraphsXml, ODF_DECLARATIONS } = await import('../src/platform/sheets/shared/files/odf');
const { emptySheetDocument, sheetDocumentWorkbook, styleIndex } = await import('../src/platform/sheets/shared/sheetDocument');
const { formatValue } = await import('../src/platform/sheets/shared/format');
const { xmlTree } = await import('../src/platform/sheets/shared/xml');
const { storedZip } = await import('../src/shared/storedZip');
const { listZipEntries, readZipEntry } = await import('../src/features/world-map/server/datasets/zipEntries');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const close = (a: unknown, b: number, message: string) => { if (!(typeof a === 'number' && Math.abs(a - b) < 1e-9)) failures.push(`${message}: ${JSON.stringify(a)} ≠ ${b}`); };

const NS = `xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0" xmlns:tableooo="http://openoffice.org/2009/table"`;
const str = (text: string, style = '') => `<table:table-cell${style ? ` table:style-name="${style}"` : ''} office:value-type="string"><text:p>${text}</text:p></table:table-cell>`;
const num = (value: number, style = '') => `<table:table-cell${style ? ` table:style-name="${style}"` : ''} office:value-type="float" office:value="${value}"><text:p>${value}</text:p></table:table-cell>`;
const formula = (of: string, value: number, style = '', extra = '') => `<table:table-cell${style ? ` table:style-name="${style}"` : ''} table:formula="${of.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}" office:value-type="float" office:value="${value}"${extra}><text:p>${value}</text:p></table:table-cell>`;

const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${NS} office:version="1.3">
 <office:font-face-decls><style:font-face style:name="DejaVu Sans" svg:font-family="'DejaVu Sans'"/></office:font-face-decls>
 <office:automatic-styles>
  <style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="2.258cm"/></style:style>
  <style:style style:name="co2" style:family="table-column"><style:table-column-properties style:column-width="4cm"/></style:style>
  <style:style style:name="ro1" style:family="table-row"><style:table-row-properties style:row-height="0.452cm" style:use-optimal-row-height="true"/></style:style>
  <style:style style:name="ro2" style:family="table-row"><style:table-row-properties style:row-height="1cm" style:use-optimal-row-height="false"/></style:style>
  <style:style style:name="ta1" style:family="table" style:master-page-name="Default"><style:table-properties table:display="true" tableooo:tab-color="#FF0000"/></style:style>
  <style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>
  <number:number-style style:name="N2"><number:number number:decimal-places="2" number:min-decimal-places="2" number:min-integer-digits="1" number:grouping="true"/></number:number-style>
  <number:percentage-style style:name="N10"><number:number number:decimal-places="1" number:min-integer-digits="1"/><number:text>%</number:text></number:percentage-style>
  <number:date-style style:name="N37"><number:year number:style="long"/><number:text>-</number:text><number:month number:style="long"/><number:text>-</number:text><number:day number:style="long"/></number:date-style>
  <number:time-style style:name="N40"><number:hours/><number:text>:</number:text><number:minutes number:style="long"/></number:time-style>
  <number:currency-style style:name="N104P0"><number:currency-symbol>$</number:currency-symbol><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"/></number:currency-style>
  <number:currency-style style:name="N104"><style:text-properties fo:color="#ff0000"/><number:text>-</number:text><number:currency-symbol>$</number:currency-symbol><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"/><style:map style:condition="value()&gt;=0" style:apply-style-name="N104P0"/></number:currency-style>
  <style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Heading"><style:table-cell-properties fo:background-color="#DDEBF7" fo:border-bottom="0.06pt solid #000000" style:text-align-source="fix"/><style:paragraph-properties fo:text-align="center"/></style:style>
  <style:style style:name="ce2" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N2"/>
  <style:style style:name="ce3" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N10"/>
  <style:style style:name="ce4" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N37"/>
  <style:style style:name="ce5" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N40"/>
  <style:style style:name="ce6" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N104"/>
  <style:style style:name="ce7" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties fo:wrap-option="wrap" style:vertical-align="middle" style:rotation-angle="45"/></style:style>
  <style:style style:name="ce8" style:family="table-cell" style:parent-style-name="Default"><style:text-properties style:font-name="DejaVu Sans" fo:font-size="12pt" fo:font-style="italic" style:text-underline-style="solid" style:text-underline-type="double" style:text-line-through-style="solid" fo:color="#1F4E79"/></style:style>
 </office:automatic-styles>
 <office:body>
  <office:spreadsheet>
   <table:calculation-settings table:case-sensitive="false" table:use-regular-expressions="false" table:use-wildcards="true"/>
   <table:table table:name="Data" table:style-name="ta1">
    <table:table-column table:style-name="co2" table:default-cell-style-name="Default"/>
    <table:table-column table:style-name="co1" table:number-columns-repeated="2" table:default-cell-style-name="Default"/>
    <table:table-column table:style-name="co1" table:visibility="collapse" table:default-cell-style-name="Default"/>
    <table:table-column table:style-name="co1" table:number-columns-repeated="1020" table:default-cell-style-name="Default"/>
    <table:table-row table:style-name="ro1">${str('Item', 'ce1')}${str('Qty', 'ce1')}${str('Price', 'ce1')}${str('Total', 'ce1')}<table:table-cell table:number-columns-repeated="1020"/></table:table-row>
    <table:table-row table:style-name="ro1">${str('Alpha')}${num(3)}<table:table-cell table:style-name="ce6" office:value-type="currency" office:currency="USD" office:value="2.5"><text:p>$2.50</text:p></table:table-cell>${formula('of:=[.B2]*[.C2]', 7.5, 'ce6')}</table:table-row>
    <table:table-row table:style-name="ro1" table:visibility="filter">${str('Beta')}${num(5)}<table:table-cell table:style-name="ce6" office:value-type="currency" office:currency="USD" office:value="-1"><text:p>-$1.00</text:p></table:table-cell>${formula('of:=[.B3]*[.C3]', -5, 'ce6')}</table:table-row>
    <table:table-row table:style-name="ro1">${str('Gamma')}${num(2)}${num(10, 'ce2')}${formula('of:=[.B4]*[.C4]', 20, 'ce2')}</table:table-row>
    <table:table-row table:style-name="ro1" table:number-rows-repeated="2">${str('same')}<table:table-cell table:number-columns-repeated="2" office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell></table:table-row>
    <table:table-row table:style-name="ro1">${str('Sum')}<table:table-cell table:number-columns-repeated="2"/>${formula('of:=SUM([.D2:.D4])', 22.5)}${formula('of:=COM.MICROSOFT.XLOOKUP("Beta";[.A2:.A4];[.D2:.D4])', -5)}${formula('of:=ORG.OPENOFFICE.WEEKS([.B8];[.B8]+21;0)', 3)}${formula('of:=SUM([Data.A1:Other.A1])', 9)}</table:table-row>
    <table:table-row table:style-name="ro1">
     <table:table-cell table:style-name="ce3" office:value-type="percentage" office:value="0.125"><text:p>12.5%</text:p></table:table-cell>
     <table:table-cell table:style-name="ce4" office:value-type="date" office:date-value="2026-03-15"><text:p>2026-03-15</text:p></table:table-cell>
     <table:table-cell table:style-name="ce5" office:value-type="time" office:time-value="PT14H30M00S"><text:p>14:30</text:p></table:table-cell>
     <table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>TRUE</text:p></table:table-cell>
     <table:table-cell table:formula="of:=1/0" office:value-type="string" office:string-value="" calcext:value-type="error"><text:p>#DIV/0!</text:p></table:table-cell>
     <table:table-cell office:value-type="string"><text:p><text:s text:c="2"/>kept<text:s text:c="2"/></text:p></table:table-cell>
     <table:table-cell office:value-type="string"><text:p>Line one</text:p><text:p>Line  two
       wrapped</text:p></table:table-cell>
     <table:table-cell office:value-type="string"><text:p><text:a xlink:href="https://example.org/page" xlink:type="simple">site</text:a></text:p></table:table-cell>
     <table:table-cell table:style-name="ce8" office:value-type="string"><text:p><text:a xlink:href="#Other.B2">go</text:a></text:p></table:table-cell>
    </table:table-row>
    <table:table-row table:style-name="ro2"><table:table-cell table:style-name="ce7" table:number-columns-spanned="2" table:number-rows-spanned="2" office:value-type="string"><text:p>Merged</text:p></table:table-cell><table:covered-table-cell/></table:table-row>
    <table:table-row table:style-name="ro1"><table:covered-table-cell table:number-columns-repeated="2"/></table:table-row>
    <table:table-row table:style-name="ro1">${formula('of:=[.B2:.B4]*2', 6, '', ' table:number-matrix-columns-spanned="1" table:number-matrix-rows-spanned="3"')}<table:table-cell office:value-type="date" office:date-value="2026-03-15T14:30:00"><text:p>x</text:p></table:table-cell><table:table-cell office:value-type="string"><office:annotation><dc:date>2026-12-08T10:00:00</dc:date><text:p>a comment</text:p></office:annotation><text:p>noted</text:p></table:table-cell></table:table-row>
    <table:table-row table:style-name="ro1">${num(10)}</table:table-row>
    <table:table-row table:style-name="ro1">${num(4)}</table:table-row>
    <table:table-row table:style-name="ro1">${formula('of:=CEILING(-2.5;1)', -2)}${formula('of:=CEILING(-2.5;-1;1)', -3)}${formula('of:=FLOOR(-2.5;2)', -4)}${formula('of:=SUM([.B2]~[.B3];[.B4])', 10)}<table:table-cell table:formula="of:=IF([.A2]=&quot;alpha&quot;;&quot;yes&quot;;&quot;no&quot;)" office:value-type="string" office:string-value="yes"><text:p>yes</text:p></table:table-cell>${formula('of:=Twice+Rate', 126)}</table:table-row>
    <table:table-row table:style-name="ro1" table:number-rows-repeated="1048560"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>
    <table:named-expressions><table:named-range table:name="LocalArea" table:base-cell-address="$Data.$A$1" table:cell-range-address="$Data.$B$2:.$B$4"/></table:named-expressions>
   </table:table>
   <table:table table:name="Other" table:style-name="ta2">
    <table:table-column table:style-name="co1" table:number-columns-repeated="2"/>
    <table:table-row table:style-name="ro1">${num(42)}</table:table-row>
    <table:table-row table:style-name="ro1"><table:table-cell/>${str('target')}</table:table-row>
   </table:table>
   <table:named-expressions>
    <table:named-range table:name="Rate" table:base-cell-address="$Other.$A$1" table:cell-range-address="$Other.$A$1"/>
    <table:named-expression table:name="Twice" table:base-cell-address="$Other.$A$1" table:expression="of:=[$Other.$A$1]*2"/>
    <table:named-range table:name="Across" table:base-cell-address="$Data.$A$1" table:cell-range-address="$Data.$A$1:$Other.$B$2"/>
   </table:named-expressions>
   <table:database-ranges>
    <table:database-range table:name="__Anonymous_Sheet_DB__0" table:target-range-address="Data.A1:Data.D4" table:display-filter-buttons="true"><table:filter><table:filter-condition table:field-number="0" table:value="Alpha" table:operator="="/></table:filter></table:database-range>
    <table:database-range table:name="Lookup" table:target-range-address="'Other'.A1:'Other'.B2" table:contains-header="true"/>
   </table:database-ranges>
  </office:spreadsheet>
 </office:body>
</office:document-content>`;

const styles = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${NS} office:version="1.3">
 <office:font-face-decls><style:font-face style:name="Liberation Sans" svg:font-family="'Liberation Sans'"/></office:font-face-decls>
 <office:styles>
  <style:default-style style:family="table-cell"><style:text-properties style:font-name="Liberation Sans" fo:font-size="10pt"/></style:default-style>
  <style:style style:name="Default" style:family="table-cell"/>
  <style:style style:name="Heading" style:family="table-cell" style:parent-style-name="Default"><style:text-properties fo:font-size="14pt" fo:font-weight="bold"/></style:style>
 </office:styles>
</office:document-styles>`;
const meta = `<?xml version="1.0" encoding="UTF-8"?><office:document-meta ${NS} office:version="1.3"><office:meta><dc:title>Hand-written fixture</dc:title><meta:user-defined meta:name="GodsEyeDocumentId">doc-abc</meta:user-defined></office:meta></office:document-meta>`;
const settings = `<?xml version="1.0" encoding="UTF-8"?><office:document-settings ${NS} office:version="1.3"><office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry>
 <config:config-item config:name="ActiveTable" config:type="string">Data</config:config-item>
 <config:config-item-map-named config:name="Tables">
  <config:config-item-map-entry config:name="Data"><config:config-item config:name="VerticalSplitMode" config:type="short">2</config:config-item><config:config-item config:name="VerticalSplitPosition" config:type="int">1</config:config-item><config:config-item config:name="ZoomValue" config:type="int">120</config:config-item></config:config-item-map-entry>
  <config:config-item-map-entry config:name="Other"><config:config-item config:name="ShowGrid" config:type="boolean">false</config:config-item></config:config-item-map-entry>
 </config:config-item-map-named>
</config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>`;
const manifest = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
const fixture = Buffer.from(storedZip([['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], ['META-INF/manifest.xml', manifest], ['content.xml', content], ['styles.xml', styles], ['meta.xml', meta], ['settings.xml', settings]]));

// ---------- reading the fixture ----------
same(sheetFileFormat(fixture, 'book.ods'), 'ods', 'an .ods file is found by name');
same(sheetFileFormat(fixture, 'book.bin'), 'ods', 'an .ods file is found by its mimetype entry');
const doc = openSheetFile(fixture, 'book.ods', 'ods-1');
const data = doc.sheets[0], other = doc.sheets[1];
const style = (address: string, sheet = data) => doc.styles[sheet.cells[address]?.s ?? 0];
same([doc.title, doc.source?.format, doc.source?.documentId, doc.font, doc.sheets.map(sheet => sheet.name), other.state, data.tabColor], ['Hand-written fixture', 'ods', 'doc-abc', { name: 'Liberation Sans', size: 10 }, ['Data', 'Other'], 'hidden', '#ff0000'], 'workbook, title, document ID, base font and sheets');
same(style('A1'), { font: { size: 14, bold: true }, fill: { color: '#ddebf7' }, border: { bottom: { style: 'thin' } }, align: { horizontal: 'center' } }, 'a style with its named parent');
same([style('C2').numFmt, style('A8').numFmt, style('B8').numFmt, style('C8').numFmt, style('D4').numFmt], ['"$"#,##0.00;[Red]-"$"#,##0.00', '0.0%', 'yyyy-mm-dd', 'h:mm', '#,##0.00'], 'data styles as format codes (with a map for negative numbers)');
same(style('A9'), { align: { wrap: true, vertical: 'center', rotation: 45 } }, 'wrap, vertical alignment and rotation');
same(style('I8'), { font: { name: 'DejaVu Sans', size: 12, italic: true, underline: 'double', strike: true, color: '#1f4e79' } }, 'font face, size, posture, lines and colour');
same([data.cells.D2.f, data.cells.D2.legacy, data.cells.D7.f, data.cells.E7.f], ['B2*C2', true, 'SUM(D2:D4)', 'XLOOKUP("Beta",A2:A4,D2:D4)'], 'formulas translated from OpenFormula');
close(data.cells.B8.v, 46096, 'a date value'); close(data.cells.C8.v, 0.6041666666666666, 'a time value');
same([data.cells.A8.v, data.cells.D8.v, data.cells.E8.v, data.cells.E8.f, data.cells.F8.v, data.cells.G8.v], [0.125, true, { e: '#DIV/0!' }, '1/0', '  kept  ', 'Line one\nLine two wrapped'], 'percent, boolean, error, kept spaces and paragraphs');
same([data.cells.H8.v, data.cells.H8.link, data.cells.I8.link], ['site', 'https://example.org/page', "#Other!B2"], 'links out of the workbook and into it');
same([data.merges, data.rows?.['8'], data.rows?.['2'], data.columns?.['3'], data.freeze, data.zoom, other.gridlines, doc.active], [['A9:B10'], { size: 28.35 }, { filtered: true }, { hidden: true }, { rows: 1, columns: 0 }, 120, false, 0], 'merges, row height, filtered and hidden lines, frozen panes, zoom, grid lines');
close(data.columns?.['0']?.size, 20.88, 'a column width in characters (4 cm = 151.18 px; (151.18 - 5) / 7)');
close(data.defaultColumnWidth, 11.48, 'the most common column width is the default');
same([data.cells.A5.v, data.cells.A6.v, data.cells.B6.v, data.cells.C6.v, Object.keys(data.cells).filter(key => /^[A-Z]+(1[6-9]|[2-9]\d|\d{3,})$/.test(key))], ['same', 'same', 1, 1, []], 'repeated rows and cells, and no cells from the empty repeated rows');
same([data.cells.A11.f, data.cells.A11.legacy, data.cells.A12, data.cells.A13], ['B2:B4*2', undefined, undefined, undefined], 'an array formula owns its area');
same([style('B11').numFmt, data.cells.C11.v], ['yyyy-mm-dd hh:mm:ss', 'noted'], 'a date without a format gets one; a comment is not the cell text');
same([data.filter, other.tables, data.cells.A14.f, data.cells.B14.f, data.cells.C14.f, data.cells.D14.f], ['A1:D4', [{ name: 'Lookup', ref: 'A1:B2', header: true, columns: ['42', 'Column2'], buttons: false }], 'CEILING.MATH(-2.5,1)', 'CEILING(-2.5,-1)', 'FLOOR.MATH(-2.5,2)', 'SUM((B2,B3),B4)'], 'filter area, named data range (no filter buttons in the file, so none shown), rounding modes and a union');
same(doc.names, [{ name: 'LocalArea', formula: 'Data!$B$2:$B$4', sheet: 'Data' }, { name: 'Rate', formula: 'Other!$A$1' }, { name: 'Twice', formula: 'Other!$A$1*2' }], 'named ranges and expressions (one across sheets is left out)');
same([data.cells.F7.kept, data.cells.G7.kept, data.cells.G7.f], [3, 9, 'of:=SUM([Data.A1:Other.A1])'], 'formulas not computed here keep their saved values');
{
  const wb = sheetDocumentWorkbook(doc);
  const value = (address: string) => { const m = /^([A-Z]+)(\d+)$/.exec(address)!; return wb.get('Data', Number(m[2]) - 1, m[1].charCodeAt(0) - 65).value; };
  same([value('D2'), value('D3'), value('D7'), value('E7'), value('F7'), value('G7'), value('A11'), value('A12'), value('A13')], [7.5, -5, 22.5, -5, 3, 9, 6, 10, 4], 'the engine computes the file');
  same([value('A14'), value('B14'), value('C14'), value('D14'), value('E14'), value('F14')], [-2, -3, -4, 10, 'yes', 126], 'rounding modes, union, text comparison without case, names');
  same([formatValue(-1, style('C2').numFmt!).text, formatValue(2.5, style('C2').numFmt!).text], ['-$1.00', '$2.50'], 'the map shows negatives as the file did');
}
const parts = Object.fromEntries((doc.fidelity ?? []).map(note => [note.part, note]));
same(['Functions not here yet', 'Formula forms not read yet', 'Array formulas', 'Names not read'].map(part => !!parts[part]), [true, true, true, true], 'the fidelity table names what was not kept');
same([parts.Notes?.status, Object.values(data.cells).filter(cell => cell.note).map(cell => [cell.v, cell.note])], ['kept', [['noted', { text: 'a comment' }]]], 'a cell comment is read as the cell\'s note (its date is not its text)');
same([data.filterRules, parts['Filter rules']], [{ '0': { conditions: [{ kind: 'eq', value: 'Alpha' }] } }, undefined], 'the filter test (first column equals Alpha) is kept');
if (parts['Text comparisons'] || parts['Criteria patterns']) failures.push('a file that compares without case and uses wildcards gets no notes about them');

// ---------- refusals ----------
const refused = (bytes: Buffer, name: string) => { try { openSheetFile(bytes, name, 'x'); return null; } catch (problem) { return (problem as Error).message; } };
same(/password/.test(refused(Buffer.from(storedZip([['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], ['META-INF/manifest.xml', '<m:manifest xmlns:m="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><m:file-entry m:full-path="content.xml"><m:encryption-data/></m:file-entry></m:manifest>'], ['content.xml', 'x']])), 'locked.ods') ?? ''), true, 'a locked file is refused with a clear reason');
same(/text document/.test(refused(Buffer.from(storedZip([['mimetype', 'application/vnd.oasis.opendocument.text'], ['content.xml', '<x/>']])), 'letter.ods') ?? ''), true, 'a text document is refused');

// ---------- data styles ----------
for (const code of ['#,##0.00', '0.0%', '0.00E+00', '# ?/?', 'yyyy-mm-dd hh:mm', '[h]:mm:ss', 'mm:ss.00', '"$"#,##0.00;[Red]-"$"#,##0.00', '0;-0;"zero";@', '000-0000', '#,##0,', 'dddd, mmmm d', '[>100]"big";[<0]"neg";0']) {
  const written = writeDataStyle(code, 'N9')!;
  const tree = xmlTree(`<office:styles ${ODF_DECLARATIONS}>${written.xml}</office:styles>`);
  const back = dataStyleCode('N9', name => tree.children.find(item => item.attrs['style:name'] === name));
  const shown = (text: string) => [1234.5678, -42.25, 0, 46096.6041666].map(value => formatValue(value, text).text);
  same(back && shown(back.code), shown(code), `the format ${code} shows the same after a trip through a data style`);
}
same(paragraphsXml('  two  spaces\tand tab\nnext'), '<text:p><text:s text:c="2"/>two <text:s/>spaces<text:tab/>and tab</text:p><text:p>next</text:p>', 'spaces that ODF would collapse are written as text:s');
same([fromOpenFormula('of:=CEILING([.A1];2;[.B1])'), toOpenFormula('A1#'), toOpenFormula('FLOOR(A1,2)'), fromOpenFormula('msoxl:=SUM(A1:A3)')], [null, null, 'of:=FLOOR([.A1];2;1)', 'SUM(A1:A3)'], 'what OpenFormula cannot say, and the other suite’s own syntax');

// ---------- writing and reading back ----------
{
  const saved = await saveOdsFile(doc, { now: new Date('2026-12-08T12:00:00Z') });
  const entries = listZipEntries(saved.bytes, { entries: 100, entryBytes: 50_000_000 });
  same([entries[0].name, saved.bytes.readUInt16LE(8), saved.bytes.subarray(30, 38).toString(), saved.bytes.subarray(38, 84).toString()], ['mimetype', 0, 'mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], 'mimetype is the first entry, stored, readable at its fixed place');
  for (const entry of entries.filter(item => item.name.endsWith('.xml'))) {
    try { xmlTree(new TextDecoder().decode(readZipEntry(saved.bytes, entry))); } catch (problem) { failures.push(`${entry.name} is not well-formed: ${(problem as Error).message}`); }
  }
  const back = openSheetFile(saved.bytes, 'saved.ods', 'ods-2');
  const d = back.sheets[0];
  same([back.source?.documentId, back.title, back.sheets.map(sheet => sheet.name), back.sheets[1].state, d.tabColor, d.freeze, d.zoom, back.sheets[1].gridlines, d.merges, d.filter], ['ods-1', 'Hand-written fixture', ['Data', 'Other'], 'hidden', '#ff0000', { rows: 1, columns: 0 }, 120, false, ['A9:B10'], 'A1:D4'], 'workbook settings survive');
  for (const address of ['A1', 'C2', 'D2', 'A8', 'B8', 'C8', 'D8', 'E8', 'F8', 'G8', 'H8', 'I8', 'A9', 'A11', 'B11', 'A14', 'B14', 'C14', 'D14', 'F14', 'G7']) {
    const a = data.cells[address], b = d.cells[address];
    same([b?.v, b?.f, b?.link, doc.styles[a?.s ?? 0], back.styles[b?.s ?? 0]], [a?.v, a?.f, a?.link, doc.styles[a?.s ?? 0], doc.styles[a?.s ?? 0]], `cell ${address} survives`);
  }
  same([d.cells.A11.f, d.cells.A11.legacy, d.cells.A12, d.rows?.['8'], d.rows?.['2'], d.columns?.['3']?.hidden, d.filterRules], ['B2:B4*2', undefined, undefined, { size: 28.35 }, { filtered: true }, true, { '0': { conditions: [{ kind: 'eq', value: 'Alpha' }] } }], 'arrays, row heights, filtered rows, hidden columns and filter rules survive');
  close(d.columns?.['0']?.size, 20.88, 'a column width survives');
  same(back.names, doc.names, 'names survive');
  same(back.sheets[1].tables, other.tables, 'named data ranges survive');
  same(saved.fidelity.map(note => note.part).includes('Newer functions'), true, 'saving names newer functions');
}

// ---------- a document made here, through ODS and on to xlsx ----------
{
  const made = emptySheetDocument('made-1', 'Made here');
  const cells = made.sheets[0].cells;
  const money = styleIndex(made.styles, { numFmt: '"$"#,##0.00_);("$"#,##0.00)' });
  cells.A1 = { v: 'n' }; cells.A2 = { v: 3 }; cells.A3 = { v: 1 }; cells.A4 = { v: 2 };
  cells.B1 = { f: 'SORT(A2:A4)' }; cells.C1 = { f: 'SUM(A2:A4*2)', s: money }; cells.D1 = { f: 'LET(x,A2,x*10)' }; cells.E1 = { f: 'TEXTJOIN("-",TRUE,A2:A4)' };
  cells.F1 = { f: 'CEILING(A3*2.5,2)' }; cells.G1 = { f: 'A1#' }; cells.H1 = { v: '=not a formula' }; cells.I1 = { f: "'Second sheet'!A1+1" };
  made.sheets.push({ id: 's2', name: 'Second sheet', cells: { A1: { v: 41 } } });
  const before = sheetDocumentWorkbook(made);
  const values = (wb: ReturnType<typeof sheetDocumentWorkbook>) => ['B1', 'B2', 'B3', 'C1', 'D1', 'E1', 'F1', 'H1', 'I1'].map(address => { const m = /^([A-Z])(\d)$/.exec(address)!; return wb.get('Sheet1', Number(m[2]) - 1, m[1].charCodeAt(0) - 65).value; });
  const expected = values(before);
  same(expected, [1, 2, 3, 12, 30, '3-1-2', 4, '=not a formula', 42], 'the made document computes');
  const ods = await saveOdsFile(made);
  const fromOds = openSheetFile(ods.bytes, 'made.ods', 'made-2');
  same(values(sheetDocumentWorkbook(fromOds)), expected, 'values survive a trip through ODS');
  same([fromOds.sheets[0].cells.B1.f, fromOds.sheets[0].cells.C1.f, fromOds.sheets[0].cells.D1.f, fromOds.sheets[0].cells.G1?.f], ['SORT(A2:A4)', 'SUM(A2:A4*2)', 'LET(x,A2,x*10)', undefined], 'formulas survive; a spill reference is written as its value');
  same(ods.fidelity.find(note => note.part === 'Formulas')?.count, 1, 'the spill reference is named in the save notes');
  const xlsx = await saveXlsxFile(fromOds);
  const fromXlsx = openSheetFile(xlsx.bytes, 'made.xlsx', 'made-3');
  same(values(sheetDocumentWorkbook(fromXlsx)), expected, 'values survive ODS then xlsx');
  same([fromXlsx.source?.documentId], ['made-3'].map(() => 'made-2'), 'the document ID travels into the xlsx file');
}

// ---------- a large sheet ----------
{
  const big = emptySheetDocument('big-1', 'Big');
  const cells = big.sheets[0].cells;
  for (let row = 0; row < 30_000; row++) { cells[`A${row + 1}`] = { v: row }; cells[`B${row + 1}`] = { v: `item ${row}` }; cells[`C${row + 1}`] = { f: `A${row + 1}*2` }; cells[`D${row + 1}`] = { v: row / 7 }; cells[`E${row + 1}`] = { v: row % 2 === 0 }; }
  const started = performance.now();
  const saved = await saveOdsFile(big);
  const back = readOds({ names: listZipEntries(saved.bytes, { entries: 100, entryBytes: 500_000_000 }).map(entry => entry.name), read: name => { const entry = listZipEntries(saved.bytes, { entries: 100, entryBytes: 500_000_000 }).find(item => item.name === name); return entry ? readZipEntry(saved.bytes, entry) : undefined; } }, { id: 'big-2' });
  const elapsed = performance.now() - started;
  same([Object.keys(back.sheets[0].cells).length, back.sheets[0].cells.C30000.f, back.sheets[0].cells.B123.v], [150_000, 'A30000*2', 'item 122'], '150,000 cells survive');
  if (elapsed > 20_000) failures.push(`150,000 cells took ${Math.round(elapsed)} ms to save and read (limit 20 s)`);
}

assert.deepEqual(failures, [], `${failures.length} OpenDocument checks failed:\n${failures.join('\n')}`);
console.log('sheet ods: reading, data styles, OpenFormula, writing and round trips pass');
