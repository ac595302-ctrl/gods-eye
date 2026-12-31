import assert from 'node:assert/strict';

// Number formats of our own Sheet engine (F-407 C1). Expected results are the examples in the suites' published
// number-format guidance (placeholders, scaling, sections, colours, dates, elapsed time, fractions) and the General
// display rule for an 11-character cell.
const { formatValue, generalText, isDateFormat } = await import('../src/platform/sheets/shared/format');
const { FormulaError } = await import('../src/platform/sheets/shared/formula/values');

const failures: string[] = [];
function shows(value: Parameters<typeof formatValue>[0], code: string, text: string, color?: string) {
  const out = formatValue(value, code);
  if (out.text !== text) failures.push(`${JSON.stringify(value)} with ${code}: ${JSON.stringify(out.text)} ≠ ${JSON.stringify(text)}`);
  if (color !== undefined && out.color !== color) failures.push(`${JSON.stringify(value)} with ${code}: colour ${out.color} ≠ ${color}`);
}

// Digit placeholders and decimal points.
shows(1234.59, '####.#', '1234.6');
shows(8.9, '#.000', '8.900');
shows(0.631, '0.#', '0.6');
shows(12, '#.0#', '12.0');
shows(1234.568, '#.0#', '1234.57');
shows(44.398, '???.???', ' 44.398');
shows(102.65, '???.???', '102.65 ');
shows(2.8, '???.???', '  2.8  ');
shows(0.5, '#.##', '.5');
shows(5, '00000', '00005');
shows(-5, '0', '-5');
shows(-0.004, '0.00', '0.00');
// Grouping and scaling commas.
shows(12000, '#,###', '12,000');
shows(12000, '#,', '12');
shows(12200000, '0.0,,', '12.2');
shows(1234567.891, '#,##0.00', '1,234,567.89');
// Percent and scientific.
shows(0.5, '0%', '50%');
shows(0.0825, '0.0%', '8.3%');
shows(1 / 3, '0.00E+00', '3.33E-01');
shows(12345678, '0.0E+0', '1.2E+7');
shows(0.000123, '0.00E-00', '1.23E-04');
// Sections, conditions and colours.
shows(-5, '0;[Red]0', '5', '#ff0000');
shows(5, '0;[Red]0', '5', undefined);
shows(0, '0.00;-0.00;"zero"', 'zero');
shows(150, '[>100][Red]0;[Blue]0', '150', '#ff0000');
shows(50, '[>100][Red]0;[Blue]0', '50', '#0000ff');
shows(5, '[Color10]0', '5', '#008000');
shows('abc', '0.00;-0.00;0;"Text: "@', 'Text: abc');
shows('abc', '0.00', 'abc');
shows(true, '0', 'TRUE');
shows(new FormulaError('#N/A', 'missing'), '0.00', '#N/A');
shows(null, '0.00', '');
// Accounting layout: _x leaves a space as wide as x, *x fills (dropped in text), quoted text stays.
shows(1234, '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', ' 1,234 ');
shows(-1234, '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', ' (1,234)');
shows(0, '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', ' - ');
shows(1234.5, '$#,##0.00', '$1,234.50');
shows(1234.5, '[$€-407]#,##0.00', '€1,234.50');
shows(5, '\\$0', '$5');
// Fractions.
shows(5.25, '# ???/???', '5   1/4  ');
shows(0.25, '# ?/?', ' 1/4');
shows(2, '# ?/?', '2    ');
shows(0.5, '?/8', '4/8');
shows(0.33, '# ?/100', ' 33/100');
shows(1.999, '# ?/?', '2    ');
// Dates and times (1900 system, with its 29 February 1900).
shows(45000, 'yyyy-mm-dd', '2023-03-15');
shows(45000, 'dddd, mmmm d, yyyy', 'Wednesday, March 15, 2023');
shows(45000, 'ddd d mmm yy', 'Wed 15 Mar 23');
shows(45000, 'mmmmm', 'M');
shows(60, 'm/d/yyyy', '2/29/1900');
shows(61, 'm/d/yyyy', '3/1/1900');
shows(0, 'm/d/yyyy', '1/0/1900');
shows(1.75, '[h]:mm:ss', '42:00:00');
shows(1.75, '[mm]', '2520');
shows(1 / 86_400, 'h:mm:ss', '0:00:01');
shows(0.5, 'h:mm:ss AM/PM', '12:00:00 PM');
shows(0, 'h AM/PM', '12 AM');
shows(5.04 / 86_400, 'mm:ss.0', '00:05.0');
shows(45000.75, 'yyyy-mm-dd hh:mm', '2023-03-15 18:00');
shows(45000.999999, 'yyyy-mm-dd hh:mm:ss', '2023-03-16 00:00:00');
shows(-1, 'yyyy-mm-dd', '###########');

// General in an 11-character cell.
assert.equal(generalText(123456789012), '1.23457E+11');
assert.equal(generalText(0.1234567891234), '0.123456789');
assert.equal(generalText(1234567.891), '1234567.891');
assert.equal(generalText(-1234567.891), '-1234567.89');
assert.equal(generalText(1e-10), '1E-10');
assert.equal(generalText(0.1 + 0.2), '0.3');
assert.equal(generalText(100), '100');
assert.equal(formatValue(1 / 3, 'General').text, '0.333333333');

assert.equal(isDateFormat('yyyy-mm-dd'), true);
assert.equal(isDateFormat('[h]:mm'), true);
assert.equal(isDateFormat('0.00'), false);
assert.equal(isDateFormat('"m"0'), false, 'quoted letters are not a date');
assert.equal(isDateFormat('#,##0;[Red]-#,##0'), false, 'a colour name is not a date');

assert.deepEqual(failures, [], `${failures.length} format checks failed:\n${failures.join('\n')}`);
console.log('sheet formats: published examples pass');
