import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { asOfBounds, asOfInstruction, asOfWords, changedAfter, knownBy, memoryKnownDate, validAsOfDay, zoneDay } from '../src/shared/researchAsOf';
import { citationsAfter } from '../src/features/report-studio/runtime/reportAsOf';
import { FeedResearchSourceIndex, type FeedResearchSource } from '../src/features/ask-ai/server/research/feedSources';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';
import fs from 'node:fs';
import vm from 'node:vm';
import { transform } from 'esbuild';
import { z } from 'zod';
import { newsTimeZone } from '../src/features/ask-ai/server/research/feedOverview';
import { asOfDayStart } from '../src/shared/researchAsOf';

// --- The day rule (pure) -----------------------------------------------------------------------------------------
const noonUtc = Date.parse('2026-12-07T12:00:00Z');
assert.equal(validAsOfDay('2026-12-07', noonUtc, 'UTC'), '2026-12-07', 'today is a valid as-of day');
assert.equal(validAsOfDay(' 2026-12-01 ', noonUtc, 'UTC'), '2026-12-01', 'spaces are trimmed');
assert.equal(validAsOfDay('2026-12-08', noonUtc, 'UTC'), undefined, 'a future day is refused');
assert.equal(validAsOfDay('2026-02-30', noonUtc, 'UTC'), undefined, 'a day that does not exist is refused');
assert.equal(validAsOfDay('2026-12', noonUtc, 'UTC'), undefined);
assert.equal(validAsOfDay(20261201, noonUtc, 'UTC'), undefined);
// 03:00 UTC on 8 Dec is still 7 Dec in Chicago: "today" follows the operator's zone.
const lateUtc = Date.parse('2026-12-08T03:00:00Z');
assert.equal(zoneDay(lateUtc, 'America/Chicago'), '2026-12-07');
assert.equal(validAsOfDay('2026-12-08', lateUtc, 'UTC'), '2026-12-08');
assert.equal(validAsOfDay('2026-12-08', lateUtc, 'America/Chicago'), undefined);

// The day ends at local midnight, daylight-saving changes included (2026: 8 Mar starts, 1 Nov ends in Chicago).
assert.equal(new Date(asOfBounds('2026-11-30', 'America/Chicago').end).toISOString(), '2026-12-01T06:00:00.000Z');
assert.equal(new Date(asOfBounds('2026-03-07', 'America/Chicago').end).toISOString(), '2026-03-08T06:00:00.000Z');
assert.equal(new Date(asOfBounds('2026-03-08', 'America/Chicago').end).toISOString(), '2026-03-09T05:00:00.000Z');
assert.equal(new Date(asOfBounds('2026-10-31', 'America/Chicago').end).toISOString(), '2026-11-01T05:00:00.000Z');
assert.equal(new Date(asOfBounds('2026-11-01', 'America/Chicago').end).toISOString(), '2026-11-02T06:00:00.000Z');
assert.equal(new Date(asOfBounds('2026-11-30', 'UTC').end).toISOString(), '2026-12-01T00:00:00.000Z');
assert.equal(new Date(asOfBounds('2026-11-30', 'Asia/Kolkata').end).toISOString(), '2026-11-30T18:30:00.000Z');

const chicago = asOfBounds('2026-11-30', 'America/Chicago');
assert.equal(knownBy('2026-11-30', chicago), 'within', 'a source dated on the day counts as known by it');
assert.equal(knownBy('2026-12-01', chicago), 'after');
assert.equal(knownBy('2026-12-01T05:59:59Z', chicago), 'within', 'still 30 Nov in Chicago');
assert.equal(knownBy('2026-12-01T06:00:00Z', chicago), 'after', 'local midnight starts the next day');
assert.equal(knownBy('2026-11-30T23:30:00-06:00', chicago), 'within');
assert.equal(knownBy('', chicago), 'undated');
assert.equal(knownBy(null, chicago), 'undated');
assert.equal(knownBy(undefined, chicago), 'undated');
assert.equal(knownBy('last Tuesday', chicago), 'undated', 'an unreadable date is not guessed');

