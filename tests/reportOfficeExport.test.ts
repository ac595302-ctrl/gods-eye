import assert from 'node:assert/strict';
import { reportOfficeContent } from '../src/features/report-studio/runtime/reportOffice';
import { readCitationCheckResult, requestCitationChecks } from '../src/platform/citations/client/citationClient';
import type { StudioReport } from '../src/features/report-studio/contracts/report';

// Report Studio's Word and PowerPoint content (7 Dec 2026). SYNTHETIC report; the citation check request is answered by a
// stub, and the export itself makes no request.
const visual = JSON.stringify({ version: 1, kind: 'compare', title: 'Synthetic throughput', unit: 'TEU', items: [{ id: 'a', label: 'Before', value: 41000, citationIds: ['C1'] }, { id: 'b', label: 'Now', value: 9500 }] });
const report = {
  version: 1, id: '00000000-0000-4000-8000-000000000001', title: 'Synthetic port report', question: 'What changed?', createdAt: Date.parse('2026-12-07T09:00:00Z'), updatedAt: Date.parse('2026-12-07T10:00:00Z'),
  answer: `# Synthetic port report\n\n## What changed\nWork stopped at "the synthetic port gates" [C1]. See [the notice](https://example.com/notice).\n\n\`\`\`godseye-ui\n${visual}\n\`\`\`\n\n\`\`\`godseye-market\n{"version":1,"symbol":"SPRT","range":"1M"}\n\`\`\`\n\n## Next\nWatch the queue.`,
  citations: [{ id: 'C1', provider: 'news', remoteId: 'n1', title: 'Synthetic wire report', url: 'https://example.com/wire', author: 'Synthetic Wire', date: '2026-12-07' }],
} as unknown as StudioReport;

let requests = 0;
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  requests += 1;
  const body = JSON.parse(String(init?.body)) as { citations: Array<{ key: string; url?: string }> };
  return new Response(JSON.stringify({ checkedAt: '2026-12-07T10:05:00.000Z', summary: { checked: 1, exact: 1, notFound: 0, broken: 0, unverified: 0 }, checks: body.citations.map(item => ({ key: item.key, url: item.url, quote: { verdict: 'exact', context: 'Work stopped at the synthetic port gates.' }, link: { verdict: 'ok', status: 200, checkedAt: '2026-12-07T10:05:00.000Z' } })) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

const before = await reportOfficeContent(report);
assert.equal(requests, 0, 'exporting asks nothing of the network');
assert.match(before.markdown, /## What changed/); assert.match(before.markdown, /\[1\]/, 'a citation marker becomes its source number');
assert.ok(!before.markdown.includes('[C1]'), 'no internal citation marker is left');
assert.match(before.markdown, /### Synthetic throughput/); assert.match(before.markdown, /\| Before \| 41000 \|/, 'a comparison becomes a table');
assert.match(before.markdown, /Market chart: SPRT, 1M\. .*holds no prices/, 'a market chart is named, never drawn from invented prices');
assert.ok(!/"version"\s*:/.test(before.markdown), 'no raw JSON in the document');
assert.equal(before.references[0].label, 'Synthetic wire report'); assert.equal(before.references[0].url, 'https://example.com/wire');
assert.ok(!before.references[0].note?.includes('quoted words'), 'no check result before a check ran');

await requestCitationChecks(report.answer, report.citations);
assert.equal(requests, 1);
const after = await reportOfficeContent(report);
assert.equal(requests, 1, 'the export reuses the check that ran; it never starts one');
assert.match(after.references[0].note || '', /The quoted words are in the retained source\. The link opens\./);
assert.match(after.subtitle, /citations checked/);

// A reply in another form (a proxy page, an older server) is a failed check, never a result the view would break on.
globalThis.fetch = (async () => new Response(JSON.stringify({ engines: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
await assert.rejects(requestCitationChecks('Another synthetic answer [C1].', report.citations), /unexpected form/);
assert.equal(readCitationCheckResult({ checkedAt: 'x', checks: [{ key: 'C1', quote: { verdict: 'maybe' }, link: { verdict: 'ok', checkedAt: 'x' } }], summary: { checked: 1, exact: 0, notFound: 0, broken: 0, unverified: 1 } }), null, 'an unknown verdict is refused');
assert.ok(readCitationCheckResult({ checkedAt: 'x', checks: [], summary: { checked: 0, exact: 0, notFound: 0, broken: 0, unverified: 0 } }));

console.log('report office content: sections, numbered sources, visuals as tables, market charts named, earlier checks carried, no request');
