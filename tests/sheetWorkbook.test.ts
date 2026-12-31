import assert from 'node:assert/strict';

// Recalculation behaviour of our own Sheet workbook (F-407 C1): incremental updates, long chains without deep
// recursion, spills and #SPILL!, circular references, names, run-time references, hidden rows and legacy formulas.
// Expected values are plain arithmetic on the inputs each test sets.
const { Workbook } = await import('../src/platform/sheets/shared/workbook');
const { isError } = await import('../src/platform/sheets/shared/formula/values');

function at(text: string) {
  const match = /^([A-Z]+)(\d+)$/.exec(text)!;
  let column = 0;
  for (const char of match[1]) column = column * 26 + char.charCodeAt(0) - 64;
  return [Number(match[2]) - 1, column - 1] as const;
}
type Book = InstanceType<typeof Workbook>;
function make(options: ConstructorParameters<typeof Workbook>[0] = {}) {
  const wb = new Workbook(options);
  wb.addSheet('Sheet1');
  return wb;
}
function put(wb: Book, ref: string, content: string | number | boolean | null, sheet = 'Sheet1') {
  const [row, column] = at(ref);
  if (content === null) wb.setCell(sheet, row, column, null);
  else if (typeof content === 'string' && content.startsWith('=')) wb.setCell(sheet, row, column, { formula: content });
  else wb.setCell(sheet, row, column, { value: content });
}
const view = (wb: Book, ref: string, sheet = 'Sheet1') => { const [row, column] = at(ref); return wb.get(sheet, row, column); };
const value = (wb: Book, ref: string, sheet = 'Sheet1') => view(wb, ref, sheet).value;
// Values compare at 15 significant digits, as the sheet shows and compares them (100*0.07 is 7.000000000000001).
const near = (actual: unknown, expected: number, label: string) => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), `${label}: ${JSON.stringify(actual)} ≠ ${expected}`);
const code = (wb: Book, ref: string) => { const v = value(wb, ref); return isError(v) ? v.code : `not an error: ${JSON.stringify(v)}`; };

// ---------- inputs flow to dependents ----------
{
  const wb = make();
  put(wb, 'A1', 2); put(wb, 'B1', '=A1*3'); put(wb, 'C1', '=B1+A1');
  wb.recalculate();
  assert.equal(value(wb, 'B1'), 6);
  assert.equal(value(wb, 'C1'), 8);
  put(wb, 'A1', 5); wb.recalculate();
  assert.equal(value(wb, 'B1'), 15, 'a changed input recomputes its dependent');
  assert.equal(value(wb, 'C1'), 20, 'and the dependent’s dependent');
  put(wb, 'A1', null); wb.recalculate();
  assert.equal(value(wb, 'B1'), 0, 'a cleared input reads as 0');
  assert.equal(view(wb, 'B1').formula, 'A1*3', 'the formula text is kept without "="');
}

// ---------- a long chain computes without deep recursion, whatever order it was typed in ----------
{
  const wb = make();
  const length = 100_000;
  for (let row = length - 1; row >= 1; row--) wb.setCell('Sheet1', row, 0, { formula: `=A${row}+1` });
  wb.setCell('Sheet1', 0, 0, { value: 1 });
  const started = Date.now();
  wb.recalculate();
  const elapsed = Date.now() - started;
  assert.equal(wb.get('Sheet1', length - 1, 0).value, length, 'the last link of a 100,000-cell chain');
  assert.ok(elapsed < 8000, `the chain computed in ${elapsed} ms`);
  wb.setCell('Sheet1', 0, 0, { value: 10 });
  wb.recalculate();
  assert.equal(wb.get('Sheet1', length - 1, 0).value, length + 9, 'a change at the head reaches the tail');
}

