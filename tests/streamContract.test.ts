import assert from 'node:assert/strict';
import {
  extractGeminiStreamParts,
  normalizeGeminiFunctionCallsToToolCalls,
} from '../src/features/ask-ai/server/providers/stream/geminiStreamParts';
import { classifyStreamError } from '../src/platform/ai/runtime/aiStreamConsumer';
import { yieldAccumulatorStream } from '../src/platform/ai/runtime/aiProvider';
import { extractAIReasoningDelta, flattenAIReasoning } from '../src/features/ask-ai/server/providers/stream/aiStreamReasoning';
import { mergeStreamingSnapshot } from '../src/platform/ai/runtime/aiStreamTypes';
import { streamGenerateContent } from '../src/platform/ai/runtime/aiStreamGenerate';
import type { UnifiedAI } from '../src/platform/ai/runtime/aiProvider';

assert.equal(flattenAIReasoning('single reasoning delta'), 'single reasoning delta');
assert.equal(
  flattenAIReasoning([
    { type: 'reasoning.summary', summary: 'First.' },
    { type: 'reasoning.text', text: ' Second.' },
  ]),
  'First. Second.',
  'OpenRouter reasoning detail arrays must become one SSE thinking delta',
);
assert.equal(flattenAIReasoning({ reasoning_content: { content: 'nested.' } }), 'nested.');
assert.equal(
  extractAIReasoningDelta({ reasoning_details: [{ type: 'reasoning.text', text: 'live.' }] }),
  'live.',
  'OpenRouter delta variants must reach the server thinking SSE channel',
);
assert.equal(
  mergeStreamingSnapshot('Thinking so far', 'Thinking so far and more'),
  'Thinking so far and more',
  'cumulative provider reasoning snapshots must not duplicate the earlier prefix',
);

// STREAM-002: parts[] and response.text must not both be summed
{
  const doubled = extractGeminiStreamParts({
    text: 'Hello',
    candidates: [{ content: { parts: [{ text: 'Hello' }] } }],
  });
  assert.equal(doubled.content, 'Hello', 'content is not doubled when parts exist');
}

{
  const textOnly = extractGeminiStreamParts({ text: 'Fallback only' });
  assert.equal(textOnly.content, 'Fallback only');
}

{
  const thinking = extractGeminiStreamParts({
    candidates: [{
      content: {
        parts: [
          { text: 'Reasoning', thought: true },
          { text: 'Answer' },
        ],
      },
    }],
  });
  assert.equal(thinking.thinking, 'Reasoning');
  assert.equal(thinking.content, 'Answer');
}

// STREAM-005: function calls extracted from parts and top-level
{
  const withCalls = extractGeminiStreamParts({
    candidates: [{
      content: {
        parts: [{ functionCall: { name: 'search', args: { q: 'test' } } }],
      },
    }],
    functionCalls: [{ name: 'finish', args: { ok: true } }],
  });
  assert.equal(withCalls.functionCalls.length, 2);
  const toolCalls = normalizeGeminiFunctionCallsToToolCalls(withCalls.functionCalls);
  assert.equal(toolCalls[0].function.name, 'search');
  assert.equal(toolCalls[1].function.name, 'finish');
}

// STREAM-001: Anthropic terminal yield contract — consumer must not append fullContent after deltas
function accumulateAnthropicStream(
  deltas: string[],
  terminalText: string,
  contentDeltasStreamed: boolean,
) {
  let text = '';
  for (const delta of deltas) {
    if (delta.length) text += delta;
  }
  if (terminalText.length) text += contentDeltasStreamed ? '' : terminalText;
  return text;
}

{
  const json = '{"strategicImpact":"High","entityRadar":[]}';
  const chunks = ['{"strategicImpact":"', 'High","entityRadar":[]}', ''];
  const broken = accumulateAnthropicStream(chunks, json, false);
  assert.throws(() => JSON.parse(broken), 'doubled terminal text breaks JSON');

  const fixed = accumulateAnthropicStream(chunks, json, true);
  assert.deepEqual(JSON.parse(fixed), { strategicImpact: 'High', entityRadar: [] });
}

// STREAM-003/004: stream error classification
{
  const abort = classifyStreamError(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
  assert.equal(abort.code, 'ABORT');
  assert.equal(abort.retryable, false);

  const timeout = classifyStreamError(new Error('MODEL_STREAM_TIMEOUT: gemini/gemini-2.5 exceeded 120000ms'));
  assert.equal(timeout.code, 'TIMEOUT');
  assert.equal(timeout.retryable, true);

  const provider = classifyStreamError(new Error('Anthropic returned HTTP 401'));
  assert.equal(provider.code, 'PROVIDER');
}

// The common client accumulator must preserve server terminal metadata.
{
  const body = [
    'event: delta\ndata: {"channel":"content","text":"Working"}\n\n',
    'event: done\ndata: {"content":"Working","tool_calls":[{"id":"call-1","type":"function","function":{"name":"search","arguments":"{\\"q\\":\\"test\\"}"}}],"finish_reason":"length"}\n\n',
  ].join('');
  const chunks = [];
  for await (const chunk of yieldAccumulatorStream(new Response(body, {
    headers: { 'Content-Type': 'text/event-stream' },
  }))) {
    chunks.push(chunk);
  }
  assert.equal(chunks.map((chunk) => chunk.text).join(''), 'Working');
  assert.equal(chunks.at(-1)?.functionCalls?.[0]?.name, 'search');
  assert.deepEqual(chunks.at(-1)?.functionCalls?.[0]?.args, { q: 'test' });
  assert.equal(chunks.at(-1)?.candidates?.[0]?.finishReason, 'MAX_TOKENS');
}

{
  const fakeAI = {
    models: {
      async *generateContentStream() {
        yield { text: '{"schemaVersion":2,', candidates: [{ finishReason: 'STOP' }] };
        yield { text: '', candidates: [{ finishReason: 'MAX_TOKENS' }] };
      },
    },
  } as unknown as UnifiedAI;
  const generated = await streamGenerateContent(fakeAI, {});
  assert.equal(generated.text, '{"schemaVersion":2,');
  assert.equal(generated.finishReason, 'MAX_TOKENS', 'terminal truncation must survive the shared stream helper');
}

console.log('streamContract.test.ts passed');
