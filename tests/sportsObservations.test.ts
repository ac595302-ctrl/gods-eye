import assert from 'node:assert/strict';
import { calendarDay, scheduleWindow, sportsInstant, sportsNumber, uniqueSportsStats } from '../src/features/global-feed/contracts/sportsObservations';
import { getSportsAthleteDetails, getSportsTeamDetails, normalizeStatCategories, normalizeTeamScheduleEvent, releaseSportsCache,
  SPORTS_LEAGUES, sportsSalary, teamSeasonSchedule } from '../src/features/global-feed/server/sports/service';

assert.equal(sportsNumber('  '), undefined);
assert.equal(sportsNumber({}), undefined);
assert.equal(sportsNumber('1,02'), undefined);
assert.equal(sportsNumber('1,003'), 1003);
assert.equal(sportsNumber('0.00'), 0);
assert.equal(sportsSalary(''), '');
assert.equal(sportsSalary('0'), '0 · Currency unspecified');
assert.match(sportsSalary(1234, 'EUR'), /EUR.*1,234/);
const stats = normalizeStatCategories([{ name: 'game', stats: [
  { displayName: 'Games started', value: 0 },
  { displayName: 'Minutes', displayValue: '', value: 0 },
  { displayName: 'Offensive rating', value: 101 },
  { displayName: 'Defensive rating', value: 101 },
  { displayName: 'Turnovers', value: {} },
  { displayName: 'Turnovers', value: null },
  { displayName: 'Completion percentage', value: 0.5 },
  { displayName: 'Share', displayValue: '0.5%', value: 0.005, sampleSize: 200 },
  { displayName: 'Value', value: 0, name: 'stat-1' },
  { displayName: 'Value', value: 0, name: 'stat-2' },
]}]);
assert.deepEqual(stats.map(row => row.value), ['0', '0', '101', '101', '0.5', '0.5%', '0', '0']);
assert.equal(stats[5].numericValue, 0.005);
assert.equal(stats[5].sampleSize, 200);
assert.equal(stats[4].unit, undefined);
assert.equal(uniqueSportsStats([...stats, ...stats]).length, 8);
assert.equal(sportsInstant('2026-02-30T12:00:00Z'), undefined);
assert.equal(sportsInstant('2026-02-28T12:00:00'), undefined);
assert.equal(sportsInstant('2026-02-28'), undefined);
assert.equal(calendarDay('2024-02-29'), true);
const at = Date.parse('2026-12-05T00:00:00Z');
const fixture = (id: string, when: number, state = 'post', name = state) => ({
  id, date: new Date(when).toISOString(), season: { year: 2026 },
  competitions: [{ status: { type: { state, name } }, competitors: [
    { team: { id: '1', displayName: 'Home' }, score: 0 },
    { team: { id: '2', displayName: 'Away' }, score: 1, winner: true },
  ] }],
});
assert.equal(normalizeTeamScheduleEvent(fixture('7', at), '3'), null);
assert.equal(normalizeTeamScheduleEvent(fixture('', at), '1'), null);
const unscheduled=fixture('7',at,'pre');
Object.assign(unscheduled.competitions[0],{timeValid:false});
assert.equal(normalizeTeamScheduleEvent(unscheduled,'1')?.date,'2026-12-05');
assert.equal(normalizeTeamScheduleEvent({...unscheduled,date:'2026-02-31'},'1')?.date,'');
const events = [
  fixture('2', at - 500), fixture('1', at - 1000),
  fixture('3', at - 10, 'pre'), fixture('4', at + 10, 'pre', 'STATUS_CANCELED'),
  fixture('6', at + 9000, 'pre'), fixture('5', at + 6000, 'pre'),
];
const repeated = teamSeasonSchedule({ events: [events[0], structuredClone(events[0])] }, '1', undefined, at);
assert.equal(repeated.schedule.length, 1);
assert.equal(repeated.scheduleOmitted, 0, 'identical duplicates do not imply incomplete coverage');
const correction = structuredClone(events[0]);
correction.competitions[0].competitors[0].score = 2;
const conflicting = teamSeasonSchedule({ events: [events[0], correction, events[0], events[1]] }, '1', undefined, at);
assert.deepEqual(conflicting.schedule.map(row => row.id), ['1'], 'all versions of a conflicting fixture are withheld');
assert.ok(conflicting.errors.includes('schedule:conflicting-duplicates'));
assert.ok(conflicting.errors.includes('schedule:partial'));
assert.equal(conflicting.scheduleOmitted, 1);
const { schedule } = teamSeasonSchedule({ events }, '1', undefined, at);
const { playedGames, upcomingGames } = scheduleWindow(schedule, at);
assert.deepEqual(playedGames.map(row => row.id), ['2', '1']);
assert.deepEqual(upcomingGames.map(row => row.id), ['5', '6']);
assert.equal(scheduleWindow(playedGames, at).upcomingGames.length, 0);
assert.equal(scheduleWindow([{ ...upcomingGames[0], statusDetail: 'Time TBD' }], at).upcomingGames.length, 0);
const mismatch = teamSeasonSchedule({ events }, '1', 2025, at);
assert.equal(mismatch.seasonYear, 2026);
assert.equal(mismatch.schedule.length, 0);
assert.ok(mismatch.errors.includes('schedule:season-mismatch'));
const unknown=teamSeasonSchedule({events:events.map(row=>({...row,season:undefined}))},'1',2025,at);assert.equal(unknown.schedule.length,0);assert.ok(unknown.errors.includes('schedule:season-unknown'));
const long = teamSeasonSchedule({ events: Array.from({ length: 320 }, (_, i) =>
  fixture(String(i), at + (i - 300) * 1_000, i <= 300 ? 'post' : 'pre')) }, '1', 2026, at);
