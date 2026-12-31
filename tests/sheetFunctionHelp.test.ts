import assert from 'node:assert/strict';

// Argument hints (F-407 C1c-3g). The help for each function is checked against the engine itself: every function the
// engine has is described, its syntax allows exactly the argument counts the engine accepts (a few listed exceptions
// where the engine is kinder than the suites' syntax), and every argument a hint can show has a description. The caret
// cases are worked out by hand from how both suites mark the argument being written.
const { functionNames, functionSpec } = await import('../src/platform/sheets/shared/formula/functions/index');
const data = await import('../src/platform/sheets/ui/functionHelpData');
const { INTERNAL_FUNCTIONS, callAt, describeArgument, formulaHint, paramAt, parseSyntax, syntaxBounds } = await import('../src/platform/sheets/ui/functionHelp');
const table = { entries: data.FUNCTION_HELP, shared: data.ARGUMENTS, free: data.FREE_SYNTAX };

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };

// ---------- the help matches the engine ----------
const engine = functionNames();
same(engine.filter(name => !data.FUNCTION_HELP[name]), [], 'every function the engine has is described');
same(Object.keys(data.FUNCTION_HELP).filter(name => !functionSpec(name)), [], 'nothing is described that the engine does not have');
// The engine accepts fewer arguments than the published syntax asks for here; the hint shows the published form.
const KINDER = { IF: 'the engine takes IF(test) alone; both suites ask for value_if_true' };
const kinder: string[] = [];
for (const name of engine) {
  const entry = data.FUNCTION_HELP[name];
  const spec = functionSpec(name)!;
  if (!entry) continue;
  check(entry[1].length > 10 && entry[1].endsWith('.'), `${name}: the description is one whole sentence`);
  if (data.FREE_SYNTAX[name]) {
    same([spec.min, spec.max], [data.FREE_SYNTAX[name].min, data.FREE_SYNTAX[name].max], `${name}: the free syntax keeps the engine's counts`);
    continue;
  }
  let syntax;
  try { syntax = parseSyntax(entry[0]); } catch (error) { failures.push(`${name}: ${(error as Error).message}`); continue; }
  const bounds = syntaxBounds(syntax);
  if (bounds.max === Infinity) check(spec.max >= 250, `${name}: the syntax repeats but the engine takes only ${spec.max}`);
  else same(bounds.max, spec.max, `${name}: the most arguments`);
  if (bounds.min !== spec.min) {
    if (bounds.min > spec.min && name in KINDER) kinder.push(name);
    else failures.push(`${name}: the syntax needs ${bounds.min} arguments, the engine ${spec.min}`);
  }
  // Every argument a hint can show is described, the repeated ones too (three rounds).
  const shown = syntax.params.length + (syntax.repeat ? syntax.repeat.size * 3 : 0);
  for (let index = 0; index < shown; index += 1) {
    const param = paramAt(syntax, index)!;
    const about = describeArgument(table, entry, param.name);
    check(Boolean(about && about.endsWith('.')), `${name}: ${param.name} has no description`);
  }
  if (syntax.repeat) {
    for (let index = syntax.repeat.from; index < syntax.repeat.from + syntax.repeat.size; index += 1) {
      check(/\d$/.test(syntax.params[index].name), `${name}: a repeated argument (${syntax.params[index].name}) is numbered`);
    }
  }
}
same(kinder.sort(), Object.keys(KINDER).sort(), 'the only functions where the engine takes fewer arguments than the syntax');
same([...INTERNAL_FUNCTIONS].filter(name => !functionSpec(name)), [], 'the internal functions are the engine\'s');

// ---------- the syntax ----------
same(parseSyntax('number1, [number2], …'), { params: [{ name: 'number1', optional: false, group: 0 }, { name: 'number2', optional: true, group: 1 }], repeat: { from: 1, size: 1 } }, 'SUM\'s form');
same(parseSyntax('criteria_range1, criteria1, [criteria_range2, criteria2], …').repeat, { from: 2, size: 2 }, 'a pair repeats together');
same(paramAt(parseSyntax('number1, [number2], …'), 4)?.name, 'number5', 'the fifth number is number5');
same(paramAt(parseSyntax('sum_range, criteria_range1, criteria1, [criteria_range2, criteria2], …'), 5)?.name, 'criteria_range3', 'SUMIFS\' sixth argument starts the third test');
same(paramAt(parseSyntax('lookup_value, table_array, col_index_num, [range_lookup]'), 4), null, 'VLOOKUP has no fifth argument');

