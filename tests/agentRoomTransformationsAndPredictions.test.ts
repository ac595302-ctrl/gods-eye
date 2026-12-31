import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AgentCoordinationRoomRegistry,
  MAX_ROOM_MESSAGES_PER_TURN,
  parseAgentRoomMentions,
  type AgentRoomMessage,
} from '../src/shared/agentCoordinationRoom';
import { createAskAiPredictionModel } from '../src/features/predictions/server/askAiPredictionModel';
import { tripwireMatch } from '../src/features/predictions/server/predictionReads';
import { TRANSFORMATION_RECIPES } from '../src/features/tactical-tools/ui/EvidenceTransformations';

// 1. Agent Coordination Room: active lease, directed messages, @mentions, native acknowledgement, child reply, closed/foreign refusal.
const registry = new AgentCoordinationRoomRegistry();
const emitted: AgentRoomMessage[] = [];
const steeredCalls: Array<{ recipient: string; text: string; mentions: string[]; replyToId?: string }> = [];

const lease = registry.openLease({
  conversationId: '11111111-1111-4111-8111-111111111111',
  requestKey: 'req-turn-active-1',
  steerer: {
    steer: async (input) => {
      steeredCalls.push(input);
      return {
        ok: true,
        deliveryMode: input.recipient === 'orchestrator' ? 'direct-steer' : 'parent-mediated',
      };
    },
  },
  emit: (msg) => emitted.push(msg),
});

assert.deepEqual(parseAgentRoomMentions('Check @A1 and @orchestrator plus @a2'), ['A1', 'orchestrator', 'A2']);

// Sending to A1 before A1 is admitted fails closed (mentioning or targeting an agent never spawns one!).
const beforeAdmit = await registry.sendMessage(
  '11111111-1111-4111-8111-111111111111',
  { requestKey: 'req-turn-active-1', recipient: 'A1', text: 'Focus on port manifest.' },
  'msg-0',
);
assert.equal(beforeAdmit.ok, false);
if (beforeAdmit.ok === false) assert.equal(beforeAdmit.status, 404);

// Mentioning an unadmitted @A3 in an orchestrator message also fails closed.
const badMention = await registry.sendMessage(
  '11111111-1111-4111-8111-111111111111',
  { requestKey: 'req-turn-active-1', recipient: 'orchestrator', text: 'Coordinate with @A3 please.' },
  'msg-bad-mention',
);
assert.equal(badMention.ok, false);
if (badMention.ok === false) assert.equal(badMention.status, 422);

// Admit A1 (native child started) -> directed message & @A1 mention succeed after steerer acknowledgement.
lease.admitAgent('A1');
const sent = await registry.sendMessage(
  '11111111-1111-4111-8111-111111111111',
  { requestKey: 'req-turn-active-1', recipient: 'A1', text: 'Verify berth seven timestamps @orchestrator.' },
  'msg-1',
);
assert.equal(sent.ok, true);
if (sent.ok) {
  assert.equal(sent.message.status, 'delivered');
  assert.equal(sent.message.deliveryMode, 'parent-mediated');
  assert.deepEqual(sent.message.mentions, ['orchestrator']);
}
assert.equal(steeredCalls.length, 1);

// Native child reply arrives -> recorded on lease and emitted.
lease.recordNativeReply({
  id: 'reply-a1-1',
  agentId: 'A1',
  text: 'Confirmed berth seven logs match 14:20 UTC @orchestrator.',
  replyToId: 'msg-1',
});
assert.equal(emitted.length, 2);
assert.equal(emitted[1].deliveryMode, 'native-child-reply');
assert.equal(emitted[1].replyToId, 'msg-1');

// Reply to native child message.
const replyRes = await registry.sendMessage(
  '11111111-1111-4111-8111-111111111111',
  {
    requestKey: 'req-turn-active-1',
    recipient: 'orchestrator',
    text: 'Synthesize A1 confirmation.',
    replyToId: 'reply-a1-1',
  },
  'msg-2',
);
assert.equal(replyRes.ok, true);

// Foreign requestKey is rejected.
const wrongTurn = await registry.sendMessage(
  '11111111-1111-4111-8111-111111111111',
  { requestKey: 'req-stale-turn', recipient: 'orchestrator', text: 'Late note' },
  'msg-stale',
);
assert.equal(wrongTurn.ok, false);
if (wrongTurn.ok === false) assert.equal(wrongTurn.status, 409);

