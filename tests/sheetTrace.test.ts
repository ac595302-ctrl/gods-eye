import assert from 'node:assert/strict';

import { emptySheetDocument, type SheetDocument } from '../src/platform/sheets/shared/sheetDocument';
import { directPrecedents, traceDependents, tracePrecedents } from '../src/platform/sheets/shared/sheetTrace';

const failures: string[] = [];
const check = (condition: unknown, message: string) => {
  if (!condition) failures.push(message);
};
const same = (actual: unknown, expected: unknown, message: string) => {
  try {
    assert.deepEqual(actual, expected);
  } catch {
    failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
  }
};

function sampleWorkbook(): SheetDocument {
  const doc = emptySheetDocument('trace-book', 'Trace Book');
  const s1 = doc.sheets[0];
  s1.name = 'Model';
  s1.cells = {
    A1: { v: 10 },
    A2: { v: 20 },
    A3: { v: 30 },
    B1: { f: '=A1+A2', v: 30 },
    B2: { f: '=SUM(A1:A3)', v: 60 },
    C1: { f: '=B1*TaxRate', v: 6 },
    C2: { f: '=B2+Inputs!A1', v: 160 },
    // Structured table: D1:E3
    D1: { v: 'Item' },
    E1: { v: 'Amount' },
    D2: { v: 'Alpha' },
    E2: { v: 40 },
    D3: { v: 'Beta' },
    E3: { v: 60 },
    F2: { f: '=SUM(Sales[Amount])', v: 100 },
    // Circular reference pair: G1 <-> G2
    G1: { f: '=G2+1' },
    G2: { f: '=G1+1' },
  };
  s1.tables = [
    { name: 'Sales', ref: 'D1:E3', header: true, columns: ['Item', 'Amount'] },
  ];
  doc.sheets.push({
    id: 'sheet-2',
    name: 'Inputs',
    cells: {
      A1: { v: 100 },
      A2: { v: 0.2 },
      B1: { f: '=Model!C2*2', v: 320 },
    },
  });
  doc.names = [
    { name: 'TaxRate', formula: '=Inputs!$A$2' },
  ];
  return doc;
}

const doc = sampleWorkbook();

// 1. Direct precedents on same-sheet formula B1 = A1 + A2
{
  const res = tracePrecedents(doc, 'sheet-1', 0, 1, 1);
  same(res.origin.address, 'B1', 'precedents origin address');
  same(res.targets.map(t => t.label), ['A1', 'A2'], 'B1 direct precedents');
  same(res.links.length, 2, 'B1 produces two same-sheet links');
  check(!res.circular, 'B1 is not circular');
  check(!res.hasMore, 'B1 has no deeper formula precedents');
}

// 2. Multi-hop precedents on C1 = B1 * TaxRate (defined name -> Inputs!A2, plus B1 -> A1, A2)
{
  const hop1 = tracePrecedents(doc, 'sheet-1', 0, 2, 1);
  same(hop1.targets.map(t => t.label), ['B1', 'Inputs!A2'], 'C1 hop-1 resolves named range to Inputs!A2');
  check(hop1.targets.some(t => t.crossSheet && t.sheetId === 'sheet-2'), 'C1 marks Inputs!A2 as cross-sheet');
  check(hop1.hasMore, 'C1 reports deeper precedents exist through B1');

  const hop2 = tracePrecedents(doc, 'sheet-1', 0, 2, 2);
  same(hop2.targets.map(t => t.label), ['B1', 'Inputs!A2', 'A1', 'A2'], 'C1 hop-2 expands B1 into A1 and A2');
  check(!hop2.hasMore, 'C1 hop-2 reaches leaves');
}

// 3. Structured table reference F2 = SUM(Sales[Amount]) -> E2:E3
{
  const res = tracePrecedents(doc, 'sheet-1', 1, 5, 1);
  same(res.targets.map(t => t.label), ['E2:E3'], 'structured reference resolves to table column data cells');
  same(res.links.length, 1, 'structured reference yields one same-sheet arrow');
}

// 4. Dependents across sheets: Inputs!A1 is read by Model!C2, which is read by Inputs!B1
{
  const dep1 = traceDependents(doc, 'sheet-2', 0, 0, 1);
  same(dep1.targets.map(t => t.label), ['Model!C2'], 'Inputs!A1 direct dependent is Model!C2');
  check(dep1.hasMore, 'Inputs!A1 has multi-hop dependent Inputs!B1');

  const dep2 = traceDependents(doc, 'sheet-2', 0, 0, 2);
  same(dep2.targets.map(t => t.label), ['Model!C2', 'B1'], 'Inputs!A1 depth-2 dependents include Inputs!B1');
  check(!dep2.hasMore, 'Inputs!A1 depth-2 reaches terminal dependent');
}

// 5. Dependents through a range and a defined name
{
  const depA2 = traceDependents(doc, 'sheet-1', 1, 0, 1);
  same(depA2.targets.map(t => t.label), ['B1', 'B2'], 'A2 is read directly by B1 and range B2');

  const depTax = traceDependents(doc, 'sheet-2', 1, 0, 1);
  same(depTax.targets.map(t => t.label), ['Model!C1'], 'Inputs!A2 is read indirectly through defined name TaxRate by Model!C1');

  const depTableCell = traceDependents(doc, 'sheet-1', 1, 4, 1);
  same(depTableCell.targets.map(t => t.label), ['F2'], 'E2 inside Sales[Amount] reports F2 as dependent');
}

// 6. Circular references are detected without infinite recursion
{
  const circP = tracePrecedents(doc, 'sheet-1', 0, 6, 4);
  check(circP.circular, 'G1 precedents flags circular reference');
  check(circP.targets.some(t => t.label === 'G2'), 'G1 precedents still lists G2');

  const circD = traceDependents(doc, 'sheet-1', 0, 6, 4);
  check(circD.circular, 'G1 dependents flags circular reference');
}

// 7. Non-formula cell has empty directPrecedents
{
  same(directPrecedents(doc, 'sheet-1', 0, 0), [], 'plain value cell A1 has zero precedents');
}

if (failures.length) {
  console.error(`sheetTrace FAILED (${failures.length}):\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('sheetTrace passed (7 checks).');