assert.equal(long.scheduleOmitted, 100);
assert.equal(scheduleWindow(long.schedule, at).upcomingGames[0].id, '301');

const original = globalThis.fetch;
const team = { id: '1', displayName: 'Home' };
let athleteReads = 0, statReads = 0, teamReads = 0;
globalThis.fetch = async input => {
  const url = new URL(String(input));
  const path = url.pathname;
  if (path.includes('/athletes/')) {
    if (path.endsWith('/statistics')) {
      statReads++;
      return Response.json({ categories: [{ name: 'Test', stats: [{ name: 'wins', value: 0 }] }] });
    }
    athleteReads++;
    if (athleteReads === 1) return new Response('', { status: 503 });
    if (athleteReads === 2) return Response.json({ id: '6', displayName: 'Other' });
    return Response.json({ id: '7', displayName: 'Known', team });
  }
  if (path.endsWith('/schedule')) return Response.json({ team, events });
  if (path.endsWith('/statistics')) return Response.json({ team, stats: { categories: [] } });
  if (path.endsWith('/roster')) return Response.json({ team, athletes: [{ id: 8 }, { id: 9, displayName: 'Player' }] });
  if (path.endsWith('/teams/1')) { teamReads++; return Response.json({ team }); }
  throw new Error('Unexpected ' + path);
};
try {
  const league = SPORTS_LEAGUES.NFL;
  for (let i = 0; i < 2; i++) {
    const partial = await getSportsAthleteDetails(league, '7');
    assert.equal(partial?.name, '');
    assert.equal(partial?.availability?.profile, false);
    assert.equal(partial?.stats?.[0].value, '0');
    assert.equal(partial?.statsScope, 'unspecified');
  }
  const current = await getSportsAthleteDetails(league, '7');
  assert.equal(current?.name, 'Known');
  assert.deepEqual(current?.listedTeam, { id: '1', name: 'Home' });
  assert.equal(statReads, 1, 'retry only the failed section');
  const first = await getSportsTeamDetails(league, '1');
  const previous = await getSportsTeamDetails(league, '1', 2025);
  assert.equal(teamReads, 1, 'selecting a different schedule does not reload the team profile');
  assert.equal(first?.checkedAt?.profile, previous?.checkedAt?.profile);
  assert.equal(first?.roster[0].athletes.length, 1);
  assert.equal(previous?.requestedSeason, 2025);
  assert.equal(previous?.seasonYear, 2026);
  assert.equal(previous?.schedule.length, 0);assert.equal(previous?.checkedAt?.schedule,undefined,'wrong-season transport never supplies a canonical schedule receipt');
  const scheduleOnly=await getSportsTeamDetails(league,'1',2025,true);assert.equal(scheduleOnly?.checkedAt?.profile,undefined);assert.equal(scheduleOnly?.roster.length,0);assert.equal(scheduleOnly?.stats.length,0);assert.equal(teamReads,1);
} finally {
  globalThis.fetch = original;
  releaseSportsCache();
}
console.log('Sports observations, identity, partial sections, zeroes and chronology passed.');