assert.equal(memoryKnownDate({ metadata: { publishedAt: '2026-11-02T08:00:00Z' }, createdAt: '2026-12-03T00:00:00Z' }), '2026-11-02T08:00:00Z', 'the source publication date wins');
assert.equal(memoryKnownDate({ metadata: { publishedAt: 'soon' }, createdAt: '2026-12-03T00:00:00Z' }), '2026-12-03T00:00:00Z', 'an unreadable publication date falls back to first record');
assert.equal(memoryKnownDate({ metadata: null }), undefined);
assert.equal(changedAfter({ updatedAt: '2026-12-01T06:00:00Z' }, chicago), true);
assert.equal(changedAfter({ updatedAt: '2026-12-01T05:00:00Z' }, chicago), false);
assert.equal(changedAfter({}, chicago), false);

assert.equal(asOfWords('2026-11-30'), '30 Nov 2026');
const instruction = asOfInstruction(chicago);
assert.match(instruction, /^AS OF 30 Nov 2026 \(end of 2026-11-30, America\/Chicago\)/);
assert.match(instruction, /cannot be limited by date/, 'the model is told its own web search is not bounded');
assert.match(instruction, /Live quotes, live scores, the current map and plugins are not available/);

// Report Studio uses the same day rule when the viewer's zone is known; without it, the older UTC day.
const cited = [
  { title: 'Late evening in Chicago', date: '2026-12-01T05:30:00Z' },
  { title: 'Next morning', date: '2026-12-01T15:00:00Z' },
  { title: 'Plain day', date: '2026-11-30' },
  { title: 'No date' },
];
const zoned = citationsAfter(cited, '2026-11-30', 'America/Chicago');
assert.deepEqual(zoned.within.map(item => item.title), ['Late evening in Chicago', 'Plain day']);
assert.deepEqual(zoned.after.map(item => item.title), ['Next morning']);
assert.deepEqual(zoned.undated.map(item => item.title), ['No date']);
assert.deepEqual(citationsAfter(cited, '2026-11-30').after.map(item => item.title), ['Late evening in Chicago', 'Next morning']);
console.log('As-of day rule: valid days, zone midnights across daylight-saving changes, known-by and Report Studio split hold.');

// --- Saved reporting by date (the Feed's as-of view) ---------------------------------------------------------------
const saved = new FeedResearchSourceIndex(':memory:');
saved.register([
  { id: 'a', title: 'Harbor bridge inspection', source: 'Fixture publisher', link: 'https://example.com/a', pubDate: '2026-11-30T15:00:00Z', contentSnippet: 'Inspection.' },
  { id: 'b', title: 'Harbor bridge closure', source: 'Fixture publisher', link: 'https://example.com/b', pubDate: '2026-12-02T10:00:00Z', contentSnippet: 'Closure.' },
  { id: 'c', title: 'Harbor bridge vote', source: 'Fixture publisher', link: 'https://example.com/c', pubDate: '2026-11-28T15:00:00Z', contentSnippet: 'Vote.' },
  { id: 'd', title: 'Harbor bridge history', source: 'Fixture publisher', link: 'https://example.com/d', contentSnippet: 'No date.' },
]);
const window = await saved.publishedBetween(Date.parse('2026-11-28T06:00:00Z'), chicago.end, 0, 1);
assert.deepEqual(window.sources.map(source => source.id), ['a'], 'newest first; one per page');
assert.equal(window.nextOffset, 1);
const next = await saved.publishedBetween(Date.parse('2026-11-28T06:00:00Z'), chicago.end, 1, 60);
assert.deepEqual(next.sources.map(source => source.id), ['c'], 'later and undated reporting is never in the window');
assert.equal(next.nextOffset, null);
console.log('Saved reporting by date: the window stops at the day, pages newest first and skips undated rows.');

