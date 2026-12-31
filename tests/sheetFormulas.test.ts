import assert from 'node:assert/strict';

// Our own Sheet formula engine (F-407 C1). The expected results are the worked examples in the office suites'
// published function reference and plain arithmetic, not values read back from this engine. Numbers compare to
// 1e-6 relative (the references print 6 to 9 significant digits).
const { Workbook } = await import('../src/platform/sheets/shared/workbook');
const { parseFormula } = await import('../src/platform/sheets/shared/formula/parse');
const { functionNames } = await import('../src/platform/sheets/shared/formula/functions');
const { isError } = await import('../src/platform/sheets/shared/formula/values');

type Value = number | string | boolean | null | { code: string } | Value[][];

function address(text: string) {
  const match = /^([A-Z]+)(\d+)$/.exec(text)!;
  let column = 0;
  for (const char of match[1]) column = column * 26 + char.charCodeAt(0) - 64;
  return { row: Number(match[2]) - 1, column: column - 1 };
}
/** A workbook with Sheet1 holding the given cells ("=…" is a formula). */
function book(cells: Record<string, string | number | boolean | null> = {}, now = 46_364.5) {
  const wb = new Workbook({ now: () => now, random: () => 0.25 });
  wb.addSheet('Sheet1');
  for (const [ref, value] of Object.entries(cells)) {
    const { row, column } = address(ref);
    if (typeof value === 'string' && value.startsWith('=')) wb.setCell('Sheet1', row, column, { formula: value });
    else wb.setCell('Sheet1', row, column, { value });
  }
  return wb;
}
const plain = (value: unknown): Value => isError(value) ? { code: (value as { code: string }).code } : value as Value;
/** The value of a formula placed in AZ500 (with its spill, as rows, when it spills). */
function run(formula: string, cells: Record<string, string | number | boolean | null> = {}): Value {
  const wb = book({ ...cells, AZ500: formula });
  wb.recalculate();
  return read(wb, 'AZ500');
}
function read(wb: InstanceType<typeof Workbook>, ref: string): Value {
  const { row, column } = address(ref);
  const view = wb.get('Sheet1', row, column);
  const extent = wb.extent('Sheet1');
  // A spill: collect the block the formula filled.
  let height = 1, width = 1;
  while (row + height < extent.rows && wb.get('Sheet1', row + height, column).spilledFrom?.row === row) height++;
  while (column + width < extent.columns && wb.get('Sheet1', row, column + width).spilledFrom?.column === column) width++;
  if (height === 1 && width === 1) return plain(view.value);
  return Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => plain(wb.get('Sheet1', row + r, column + c).value)));
}
function near(actual: Value, expected: number, label: string, tolerance = 1e-6) {
  assert.equal(typeof actual, 'number', `${label}: expected a number, got ${JSON.stringify(actual)}`);
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs((actual as number) - expected) <= tolerance * scale, `${label}: ${actual} ≠ ${expected}`);
}
const failures: string[] = [];
function check(formula: string, expected: Value, cells: Record<string, string | number | boolean | null> = {}, tolerance?: number) {
  try { checkOne(formula, expected, cells, tolerance); } catch (error) { failures.push(error instanceof assert.AssertionError ? error.message.split('\n')[0] + ` (got ${JSON.stringify(error.actual)})` : `${formula}: threw ${(error as Error).stack?.split('\n').slice(0, 3).join(' ')}`); }
}
function checkOne(formula: string, expected: Value, cells: Record<string, string | number | boolean | null>, tolerance?: number) {
  const actual = run(formula, cells);
  if (typeof expected === 'number') return near(actual, expected, formula, tolerance);
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${formula}: expected an array, got ${JSON.stringify(actual)}`);
    assert.equal(actual.length, expected.length, `${formula}: rows`);
    expected.forEach((row, r) => {
      assert.equal((actual as Value[][])[r].length, row.length, `${formula}: columns of row ${r + 1}`);
      row.forEach((cell, c) => typeof cell === 'number' ? near((actual as Value[][])[r][c], cell, `${formula} [${r + 1},${c + 1}]`, tolerance) : assert.deepEqual((actual as Value[][])[r][c], cell, `${formula} [${r + 1},${c + 1}]`));
    });
    return;
  }
  assert.deepEqual(actual, expected, formula);
}
const err = (code: string) => ({ code });

// ---------- the language ----------
check('=1+2*3', 7);
check('=-2^2', 4);
check('=2^3^2', 64);
check('=(1+2)*3', 9);
check('=10/4', 2.5);
check('=1/0', err('#DIV/0!'));
check('=50%', 0.5);
check('=200%*3', 6);
check('="a"&1+1', 'a2');
check('=1=1', true);
check('="ABC"="abc"', true);
check('=1<"a"', true);
check('="a"<TRUE', true);
check('=0.1+0.2=0.3', true);
check('=0.3-0.2-0.1', 0);
check('="3"+4', 7);
check('="x"+1', err('#VALUE!'));
check('=TRUE+TRUE', 2);
check('=A1+1', 1);
check('=A1&"x"', 'x');
check('=SUM(A1:B2 B2:C3)', 4, { A1: 1, B2: 4, C3: 9 });
check('=SUM((A1,C3))', 10, { A1: 1, C3: 9 });
check('=A1:A2 C1:C2', err('#NULL!'));
check('={1,2;3,4}', [[1, 2], [3, 4]]);
check('={1,2}*{10;100}', [[10, 20], [100, 200]]);
check('=A1:A3*2', [[2], [4], [6]], { A1: 1, A2: 2, A3: 3 });
check('=NOSUCH(1)', err('#NAME?'));
check('=undefinedName+1', err('#NAME?'));
check('=SUM(1,', err('#NAME?'));
check('=_xlfn.XLOOKUP(2,{1;2},{"a";"b"})', 'b');
assert.throws(() => parseFormula('1+'), /ends too soon/);
assert.throws(() => parseFormula('SUM(1,2'), /missing/);

// ---------- math (published examples) ----------
for (const [formula, expected] of [
  ['=ROUND(2.15, 1)', 2.2], ['=ROUND(2.149, 1)', 2.1], ['=ROUND(-1.475, 2)', -1.48], ['=ROUND(21.5, -1)', 20], ['=ROUND(626.3, -3)', 1000],
  ['=ROUND(1.98, -1)', 0], ['=ROUND(-50.55, -2)', -100], ['=ROUND(2.675, 2)', 2.68], ['=ROUND(1.005, 2)', 1.01],
  ['=ROUNDUP(3.2, 0)', 4], ['=ROUNDUP(76.9, 0)', 77], ['=ROUNDUP(3.14159, 3)', 3.142], ['=ROUNDUP(-3.14159, 1)', -3.2], ['=ROUNDUP(31415.92654, -2)', 31500],
  ['=ROUNDDOWN(3.2, 0)', 3], ['=ROUNDDOWN(76.9, 0)', 76], ['=ROUNDDOWN(3.14159, 3)', 3.141], ['=ROUNDDOWN(-3.14159, 1)', -3.1], ['=ROUNDDOWN(31415.92654, -2)', 31400],
  ['=MROUND(10, 3)', 9], ['=MROUND(-10, -3)', -9], ['=MROUND(1.3, 0.2)', 1.4],
  ['=CEILING(2.5, 1)', 3], ['=CEILING(-2.5, -2)', -4], ['=CEILING(-2.5, 2)', -2], ['=CEILING(1.5, 0.1)', 1.5], ['=CEILING(0.234, 0.01)', 0.24],
  ['=FLOOR(3.7, 2)', 2], ['=FLOOR(-2.5, -2)', -2], ['=FLOOR(1.58, 0.1)', 1.5], ['=FLOOR(0.234, 0.01)', 0.23],
  ['=CEILING.MATH(24.3, 5)', 25], ['=CEILING.MATH(6.7)', 7], ['=CEILING.MATH(-8.1, 2)', -8], ['=CEILING.MATH(-5.5, 2, -1)', -6],
  ['=FLOOR.MATH(24.3, 5)', 20], ['=FLOOR.MATH(6.7)', 6], ['=FLOOR.MATH(-8.1, 2)', -10], ['=FLOOR.MATH(-5.5, 2, -1)', -4],
  ['=MOD(3, 2)', 1], ['=MOD(-3, 2)', 1], ['=MOD(3, -2)', -1], ['=MOD(-3, -2)', -1],
  ['=EVEN(1.5)', 2], ['=EVEN(3)', 4], ['=EVEN(2)', 2], ['=EVEN(-1)', -2], ['=ODD(1.5)', 3], ['=ODD(3)', 3], ['=ODD(2)', 3], ['=ODD(-1)', -1], ['=ODD(-2)', -3],
  ['=INT(8.9)', 8], ['=INT(-8.9)', -9], ['=TRUNC(8.9)', 8], ['=TRUNC(-8.9)', -8], ['=TRUNC(0.45)', 0],
  ['=FACT(5)', 120], ['=FACT(1.9)', 1], ['=FACT(0)', 1], ['=COMBIN(8, 2)', 28], ['=PERMUT(100, 3)', 970200], ['=PERMUT(3, 2)', 6],
  ['=COMBINA(4, 3)', 20], ['=COMBINA(10, 3)', 220], ['=GCD(5, 2)', 1], ['=GCD(24, 36)', 12], ['=GCD(5, 0)', 5], ['=LCM(5, 2)', 10], ['=LCM(24, 36)', 72],
  ['=POWER(5, 2)', 25], ['=POWER(98.6, 3.2)', 2401077.222], ['=POWER(4, 5/4)', 5.656854249], ['=SQRT(16)', 4],
  ['=LOG(10)', 1], ['=LOG(8, 2)', 3], ['=LOG(86, 2.7182818)', 4.454347], ['=LN(86)', 4.454347296], ['=LOG10(86)', 1.934498451],
  ['=ATAN2(1, 1)', 0.785398163], ['=ATAN2(-1, -1)', -2.35619449], ['=SUMSQ(3, 4)', 25],
  ['=QUOTIENT(5, 2)', 2], ['=QUOTIENT(4.5, 3.1)', 1], ['=QUOTIENT(-10, 3)', -3],
  ['=ARABIC("LVII")', 57], ['=ARABIC("mcmxii")', 1912], ['=DECIMAL("FF", 16)', 255], ['=DECIMAL(111, 2)', 7], ['=DECIMAL("zap", 36)', 45745],
  ['=HEX2DEC("FFFFFFFF5B")', -165], ['=HEX2DEC("A5")', 165], ['=BIN2DEC(1100100)', 100], ['=BIN2DEC(1111111111)', -1], ['=OCT2DEC(54)', 44], ['=OCT2DEC(7777777533)', -165],
  ['=MDETERM({1,3,8,5;1,3,6,1;1,1,1,0;7,3,10,2})', 88], ['=MDETERM({3,6,1;1,1,0;3,10,2})', 1],
  ['=SUMPRODUCT({3,4;8,6;1,9},{2,7;6,7;5,3})', 156], ['=SUMX2MY2({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', -55], ['=SUMX2PY2({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', 521], ['=SUMXMY2({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', 79],
  ['=DEGREES(PI())', 180], ['=RADIANS(270)', 4.712389], ['=SIN(PI()/2)', 1], ['=COS(1.047)', 0.5001711], ['=ABS(-4)', 4], ['=SIGN(-0.00001)', -1],
] as Array<[string, number]>) check(formula, expected);
for (const [formula, expected] of [
  ['=MROUND(5, -2)', '#NUM!'], ['=FLOOR(2.5, -2)', '#NUM!'], ['=CEILING(2.5, -2)', '#NUM!'], ['=SQRT(-16)', '#NUM!'], ['=FACT(-1)', '#NUM!'], ['=LN(0)', '#NUM!'],
  ['=MOD(3, 0)', '#DIV/0!'], ['=POWER(0, 0)', '#NUM!'], ['=MINVERSE({1,2;2,4})', '#NUM!'], ['=MMULT({1,2},{1,2})', '#VALUE!'],
] as Array<[string, string]>) check(formula, err(expected));
for (const [formula, expected] of [
  ['=ROMAN(499)', 'CDXCIX'], ['=BASE(7, 2)', '111'], ['=BASE(100, 16)', '64'], ['=BASE(15, 2, 10)', '0000001111'],
  ['=DEC2BIN(9, 4)', '1001'], ['=DEC2BIN(-100)', '1110011100'], ['=DEC2HEX(100, 4)', '0064'], ['=DEC2HEX(-54)', 'FFFFFFFFCA'], ['=DEC2OCT(58, 3)', '072'], ['=DEC2OCT(-100)', '7777777634'],
] as Array<[string, string]>) check(formula, expected);
check('=MINVERSE({4,-1;2,0})', [[0, 0.5], [-1, 2]]);
check('=MMULT({1,3;7,2},{2,0;0,2})', [[2, 6], [14, 4]]);
check('=SEQUENCE(2, 3)', [[1, 2, 3], [4, 5, 6]]);
check('=SEQUENCE(3, 1, 10, -5)', [[10], [5], [0]]);
check('=SEQUENCE(1, 3, 0.1, 0.1)', [[0.1, 0.2, 0.3]]);
check('=MUNIT(2)', [[1, 0], [0, 1]]);
check('=RAND()', 0.25);
check('=RANDBETWEEN(1, 4)', 2);

// SUMIF / SUMIFS / COUNTIF on the reference's property table: values 100,000-400,000, commissions 7,000-28,000.
const property = { A1: 100000, A2: 200000, A3: 300000, A4: 400000, B1: 7000, B2: 14000, B3: 21000, B4: 28000 };
check('=SUMIF(A1:A4, ">160000", B1:B4)', 63000, property);
check('=SUMIF(A1:A4, ">160000")', 900000, property);
check('=SUMIF(A1:A4, 300000, B1:B4)', 21000, property);
check('=SUMIF(A1:A4, ">160000", B1)', 63000, property);
check('=AVERAGEIF(B1:B4, "<23000")', 14000, property);
check('=AVERAGEIF(A1:A4, "<250000")', 150000, property);
check('=AVERAGEIF(A1:A4, "<95000")', err('#DIV/0!'), property);
check('=AVERAGEIF(A1:A4, ">250000", B1:B4)', 24500, property);
const fruit = { A1: 'apples', A2: 'oranges', A3: 'peaches', A4: 'apples', A5: '', B1: 32, B2: 54, B3: 75, B4: 86, B5: 1, C1: 'Tom', C2: 'Sue', C3: 'Tom', C4: 'Sue', C5: 'Tom' };
check('=COUNTIF(A1:A5, "apples")', 2, fruit);
check('=COUNTIF(A1:A5, A3)', 1, fruit);
check('=COUNTIF(B1:B5, ">55")', 2, fruit);
check('=COUNTIF(B1:B5, "<>"&B4)', 4, fruit);
check('=COUNTIF(A1:A5, "?pp*")', 2, fruit);
check('=COUNTIF(A1:A5, "*es")', 4, fruit);
check('=COUNTIF(A1:A6, "")', 2, fruit);
check('=COUNTIF(A1:A6, "<>")', 4, fruit);
check('=COUNTIFS(A1:A5, "apples", C1:C5, "Tom")', 1, fruit);
check('=SUMIFS(B1:B5, A1:A5, "=a*", C1:C5, "Tom")', 32, fruit);
check('=SUMIFS(B1:B5, A1:A5, "<>apples", C1:C5, "Tom")', 76, fruit);
check('=MAXIFS(B1:B5, C1:C5, "Sue")', 86, fruit);
check('=MINIFS(B1:B5, C1:C5, "Tom")', 1, fruit);
check('=AVERAGEIFS(B1:B5, C1:C5, "Tom", B1:B5, ">10")', 53.5, fruit);
check('=SUMIFS(B1:B5, A1:A4, "apples")', err('#VALUE!'), fruit);
// COUNTIF reads numeric text as a number on both sides (the documented long-digit-string caveat).
check('=COUNTIF(A1:A3, 5)', 2, { A1: 5, A2: '5', A3: 6 });

// ---------- statistics (published examples) ----------
const sample = '{1345,1301,1368,1322,1310,1370,1318,1350,1303,1299}';
for (const [formula, expected] of [
  [`=STDEV.S(${sample})`, 27.46391572], [`=STDEV.P(${sample})`, 26.05456], [`=VAR.S(${sample})`, 754.2666667], [`=VAR.P(${sample})`, 678.84],
  ['=MEDIAN(1,2,3,4,5)', 3], ['=MEDIAN(1,2,3,4,5,6)', 3.5], ['=MODE.SNGL(5.6,4,4,3,2,4)', 4], ['=AVERAGE(10,7,9,27,2)', 11], ['=AVERAGEA(A1:A3)', 0.5],
  ['=PERCENTILE.INC({1,3,2,4}, 0.3)', 1.9], ['=PERCENTILE.EXC({1,2,3,6,6,6,7,8,9}, 0.25)', 2.5],
  ['=QUARTILE.INC({1,2,4,7,8,9,10,12}, 1)', 3.5], ['=QUARTILE.EXC({6,7,15,36,39,40,41,42,43,47,49}, 1)', 15], ['=QUARTILE.EXC({6,7,15,36,39,40,41,42,43,47,49}, 3)', 43],
  ['=PERCENTRANK.INC({13,12,11,8,4,3,2,1,1,1}, 2)', 0.333], ['=PERCENTRANK.INC({13,12,11,8,4,3,2,1,1,1}, 4)', 0.555], ['=PERCENTRANK.INC({13,12,11,8,4,3,2,1,1,1}, 8)', 0.666], ['=PERCENTRANK.INC({13,12,11,8,4,3,2,1,1,1}, 5)', 0.583],
  ['=PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9}, 7)', 0.7], ['=PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9}, 5.43)', 0.381], ['=PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9}, 5.43, 1)', 0.3],
  ['=RANK.EQ(7, {7,3.5,3.5,1,2}, 1)', 5], ['=RANK.EQ(2, {7,3.5,3.5,1,2})', 4], ['=RANK.EQ(3.5, {7,3.5,3.5,1,2}, 1)', 3], ['=RANK.AVG(94, {89,88,92,101,94,97,95})', 4],
  ['=LARGE({3,5,3,5,4;4,2,4,6,7}, 3)', 5], ['=LARGE({3,5,3,5,4;4,2,4,6,7}, 7)', 4], ['=SMALL({3,4,5,2,3,4,6,4,7}, 4)', 4], ['=SMALL({1,4,8,3,7,12,54,8,23}, 2)', 3],
  ['=CORREL({3,2,4,5,6},{9,7,12,15,17})', 0.997054486], ['=PEARSON({9,7,5,3,1},{10,6,1,5,3})', 0.699379],
  ['=SLOPE({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', 0.305556], ['=INTERCEPT({2,3,9,1,8},{6,5,11,7,5})', 0.0483871],
  ['=FORECAST(30, {6,7,9,15,21}, {20,28,31,38,40})', 10.607253], ['=FORECAST.LINEAR(30, {6,7,9,15,21}, {20,28,31,38,40})', 10.607253],
  ['=RSQ({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', 0.05795], ['=STEYX({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', 3.305719],
  ['=COVARIANCE.P({3,2,4,5,6},{9,7,12,15,17})', 5.2], ['=COVARIANCE.S({2,4,8},{5,11,12})', 9.666666667],
  ['=NORM.DIST(42, 40, 1.5, TRUE)', 0.9087888], ['=NORM.DIST(42, 40, 1.5, FALSE)', 0.10934], ['=NORM.INV(0.908789, 40, 1.5)', 42.000002],
  ['=NORM.S.DIST(1.333333, TRUE)', 0.908788726], ['=NORM.S.DIST(1.333333, FALSE)', 0.164010148], ['=NORM.S.INV(0.908789)', 1.3333347], ['=STANDARDIZE(42, 40, 1.5)', 1.333333],
  ['=T.DIST(60, 1, TRUE)', 0.99469533], ['=T.DIST(8, 3, FALSE)', 0.00073691], ['=T.DIST.2T(1.959999998, 60)', 0.054645], ['=T.DIST.RT(1.959999998, 60)', 0.027322],
  ['=T.INV(0.75, 2)', 0.8164966], ['=T.INV.2T(0.546449, 60)', 0.606533],
  ['=CHISQ.DIST(0.5, 1, TRUE)', 0.52049988], ['=CHISQ.DIST(2, 3, FALSE)', 0.20755375], ['=CHISQ.DIST.RT(18.307, 10)', 0.0500006],
  ['=CHISQ.INV(0.93, 1)', 3.283020287], ['=CHISQ.INV(0.6, 2)', 1.832581464], ['=CHISQ.INV.RT(0.050001, 10)', 18.306973],
  ['=F.DIST(15.2069, 6, 4, TRUE)', 0.99], ['=F.DIST(15.2069, 6, 4, FALSE)', 0.0012238], ['=F.DIST.RT(15.2069, 6, 4)', 0.01], ['=F.INV(0.01, 6, 4)', 0.10930991], ['=F.INV.RT(0.01, 6, 4)', 15.206865],
  ['=BINOM.DIST(6, 10, 0.5, FALSE)', 0.2050781], ['=POISSON.DIST(2, 5, TRUE)', 0.124652], ['=POISSON.DIST(2, 5, FALSE)', 0.084224],
  ['=EXPON.DIST(0.2, 10, TRUE)', 0.86466472], ['=EXPON.DIST(0.2, 10, FALSE)', 1.35335283],
  ['=GAMMA.DIST(10.00001131, 9, 2, FALSE)', 0.032639], ['=GAMMA.DIST(10.00001131, 9, 2, TRUE)', 0.068094], ['=GAMMA.INV(0.068094, 9, 2)', 10.0000112],
  ['=GAMMALN(4)', 1.791759469], ['=GAMMA(2.5)', 1.329340388], ['=GAMMA(-3.75)', 0.267866129],
  ['=BETA.DIST(2, 8, 10, TRUE, 1, 3)', 0.6854706], ['=BETA.DIST(2, 8, 10, FALSE, 1, 3)', 1.4837646], ['=BETA.INV(0.685470581, 8, 10, 1, 3)', 2],
  ['=WEIBULL.DIST(105, 20, 100, TRUE)', 0.929581], ['=WEIBULL.DIST(105, 20, 100, FALSE)', 0.035589],
  ['=LOGNORM.DIST(4, 3.5, 1.2, TRUE)', 0.0390836], ['=LOGNORM.DIST(4, 3.5, 1.2, FALSE)', 0.0176176], ['=LOGNORM.INV(0.039084, 3.5, 1.2)', 4.0000252],
  ['=CONFIDENCE.NORM(0.05, 2.5, 50)', 0.692952], ['=CONFIDENCE.T(0.05, 1, 50)', 0.284196855], ['=FISHER(0.75)', 0.9729551], ['=FISHERINV(0.972955)', 0.75],
  ['=KURT(3,4,5,2,3,4,5,6,4,7)', -0.151799637], ['=SKEW(3,4,5,2,3,4,5,6,4,7)', 0.359543], ['=GEOMEAN(4,5,8,7,11,4,3)', 5.476987], ['=HARMEAN(4,5,8,7,11,4,3)', 5.028376],
  ['=AVEDEV(4,5,6,7,5,4,3)', 1.020408], ['=DEVSQ(4,5,8,7,11,4,3)', 48], ['=TRIMMEAN({4,5,6,7,2,3,4,5,1,2,3}, 0.2)', 3.777778],
  ['=T.TEST({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1}, 2, 1)', 0.196016], ['=Z.TEST({3,6,7,8,6,5,4,2,1,9}, 4)', 0.090574], ['=Z.TEST({3,6,7,8,6,5,4,2,1,9}, 6)', 0.863043],
  ['=CHISQ.TEST({58,35;11,25;10,23},{45.35,47.65;17.56,18.44;16.09,16.91})', 0.0003082],
  ['=COUNT(A1:A3, 2, "3", TRUE, "x")', 4], ['=COUNTA(A1:A3, "")', 3], ['=COUNTBLANK(A1:A4)', 2], ['=MAX(A1:A3)', 1], ['=MAXA(A1:A3)', 1], ['=MIN(A3)', 0],
] as Array<[string, number]>) check(formula, expected, { A1: 1, A2: 'text', A3: null, A4: '' } as Record<string, string | number | null>);
check('=FREQUENCY({79,85,78,85,50,81,95,88,97},{70,79,89})', [[1], [2], [4], [2]]);
check('=MODE.MULT({1,2,3,4,3,2,1,2,3})', [[2], [3]]);
check('=PERCENTILE.EXC({1,2,3,6,6,6,7,8,9}, 0)', err('#NUM!'));
check('=MODE(1,2,3)', err('#N/A'));
check('=AVERAGE(A1)', err('#DIV/0!'), { A1: 'x' });
check('=SUM(A1:A2)', err('#N/A'), { A1: 1, A2: '=NA()' });
check('=SUBTOTAL(9, A1:A4)', 6, { A1: 1, A2: 2, A3: 3, A4: '=SUBTOTAL(9, A1:A3)' });
check('=SUBTOTAL(109, A1:A3)', 6, { A1: 1, A2: 2, A3: 3 });
check('=AGGREGATE(9, 6, A1:A3)', 4, { A1: 1, A2: '=1/0', A3: 3 });
check('=AGGREGATE(14, 6, A1:A3, 1)', 3, { A1: 1, A2: '=1/0', A3: 3 });

// ---------- logical, LET and LAMBDA ----------
check('=IF(A1>1, "big", "small")', 'small', { A1: 1 });
check('=IF(FALSE, 1)', false);
check('=IF(TRUE,,1)', 0);
check('=IF(A1=0, 0, 1/A1)', 0, { A1: 0 });
check('=IF({1,0,1}, "y", "n")', [['y', 'n', 'y']]);
check('=IFS(A1>90, "A", A1>80, "B", TRUE, "C")', 'B', { A1: 85 });
check('=IFS(FALSE, 1)', err('#N/A'));
check('=IFERROR(1/0, "none")', 'none');
check('=IFERROR({1,0}/{0,1}, "x")', [['x', 0]]);
check('=IFNA(NA(), 5)', 5);
check('=IFNA(1/0, 5)', err('#DIV/0!'));
check('=AND(TRUE, 1, A1:A2)', true, { A1: 'x', A2: true });
check('=OR(FALSE, 0)', false);
check('=XOR(TRUE, TRUE, TRUE)', true);
check('=AND("x")', err('#VALUE!'));
check('=NOT(A1)', true, { A1: 0 });
check('=SWITCH(2, 1, "one", 2, "two", "many")', 'two');
check('=SWITCH(9, 1, "one", "many")', 'many');
check('=SWITCH(9, 1, "one")', err('#N/A'));
check('=CHOOSE(2, "a", "b", "c")', 'b');
check('=SUM(CHOOSE(2, A1:A2, B1:B2))', 7, { A1: 1, A2: 2, B1: 3, B2: 4 });
check('=CHOOSE(4, 1, 2)', err('#VALUE!'));
check('=LET(x, 2, y, x*3, x+y)', 8);
check('=LET(r, A1:A3, SUM(r)/ROWS(r))', 2, { A1: 1, A2: 2, A3: 3 });
check('=LAMBDA(x, x*2)(21)', 42);
check('=LET(f, LAMBDA(a, b, a+b), f(2, 3))', 5);
check('=LAMBDA(x, y, IF(ISOMITTED(y), x, x+y))(5)', 5);
check('=MAP({1,2,3}, LAMBDA(v, v*v))', [[1, 4, 9]]);
check('=REDUCE(0, {1,2,3,4}, LAMBDA(acc, v, acc+v))', 10);
check('=SCAN(0, {1,2,3}, LAMBDA(acc, v, acc+v))', [[1, 3, 6]]);
check('=BYROW({1,2;3,4}, LAMBDA(r, SUM(r)))', [[3], [7]]);
check('=BYCOL({1,2;3,4}, LAMBDA(c, MAX(c)))', [[3, 4]]);
check('=MAKEARRAY(2, 3, LAMBDA(r, c, r*10+c))', [[11, 12, 13], [21, 22, 23]]);
check('=MAP({1,2}, LAMBDA(a, b, a))', err('#VALUE!'));
check('=_xlfn.LET(_xlpm.x, 4, _xlpm.x*2)', 8);

// ---------- information ----------
check('=ISBLANK(A1)', true);
check('=ISBLANK("")', false);
check('=ISNUMBER(A1)', true, { A1: 3 });
check('=ISTEXT(A1:A2)', [[true], [false]], { A1: 'x', A2: 1 });
check('=ISERR(NA())', false);
check('=ISERROR(NA())', true);
check('=ISNA(NA())', true);
check('=ISEVEN(-1)', false);
check('=ISODD(5.9)', true);
check('=ISREF(A1)', true);
check('=ISREF("A1")', false);
check('=ISFORMULA(A1)', true, { A1: '=1+1' });
check('=FORMULATEXT(A1)', '=SUM(1,2)', { A1: '=SUM(1,2)' });
check('=FORMULATEXT(A1)', err('#N/A'), { A1: 3 });
check('=ERROR.TYPE(1/0)', 2);
check('=ERROR.TYPE(NA())', 7);
check('=TYPE(A1:A2)', 64);
check('=TYPE("x")', 2);
check('=N("x")', 0);
check('=N(TRUE)', 1);
check('=T(12)', '');
check('=SHEET()', 1);
check('=SHEETS()', 1);

// ---------- text (published examples) ----------
for (const [formula, expected] of [
  ['=TEXT(1234.567, "$#,##0.00")', '$1,234.57'], ['=TEXT(0.285, "0.0%")', '28.5%'], ['=TEXT(4.34, "# ?/?")', '4 1/3'], ['=TRIM(TEXT(0.34, "# ?/?"))', '1/3'],
  ['=TEXT(12200000, "0.00E+00")', '1.22E+07'], ['=TEXT(1234567898, "[<=9999999]###-####;(###) ###-####")', '(123) 456-7898'], ['=TEXT(1234, "0000000")', '0001234'],
  ['=TEXT(123456, "##0° 00\' 00\'\'")', '12° 34\' 56\'\''], ['=TEXT(1234.567, "#,##0")', '1,235'], ['=TEXT(12200000, "#,##0,")', '12,200'], ['=TEXT(12200000, "0.0,,")', '12.2'],
  ['=TEXT(-1234.5, "#,##0.00;(#,##0.00)")', '(1,234.50)'], ['=TEXT(0, "0.00;-0.00;""zero""")', 'zero'], ['=TEXT(0.5, "h:mm")', '12:00'], ['=TEXT(1.5, "[h]:mm")', '36:00'],
  ['=TEXT(0.75, "h AM/PM")', '6 PM'], ['=TEXT(DATE(2012,3,14), "mm/dd/yy")', '03/14/12'], ['=TEXT(DATE(2012,3,14), "dddd, mmmm d, yyyy")', 'Wednesday, March 14, 2012'],
  ['=TEXT(DATE(2012,3,14)+TIME(13,29,55), "yyyy-mm-dd hh:mm:ss")', '2012-03-14 13:29:55'], ['=TEXT(1.5, "0.0")', '1.5'], ['=TEXT(0.123, "0.0%")', '12.3%'],
  ['=TEXT(1.25, "# ??/??")', '1  1/4 '], ['=TEXT(0.5, "?/8")', '4/8'], ['=TEXT(12345, "##0.0E+0")', '12.3E+3'], ['=TEXT(5, """Qty: ""0")', 'Qty: 5'], ['=TEXT("abc", "@!")', 'abc!'],
  ['=TEXT(-0.001, "0.00")', '0.00'], ['=TEXT(1/3, "General")', '0.333333333'], ['=TEXT(123456789012, "General")', '1.23457E+11'],
  ['=LEFT("Sale Price", 4)', 'Sale'], ['=LEFT("Sweden")', 'S'], ['=RIGHT("Sale Price", 5)', 'Price'], ['=MID("Fluid Flow", 1, 5)', 'Fluid'], ['=MID("Fluid Flow", 7, 20)', 'Flow'], ['=MID("Fluid Flow", 20, 5)', ''],
  ['=SUBSTITUTE("Sales Data", "Sales", "Cost")', 'Cost Data'], ['=SUBSTITUTE("Quarter 1, 2008", "1", "2", 1)', 'Quarter 2, 2008'], ['=SUBSTITUTE("Quarter 1, 2011", "1", "2", 3)', 'Quarter 1, 2012'],
  ['=REPLACE("abcdefghijk", 6, 5, "*")', 'abcde*k'], ['=REPLACE("2009", 3, 2, "10")', '2010'],
  ['=PROPER("this is a TITLE")', 'This Is A Title'], ['=PROPER("2-way street")', '2-Way Street'], ['=PROPER("76BudGet")', '76Budget'],
  ['=TRIM(" First   Quarter Earnings ")', 'First Quarter Earnings'], ['=UPPER("total")', 'TOTAL'], ['=LOWER("E. E. Cummings")', 'e. e. cummings'],
  ['=TEXTJOIN(", ", TRUE, "a", "", "b")', 'a, b'], ['=TEXTJOIN("-", FALSE, A1:A3)', '1--3'], ['=CONCAT("The", " ", "sun")', 'The sun'], ['=CONCATENATE("x", 1, TRUE)', 'x1TRUE'],
  ['=TEXTBEFORE("Red riding hood’s, red hood", "hood")', 'Red riding '], ['=TEXTAFTER("Red riding hood’s, red hood", "hood")', '’s, red hood'], ['=TEXTAFTER("Red riding hood’s, red hood", "HOOD", 1, 1)', '’s, red hood'],
  ['=TEXTAFTER("Red riding hood’s, red hood", "hood", -1)', ''], ['=TEXTBEFORE("Marcus Aurelius", " ")', 'Marcus'], ['=TEXTBEFORE("abc", "x", 1, 0, 0, "none")', 'none'],
  ['=FIXED(1234.567, 1)', '1,234.6'], ['=FIXED(1234.567, -1)', '1,230'], ['=FIXED(-1234.567, -1, TRUE)', '-1230'], ['=FIXED(44.332)', '44.33'],
  ['=DOLLAR(1234.567, 2)', '$1,234.57'], ['=DOLLAR(-1234.567, -2)', '($1,200)'], ['=DOLLAR(-0.123, 4)', '($0.1230)'],
  ['=CHAR(65)', 'A'], ['=CHAR(128)', '€'], ['=REPT("*-", 3)', '*-*-*-'], ['=CLEAN(CHAR(9)&"Monthly report"&CHAR(10))', 'Monthly report'], ['=UNICHAR(9731)', '☃'],
  ['=VALUETOTEXT("x", 1)', '"x"'], ['=ARRAYTOTEXT({1,"a";TRUE,2}, 1)', '{1,"a";TRUE,2}'], ['=ARRAYTOTEXT({1,"a";TRUE,2})', '1, a, TRUE, 2'],
  ['=REGEXREPLACE("2026-12-08", "(\\d+)-(\\d+)-(\\d+)", "$3/$2/$1")', '08/12/2026'], ['=REGEXEXTRACT("Order 4521 shipped", "\\d+")', '4521'], ['=ENCODEURL("a b&c")', 'a%20b%26c'],
] as Array<[string, string]>) check(formula, expected, { A1: 1, A2: null, A3: 3 } as Record<string, number | null>);
for (const [formula, expected] of [
  ['=FIND("M", "Miriam McGovern")', 1], ['=FIND("m", "Miriam McGovern")', 6], ['=FIND("M", "Miriam McGovern", 3)', 8],
  ['=SEARCH("e", "Statements", 6)', 7], ['=SEARCH("margin", "Profit Margin")', 8], ['=SEARCH("p?o", "Profit")', 1], ['=LEN("Phoenix, AZ")', 11],
  ['=VALUE("$1,000")', 1000], ['=VALUE("16:48:00")-VALUE("12:00:00")', 0.2], ['=NUMBERVALUE("2.500,27", ",", ".")', 2500.27], ['=NUMBERVALUE("3.5%")', 0.035],
  ['=CODE("A")', 65], ['=CODE("€")', 128], ['=UNICODE("☃")', 9731],
] as Array<[string, number]>) check(formula, expected);
check('=EXACT("Word", "word")', false);
check('=REGEXTEST("abc", "B", 1)', true);
check('=FIND("z", "abc")', err('#VALUE!'));
check('=TEXTSPLIT("Dakota Texas Ohio", " ")', [['Dakota', 'Texas', 'Ohio']]);
check('=TEXTSPLIT("a=1;b=2", "=", ";")', [['a', '1'], ['b', '2']]);
check('=LEN(A1:A2)', [[3], [1]], { A1: 'abc', A2: 'd' });
check('=REPT("x", 40000)', err('#VALUE!'));

// ---------- dates (published examples; serial numbers in the 1900 system) ----------
for (const [formula, expected] of [
  ['=DATE(2008, 1, 2)', 39449], ['=DATE(108, 1, 2)', 39449], ['=DATE(2008, 14, 2)', 39846], ['=DATE(2008, 1, 35)', 39482], ['=DATE(2008, -3, 2)', 39327],
  ['=DATEVALUE("8/22/2011")', 40777], ['=DATEVALUE("22-MAY-2011")', 40685], ['=DATEVALUE("2011/02/23")', 40597],
  ['=YEAR(DATE(2008,7,5))', 2008], ['=MONTH("15-Apr-11")', 4], ['=DAY("15-Apr-11")', 15], ['=YEAR(0)', 1900], ['=DAY(0)', 0], ['=DAY(60)', 29],
  ['=WEEKDAY(DATE(2008,2,14))', 5], ['=WEEKDAY(DATE(2008,2,14), 2)', 4], ['=WEEKDAY(DATE(2008,2,14), 3)', 3], ['=WEEKDAY(0)', 7],
  ['=WEEKNUM(DATE(2012,3,9))', 10], ['=WEEKNUM(DATE(2012,3,9), 2)', 11], ['=ISOWEEKNUM(DATE(2012,3,9))', 10], ['=ISOWEEKNUM(DATE(2021,1,1))', 53], ['=WEEKNUM(DATE(2021,1,1), 21)', 53],
  ['=EDATE(DATE(2011,1,15), 1)', 40589], ['=EDATE(DATE(2011,1,15), -1)', 40527], ['=EDATE(DATE(2011,1,15), 2)', 40617], ['=EDATE(DATE(2011,1,31), 1)', 40602],
  ['=EOMONTH(DATE(2011,1,1), 1)', 40602], ['=EOMONTH(DATE(2011,1,1), -3)', 40482],
  ['=DATEDIF(DATE(2001,1,1), DATE(2003,1,1), "Y")', 2], ['=DATEDIF(DATE(2001,6,1), DATE(2002,8,15), "D")', 440], ['=DATEDIF(DATE(2001,6,1), DATE(2002,8,15), "YD")', 75], ['=DATEDIF(DATE(2001,6,1), DATE(2002,8,15), "MD")', 14],
  ['=DATEDIF(DATE(2001,6,1), DATE(2002,8,15), "M")', 14], ['=DATEDIF(DATE(2001,6,1), DATE(2002,8,15), "YM")', 2],
  ['=DAYS(DATE(2021,3,15), DATE(2021,2,1))', 42], ['=DAYS360(DATE(2011,1,30), DATE(2011,12,31))', 330], ['=DAYS360(DATE(2011,1,1), DATE(2011,12,31))', 360],
  ['=NETWORKDAYS(DATE(2012,10,1), DATE(2013,3,1))', 110], ['=NETWORKDAYS(DATE(2012,10,1), DATE(2013,3,1), {41235,41247,41295})', 107],
  ['=NETWORKDAYS.INTL(DATE(2006,1,1), DATE(2006,1,31))', 22], ['=NETWORKDAYS.INTL(DATE(2006,2,28), DATE(2006,1,31))', -21],
  ['=NETWORKDAYS.INTL(DATE(2006,1,1), DATE(2006,2,1), 7, {"2006/1/2","2006/1/16"})', 22], ['=NETWORKDAYS.INTL(DATE(2006,1,1), DATE(2006,2,1), "0010001", {"2006/1/2","2006/1/16"})', 20],
  ['=WORKDAY(DATE(2008,10,1), 151)', 39933], ['=WORKDAY(DATE(2008,10,1), 151, {39778,39786,39834})', 39938],
  ['=WORKDAY.INTL(DATE(2012,1,1), 90, 11)', 41013], ['=WORKDAY.INTL(DATE(2012,1,1), 30, 17)', 40944],
  ['=YEARFRAC(DATE(2012,1,1), DATE(2012,7,30))', 0.58055556], ['=YEARFRAC(DATE(2012,1,1), DATE(2012,7,30), 1)', 0.57650273], ['=YEARFRAC(DATE(2012,1,1), DATE(2012,7,30), 3)', 0.57808219],
  ['=TIME(12, 0, 0)', 0.5], ['=TIME(16, 48, 10)', 0.700115741], ['=TIME(27, 0, 0)', 0.125],
  ['=HOUR(0.75)', 18], ['=HOUR("7/18/2011 7:45")', 7], ['=MINUTE("12:45:00 PM")', 45], ['=SECOND("4:48:18 PM")', 18],
  ['=TIMEVALUE("2:24 AM")', 0.1], ['=TIMEVALUE("22-Aug-2011 6:35 AM")', 0.274305556],
  ['=TODAY()', 46364], ['=NOW()', 46364.5],
] as Array<[string, number]>) check(formula, expected);
check('=WORKDAY.INTL(DATE(2012,1,1), 30, 0)', err('#NUM!'));
check('=DATEDIF(DATE(2003,1,1), DATE(2001,1,1), "Y")', err('#NUM!'));
check('=DATE(10000, 1, 1)', err('#NUM!'));

// ---------- lookup and reference ----------
const table = { A1: 'Axel', A2: 'Bea', A3: 'Cy', A4: 'Dee', B1: 10, B2: 20, B3: 30, B4: 40, C1: 'x', C2: 'y', C3: 'z', C4: 'w' };
check('=VLOOKUP("Cy", A1:C4, 2, FALSE)', 30, table);
check('=VLOOKUP("cy", A1:C4, 3, 0)', 'z', table);
check('=VLOOKUP("C*", A1:C4, 2, FALSE)', 30, table);
check('=VLOOKUP("Cz", A1:C4, 2)', 30, table);
check('=VLOOKUP("Aa", A1:C4, 2)', err('#N/A'), table);
check('=VLOOKUP("Cy", A1:C4, 2,)', 30, table);
check('=VLOOKUP("Cy", A1:C4, 4, FALSE)', err('#REF!'), table);
check('=VLOOKUP({"Bea";"Dee"}, A1:C4, 2, FALSE)', [[20], [40]], table);
check('=HLOOKUP(20, {10,20,30;"a","b","c"}, 2, FALSE)', 'b');
check('=LOOKUP(4.19, {4.14,4.19,5.17,5.77,6.39}, {"red","orange","yellow","green","blue"})', 'orange');
check('=LOOKUP(5, {4.14,4.19,5.17,5.77,6.39}, {"red","orange","yellow","green","blue"})', 'orange');
check('=LOOKUP(0, {4.14,4.19}, {"red","orange"})', err('#N/A'));
check('=LOOKUP("C", {"a","b","c","d";1,2,3,4})', 3);
check('=MATCH(39, {25;38;40;41}, 1)', 2);
check('=MATCH(41, {25;38;40;41}, 0)', 4);
check('=MATCH(40, {25;38;40;41}, -1)', err('#N/A'));
check('=MATCH(40, {41;40;38;25}, -1)', 2);
check('=MATCH("b?a", {"Axel";"Bea"}, 0)', 2);
check('=XMATCH(4, {5;4;3})', 2);
check('=XMATCH(3.5, {1;2;3;4}, 1)', 4);
check('=XMATCH(3.5, {1;2;3;4}, -1)', 3);
check('=XMATCH(3, {1;3;3;5}, 0, -1)', 3);
check('=XMATCH(3.5, {1;2;3;4}, 1, 2)', 4);
check('=XMATCH(3.5, {4;3;2;1}, -1, -2)', 2);
check('=XLOOKUP("Bea", A1:A4, B1:C4)', [[20, 'y']], table);
check('=XLOOKUP("Zed", A1:A4, B1:B4, "missing")', 'missing', table);
check('=XLOOKUP("Zed", A1:A4, B1:B4)', err('#N/A'), table);
check('=XLOOKUP(25, B1:B4, A1:A4, , -1)', 'Bea', table);
check('=XLOOKUP(25, B1:B4, A1:A4, , 1)', 'Cy', table);
check('=XLOOKUP("B*", A1:A4, B1:B4, , 2)', 20, table);
check('=SUM(XLOOKUP("Bea", A1:A4, B1:B4):XLOOKUP("Dee", A1:A4, B1:B4))', 90, table);
check('=INDEX({1,2;3,4}, 2, 2)', 4);
check('=INDEX(B1:B4, 3)', 30, table);
check('=INDEX(A1:C1, 2)', 10, table);
check('=SUM(INDEX(A1:C4, 0, 2))', 100, table);
check('=INDEX(A1:C4, 2, 0)', [['Bea', 20, 'y']], table);
check('=SUM(B1:INDEX(B1:B4, 3))', 60, table);
check('=INDEX((A1:A2, B1:B4), 2, 1, 2)', 20, table);
check('=INDEX(B1:B4, 5)', err('#REF!'), table);
check('=SUM(OFFSET(A1, 1, 1, 2, 1))', 50, table);
check('=OFFSET(A1, -1, 0)', err('#REF!'), table);
check('=INDIRECT("B"&2)', 20, table);
check('=SUM(INDIRECT("B1:B4"))', 100, table);
check('=INDIRECT("R3C2", FALSE)', 30, table);
check('=INDIRECT("nonsense")', err('#REF!'), table);
check('=ROW()', 500);
check('=COLUMN()', 52);
check('=ROW(C3:C5)', [[3], [4], [5]], table);
check('=COLUMN(B2:D2)', [[2, 3, 4]], table);
check('=ROWS(A1:C4)', 4, table);
check('=COLUMNS({1,2,3})', 3);
check('=AREAS((A1:A2, B1:B2))', 2, table);
check('=ADDRESS(2, 3)', '$C$2');
check('=ADDRESS(2, 3, 2)', 'C$2');
check('=ADDRESS(2, 3, 2, FALSE)', 'R2C[3]');
check('=ADDRESS(2, 3, 1, FALSE, "[Book1]Sheet1")', "'[Book1]Sheet1'!R2C3");
check('=ADDRESS(2, 3, 1, FALSE, "EXCEL SHEET")', "'EXCEL SHEET'!R2C3");
check('=TRANSPOSE({1,2,3})', [[1], [2], [3]]);
check('=FILTER(A1:B4, B1:B4>15)', [['Bea', 20], ['Cy', 30], ['Dee', 40]], table);
check('=FILTER(A1:A4, B1:B4>99, "none")', 'none', table);
check('=FILTER(A1:A4, B1:B4>99)', err('#CALC!'), table);
check('=SORT({3;1;2})', [[1], [2], [3]]);
check('=SORT({"b",2;"a",1;"c",3}, 2, -1)', [['c', 3], ['b', 2], ['a', 1]]);
check('=SORT({3,1,2}, 1, 1, TRUE)', [[1, 2, 3]]);
check('=SORTBY({"x";"y";"z"}, {3;1;2})', [['y'], ['z'], ['x']]);
check('=UNIQUE({"a";"B";"A";"c"})', [['a'], ['B'], ['c']]);
check('=UNIQUE({1;2;2;3}, FALSE, TRUE)', [[1], [3]]);
check('=TAKE({1,2,3;4,5,6;7,8,9}, 2)', [[1, 2, 3], [4, 5, 6]]);
check('=TAKE({1,2,3;4,5,6;7,8,9}, -1, 2)', [[7, 8]]);
check('=DROP({1,2,3;4,5,6;7,8,9}, 1, -1)', [[4, 5], [7, 8]]);
check('=CHOOSEROWS({1,2;3,4;5,6}, -1, 1)', [[5, 6], [1, 2]]);
check('=CHOOSECOLS({1,2,3;4,5,6}, 3)', [[3], [6]]);
check('=VSTACK({1,2}, {3})', [[1, 2], [3, err('#N/A')]]);
check('=HSTACK({1;2}, {3;4})', [[1, 3], [2, 4]]);
check('=TOCOL({1,2;3,4})', [[1], [2], [3], [4]]);
check('=TOCOL({1,2;3,4}, 0, TRUE)', [[1], [3], [2], [4]]);
check('=TOROW({1;2})', [[1, 2]]);
check('=WRAPROWS({1,2,3,4,5}, 2)', [[1, 2], [3, 4], [5, err('#N/A')]]);
check('=WRAPCOLS({1,2,3}, 2, 0)', [[1, 3], [2, 0]]);
check('=EXPAND({1,2}, 2, 3, "-")', [[1, 2, '-'], ['-', '-', '-']]);
check('=HYPERLINK("https://example.org", "Example")', 'Example');

// ---------- financial (published examples) ----------
for (const [formula, expected] of [
  ['=PMT(0.08/12, 10, 10000)', -1037.032089], ['=PMT(0.06/12, 18*12, 0, 50000)', -129.0811609], ['=FV(0.06/12, 10, -200, -500, 1)', 2581.403374], ['=FV(0.12/12, 12, -1000)', 12682.50301],
  ['=PV(0.08/12, 12*20, 500, , 0)', -59777.14585], ['=NPER(0.12/12, -100, -1000, 10000, 1)', 59.6738657], ['=NPER(0.12/12, -100, -1000)', -9.57859404],
  ['=RATE(4*12, -200, 8000)', 0.007701472], ['=IRR({-70000,12000,15000,18000,21000})', -0.021244848], ['=IRR({-70000,12000,15000,18000,21000,26000})', 0.086630948],
  ['=IRR({-70000,12000,15000}, -0.1)', -0.443506941], ['=NPV(0.1, -10000, 3000, 4200, 6800)', 1188.443412],
  ['=XNPV(0.09, {-10000,2750,4250,3250,2750}, {39448,39508,39751,39859,39904})', 2086.647602], ['=XIRR({-10000,2750,4250,3250,2750}, {39448,39508,39751,39859,39904}, 0.1)', 0.373362535],
  ['=MIRR({-120000,39000,30000,21000,37000,46000}, 0.1, 0.12)', 0.126094], ['=MIRR({-120000,39000,30000,21000}, 0.1, 0.12)', -0.048044655],
  ['=SLN(30000, 7500, 10)', 2250], ['=SYD(30000, 7500, 10, 1)', 4090.909091], ['=SYD(30000, 7500, 10, 10)', 409.0909091],
  ['=DB(1000000, 100000, 6, 1, 7)', 186083.3333], ['=DB(1000000, 100000, 6, 2, 7)', 259639.4167], ['=DB(1000000, 100000, 6, 7, 7)', 15845.09902],
  ['=DDB(2400, 300, 10*365, 1)', 1.315068493], ['=DDB(2400, 300, 10*12, 1, 2)', 40], ['=DDB(2400, 300, 10, 1, 2)', 480], ['=DDB(2400, 300, 10, 2, 1.5)', 306], ['=DDB(2400, 300, 10, 10)', 22.1225472],
  ['=EFFECT(0.0525, 4)', 0.053542667], ['=NOMINAL(0.053543, 4)', 0.05250032],
  ['=IPMT(0.1/12, 1, 3*12, 8000)', -66.66666667], ['=IPMT(0.1, 3, 3, 8000)', -292.4471299], ['=PPMT(0.1/12, 1, 2*12, 2000)', -75.62318601], ['=PPMT(0.08, 10, 10, 200000)', -27598.05346],
  ['=CUMIPMT(0.09/12, 30*12, 125000, 13, 24, 0)', -11135.23213], ['=CUMIPMT(0.09/12, 30*12, 125000, 1, 1, 0)', -937.5],
  ['=CUMPRINC(0.09/12, 30*12, 125000, 13, 24, 0)', -934.1071234], ['=CUMPRINC(0.09/12, 30*12, 125000, 1, 1, 0)', -68.27827118],
  ['=FVSCHEDULE(1, {0.09,0.11,0.1})', 1.33089], ['=PDURATION(0.025, 2000, 2200)', 3.859866163], ['=RRI(96, 10000, 11000)', 0.0009933], ['=ISPMT(0.1/12, 1, 3*12, 8000000)', -64814.81481],
] as Array<[string, number]>) check(formula, expected);
check('=IRR({1,2,3})', err('#NUM!'));

// ---------- the function list covers what models and reports use ----------
const names = new Set(functionNames());
for (const name of ['SUM', 'XLOOKUP', 'FILTER', 'LET', 'LAMBDA', 'TEXTSPLIT', 'XIRR', 'NETWORKDAYS.INTL', 'AGGREGATE', 'NORM.INV']) assert.ok(names.has(name), `${name} is available`);
assert.ok(names.size >= 330, `at least 330 functions (${names.size})`);

assert.deepEqual(failures, [], `${failures.length} formula checks failed:\n${failures.join('\n')}`);
console.log(`sheet formulas: ${names.size} functions checked`);
