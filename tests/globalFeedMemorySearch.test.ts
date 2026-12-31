import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { balancedPosts, cardFor, createTeamDirectory, matchTeams, mentions, registerFeedSearchRoutes, searchPhrases, type TeamName } from '../src/features/global-feed/server/search/feedSearch';

// One search across Global Feed (owner, 24 Nov 2026: "e.g. New York Giants"). SYNTHETIC team lists and Memory records.
const teams: TeamName[] = [
  { name: 'New York Giants', shortName: 'Giants', abbreviation: 'NYG', league: 'NFL' },
  { name: 'San Francisco Giants', shortName: 'Giants', abbreviation: 'SF', league: 'MLB' },
  { name: 'New York Jets', shortName: 'Jets', abbreviation: 'NYJ', league: 'NFL' },
  { name: 'Los Angeles Rams', shortName: 'Rams', abbreviation: 'LAR', league: 'NFL' },
  { name: 'Connecticut Sun', shortName: 'Sun', abbreviation: 'CON', league: 'WNBA' },
];
assert.deepEqual(matchTeams('New York Giants', teams).map((team) => team.league), ['NFL'], 'a full name is one team');
assert.deepEqual(matchTeams('giants', teams).map((team) => team.name), ['New York Giants', 'San Francisco Giants'], 'a shared short name returns every team, never merged');
assert.deepEqual(matchTeams('NYG', teams).map((team) => team.name), ['New York Giants'], 'a code of three letters names its team');
assert.deepEqual(matchTeams('SF', teams), [], 'two-letter codes are too ambiguous to expand');
assert.deepEqual(matchTeams('new york giants defense', teams).map((team) => team.name), ['New York Giants'], 'a full name inside a longer query');
assert.deepEqual(matchTeams('Rams', teams).map((team) => team.name), ['Los Angeles Rams']);
assert.deepEqual(matchTeams('sun', teams), [], 'short names under four letters (a common word) are not expanded');
assert.deepEqual(matchTeams('York', teams), [], 'a part of a name is not a team');
assert.deepEqual(searchPhrases('NY Giants?', matchTeams('New York Giants', teams)), ['NY Giants?', 'New York Giants', 'NYG']);
assert.deepEqual(searchPhrases('New York Giants', matchTeams('New York Giants', teams)), ['New York Giants', 'NYG'], 'no phrase twice');

const object = (id: string, kind: string, subtype: string, label: string, extra: Record<string, unknown> = {}) => ({ id, kind, subtype, displayLabel: label, canonicalKey: id, description: `${label} described`, metadata: {}, ...extra }) as any;
assert.equal(cardFor(object('v', 'evidence', 'video', 'Giants film · Big Blue View', { metadata: { url: 'https://www.youtube.com/watch?v=x', platform: 'youtube', channel: { name: 'Big Blue View' } } })).card.title, 'Giants film', 'a video card drops the channel suffix');
assert.equal(cardFor(object('p', 'evidence', 'social_post', 'x', { description: 'Bluesky post by Reuters (@reuters.com) at 2026.\nGiants sign a kicker.\nLinked: story (https://r.com)\n3 likes, 1 reposts, 0 replies when read.' })).card.title, 'Giants sign a kicker.', 'a post card shows the words');
assert.equal(cardFor(object('a', 'evidence', 'news_article', 'An article')).group, null, 'articles come from the retained Feed index instead');
assert.equal(cardFor(object('e', 'entity', 'person', 'Brian Daboll')).group, 'people');
// Native check, 24 Nov: ranked candidates sharing only "New York" were listed for the team; every word must appear.
assert.equal(mentions('Trump presents Rudy Giuliani, former mayor of New York City, with the Medal of Freedom', 'New York Giants'), false);
assert.equal(mentions('Giants defense looked sharp in New York', 'New York Giants'), true);
assert.equal(mentions('Breakdown of the week #NYG', 'NYG'), true);
assert.equal(mentions('Volodymyr Zelenskyy met allies in Kyiv', 'Zelensky'), true, 'another spelling of a name still matches');
assert.equal(mentions('The giant panda', 'Giants'), false);
// Timeline posts: publishers only, in turn from each side (native check: all 60 were the New York Post).
const post = (id: string, lean: string, bias: string, minutes: number) => ({ id, title: id, publishedAt: new Date(Date.UTC(2026, 10, 24, 20, 0) - minutes * 60_000).toISOString(), meta: { publisherRating: { lean, bias } } });
const balanced = balancedPosts([...Array.from({ length: 6 }, (_, index) => post(`right${index}`, 'right', 'lean-right', index)), post('left0', 'left', 'lean-left', 30), post('center0', 'center', 'center', 40), post('reply', 'center', 'not rated', 1)], 4);
assert.deepEqual(balanced.map((card) => card.id), ['left0', 'center0', 'right0', 'right1'], 'sides in turn; thread replies (not rated) left out');

