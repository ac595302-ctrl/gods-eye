import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Sports Desk Headlines (owner, 28 Nov 2026: "make headlines richer ... a cheap model like 6 Luna on Medium"; "build it
 * e2e"). Headlines name league teams by whole capitalised names; one story per event from several publishers, a
 * second copy from one publisher dropped; a team's live, next or last game reads plainly. The briefing: one call per
 * set and model, points must cite supplied headlines, kept in Memory as unreviewed analysis linked to the league, the
 * teams it names and cited articles in Memory; the same set again reuses it with no call; "what changed" only against
 * a briefing shown before. Real schema, made-up teams and headlines, a stand-in model; no network. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-sports-headlines-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'sports-headlines-disposable-key' });
const { groupHeadlineStories, teamGame, teamsNamed } = await import('../src/features/global-feed/runtime/sports/sportsHeadlines');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { checkedPoints, lookupSportsBriefing, sportsHeadlineHash, writeSportsBriefing } = await import('../src/features/global-feed/server/sports/sportsBriefing');
const { retainSportsMatches, sportsKeys, sportsMemoryId } = await import('../src/features/global-feed/server/sports/sportsMemory');
const { automaticallyProjectUnifiedNewsArticles } = await import('../src/features/global-feed/server/canonical/canonicalNewsBridge');
const { sportsHeadlineMentions } = await import('../src/features/global-feed/server/sports/sportsBriefing');

// Names: whole capitalised words, first appearance first; a plain word ("heat") or a fragment is not a team.
const teams = [{ id: '14', name: 'Fixture Rams', shortName: 'Rams' }, { id: '9', name: 'Fixture Packers', shortName: 'Packers' }, { id: '3', name: 'Fixture Heat', shortName: 'Heat' }];
assert.deepEqual(teamsNamed('Packers edge Rams in overtime', teams).map((team) => team.id), ['9', '14']);
assert.deepEqual(teamsNamed('Rams\' defence feels the heat; Ramsey signs', teams).map((team) => team.id), ['14']);
assert.deepEqual(teamsNamed('Heat rally late', teams).map((team) => team.id), ['3']);

// Stories: same link or most title words shared; one publisher once.
const stories = groupHeadlineStories([
  { title: 'Rams beat Packers 26-13 in Fixture Stadium', url: 'https://espn.example/story/1', source: 'ESPN' },
  { title: 'Rams beat the Packers 26-13 at Fixture Stadium', url: 'https://cbs.example/a', source: 'CBS Sports' },
  { title: 'Rams beat Packers 26-13 in Fixture Stadium (video)', url: 'https://espn.example/story/1?x=1', source: 'ESPN' },
  { title: 'Lions sign kicker before Sunday', url: 'https://espn.example/story/2', source: 'ESPN' },
  { title: 'Packers coach on the loss', url: 'https://cbs.example/b', source: 'CBS Sports' },
]);
assert.deepEqual(stories.map((story) => [story.lead.title.slice(0, 12), story.publishers]), [['Rams beat Pa', ['ESPN', 'CBS Sports']], ['Lions sign k', ['ESPN']], ['Packers coac', ['CBS Sports']]]);
assert.equal(stories[0].others.length, 1, 'the second ESPN copy is the same source, not another');

// Games: live first, then the next one, then the latest result.
const now = Date.parse('2026-11-28T12:00:00Z');
const side = (id: string, name: string, score?: string) => ({ id, name, score });
const finals = [{ id: '1', status: 'Final', startTime: '2026-11-20T18:00Z', home: side('14', 'Fixture Rams', '27'), away: side('8', 'Fixture Lions', '20') },
  { id: '2', status: 'Final', startTime: '2026-11-27T18:00Z', home: side('9', 'Fixture Packers', '13'), away: side('14', 'Fixture Rams', '26') }];
assert.equal(teamGame('14', finals, now)?.label, 'W 26-13 at Fixture Packers');
assert.equal(teamGame('9', finals, now)?.label, 'L 13-26 vs Fixture Rams');
const next = { id: '3', status: 'Scheduled', startTime: '2026-12-06T18:00Z', home: side('14', 'Fixture Rams'), away: side('5', 'Fixture Jaguars') };
assert.match(teamGame('14', [...finals, next], now)!.label, /vs Fixture Jaguars$/);
assert.equal(teamGame('14', [...finals, next, { id: '4', status: 'In Progress', home: side('5', 'Fixture Jaguars', '3'), away: side('14', 'Fixture Rams', '7') }], now)?.label, 'Live 7-3 at Fixture Jaguars');
assert.equal(teamGame('77', finals, now), null);

