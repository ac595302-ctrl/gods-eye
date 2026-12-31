import assert from 'node:assert/strict';

// Format rules in files (F-407 C1d-4b-2). Expected forms come from the published standards: ECMA-376 Part 1
// (conditionalFormatting, cfRule, cfvo, colorScale, dataBar, iconSet, dxf; priority 1 first; a rule's formulas written
// for the top-left cell of all its cells; a rule's solid fill kept as its background colour) and [MS-XLSX] 2.6 (the x14
// extension: data bars with solid fills, automatic ends and negative colours, icon sets the first form lacks, rules
// that read another sheet). Every rule kind written here comes back the same; a file in the other suite's form is read
// with its order, looks and links between its two forms.
import { checkSheetDocument, emptySheetDocument, type DatePeriod, type SheetFormatRule } from '../src/platform/sheets/shared/sheetDocument';
import { readOds } from '../src/platform/sheets/shared/files/odsRead';
import { writeOds } from '../src/platform/sheets/shared/files/odsWrite';
import { readXlsx } from '../src/platform/sheets/shared/files/xlsxRead';
import { writeXlsx } from '../src/platform/sheets/shared/files/xlsxWrite';
import { XlsxFormatRules } from '../src/platform/sheets/shared/files/formatRuleFiles';
import { xmlTree } from '../src/platform/sheets/shared/xml';

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const enc = new TextEncoder();
const pkgOf = (parts: Record<string, string>) => ({ names: Object.keys(parts), read: (name: string) => (parts[name] === undefined ? undefined : enc.encode(parts[name])) });
const red = { fill: '#ffc7ce', color: '#9c0006' };

