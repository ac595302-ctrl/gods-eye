import assert from 'node:assert/strict';

// Formatting cells (F-407 C1c-3): fonts and sizes, rows that follow their text (larger fonts and wrapped text) in the
// Sheet and in xlsx and ods files, borders by position, line and colour, copying formatting (the format painter) and
// checking a written number format code. Expected values are worked out by hand: a test measure makes every character
// 7 pixels wide; a default column is round(8.43 × 7 + 5) = 64 pixels, so wrapped text has 64 − 2 × 3 = 58 pixels.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument, parseArea } = await import('../src/platform/sheets/shared/sheetDocument');
const { linePixels, linePoints, stepFontSize, wrapLines, rowsToFit } = await import('../src/platform/sheets/shared/sheetText');
const { borderAreas, borderSides, formatCodeProblem, formatPattern, paintPattern, paintedArea } = await import('../src/platform/sheets/shared/sheetFormatting');
const { writeXlsx } = await import('../src/platform/sheets/shared/files/xlsxWrite');
const { openSheetFile, saveOdsFile, saveXlsxFile } = await import('../src/platform/sheets/server/sheetFiles');
const { sheetKey } = await import('../src/platform/sheets/ui/sheetKeys');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const measure = (_font: string, text: string) => text.length * 7;
const area = (text: string) => parseArea(text)!;

function make() {
  const doc = emptySheetDocument('format', 'Format test');
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null, measure });
  const controller = new SheetController(session);
  const sheet = doc.sheets[0];
  const at = (address: string) => { const a = area(address); controller.select({ row: a.top, column: a.left }); };
  const pick = (text: string) => { const a = area(text); controller.select({ row: a.top, column: a.left }); controller.select({ row: a.bottom, column: a.right }, { extend: true }); };
  const type = (address: string, text: string) => { at(address); controller.beginEdit({ mode: 'enter', text }); controller.commitEdit('down'); };
  const style = (address: string) => doc.styles[sheet.cells[address]?.s ?? 0] ?? {};
  return { doc, session, controller, sheet, at, pick, type, style };
}

// ---------- sizes ----------
{
  same([linePoints(11), linePoints(10), linePoints(12), linePoints(14), linePoints(24)], [15, 14.25, 16.5, 19.5, 32.25], 'a line is 1.3 × size + 0.7 points, rounded up to whole pixels (0.75 pt)');
  same([linePixels(11), linePixels(10), linePixels(24)], [20, 19, 43], 'the painter spaces lines by the same height in pixels, so wrapped text fills its fitted row');
  same([stepFontSize(11, 1), stepFontSize(12, 1), stepFontSize(28, 1), stepFontSize(72, 1), stepFontSize(80, 1), stepFontSize(409, 1)], [12, 14, 36, 80, 90, 409], 'larger sizes follow the list, then go in tens up to 409');
  same([stepFontSize(12, -1), stepFontSize(6, -1), stepFontSize(5.5, -1), stepFontSize(1, -1), stepFontSize(90, -1), stepFontSize(80, -1), stepFontSize(75, -1)], [11, 5, 5, 1, 80, 72, 72], 'smaller sizes go back down the list, in ones below 6');
  same(wrapLines('alpha beta gamma delta', 58, text => text.length * 7), ['alpha', 'beta', 'gamma', 'delta'], 'each pair of words is 70 pixels or more, so each word takes its own line in 58');
}