// --- Research tools that stop at a date ----------------------------------------------------------------------------
class Index extends FeedResearchSourceIndex {
  reads: string[] = [];
  constructor() { super(':memory:'); }
  override async read(source: FeedResearchSource) { this.reads.push(source.id); return { text: 'Inspected publisher evidence for ' + source.title, coverage: 'publisher_page_excerpt' }; }
}
const index = new Index();
index.register([
  { id: 'within', title: 'Harbor bridge inspection report', source: 'Fixture publisher', link: 'https://example.com/within', pubDate: '2026-11-30T15:00:00Z', contentSnippet: 'Harbor bridge inspectors filed a report.' },
  { id: 'late', title: 'Harbor bridge closure follow-up', source: 'Fixture publisher', link: 'https://example.com/late', pubDate: '2026-12-02T10:00:00Z', contentSnippet: 'Harbor bridge closed after the report.' },
  { id: 'undated', title: 'Harbor bridge background', source: 'Fixture publisher', link: 'https://example.com/undated', contentSnippet: 'Harbor bridge history with no date.' },
]);

let ran = false;
const engine: ResearchEngine = {
  id: 'codex', login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['xhigh'] }] }),
  run: async input => {
    ran = true;
    assert.match(input.prompt, /AS OF 30 Nov 2026 \(end of 2026-11-30, America\/Chicago\)/);
    assert.match(input.prompt, /as of 2026-12-01T05:59:59\.999Z/, 'the Feed prompt reads the end of the as-of day as its present');
    const names = input.tools.map(tool => tool.name);
    for (const live of ['market_read', 'sports_read', 'map_context', 'market_strategy', 'research_plugin']) assert.equal(names.includes(live), false, live + ' reads the present and is not offered');
    assert.ok(names.includes('feed_search') && names.includes('feed_read'));

    const found = await input.callTool('feed_search', { query: 'harbor bridge' }) as { sources: Array<{ id: string; citationId: string }>; note: string };
    assert.deepEqual(found.sources.map(source => source.id), ['within'], 'only reporting known by the day reaches the model');
    assert.match(found.note, /1 later/);
    assert.match(found.note, /1 undated/);

    const overview = await input.callTool('feed_search', { overview: true }) as { sources: Array<{ id: string }>; today: string };
    assert.equal(overview.today, '2026-11-30', 'the overview day is the as-of day');
    assert.deepEqual(overview.sources.map(source => source.id), ['within']);
    const afterwards = await input.callTool('feed_search', { overview: true, from: '2026-12-01', to: '2026-12-03' }) as { sources: unknown[]; note: string };
    assert.equal(afterwards.sources.length, 0);
    assert.match(afterwards.note, /starts after 30 Nov 2026/);

    const read = await input.callTool('feed_read', { id: 'within' }) as { source?: { id: string } };
    assert.equal(read.source?.id, 'within');
    const lateRead = await input.callTool('feed_read', { id: 'late' }) as { error?: string };
    assert.ok(lateRead.error, 'a later article is not read');
    const live = await input.callTool('market_read', { symbol: 'AAPL' }) as { error?: string };
    assert.ok(live.error, 'a live tool called anyway is refused');
    return 'The inspectors filed a report on 30 November [C1].';
  },
};
const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'isolated', invoke: async () => { throw Error('Private connector unavailable'); } });
const base = { engine: 'codex', model: 'fixture', effort: 'xhigh', timeZone: 'America/Chicago', selectedIds: [] as string[] };
const events: ResearchEvent[] = [];
await service.runFeed({ ...base, requestKey: crypto.randomUUID(), surface: 'feed', asOf: '2026-11-30', question: 'What was reported about the harbor bridge?' }, event => events.push(event), new AbortController().signal);
assert.equal(ran, true);
assert.ok(events.some(event => event.type === 'completed' && event.state === 'completed'));
assert.deepEqual(index.reads, ['within'], 'no later or undated article was opened');
const asOfTraces = events.filter(event => event.type === 'trace' && event.trace.tool === 'as_of');
assert.ok(asOfTraces.length >= 2, 'the as-of note is shown at the start and refreshed at the end');
const last = asOfTraces.at(-1);
assert.ok(last?.type === 'trace' && /withheld [1-9]\d* later and [1-9]\d* undated/.test(last.trace.summary), 'the final note counts what was withheld');
console.log('Research as of a date: live tools are not offered, Feed search/overview/read stop at the day, withheld counts are shown.');

