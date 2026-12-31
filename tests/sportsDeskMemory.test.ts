import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The Sports Desk in Unified Memory (owner, 28 Nov 2026: "link to and from unified memory e2e every feature inside of
 * it"). Scores, teams and opened athletes become provider-keyed records revised in place, linked as the listing says;
 * a refresh with nothing new adds no source, a corrected score adds its own receipt, a final score revises the match; a
 * thinner read never erases what a profile said; Global Home keys each match by its own league. Real schema, made-up
 * games; no network, no model. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-sports-memory-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'sports-memory-disposable-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { retainSportsAthlete, retainSportsMatches, retainSportsTeam, sportsKeys, sportsMemoryId } = await import('../src/features/global-feed/server/sports/sportsMemory');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
try {
  const NFL = { id: 'NFL' as const, label: 'NFL', endpoint: 'football/nfl' }, NBA = { id: 'NBA' as const, label: 'NBA', endpoint: 'basketball/nba' };
  const leagueOf = (match: any) => match.league === 'NBA' ? NBA : NFL;
  const game = (id: string, status: string, home: [string, string, string], away: [string, string, string], extra: Record<string, unknown> = {}) => ({ id, name: `${away[1]} at ${home[1]}`, status, statusDetail: status, venue: 'Fixture Field',
    startTime: '2026-11-29T18:00Z', home: { id: home[0], name: home[1], score: home[2], record: '7-4' }, away: { id: away[0], name: away[1], score: away[2], record: '6-5' }, league: 'NFL', ...extra });
  const sources = () => (store.db.prepare(`SELECT count(*) n FROM intel_world_memory_sources WHERE scope_key='sports-desk'`).get() as any).n as number;
  const object = (key: string) => store.getWorldMemoryObject(sportsMemoryId(key));

  const scheduled = [game('401', 'Scheduled', ['14', 'Fixture Rams', '0'], ['9', 'Fixture Packers', '0']), game('402', 'Final', ['8', 'Fixture Lions', '35'], ['3', 'Fixture Bears', '39'])];
  retainSportsMatches(store, scheduled, leagueOf);
  const baseline=sources();
  assert.equal(baseline, 9, 'one league, four teams and two events with independent listings and time-sensitive scores');
  const rams = object(sportsKeys.team(NFL, '14')), match = object(sportsKeys.match(NFL, '401')), league = object(sportsKeys.league(NFL));
  assert.deepEqual([rams?.kind, rams?.subtype, rams?.metadata?.organizationKind, rams?.identifiers?.espnTeam], ['entity', 'organization', 'sports_team', 'football/nfl:14']);
  assert.deepEqual([match?.kind, match?.subtype, match?.displayLabel, league?.metadata?.organizationKind], ['event', 'sports_match', 'Fixture Packers at Fixture Rams', 'sports_league']);
  assert.match(object(sportsKeys.match(NFL, '402')).description, /Final: Fixture Bears 39, Fixture Lions 35\./);
  const links = store.listWorldMemoryRelations({ objectIds: [rams.id], limit: 20 }).relations.map((relation: any) => `${relation.relationType}:${relation.targetObjectId === match.id ? 'match' : relation.targetObjectId === league.id ? 'league' : relation.targetObjectId}`).sort();
  assert.deepEqual(links, ['member_of:league', 'participates_in:match']);
  assert.ok(store.listWorldMemoryRelations({ objectIds: [match.id], limit: 20 }).relations.some((relation: any) => relation.relationType === 'part_of' && relation.targetObjectId === league.id));

  // The same read again adds nothing; every changed live score is retained; the final score revises the same record.
  retainSportsMatches(store, scheduled, leagueOf);
  assert.equal(sources(), baseline, 'a refresh with nothing new adds no source');
  retainSportsMatches(store, [game('401', 'In Progress', ['14', 'Fixture Rams', '7'], ['9', 'Fixture Packers', '3']), scheduled[1]], leagueOf);
  retainSportsMatches(store, [game('401', 'In Progress', ['14', 'Fixture Rams', '10'], ['9', 'Fixture Packers', '3']), scheduled[1]], leagueOf);
  assert.equal(sources(),baseline+2,'two different live scores are recorded in one hour');
  assert.equal(object(sportsKeys.match(NFL,'401')).metadata.home.score,'10');
  retainSportsMatches(store, [game('401', 'Final', ['14', 'Fixture Rams', '26'], ['9', 'Fixture Packers', '13']), scheduled[1]], leagueOf);
  assert.equal(sources(),baseline+3);
  const final = object(sportsKeys.match(NFL, '401'));
  assert.equal(final.id, match.id, 'one record per match, revised in place');
  assert.match(final.description, /Final: Fixture Packers 13, Fixture Rams 26\./);
  assert.deepEqual([final.metadata.state, final.metadata.home.score], ['post', '26']);

  // A team profile adds its standing, venue and roster; a later scoreboard read keeps them.
  retainSportsTeam(store, NFL, { team: { id: '14', name: 'Fixture Rams', shortName: 'Rams', abbreviation: 'FXR', logo: '', recordSummary: '8-4', standingSummary: '1st in Fixture West', venue: 'Fixture Stadium' },
    stats: [], leaders: [], diagnostics: { generatedAt: '', errors: [] }, schedule: [{ id: '401', date: '2026-11-29T18:00Z', name: 'x', status: 'Final', opponent: 'Fixture Packers', homeAway: 'home', score: '26-13', result: 'W' }],
    roster: [{ group: 'offense', athletes: [{ id: '77', name: 'Fixture Quarterback', position: 'QB', jersey: '9' }] }] } as any);
  retainSportsMatches(store, [game('403', 'Scheduled', ['14', 'Fixture Rams', '0'], ['3', 'Fixture Bears', '0'])], leagueOf);
  const team = object(sportsKeys.team(NFL, '14'));
  assert.match(team.description, /1st in Fixture West\. Home venue: Fixture Stadium\./, 'a thinner read keeps what the profile said');
  assert.deepEqual(team.metadata.roster.map((entry: any) => entry.name), ['Fixture Quarterback']);
  assert.equal(store.listWorldMemoryObjects({ subtypes: ['person'], limit: 10, includeTotal: false }).objects.length, 0, 'roster names stay on the team; no person record per player');

  // An opened athlete: one provider-keyed person, a member of the team the provider lists; the team keeps its facts.
  retainSportsAthlete(store, NFL, { id: '77', name: 'Fixture Quarterback', position: 'Quarterback', jersey: '9', age: 26, listedTeam:{id:'14',name:'Fixture Rams'}, stats: [{ category: 'Passing', label: 'Pass Yards', value: '1,326' }] }, { id: '14', name: 'Fixture Rams' });
  const athlete = object(sportsKeys.athlete(NFL, '77'));
  assert.deepEqual([athlete.kind, athlete.subtype, athlete.identifiers.espnAthlete], ['entity', 'person', 'football/nfl:77']);
  assert.match(athlete.description, /not linked to same-named people from news without review/);
  assert.ok(store.listWorldMemoryRelations({ objectIds: [athlete.id], limit: 5 }).relations.some((relation: any) => relation.relationType === 'member_of' && relation.targetObjectId === team.id));
  assert.match(object(sportsKeys.team(NFL, '14')).description, /Home venue: Fixture Stadium/);

  // Global Home: each match under its own league; a match with no resolvable league is not kept.
  retainSportsMatches(store, [game('9001', 'Final', ['1', 'Fixture Hawks', '101'], ['2', 'Fixture Celtics', '99'], { league: 'NBA' }), game('9002', 'Final', ['5', 'Nowhere A', '1'], ['6', 'Nowhere B', '0'], { league: 'XX' })],
    (item: any) => item.league === 'NBA' ? NBA : null);
  assert.equal(object(sportsKeys.match(NBA, '9001'))?.metadata.league, 'NBA');
  assert.equal(store.getWorldMemoryObject(sportsMemoryId('sports-match:espn:football/nfl:9002')), null);
  console.log('Sports Desk Memory: provider-keyed leagues, teams, matches and athletes, revised in place; bounded sources; kept facts; leagues per match.');
} finally {
  store.close?.();
  fs.rmSync(root, { recursive: true, force: true });
}
