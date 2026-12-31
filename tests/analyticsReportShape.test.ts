import assert from 'node:assert/strict';
import { analyticsReportSchema, analyticsSessionSchema, savedAnalyticsReportSchema } from '../src/shared/analyticsReport';
import { analyticsPersistenceValue } from '../src/shared/analyticsReportShape';

// The store's zod-free check (analyticsReportShape.ts) must give zod's answer for every value: the same values keep their
// rows and points, and the same values fall to the generic compactor.
function zodAnswer(value: unknown) {
  if (!value || typeof value !== 'object') return false;
  const fields = value as Record<string, unknown>;
  if (Array.isArray(fields.sections) && analyticsReportSchema.safeParse(value).success) return true;
  if (fields.version === 'analytics-report/v1') return savedAnalyticsReportSchema.safeParse(value).success;
  if (fields.version === 'analytics-session/v1') return analyticsSessionSchema.safeParse(value).success;
  return false;
}

const config = { template: 'document', style: 'brief', visualPreference: 'balanced', textFormat: 'bullets', tone: 'professional', customInstructions: '' };
const report = {
  title: 'Q3', summary: 'Sum',
  sections: [{ title: 'A', content: 'B', type: 'table', tableData: [['1', '2']], metricValue: '4', metricLabel: 'x' }],
  charts: [{ title: 'C', type: 'bar', data: [{ name: 'n', value: 2 }] }],
};
const source = { id: 's', name: 'file.csv', type: 'text/csv', size: 10, coverage: 'text-excerpt' };
const saved = { version: 'analytics-report/v1', report, config, sources: [source], createdAt: '2026-12-06T10:00:00.123Z', method: 'legacy-file-summaries' };
const session = { version: 'analytics-session/v1', config, report, sources: [source] };

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
function variants(base: Record<string, any>) {
  const out: unknown[] = [base];
  const edit = (change: (value: any) => void) => { const copy = clone(base); change(copy); out.push(copy); };
  const values = [undefined, null, '', 'x', 'a'.repeat(201), 'a'.repeat(1001), 'a'.repeat(10_001), 0, -1, NaN, Infinity, 1.5, true, [], {}, ['x']];
  const paths: string[][] = [];
  const walk = (value: any, path: string[]) => {
    paths.push(path);
    if (value && typeof value === 'object') for (const key of Object.keys(value)) walk(value[key], [...path, key]);
  };
  walk(base, []);
  for (const path of paths.filter(path => path.length)) {
    for (const next of values) edit(copy => { let at = copy; for (const key of path.slice(0, -1)) at = at[key]; at[path.at(-1)!] = next; });
    edit(copy => { let at = copy; for (const key of path.slice(0, -1)) at = at[key]; delete at[path.at(-1)!]; });
    edit(copy => { let at = copy; for (const key of path) at = at?.[key]; if (at && typeof at === 'object' && !Array.isArray(at)) at.extra = 1; });
  }
  return out;
}

const cases: unknown[] = [
  ...variants(report), ...variants(saved), ...variants(session),
  { ...session, report: null }, { ...session, sources: undefined },
  { ...report, title: 'a'.repeat(1000) }, { ...report, title: 'a'.repeat(1001) },
  { ...report, sections: Array.from({ length: 80 }, () => ({ title: '', content: '' })) },
  { ...report, sections: Array.from({ length: 81 }, () => ({ title: '', content: '' })) },
  { ...report, sections: [{ title: '', content: 'a'.repeat(60_000) }, ...Array.from({ length: 11 }, () => ({ title: '', content: 'b'.repeat(60_000) }))] },
  { ...report, charts: [{ title: '', type: 'line', data: [{ name: '', value: -0 }] }] },
  { ...saved, sources: Array.from({ length: 13 }, () => source) },
  { ...saved, sources: [{ ...source, size: -0 }] },
  ...['2026-02-29T10:00:00Z', '2024-02-29T10:00:00Z', '2026-12-06T24:00:00Z', '2026-12-06T10:00Z', '2026-12-06T10:00:00+01:00', '2026-12-06T10:00:00.5Z', '2026-13-01T10:00:00Z', '2026-04-31T10:00:00Z', '2026-12-06 10:00:00Z', ' 2026-12-06T10:00:00Z']
    .map(createdAt => ({ ...saved, createdAt })),
  'text', 7, null, [], { version: 'other' }, { sections: 'x' },
];

let checked = 0;
for (const value of cases) {
  const expected = zodAnswer(value);
  const kept = analyticsPersistenceValue(value);
  assert.equal(kept !== undefined, expected, `the same answer as zod for ${JSON.stringify(value)?.slice(0, 300)}`);
  if (kept !== undefined) assert.deepEqual(kept, value, 'a value that fits is kept whole');
  checked += 1;
}
assert.ok(checked > 400, `checked ${checked} values`);
assert.ok(cases.some(value => zodAnswer(value)) && cases.some(value => !zodAnswer(value)), 'both answers are tested');
console.log(`analyticsReportShape: ${checked} values, the same answers as zod`);
