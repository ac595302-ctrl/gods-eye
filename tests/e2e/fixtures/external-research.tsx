// Disposable UI fixture: provider and research calls are intercepted in-process.
import React from 'react';
import { createRoot } from 'react-dom/client';
import ExternalAppsWorkspace from '../../../src/features/external-apps/ui';
import { createExternalAppsClient } from '../../../src/features/external-apps/ui/client';
import type { ResearchClient } from '../../../src/features/ask-ai/ui/research/researchClient';
import type { ConnectionsClient } from '../../../src/features/external-apps/ui/connectionClient';
import type { ResearchEvent, ResearchRunRequest } from '../../../src/shared/externalResearch';
import './appStyles';

declare global {
  interface Window {
    externalResearchFixtureCalls: Array<{ operation: string; input: Record<string, unknown> }>;
    externalResearchRequests: ResearchRunRequest[];
  }
}

window.externalResearchFixtureCalls = [];
window.externalResearchRequests = [];
let mailboxKey = 'a'.repeat(64);
window.addEventListener('change-test-account', () => { mailboxKey = 'b'.repeat(64); });
const messages = [
  { get mailboxKey() { return mailboxKey; }, readRevision: 'c'.repeat(64), id: 'research-mail-1', threadId: 'research-thread-1', labelIds: ['Label_team'], from: 'Research Desk <desk@example.test>', subject: 'Fixture research source email', receivedAt: '2026-09-26T12:00:00.000Z', snippet: 'A bounded snippet for source opening.', bodyText: 'Fixture source body opened only after the citation click.' },
];
const posts = [
  { id: '12345678901', text: 'Fixture X source post.', textTruncated: false, url: 'https://x.com/fixture/status/12345678901', author: { name: 'Research Desk', username: 'research_fixture' }, createdAt: '2026-09-26T12:00:00.000Z', language: 'en', hashtags: [], links: [], media: [], references: [] },
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const disconnected = new URLSearchParams(location.search).has('disconnected');
const connectionsClient: ConnectionsClient = {
  async redditStatus() { return { connected: false, ready: false, clientConfigured: false, secretConfigured: false, userAgentConfigured: false, needsReauth: false, readEnabled: false, issues: ['Configure Reddit OAuth on the server.'], startUrl: '/auth/reddit/start' }; },
  async status() {
    const base = { connected: !disconnected, ready: true, clientConfigured: true, secretConfigured: true, bearerConfigured: false, refreshAvailable: !disconnected, needsReauth: false, readEnabled: !disconnected, issues: [] };
    return { google: { ...base, startUrl: '/auth/google/start?origin=http%3A%2F%2F127.0.0.1', redirectUri: `${location.origin}/auth/google/callback` }, x: { ...base, startUrl: '/auth/x/start?origin=http%3A%2F%2F127.0.0.1', redirectUri: `${location.origin}/auth/x/callback` } };
  },
  async disconnect() { throw new Error('Disposable UI fixture cannot change a live account.'); },
};
const externalClient = createExternalAppsClient(async (input, init) => {
  const url = String(input);
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (url === '/api/integrations/gmail/status') return json({ connected: !disconnected, accountEmail: 'fixture@example.test', mailboxKey, connectionGeneration: '1', writeOwner: 'f'.repeat(64), scopes: [], missingScopes: [], readEnabled: true, sendEnabled: !disconnected, composeEnabled: !disconnected });
  if (url === '/api/connectors/settings/gmail/read') return json({ readEnabled: true, labelsEnabled: true, mailboxKey });
  if (url === '/api/connectors/settings/gmail') return json({ sendEnabled: true, draftEnabled: true });
  if (url === '/api/integrations/x/status') return json({ connected: !disconnected, username: 'research_fixture', readRevision: 'd'.repeat(64) });
  if (url === '/api/connectors/settings/x/read') return json({ readEnabled: true, followingEnabled: true, readRevision: 'd'.repeat(64) });
  if (url === '/api/connectors/invoke') {
    const request = JSON.parse(String(init?.body)) as { operationId: string; input: Record<string, unknown> };
    window.externalResearchFixtureCalls.push({ operation: request.operationId, input: request.input });
    const result: Record<string, unknown> = {
      'gmail.labels.list': { labels: [{ id: 'Label_team', name: 'Team', type: 'user' }] },
      'gmail.search': { messages, nextPageToken: undefined },
      'gmail.message.get': { message: messages.find((message) => message.id === request.input.messageId) || null },
      'x.post': { post: posts.find((post) => post.id === request.input.postId) || null, warnings: [] },
      'x.timeline': { posts, pagination: {}, warnings: [] },
      'x.mentions': { posts: [], pagination: {}, warnings: [] },
      'x.search': { posts, pagination: {}, warnings: [] },
    }[request.operationId];
    if (!result) return json({ status: 'failed', operationId: request.operationId, code: 'invalid_input', error: 'Unknown disposable fixture operation.' }, 400);
    return json({ status: 'completed', operationId: request.operationId, result });
  }
  throw new Error(`Unexpected fixture request: ${url}`);
});

let fixtureDecision: ((allow: boolean) => void) | undefined;
let fixtureAnswer: ((answer: string) => void) | undefined;
const researchClient: ResearchClient = {
  async getPlugins() { return { servers: [{ id: '8a4d6f8e-17b9-45f1-8d68-12d482751294', name: 'Synthetic MCP', engines: ['codex'], enabled: true, connected: true, transport: 'http', endpoint: 'http://127.0.0.1', authConfigured: true }], tools: [{ id: 'fixture-tool', serverId: '8a4d6f8e-17b9-45f1-8d68-12d482751294', name: 'synthetic_write', description: 'A disposable action, no real account.', inputSchema: { type: 'object' }, approval: 'always' }] }; },
  async decidePlugin(_id, allow) { fixtureDecision?.(allow); fixtureDecision = undefined; },
  async answerQuestion(_id, answers) { fixtureAnswer?.(answers.scope.answers[0]); fixtureAnswer = undefined; },
  async getEngines() {
    return {
      engines: [{ id: 'codex', installed: true, authenticated: true, accountLabel: 'Fixture account', models: [{ id: 'fixture-model', name: 'Fixture model', provider: 'OpenAI', efforts: ['low', 'high'], defaultEffort: 'high' }] },
        { id: 'opencode', installed: false, authenticated: false, models: [] }],
      scope: { gmail: { granted: !disconnected, labelIds: disconnected ? [] : ['Label_team'] }, x: { granted: !disconnected } },
    };
  },
  async login() { return { status: 'unsupported', message: 'Fixture login is disabled.' }; },
  async cancelLogin() {},
  async uploadAttachment(file) { return { id: '69e0b6bf-e69f-40cb-a6ce-437c8b8eb8ba', name: file.name, size: file.size, mime: 'text/plain', kind: 'text' }; },
  async removeAttachment() {},
  async getExtensions(engine) { return { engine, items: [{ id: 'synthetic-plugin', name: 'Synthetic plugin', description: 'Disposable catalog metadata, not an authenticated connection.', kind: 'plugin', state: 'cached', callable: false }], note: 'Not callable until a reviewed gateway adapter is available.' }; },
  async run(request, signal, onEvent) {
    window.externalResearchRequests.push(request);
    const emit = (event: ResearchEvent) => { if (!signal.aborted) onEvent(event); };
    emit({ type: 'started', runId: 'fixture-run-1' });
    if (request.question === 'Review a synthetic plugin action') {
      const allowed = await new Promise<boolean>(resolve => { fixtureDecision = resolve; signal.addEventListener('abort', () => resolve(false), { once: true }); emit({ type: 'approval', approval: { id: 'c22cd527-6f26-4995-bd9c-cb1b56c35658', serverId: '8a4d6f8e-17b9-45f1-8d68-12d482751294', server: 'Synthetic MCP', tool: 'synthetic_write', arguments: { content: 'Full synthetic content for review' } } }); });
      emit({ type: 'completed', runId: 'fixture-plugin', state: 'completed', answer: allowed ? 'Synthetic action approved once.' : 'Synthetic action denied. Nothing executed.' }); return;
    }
    if (request.question === 'Plan a synthetic task') {
      const answer = await new Promise<string>(resolve => { fixtureAnswer = resolve; signal.addEventListener('abort', () => resolve('cancelled'), { once: true }); emit({ type: 'question', question: { id: '8399014f-4799-4dcb-bf77-9776c5c7eacb', questions: [{ id: 'scope', header: 'Scope', question: 'Choose your plan scope', options: [{ label: 'Brief', description: 'A brief synthetic plan' }] }] } }); });
      emit({ type: 'completed', runId: 'fixture-plan', state: 'completed', answer: `Synthetic plan: ${answer}.` }); return;
    }
    if (request.question === 'Synthetic native agents and settings') {
      emit({ type: 'agent', agent: { id: 'A1', name: 'Hegel', task: 'Compare the synthetic sources', state: 'running' } });
      emit({ type: 'agent', agent: { id: 'A1', name: 'Hegel', task: 'Compare the synthetic sources', state: 'completed', summary: 'Synthetic child result verified.' } });
      emit({ type: 'ui', id: 'U1', change: { action: 'panel', mode: 'expand' } });
      emit({ type: 'completed', runId: 'fixture-agent', state: 'completed', answer: 'The synthetic native child completed its comparison.' });
      return;
    }
    if (!request.scope.providers.length) {
      emit({ type: 'completed', runId: 'fixture-chat', state: 'completed', answer: 'Chat works without a mailbox or social connection. No source tools were requested.' });
      return;
    }
    emit({ type: 'trace', trace: { id: 'fixture-trace', tool: 'Approved source lookup', summary: 'Retrieved two bounded fixture sources.', state: 'completed', itemCount: 2 } });
    emit({ type: 'citation', citation: { id: 'C1', provider: 'x', remoteId: posts[0]!.id, title: 'Fixture X citation', author: '@research_fixture' } });
    emit({ type: 'citation', citation: { id: 'C2', provider: 'gmail', mailboxKey, remoteId: messages[0]!.id, title: 'Fixture Gmail citation', author: 'Research Desk' } });
    emit({ type: 'delta', text: 'Comparing the two approved fixture sources.' });
    emit({ type: 'completed', runId: 'fixture-run-1', state: 'completed', answer: '## Two sources, one clear comparison\n1. **A recent public update.** The X source contains a bounded post; it does not establish a complete timeline. [C1]\n2. **An approved private snippet.** Gmail supplies metadata and a snippet, not the full message body. [C2]\n\nThese are disposable interface fixtures, not real intelligence. Open the sources to inspect their provenance.\n\n### A reproducible visual\nCode runs only after an explicit click in an isolated local sandbox.\n\n```javascript\nreturn { kind: "svg", content: \'<svg xmlns="http://www.w3.org/2000/svg" width="480" height="180"><rect width="480" height="180" fill="#081c2b"/><text x="24" y="90" fill="#bfeef9">Two synthetic sources</text></svg>\' };\n```' });
  },
};

createRoot(document.getElementById('root')!).render(
  <div className="app-performance-shell liquid-shell liquid-app-scope flex h-screen min-w-0 overflow-hidden text-slate-300">
    <main className="min-w-0 flex-1 p-3 sm:p-5"><ExternalAppsWorkspace client={externalClient} researchClient={researchClient} connectionsClient={connectionsClient} xReadGatewayMounted initialProvider="gmail" /></main>
  </div>,
);
