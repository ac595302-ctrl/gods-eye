// Test-only entry: External Apps with the Codex and OpenCode views on a SYNTHETIC mock transport. No engine, provider,
// credential or model call. Global styles match App.tsx (index.css, glass.css, loadingSkeleton.css).
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import Sidebar from '../../../src/components/layout/Sidebar';
import ConnectorApprovalAccess from '../../../src/components/layout/ConnectorApprovalAccess';
import ExternalAppsWorkspace from '../../../src/features/external-apps/ui';
import { createExternalAppsClient } from '../../../src/features/external-apps/ui/client';
import { createAgentMockClient, type AgentFixtureHandle } from './agentMockClient';
import './appStyles';

declare global { interface Window { agentFixture: AgentFixtureHandle } }
const query = new URLSearchParams(location.search);
const engine = query.get('engine') === 'opencode' ? 'opencode' : 'codex';
const state = query.get('state') || 'ready';
const { client: agentClient, handle } = createAgentMockClient({ unavailable: state === 'unavailable', offline: state === 'offline', failSend: state === 'fail', approvals: state !== 'no-approvals', frameDelayMs: Number(query.get('delay') || 35) });
window.agentFixture = handle;
if (query.get('example')) handle.example(engine, query.get('exampleTitle') ?? undefined);
if (query.get('seed')) {
  handle.seed(engine, 'Morning digest automation', Number(query.get('seed')));
  handle.seed(engine, 'Cyber watch schedule', 6);
}
// Other External Apps tabs stay disconnected; any provider call answers without leaving the page.
const client = createExternalAppsClient(async (input) => {
  const url = String(input);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.endsWith('/gmail/status')) return json({ connected: false, scopes: [], missingScopes: [] });
  if (url.endsWith('/x/status')) return json({ connected: false });
  return json({ error: 'Not available in this fixture.' }, 404);
});

createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={['/dashboard/flash-wire']}>
    <ConnectorApprovalAccess>
      <div className="app-performance-shell liquid-shell liquid-app-scope flex h-screen overflow-hidden text-slate-300">
        {query.get('sidebar') !== 'off' && <Sidebar />}
        <main className="min-w-0 flex-1 p-3 sm:p-5 lg:p-6"><ExternalAppsWorkspace client={client} agentClient={agentClient} initialProvider={engine} /></main>
      </div>
    </ConnectorApprovalAccess>
  </MemoryRouter>,
);
