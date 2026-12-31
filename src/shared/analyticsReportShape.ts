// The exact shapes of the schemas in analyticsReport.ts, checked without zod. The app store checks each value it saves and
// restores with analyticsPersistenceValue (useAppStore compactPersistedValue), so the check is in the app shell; with zod
// it brought ~95 KB of zod into every opening. tests/analyticsReportShape.test.ts holds these checks to zod's answers.

type Check = (value: unknown) => boolean;
type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (max: number, min = 0): Check => value => typeof value === 'string' && value.length >= min && value.length <= max;
const oneOf = (...values: string[]): Check => value => typeof value === 'string' && values.includes(value);
const equals = (expected: string): Check => value => value === expected;
const finite: Check = value => typeof value === 'number' && Number.isFinite(value);
const optional = (check: Check): Check => value => value === undefined || check(value);
function listOf(item: Check, max: number): Check {
  return value => {
    if (!Array.isArray(value) || value.length > max) return false;
    for (let index = 0; index < value.length; index += 1) if (!item(value[index])) return false;
    return true;
  };
}
/** An object with these fields and no others (zod's strict object). */
function exactly(shape: Record<string, Check>): Check {
  const names = Object.keys(shape);
  return value => isFields(value)
    && Object.keys(value).every(name => Object.prototype.hasOwnProperty.call(shape, name))
    && names.every(name => shape[name](value[name]));
}

const config = exactly({
  template: oneOf('document', 'presentation', 'spreadsheet', 'infographic'),
  style: oneOf('brief', 'detailed', 'executive', 'technical'),
  visualPreference: oneOf('text_heavy', 'balanced', 'visual_heavy'),
  textFormat: oneOf('paragraphs', 'bullets'),
  tone: oneOf('professional', 'casual', 'academic', 'persuasive'),
  customInstructions: text(10_000),
});
const section = exactly({
  title: text(1000), content: text(60_000),
  type: optional(oneOf('text', 'table', 'key_metric')),
  tableData: optional(listOf(listOf(text(6000), 100), 2000)),
  metricValue: optional(text(1000)), metricLabel: optional(text(1000)),
});
const chart = exactly({ title: text(1000), type: oneOf('bar', 'line', 'pie'), data: listOf(exactly({ name: text(1000), value: finite }), 10_000) });
const reportFields = exactly({ title: text(1000, 1), summary: text(60_000), sections: listOf(section, 80), charts: optional(listOf(chart, 20)) });
const MAX_REPORT_BYTES = 700_000;
const report: Check = value => reportFields(value) && new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_REPORT_BYTES;
const source = exactly({
  id: text(200), name: text(1000), type: text(200),
  size: value => finite(value) && (value as number) >= 0,
  coverage: oneOf('text-excerpt', 'binary-provider-input'),
});
// zod's string().datetime(): a real calendar date, a time with seconds, any fraction, and Z.
const DATE = '(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))';
const DATETIME = new RegExp(`^${DATE}T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z))$`);
const savedReport = exactly({
  version: equals('analytics-report/v1'), report, config, sources: listOf(source, 12),
  createdAt: value => typeof value === 'string' && DATETIME.test(value), method: equals('legacy-file-summaries'),
});
const session = exactly({ version: equals('analytics-session/v1'), config, report: value => value === null || report(value), sources: optional(listOf(source, 12)) });

/** Narrow typed exception to generic depth compaction. It keeps table rows and
 * chart points intact; arbitrary app/session objects keep the old safeguards. */
export function analyticsPersistenceValue(value: unknown): unknown | undefined {
  if (!isFields(value)) return undefined;
  // Legacy report bodies also need protection before the hydration compactor
  // reaches their nested rows/points. This admits only the bounded exact shape.
  if (Array.isArray(value.sections) && report(value)) return value;
  const fits = value.version === 'analytics-report/v1' ? savedReport(value) : value.version === 'analytics-session/v1' ? session(value) : false;
  return fits ? value : undefined;
}
