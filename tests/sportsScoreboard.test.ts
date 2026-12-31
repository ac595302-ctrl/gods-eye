import {sportsGameProjection} from '../src/features/global-feed/server/sports/researchEvidence';
import assert from 'node:assert/strict';
import { makeTeamLeaders, normalizeScoringEvents, normalizeTeamScheduleEvent, normalizeEvent, normalizeStanding, SPORTS_LEAGUES, teamLogo } from '../src/features/global-feed/server/sports/service';
import { dedupeArticles } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import { leagueKind, matchState, recordText, sportKind } from '../src/features/global-feed/ui/sports/SportsScoreboard';
import { readFeedPlace, writeFeedPlace } from '../src/features/global-feed/ui/feedPlace';

const fixtureGame=(state:string)=>({id:'23',competitions:[{status:{type:{state}},competitors:[
  {team:{id:'a'},score:'0',winner:false},{team:{id:'b'},score:'0',winner:false},
]}]});
assert.equal(normalizeTeamScheduleEvent(fixtureGame('post'),'a').result,'D');
assert.equal(normalizeTeamScheduleEvent(fixtureGame('pre'),'a').score,'');
assert.equal(normalizeTeamScheduleEvent(fixtureGame('in'),'a').result,'');
const scoring=normalizeScoringEvents({header:{competitions:[{details:[
  {team:{id:'a'},redCard:true},{team:{id:'a'},penaltyKick:true,scoringPlay:false},
  {team:{id:'b'},scoringPlay:true,awayScore:2,homeScore:1},{team:{id:'a'},ownGoal:true},
]}]}},'soccer/eng.1');
assert.deepEqual(scoring.map(row=>row.score),['2-1',''],'only confirmed goals, never an invented running score');
const nestedScores=normalizeScoringEvents({header:{competitions:[{details:[
  {scoringPlay:true,awayScore:{displayValue:'0'},homeScore:{value:1}},
  {scoringPlay:true,awayScore:{value:0},homeScore:{displayValue:'0'}},
  {scoringPlay:true,awayScore:{displayValue:'',value:0},homeScore:{value:1}},
  {scoringPlay:true,awayScore:{value:0},homeScore:{}},
]}]}},'soccer/eng.1');
assert.deepEqual(nestedScores.map(row=>row.score), ['0-1','0-0','0-1','']);


// A race is a race: no invented teams or score, its own sessions and order.
const race = normalizeEvent({
  id: '1', name: 'Fixture Grand Prix', shortName: 'Fixture GP', date: '2026-11-29T16:00Z', circuit: { fullName: 'Fixture Circuit', address: { city: 'Testville', country: 'Nowhere' } },
  competitions: [
    { id: 'q', date: '2026-11-28T18:00Z', type: { abbreviation: 'Qual' }, status: { type: { state: 'post', completed: true, description: 'Final' } }, competitors: [] },
    { id: 'r', date: '2026-11-29T16:00Z', type: { abbreviation: 'Race' }, status: { type: { state: 'post', completed: true, description: 'Final' } }, competitors: [{ order: null, athlete: { displayName: 'Unclassified' } }, { order: 2, athlete: { displayName: 'Second Driver' } }, { order: 1, athlete: { displayName: 'First Driver' } }] },
  ],
}, SPORTS_LEAGUES.F1)!;
assert.equal(race.race?.session, 'Race');
assert.deepEqual(race.race?.order.map((item) => item.name), ['First Driver', 'Second Driver'], 'the finishing order, not the list order');
assert.deepEqual(race.race?.sessions.map((item) => item.name), ['Qualifying', 'Race']);
assert.equal(race.race?.place, 'Testville, Nowhere');
assert.equal(race.home.score, '', 'a race has no score');
const raceEvidence=sportsGameProjection(race);
assert.ok(!('home' in raceEvidence)&&!('away' in raceEvidence),'the series and venue are never projected as opponents');
assert.deepEqual(raceEvidence.race?.order.map(r=>r.position),[1,2]);
assert.equal(raceEvidence.race?.sessions.length,2);

// A basketball "points" figure is not a points total and is not shown as one.
const stat = (name: string, displayValue: string) => ({ name, displayValue, value: Number(displayValue) });
const hoops = normalizeStanding({ team: { id: '9', displayName: 'Fixture Five' }, stats: [stat('wins', '12'), stat('losses', '3'), stat('points', '4.5')] }, 'East', 1, 'basketball/nba')!;
assert.equal(hoops.points, undefined);
assert.deepEqual(hoops.columns?.map((column) => column.label), ['W', 'L']);
const football = normalizeStanding({ team: { id: '3', displayName: 'Fixture FC' }, stats: [stat('gamesPlayed', '5'), stat('wins', '3'), stat('ties', '1'), stat('losses', '1'), stat('points', '10')] }, 'Table', 1, 'soccer/eng.1')!;
assert.equal(football.points, '10');
assert.deepEqual(football.columns?.map((column) => `${column.label} ${column.value}`), ['GP 5', 'W 3', 'D 1', 'L 1', 'Pts 10']);