// Encrypted conversation persistence round-trip of roomMessages across restart.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-room-store-'));
Object.assign(process.env, {
  GODS_EYE_DATA_DIR: dir,
  GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'),
  GODS_EYE_VAULT_KEY: 'isolated-room-conversation-vault-key-32b',
});
try {
  const { EncryptedResearchConversationStore } = await import(
    '../src/features/ask-ai/server/research/conversationStore'
  );
  const { createResearchConversationPersistence } = await import(
    '../src/features/ask-ai/server/research/conversationAdapter'
  );
  const filePath = path.join(dir, 'conversations.json');
  const adapter1 = createResearchConversationPersistence(new EncryptedResearchConversationStore(filePath));
  const proj = adapter1.createProject('Intel Room Test', 'Intel Search');
  const chat = adapter1.createConversation(proj.id, 'Port Coordination');
  const reqKey = '22222222-2222-4222-8222-222222222222';
  const token = adapter1.beginTurn(chat.id, {
    requestKey: reqKey,
    engine: 'codex',
    model: 'gpt-6-luna',
    question: 'Check port closure',
    scope: { providers: [], dateFrom: '2026-11-01', dateTo: '2026-11-10', allowExternalProcessing: true },
  });
  adapter1.appendTurn(
    chat.id,
    {
      id: reqKey,
      engine: 'codex',
      model: 'gpt-6-luna',
      question: 'Check port closure',
      answer: 'Completed synthesis.',
      state: 'completed',
      citations: [],
      traces: [],
      agents: [{ id: 'A1', name: 'Source Tracer', task: 'Check port logs', state: 'completed', summary: 'Done' }],
      roomMessages: lease.snapshot(),
    },
    token,
  );

  // Reopen from disk (simulating restart) -> history reopens with all roomMessages and closed lease rejects new sends.
  lease.close();
  const closedSend = await registry.sendMessage(
    '11111111-1111-4111-8111-111111111111',
    { requestKey: 'req-turn-active-1', recipient: 'orchestrator', text: 'After close' },
    'msg-closed',
  );
  assert.equal(closedSend.ok, false);
  if (closedSend.ok === false) assert.equal(closedSend.status, 409);

  const adapter2 = createResearchConversationPersistence(new EncryptedResearchConversationStore(filePath));
  const reopened = adapter2.getConversation(chat.id);
  assert.equal(reopened.turns[0].roomMessages?.length, 3, 'encrypted conversation persists roomMessages across restart');
  assert.equal(reopened.turns[0].roomMessages?.[1].sender, 'A1');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// 2. Prediction prompt & semantic-stem/excerpt tripwire checks.
let capturedInstructions = '';
const fakeEngine = {
  id: 'codex' as const,
  status: async () => ({ id: 'codex' as const, installed: true, authenticated: true, models: [] }),
  login: async () => ({ status: 'completed' as const }),
  dispose: async () => {},
  run: async (input: any) => {
    capturedInstructions = input.developerInstructions || '';
    return '{"outcome":"no","argument":"Incident report shows no agency schedule [wm_1].","citations":["wm_1"],"probabilities":{"yes":0.4,"no":0.6},"response":"Adjusted."}';
  },
};
const predModel = createAskAiPredictionModel({
  engine: fakeEngine as any,
  selection: { model: 'gpt-6-luna', effort: 'low' },
  minimumRemainingPercent: 10,
});
await predModel.call('revise', 'Test revise prompt', new AbortController().signal);
assert.match(capturedInstructions, /BEFORE its ending period/, 'revise instruction enforces pre-period bracket placement');
assert.match(capturedInstructions, /"probabilities"/, 'revise instruction explicitly specifies probabilities');
assert.match(capturedInstructions, /NEVER place a bracketed citation after the final period/);

// Paraphrased / body-excerpt tripwire matching (zero model calls).
assert.equal(
  tripwireMatch(
    'Terminal operations halted after regulatory inquiry',
    'Daily port bulletin',
    'Port authorities suspended terminal operations following a formal regulatory probe.',
  ),
  true,
  'synonym stems + retained excerpt detect paraphrased tripwires without running a model',
);
assert.equal(
  tripwireMatch('Terminal operations halted after regulatory inquiry', 'Local weather sunny across coast', 'Clear skies expected.'),
  false,
  'unrelated text does not false-trigger tripwire',
);

// 3. Tactical Tools transformation recipes sanity check.
assert.equal(TRANSFORMATION_RECIPES.length, 3);
// The one record limit is stated by the picker, so no card states another.
for (const recipe of TRANSFORMATION_RECIPES) assert.doesNotMatch(recipe.acceptedDescription, /\d+ to \d+/);
assert.equal(MAX_ROOM_MESSAGES_PER_TURN, 64);

console.log('Agent coordination room (leases, mentions, replies, restart persistence), prediction pre-period citation contract, excerpt/stem tripwires, and transformation recipes passed.');
