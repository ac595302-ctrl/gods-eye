import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyAgentEvents, emptyTranscript, type AgentEvent } from '../src/shared/agentSessions';
import AgentTranscript, { type ChatActions } from '../src/features/external-apps/ui/agents/AgentTranscript';

// A used-up limit names its end and offers another model; the same try is offered only when it can work.
const actions: ChatActions = { name: 'OpenCode', busy: false, freeModel: true, onReply: () => undefined, onDecide: () => undefined, onAskChange: () => undefined, onContinue: () => undefined, onChooseModel: () => undefined };
const show = (limitUntil?: number) => {
  const events: AgentEvent[] = [{ type: 'item', item: { id: 'a', turnId: 't', kind: 'user', text: 'hi' } }, { type: 'turn', turnId: 't', state: 'failed', ...(limitUntil === undefined ? {} : { limitUntil }) }];
  return renderToStaticMarkup(<AgentTranscript transcript={applyAgentEvents(emptyTranscript(), events)} actions={actions} label="Chat" empty={null} />);
};
const later = show(Date.now() + 3_600_000);
assert.match(later, /You need no paid plan/); assert.match(later, /It opens again at \d\d:\d\d/); assert.match(later, /Choose another model/); assert.doesNotMatch(later, /Continue|stopped by a fault/);
const passed = show(Date.now() - 1_000);
assert.match(passed, /The limit has ended/); assert.match(passed, /Continue/);
const unknown = show(0);
assert.match(unknown, /does not say when/); assert.match(unknown, /Try again/); assert.match(unknown, /Choose another model/);
assert.match(show(), /It stopped by a fault\./); assert.match(show(), /Continue/);
console.log('agent limit notice ok');
