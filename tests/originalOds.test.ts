import assert from 'node:assert/strict';

// Saving a workbook back into its own .ods file (21 Dec 2026). The file is written by hand from ODF 1.3 as spreadsheet
// apps write it: repeated rows and cells, heading rows, a row group, a chart, a picture in a cell, mixed text, a form,
// a pivot table and view settings. Synthetic data.
const { patchOds } = await import('../src/platform/sheets/shared/files/odsPatch');
const { sheetDifferences } = await import('../src/platform/sheets/shared/files/xlsxPatch');
const { withPartChanges } = await import('../src/platform/studio/originals/server/originalPackage');
const { openSheetFile, zipPackage } = await import('../src/platform/sheets/server/sheetFiles');
const { ODF_DECLARATIONS } = await import('../src/platform/sheets/shared/files/odf');
const ops = await import('../src/platform/sheets/shared/sheetOps');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
const { setNote } = await import('../src/platform/sheets/shared/sheetNotes');
const { storedZip } = await import('../src/shared/storedZip');
type Doc = ReturnType<typeof openSheetFile>;

const NS = `${ODF_DECLARATIONS} xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:chart="urn:oasis:names:tc:opendocument:xmlns:chart:1.0" xmlns:form="urn:oasis:names:tc:opendocument:xmlns:form:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"`;
const text = (value: string, style = '') => `<table:table-cell${style ? ` table:style-name="${style}"` : ''} office:value-type="string" calcext:value-type="string"><text:p>${value}</text:p></table:table-cell>`;
const number = (value: number, style = '') => `<table:table-cell${style ? ` table:style-name="${style}"` : ''} office:value-type="float" office:value="${value}" calcext:value-type="float"><text:p>${value}</text:p></table:table-cell>`;
const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${NS} office:version="1.3"><office:scripts/><office:font-face-decls><style:font-face style:name="Liberation Sans" svg:font-family="'Liberation Sans'"/></office:font-face-decls><office:automatic-styles>
<style:style style:name="co1" style:family="table-column"><style:table-column-properties fo:break-before="auto" style:column-width="3cm"/></style:style><style:style style:name="ro1" style:family="table-row"><style:table-row-properties style:row-height="0.452cm" fo:break-before="auto" style:use-optimal-row-height="true"/></style:style><style:style style:name="ta1" style:family="table" style:master-page-name="Default"><style:table-properties table:display="true" style:writing-mode="lr-tb"/></style:style>
<style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties style:cell-protect="none" fo:background-color="#dde8cb"/><style:text-properties fo:font-weight="bold" style:font-weight-asian="bold"/></style:style><style:style style:name="T1" style:family="text"><style:text-properties fo:color="#c9211e"/></style:style>
</office:automatic-styles><office:body><office:spreadsheet><table:calculation-settings table:automatic-find-labels="false"/>
<table:table table:name="Berths" table:style-name="ta1" table:print-ranges="Berths.A1:Berths.B5"><office:forms form:automatic-focus="false"/><table:shapes><draw:frame draw:name="Chart" table:end-cell-address="Berths.F12"><draw:object draw:notify-on-update-of-ranges="Berths.A2:Berths.B4" xlink:href="./Object 1"/></draw:frame></table:shapes>
<table:table-column table:style-name="co1" table:default-cell-style-name="Default"/><table:table-column table:style-name="co1" table:number-columns-repeated="1023" table:default-cell-style-name="Default"/>
<table:table-header-rows><table:table-row table:style-name="ro1">${text('Berth', 'ce1')}${text('Depth', 'ce1')}<table:table-cell table:number-columns-repeated="1022"/></table:table-row></table:table-header-rows>
<table:table-row table:style-name="ro1">${text('North')}${number(12)}<table:table-cell table:number-columns-repeated="1022"/></table:table-row>
<table:table-row-group><table:table-row table:style-name="ro1" table:number-rows-repeated="2">${text('Same')}${number(7)}<table:table-cell table:number-columns-repeated="1022"/></table:table-row></table:table-row-group>
<table:table-row table:style-name="ro1"><table:table-cell office:value-type="string" calcext:value-type="string"><text:p>Mixed <text:span text:style-name="T1">red</text:span></text:p><draw:frame draw:name="Photo"><draw:image xlink:href="Pictures/a.png"/></draw:frame></table:table-cell><table:table-cell table:formula="of:=SUM([.B2:.B4])" office:value-type="float" office:value="26" calcext:value-type="float"><text:p>26</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1022"/></table:table-row>
<table:table-row table:style-name="ro1" table:number-rows-repeated="1048571"><table:table-cell table:number-columns-repeated="1024"/></table:table-row></table:table>
<table:table table:name="Other" table:style-name="ta1"><table:table-column table:style-name="co1" table:default-cell-style-name="Default"/><table:table-row table:style-name="ro1"><table:table-cell table:formula="of:=[$Berths.B2]*2" office:value-type="float" office:value="24" calcext:value-type="float"><text:p>24</text:p></table:table-cell></table:table-row></table:table>
<table:named-expressions><table:named-range table:name="Depths" table:base-cell-address="$Berths.$A$1" table:cell-range-address="$Berths.$B$2:.$B$4"/></table:named-expressions><table:data-pilot-tables><table:data-pilot-table table:name="Pivot"><table:source-cell-range table:cell-range-address="Berths.A1:Berths.B4"/></table:data-pilot-table></table:data-pilot-tables></office:spreadsheet></office:body></office:document-content>`;
const settings = `<?xml version="1.0" encoding="UTF-8"?><office:document-settings ${NS}><office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item config:name="VisibleAreaTop" config:type="int">0</config:config-item><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry><config:config-item config:name="ViewId" config:type="string">view1</config:config-item><config:config-item-map-named config:name="Tables"><config:config-item-map-entry config:name="Berths"><config:config-item config:name="CursorPositionX" config:type="int">3</config:config-item><config:config-item config:name="ZoomValue" config:type="int">100</config:config-item></config:config-item-map-entry></config:config-item-map-named><config:config-item config:name="ActiveTable" config:type="string">Berths</config:config-item></config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>`;
const files: Array<[string, string | Uint8Array]> = [
  ['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], ['content.xml', content],
  ['styles.xml', `<office:document-styles ${NS}><office:styles><style:default-style style:family="table-cell"><style:text-properties style:font-name="Liberation Sans" fo:font-size="10pt"/></style:default-style><style:style style:name="Default" style:family="table-cell"/></office:styles></office:document-styles>`],
  ['meta.xml', `<office:document-meta ${NS}><office:meta><dc:title>Berths</dc:title></office:meta></office:document-meta>`], ['settings.xml', settings],
  ['Object 1/content.xml', `<office:document-content ${NS}><office:body><office:chart><chart:chart><chart:series chart:values-cell-range-address="Berths.$B$2:.$B$4" chart:label-cell-address="Berths.B1"/></chart:chart></office:chart></office:body></office:document-content>`],
  ['Pictures/a.png', new Uint8Array([1, 2, 3])],
];
const original = Buffer.from(storedZip(files));
const partsOf = (bytes: Buffer) => { const pkg = zipPackage(bytes); return new Map(pkg.names.map(name => [name, Buffer.from(pkg.read(name)!).toString('utf8')])); };
const was = partsOf(original), open = (bytes = original) => openSheetFile(bytes, 'berths.ods', 'doc-1');
async function save(edit: (doc: Doc) => void, changed: string[]) {
  const doc = open(); edit(doc);
  const { changes, losses } = patchOds(zipPackage(original), doc, { now: new Date('2026-12-21T10:00:00Z') });
  const bytes = await withPartChanges(original, changes), parts = partsOf(bytes), saved = open(bytes);
  assert.deepEqual(sheetDifferences(saved, doc), { serious: [], minor: [] });
  assert.deepEqual([...new Set([...was.keys(), ...parts.keys()])].filter(name => was.get(name) !== parts.get(name)).sort(), changed.sort());
  return { content: parts.get('content.xml')!, parts, losses, saved, doc };
}
{ const doc = open(); assert.deepEqual([doc.sheets[0].cells.A4.v, doc.sheets[0].cells.B5.f, doc.sheets.length], ['Same', 'SUM(B2:B4)', 2]); }
await save(() => undefined, []);
{ // One value in a row that stood there twice: that row stands alone now; the results that follow are written.
  const { content: next, losses } = await save(doc => { ops.enterText(doc, 's1', [{ row: 2, column: 1, raw: '9' }]); }, ['content.xml']);
  assert.match(next, /<table:table-row-group><table:table-row table:style-name="ro1"><table:table-cell office:value-type="string" calcext:value-type="string"><text:p>Same<\/text:p><\/table:table-cell><table:table-cell office:value-type="float" office:value="9" calcext:value-type="float"><text:p>9<\/text:p><\/table:table-cell><table:table-cell table:number-columns-repeated="1022"\/><\/table:table-row><table:table-row table:style-name="ro1">/);
  assert.match(next, /Mixed <text:span text:style-name="T1">red<\/text:span><\/text:p><draw:frame draw:name="Photo">/); assert.match(next, /of:=SUM\(\[\.B2:\.B4\]\)" office:value-type="float" office:value="28"/); assert.ok(next.endsWith(content.slice(content.indexOf('<table:table-row table:style-name="ro1" table:number-rows-repeated="1048571">')))); assert.deepEqual(losses, []);
}
{ // A look goes on from the cell's own style.
  const { content: next } = await save(doc => { ops.styleAreas(doc, 's1', [{ top: 0, left: 0, bottom: 0, right: 0 }], style => ({ ...style, font: { ...style.font, italic: true }, numFmt: '0.00' }), 'Italic'); }, ['content.xml']);
  assert.match(next, /<style:style style:name="G1" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="GN1"><style:table-cell-properties style:cell-protect="none" fo:background-color="#dde8cb"\/><style:text-properties fo:font-weight="bold" style:font-weight-asian="bold" fo:font-style="italic"\/>/);
}
{ // A row put in: the chart, the pivot, the name and the print area follow; the table keeps its size.
  const { content: next, parts } = await save(doc => { shiftCells(doc, { sheet: 's1', axis: 'rows', at: 2, count: 1 }); ops.enterText(doc, 's1', [{ row: 2, column: 0, raw: 'New' }, { row: 2, column: 1, raw: '6' }]); }, ['content.xml', 'Object 1/content.xml']);
  assert.match(parts.get('Object 1/content.xml')!, /chart:values-cell-range-address="Berths\.\$B\$2:\.\$B\$5"/); assert.match(next, /<table:source-cell-range table:cell-range-address="Berths\.A1:Berths\.B5"/); assert.match(next, /table:print-ranges="Berths\.A1:Berths\.B6"/); assert.match(next, /table:number-rows-repeated="1048570"/); assert.match(next, /table:cell-range-address="Berths\.\$B\$2:\.\$B\$5"/);
}
{ // Settings, sheets, merged cells, rules, notes, a filter, the title.
  const { parts, content: next, losses } = await save(doc => {
    ops.renameSheet(doc, 's1', 'Quay depths'); ops.addSheet(doc, 'snew1'); ops.enterText(doc, 'snew1', [{ row: 1, column: 1, raw: "=SUM('Quay depths'!B2:B4)" }]); ops.moveSheet(doc, 'snew1', 0);
    const sheet = doc.sheets.find(item => item.id === 's1')!; ops.mergeArea(doc, 's1', { top: 6, left: 0, bottom: 7, right: 1 }); ops.setFreeze(doc, 's1', 1, 0); ops.setLineSizes(doc, 's1', 'rows', [1], 40); ops.setLineSizes(doc, 's1', 'columns', [1], 22); ops.setTabColor(doc, 's1', '#336699'); setNote(doc, 's1', 1, 1, 'Synthetic note'); sheet.filter = 'A1:B4';
    sheet.formatRules = [{ areas: ['B2:B4'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '8' }, style: { fill: '#ffcccc' } } as never]; sheet.validations = [{ areas: ['A2:A4'], kind: 'list', items: ['North', 'Same'] } as never]; ops.setTitle(doc, 'New title');
  }, ['content.xml', 'settings.xml', 'meta.xml', 'styles.xml', 'Object 1/content.xml']);
  assert.deepEqual([...next.matchAll(/<table:table table:name="([^"]*)"/g)].map(item => item[1])[1], 'Quay depths'); assert.match(parts.get('settings.xml')!, /config:name="Quay depths"><config:config-item config:name="CursorPositionX" config:type="int">3/); assert.match(parts.get('Object 1/content.xml')!, /'Quay depths'\.\$B\$2/); assert.deepEqual(losses, []);
}
{ // A sheet taken away says what went with it.
  const doc = open(); ops.removeSheet(doc, 's1'); const { changes, losses } = patchOds(zipPackage(original), doc), saved = open(await withPartChanges(original, changes));
  assert.deepEqual(saved.sheets.map(sheet => sheet.name), ['Other']); assert.deepEqual(losses.map(item => item.what), ['Charts and pictures']);
}
{ // Many random edits, each saved into the file of the last save.
  let seed = 20261221, bytes = original, doc = open();
  const pick = (count: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % count; };
  for (let round = 0; round < 80; round++) {
    const sheet = doc.sheets[pick(doc.sheets.length)], at = pick(7), column = pick(4);
    const edits: Array<() => void> = [
      () => { ops.enterText(doc, sheet.id, [{ row: at, column, raw: String(pick(100) / 4) }]); }, () => { ops.enterText(doc, sheet.id, [{ row: at, column, raw: `Text <${round}>  & more` }]); }, () => { ops.enterText(doc, sheet.id, [{ row: at + 1, column: column + 1, raw: '=A1&"x"' }]); },
      () => { ops.styleAreas(doc, sheet.id, [{ top: at, left: 0, bottom: at + 1, right: column }], style => ({ ...style, font: { ...style.font, bold: true, size: 9 + pick(5) } }), 'Look'); },
      () => { shiftCells(doc, { sheet: sheet.id, axis: pick(2) ? 'rows' : 'columns', at, count: 1 + pick(2) }); }, () => { shiftCells(doc, { sheet: sheet.id, axis: pick(2) ? 'rows' : 'columns', at: 1 + pick(5), count: -1 }); },
      () => { ops.clearAreas(doc, sheet.id, [{ top: at, left: column, bottom: at, right: column + 1 }], 'all'); }, () => { setNote(doc, sheet.id, at, column, pick(3) ? `Note ${round}` : ''); }, () => { ops.setLineSizes(doc, sheet.id, pick(2) ? 'rows' : 'columns', [at], 10 + pick(40)); },
    ];
    for (let n = 0; n <= pick(3); n++) edits[pick(edits.length)]();
    const { changes } = patchOds(zipPackage(bytes), doc); bytes = await withPartChanges(bytes, changes);
    const saved = open(bytes);
    assert.deepEqual(sheetDifferences(saved, doc), { serious: [], minor: [] }, `round ${round}`);
    if (pick(2)) doc = saved;
  }
  const parts = partsOf(bytes); assert.equal(parts.get('Pictures/a.png'), was.get('Pictures/a.png')); assert.match(parts.get('content.xml')!, /<office:forms form:automatic-focus="false"\/>/);
}
console.log('A workbook is saved into its own .ods file: only what changed is written, and charts, pictures and forms stay.');