// Marks drawn for dark backgrounds, only where the provider has them.
assert.equal(teamLogo({ logo: 'https://a.espncdn.com/i/teamlogos/nhl/500/scoreboard/tb.png' }), 'https://a.espncdn.com/i/teamlogos/nhl/500-dark/tb.png');
assert.equal(teamLogo({ logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/388.png' }), 'https://a.espncdn.com/i/teamlogos/soccer/500/388.png');
assert.equal(teamLogo({ logos: [{ href: 'light.png', rel: ['full', 'default'] }, { href: 'dark.png', rel: ['full', 'dark'] }] }), 'dark.png');

// One word for one state, and letters where two sports use the same numbers for different things.
const game = (over: object) => ({ id: '1', name: 'A at B', status: 'SCHEDULED', statusDetail: '', venue: '', home: { id: 'b', name: 'B', score: '0' }, away: { id: 'a', name: 'A', score: '0' }, league: 'NBA', ...over }) as never;
assert.equal(matchState(game({ status: 'FINAL', statusDetail: 'Final/OT' })), 'Final (OT)');
assert.equal(matchState(game({ status: 'FINAL', statusDetail: 'FT' })), 'Final');
assert.equal(matchState(game({ status: 'LIVE', statusDetail: '4:18 - 1st' })), 'Live, 4:18 - 1st');
assert.equal(matchState(game({ timeSet: false })), 'Time not set');
assert.equal(matchState(game({ statusDetail: 'Postponed' })), 'Postponed');
assert.equal(recordText('4-0-8', 'soccer'), '4W 0D 8L');
assert.equal(recordText('20-3-3', 'hockey'), '20-3-3');
assert.equal(leagueKind('PL'), 'soccer');
assert.equal(leagueKind('F1'), 'racing');
assert.equal(leagueKind('NFL'), 'other', 'American football is not soccer');
assert.equal(sportKind('football/nfl'), 'other');

// One entry per published page: a rewritten headline replaces the older wording; a front-page link is told apart by title.
const article = (title: string, link: string, pubDate: string) => ({ title, link, pubDate, source: 'Fixture' }) as never;
const merged = dedupeArticles([
  article('Club contacts referees over five incidents', 'https://example.com/story/1?utm_source=rss', '2026-11-30T10:00:00Z'),
  article('Club contacts referees over incidents v rival', 'https://www.example.com/story/1', '2026-11-30T11:00:00Z'),
  article('Newsletter one', 'https://example.com/', '2026-11-30T09:00:00Z'), article('Newsletter two', 'https://example.com/', '2026-11-30T09:30:00Z'),
  article('By number', 'https://example.com/item?id=1', '2026-11-30T09:00:00Z'), article('Another number', 'https://example.com/item?id=2', '2026-11-30T09:00:00Z'),
]).map((item: { title: string }) => item.title);
assert.deepEqual(merged, ['Club contacts referees over incidents v rival', 'Newsletter one', 'Newsletter two', 'By number', 'Another number']);

// The window's own place comes back; anything malformed, and a desk without its topic, does not.
const store = new Map<string, string>(), storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
assert.equal(readFeedPlace(storage), null);
writeFeedPlace({ view: 'sports-desk', topic: 'SPORTS' }, storage);
assert.deepEqual(readFeedPlace(storage), { view: 'sports-desk', topic: 'SPORTS' });
// Owner, 6 Dec 2026: "always have the last thing I had open on global feed". Review and Radio come back too.
writeFeedPlace({ view: 'memory-review', topic: 'SPORTS' }, storage);
assert.deepEqual(readFeedPlace(storage), { view: 'memory-review', topic: 'SPORTS' });
writeFeedPlace({ view: 'radio', topic: 'WORLD' }, storage);
assert.deepEqual(readFeedPlace(storage), { view: 'radio', topic: 'WORLD' });
writeFeedPlace({ view: 'not-a-tab', topic: 'WORLD' }, storage);
assert.deepEqual(readFeedPlace(storage), { view: 'radio', topic: 'WORLD' }, 'an unknown view is not kept');
store.set('gods-eye:feed-place:v1', JSON.stringify({ view: 'stock-desk', topic: 'WORLD' }));
assert.equal(readFeedPlace(storage), null);
store.set('gods-eye:feed-place:v1', '{');
assert.equal(readFeedPlace(storage), null);
// Team figures: a zero the provider did not fill is left out.
assert.deepEqual(makeTeamLeaders([['Minutes Per Game', '0.0'], ['Fouls Per Game', '21.2'], ['Rebounds', '1,293']].map(([label, value]) => ({ category: 'x', label, value }))).map((stat) => stat.label), ['Minutes Per Game', 'Fouls Per Game', 'Rebounds']);

console.log('sports scoreboard tests passed');
process.exit(0);