// ---------- every rule kind through our own xlsx ----------
const rules: SheetFormatRule[] = [
  { areas: ['A2:A20'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '100' }, style: red, stop: true },
  { areas: ['B2:B9'], kind: 'cells', test: { kind: 'value', operator: 'between', first: '$H$1', second: '$H$2*2' }, style: { bold: true, italic: true, underline: true, strike: true, border: '#2f5597' } },
  { areas: ['C2:C9'], kind: 'cells', test: { kind: 'value', operator: 'equal', first: '"Late"' }, style: { numFmt: '0.0%' } },
  { areas: ['D2:D9'], kind: 'cells', test: { kind: 'text', operator: 'contains', text: 'a*"b"' }, style: { color: '#006100' } },
  { areas: ['D2:D9'], kind: 'cells', test: { kind: 'text', operator: 'notContains', text: 'x' }, style: { fill: '#ffeb9c' } },
  { areas: ['D2:D9'], kind: 'cells', test: { kind: 'text', operator: 'startsWith', text: 'In' }, style: { italic: true } },
  { areas: ['D2:D9'], kind: 'cells', test: { kind: 'text', operator: 'endsWith', text: '?' }, style: { bold: true } },
  { areas: ['D2:D9'], kind: 'cells', test: { kind: 'text', operator: 'is', text: 'Open "now"' }, style: { underline: true } },
  { areas: ['E2:E9'], kind: 'cells', test: { kind: 'date', period: 'lastWeek' }, style: red },
  { areas: ['E2:E9'], kind: 'cells', test: { kind: 'date', period: 'nextMonth' }, style: red },
  { areas: ['E2:E9'], kind: 'cells', test: { kind: 'empty' }, style: red },
  { areas: ['E2:E9'], kind: 'cells', test: { kind: 'notEmpty' }, style: red },
  { areas: ['E2:E9'], kind: 'cells', test: { kind: 'error' }, style: red },
  { areas: ['E2:E9'], kind: 'cells', test: { kind: 'notError' }, style: red },
  { areas: ['F2:F9'], kind: 'cells', test: { kind: 'duplicate' }, style: red },
  { areas: ['F2:F9'], kind: 'cells', test: { kind: 'unique' }, style: red },
  { areas: ['F2:F9'], kind: 'cells', test: { kind: 'top', count: 10, percent: true }, style: red },
  { areas: ['F2:F9'], kind: 'cells', test: { kind: 'bottom', count: 3 }, style: red },
  { areas: ['F2:F9'], kind: 'cells', test: { kind: 'above', equal: true, deviations: 2 }, style: red },
  { areas: ['F2:F9'], kind: 'cells', test: { kind: 'below' }, style: red },
  // Two areas: the file keeps the formula for F2 (the top-left of both), here for G5 (the first area's first cell).
  { areas: ['G5:G9', 'F2:F3'], kind: 'cells', test: { kind: 'formula', formula: 'AND(G5>F$1,$A5<>"")' }, style: { fill: '#c6efce' } },
  // A formula that reads another sheet goes in the newer form only.
  { areas: ['I2:I5'], kind: 'cells', test: { kind: 'value', operator: 'less', first: "'My lists'!$B$1" }, style: { fill: '#c6efce', color: '#006100' } },
  { areas: ['J2:J9'], kind: 'scale', points: [{ type: 'min', color: '#f8696b' }, { type: 'percentile', value: '50', color: '#ffeb84' }, { type: 'max', color: '#63be7b' }] },
  { areas: ['K2:K9'], kind: 'scale', points: [{ type: 'number', value: '0', color: '#ffffff' }, { type: 'formula', value: '$H$1', color: '#5a8ac6' }] },
  { areas: ['L2:L9'], kind: 'bar', min: { type: 'min' }, max: { type: 'max' }, color: '#638ec6' },
  { areas: ['M2:M9'], kind: 'bar', min: { type: 'number', value: '-5' }, max: { type: 'percent', value: '100' }, color: '#63c384', gradient: true, barOnly: true, negative: '#7030a0' },
  { areas: ['N2:N9'], kind: 'icons', set: '3Arrows', steps: [{ type: 'percent', value: '33' }, { type: 'percent', value: '67' }] },
  { areas: ['O2:O9'], kind: 'icons', set: '5Rating', steps: [{ type: 'number', value: '1' }, { type: 'number', value: '2', over: true }, { type: 'percentile', value: '60' }, { type: 'formula', value: '$H$1' }], reverse: true, iconOnly: true },
  { areas: ['P2:P9'], kind: 'icons', set: '3Stars', steps: [{ type: 'percent', value: '33' }, { type: 'percent', value: '67' }] },
];
{
  const doc = emptySheetDocument('rules', 'Rules');
  doc.sheets.push({ id: 's-lists', name: 'My lists', cells: { B1: { v: 5 } } });
  doc.sheets[0].cells = { A2: { v: 120 }, H1: { v: 2 }, H2: { v: 4 } };
  doc.sheets[0].formatRules = structuredClone(rules);
  doc.sheets[0].validations = [{ areas: ['Q2'], kind: 'list', items: ['Yes', 'No'] }];
  const written = writeXlsx(doc);
  const parts = Object.fromEntries(written.parts);
  same(written.fidelity.find(item => item.part === 'Conditional formatting')?.count, rules.length, 'xlsx says every rule is written');
  same(written.fidelity.find(item => item.part === 'Conditional formatting value tests')?.count, 4, 'and says how the other apps treat empty cells in value tests');
  const sheetXml = parts['xl/worksheets/sheet1.xml'];
  same(sheetXml.indexOf('<conditionalFormatting') < sheetXml.indexOf('<dataValidations'), true, 'conditional formatting comes before data validation (the worksheet’s order)');
  same(sheetXml.endsWith('</extLst></worksheet>'), true, 'the newer form is the last element of the sheet');
  same(/<cfRule type="containsText" dxfId="\d+" priority="4" operator="containsText" text="a\*&quot;b&quot;"><formula>NOT\(ISERROR\(SEARCH\("a\*""b""",D2\)\)\)<\/formula>/.test(sheetXml), true, 'a text test carries its text and the formula the other apps compute');
  same(sheetXml.includes('<formula>AND(F2&gt;E$1,$A2&lt;&gt;"")</formula>'), true, 'a formula is written for the top-left cell of all its areas');
  same(sheetXml.includes('<x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/>'), true, 'a bar from zero has automatic ends in the newer form');
  same(/<x14:cfRule type="cellIs" priority="22" operator="lessThan" id="\{[0-9A-F-]+\}"><xm:f>'My lists'!\$B\$1<\/xm:f><x14:dxf>/.test(sheetXml), true, 'a formula that reads another sheet is written in the newer form with its look');
  same(/<dxfs count="\d+"><dxf><font><color rgb="FF9C0006"\/><\/font><fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"\/><bgColor rgb="FFFFC7CE"\/><\/patternFill><\/fill><\/dxf>/.test(parts['xl/styles.xml']), true, 'a look is a differential format whose fill colour is in both pattern colours');

  const read = readXlsx(pkgOf(parts), { id: 'x' });
  same(read.sheets[0].formatRules, rules, 'every rule comes back the same, in the same order');
  same(read.sheets[0].validations?.length, 1, 'with the data validation beside it');
  same(read.fidelity?.filter(item => item.part.startsWith('Conditional formatting')).map(item => [item.part, item.count]), [['Conditional formatting', rules.length]], 'and nothing is reported lost');
  same(checkSheetDocument(structuredClone(read)).sheets[0].formatRules?.length, rules.length, 'the rules read are a valid document');
  // Written twice, the same document gives the same file.
  same(Object.fromEntries(writeXlsx(doc).parts)['xl/worksheets/sheet1.xml'], sheetXml, 'the same document writes the same sheet');
}

// ---------- a formula that cannot be written for the top-left cell ----------
{
  const doc = emptySheetDocument('rules', 'Rules');
  doc.sheets[0].formatRules = [
    { areas: ['B2:B3', 'A1'], kind: 'cells', test: { kind: 'formula', formula: 'A1>0' }, style: red },
    { areas: ['C1'], kind: 'cells', test: { kind: 'empty' }, style: red },
  ];
  const written = writeXlsx(doc);
  same(written.fidelity.find(item => item.part === 'Conditional formatting not written')?.count, 1, 'a rule whose formula would point off the sheet is reported, not written wrong');
  same(readXlsx(pkgOf(Object.fromEntries(written.parts)), { id: 'x' }).sheets[0].formatRules, [{ areas: ['C1'], kind: 'cells', test: { kind: 'empty' }, style: red }], 'the other rules are written');
}

// ---------- a file in the other suite's form ----------
{
  const doc = emptySheetDocument('rules', 'Rules');
  const parts = Object.fromEntries(writeXlsx(doc).parts);
  const x14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"';
  const xm = 'xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
  parts['xl/styles.xml'] = parts['xl/styles.xml'].replace('<dxfs count="0"/>', '<dxfs count="3">'
    + '<dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>'
    + '<dxf><font><b/><color theme="4"/></font><border><bottom style="thin"><color rgb="FF000000"/></bottom></border></dxf>'
    + '<dxf><numFmt numFmtId="10" formatCode="0.00%"/><fill><patternFill patternType="solid"><fgColor rgb="FFC6EFCE"/></patternFill></fill></dxf>'
    + '</dxfs>');
  const main = '<conditionalFormatting sqref="C3:C10 A1:A2"><cfRule type="expression" dxfId="0" priority="2"><formula>$B1&gt;A1</formula></cfRule></conditionalFormatting>'
    + `<conditionalFormatting sqref="D1:D9"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" ${x14}><x14:id>{ABCDEF01-0000-4000-8000-000000000001}</x14:id></ext></extLst></cfRule></conditionalFormatting>`
    + '<conditionalFormatting sqref="E1:E5"><cfRule type="dataBar" priority="3"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF63C384"/></dataBar></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="G1:G9"><cfRule type="cellIs" dxfId="1" priority="5" stopIfTrue="1" operator="notBetween"><formula>1</formula><formula>10</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="H1:H3"><cfRule type="containsText" dxfId="0" priority="6" operator="containsText"><formula>NOT(ISERROR(SEARCH("x",H1)))</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="I1:I9"><cfRule type="timePeriod" dxfId="2" priority="7" timePeriod="nextMonth"><formula>AND(MONTH(I1)=MONTH(EDATE(TODAY(),0+1)),YEAR(I1)=YEAR(EDATE(TODAY(),0+1)))</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="K1:K9"><cfRule type="top10" dxfId="0" priority="8" rank="2000"/></conditionalFormatting>'
    + '<conditionalFormatting pivot="1" sqref="J1:J2"><cfRule type="top10" dxfId="0" priority="9" rank="5"/></conditionalFormatting>'
    + '<conditionalFormatting sqref="L1:L9"><cfRule type="iconSet" priority="10"><iconSet iconSet="NoIcons"><cfvo type="percent" val="0"/><cfvo type="percent" val="50"/></iconSet></cfRule></conditionalFormatting>';
  const ext = `<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" ${x14}><x14:conditionalFormattings>`
    + `<x14:conditionalFormatting ${xm}><x14:cfRule type="dataBar" id="{abcdef01-0000-4000-8000-000000000001}"><x14:dataBar minLength="0" maxLength="100" border="1" negativeBarBorderColorSameAsPositive="0"><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/><x14:borderColor rgb="FF638EC6"/><x14:negativeFillColor rgb="FFFF0000"/><x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule><xm:sqref>D1:D9</xm:sqref></x14:conditionalFormatting>`
    + `<x14:conditionalFormatting ${xm}><x14:cfRule type="iconSet" priority="4" id="{ABCDEF01-0000-4000-8000-000000000002}"><x14:iconSet iconSet="3Triangles" showValue="0"><x14:cfvo type="percent"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="num" gte="0"><xm:f>$H$1</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>67</xm:f></x14:cfvo></x14:iconSet></x14:cfRule><xm:sqref>F1:F9</xm:sqref></x14:conditionalFormatting>`
    + '</x14:conditionalFormattings></ext></extLst>';
  parts['xl/worksheets/sheet1.xml'] = parts['xl/worksheets/sheet1.xml'].replace('</sheetData>', `</sheetData>${main}`).replace('</worksheet>', `${ext}</worksheet>`);
  const read = readXlsx(pkgOf(parts), { id: 'x' });
  same(read.sheets[0].formatRules, [
    { areas: ['D1:D9'], kind: 'bar', min: { type: 'min' }, max: { type: 'max' }, color: '#638ec6', gradient: true },
    { areas: ['C3:C10', 'A1:A2'], kind: 'cells', test: { kind: 'formula', formula: '$B3>C3' }, style: red },
    { areas: ['E1:E5'], kind: 'bar', min: { type: 'percent', value: '0' }, max: { type: 'percent', value: '100' }, color: '#63c384', gradient: true },
    { areas: ['F1:F9'], kind: 'icons', set: '3Triangles', steps: [{ type: 'number', value: '$H$1', over: true }, { type: 'percent', value: '67' }], iconOnly: true },
    { areas: ['G1:G9'], kind: 'cells', test: { kind: 'value', operator: 'notBetween', first: '1', second: '10' }, style: { bold: true, color: '#4472c4', border: '#000000' }, stop: true },
    { areas: ['H1:H3'], kind: 'cells', test: { kind: 'formula', formula: 'NOT(ISERROR(SEARCH("x",H1)))' }, style: red },
    { areas: ['I1:I9'], kind: 'cells', test: { kind: 'date', period: 'nextMonth' }, style: { numFmt: '0.00%', fill: '#c6efce' } },
    { areas: ['K1:K9'], kind: 'cells', test: { kind: 'top', count: 1000 }, style: red },
  ], 'rules are read in priority order, both forms joined; a formula moves from the top-left of all the cells to the first area’s first cell');
  const notes = Object.fromEntries((read.fidelity ?? []).filter(item => item.part.startsWith('Conditional formatting')).map(item => [item.part, item]));
  same(notes['Conditional formatting']?.count, 8, 'the rules kept are counted');
  same(notes['Conditional formatting not read']?.count, 2, 'a pivot table’s format and an icon set this app lacks are reported');
  same(notes['Conditional formatting not read']?.detail.includes('formats of pivot tables') && notes['Conditional formatting not read']?.detail.includes('icon sets this app does not have'), true, 'with why');
  const changed = notes['Conditional formatting details']?.detail ?? '';
  same(['drawn all round', 'from an empty cell to a full one', 'at the most'].every(words => changed.includes(words)), true, `differences are reported (${changed})`);
}

// ---------- a 1904 file's dates in a value test ----------
{
  const reader = new XlsxFormatRules({ dxf: () => ({}), color: () => undefined });
  reader.add(xmlTree('<conditionalFormatting xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" sqref="A1:A3"><cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>45000</formula></cfRule></conditionalFormatting>'));
  same(reader.finish({ date1904: true, datesAt: () => true }).rules, [{ areas: ['A1:A3'], kind: 'cells', test: { kind: 'value', operator: 'less', first: String(45000 + 1462) }, style: {} }], 'a date compared in a 1904 file moves to the 1900 count, as its cells do');
}

// ---------- every rule kind through our own ods (ODF 1.3 style:map + LibreOffice calcext:conditional-formats) ----------
{
  const allPeriods: DatePeriod[] = ['yesterday', 'today', 'tomorrow', 'last7Days', 'lastWeek', 'thisWeek', 'nextWeek', 'lastMonth', 'thisMonth', 'nextMonth'];
  const doc = emptySheetDocument('rules-ods', 'Rules ODS');
  doc.sheets.push({ id: 's-lists', name: 'My lists', cells: { B1: { v: 5 } } });
  doc.sheets[0].cells = { A2: { v: 120 }, H1: { v: 2 }, H2: { v: 4 } };
  const odsRules: SheetFormatRule[] = [
    ...rules,
    ...allPeriods.filter(p => p !== 'lastWeek' && p !== 'nextMonth').map((period): SheetFormatRule => ({
      areas: ['R2:R5'], kind: 'cells', test: { kind: 'date', period }, style: red,
    })),
  ];
  doc.sheets[0].formatRules = structuredClone(odsRules);
  doc.sheets[0].validations = [{ areas: ['Q2'], kind: 'list', items: ['Yes', 'No'] }];

  const written = writeOds(doc);
  const parts = Object.fromEntries(written.parts);
  same(written.fidelity.find(item => item.part === 'Conditional formatting')?.status, 'kept', 'ods reports conditional formatting as kept');
  same(written.fidelity.find(item => item.part === 'Conditional formatting')?.count, odsRules.length, 'ods counts every written rule');
  const details = written.fidelity.find(item => item.part === 'Conditional formatting details')?.detail ?? '';
  same(
    ['stopping later rules', 'reversed icon order', 'hiding cell values beside icons', 'strictly-greater icon thresholds'].every(phrase => details.includes(phrase))
      && !details.includes('gradient') && !details.includes('data bars'),
    true,
    `ods honestly reports unconfirmed extension details (${details})`,
  );
  const contentXml = parts['content.xml'];
  const stylesXml = parts['styles.xml'];
  same(contentXml.includes('<calcext:conditional-formats>') && contentXml.includes('</calcext:conditional-formats></table:table>'), true, 'calcext:conditional-formats is emitted at the end of table:table');
  same(stylesXml.includes('style:name="CF1"') && stylesXml.includes('style:name="CFN1"'), true, 'rule styles and their data styles live in styles.xml');
  same(contentXml.includes('<style:map style:condition="of:cell-content()&gt;100"'), true, 'standard ODF 1.3 style:map carrier styles are written for value rules');

  // Round-trip via readOds (expecting honest differences only for the attributes reported above; bar gradient and
  // bar-only now travel as LibreOffice's calcext:gradient and calcext:show-value).
  const expectedBack: SheetFormatRule[] = odsRules.map(rule => {
    if (rule.kind === 'cells') {
      const { stop: _, ...rest } = rule;
      return rest;
    }
    if (rule.kind === 'icons') {
      const { reverse: _r, iconOnly: _i, steps, ...rest } = rule;
      return { ...rest, steps: steps.map(({ over: _o, ...step }) => step) };
    }
    return rule;
  });
  const read = readOds(pkgOf(parts), { id: 'ods-rt' });
  same(read.sheets[0].formatRules, expectedBack, 'every rule kind (including all 10 date periods, cross-sheet refs, scales, bars, icons) round-trips through ods');
  same(read.sheets[0].validations?.length, 1, 'data validation stays intact beside ods conditional formatting');
  same(read.fidelity?.find(item => item.part === 'Conditional formatting')?.status, 'kept', 'readOds marks conditional formatting kept');
  same(read.fidelity?.find(item => item.part === 'Conditional formatting')?.count, odsRules.length, 'readOds counts all rules');
  same(checkSheetDocument(structuredClone(read)).sheets[0].formatRules?.length, odsRules.length, 'rules read from ods form a valid SheetDocument');
  same(Object.fromEntries(writeOds(doc).parts)['content.xml'], contentXml, 'writing the same document twice produces identical content.xml');

  // Verify ODF 1.3 style:map fallback (e.g. Excel opening or saving our file without calcext:conditional-formats).
  const withoutCalcext = { ...parts, 'content.xml': contentXml.replace(/<calcext:conditional-formats>[\s\S]*?<\/calcext:conditional-formats>/g, '') };
  const excelFallback = readOds(pkgOf(withoutCalcext), { id: 'ods-map-only' });
  const fallbackRules = excelFallback.sheets[0].formatRules ?? [];
  same(fallbackRules.some(r => r.kind === 'cells' && r.test.kind === 'value' && r.test.operator === 'greater' && r.test.first === '100' && r.areas[0] === 'A2:A20'), true, 'style:map fallback recovers value rule over full area including empty cells');
  same(fallbackRules.some(r => r.kind === 'cells' && r.test.kind === 'value' && r.test.operator === 'between' && r.test.first === '$H$1' && r.test.second === '$H$2*2'), true, 'style:map fallback recovers between rule with formulas');
  same(fallbackRules.some(r => r.kind === 'cells' && r.test.kind === 'formula' && r.areas.join(',') === 'F2:F3,G5:G9' && r.test.formula === 'AND(F2>E$1,$A2<>"")'), true, 'style:map fallback recovers multi-area formula rule shifted to its top-left area');
  same(fallbackRules.some(r => r.kind === 'cells' && r.test.kind === 'date' && r.test.period === 'lastWeek'), true, 'style:map fallback recovers date rules');
}

// ---------- hand-written LibreOffice calcext + Excel style:map + 1904 date shift + unwritable OpenFormula ----------
{
  const doc = emptySheetDocument('ods-ext', 'External ODS');
  doc.styles.push({ numFmt: 'yyyy-mm-dd' });
  doc.sheets[0].cells = { A2: { v: 45000, s: 1 }, C3: { v: 10 } };
  const baseParts = Object.fromEntries(writeOds(doc).parts);

  // Inject common styles CFRed and CFBlue in styles.xml, null-date 1904-01-01, and LibreOffice calcext block with shifted base-cell, calcext:date, unknown icon set, and missing style.
  baseParts['styles.xml'] = baseParts['styles.xml'].replace(
    '</office:styles>',
    '<style:style style:name="CFRed" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties fo:background-color="#ffc7ce"/><style:text-properties fo:color="#9c0006" fo:font-weight="bold"/></style:style>'
    + '<style:style style:name="CFBlue" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties fo:background-color="#d9e1f2"/></style:style></office:styles>',
  );
  const calcextBlock = '<calcext:conditional-formats>'
    + '<calcext:conditional-format calcext:target-range-address="Sheet1.A2:Sheet1.A4">'
    + '<calcext:condition calcext:apply-style-name="CFRed" calcext:value="&lt;45000" calcext:base-cell-address="Sheet1.A2"/>'
    + '</calcext:conditional-format>'
    + '<calcext:conditional-format calcext:target-range-address="Sheet1.C3:Sheet1.C6">'
    + '<calcext:condition calcext:apply-style-name="CFBlue" calcext:value="formula-is([.B1]&gt;5)" calcext:base-cell-address="Sheet1.C1"/>'
    + '<calcext:date-is calcext:style="CFRed" calcext:date="last-7-days"/>'
    + '<calcext:condition calcext:apply-style-name="CFBlue" calcext:value="is-error" calcext:base-cell-address="Sheet1.C3"/>'
    + '<calcext:data-bar calcext:positive-color="#638ec6" calcext:gradient="false" calcext:show-value="false"><calcext:formatting-entry calcext:type="auto-minimum" calcext:value="0"/><calcext:formatting-entry calcext:type="auto-maximum" calcext:value="0"/></calcext:data-bar>'
    + '<calcext:data-bar calcext:positive-color="#63c384"><calcext:formatting-entry calcext:type="minimum" calcext:value="0"/><calcext:formatting-entry calcext:type="maximum" calcext:value="0"/></calcext:data-bar>'
    + '<calcext:icon-set calcext:icon-set-type="UnknownSet"><calcext:formatting-entry calcext:type="percent" calcext:value="0"/><calcext:formatting-entry calcext:type="percent" calcext:value="33"/><calcext:formatting-entry calcext:type="percent" calcext:value="67"/></calcext:icon-set>'
    + '<calcext:condition calcext:apply-style-name="NoSuchStyle" calcext:value="&gt;1"/>'
    + '</calcext:conditional-format>'
    + '</calcext:conditional-formats>';
  baseParts['content.xml'] = baseParts['content.xml']
    .replace('<table:calculation-settings ', '<table:calculation-settings><table:null-date table:date-value="1904-01-01"/></table:calculation-settings><table:calculation-settings ')
    .replace('</table:table>', `${calcextBlock}</table:table>`);
  const extRead = readOds(pkgOf(baseParts), { id: 'ods-ext-read' });
  same(extRead.sheets[0].formatRules, [
    { areas: ['A2:A4'], kind: 'cells', test: { kind: 'value', operator: 'less', first: String(45000 + 1462) }, style: { fill: '#ffc7ce', color: '#9c0006', bold: true } },
    { areas: ['C3:C6'], kind: 'cells', test: { kind: 'formula', formula: 'B3>5' }, style: { fill: '#d9e1f2' } },
    { areas: ['C3:C6'], kind: 'cells', test: { kind: 'date', period: 'last7Days' }, style: { fill: '#ffc7ce', color: '#9c0006', bold: true } },
    { areas: ['C3:C6'], kind: 'cells', test: { kind: 'error' }, style: { fill: '#d9e1f2' } },
    { areas: ['C3:C6'], kind: 'bar', min: { type: 'min' }, max: { type: 'max' }, color: '#638ec6', barOnly: true },
    { areas: ['C3:C6'], kind: 'bar', min: { type: 'percent', value: '0' }, max: { type: 'percent', value: '100' }, color: '#63c384', gradient: true },
    { areas: ['C3:C6'], kind: 'icons', set: '3TrafficLights1', steps: [{ type: 'percent', value: '33' }, { type: 'percent', value: '67' }] },
  ], 'LibreOffice calcext rules as LibreOffice writes them: 1904 date shift, base-cell formula shift, calcext:date-is, is-error, solid bar-only and default gradient bars, fallback icon sets');
  same(extRead.fidelity?.find(item => item.part === 'Conditional formatting details')?.detail.includes('UnknownSet'), true, 'unknown calcext icon set is reported in fidelity details');
  same(extRead.fidelity?.find(item => item.part === 'Conditional formatting not read')?.detail.includes('style was missing'), true, 'missing calcext style is reported honestly');

  // Unwritable OpenFormula (spill reference A1#) is dropped and reported honestly.
  const spillDoc = emptySheetDocument('ods-spill', 'Spill ODS');
  spillDoc.sheets[0].formatRules = [
    { areas: ['A1:A3'], kind: 'cells', test: { kind: 'formula', formula: 'SUM(B1#)>0' }, style: red },
    { areas: ['C1'], kind: 'cells', test: { kind: 'empty' }, style: red },
  ];
  const spillWritten = writeOds(spillDoc);
  same(spillWritten.fidelity.find(item => item.part === 'Conditional formatting not written')?.count, 1, 'ods reports rules whose formula cannot be written in OpenFormula');
  same(readOds(pkgOf(Object.fromEntries(spillWritten.parts)), { id: 'ods-spill-back' }).sheets[0].formatRules, [{ areas: ['C1'], kind: 'cells', test: { kind: 'empty' }, style: red }], 'other rules still round-trip cleanly');
}

if (failures.length) {
  console.error(failures.map(item => `✗ ${item}`).join('\n'));
  process.exit(1);
}
console.log('Format rules in files: every kind through xlsx and ods, external suites, style:map fallback, dates and lost rules pass.');