// ---------- fonts and rows that follow their text ----------
{
  const { doc, controller, sheet, at, pick, type, style, session } = make();
  type('A1', 'alpha beta gamma delta');
  at('A1');
  controller.toggleWrap();
  same(sheet.rows?.['0'], { size: 60, fit: true }, 'wrapping four lines of 11 point text makes the row 4 × 15 = 60 points');
  same(session.undoLabel, 'Wrap text', 'the row height is part of the wrap step');
  controller.undo();
  same(sheet.rows?.['0'], undefined, 'undo takes the row back to its default height with the wrap');
  controller.redo();
  same(sheet.rows?.['0'], { size: 60, fit: true }, 'redo makes it tall again');

  type('B2', 'x');
  at('B2');
  same(controller.activeFont, { name: 'Calibri', size: 11, ownName: false }, 'a cell starts in the workbook font');
  same(controller.setFontSize(24), null, '24 is a font size');
  same([style('B2').font?.size, sheet.rows?.['1']], [24, { size: 32.25, fit: true }], '24 point text makes its row 32.25 points');
  controller.stepFontSize(1);
  same([style('B2').font?.size, sheet.rows?.['1']], [26, { size: linePoints(26), fit: true }], 'the next size up is 26, and the row follows');
  same(controller.setFontSize(11), null, 'back to 11');
  same([style('B2').font, sheet.rows?.['1']], [undefined, undefined], 'the workbook size leaves no size of its own, and the row returns to the default');
  same(controller.setFontSize(0), 'A font size is a number from 1 to 409.', 'a size of 0 is refused');
  same(controller.message, 'A font size is a number from 1 to 409.', 'and the Sheet says why');
  controller.clearMessage();
  controller.setFontName('Georgia');
  same([style('B2').font?.name, controller.activeFont], ['Georgia', { name: 'Georgia', size: 11, ownName: true }], 'a font of its own');
  controller.setFontName(undefined);
  same(style('B2').font, undefined, 'the workbook font again');

  // A row set by hand keeps its height; a double-click on its edge lets it follow its text again.
  type('C3', 'y');
  controller.resizeRows([2], 40);
  same(sheet.rows?.['2'], { size: 40 }, 'a height set by hand');
  at('C3');
  controller.setFontSize(24);
  same(sheet.rows?.['2'], { size: 40 }, 'a larger font does not change a row sized by hand');
  controller.resizeRows([2], undefined);
  same(sheet.rows?.['2'], { size: 32.25, fit: true }, 'the edge double-click fits it to its text');

  // A wider column needs fewer lines.
  type('A5', 'alpha beta gamma delta');
  at('A5');
  controller.toggleWrap();
  same(sheet.rows?.['4'], { size: 60, fit: true }, 'four lines in the default width');
  controller.resizeColumns([0], 400);
  same([sheet.rows?.['4'], sheet.rows?.['0']], [undefined, undefined], '22 characters (154 pixels) fit on one line in 400 pixels: both wrapped rows return to the default');
  controller.resizeColumns([0], 64);
  same(sheet.rows?.['4'], { size: 60, fit: true }, 'narrowing the column makes the row tall again');

  // Merged cells are left out of fitting (both suites).
  type('A7', 'alpha beta gamma delta');
  pick('A7:B7');
  controller.toggleMerge();
  at('A7');
  controller.toggleWrap();
  same(sheet.rows?.['6'], undefined, 'wrapped text in a merged cell does not change the row');

  // A formula's result: the row is fitted once it is computed.
  at('A9');
  controller.toggleWrap();
  type('A9', '=REPT("word ",6)');
  for (let i = 0; i < 100 && !sheet.rows?.['8']; i++) await settle();
  // "word word word word word word " wraps two words a line: "word word" is 9 × 7 = 63 > 58, so one word a line: 6 lines.
  same(sheet.rows?.['8'], { size: 90, fit: true }, 'the computed result wraps to 6 lines: 6 × 15 = 90 points');
  same(session.undoLabel, 'Type in A9', 'the fitted height joins the entry it came from');

  // The rows a change can affect.
  const touched = rowsToFit(doc, { label: 'x', cells: [{ sheet: sheet.id, address: 'D12' }], sheets: [{ sheet: sheet.id, before: { rows: { 3: { size: 20 } } }, after: { rows: {} } }] });
  same([...touched.get(sheet.id)!].sort((a, b) => a - b), [3, 11], 'a cell change touches its row, a row setting its own row');
  session.dispose({ checkpoint: false });
}

// ---------- rows in files ----------
{
  const doc = emptySheetDocument('rows', 'Rows');
  const sheet = doc.sheets[0];
  sheet.cells = { A1: { v: 'wrapped' }, A2: { v: 'by hand' }, A3: { v: 'plain' } };
  sheet.rows = { 0: { size: 45, fit: true }, 1: { size: 30 } };
  const xml = Object.fromEntries(writeXlsx(doc).parts)['xl/worksheets/sheet1.xml'] as string;
  same([xml.includes('<row r="1" ht="45">'), xml.includes('<row r="2" ht="30" customHeight="1">')], [true, true], 'a fitted height is written without customHeight, one set by hand with it');
  const fromXlsx = openSheetFile((await saveXlsxFile(doc)).bytes, 'rows.xlsx', 'rows-2');
  same(fromXlsx.sheets[0].rows, { 0: { size: 45, fit: true }, 1: { size: 30 } }, 'xlsx keeps fitted and hand-set heights apart');
  const fromOds = openSheetFile((await saveOdsFile(doc)).bytes, 'rows.ods', 'rows-3');
  same(fromOds.sheets[0].rows, { 0: { size: 45, fit: true }, 1: { size: 30 } }, 'ods keeps them apart too (optimal height and set height)');
}

