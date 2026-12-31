import assert from 'node:assert/strict';

// Filling (F-407 C1c-2). Each expected cell is worked out by hand: a straight-line trend through the source numbers
// (1, 2, 4 has slope 1.5 and passes 7/3 at its middle, so the next places are 16/3 and 41/6), dates by day or by whole
// months from the first date's day, one time by the hour, text that ends in a number, month and day names, and copies
// that move formulas by the distance filled.
const { edgeFill, fillArea, fillFromEdge, fillProblem, seriesFill } = await import('../src/platform/sheets/shared/sheetFill');
const { applyPatch } = await import('../src/platform/sheets/shared/sheetOps');
const { dateSerial } = await import('../src/platform/sheets/shared/formula/values');
const { emptySheetDocument, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
type Doc = ReturnType<typeof emptySheetDocument>;

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const area = (text: string) => {
  const [a, b = a] = text.split(':');
  const at = (address: string) => {
    const match = /^([A-Z]+)(\d+)$/.exec(address)!;
    return { row: Number(match[2]) - 1, column: [...match[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 };
  };
  const from = at(a), to = at(b);
  return { top: from.row, left: from.column, bottom: to.row, right: to.column };
};
/** A sheet with the given cells; style 1 is a date, 2 a time, 3 bold. */
function sheet(cells: Record<string, { v?: number | string; f?: string; s?: number }>, merges?: string[]): Doc {
  const doc = emptySheetDocument('fill', 'Fill');
  doc.styles.push({ numFmt: 'yyyy-mm-dd' }, { numFmt: 'hh:mm' }, { font: { bold: true } });
  doc.sheets[0].cells = structuredClone(cells);
  if (merges) doc.sheets[0].merges = merges;
  return doc;
}
const cells = (doc: Doc, addresses: string[]) => addresses.map(address => doc.sheets[0].cells[address] ?? null);
const fill = (doc: Doc, source: string, target: string, mode?: 'auto' | 'toggle' | 'series' | 'copy') => fillArea(doc, 's1', area(source), area(target), mode);

// ---------- numbers ----------
{
  const doc = sheet({ A1: { v: 1 }, A2: { v: 2 } });
  fill(doc, 'A1:A2', 'A1:A5');
  same(cells(doc, ['A3', 'A4', 'A5']), [{ v: 3 }, { v: 4 }, { v: 5 }], 'two numbers continue their step');
}
{
  const doc = sheet({ B1: { v: 1 }, B2: { v: 2 }, B3: { v: 4 } });
  fill(doc, 'B1:B3', 'B1:B5');
  same(cells(doc, ['B4', 'B5']), [{ v: 5.33333333333333 }, { v: 6.83333333333333 }], 'three numbers continue their straight-line trend');
}
{
  const doc = sheet({ C3: { v: 10 }, C4: { v: 20 } });
  const patch = fill(doc, 'C3:C4', 'C1:C4')!;
  same(cells(doc, ['C1', 'C2']), [{ v: -10 }, { v: 0 }], 'a fill up runs the step backward');
  same(patch.label, 'Fill up', 'the fill up is named for undo');
}
{
  const doc = sheet({ D1: { v: 0.1 }, D2: { v: 0.2 } });
  fill(doc, 'D1:D2', 'D1:D4');
  same(cells(doc, ['D3', 'D4']), [{ v: 0.3 }, { v: 0.4 }], 'tenths keep fifteen digits, not 0.30000000000000004');
}
{
  const doc = sheet({ E1: { v: 7 } });
  fill(doc, 'E1', 'E1:E3');
  same(cells(doc, ['E2', 'E3']), [{ v: 7 }, { v: 7 }], 'one number is copied');
  const toggled = sheet({ E1: { v: 7 } });
  fill(toggled, 'E1', 'E1:E3', 'toggle');
  same(cells(toggled, ['E2', 'E3']), [{ v: 8 }, { v: 9 }], 'one number counts up by 1 when the drag is toggled');
  const pair = sheet({ E1: { v: 1 }, E2: { v: 2 } });
  fill(pair, 'E1:E2', 'E1:E4', 'toggle');
  same(cells(pair, ['E3', 'E4']), [{ v: 1 }, { v: 2 }], 'a series is copied when the drag is toggled');
}

// ---------- dates and times ----------
{
  const doc = sheet({ F1: { v: dateSerial(2026, 1, 30), s: 1 } });
  fill(doc, 'F1', 'F1:F4');
  same(cells(doc, ['F2', 'F3', 'F4']), [{ v: dateSerial(2026, 1, 31), s: 1 }, { v: dateSerial(2026, 2, 1), s: 1 }, { v: dateSerial(2026, 2, 2), s: 1 }], 'one date continues by day');
}
{
  const doc = sheet({ G1: { v: dateSerial(2025, 11, 30), s: 1 }, G2: { v: dateSerial(2025, 12, 30), s: 1 } });
  fill(doc, 'G1:G2', 'G1:G5');
  same(cells(doc, ['G3', 'G4', 'G5']).map(cell => cell?.v), [dateSerial(2026, 1, 30), dateSerial(2026, 2, 28), dateSerial(2026, 3, 30)], 'a monthly series keeps the day, using the last day of a shorter month');
}
{
  const doc = sheet({ H1: { v: dateSerial(2024, 3, 15), s: 1 }, H2: { v: dateSerial(2025, 3, 15), s: 1 } });
  fill(doc, 'H1:H2', 'H1:H3');
  same(cells(doc, ['H3'])[0]?.v, dateSerial(2026, 3, 15), 'a yearly series keeps the date');
}
{
  const doc = sheet({ I1: { v: dateSerial(2026, 1, 1), s: 1 }, I2: { v: dateSerial(2026, 1, 8), s: 1 } });
  fill(doc, 'I1:I2', 'I1:I3');
  same(cells(doc, ['I3'])[0]?.v, dateSerial(2026, 1, 15), 'dates a week apart continue weekly');
}
{
  const doc = sheet({ J1: { v: 0.375, s: 2 } });
  fill(doc, 'J1', 'J1:J3');
  same(cells(doc, ['J2', 'J3']), [{ v: 0.416666666666667, s: 2 }, { v: 0.458333333333333, s: 2 }], 'one time continues by the hour (9:00, 10:00, 11:00)');
}

// ---------- text ----------
{
  const doc = sheet({ K1: { v: 'Item 9' } });
  fill(doc, 'K1', 'K1:K3');
  same(cells(doc, ['K2', 'K3']), [{ v: 'Item 10' }, { v: 'Item 11' }], 'text that ends in a number counts on');
  const padded = sheet({ K1: { v: 'Unit 08' }, K2: { v: 'Unit 10' } });
  fill(padded, 'K1:K2', 'K1:K4');
  same(cells(padded, ['K3', 'K4']), [{ v: 'Unit 12' }, { v: 'Unit 14' }], 'zero padding and the step are kept');
  const up = sheet({ K3: { v: 'Item 1' } });
  fill(up, 'K3', 'K1:K3');
  same(cells(up, ['K1', 'K2']), [{ v: 'Item 1' }, { v: 'Item 0' }], 'counting below zero shows no minus sign');
  const plain = sheet({ K1: { v: 'North' } });
  fill(plain, 'K1', 'K1:K2');
  same(cells(plain, ['K2']), [{ v: 'North' }], 'plain text is copied');
  const mixed = sheet({ K1: { v: 'Item 1' }, K2: { v: 'Part 2' } });
  fill(mixed, 'K1:K2', 'K1:K4');
  same(cells(mixed, ['K3', 'K4']), [{ v: 'Item 1' }, { v: 'Part 2' }], 'different words around the numbers are copied');
}
{
  const doc = sheet({ L1: { v: 'Mon' } });
  fill(doc, 'L1', 'L1:L3');
  same(cells(doc, ['L2', 'L3']), [{ v: 'Tue' }, { v: 'Wed' }], 'short day names continue');
  const months = sheet({ L1: { v: 'JAN' }, L2: { v: 'MAR' } });
  fill(months, 'L1:L2', 'L1:L4');
  same(cells(months, ['L3', 'L4']), [{ v: 'MAY' }, { v: 'JUL' }], 'every second month, in capitals');
  const wrap = sheet({ L1: { v: 'november' } });
  fill(wrap, 'L1', 'L1:L3');
  same(cells(wrap, ['L2', 'L3']), [{ v: 'december' }, { v: 'january' }], 'month names wrap round the year in lower case');
  const may = sheet({ L1: { v: 'May' } });
  fill(may, 'L1', 'L1:L2');
  same(cells(may, ['L2']), [{ v: 'Jun' }], 'May is read as a short name');
  const days = sheet({ M1: { v: 'Friday' } });
  same(fill(days, 'M1', 'M1:O1')!.label, 'Fill right', 'a fill right is named for undo');
  same(cells(days, ['N1', 'O1']), [{ v: 'Saturday' }, { v: 'Sunday' }], 'day names continue to the right');
}

// ---------- formulas and styles ----------
{
  const doc = sheet({ P1: { v: 5 }, P2: { f: 'P1*2' } });
  fill(doc, 'P1:P2', 'P1:P6');
  same(cells(doc, ['P3', 'P4', 'P5', 'P6']), [{ v: 5 }, { f: 'P3*2' }, { v: 5 }, { f: 'P5*2' }], 'a number and a formula repeat as a pattern, the formula moving');
  same(sheetDocumentWorkbook(doc).get('Sheet1', 5, 15).value, 10, 'the moved formula computes');
}
{
  const doc = sheet({ Q1: { f: 'A1+$A$1' } });
  fill(doc, 'Q1', 'Q1:S1');
  same(cells(doc, ['R1', 'S1']), [{ f: 'B1+$A$1' }, { f: 'C1+$A$1' }], 'a formula filled right moves its relative references only');
}
{
  const doc = sheet({ R1: { v: 1, s: 3 }, R2: { v: 2 } });
  fill(doc, 'R1:R2', 'R1:R4');
  same(cells(doc, ['R3', 'R4']), [{ v: 3, s: 3 }, { v: 4 }], 'styles follow the source cycle');
}
{
  const doc = sheet({ W4: { v: 'a' }, W5: { v: 'b' }, W6: { v: 'c' } });
  fill(doc, 'W4:W6', 'W1:W6');
  same(cells(doc, ['W1', 'W2', 'W3']), [{ v: 'a' }, { v: 'b' }, { v: 'c' }], 'a pattern filled up keeps its order');
}
{
  const doc = sheet({ S2: { v: 'old' } });
  fill(doc, 'S1', 'S1:S2');
  same(cells(doc, ['S2']), [null], 'filling from an empty cell clears');
}

// ---------- fill down and right ----------
{
  const doc = sheet({ T1: { f: 'A1' }, T2: { v: 'x' } });
  const patch = fillFromEdge(doc, 's1', area('T1:T4'), 'down')!;
  same(cells(doc, ['T2', 'T3', 'T4']), [{ f: 'A2' }, { f: 'A3' }, { f: 'A4' }], 'fill down copies the top row into the rest');
  same(patch.label, 'Fill down', 'fill down is named for undo');
  const one = sheet({ U1: { v: 1 } });
  same(fillFromEdge(one, 's1', area('U2'), 'down')!.label, 'Fill down', 'one row takes the row above');
  same(cells(one, ['U2']), [{ v: 1 }], 'fill down copies a number, never a series');
  const right = sheet({ U1: { v: 'Mon' } });
  fillFromEdge(right, 's1', area('V1'), 'right');
  same(cells(right, ['V1']), [{ v: 'Mon' }], 'one column takes the column to the left, copied');
  same(fillFromEdge(right, 's1', area('A1'), 'down'), null, 'the top row has nothing above it');
}

{
  const up = sheet({ X5: { v: 'last' } });
  same(fillFromEdge(up, 's1', area('X4'), 'up')!.label, 'Fill up', 'one row takes the row below for fill up');
  same(cells(up, ['X4']), [{ v: 'last' }], 'fill up copies');
  const left = sheet({ A1: { v: 1 }, B1: { v: 2 }, C1: { f: 'D1' } });
  fillFromEdge(left, 's1', area('A1:C1'), 'left');
  same(cells(left, ['A1', 'B1']), [{ f: 'B1' }, { f: 'C1' }], 'fill left copies the rightmost column, moving its formula');
  same(edgeFill(area('XFD1'), 'left'), null, 'the last column has nothing to its right');
}

// ---------- the Series command ----------
{
  const doc = sheet({ Y1: { v: 4 } });
  const areas = seriesFill(doc, 's1', area('Y1:Y4'))!;
  same(areas, { source: area('Y1'), target: area('Y1:Y4') }, 'a tall area continues down from its filled top');
  fillArea(doc, 's1', areas.source, areas.target, 'series');
  same(cells(doc, ['Y2', 'Y3', 'Y4']), [{ v: 5 }, { v: 6 }, { v: 7 }], 'Series counts one number up by 1');
  const wide = sheet({ A2: { v: 'Q1' }, B2: { v: 'Q2' } });
  const across = seriesFill(wide, 's1', area('A2:E2'))!;
  same(across.source, area('A2:B2'), 'a wide area continues across from its filled start');
  fillArea(wide, 's1', across.source, across.target, 'series');
  same(cells(wide, ['C2', 'D2', 'E2']), [{ v: 'Q3' }, { v: 'Q4' }, { v: 'Q5' }], 'Series continues numbered text');
  same(seriesFill(sheet({}), 's1', area('A1:A5')), null, 'an empty start has nothing to continue');
  same(seriesFill(sheet({ A1: { v: 1 }, A2: { v: 2 } }), 's1', area('A1:A2')), null, 'a full area has no room to continue into');
}

// ---------- refusals and undo ----------
{
  const doc = sheet({ A1: { v: 1 } });
  same(fillProblem(doc, 's1', area('A1'), area('A1:A1048576')), 'That fills 1,048,575 cells; the most at once is 200,000. Select a smaller area.', 'a whole-column fill is refused');
  same(fill(doc, 'A1', 'A1:A1048576'), null, 'and writes nothing');
  same(fillProblem(doc, 's1', area('A1'), area('B2:B3')), 'Fill extends the selection down, up, right or left from its own edge.', 'a target that is not the source grown is refused');
  const merged = sheet({ V1: { v: 1 } }, ['V3:W3']);
  same(fillProblem(merged, 's1', area('V1'), area('V1:V5')), 'Part of the merged area V3:W3 would be filled. Unmerge it first, or include all of it.', 'a fill across part of a merge is refused');
  same(fillProblem(merged, 's1', area('V1:W1'), area('V1:W5')), null, 'a fill that covers the whole merge is allowed');
}
{
  const doc = sheet({ A1: { v: 1 }, A2: { v: 2 }, A4: { v: 'kept' } });
  const before = JSON.parse(JSON.stringify(doc));
  const patch = fill(doc, 'A1:A2', 'A1:A4')!;
  const after = JSON.parse(JSON.stringify(doc));
  applyPatch(doc, patch, true);
  same(JSON.parse(JSON.stringify(doc)), before, 'undo restores the cells, the overwritten one too');
  applyPatch(doc, patch);
  same(JSON.parse(JSON.stringify(doc)), after, 'redo fills again');
}

// ---------- size ----------
{
  const doc = sheet({ A1: { v: 1 }, A2: { v: 2 }, B1: { f: 'A1*2' }, B2: { f: 'A2*2' } });
  const started = performance.now();
  fill(doc, 'A1:B2', 'A1:B50000');
  const ms = performance.now() - started;
  same(cells(doc, ['A50000', 'B50000']), [{ v: 50000 }, { f: 'A50000*2' }], 'a long fill reaches its end');
  if (ms > 1500) failures.push(`filling 100,000 cells took ${Math.round(ms)} ms (budget 1,500 ms)`);
}

assert.deepEqual(failures, [], `${failures.length} sheet fill checks failed:\n${failures.join('\n')}`);
console.log('sheet fill: series of numbers, dates, times, numbered text and names; copies that move formulas; fill down and right; refusals and undo');
process.exit(0);
