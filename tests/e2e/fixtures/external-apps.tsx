// Test-only frontend entry. No real backend, credentials, or persistent evidence owner.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import Sidebar from '../../../src/components/layout/Sidebar';
import ConnectorApprovalAccess from '../../../src/components/layout/ConnectorApprovalAccess';
import ExternalAppsWorkspace from '../../../src/features/external-apps/ui';
import { createExternalAppsClient } from '../../../src/features/external-apps/ui/client';
import './appStyles';

const mode = new URLSearchParams(location.search).get('state') || 'connected';
const composeEnabled = mode === 'compose';
declare global {
  interface Window { externalFixtureCalls: string[]; }
}
window.externalFixtureCalls = [];
let enabled = mode !== 'off';
const messages = Array.from({ length: 12 }, (_, index) => ({
  id: `fixture-mail-${index}`, threadId: `fixture-thread-${index}`, labelIds: ['INBOX'],
  from: `${['Harbor Research', 'Field Operations', 'Daily Briefing', 'Logistics Team'][index % 4]} <fixture${index}@example.test>`,
  subject: ['Port operations: September assessment', 'Research notes and follow-up questions', 'Weekly transport and energy briefing', 'Updated field visit schedule'][index % 4],
  receivedAt: `2026-09-27T${String(18 - index).padStart(2, '0')}:20:00Z`,
  snippet: 'Disposable QA fixture. A source update with context, observations, and next steps for the review team.',
  bodyText: 'Hello team,\n\nThis is a disposable interface fixture, not a real email.\n\nThe latest port assessment identifies three areas for follow-up: shipping capacity, route reliability, and the timing of maintenance work. Observations remain preliminary; the attached source material should be reviewed before drawing conclusions.\n\nPlease compare the regional updates and flag any conflicting evidence. We will revisit the assessment after the next reporting period.\n\nBest,\nHarbor Research\n\nFixture provenance: example.test. No data is sent to a provider or saved to memory.',
}));
const posts = Array.from({ length: 9 }, (_, index) => ({
  id: String(123450000 + index), text: ['Shipping capacity is recovering gradually. The latest regional briefing separates reported delays from verified disruptions.', 'Energy market update: transport costs and weather remain important variables. Read the underlying sources before inferring a causal relationship.', 'New port assessment highlights maintenance timing and route reliability. Discussion continues in the regional operations briefing.'][index % 3],
  textTruncated: false, url: `https://x.com/fixture/status/${123450000 + index}`,
  author: { name: ['Harbor Research', 'Energy Briefing', 'Regional Operations'][index % 3], username: `fixture${index}`, verified: index === 0 },
  createdAt: '2026-09-27T16:30:00Z', language: 'en', hashtags: ['shipping', 'research'], links: [],
  media: index === 0 ? [{ type: 'photo', url: 'https://pbs.twimg.com/media/pass1-fixture.svg', altText: 'Disposable port diagram for media layout QA' }] : [],
  references: [], publicMetrics: { likeCount: 24 + index, replyCount: 3 + index, repostCount: 8 + index },
}));
const client = createExternalAppsClient(async (input, init) => {
  const url = String(input);
  window.externalFixtureCalls.push(`${init?.method || 'GET'} ${url}`);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (mode === 'unavailable' && url.includes('/status')) return json({ error: 'Fixture backend is unavailable.' }, 503);
  if (url.endsWith('/gmail/status')) return json({ connected: mode !== 'disconnected', accountEmail: 'visual-fixture@example.test', connectionGeneration: '1', writeOwner: 'f'.repeat(64), mailboxKey: enabled ? 'a'.repeat(64) : undefined, scopes: [], missingScopes: [], readEnabled: true, sendEnabled: composeEnabled, composeEnabled, evidenceSaveEnabled: false });
  if (url.endsWith('/gmail/read')) {
    if (init?.method === 'PATCH') enabled = JSON.parse(String(init.body)).enabled;
    return json({ readEnabled: enabled, labelsEnabled: enabled, mailboxKey: enabled ? 'a'.repeat(64) : undefined });
  }
  if (url.endsWith('/settings/gmail')) return json({ sendEnabled: composeEnabled, draftEnabled: composeEnabled });
  if (url.endsWith('/x/status')) return json({ connected: mode !== 'disconnected', username: 'visual_fixture', accountId: 'fixture-account', readRevision: enabled ? 'd'.repeat(64) : undefined });
  if (url.endsWith('/x/read')) {
    if (init?.method === 'PATCH') enabled = JSON.parse(String(init.body)).enabled;
    return json({ readEnabled: enabled, followingEnabled: enabled, readRevision: enabled ? 'd'.repeat(64) : undefined });
  }
  if (url.endsWith('/invoke')) {
    const request = JSON.parse(String(init?.body));
    window.externalFixtureCalls.push(request.operationId);
    if (mode === 'denied') return json({ status: 'failed', code: 'provider_error', error: 'Fixture provider denied this endpoint for the current API tier.' }, 403);
    const result = request.operationId === 'gmail.labels.list' ? { labels: ['INBOX', 'STARRED', 'SENT', 'DRAFT', 'ALL', 'SPAM', 'TRASH'].map((id) => ({ id, name: id === 'ALL' ? 'All mail' : id.charAt(0) + id.slice(1).toLowerCase(), type: 'system' })) }
      : request.operationId === 'gmail.search' ? { messages: mode === 'empty' ? [] : messages }
      : request.operationId === 'gmail.message.get' ? { message: messages.find((item) => item.id === request.input.messageId) || null }
      : request.operationId === 'gmail.thread.get' ? { threadId: request.input.threadId, messages: messages.slice(0, 2), truncated: false }
      : { posts: mode === 'empty' ? [] : posts, pagination: {}, warnings: [] };
    return json({ status: 'completed', operationId: request.operationId, result });
  }
  // Any unexpected write stays visibly unavailable; never delegate to window.fetch.
  return json({ error: 'Not implemented in isolated visual fixture.' }, 404);
});

createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={['/dashboard/flash-wire']}>
    <ConnectorApprovalAccess>
    <div className="app-performance-shell liquid-shell liquid-app-scope flex h-screen overflow-hidden text-slate-300">
      <Sidebar />
      <main className="min-w-0 flex-1 p-3 sm:p-5 lg:p-6"><ExternalAppsWorkspace client={client} xReadGatewayMounted initialProvider="gmail" /></main>
    </div>
    </ConnectorApprovalAccess>
  </MemoryRouter>,
);
