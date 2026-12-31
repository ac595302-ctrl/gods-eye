import assert from 'node:assert/strict';
import { retainedAnswerReport, RETAINED_SOURCE_GONE } from '../src/features/report-studio/runtime/retainedAnswerReport';
import { studioReportSchema } from '../src/features/report-studio/contracts/report';
import { splitAnswerVisuals } from '../src/features/ask-ai/runtime/answerVisuals';

// A report made from an Intel Search analysis kept in Unified Memory keeps the answer's visuals and its sources (owner,
// 17 Dec 2026: reports made from Unified Memory got none of Intel Search's visuals). SYNTHETIC answer and records.
const chart = ['```godseye-ui', JSON.stringify({ version: 1, kind: 'timeline', title: 'Port calls by week', items: [{ id: 'w1', label: 'Week one: 12 calls', date: '2026-12-01', detail: 'Harbour count.', citationIds: ['C1'] }, { id: 'w2', label: 'Week two: 17 calls', date: '2026-12-08', detail: 'Second count.', citationIds: ['C3'] }] }), '```'].join('\n');
const answer = `## Port calls\n\nCalls rose in the second week [C1], and a second count agrees [C3].\n\n${chart}`;
const objectId = 'wmobj_research_' + 'a'.repeat(32);
const body = { answer, pictures: ['![Harbour at dawn](/api/connectors/research/retained-answer/' + objectId + '/image/0)'], capturedAt: '2026-12-17T10:00:00Z', engine: 'Codex', model: 'gpt-6.3-astra',
  citations: [{ citation: 'C1', id: 'wmobj_port_1' }, { citation: 'C3', id: 'wmobj_port_3' }, { citation: 'C1', id: 'wmobj_port_1' }], imagesOmitted: 'Pictures past four were not kept.' };
const titles = new Map([['wmobj_port_1', 'Harbour authority weekly calls']]);
const made = retainedAnswerReport({ objectId, title: 'Port calls this month', body, titles, today: 'December 18, 2026' });

assert.equal(made.title, 'Port calls this month');
assert.ok(made.markdown.includes(chart), 'the chart is in the report exactly as Intel Search wrote it');
assert.equal(splitAnswerVisuals(answer).visuals.length, 1, 'the sample answer has one visual');
assert.equal(splitAnswerVisuals(made.markdown).visuals.filter(visual => visual.kind !== 'image').length, splitAnswerVisuals(answer).visuals.length, 'every visual of the answer is in the report');
assert.ok(made.markdown.includes('/image/0)'), 'the kept picture is in the report at its Memory address');
assert.match(made.markdown, /^\*Made on December 18, 2026 from the Intel Search analysis kept in Unified Memory \[C4\], as it was answered on December 17, 2026 \(Codex · gpt-6\.3-astra\)\. Pictures past four were not kept\.\*/);
assert.deepEqual(made.citations.map(item => [item.id, item.remoteId, item.title]), [
  ['C1', 'wmobj_port_1', 'Harbour authority weekly calls'],
  ['C3', 'wmobj_port_3', RETAINED_SOURCE_GONE],
  ['C4', objectId, 'Port calls this month'],
], 'each citation points at the record it stood for, once; the analysis itself takes the next free number');
assert.ok(made.citations.every(item => item.provider === 'memory'));
// The same contract a saved report is checked with.
studioReportSchema.parse({ version: 1, id: '00000000-0000-4000-8000-000000000001', title: made.title, question: made.question, answer: made.markdown, citations: made.citations, createdAt: 1, updatedAt: 1 });
assert.throws(() => retainedAnswerReport({ objectId, title: 'Long', body: { ...body, answer: 'x'.repeat(260_000) }, titles, today: 'December 18, 2026' }), /longer than a report can hold/);
console.log('ok retainedAnswerReport');