let reads = 0;
const directory = createTeamDirectory(async () => { reads += 1; return [teams.slice(0, 2), teams.slice(2)]; });
await Promise.all([directory(), directory()]);
assert.equal((await directory()).length, 5);
assert.equal(reads, 1, 'team lists are read once and shared');

const memoryQueries: string[] = [], articleQueries: string[] = [];
const app = express();
registerFeedSearchRoutes(app, { read: (_req, _res, next) => next(), teams: directory, teamsWaitMs: 50,
  searchMemory: async (input) => {
    memoryQueries.push(input.query!);
    const video = object('v1', 'evidence', 'video', 'Week 12 film · Big Blue View', { metadata: { url: 'https://www.youtube.com/watch?v=abc', platform: 'youtube', publishedAt: '2026-11-23T00:00:00Z', channel: { name: 'Big Blue View' }, hashtags: ['NYG'] } });
    const hits = input.query === 'NYG' ? [video]
      : input.query === 'New York Giants' ? [object('e1', 'entity', 'organization', 'New York Giants'), { ...video, metadata: {} }, object('a1', 'evidence', 'news_article', 'Giants story'), object('x1', 'evidence', 'video', 'New York Gov. Kathy Hochul bans AI toys')]
      : [object('p1', 'evidence', 'social_post', 'post', { description: 'Bluesky post by AP.\nElection results are in.', metadata: { publishedAt: '2026-11-24T00:00:00Z' } }), object('p2', 'evidence', 'social_post', 'post', { description: 'Bluesky post by AP.\nGiants win.' })];
    return { query: input.query!, hits: hits.map((value, index) => ({ object: value, score: 1 / (index + 1), lanes: ['keyword'] })), lanes: { keyword: 'used', meaning: 'skipped' }, graphRevision: 1, policyProfile: 'investigative', spellings: [] } as any;
  },
  objectsByIds: (ids) => ids.filter((id) => id === 'v1').map(() => object('v1', 'evidence', 'video', 'Week 12 film · Big Blue View', { metadata: { url: 'https://www.youtube.com/watch?v=abc', platform: 'youtube', publishedAt: '2026-11-23T00:00:00Z', channel: { name: 'Big Blue View' }, hashtags: ['NYG'], thumbnail: 'https://i.ytimg.com/vi/abc/hq.jpg' } })),
  searchArticles: async (query) => { articleQueries.push(query); return [{ id: 'art-' + query, title: `${query} story`, pubDate: query === 'NYG' ? '2026-11-20' : '2026-11-24', source: 'AP' }, { id: 'off-' + query, title: 'Huawei found guilty in New York', pubDate: '2026-11-24', source: 'BBC' }]; } });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  const found = await fetch(base + '/api/global-feed/search?q=New%20York%20Giants').then((response) => response.json()) as any;
  assert.deepEqual(found.phrases, ['New York Giants', 'NYG']);
  assert.deepEqual(memoryQueries, ['New York Giants', 'NYG'], 'Memory is searched under each name, keyword lane only');
  assert.deepEqual([found.videos.map((card: any) => card.id), found.people.map((card: any) => card.title), found.posts.length], [['v1'], ['New York Giants'], 0], 'a record found under two names is listed once; Hochul (only "New York") is not');
  assert.equal(found.videos[0].image, 'https://i.ytimg.com/vi/abc/hq.jpg', 'cards come from the full record (the still was missing natively)');
  assert.deepEqual(found.articles.map((article: any) => article.id), ['art-New York Giants', 'art-NYG'], 'articles under every name, newest first');
  assert.equal(found.teams[0].name, 'New York Giants');
  assert.equal((await fetch(base + '/api/global-feed/search?q=a')).status, 400);
  const plain = await fetch(base + '/api/global-feed/search?q=election').then((response) => response.json()) as any;
  assert.deepEqual([plain.phrases, plain.posts.map((card: any) => card.title), plain.teams], [['election'], ['Election results are in.'], []], 'a post that does not say the word is left out');
  console.log('Global Feed search: teams by full name, short name or code (shared names kept apart), Memory and articles under each name, listed once.');
} finally { server.close(); }