// --- Refusals -----------------------------------------------------------------------------------------------------
async function refusal(request: Record<string, unknown>) {
  const seen: ResearchEvent[] = [];
  const thrown = await service.runFeed({ ...base, requestKey: crypto.randomUUID(), question: 'What was reported about the harbor bridge?', ...request }, event => seen.push(event), new AbortController().signal).then(() => undefined, error => error);
  // Refused before the run starts: thrown with its code. Refused after the stories are read: the run ends failed with the reason.
  const failed = seen.find(event => event.type === 'completed' && event.state !== 'completed') as { error?: string } | undefined;
  return (thrown as { code?: string } | undefined)?.code ?? failed?.error;
}
ran = false;
assert.equal(await refusal({ surface: 'map', asOf: '2026-11-30' }), 'as_of_scope', 'map research reads the present map');
assert.equal(await refusal({ surface: 'feed', asOf: '2999-01-01' }), 'as_of_date', 'a future day is refused');
assert.match(String(await refusal({ surface: 'feed', asOf: '2026-11-30', selectedIds: ['late'] })), /“Harbor bridge closure follow-up” is dated after 30 Nov 2026\. Remove it, or choose a later as-of date\./, 'a selected later story must be removed first');
assert.match(String(await refusal({ surface: 'feed', asOf: '2026-11-30', selectedIds: ['undated'] })), /is not dated by 30 Nov 2026/);
assert.equal(ran, false, 'no refused request reached the model');
console.log('As-of refusals: map scope, future day and a later selected story stop before any model call.');
await service.dispose(); index.close(); saved.close();

// --- The Feed route: the window counted back from the day in the viewer's zone -------------------------------------
// Runs the registered handler alone with injected owners (no composition root, DB or provider).
const routes = fs.readFileSync('src/features/global-feed/server/newsRoutes.ts', 'utf8');
const start = routes.indexOf("  app.get('/api/news/feed/articles/published',"), stop = routes.indexOf('  // Fetch News Feeds', start);
assert.ok(start > 0 && stop > start);
let handler: Function | undefined; const asked: Array<[number, number, number]> = [];
vm.runInNewContext((await transform(routes.slice(start, stop), { loader: 'ts', format: 'cjs' })).code, {
  app: { get: (_route: string, ...callbacks: Function[]) => { handler = callbacks.at(-1); } }, requireSensitiveRead: () => {},
  z, newsTimeZone, validAsOfDay, asOfBounds, asOfDayStart, Date, Math,
  createHttpRequestLifetime: () => ({ signal: new AbortController().signal, dispose() {} }),
  retainedFeedArticle: (source: { id: string }) => ({ id: source.id }),
  feedResearchSources: { publishedBetween: async (from: number, to: number, offset: number) => { asked.push([from, to, offset]); return { sources: [{ id: 'x' }], nextOffset: null }; } },
});
async function call(query: Record<string, string>) {
  const res = { code: 200, body: undefined as any, setHeader() {}, status(code: number) { this.code = code; return this; }, json(body: unknown) { this.body = body; return this; } };
  await handler!({ query }, res); return res;
}
const week = await call({ asOf: '2026-11-30', days: '7', timeZone: 'America/Chicago' });
assert.equal(week.code, 200);
assert.deepEqual(JSON.parse(JSON.stringify(week.body)), { articles: [{ id: 'x' }], nextOffset: null, asOf: '2026-11-30', from: '2026-11-24T06:00:00.000Z', to: '2026-12-01T06:00:00.000Z' }, 'seven local days ending with 30 Nov');
const any = await call({ asOf: '2026-11-30', timeZone: 'America/Chicago', offset: '60' });
assert.equal(any.body.from, null, 'no window reads all saved reporting up to the day');
assert.deepEqual(asked.at(-1), [0, Date.parse('2026-12-01T06:00:00Z'), 60]);
assert.equal((await call({ asOf: '2999-01-01' })).code, 400, 'a future day is refused');
assert.equal((await call({ asOf: '2026-11-30', days: '90' })).code, 400, 'the window is bounded');
assert.equal((await call({ asOf: '30 Nov' })).code, 400);
console.log('Feed as-of route: local-day window, any-date reads, future day and oversize window refused.');