// ---------- circular references ----------
{
  const wb = make();
  put(wb, 'A1', '=B1+1'); put(wb, 'B1', '=A1+1'); put(wb, 'C1', '=C1');
  wb.recalculate();
  assert.equal(code(wb, 'A1'), '#REF!');
  assert.equal(code(wb, 'B1'), '#REF!');
  assert.match(view(wb, 'A1').reason ?? '', /circular/i, 'the reason says why');
  assert.equal(code(wb, 'C1'), '#REF!', 'a cell that reads itself');
  put(wb, 'B1', 1); wb.recalculate();
  assert.equal(value(wb, 'A1'), 2, 'breaking the loop lets the formula compute');
}

// ---------- spills ----------
{
  const wb = make();
  put(wb, 'A1', '=SEQUENCE(3)'); put(wb, 'B1', '=SUM(A1#)'); put(wb, 'C1', '=A3*10');
  wb.recalculate();
  assert.deepEqual([value(wb, 'A1'), value(wb, 'A2'), value(wb, 'A3')], [1, 2, 3]);
  assert.deepEqual(view(wb, 'A2').spilledFrom, { row: 0, column: 0 }, 'a spilled cell names its formula cell');
  assert.equal(value(wb, 'B1'), 6, 'A1# is the whole spill');
  assert.equal(value(wb, 'C1'), 30, 'a cell inside a spill reads like any other');

  put(wb, 'A2', 'in the way'); wb.recalculate();
  assert.equal(code(wb, 'A1'), '#SPILL!', 'something in the way blocks the spill');
  assert.match(view(wb, 'A1').reason ?? '', /A2/, 'the reason names the cell in the way');
  assert.equal(value(wb, 'A2'), 'in the way');
  assert.equal(value(wb, 'C1'), 0, 'the cells it would fill are empty');

  put(wb, 'A2', null); wb.recalculate();
  assert.equal(value(wb, 'A1'), 1, 'clearing the obstacle lets it spill again');
  assert.equal(value(wb, 'A3'), 3);
  assert.equal(value(wb, 'B1'), 6);
  assert.equal(value(wb, 'C1'), 30, 'readers of the spill see it again');
}
{
  const wb = make();
  put(wb, 'D1', 2); put(wb, 'A1', '=SEQUENCE(D1)'); put(wb, 'B1', '=SUM(A1#)'); put(wb, 'C1', '=A4');
  wb.recalculate();
  assert.equal(value(wb, 'B1'), 3);
  assert.equal(value(wb, 'C1'), 0);
  put(wb, 'D1', 4); wb.recalculate();
  assert.equal(value(wb, 'B1'), 10, 'a growing spill');
  assert.equal(value(wb, 'C1'), 4, 'a reader of a cell the spill grew into');
  put(wb, 'D1', 1); wb.recalculate();
  assert.equal(value(wb, 'B1'), 1, 'a shrinking spill');
  assert.equal(value(wb, 'A2'), null, 'cells it left are empty');
  assert.equal(value(wb, 'C1'), 0, 'its reader updates');
  put(wb, 'A1', null); wb.recalculate();
  assert.equal(value(wb, 'A1'), null, 'clearing the formula clears it');
}
{
  const wb = make();
  wb.setFormat('Sheet1', 1, 0, '0.00');
  put(wb, 'A1', '=SEQUENCE(3)'); wb.recalculate();
  assert.equal(value(wb, 'A2'), 2, 'a formatted but empty cell does not block a spill');
  assert.equal(view(wb, 'A2').format, '0.00', 'and keeps its format');
}

