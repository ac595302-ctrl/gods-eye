import assert from 'node:assert/strict';
import { normalizeServerStreamEvent, classifyStreamError } from '../src/platform/ai/runtime/aiStreamConsumer';
import { applyAIStreamEvent, createAIStreamAccumulator, mergeStreamingSnapshot, mergeStreamingThinking } from '../src/platform/ai/runtime/aiStreamTypes';
import { parseJsonFromModelText, sanitizeJsonControlCharacters } from '../src/platform/ai/runtime/aiStreamGenerate';

const contentDelta = normalizeServerStreamEvent('delta', { channel: 'content', text: 'Hello' });
assert.equal(contentDelta?.type, 'delta');
assert.equal((contentDelta as any).channel, 'content');
assert.equal((contentDelta as any).text, 'Hello');

const thinkingDelta = normalizeServerStreamEvent('delta', { channel: 'thinking', text: 'Reason' });
assert.equal((thinkingDelta as any).channel, 'thinking');

const legacyDelta = normalizeServerStreamEvent('delta', { text: 'Legacy' });
assert.equal((legacyDelta as any).channel, 'content');

let acc = createAIStreamAccumulator();
acc = applyAIStreamEvent(acc, { type: 'delta', channel: 'thinking', text: 'A' });
acc = applyAIStreamEvent(acc, { type: 'delta', channel: 'content', text: 'B' });
assert.equal(acc.thinking, 'A');
assert.equal(acc.content, 'B');
let snapshot = '';
snapshot = mergeStreamingSnapshot(snapshot, 'Reasoning so far');
snapshot = mergeStreamingSnapshot(snapshot, 'Reasoning so far and more');
snapshot = mergeStreamingSnapshot(snapshot, 'Reasoning so far and more');
snapshot = mergeStreamingSnapshot(snapshot, ' plus a delta');
assert.equal(snapshot, 'Reasoning so far and more plus a delta');
acc = applyAIStreamEvent(acc, {
  type: 'done',
  content: 'B',
  toolCalls: [{ id: 'call-1', function: { name: 'search', arguments: '{"q":"test"}' } }],
  finishReason: 'length',
});
assert.equal(acc.toolCalls?.length, 1);
assert.equal(acc.finishReason, 'length');

assert.equal(mergeStreamingThinking('', 'alpha'), 'alpha');
assert.equal(mergeStreamingThinking('alpha', 'alpha beta'), 'alpha beta');
// Discontinuous chunks are turn-separated (THINK-002) — never mid-word glued.
assert.equal(mergeStreamingThinking('alpha', 'beta'), 'alpha\n\n---\n\nbeta');
assert.equal(mergeStreamingThinking('Form 4 fil', 'The search grant'), 'Form 4 fil\n\n---\n\nThe search grant');

function accumulateStreamText(chunks: Array<string | undefined>) {
  let text = '';
  for (const chunk of chunks) {
    if (typeof chunk === 'string' && chunk.length) text += chunk;
  }
  return text;
}

const streamedJson = accumulateStreamText(['{"strategicImpact":"', 'High","entityRadar":[]}', '']);
assert.deepEqual(JSON.parse(streamedJson), { strategicImpact: 'High', entityRadar: [] });

const doubledJson = accumulateStreamText(['{"strategicImpact":"High"}', '{"strategicImpact":"High"}']);
assert.throws(() => JSON.parse(doubledJson));

const sanitized = sanitizeJsonControlCharacters('{"summary":"line one\nline two"}');
assert.deepEqual(JSON.parse(sanitized), { summary: 'line one\nline two' });
assert.deepEqual(parseJsonFromModelText('{"summary":"embedded\nnewline"}'), { summary: 'embedded\nnewline' });

assert.equal(classifyStreamError(new Error('MODEL_STREAM_TIMEOUT: test')).code, 'TIMEOUT');
assert.equal(classifyStreamError(Object.assign(new Error('aborted'), { name: 'AbortError' })).code, 'ABORT');

const fencedJson = parseJsonFromModelText('```json\n{"ok":true}\n```');
assert.deepEqual(fencedJson, { ok: true });

console.log('aiStreamConsumer.test.ts passed');