// ---------- the call at the caret ----------
const at = (text: string) => { const caret = text.indexOf('|'); return callAt(text.replace('|', ''), caret); };
same(at('=SUM(|'), { name: 'SUM', argument: 0, open: 4 }, 'just opened: the first argument');
same(at('=VLOOKUP(A2, B:C, |'), { name: 'VLOOKUP', argument: 2, open: 8 }, 'after two commas: the third argument');
same(at('=IF(A1>0, SUM(B1:B4|), 0)')?.name, 'SUM', 'the innermost call');
same(at('=IF(A1>0, SUM(B1:B4), |0)'), { name: 'IF', argument: 2, open: 3 }, 'after a closed call, the call around it');
same(at('=TEXT(A1, "d, mmm|'), { name: 'TEXT', argument: 1, open: 5 }, 'a comma in a string is not a separator; the caret may be in the string');
same(at('=TEXT(A1, "a""b, c", |'), { name: 'TEXT', argument: 2, open: 5 }, 'a doubled quote stays in the string');
same(at("=SUM('Sales, 2026'!A1, |"), { name: 'SUM', argument: 1, open: 4 }, 'a comma in a quoted sheet name is not a separator');
same(at('=SUM({1,2;3,4}, |'), { name: 'SUM', argument: 1, open: 4 }, 'commas in an array constant are not separators');
same(at('=SUM({1,2|'), { name: 'SUM', argument: 0, open: 4 }, 'inside an array constant, the call around it');
same(at('=SUM(Orders[[#This Row],[Amount]], |'), { name: 'SUM', argument: 1, open: 4 }, 'a comma in a structured reference is not a separator');
same(at('=SUM((A1,B1), |'), { name: 'SUM', argument: 1, open: 4 }, 'a comma in brackets without a name is an area list');
same(at('=_xlfn.XLOOKUP(A1, |'), { name: 'XLOOKUP', argument: 1, open: 14 }, 'a file\'s prefix is not part of the name');
same(at('=FORECAST.LINEAR(|'), { name: 'FORECAST.LINEAR', argument: 0, open: 16 }, 'a name with a dot');
same([at('=SUM(A1)|'), at('=A1+|'), at('SUM(|'), at('=SU|M(A1')], [null, null, null, null], 'no hint outside a call or a formula, or before the bracket');
same(at('=LOG10(|')?.name, 'LOG10', 'a name with digits');

// ---------- the hint ----------
const hint = (text: string) => { const caret = text.indexOf('|'); return formulaHint(table, text.replace('|', ''), caret); };
const line = (h: ReturnType<typeof hint>) => h?.segments.map(segment => (segment.kind === 'current' ? `<${segment.text}>` : segment.text)).join('');
same(line(hint('=VLOOKUP(A2, |')), 'VLOOKUP(lookup_value, <table_array>, col_index_num, [range_lookup])', 'VLOOKUP with its second argument marked');
same(hint('=VLOOKUP(A2, |')?.current, { name: 'table_array', about: 'The table. The value is looked for in its first column.' }, 'and what it is');
same(line(hint('=SUM(|')), 'SUM(<number1>, [number2], …)', 'SUM as both suites write it');
same(line(hint('=SUM(1, 2, 3, |')), 'SUM(number1, [number2], [number3], [<number4>], …)', 'the repeated numbers grow as they are written');
same(line(hint('=SUMIFS(C:C, A:A, "x", B:B, |')), 'SUMIFS(sum_range, criteria_range1, criteria1, [criteria_range2, <criteria2>], …)', 'a test pair in one bracket');
same(line(hint('=SUMIFS(C:C, A:A, "x", B:B, ">1", |')), 'SUMIFS(sum_range, criteria_range1, criteria1, [criteria_range2, criteria2], [<criteria_range3>, criteria3], …)', 'the next pair opens');
same(line(hint('=SORTBY(A2:B9, B2:B9, -1, |')), 'SORTBY(array, by_array1, [sort_order1], [<by_array2>, sort_order2], …)', 'SORTBY\'s first order stands alone; the pairs follow');
same(hint('=COUNTIF(A:A, |')?.current?.about, 'The test: a value, or a comparison in quotes such as ">10", "<>Done" or "A*".', 'COUNTIF\'s criteria');
same(hint('=PMT(5%/12, 60, |')?.current, { name: 'pv', about: data.ARGUMENTS.pv }, 'a shared meaning where the function adds nothing');
const tooMany = hint('=VLOOKUP(A1, B:C, 2, FALSE, |');
same([tooMany?.tooMany, tooMany?.current, line(tooMany)], ['VLOOKUP takes 3 or 4 arguments.', null, 'VLOOKUP(lookup_value, table_array, col_index_num, [range_lookup])'], 'one argument too many is said');
same(hint('=LEN(A1, |')?.tooMany, 'LEN takes 1 argument.', 'one argument');
same(hint('=ADDRESS(1, 2, 3, 4, 5, |')?.tooMany, 'ADDRESS takes 2 to 5 arguments.', 'a range of counts');
const now = hint('=NOW(|');
same([line(now), now?.current, now?.tooMany, now?.spoken], ['NOW()', null, null, 'NOW: The date and time now. It changes each time the sheet calculates.'], 'a function with no arguments shows what it does');
same([line(hint('=LAMBDA(x, |')), hint('=LAMBDA(x, |')?.current], ['LAMBDA([parameter1, parameter2, …,] calculation)', null], 'LAMBDA is shown as written: its last argument is the calculation');
same(hint('=VLOOKUP(A2, B:C, |')?.spoken, 'VLOOKUP, argument 3 of 4: col_index_num. The column of the table to give the result from, from 1.', 'what a screen reader hears');
same(hint('=VLOOKUP(A2, B:C, 2, |')?.spoken.includes('can be left out'), true, 'an optional argument is said to be one');
same(hint('=MYFUNCTION(|'), null, 'no hint for a name the Sheet does not know');

if (failures.length) {
  console.error(`${failures.length} function help check(s) failed:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`function help: ${engine.length} functions described and held to the engine's argument counts; caret and hint checks pass`);