// ---------- the same formula by another route: whole columns, other sheets, run-time references ----------
{
  const wb = make();
  put(wb, 'B1', 1); put(wb, 'B2', 2); put(wb, 'B3', 3); put(wb, 'A1', '=SUM(B:B)');
  wb.recalculate();
  assert.equal(value(wb, 'A1'), 6);
  put(wb, 'B5000', 100); wb.recalculate();
  assert.equal(value(wb, 'A1'), 106, 'a whole-column reference sees a new row');
}
{
  const wb = make();
  put(wb, 'A1', "='Data'!A1*2"); put(wb, 'A2', '=sheet1!A1+1');
  wb.recalculate();
  assert.equal(code(wb, 'A1'), '#REF!', 'a sheet that does not exist');
  wb.addSheet('Data');
  put(wb, 'A1', 21, 'Data');
  wb.recalculate();
  assert.equal(value(wb, 'A1'), 42, 'adding the sheet lets the formula compute');
  assert.equal(value(wb, 'A2'), 43, 'sheet names ignore case');
  assert.throws(() => wb.addSheet('data'), /already exists/);
  assert.throws(() => wb.addSheet('a/b'), /31 characters/);
}
{
  const wb = make();
  put(wb, 'B2', 20); put(wb, 'B3', 30); put(wb, 'C1', 2); put(wb, 'A1', '=INDIRECT("B"&C1)'); put(wb, 'A2', '=SUM(OFFSET(B1,1,0,C1,1))');
  wb.recalculate();
  assert.equal(value(wb, 'A1'), 20);
  assert.equal(value(wb, 'A2'), 50);
  put(wb, 'C1', 3); wb.recalculate();
  assert.equal(value(wb, 'A1'), 30, 'INDIRECT follows its changed text');
  put(wb, 'B3', 33); wb.recalculate();
  assert.equal(value(wb, 'A1'), 33, 'and the cell it now reads');
  put(wb, 'B4', 7); wb.recalculate();
  assert.equal(value(wb, 'A2'), 60, 'OFFSET reads its current area');
}

// ---------- defined names ----------
{
  const wb = make();
  put(wb, 'B1', 1); put(wb, 'B2', 2); put(wb, 'B3', 3);
  wb.defineName('Rate', '0.07');
  wb.defineName('Amounts', 'Sheet1!$B$1:$B$3');
  wb.defineName('Double', '=LAMBDA(x, x*2)');
  put(wb, 'A1', '=100*Rate'); put(wb, 'A2', '=SUM(Amounts)'); put(wb, 'A3', '=Double(21)'); put(wb, 'A4', '=Missing+1'); put(wb, 'A5', '=LET(Rate, 5, Rate)');
  wb.recalculate();
  near(value(wb, 'A1'), 7, 'a name holding a number');
  assert.equal(value(wb, 'A2'), 6);
  assert.equal(value(wb, 'A3'), 42, 'a name holding LAMBDA is a function');
  assert.equal(code(wb, 'A4'), '#NAME?');
  assert.equal(value(wb, 'A5'), 5, 'a LET name hides a defined name');
  wb.defineName('Rate', '0.1'); wb.recalculate();
  near(value(wb, 'A1'), 10, 'redefining a name recomputes its users');
  put(wb, 'B2', 20); wb.recalculate();
  assert.equal(value(wb, 'A2'), 24, 'a name over a range follows the range');
  wb.addSheet('Other');
  wb.defineName('Rate', '0.5', 'Other');
  put(wb, 'A1', '=100*Rate', 'Other'); wb.recalculate();
  near(value(wb, 'A1', 'Other'), 50, 'a sheet’s own name comes first there');
  near(value(wb, 'A1'), 10, 'and not elsewhere');
}

// ---------- volatile functions ----------
{
  let draws = 0;
  let clock = 46_000.25;
  const wb = make({ random: () => (++draws % 10) / 10, now: () => clock });
  put(wb, 'A1', '=RAND()'); put(wb, 'A2', '=NOW()'); put(wb, 'A3', '=A1*10');
  wb.recalculate();
  const first = value(wb, 'A1') as number;
  assert.equal(value(wb, 'A2'), 46_000.25);
  clock = 46_001.5; wb.recalculate();
  assert.notEqual(value(wb, 'A1'), first, 'RAND draws again on every recalculation');
  assert.equal(value(wb, 'A2'), 46_001.5, 'NOW reads the clock again');
  assert.equal(value(wb, 'A3'), (value(wb, 'A1') as number) * 10, 'and its readers follow');
}

