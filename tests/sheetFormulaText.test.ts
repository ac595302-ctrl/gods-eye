import assert from 'node:assert/strict';

// Formula text in our Sheet engine (F-407 C1b): printing a formula back (as a person reads it and as SpreadsheetML
// stores it, ECMA-376 Part 1 18.17 with the _xlfn/_xlws/_xlpm prefixes for newer functions), and moving formulas when
// they are filled, copied or shared. Expected texts follow the suites' documented behaviour.
const { parseFormula } = await import('../src/platform/sheets/shared/formula/parse');
const { printFormula, displayFormula, fileFormula } = await import('../src/platform/sheets/shared/formula/print');
const { moveFormula } = await import('../src/platform/sheets/shared/formula/references');
const { Workbook } = await import('../src/platform/sheets/shared/workbook');

const display = (text: string) => printFormula(parseFormula(text), { mode: 'display' });

// ---------- printing keeps meaning, with parentheses only where needed ----------
for (const [input, expected] of [
  ['1+2*3', '1+2*3'], ['(1+2)*3', '(1+2)*3'], ['1-(2-3)', '1-(2-3)'], ['(1-2)-3', '1-2-3'], ['2^-1', '2^-1'],
  ['-2^2', '-2^2'], ['-(A1+B1)', '-(A1+B1)'], ['(A1+1)%', '(A1+1)%'], ['"a"&"b"&1', '"a"&"b"&1'], ['(1<2)=TRUE', '1<2=TRUE'],
  ['1<(2=TRUE)', '1<(2=TRUE)'], ['SUM((A1,B1))', 'SUM((A1,B1))'], ['A1:A3 B2:C2', 'A1:A3 B2:C2'], ['SUM( A1 , B1 )', 'SUM(A1,B1)'],
  ["'My Sheet'!A1+Sheet2!$B$2", "'My Sheet'!A1+Sheet2!$B$2"], ["'A1'!B2", "'A1'!B2"], ['$A:B', '$A:B'], ['1:$3', '1:$3'],
  ['{1,2;3,-4}', '{1,2;3,-4}'], ['IF(A1,,2)', 'IF(A1,,2)'], ['"say ""hi"""', '"say ""hi"""'], ['1.5E+21', '1.5E+21'], ['0.000001', '0.000001'],
  ['LAMBDA(x,x*2)(3)', 'LAMBDA(x,x*2)(3)'], ['A1#', 'A1#'], ['@A1:A3', '@A1:A3'], ['SUM(A1:INDEX(B:B,3))', 'SUM(A1:INDEX(B:B,3))'],
] as Array<[string, string]>) {
  const printed = display(input);
  assert.equal(printed, expected, `display of ${input}`);
  assert.deepEqual(parseFormula(printed), parseFormula(input), `${input} keeps its meaning when printed`);
}

// ---------- the file form ----------
for (const [input, expected] of [
  ['XLOOKUP(A1,B:B,C:C)', '_xlfn.XLOOKUP(A1,B:B,C:C)'],
  ['FILTER(A1:B9,B1:B9>2)', '_xlfn._xlws.FILTER(A1:B9,B1:B9>2)'],
  ['SORT(A1:A9)+SORTBY(A1:A9,B1:B9)', '_xlfn._xlws.SORT(A1:A9)+_xlfn.SORTBY(A1:A9,B1:B9)'],
  ['LET(x,2,y,x*3,x+y)', '_xlfn.LET(_xlpm.x,2,_xlpm.y,_xlpm.x*3,_xlpm.x+_xlpm.y)'],
  ['LET(f,LAMBDA(n,n+Rate),f(1))', '_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.n,_xlpm.n+Rate),_xlpm.f(1))'],
  ['MAP(A1:A3,LAMBDA(v,v*2))', '_xlfn.MAP(A1:A3,_xlfn.LAMBDA(_xlpm.v,_xlpm.v*2))'],
  ['SUM(A1#)', 'SUM(_xlfn.ANCHORARRAY(A1))'],
  ['@A1:A3*2', '_xlfn.SINGLE(A1:A3)*2'],
  ['SUM(A1:A3)+IFERROR(1/0,0)+NETWORKDAYS(A1,B1)', 'SUM(A1:A3)+IFERROR(1/0,0)+NETWORKDAYS(A1,B1)'],
  ['STDEV.S(A:A)+CONCAT("a","b")+IFS(A1,1)', '_xlfn.STDEV.S(A:A)+_xlfn.CONCAT("a","b")+_xlfn.IFS(A1,1)'],
] as Array<[string, string]>) assert.equal(fileFormula(input), expected, `file form of ${input}`);
assert.equal(fileFormula('SUM(1,'), null, 'a formula that does not parse has no file form');
assert.equal(fileFormula('NEWFN(1)', new Set(['NEWFN'])), '_xlfn.NEWFN(1)', 'a function a file marked newer keeps its prefix');

