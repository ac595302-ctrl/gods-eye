import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import { EncryptedResearchConversationStore } from '../src/features/ask-ai/server/research/conversationStore';
import { createResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationAdapter';
import { runFeedWithConversation } from '../src/features/ask-ai/server/research/conversationRoutes';
import { priorPublicEvidence, priorPublicPromptEvidence } from '../src/features/ask-ai/server/research/priorEvidence';
import { nativeResearchFailure } from '../src/features/ask-ai/server/research/nativeResearchFailure';
import { CodexResearchError } from '../src/features/ask-ai/server/research/codexEngine';
import { defaultIntelWorkflow } from '../src/shared/intelWorkflow';
import { studioReportSchema } from '../src/features/report-studio/contracts/report';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'research-source-capacity-'));
const priorKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_VAULT_KEY = 'synthetic-source-capacity-test-key';
const index = new FeedResearchSourceIndex();
let child = 0;
const engine: ResearchEngine = {
  id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }, { id: 'gpt-6-luna', name: 'Luna fixture', efforts: ['xhigh'] }] }),
  login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  run: async input => {
    if (input.developerInstructions?.includes('HOST EXPERT PLANNING ONLY')) return JSON.stringify({ tasks: Array.from({ length: 8 }, (_, at) => ({ name: `Expert ${at}`, role: 'discovery-search-scout', mission: `Inspect synthetic angle ${at}`, citationIds: [] })) });
    const preparation = input.developerInstructions?.includes('PARENT EVIDENCE PREPARATION ONLY');
    const group = preparation ? 'preparation' : input.model === 'gpt-6-luna' ? `child-${child++}` : 'parent';
    const count = preparation ? 70 : 160;
    for (let at = 0; at < count; at++) {
      input.onNativeWebSearch?.({ id: `${group}-${at}`, tool: 'codex_web_search', summary: `Synthetic ${group} ${at}`, state: 'completed' });
      const citation = { id: `W${at + 1}`, provider: 'news' as const, remoteId: `${group}-${at}`, title: `Synthetic ${group} ${at}`, url: `https://example.test/${group}/${at}` };
      input.onNativeWebCitation?.(citation);
      input.onNativeWebCitation?.(citation); // One receipt per actual URL.
      // The same page again with tracking words in its address: still one source (26 Dec 2026, one calendar page was listed nine times).
      input.onNativeWebCitation?.({ ...citation, id: `W${at + 5001}`, url: `${citation.url}?utm_source=x&trk=${at}` });
    }
    return 'Synthetic source collection [source](https://example.test/parent/0).';
  },
};
const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('No private tools'); } });
try {
  const file = path.join(root, 'conversations.json');
  const encrypted = new EncryptedResearchConversationStore(file);
  const persistence = createResearchConversationPersistence(encrypted);
  const project = persistence.createProject('Synthetic', 'Intel Search');
  const other = persistence.createConversation(project.id, 'Unrelated chat');
  for (const deep of [false, true]) {
    const chat = persistence.createConversation(project.id, deep ? 'DeepThink' : 'Normal');
    const graph = defaultIntelWorkflow();
    if (deep) graph.deepThink = { enabled: true, count: 8, model: 'gpt-6-luna', effort: 'xhigh' };
    const events: ResearchEvent[] = [];
    await runFeedWithConversation(persistence, service, { conversationId: chat.id, surface: 'intel', engine: 'codex', model: 'fixture', effort: 'low', requestKey: randomUUID(), question: 'Collect synthetic sources', selectedIds: [], intelWorkflow: graph }, event => events.push(event), new AbortController().signal);
    assert.ok(events.some(event => event.type === 'completed' && event.state === 'completed'));
    const saved = createResearchConversationPersistence(new EncryptedResearchConversationStore(file)).getConversation(chat.id).turns[0];
    const expected = deep ? 70 + 8 * 160 + 160 : 160;
    assert.equal(saved.citations.length, expected);
    assert.equal(new Set(saved.citations.map(citation => citation.id)).size, expected, 'Independent W1 counters never overwrite a different source');
    assert.equal(saved.traces.length, expected, 'Saved activity is not cut off at 200');
    if (deep) assert.equal(saved.agents?.filter(agent => /^D\d+$/.test(agent.id) && agent.state === 'completed').length, 8);
    assert.equal(studioReportSchema.safeParse({ version: 1, id: randomUUID(), title: 'Synthetic report', question: saved.question, answer: saved.answer, citations: saved.citations, createdAt: 1, updatedAt: 1 }).success, true);
    const receipts = priorPublicEvidence(saved.citations);
    assert.equal(receipts.sources.length, expected, 'Historical validation retains the full source set');
    const prompt = priorPublicPromptEvidence(receipts.sources, 2000);
    assert.ok(Buffer.byteLength(JSON.stringify(prompt)) <= 2000);
    assert.ok(prompt.length < expected, 'Prompt byte coverage is distinct from saved receipt retention');
  }
  assert.equal(persistence.getConversation(other.id).turns.length, 0, 'Sources remain scoped to their saved conversation');
  assert.doesNotMatch(fs.readdirSync(encrypted.folder).map(name => fs.readFileSync(path.join(encrypted.folder, name), 'latin1')).join(''), /Synthetic source|example\.test/);
  assert.match(nativeResearchFailure(new CodexResearchError('timeout', 'private-secret-error'))!, /time limit/);
  assert.match(nativeResearchFailure(new CodexResearchError('host_callback', 'private-secret-error'))!, /stopped safely/);
  assert.equal(nativeResearchFailure(Error('private-secret-error')), undefined);
} finally {
  await service.dispose(); index.close(); fs.rmSync(root, { recursive: true, force: true });
  if (priorKey === undefined) delete process.env.GODS_EYE_VAULT_KEY; else process.env.GODS_EYE_VAULT_KEY = priorKey;
}
console.log('Normal research and eight experts retain 160/1510 distinct sources, full activity, encrypted persistence, report transfer and isolated chat ownership.');
