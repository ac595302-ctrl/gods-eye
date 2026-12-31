import assert from 'node:assert/strict';
import { asOfNoteLines, citationsAfter, validAsOf } from '../src/features/report-studio/runtime/reportAsOf';
import { studioReportSchema } from '../src/features/report-studio/contracts/report';
import { thesisMemoContext } from '../src/shared/investigationThesis';

// Gap 9 (7 Dec 2026). SYNTHETIC citations around a cutoff of 30 November 2026.
assert.equal(validAsOf('2026-11-30T18:00:00.000Z'), '2026-11-30T18:00:00.000Z');
assert.equal(validAsOf('2026-11-30'), '2026-11-30');
for (const bad of ['', 'yesterday', '2026-13-45', 42, null, '30/11/2026']) assert.equal(validAsOf(bad), undefined, String(bad));
const cite = (id: string, date?: string) => ({ id, title: 'Report ' + id, ...(date ? { date } : {}) });
const split = citationsAfter([cite('a', '2026-11-29'), cite('b', '2026-11-30'), cite('c', '2026-11-30T23:30:00Z'), cite('d', '2026-12-01T00:10:00Z'), cite('e'), cite('f', 'not a date'), cite('g', 'Mon, 01 Dec 2026 09:00:00 GMT')], '2026-11-30T18:00:00.000Z');
assert.deepEqual(split.within.map(item => item.id), ['a', 'b', 'c'], 'a source dated on the cutoff day counts as known by it');
assert.deepEqual(split.after.map(item => item.id), ['d', 'g'], 'later days, in ISO or RFC dates, are after');
assert.deepEqual(split.undated.map(item => item.id), ['e', 'f'], 'a missing or unreadable date is named, never assumed');
const words = (iso: string) => iso.slice(0, 10);
assert.deepEqual(asOfNoteLines([cite('a', '2026-11-29'), cite('d', '2026-12-02'), cite('e')], '2026-11-30', words), [
  'As of 2026-11-30.', 'Published after that date, so they must not support this report: Report d.', 'No publication date, so check them before relying on them: Report e.']);
assert.deepEqual(asOfNoteLines([cite('a', '2026-11-29')], '2026-11-30', words), ['As of 2026-11-30.']);
// The saved report keeps the cutoff; older reports without one still parse.
const report = { version: 1, id: '00000000-0000-4000-8000-000000000001', title: 'Memo', question: 'q', answer: 'a', citations: [], createdAt: 1, updatedAt: 1 } as const;
assert.equal(studioReportSchema.parse({ ...report, asOf: '2026-11-30T18:00:00.000Z' }).asOf, '2026-11-30T18:00:00.000Z');
assert.equal(studioReportSchema.parse(report).asOf, undefined);
// The thesis launch carries its view's date.
const at = '2026-11-30T18:00:00.000Z';
const context = thesisMemoContext({ name: 'Synthetic port thesis', brief: '', items: [], thesis: { contract: 'x', measures: [], views: [{ id: '00000000-0000-4000-8000-000000000002', recordedAt: at, author: 'operator', asOf: at, view: 'Port reopens within a week.', claims: [], exposures: [], changeMind: [], next: [] }] } as any });
assert.equal((context as { asOf?: string }).asOf, at);
console.log('Report as-of: the thesis date travels to the report; later and undated sources are named; old reports still read.');
