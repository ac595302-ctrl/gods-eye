import assert from 'node:assert/strict';
import { getModelCapabilities, getModelProvider } from '../src/platform/ai/runtime/modelUtils';

const gemini = getModelCapabilities('gemini-3.5-flash');
assert.equal(gemini.provider, 'gemini');
assert.equal(gemini.supportsStreaming, true);
assert.equal(gemini.supportsNativeThinking, true);

const openrouter = getModelCapabilities('openrouter:deepseek/deepseek-r1');
assert.equal(openrouter.supportsNativeThinking, true);

const anthropic = getModelCapabilities('anthropic:claude-sonnet-4-20250514');
assert.equal(anthropic.provider, 'anthropic');
assert.equal(anthropic.supportsNativeThinking, true);

assert.equal(getModelProvider('gemini-3.5-flash'), 'gemini', 'Bare Gemini model IDs must resolve to the Gemini provider.');
assert.equal(getModelProvider('gemini:gemini-3.5-flash'), 'gemini', 'Prefixed Gemini routes must resolve to the Gemini provider.');
assert.equal(getModelProvider('openrouter:deepseek/deepseek-v4-pro'), 'openrouter', 'Wrapped routes must retain their provider.');

console.log('modelCapabilities.test.ts passed');
