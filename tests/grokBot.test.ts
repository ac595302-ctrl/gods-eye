import assert from 'node:assert/strict';
import { GROK_BOT_TEXT_MAX, grokBotIdFrom, grokBotMessage, grokBotPromptUrl } from '../src/features/external-apps/runtime/grokBotLink';

// What the operator pastes in External Apps, Connections: the Bot's share link, its id, or nothing (primary Bot).
assert.equal(grokBotIdFrom(''), null);
assert.equal(grokBotIdFrom('   '), null);
assert.equal(grokBotIdFrom('bot_7Hq2-x'), 'bot_7Hq2-x');
assert.equal(grokBotIdFrom('https://x.ai/bot/b/abc123'), 'abc123');
assert.equal(grokBotIdFrom('https://grok.com/bot/abc123/'), 'abc123');
assert.equal(grokBotIdFrom('grokbot://app/v1/prompt?id=abc123&text=Hi'), 'abc123');
assert.equal(grokBotIdFrom('https://example.org/bot/abc123'), undefined, 'Another site is not a Grok Bot link.');
assert.equal(grokBotIdFrom('http://x.ai/bot/abc123'), undefined, 'Plain HTTP is refused.');
assert.equal(grokBotIdFrom('not a link at all'), undefined);
assert.equal(grokBotIdFrom('https://x.ai/'), undefined, 'A link with no id is refused, not read as the primary Bot.');

// The documented link, built from checked parts.
assert.equal(grokBotPromptUrl('Hi there', null), 'grokbot://app/v1/prompt?text=Hi%20there');
assert.equal(grokBotPromptUrl('Hi', 'abc'), 'grokbot://app/v1/prompt?id=abc&text=Hi');
assert.throws(() => grokBotPromptUrl('', null));
assert.throws(() => grokBotPromptUrl('a'.repeat(GROK_BOT_TEXT_MAX + 1), null));
assert.throws(() => grokBotPromptUrl('Hi', 'a/b'));

// A long report fits in 1,000 characters with whole sentences only, the ask first and the sources' links kept.
const sentence = 'The index puts the two models one point apart on the same tests. ';
const message = grokBotMessage({
  ask: 'Send this to my friends.',
  heading: 'Report: Two frontier models, one point apart (Briefing)',
  body: sentence.repeat(60),
  sources: Array.from({ length: 8 }, (_, index) => ({ title: `Source ${index + 1}`, url: `https://example.org/story-${index + 1}` })),
});
assert.ok(message.length <= GROK_BOT_TEXT_MAX, `length ${message.length}`);
assert.ok(message.startsWith('Send this to my friends.'));
assert.ok(message.includes('Report: Two frontier models, one point apart (Briefing)'));
assert.ok(message.includes('1. Source 1 https://example.org/story-1'));
assert.ok(!message.includes('Source 6'), 'At most five sources.');
const body = message.split('\n\n')[2];
assert.ok(body.endsWith('apart on the same tests.'), 'The body ends on a whole sentence.');
assert.ok(!message.includes('…'));
assert.doesNotThrow(() => grokBotPromptUrl(message, null));

// An empty ask falls back to a safe instruction; a short report goes in whole.
const short = grokBotMessage({ ask: '', heading: 'Report: Short', body: 'One line.', sources: [] });
assert.equal(short, 'Read this and wait for my instructions.\n\nReport: Short\n\nOne line.');
console.log('Grok Bot link parsing, prompt link and 1,000-character message passed.');

{
  const { grokBotRecordsMessage } = await import('../src/features/external-apps/runtime/grokBotLink');
  const one = grokBotRecordsMessage([{ title: 'A record', url: 'https://example.org/a' }], 'Neural Map');
  assert.equal(one, 'Look at these records from God\'s Eye and wait for my instructions.\n\nA record\n\nSources:\n1. Source https://example.org/a');
  const many = grokBotRecordsMessage(Array.from({ length: 40 }, (_, i) => ({ title: `Record ${i + 1} with a longer name for the list`, url: `https://example.org/${i + 1}` })), 'World Map');
  assert.ok([...many].length <= 1000, 'records stay within the limit');
  assert.ok(many.includes('40 records from World Map'));
  assert.ok(many.includes('1. Record 1 with a longer name for the list https://example.org/1'));
  assert.ok(!many.includes('…'));
  console.log('Grok Bot record hand-offs name the records and stay within 1,000 characters.');
}