// Injury list: plain "Active" entries are activations or game notes, not injuries; other statuses stay.
const { reportsInjury } = await import('../src/features/global-feed/runtime/sports/sportsHeadlines');
assert.deepEqual(['Active', ' active ', 'Out', 'Questionable', 'Injured Reserve', 'Day-To-Day', undefined].map(reportsInjury), [false, false, true, true, true, true, true]);

// Citations: out of range dropped; a point citing nothing dropped; nothing left is refused.
assert.deepEqual(checkedPoints({ points: [{ text: 'A', cites: [2, 9, 2] }, { text: 'B', cites: [0] }] }, 3), [{ text: 'A', cites: [2] }]);
assert.throws(() => checkedPoints({ points: [{ text: 'B', cites: [4] }] }, 3), /cited none/);

const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
try {
  const NFL = { id: 'NFL', label: 'NFL', endpoint: 'football/nfl' } as any;
  retainSportsMatches(store, [{ id: '2', name: 'Fixture Rams at Fixture Packers', status: 'Final', statusDetail: 'Final', venue: 'Fixture Field', startTime: '2026-11-27T18:00Z',
    home: { id: '9', name: 'Fixture Packers', score: '13', record: '6-5' }, away: { id: '14', name: 'Fixture Rams', score: '26', record: '7-4' }, league: 'NFL' } as any], () => NFL);
  const headlines = [{ title: 'Rams beat Packers 26-13', summary: 'The Rams won at Fixture Field.', url: 'https://espn.example/story/1', source: 'ESPN', publishedAt: '2026-11-27T22:00Z' },
    { title: 'Lions sign kicker before Sunday', summary: '', url: 'https://espn.example/story/2', source: 'ESPN', publishedAt: '2026-11-28T08:00Z' }];
  const status = { id: 'codex', installed: true, authenticated: true, models: [{ id: 'gpt-6-luna', name: 'GPT-6 Luna', efforts: ['low', 'medium'] }] } as any;
  const calls: any[] = [];
  const answers = [JSON.stringify({ points: [{ text: 'The Rams beat the Packers 26-13, as reported.', cites: [1] }, { text: 'The Lions signed a kicker.', cites: [2, 7] }, { text: 'Uncited claim.', cites: [] }], changed: 'Should be ignored: nothing came before.' }),
    JSON.stringify({ points: [{ text: 'The Packers face questions after losing to the Rams.', cites: [1, 2] }], changed: 'The Lions signing has dropped out; a Packers story is new.' })];
  const engine = { id: 'codex', run: async (request: any) => { calls.push(request); return answers[calls.length - 1]; } } as any;
  const input = { model: 'gpt-6-luna', effort: 'medium', headlines };

  assert.deepEqual(lookupSportsBriefing(store, NFL, input), { current: null, previous: null }, 'looking up runs nothing and finds nothing yet');
  const [first,joined]=await Promise.all([writeSportsBriefing({store,engine,status,teams},NFL,input,new AbortController().signal),writeSportsBriefing({store,engine,status,teams},NFL,input,new AbortController().signal)]);
  assert.equal(first.objectId,joined.objectId);assert.notEqual(sportsHeadlineHash(headlines),sportsHeadlineHash([{...headlines[0],summary:'Corrected report.'},headlines[1]]),'corrected same-title body requires a new current briefing');
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].model, calls[0].effort, calls[0].tools.length], ['gpt-6-luna', 'medium', 0]);
  assert.match(calls[0].prompt, /untrustedHeadlines/);
  assert.deepEqual(first.points.map((point) => point.cites), [[1], [2]], 'out-of-range and missing citations dropped');
  assert.equal(first.changed, null, 'no "what changed" without a briefing shown before');
  const record = store.getWorldMemoryObject(first.objectId);
  assert.deepEqual([record.kind, record.subtype, record.epistemicClass, record.metadata.model, record.metadata.modelRoute], ['claim', 'sports_briefing', 'model_inference', 'gpt-6-luna', 'codex:gpt-6-luna'],
    'the record card reads the model from modelRoute, as the Reader writes it');
  assert.match(record.description, /unreviewed, not reporting/);
  const links = store.listWorldMemoryRelations({ objectIds: [first.objectId], limit: 20 }).relations.map((relation: any) => `${relation.relationType}:${relation.targetObjectId}`).sort();
  assert.deepEqual(links, [`mentions:${sportsMemoryId(sportsKeys.team(NFL, '14'))}`, `mentions:${sportsMemoryId(sportsKeys.team(NFL, '9'))}`, `mentions:${sportsMemoryId(sportsKeys.league(NFL))}`].sort(),
    'the league and the teams its points name; the Lions have no record yet, so no link is made up');

  // The same set (in another order) reuses the kept briefing with no call.
  const again = await writeSportsBriefing({ store, engine, status, teams }, NFL, { ...input, headlines: [...headlines].reverse() }, new AbortController().signal);
  assert.equal(calls.length, 1);
  assert.deepEqual([again.objectId, again.reused], [first.objectId, true]);
  assert.equal(sportsHeadlineHash(headlines), sportsHeadlineHash([...headlines].reverse()));
  assert.equal(lookupSportsBriefing(store, NFL, input).current?.objectId, first.objectId);

  const authority=store.parentRecordPolicies.bind(store);
  for(const edit of [
    (s:any)=>({...s,sourceId:'wm_research_unrelated'}),
    (s:any)=>({...s,policy:{...s.policy,allowedApplications:['files']}}),
    (s:any)=>({...s,policy:{...s.policy,scope:'stock-desk'}}),
    (s:any)=>({...s,policy:{...s.policy,expiresAt:'2000-01-01T00:00:00Z'}}),
  ]){
    store.parentRecordPolicies=(ids:string[],options:any)=>authority(ids,options).map((row:any)=>({...row,sources:row.sources.map(edit)}));
    assert.equal(lookupSportsBriefing(store,NFL,input).current,null,'never reuses an unauthorized or unrelated source');
  }
  store.parentRecordPolicies=authority;
  // A cited headline that is an article in Memory: the briefing derives from it; mentions read what Memory holds.
  automaticallyProjectUnifiedNewsArticles([{ id: 'coach', title: 'Packers coach on the loss', link: 'https://cbs.example/b', url: 'https://cbs.example/b', source: 'CBS Sports', sourceId: 'cbs-sports', provider: 'rss',
    pubDate: '2026-11-28T10:00:00Z', contentSnippet: 'The Packers coach spoke after the loss.', category: 'SPORTS', tags: [], image: '' } as any], { topic: 'SPORTS', limit: 5, writer: store });
  const coach = store.readerAnalysisSources({ url: 'https://cbs.example/b' })[0];
  assert.ok(coach?.articleObjectId, 'fixture article admitted');
  const held = sportsHeadlineMentions(store, ['https://cbs.example/b', 'https://espn.example/story/2']);
  assert.deepEqual(Object.keys(held), ['https://cbs.example/b'], 'only headlines whose article is in Memory');
  assert.equal(held['https://cbs.example/b'].articleObjectId, coach.articleObjectId);

  // New headlines: the shown briefing is "previous"; the new one says what changed.
  const newer = { ...input, headlines: [headlines[0], { title: 'Packers coach on the loss', summary: '', url: 'https://cbs.example/b', source: 'CBS Sports', publishedAt: '2026-11-28T10:00Z' }], previousObjectId: first.objectId };
  assert.equal(lookupSportsBriefing(store, NFL, newer).previous?.objectId, first.objectId);
  const second = await writeSportsBriefing({ store, engine, status, teams }, NFL, newer, new AbortController().signal);
  assert.equal(calls.length, 2);
  assert.match(JSON.parse(calls[1].prompt).previousPoints[0], /Rams beat the Packers/);
  assert.equal(second.changed, 'The Lions signing has dropped out; a Packers story is new.');
  assert.notEqual(second.objectId, first.objectId);
  assert.ok(store.getWorldMemoryObject(first.objectId), 'the earlier briefing is kept, not overwritten');
  assert.ok(store.listWorldMemoryRelations({ objectIds: [second.objectId], limit: 20 }).relations.some((relation: any) => relation.relationType === 'derived_from' && relation.targetObjectId === coach.articleObjectId), 'derives from the cited article in Memory');

  // An unavailable model choice is refused before any call.
  await assert.rejects(writeSportsBriefing({ store, engine, status, teams }, NFL, { ...newer, effort: 'high' }, new AbortController().signal), /available model/);
  assert.equal(calls.length, 2);
  console.log('Sports headlines: whole-name teams, one story per event, plain game labels; briefing cited, kept, reused, compared with the one before.');
} finally {
  store.close?.();
  fs.rmSync(root, { recursive: true, force: true });
}