// ---------- hidden and filtered rows ----------
{
  const wb = make();
  put(wb, 'B1', 1); put(wb, 'B2', 10); put(wb, 'B3', 100);
  put(wb, 'A1', '=SUBTOTAL(9, B1:B3)'); put(wb, 'A2', '=SUBTOTAL(109, B1:B3)'); put(wb, 'A3', '=AGGREGATE(9, 5, B1:B3)');
  wb.setRowHidden('Sheet1', 1, 'hidden'); wb.recalculate();
  assert.equal(value(wb, 'A1'), 111, 'SUBTOTAL 9 counts rows hidden by hand');
  assert.equal(value(wb, 'A2'), 101, 'SUBTOTAL 109 leaves them out');
  assert.equal(value(wb, 'A3'), 101, 'AGGREGATE option 5 leaves them out');
  wb.setRowHidden('Sheet1', 1, 'filtered'); wb.recalculate();
  assert.equal(value(wb, 'A1'), 101, 'a filtered row is left out by both');
  wb.setRowHidden('Sheet1', 1, null); wb.recalculate();
  assert.equal(value(wb, 'A2'), 111, 'showing the row brings it back');
}

// ---------- older files: implicit intersection ----------
{
  const wb = make();
  put(wb, 'B1', 1); put(wb, 'B2', 2); put(wb, 'B3', 3);
  wb.setCell('Sheet1', 1, 2, { formula: '=B1:B3*10' }, { legacy: true });
  wb.setCell('Sheet1', 1, 3, { formula: '=B1:B3*10' });
  wb.recalculate();
  assert.equal(value(wb, 'C2'), 20, 'a legacy formula reads the value on its own row');
  assert.equal(view(wb, 'C3').spilledFrom, undefined, 'and does not spill');
  assert.equal(value(wb, 'D2'), 10, 'a current formula spills');
  assert.equal(value(wb, 'D4'), 30);
}

// ---------- errors and blanks ----------
{
  const wb = make();
  put(wb, 'A1', '=1/0'); put(wb, 'A2', '=A1+1'); put(wb, 'A3', '=C9'); put(wb, 'A4', '=C9&""'); put(wb, 'A5', '=SUM(1,');
  wb.recalculate();
  assert.equal(code(wb, 'A2'), '#DIV/0!', 'an error flows to its readers');
  assert.equal(value(wb, 'A3'), 0, 'a formula reading a blank shows 0');
  assert.equal(value(wb, 'A4'), '', 'joined with text it is empty text');
  assert.ok(isError(value(wb, 'A5')), 'a formula that does not parse shows an error, not an exception');
  assert.ok(view(wb, 'A5').reason, 'with a reason');
}

// ---------- large shapes stay fast (limits are generous; measured: 0.3 s, under 1 ms, 0.25 s) ----------
{
  const wb = make();
  const rows = 100_000;
  for (let row = 0; row < rows; row++) { wb.setCell('Sheet1', row, 0, { value: row }); wb.setCell('Sheet1', row, 1, { formula: `=A${row + 1}*2` }); }
  let started = Date.now();
  wb.recalculate();
  assert.ok(Date.now() - started < 5000, `100,000 formulas computed in ${Date.now() - started} ms`);
  started = Date.now();
  wb.setCell('Sheet1', 500, 0, { value: 7 });
  wb.recalculate();
  assert.equal(wb.get('Sheet1', 500, 1).value, 14);
  assert.ok(Date.now() - started < 200, `one edit recomputed only its reader (${Date.now() - started} ms)`);
}
{
  const wb = make();
  const rows = 10_000;
  for (let row = 0; row < rows; row++) { wb.setCell('Sheet1', row, 0, { value: 1 }); wb.setCell('Sheet1', row, 1, { formula: `=SUM($A$1:A${row + 1})` }); }
  const started = Date.now();
  wb.recalculate();
  assert.equal(wb.get('Sheet1', rows - 1, 1).value, rows, 'running totals');
  assert.ok(Date.now() - started < 5000, `10,000 running totals computed in ${Date.now() - started} ms`);
}

console.log('sheet workbook: recalculation behaviours pass');