// ---------- borders ----------
{
  const box = area('B2:D4');
  same(borderSides('outer', box, 1, 1), ['top', 'left'], 'outer: the top-left cell takes its top and left');
  same(borderSides('outer', box, 2, 2), [], 'outer: the middle cell takes none');
  same(borderSides('inner', box, 2, 2), ['top', 'right', 'bottom', 'left'], 'inner: the middle cell takes all four');
  same(borderSides('inner', box, 1, 3), ['bottom', 'left'], 'inner: the top-right cell takes its bottom and left');
  same(borderSides('horizontal', box, 2, 1), ['top', 'bottom'], 'horizontal: lines between rows');
  same(borderSides('vertical', box, 3, 2), ['left', 'right'], 'vertical: lines between columns');
  same([borderSides('top', box, 1, 2), borderSides('top', box, 2, 2)], [['top'], []], 'top: only the top row');
  same(borderSides('right', box, 3, 3), ['right'], 'right: only the right column');

  const { doc, controller, sheet, pick, style, session } = make();
  sheet.cells.C3 = { v: 5 };
  pick('B2:C3');
  const dashed = { style: 'dashed', color: '#cc0000' };
  controller.setBorders('outer', dashed);
  same([style('B2').border, style('C2').border, style('B3').border, style('C3').border], [
    { top: dashed, left: dashed }, { top: dashed, right: dashed }, { bottom: dashed, left: dashed }, { bottom: dashed, right: dashed },
  ], 'an outer border in dashed red: each corner cell takes its two outer sides');
  same([session.undoLabel, sheet.cells.C3.v], ['Borders', 5], 'one step, and the values stay');
  controller.setBorders('inner', { style: 'thin' });
  same(style('B2').border, { top: dashed, left: dashed, right: { style: 'thin' }, bottom: { style: 'thin' } }, 'inner borders add the inside sides and keep the outer ones');
  controller.setBorders('none');
  same([style('B2').border, style('C3').border], [undefined, undefined], 'clear borders removes every side');
  controller.undo();
  same(style('C3').border, { bottom: dashed, right: dashed, top: { style: 'thin' }, left: { style: 'thin' } }, 'undo brings them back');
  controller.selectColumns(0, 1);
  controller.setBorders('outer');
  same(controller.message, 'Borders by position work on up to 200,000 cells: select a smaller area, or choose All borders or No borders.', 'a border by position on whole columns asks for a smaller area');
  controller.clearMessage();
  controller.setBorders('all', { style: 'medium' });
  same(doc.styles[sheet.columns?.['0']?.style ?? 0]?.border, { top: { style: 'medium' }, right: { style: 'medium' }, bottom: { style: 'medium' }, left: { style: 'medium' } }, 'all borders on whole columns go through the columns');
  const tooBig = borderAreas(doc, sheet.id, [area('A1:A300000')], 'left', { style: 'thin' });
  same('problem' in (tooBig ?? {}), true, 'the limit is the same in the operation');
  session.dispose({ checkpoint: false });
}

