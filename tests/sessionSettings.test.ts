import assert from 'node:assert/strict';
import { SESSION_FEATURES, SESSION_SETTINGS_KEY, chooseSessionSettings, normalizeSessionSettings, readStoredSessionSettings } from '../src/platform/sessions/sessionSettings';
import { readCachedSessions, writeCachedSessions } from '../src/pages/launchSessionCache';
import { changesEdition } from '../src/features/global-feed/runtime/for-you/useForYouEdition';

/** Session settings (owner, 30 Nov 2026): a session's own switches, then the defaults, then what was set before. */
const own = { feed: false, off: ['world-map'] }, defaults = { feed: true, off: ['predictions'] }, before = { feed: true, off: [] };
assert.deepEqual(chooseSessionSettings({ version: 1, sessions: { a: own }, defaults, before }, 'a'), { settings: own, own: true });
assert.deepEqual(chooseSessionSettings({ version: 1, sessions: { a: own }, defaults, before }, 'b'), { settings: defaults, own: false });
assert.deepEqual(chooseSessionSettings({ version: 1, sessions: { a: own }, before }, null), { settings: before, own: false }, 'a session with no settings of its own puts back what was set before');
assert.deepEqual(chooseSessionSettings({ version: 1, sessions: {} }, 'b'), { settings: undefined, own: false }, 'nothing chosen leaves the switches alone');
assert.ok(SESSION_FEATURES.every(feature => !['global-feed', 'files', 'database'].includes(feature.id)));
assert.deepEqual(normalizeSessionSettings({ feed: false, off: ['world-map', 'world-map', 'not-a-feature', 4] }), { feed: false, off: ['world-map'] });
assert.equal(normalizeSessionSettings('x'), undefined);
const store = (value: string | null) => ({ getItem: (key: string) => key === SESSION_SETTINGS_KEY ? value : null });
assert.deepEqual(readStoredSessionSettings(store('{bad')), { version: 1, sessions: {} });
assert.deepEqual(readStoredSessionSettings(store(JSON.stringify({ sessions: { a: own, b: 'x' }, defaults }))), { version: 1, sessions: { a: own }, defaults });

// Sessions opens with the last lists read: titles and targets only, never a half-readable row.
const memory = new Map<string, string>(), cache = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
assert.deepEqual(readCachedSessions(cache), { constructs: [], research: [] });
const research = { key: 'research:r1', title: 'Harbor review', detail: 'Project', kind: 'research' as const, updatedAt: 5, target: { kind: 'research' as const, conversationId: '6f3f2b0e-9c0b-4d53-9c39-2f2f6f0f1f11' } };
writeCachedSessions(cache, { research: [research as any] });
const read = readCachedSessions(cache);
assert.equal(read.research.length, 1);assert.equal(read.research[0].title, 'Harbor review');assert.deepEqual(read.constructs, []);
writeCachedSessions(cache, { constructs: [] });
assert.equal(readCachedSessions(cache).research.length, 1, 'writing one list keeps the other');

// For You: only a new story offers an update; a re-ranking of the same stories does not.
const shown = Array.from({ length: 30 }, (_, index) => 's' + index);
assert.equal(changesEdition(shown, [...shown].reverse()), false);
assert.equal(changesEdition(shown, ['new', ...shown]), true);
assert.equal(changesEdition(shown, shown.slice(0, 20)), false, 'withdrawn stories are not new ones');
console.log('sessionSettings: ok');