// ---------- from a file back to what a person reads ----------
for (const [input, expected] of [
  ['_xlfn.XLOOKUP(A1,_xlfn.SEQUENCE(3),B1:B3)', 'XLOOKUP(A1,SEQUENCE(3),B1:B3)'],
  ['_xlfn.LET(_xlpm.x, 2, _xlpm.x*3)', 'LET(x, 2, x*3)'],
  ['_xlfn._xlws.FILTER(A1:A9, A1:A9>0)', 'FILTER(A1:A9, A1:A9>0)'],
  ['SUM(_xlfn.ANCHORARRAY(A1))', 'SUM(A1#)'],
  ['_xlfn.SINGLE(A1:A3)*2', '@A1:A3*2'],
  ['"_xlfn.LET"&A1', '"_xlfn.LET"&A1'],
  ['_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.n,_xlpm.n*2),_xlpm.f(3))', 'LET(f,LAMBDA(n,n*2),f(3))'],
] as Array<[string, string]>) assert.equal(displayFormula(input), expected, `display of file formula ${input}`);

// ---------- moving formulas ----------
for (const [input, rows, columns, expected] of [
  ['A1+$B$2+B$3+$C4', 1, 1, 'B2+$B$2+C$3+$C5'],
  ['SUM(A1:A3)', 2, 0, 'SUM(A3:A5)'],
  ['SUM( A1 , B1 )', 0, 1, 'SUM( B1 , C1 )'],
  ['A1', -1, 0, '#REF!'],
  ['Sheet2!A1+1', -1, 0, 'Sheet2!#REF!+1'],
  ["'My Sheet'!A1", 0, 1, "'My Sheet'!B1"],
  ['A:A', 5, 1, 'B:B'],
  ['$A:A', 0, 2, '$A:C'],
  ['1:1', 1, 3, '2:2'],
  ['SUM(A1#)', 1, 0, 'SUM(A2#)'],
  ['SUM(A1#)', -1, 0, 'SUM(#REF!)'],
  ['"A1"&A1', 1, 0, '"A1"&A2'],
  ['XFD1', 0, 1, '#REF!'],
  ['LOG10(A1)+ATAN2(B1,C1)', 1, 0, 'LOG10(A2)+ATAN2(B2,C2)'],
  ['A1:B2', -1, 0, '#REF!'],
  ['SUM(Sheet2!A1:B2)', -1, 0, 'SUM(Sheet2!#REF!)'],
  ['SUM(A$1:A1)', 2, 0, 'SUM(A$1:A3)'],
  ['A1:INDEX(B:B,2)', 1, 0, 'A2:INDEX(B:B,2)'],
] as Array<[string, number, number, string]>) assert.equal(moveFormula(input, rows, columns), expected, `${input} moved by ${rows},${columns}`);
assert.doesNotThrow(() => parseFormula('Sheet2!#REF!+1'), 'a lost reference reads back');

// ---------- @ and A1# as files write them compute ----------
{
  const wb = new Workbook({ now: () => 46_000 });
  wb.addSheet('Sheet1');
  [1, 2, 3].forEach((value, row) => wb.setCell('Sheet1', row, 0, { value }));
  wb.setCell('Sheet1', 1, 1, { formula: '=@A1:A3*10' });
  wb.setCell('Sheet1', 0, 2, { formula: '=SEQUENCE(3)' });
  wb.setCell('Sheet1', 0, 3, { formula: '=SUM(_xlfn.ANCHORARRAY(C1))' });
  wb.setCell('Sheet1', 0, 4, { formula: '=_xlfn.SINGLE(A1:A3)' });
  wb.setCell('Sheet1', 0, 5, { formula: '=Sheet1!#REF!+1' });
  wb.setCell('Sheet1', 0, 6, { formula: '=_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.n,_xlpm.n*2),_xlpm.f(3))' });
  wb.recalculate();
  assert.equal(wb.get('Sheet1', 1, 1).value, 20, '@ takes the value on its own row');
  assert.equal(wb.get('Sheet1', 0, 3).value, 6, 'ANCHORARRAY is the spill');
  assert.equal(wb.get('Sheet1', 0, 4).value, 1);
  assert.equal((wb.get('Sheet1', 0, 5).value as { code: string }).code, '#REF!');
  assert.equal(wb.get('Sheet1', 0, 6).value, 6, 'a LET function written with its file prefix is called');
}

console.log('sheet formula text: printing, file form and moving pass');