// ---------- copying formatting ----------
{
  const { doc, controller, sheet, at, pick, style, session } = make();
  doc.styles.push({ font: { bold: true }, fill: { color: '#f4cccc' } }, { font: { italic: true } });
  sheet.cells = { A1: { v: 'Head', s: 1 }, B1: { v: 'Sub', s: 2 }, D5: { v: 7 }, A3: { v: 'merged' } };
  sheet.merges = ['A3:B3'];
  const pattern = formatPattern(doc, sheet.id, area('A1:B1'));
  same(pattern, { sheetId: sheet.id, rows: 1, columns: 2, styles: [[1, 2]], merges: [] }, 'the look of A1:B1: bold with a fill, then italic');
  if ('problem' in pattern) throw new Error('no pattern');
  same(paintedArea(area('D5'), pattern), area('D5:E5'), 'a single cell takes the whole pattern from there');
  same(paintedArea(area('D7:G8'), pattern), area('D7:G8'), 'a larger area keeps its size and repeats the pattern');

  pick('A1:B1');
  controller.startPainter(false);
  same(Boolean(controller.painter), true, 'the painter is on');
  at('D5');
  same(controller.paintFormats(), true, 'clicking D5 gives it the look');
  same([sheet.cells.D5, sheet.cells.E5, controller.painter, session.undoLabel], [{ v: 7, s: 1 }, { s: 2 }, null, 'Copy formatting'], 'D5 keeps 7 and takes bold; E5 takes italic; one use; one step');
  same(controller.range, area('D5:E5'), 'the painted area is selected');

  pick('A1:B1');
  controller.startPainter(true);
  pick('D7:G8');
  controller.paintFormats();
  same([style('D7').font, style('E7').font, style('F8').font, style('G8').font], [{ bold: true }, { italic: true }, { bold: true }, { italic: true }], 'the pattern repeats across D7:G8');
  same(Boolean(controller.painter), true, 'a double-click keeps the painter on');
  controller.stopPainter();
  same(controller.painter, null, 'Esc stops it');

  // Merged cells: copied where nothing would be lost; merged areas inside the target give way.
  sheet.cells.E11 = { v: 'kept' };
  sheet.merges = ['A3:B3', 'D13:E13'];
  pick('A3:B3');
  controller.startPainter(false);
  at('D10');
  controller.paintFormats();
  same(sheet.merges, ['A3:B3', 'D13:E13', 'D10:E10'], 'empty D10:E10 is merged as A3:B3 is (D13:E13 is not touched)');
  pick('A3:B3');
  controller.startPainter(false);
  at('D11');
  controller.paintFormats();
  same([sheet.merges, sheet.cells.E11.v, controller.message], [['A3:B3', 'D13:E13', 'D10:E10'], 'kept', 'One merged area was not copied: merging there would lose what the cells hold.'], 'E11 holds text, so D11:E11 is not merged and says so');
  controller.clearMessage();
  pick('A1:B1');
  controller.startPainter(false);
  at('D13');
  controller.paintFormats();
  same(sheet.merges, ['A3:B3', 'D10:E10'], 'an unmerged look unmerges D13:E13');
  controller.undo();
  same(sheet.merges, ['A3:B3', 'D13:E13', 'D10:E10'], 'undo merges it again');

  const painted = paintPattern(doc, sheet.id, area('A1'), { sheetId: sheet.id, rows: 1, columns: 1, styles: [[1]], merges: [] }, 1_048_575, 16_383);
  same('patch' in painted && painted.area, area('A1'), 'a pattern of one cell paints one cell');
  controller.selectColumns(0, 0);
  controller.startPainter(false);
  same([controller.painter, controller.message], [null, 'Copy formatting copies the look of up to 50,000 cells: select a smaller area first.'], 'a whole column is too large to pick up');
  session.dispose({ checkpoint: false });
}

// ---------- number format codes ----------
{
  same(formatCodeProblem(''), 'Type a format code, such as #,##0.00 or d mmm yyyy.', 'an empty code');
  same([formatCodeProblem('0.00'), formatCodeProblem('#,##0;[Red]-#,##0'), formatCodeProblem('[h]:mm'), formatCodeProblem('[$€-407]#,##0.00'), formatCodeProblem('[>100]0;0'), formatCodeProblem('0;-0;"zero";@'), formatCodeProblem('"(" @ ")"')],
    [null, null, null, null, null, null, null], 'codes both suites read');
  same(formatCodeProblem('"abc'), 'A quotation mark (") is not closed.', 'an open quote');
  same(formatCodeProblem('[Red0'), 'A bracket “[” is not closed with “]”.', 'an open bracket');
  same(formatCodeProblem('[Bleu]0'), '“[Bleu]” is not a colour, a condition such as [>100], an elapsed time such as [h] or a currency such as [$€].', 'an unknown bracket');
  same(formatCodeProblem('0;0;0;@;0'), 'A format has at most four parts split by “;”: positive numbers; negative numbers; zero; text.', 'five parts');
  same(formatCodeProblem('0@'), 'A part cannot show both text (@) and number places (0, # or ?).', 'text and digits in one part');
  same(formatCodeProblem('@ @'), 'Each part shows the text (@) at most once.', 'text twice');
  same(formatCodeProblem('"a;b" 0'), null, 'a ; inside quotes does not split parts');
}

// ---------- keys ----------
{
  const { controller, style, type, at, session } = make();
  type('A1', 'x');
  at('A1');
  const context = { page: 20, mac: true, completion: null, pick: 0, setPick: () => undefined, dismissCompletion: () => undefined, pasteValues: () => undefined, nextSheet: () => undefined, openMenu: () => undefined };
  same(sheetKey(controller, { key: '>', metaKey: true, shiftKey: true, ctrlKey: false, altKey: false, code: 'Period' }, context), true, '⇧⌘. is taken');
  same(style('A1').font?.size, 12, 'and makes the font one step larger');
  sheetKey(controller, { key: '<', metaKey: true, shiftKey: true, ctrlKey: false, altKey: false, code: 'Comma' }, context);
  same(style('A1').font, undefined, '⇧⌘, goes back to 11');
  session.dispose({ checkpoint: false });
}

if (failures.length) {
  console.error(`sheet formatting: ${failures.length} failed\n${failures.map(line => `  ✗ ${line}`).join('\n')}`);
  process.exit(1);
}
console.log('sheet formatting: fonts, sizes, rows that follow their text, files, borders, copying formatting, format codes and keys work');
process.exit(0);
