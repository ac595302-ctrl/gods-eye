import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
// 17 Dec 2026 (owner: "Codex makes visuals inside Intel Search, and that doesn't seem to be sent over or saved in unified
// memory"): an analysis keeps its answer as written, with visuals, pictures and view, under its own source; the
// description stays prose; reads give the visual back with its citations mapped to the records they stood for.
const root = await mkdtemp(path.join(os.tmpdir(), 'gods-eye-answer-visuals-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite') });
const [{ IntelRuntimeStore }, { ResearchMemoryRetention, RESEARCH_ANSWER_NAMESPACE }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/features/ask-ai/server/research/researchMemory')]);
const memory = new IntelRuntimeStore(path.join(root, 'fixture.sqlite'));
const retention = new ResearchMemoryRetention(memory);
try {
  const view = '{"kind":"timeline","title":"Pier works","citationIds":["C1"],"events":[{"date":"2026-10-01","label":"Eastern pier reopened"}]}';
  const picture = '![Generated illustration — not source evidence](/api/connectors/research/generated-image/0f8b2c1e-1111-4a2b-9c3d-aaaaaaaaaaaa)';
  const answer = `The council reopened the eastern pier on 1 October 2026 [C1].\n\n\`\`\`godseye-ui\n${view}\n\`\`\`\n\nRepairs were phased [C1].`;
  const base = { surface: 'intel', engine: 'codex', model: 'fixture-model', question: 'When did the eastern pier reopen?',
    evidence: [{ citation: { id: 'C1', provider: 'news' as const, remoteId: 'n1', title: 'Harbor council reopens eastern pier', url: 'https://example.com/pier', author: 'Fixture News', date: '2026-10-01' }, excerpt: 'The council reopened the eastern pier on October 1, 2026.', coverage: 'publisher_page' }] };
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const receipt = retention.retainCompleted({ ...base, answer, view: { version: 1, surface: 'intel', stories: [] },
    generatedImages: [{ url: '/api/connectors/research/generated-image/0f8b2c1e-1111-4a2b-9c3d-aaaaaaaaaaaa', mime: 'image/png', base64: png, markdown: picture }] });
  assert.equal(receipt.status, 'retained', JSON.stringify(receipt));
  const object = memory.getWorldMemoryObject(receipt.objectId!)!;
  assert.equal(object.metadata.answerBody, RESEARCH_ANSWER_NAMESPACE);
  assert.equal(object.metadata.answerVisuals, 2, 'one view and one picture');
  assert.ok(!object.description.includes('godseye-ui'), 'the description stays prose for search and reads');
  const body = retention.readAnswerBody(receipt.objectId!)!;
  assert.equal(body.answer, answer, 'the answer is kept exactly as written');
  assert.equal(body.visuals.length, 1); assert.equal(body.visuals[0].language, 'godseye-ui');
  assert.equal(body.images.length, 1); assert.equal(body.images[0].base64, png);
  assert.deepEqual(body.view, { version: 1, surface: 'intel', stories: [] });
  const cited = body.citations.find(item => item.citation === 'C1')!;
  assert.ok(memory.getWorldMemoryObject(cited.id), 'C1 maps to its retained source record');
  // The same turn again reuses the record; a prose-only answer keeps no body.
  const again = retention.retainCompleted({ ...base, answer, view: { version: 1, surface: 'intel', stories: [] },
    generatedImages: [{ url: '/api/connectors/research/generated-image/0f8b2c1e-1111-4a2b-9c3d-aaaaaaaaaaaa', mime: 'image/png', base64: png, markdown: picture }] });
  assert.equal(again.objectId, receipt.objectId);
  const prose = retention.retainCompleted({ ...base, answer: 'The council reopened the eastern pier on 1 October 2026 [C1].' });
  assert.equal(prose.status, 'retained');
  assert.equal(memory.getWorldMemoryObject(prose.objectId!)!.metadata.answerBody, undefined);
  assert.equal(retention.readAnswerBody(prose.objectId!), null);
  // An answer that cites only a feed search result is kept, linked to that article's one canonical record (no copy).
  const observed = memory.ingestCanonicalNewsObservation({ provider: 'Fixture Wire', producerId: 'answer-feed', url: 'https://example.test/harbor-feed', title: 'Harbor feed story', summary: 'Harbor feed story.', content: 'Harbor feed story. Synthetic text.', publisher: 'Fixture News', publishedAt: '2026-11-28T15:00:00.000Z', topic: 'WORLD' } as any);
  memory.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic receipt.' });
  memory.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Synthetic receipt.' });
  const articleRecord = memory.findCanonicalNewsArticleRecordId({ articleId: observed.article.id });
  assert.ok(articleRecord, 'the admitted article has one canonical record');
  assert.equal(memory.findCanonicalNewsArticleRecordId({ url: 'https://www.example.test/harbor-feed?utm_source=feed' }), articleRecord, 'found by its web address too');
  const before = memory.listWorldMemoryObjects({ limit: 500, includeTotal: true } as any).total;
  const feedOnly = retention.retainCompleted({ surface: 'feed', engine: 'codex', model: 'fixture-model', question: 'What happened at the harbor?', answer: 'The harbor story was reported [C1].',
    evidence: [{ citation: { id: 'C1', provider: 'news' as const, remoteId: observed.article.id, title: 'Harbor feed story', url: 'https://example.test/harbor-feed', author: 'Fixture News', date: '2026-11-28' }, excerpt: 'Harbor feed story.', coverage: 'indexed_article_excerpt' }] });
  assert.equal(feedOnly.status, 'retained', JSON.stringify(feedOnly));
  assert.equal(memory.listWorldMemoryObjects({ limit: 500, includeTotal: true } as any).total, before + 1, 'only the analysis is new; no receipt copy of the article');
  const parents = (memory.listWorldMemoryRelations({ objectIds: [feedOnly.objectId], limit: 50 } as any) as any).relations.filter((relation: any) => relation.sourceObjectId === feedOnly.objectId || relation.targetObjectId === feedOnly.objectId);
  assert.ok(parents.some((relation: any) => relation.sourceObjectId === articleRecord || relation.targetObjectId === articleRecord), 'the analysis is linked to the article record');
  const unknownOnly = retention.retainCompleted({ surface: 'feed', engine: 'codex', model: 'fixture-model', question: 'Unadmitted?', answer: 'Something was reported [C1].',
    evidence: [{ citation: { id: 'C1', provider: 'news' as const, remoteId: 'not-admitted', title: 'Not admitted', url: 'https://example.test/nowhere', author: 'X', date: '2026-11-28' }, excerpt: 'x', coverage: 'indexed_article_excerpt' }] });
  assert.equal(unknownOnly.status, 'skipped', 'a feed result the feed never admitted gives nothing to link to');
  console.log('Research answer visuals, pictures and view retained with the analysis and read back passed.');
} finally { memory.close?.(); await rm(root, { recursive: true, force: true }); }
