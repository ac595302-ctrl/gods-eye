import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { importReportText, MAX_REPORT_IMPORT_BYTES } from '../src/features/report-studio/runtime/importReport';
import { studioReportSchema } from '../src/features/report-studio/contracts/report';
const source = { version: 1, id: randomUUID(), title: 'Imported synthetic briefing', question: 'Fixture', answer: 'Historical document text', conversationId: randomUUID(), createdAt: 1, updatedAt: 2,
  citations: Array.from({ length: 150 }, (_, at) => ({ id: `W:${at}`, provider: 'news', remoteId: `source-${at}`, title: `Source ${at}`, url: `https://example.test/${at}` })),
  agents: [{ id: 'D1', name: 'Historical verifier', task: 'Earlier fixture mission', state: 'completed', summary: 'Recorded exported result' }],
};
const imported = importReportText(JSON.stringify(source), 50);
assert.notEqual(imported.id, source.id); assert.equal(imported.importSourceId, source.id);
assert.equal(imported.conversationId, undefined, 'Untrusted imported chat IDs never become native resume authority');
assert.equal(imported.importedAt, 50); assert.equal(imported.updatedAt, 2, 'Import preserves original report freshness');
assert.deepEqual(imported.citations, source.citations); assert.deepEqual(imported.agents, source.agents);
assert.equal(studioReportSchema.safeParse(imported).success, true);
assert.notEqual(importReportText(JSON.stringify(source)).id, imported.id, 'Each import is an independent local copy');
for (const raw of ['not JSON', JSON.stringify({ ...source, version: 2 }), JSON.stringify({ ...source, secretNativeThreadId: 'untrusted' }), JSON.stringify({ ...source, citations: [{ ...source.citations[0], provider: 'unsupported' }] })]) assert.throws(() => importReportText(raw), /report JSON|supported Report Studio/);
assert.throws(() => importReportText('界'.repeat(MAX_REPORT_IMPORT_BYTES / 3 + 1)), /too large/);
console.log('Report import retains complete historical content, detaches native chat authority, creates independent IDs and rejects unsupported/oversized data.');
