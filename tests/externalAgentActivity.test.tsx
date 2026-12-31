import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
  url: 'http://localhost:3000/',
  pretendToBeVisual: true,
});
const globalKeys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

const [{ createRoot }, { default: AgentActivity }] = await Promise.all([
  import('react-dom/client'),
  import('../src/features/ask-ai/ui/research/AgentActivity'),
]);

const agents = [
  { id: 'planner', name: 'Planner', task: 'Split the request into focused checks', state: 'running' as const, summary: 'Two work items are underway.' },
  { id: 'researcher', name: 'Researcher', task: 'Review the selected sources', state: 'running' as const },
  { id: 'writer', name: 'Writer', task: 'Prepare a concise synthesis', state: 'completed' as const, summary: 'Draft is ready for review.' },
  { id: 'validator', name: 'Validator', task: 'Check the evidence links', state: 'failed' as const, summary: 'One source could not be verified.' },
  { id: 'observer', name: 'Observer', task: 'Track changes during the run', state: 'cancelled' as const },
];

const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);

try {
  await act(async () => { root.render(<AgentActivity agents={agents} running />); });

  const disclosure = container.querySelector<HTMLDetailsElement>('details.agent-activity');
  assert.ok(disclosure, 'activity uses a native, accessible disclosure');
  assert.equal(disclosure.getAttribute('aria-label'), 'Agent activity');
  assert.equal(disclosure.open, false, 'agent cards stay compact until requested');
  const summary = disclosure.querySelector<HTMLElement>('summary');
  assert.ok(summary);
  assert.match(summary.textContent || '', /2 agents working/);
  assert.equal(summary.getAttribute('aria-controls'), disclosure.querySelector('.agent-activity-content')?.id);
  assert.equal(container.querySelectorAll('button').length, 0, 'there are no per-agent controls');

  await act(async () => { summary.click(); });
  assert.equal(disclosure.open, true);
  const cards = [...container.querySelectorAll<HTMLElement>('.agent-activity-card')];
  assert.equal(cards.length, agents.length);
  for (const [index, agent] of agents.entries()) {
    assert.equal(cards[index]?.getAttribute('data-state'), agent.state);
    assert.match(cards[index]?.textContent || '', new RegExp(agent.name));
    assert.match(cards[index]?.textContent || '', new RegExp(agent.task));
    assert.match(cards[index]?.textContent || '', new RegExp(agent.state === 'running' ? 'Working' : agent.state[0]!.toUpperCase() + agent.state.slice(1)));
    if (agent.summary) assert.ok(cards[index]?.textContent?.includes(agent.summary));
  }

  await act(async () => { root.render(<AgentActivity agents={agents} running={false} />); });
  assert.match(summary.textContent || '', /5 agents · Needs attention/);
  assert.equal(disclosure.open, true, 'live updates preserve the user’s expanded view');
} finally {
  await act(async () => { root.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('Agent activity disclosure renders compact progress and accessible lifecycle cards.');
