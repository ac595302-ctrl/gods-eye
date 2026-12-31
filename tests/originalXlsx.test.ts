import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Saving a workbook back into its own file (21 Dec 2026). The workbook is written by hand from ECMA-376, with parts this
// app does not know (a chart, a picture, a pivot, a theme, macros, small charts in cells). A person's edits are made with
// the Sheet's own operations; every part they did not touch must come back byte for byte. All data is synthetic.
const { patchXlsx, sheetDifferences } = await import('../src/platform/sheets/shared/files/xlsxPatch');
const { withPartChanges } = await import('../src/platform/studio/originals/server/originalPackage');
const { openSheetFile, zipPackage } = await import('../src/platform/sheets/server/sheetFiles');
const { storedZip } = await import('../src/shared/storedZip');
const ops = await import('../src/platform/sheets/shared/sheetOps');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
const { setNote } = await import('../src/platform/sheets/shared/sheetNotes');
const { sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
type Doc = ReturnType<typeof openSheetFile>;

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const rels = (...items: Array<[string, string, string]>) => `${HEAD}<Relationships xmlns="${PKG}">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.includes(':') ? type : `${REL}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`;
const picture = new Uint8Array(Array.from({ length: 900 }, (_, at) => (at * 37) % 251));
const chart = `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:barChart><c:ser><c:cat><c:strRef><c:f>Berths!$A$2:$A$5</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>Berths!$B$2:$B$5</c:f></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`;
const files: Array<[string, string | Uint8Array]> = [
  ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="png" ContentType="image/png"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>`],
  ['_rels/.rels', rels(['rId1', 'officeDocument', 'xl/workbook.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'])],
  ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Synthetic berths</dc:title><dc:creator>Synthetic writer</dc:creator><dcterms:modified xsi:type="dcterms:W3CDTF">2026-01-01T00:00:00Z</dcterms:modified></cp:coreProperties>`],
  ['xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><fileVersion appName="xl"/><workbookPr codeName="Book"/><bookViews><workbookView xWindow="10" activeTab="0"/></bookViews><sheets><sheet name="Berths" sheetId="3" r:id="rId1"/><sheet name="Chart only" sheetId="4" r:id="rId8"/><sheet name="Notes &amp; rates" sheetId="7" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">Berths!$A$1:$C$6</definedName><definedName name="Rate" localSheetId="2">'Notes &amp; rates'!$B$1</definedName></definedNames><calcPr calcId="191029"/></workbook>`],
  ['xl/_rels/workbook.xml.rels', rels(['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'styles', 'styles.xml'], ['rId4', 'sharedStrings', 'sharedStrings.xml'], ['rId5', 'theme', 'theme/theme1.xml'], ['rId6', 'calcChain', 'calcChain.xml'], ['rId7', 'http://schemas.microsoft.com/office/2006/relationships/vbaProject', 'vbaProject.bin'], ['rId8', 'chartsheet', 'chartsheets/sheet1.xml'], ['rId9', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml'])],
  ['xl/styles.xml', `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0&quot; m&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><color theme="1"/><name val="Aptos"/><family val="2"/><scheme val="minor"/></font><font><b/><sz val="11"/><color theme="1"/><name val="Aptos"/><family val="2"/><scheme val="minor"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><gradientFill degree="90"><stop position="0"><color rgb="FFFFFFFF"/></stop><stop position="1"><color theme="4"/></stop></gradientFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><protection locked="0"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="1"><dxf><font><color rgb="FF9C0006"/></font></dxf></dxfs><extLst><ext uri="{synthetic}"/></extLst></styleSheet>`],
  ['xl/sharedStrings.xml', `${HEAD}<sst xmlns="${MAIN}" count="8" uniqueCount="8"><si><t>Berth</t></si><si><t>Depth</t></si><si><t>North</t></si><si><r><t xml:space="preserve">South </t></r><r><rPr><b/></rPr><t>quay</t></r></si><si><t>East</t></si><si><t>West</t></si><si><t>Total</t></si><si><t>Rate</t></si></sst>`],
  ['xl/theme/theme1.xml', '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Synthetic"/>'],
  ['xl/calcChain.xml', `<calcChain xmlns="${MAIN}"><c r="B6" i="1"/></calcChain>`],
  ['xl/vbaProject.bin', picture.slice(0, 300)],
  ['xl/chartsheets/sheet1.xml', `<chartsheet xmlns="${MAIN}"/>`],
  ['xl/pivotCache/pivotCacheDefinition1.xml', `<pivotCacheDefinition xmlns="${MAIN}"><cacheSource type="worksheet"><worksheetSource ref="A1:C5" sheet="Berths"/></cacheSource></pivotCacheDefinition>`],
  ['xl/worksheets/sheet1.xml', `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac"><sheetPr codeName="One"><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:C6"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"><selection activeCell="B3" sqref="B3"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15" x14ac:dyDescent="0.25"/><cols><col min="1" max="1" width="18.7" customWidth="1" outlineLevel="1"/></cols><sheetData>
<row r="1" spans="1:3" ht="22" customHeight="1" x14ac:dyDescent="0.25"><c r="A1" s="1" t="s"><v>0</v></c><c r="B1" s="1" t="s"><v>1</v></c><c r="C1" s="1"/></row>
<row r="2" spans="1:3"><c r="A2" t="s"><v>2</v></c><c r="B2" s="2"><v>12.5</v></c><c r="C2"><f t="shared" ref="C2:C5" si="0">B2*2</f><v>25</v></c></row>
<row r="3" spans="1:3"><c r="A3" t="s"><v>3</v></c><c r="B3" s="2"><v>9</v></c><c r="C3"><f t="shared" si="0"/><v>18</v></c></row>
<row r="4" spans="1:3"><c r="A4" t="s"><v>4</v></c><c r="B4" s="2"><v>7.25</v></c><c r="C4"><f t="shared" si="0"/><v>14.5</v></c></row>
<row r="5" spans="1:3"><c r="A5" t="s"><v>5</v></c><c r="B5" s="2"><v>11</v></c><c r="C5"><f t="shared" si="0"/><v>22</v></c></row>
<row r="6" spans="1:3"><c r="A6" t="s"><v>6</v></c><c r="B6"><f>SUM(B2:B5)</f><v>39.75</v></c></row>
</sheetData><conditionalFormatting sqref="B2:B5"><cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>8</formula></cfRule></conditionalFormatting><pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><headerFooter><oddHeader>&amp;CSynthetic header</oddHeader></headerFooter><drawing r:id="rId1"/><extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:sparklineGroups xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Berths!B2:B5</xm:f><xm:sqref>D6</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst></worksheet>`],
  ['xl/worksheets/_rels/sheet1.xml.rels', rels(['rId1', 'drawing', '../drawings/drawing1.xml'], ['rId2', 'pivotTable', '../pivotTables/pivotTable1.xml'])],
  ['xl/pivotTables/pivotTable1.xml', `<pivotTableDefinition xmlns="${MAIN}" name="P"/>`],
  ['xl/drawings/drawing1.xml', '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>3</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>20</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to></xdr:twoCellAnchor></xdr:wsDr>'],
  ['xl/drawings/_rels/drawing1.xml.rels', rels(['rId1', 'chart', '../charts/chart1.xml'], ['rId2', 'image', '../media/image1.png'])],
  ['xl/charts/chart1.xml', chart],
  ['xl/media/image1.png', picture],
  ['xl/worksheets/sheet2.xml', `${HEAD}<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="s"><v>7</v></c><c r="B1"><v>3</v></c><c r="C1" s="3"><v>46000</v></c></row></sheetData><sheetProtection sheet="1" objects="1"/></worksheet>`],
];
const original = Buffer.from(storedZip(files));
const partsOf = (bytes: Buffer) => { const pkg = zipPackage(bytes); return new Map(pkg.names.map(name => [name, Buffer.from(pkg.read(name)!)])); };
const text = (parts: Map<string, Buffer>, name: string) => parts.get(name)?.toString('utf8') ?? '';
const was = partsOf(original);
const open = () => openSheetFile(original, 'berths.xlsx', 'doc-1');

/** Makes a person's edits, saves into the file, and checks that it reads back as the document. */
async function save(edit: (doc: Doc) => void, changedParts: string[]) {
  const doc = open();
  edit(doc);
  const { changes, losses } = patchXlsx(zipPackage(original), doc, { now: new Date('2026-12-21T10:00:00Z') });
  const bytes = await withPartChanges(original, changes), parts = partsOf(bytes);
  const saved = openSheetFile(bytes, 'berths.xlsx', 'doc-1');
  assert.deepEqual(sheetDifferences(saved, doc), { serious: [], minor: [] });
  const differs = [...new Set([...was.keys(), ...parts.keys()])].filter(name => !was.get(name)?.equals(parts.get(name) ?? Buffer.alloc(0)) || !parts.has(name)).sort();
  assert.deepEqual(differs, changedParts.sort(), 'only the parts that had to change are written');
  return { doc, saved, parts, bytes, losses };
}
const CALC = ['[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/calcChain.xml', 'xl/workbook.xml'];

// Nothing changed: no part is written.
{ const { losses } = await save(() => undefined, []); assert.deepEqual(losses, []); }

// One value typed: its own row, the results that follow from it, and nothing else of the file.
{
  const { parts, saved, losses } = await save(doc => { ops.enterText(doc, 's1', [{ row: 2, column: 1, raw: '10' }]); }, [...CALC, 'xl/worksheets/sheet1.xml']);
  const sheet = text(parts, 'xl/worksheets/sheet1.xml'), before = text(was, 'xl/worksheets/sheet1.xml');
  assert.match(sheet, /<c r="B3" s="2"><v>10<\/v><\/c>/);
  assert.match(sheet, /<c r="A3" t="s"><v>3<\/v><\/c>/, 'text with mixed formatting beside it stays as it was');
  assert.match(sheet, /<f>SUM\(B2:B5\)<\/f><v>40.75<\/v>/);
  for (const row of ['1', '2', '4', '5']) { const own = new RegExp(`<row r="${row}"[^]*?</row>`).exec(before)![0]; assert.ok(sheet.includes(own), `row ${row} stays character for character`); }
  assert.equal(sheet.slice(sheet.indexOf('</sheetData>')), before.slice(before.indexOf('</sheetData>')), 'everything after the cells stays');
  assert.match(text(parts, 'xl/workbook.xml'), /<calcPr calcId="191029" fullCalcOnLoad="1"\/>/);
  assert.deepEqual(losses, []); assert.equal(saved.sheets[0].cells.B3.v, 10);
}

// A look: the file's own format stays under it (its gradient, its protection, its theme colour).
{
  const { parts } = await save(doc => { ops.styleAreas(doc, 's1', [{ top: 0, left: 0, bottom: 0, right: 0 }], style => ({ ...style, font: { ...style.font, italic: true } }), 'Italic'); }, [...CALC, 'xl/styles.xml', 'xl/worksheets/sheet1.xml']);
  const styles = text(parts, 'xl/styles.xml');
  assert.match(styles, /<fonts count="3">/); assert.match(styles, /<font><b\/><i\/><sz val="11"\/><color theme="1"\/><name val="Aptos"\/><family val="2"\/><scheme val="minor"\/><\/font><\/fonts>/);
  assert.match(styles, /<cellXfs count="5">/); assert.match(styles, /<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><protection locked="0"\/><\/xf><\/cellXfs>/);
  assert.match(text(parts, 'xl/worksheets/sheet1.xml'), /<c r="A1" s="4" t="s"><v>0<\/v><\/c>/);
}

// A row put in: the chart, the picture's place, the small chart and the pivot's source follow their rows.
{
  const { parts, doc } = await save(doc => { shiftCells(doc, { sheet: 's1', axis: 'rows', at: 2, count: 1 }); ops.enterText(doc, 's1', [{ row: 2, column: 0, raw: 'New berth' }, { row: 2, column: 1, raw: '6' }]); },
    [...CALC, 'xl/charts/chart1.xml', 'xl/drawings/drawing1.xml', 'xl/pivotCache/pivotCacheDefinition1.xml', 'xl/worksheets/sheet1.xml']);
  assert.match(text(parts, 'xl/charts/chart1.xml'), /Berths!\$A\$2:\$A\$6/); assert.match(text(parts, 'xl/charts/chart1.xml'), /Berths!\$B\$2:\$B\$6/);
  assert.match(text(parts, 'xl/drawings/drawing1.xml'), /<xdr:row>4<\/xdr:row>[^]*<xdr:row>21<\/xdr:row>/);
  assert.match(text(parts, 'xl/pivotCache/pivotCacheDefinition1.xml'), /ref="A1:C6"/);
  const sheet = text(parts, 'xl/worksheets/sheet1.xml');
  assert.match(sheet, /<xm:f>Berths!B2:B6<\/xm:f><xm:sqref>D7<\/xm:sqref>/);
  assert.match(sheet, /<c r="A4" t="s"><v>3<\/v><\/c>/, 'the mixed text moved down with its row');
  assert.equal(doc.sheets[0].cells.B7.f, 'SUM(B2:B6)');
}

// Sheets renamed, added and put in order; the sheet that is only a chart stays; names keep their sheet.
{
  const { parts, saved } = await save(doc => { ops.renameSheet(doc, 's1', 'Quay depths'); ops.addSheet(doc, 'snew1'); ops.enterText(doc, 'snew1', [{ row: 0, column: 0, raw: 'Added' }, { row: 1, column: 0, raw: "=SUM('Quay depths'!B2:B5)" }]); ops.moveSheet(doc, 's2', 0); },
    [...CALC, 'xl/charts/chart1.xml', 'xl/pivotCache/pivotCacheDefinition1.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet3.xml']);
  const workbook = text(parts, 'xl/workbook.xml');
  assert.deepEqual([...workbook.matchAll(/<sheet name="([^"]+)" sheetId="(\d+)"/g)].map(item => [item[1], item[2]]), [['Notes &amp; rates', '7'], ['Quay depths', '3'], ['Chart only', '4'], ['Sheet3', '8']]);
  assert.match(workbook, /<definedName name="_xlnm.Print_Area" localSheetId="1">'?Quay depths'?!\$A\$1:\$C\$6<\/definedName>/); assert.match(workbook, /<definedName name="Rate" localSheetId="0">/);
  assert.match(text(parts, 'xl/charts/chart1.xml'), /'Quay depths'!\$A\$2:\$A\$5/);
  assert.equal(saved.sheets[2].cells.A2.v, 39.75);
}

// A sheet taken away says what went with it.
{
  const doc = open(); ops.removeSheet(doc, 's1');
  const { changes, losses } = patchXlsx(zipPackage(original), doc);
  const saved = openSheetFile(await withPartChanges(original, changes), 'berths.xlsx', 'doc-1');
  assert.deepEqual(saved.sheets.map(sheet => sheet.name), ['Notes & rates']);
  assert.deepEqual(losses.map(item => item.what), ['Charts and pictures']);
}

// Settings, merged cells, frozen rows, sizes, links, notes, filter, table and formulas that fill more cells.
{
  const { parts, saved, losses } = await save(doc => {
    ops.mergeArea(doc, 's1', { top: 7, left: 0, bottom: 7, right: 2 }); ops.setFreeze(doc, 's1', 1, 0); ops.setLineSizes(doc, 's1', 'rows', [3], 40); ops.setTabColor(doc, 's1', '#336699');
    setNote(doc, 's1', 1, 1, 'Synthetic note'); doc.sheets[0].cells.A2.link = 'https://example.com/berth'; doc.sheets[0].filter = 'A1:C5';
    doc.sheets[1].cells.A3 = { v: 'Name' }; doc.sheets[1].cells.A4 = { v: 'One' }; doc.sheets[1].tables = [{ name: 'Rates', ref: 'A3:A4', header: true, columns: ['Name'] }];
    doc.sheets[1].cells.E1 = { f: 'SEQUENCE(3)' };
  }, [...CALC, 'xl/worksheets/sheet1.xml', 'xl/worksheets/_rels/sheet1.xml.rels', 'xl/comments1.xml', 'xl/drawings/vmlDrawing1.vml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/_rels/sheet2.xml.rels', 'xl/tables/table1.xml', 'xl/metadata.xml']);
  const sheet = text(parts, 'xl/worksheets/sheet1.xml');
  assert.deepEqual([...sheet.matchAll(/<(sheetPr|dimension|sheetViews|sheetFormatPr|cols|sheetData|autoFilter|mergeCells|conditionalFormatting|hyperlinks|pageMargins|headerFooter|drawing|legacyDrawing|extLst)[ />]/g)].map(item => item[1]),
    ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'autoFilter', 'mergeCells', 'conditionalFormatting', 'hyperlinks', 'pageMargins', 'headerFooter', 'drawing', 'legacyDrawing', 'extLst'], 'elements in the format’s order');
  assert.match(sheet, /<sheetPr codeName="One"><tabColor rgb="FF336699"\/><pageSetUpPr fitToPage="1"\/><\/sheetPr>/); assert.match(sheet, /outlineLevel="1"/, 'column groups stay while column sizes do');
  assert.match(text(parts, 'xl/worksheets/sheet2.xml'), /<c r="E1" cm="1"><f t="array" ref="E1:E3">_xlfn.SEQUENCE\(3\)<\/f><v>1<\/v><\/c>/); assert.match(text(parts, 'xl/worksheets/sheet2.xml'), /<sheetProtection sheet="1" objects="1"\/>/);
  assert.equal(saved.sheets[0].cells.B2.note?.text, 'Synthetic note'); assert.equal(saved.sheets[1].tables?.[0].name, 'Rates'); assert.deepEqual(losses, []);
  assert.equal(sheetDocumentWorkbook(saved).get('Notes & rates', 2, 4).value, 3);
}
// The rule that colours cells changes: its look goes beside the file's own looks.
{
  const { parts } = await save(doc => { doc.sheets[0].formatRules = [{ areas: ['B2:B5'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '10' }, style: { fill: '#ffeeaa', numFmt: '0.000' } }]; }, ['xl/styles.xml', 'xl/worksheets/sheet1.xml']);
  assert.match(text(parts, 'xl/styles.xml'), /<dxfs count="2"><dxf><font><color rgb="FF9C0006"\/><\/font><\/dxf><dxf><numFmt numFmtId="165" formatCode="0.000"\/><fill>/);
  assert.match(text(parts, 'xl/worksheets/sheet1.xml'), /<cfRule type="cellIs" dxfId="1"/);
}
// The title in the file's details; the writer's name stays.
{ const { parts } = await save(doc => { ops.setTitle(doc, 'New <title>'); }, ['docProps/core.xml']); assert.match(text(parts, 'docProps/core.xml'), /<dc:title>New &lt;title&gt;<\/dc:title><dc:creator>Synthetic writer<\/dc:creator>.*2026-12-21T10:00:00Z/); }
// Many random edits, each saved into the file that the last save made: it always reads back as the document, and what
// this app does not know is still there at the end.
{
  let seed = 20261221;
  const pick = (count: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % count; };
  let bytes = original, doc = open(), rounds = 0;
  for (let round = 0; round < 60; round++) {
    const sheet = doc.sheets[pick(doc.sheets.length)], at = pick(7), column = pick(4);
    const edits: Array<() => void> = [
      () => { ops.enterText(doc, sheet.id, [{ row: at, column, raw: String(pick(100) / 4) }]); },
      () => { ops.enterText(doc, sheet.id, [{ row: at, column, raw: `Text <${round}> & more` }]); },
      () => { ops.enterText(doc, sheet.id, [{ row: at + 1, column: column + 1, raw: '=A1&"x"' }]); },
      () => { ops.styleAreas(doc, sheet.id, [{ top: at, left: 0, bottom: at + 1, right: column }], style => ({ ...style, font: { ...style.font, bold: true, size: 9 + pick(5) } }), 'Look'); },
      () => { shiftCells(doc, { sheet: sheet.id, axis: pick(2) ? 'rows' : 'columns', at, count: 1 + pick(2) }); },
      () => { shiftCells(doc, { sheet: sheet.id, axis: pick(2) ? 'rows' : 'columns', at: 1 + pick(5), count: -1 }); },
      () => { ops.clearAreas(doc, sheet.id, [{ top: at, left: column, bottom: at, right: column + 1 }], 'all'); },
      () => { setNote(doc, sheet.id, at, column, pick(3) ? `Note ${round}` : ''); },
      () => { ops.setLineSizes(doc, sheet.id, pick(2) ? 'rows' : 'columns', [at], 10 + pick(40)); },
    ];
    for (let n = 0; n <= pick(3); n++) edits[pick(edits.length)]();
    const { changes } = patchXlsx(zipPackage(bytes), doc);
    bytes = await withPartChanges(bytes, changes);
    const saved = openSheetFile(bytes, 'berths.xlsx', 'doc-1');
    assert.deepEqual(sheetDifferences(saved, doc), { serious: [], minor: [] }, `round ${round}`);
    // Half of the time the person goes on from the file, half of the time from the open document.
    if (pick(2)) doc = saved;
    rounds++;
  }
  const parts = partsOf(bytes);
  for (const name of ['xl/media/image1.png', 'xl/vbaProject.bin', 'xl/theme/theme1.xml', 'xl/pivotTables/pivotTable1.xml', 'xl/chartsheets/sheet1.xml', 'xl/sharedStrings.xml']) assert.ok(was.get(name)!.equals(parts.get(name)!), name);
  assert.equal(rounds, 60);
}
assert.equal(createHash('sha256').update(was.get('xl/media/image1.png')!).digest('hex'), createHash('sha256').update(picture).digest('hex'));
console.log('A workbook is saved into its own file: only what changed is written, and what this app does not know stays.');
