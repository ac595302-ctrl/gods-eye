import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_STREAMING_THINKING_CHARS,
  THINKING_TURN_SEPARATOR,
  archiveThinkingTurn,
  clampStreamingThinking,
  mergeStreamingThinking,
} from '../src/platform/ai/runtime/aiStreamTypes';
import { withGeminiLowLatencySafety, withGeminiNativeSafety } from '../src/platform/ai/runtime/geminiSafety';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// --- THINK-002: within-turn cumulative / delta behavior ---
{
  assert.equal(mergeStreamingThinking('', 'Let me think'), 'Let me think');
  assert.equal(mergeStreamingThinking('Let me think', 'Let me think about Northwind'), 'Let me think about Northwind');
  assert.equal(mergeStreamingThinking('abc', 'abc'), 'abc');
  assert.equal(mergeStreamingThinking('abcdef', 'abc'), 'abcdef');
  assert.equal(mergeStreamingThinking('hello world', 'world'), 'hello world');
}

{
  const config = withGeminiLowLatencySafety({ temperature: 0.2 }) as {
    temperature: number;
    thinkingConfig: { thinkingLevel: string; includeThoughts: boolean };
  };
  assert.equal(config.thinkingConfig.thinkingLevel, 'LOW');
  assert.equal(config.thinkingConfig.includeThoughts, true);
  assert.equal(config.temperature, 0.2);
}

// --- THINK-002: discontinuous turns must not mid-word splice ---
{
  const merged = mergeStreamingThinking(
    'I need to check individual Form 4 fil',
    'The search grant has been exhausted. I need to synthesize.',
  );
  assert.ok(!merged.includes('filThe'), 'must not produce filThe splice');
  assert.ok(merged.includes(THINKING_TURN_SEPARATOR.trim()), 'must separate turns');
  assert.ok(merged.includes('Form 4 fil'));
  assert.ok(merged.includes('The search grant has been exhausted'));
}

{
  const merged = mergeStreamingThinking(
    'filings to see if',
    'The search grant has been exhausted.',
  );
  assert.ok(!merged.includes('ifThe'), 'must not produce ifThe splice');
}

// --- Meaningful overlap still splices cleanly ---
{
  const prev = 'I found Northwind Analytics CIK: 0001321655 and more context here';
  const next = '0001321655 and more context here. Next I will open Form 4.';
  const merged = mergeStreamingThinking(prev, next);
  assert.ok(!merged.includes(THINKING_TURN_SEPARATOR.trim()) || merged.indexOf('Next I will') > 0);
  assert.equal(
    merged,
    'I found Northwind Analytics CIK: 0001321655 and more context here. Next I will open Form 4.',
  );
}

// --- Tiny accidental overlap must NOT splice (would recreate filThe) ---
{
  const merged = mergeStreamingThinking('fil', 'The search');
  assert.equal(merged, `fil${THINKING_TURN_SEPARATOR}The search`);
}

// --- Archive + clamp ---
{
  const archived = archiveThinkingTurn('turn one findings', 'turn two findings');
  assert.equal(archived, `turn one findings${THINKING_TURN_SEPARATOR}turn two findings`);
  assert.equal(archiveThinkingTurn('keep', '   '), 'keep');
  assert.equal(archiveThinkingTurn('', 'only'), 'only');
}

{
  const huge = 'x'.repeat(MAX_STREAMING_THINKING_CHARS + 5_000);
  const clamped = clampStreamingThinking(huge);
  assert.ok(clamped.length <= MAX_STREAMING_THINKING_CHARS);
  assert.equal(clamped, huge.slice(huge.length - MAX_STREAMING_THINKING_CHARS));
}

{
  const turnA = 'A'.repeat(10_000);
  const turnB = 'B'.repeat(20_000);
  const merged = mergeStreamingThinking(turnA, turnB);
  assert.ok(merged.length <= MAX_STREAMING_THINKING_CHARS);
  assert.ok(merged.includes('B'), 'cap keeps newest tail');
}

// --- THINK-001: Gemini safety config opts into thought summaries ---
{
  const config = withGeminiNativeSafety({ temperature: 0.4 }) as {
    temperature: number;
    thinkingConfig: { thinkingLevel: string; includeThoughts: boolean };
  };
  assert.equal(config.thinkingConfig.thinkingLevel, 'HIGH');
  assert.equal(config.thinkingConfig.includeThoughts, true);
  assert.equal(config.temperature, 0.4);
}

{
  const config = withGeminiNativeSafety({
    thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false, thinkingBudget: 99 },
  }) as {
    thinkingConfig: { thinkingLevel: string; includeThoughts: boolean; thinkingBudget?: number };
  };
  // Highest thinking + includeThoughts are forced; budget is stripped.
  assert.equal(config.thinkingConfig.thinkingLevel, 'HIGH');
  assert.equal(config.thinkingConfig.includeThoughts, true);
  assert.equal('thinkingBudget' in config.thinkingConfig, false);
}

// --- Source contracts ---
{
  assert.equal(
    fs.existsSync(path.join(root, 'src/components/intel/Chat.tsx')),
    false,
    'the retired Intel Search chat surface must remain absent',
  );

  const safetySrc = fs.readFileSync(path.join(root, 'src/platform/ai/runtime/geminiSafety.ts'), 'utf8');
  assert.match(safetySrc, /includeThoughts:\s*true/);
}

console.log('thinkingStreamSafety.test.ts passed');
