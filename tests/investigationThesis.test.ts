import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A thesis keeps dated views. A view cites only what was public by its date; calculations read only the values known by
// then; the replay shows exactly what each stage knew and what changed. Expected numbers are worked out by hand from the
// public table, not from the code under test.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-thesis-')); process.env.GODS_EYE_DATA_DIR = folder;
const { getIntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');
const { InvestigationRecords } = await import('../src/features/investigations/server/investigationRecords');
const { LNG_OUTAGE_SAMPLE } = await import('../src/features/investigations/shared/thesisSamples');
const { compareViews, computeCalc, itemsKnownBy, pointsKnownBy, sinceLastVisit, thesisBrief, thesisLeaks, thesisResearchContext, thesisTimeline } = await import('../src/shared/investigationThesis');

const store = getIntelRuntimeStore(), db = getWorkspaceDb();
const pub = (kept: { item: { kind: string } }) => (kept.item as { publishedAt?: string }).publishedAt;
let clock = 0; const now = () => new Date(Date.parse('2026-12-01T12:00:00Z') + clock++ * 1000).toISOString();
const records = new InvestigationRecords(store, db, now);

// The sample opens once, with its sources, its data series and three views, none of which cites anything later.
const sample = records.openSample(LNG_OUTAGE_SAMPLE.id);
assert.equal(records.openSample(LNG_OUTAGE_SAMPLE.id).id, sample.id, 'opening the sample again returns the same investigation');
assert.equal(sample.count, 5); assert.equal(sample.views, 3); assert.equal(sample.latestViewAt, '2022-07-19T23:59:00Z');
const thesis = sample.thesis!, timeline = thesisTimeline(thesis);
assert.deepEqual(timeline.map(view => view.asOf), ['2022-06-09T23:59:00Z', '2022-06-14T14:00:00Z', '2022-07-19T23:59:00Z']);
assert.ok(timeline.every(view => view.author === 'sample'));
for (const view of timeline) assert.deepEqual(thesisLeaks(view, sample.items, thesis.measures), [], 'no stage cites a later source');

// What each stage knew. A date without a time counts from the end of that day.
const titles = (asOf: string) => itemsKnownBy(sample.items, asOf);
assert.deepEqual(titles(timeline[0].asOf).known.map(kept => kept.item.title), ['EIA Natural Gas Weekly Update, week ending June 8, 2022']);
assert.equal(titles(timeline[0].asOf).later.length, 4);
assert.equal(titles(timeline[1].asOf).known.length, 2, 'the operator update at 13:28 UTC is known at 14:00 UTC');
assert.equal(titles('2022-06-14T13:00:00Z').known.length, 1, 'and not half an hour before it');
assert.deepEqual(titles(timeline[2].asOf).later.map(pub), ['2022-07-25'], 'the July 25 note is later than the last view');

// A day's price counts from the next day.
const hub = thesis.measures[0];
assert.equal(pointsKnownBy(hub, timeline[0].asOf).at(-1)![0], '2022-06-08');
assert.equal(pointsKnownBy(hub, timeline[1].asOf).at(-1)![0], '2022-06-13', 'the June 14 drop is not known on the morning of June 14');
assert.equal(pointsKnownBy(hub, timeline[2].asOf).at(-1)![0], '2022-07-18');
// 9.28 → 9.43 is +1.6%; 9.28 → 9.00 is −3.0%; 9.28 → 7.65 is −17.6%; the low after the fire is 5.65 on July 6.
const change = (asOf: string) => computeCalc({ measure: 'henry-hub', op: 'change', from: '2022-06-07' }, thesis.measures, asOf);
assert.deepEqual(timeline.map(view => { const result = change(view.asOf); return result.ok ? Number(result.value.toFixed(1)) : NaN; }), [1.6, -3, -17.6]);
const low = computeCalc({ measure: 'henry-hub', op: 'low', from: '2022-06-07' }, thesis.measures, timeline[2].asOf);
assert.ok(low.ok && low.value === 5.65 && low.to[0] === '2022-07-06');
assert.match(change(timeline[2].asOf).text, /\$9\.28\/MMBtu on Jun 7, 2022 to \$7\.65\/MMBtu on Jul 18, 2022 \(−17\.6%\)/);
assert.equal(computeCalc({ measure: 'henry-hub', op: 'change', from: '2022-06-07' }, thesis.measures, '2022-06-08T12:00:00Z').ok, false, 'one value is not a change');
assert.equal(computeCalc({ measure: 'missing', op: 'last' }, thesis.measures, timeline[2].asOf).ok, false);

// What changed, stage by stage: claims by id, exposures by subject, and the sources that became public in between.
const first = compareViews(timeline[0], timeline[1], sample.items);
assert.deepEqual(first.added.map(claim => claim.id), ['cause', 'damage-scope', 'capacity-question']);
assert.deepEqual(first.dropped.map(claim => claim.id), ['cause-question']);
assert.deepEqual(first.revised.map(item => item.after.id), ['duration', 'spot-timing', 'bearish', 'restart']);
assert.deepEqual(first.revised[0].before.sourcing, 'reported'); assert.equal(first.revised[0].after.sourcing, 'original', 'the original source replaced the report of it');
assert.deepEqual(first.exposures.map(item => [item.subject, item.before?.materiality, item.after?.materiality]), [['Henry Hub spot price', 'medium', 'high'], ['LNG cargo supply to importers', 'medium', 'high']]);
assert.deepEqual(first.evidence.map(pub), ['2022-06-14T13:28:00Z']);
assert.match(first.because!, /90 days/);
const second = compareViews(timeline[1], timeline[2], sample.items);
assert.deepEqual(second.added.map(claim => claim.id), ['capacity', 'june-exports', 'forecast', 'storage', 'spot-low', 'summer-demand', 'storage-question']);
assert.deepEqual(second.dropped.map(claim => claim.id), ['spot-timing', 'capacity-question']);
assert.deepEqual(second.revised.map(item => item.after.id), ['bearish']);
assert.deepEqual(second.evidence.map(pub), ['2022-06-16', '2022-07-19']);
assert.deepEqual(second.exposures.map(item => [item.subject, item.before?.effect, item.after?.effect]), [['U.S. natural gas storage', undefined, 'raises']]);

// Returning later: a first visit shows nothing as new; a later one lists what was added; a source after the latest view is
// called out until a view reflects it.
const seen = sinceLastVisit(sample.items, thesis, undefined);
assert.equal(seen.first, true); assert.deepEqual(seen.unreflected.map(pub), ['2022-07-25']);
const back = sinceLastVisit(sample.items, thesis, '2026-11-01T00:00:00Z');
assert.equal(back.views.length, 3); assert.equal(back.added.length, 5);
assert.equal(sinceLastVisit(sample.items, thesis, '2027-01-01T00:00:00Z').views.length, 0);

// The brief for a stage holds only that stage's sources, numbered, and says what it left out.
const brief = thesisBrief({ name: sample.name, brief: sample.brief, items: sample.items, thesis, viewId: timeline[1].id });
assert.match(brief, /## What changed since/); assert.match(brief, /Because: The operator moved the restart/);
assert.match(brief, /Preliminary cause[^\n]*\[2\]/); assert.match(brief, /3 later sources are left out/);
assert.doesNotMatch(brief, /17%/, 'the June 16 capacity share is not in the June 14 brief');
assert.match(brief, /−3\.0%/);
// Research from a view opens Intel Search with that view and its date; its research tools then stop at that day.
const research = thesisResearchContext({ name: sample.name, brief: sample.brief, items: sample.items, thesis, viewId: timeline[1].id });
assert.equal(research.asOf, timeline[1].asOf, 'the view date travels as the research date');
assert.match(research.question, /as of Jun 14, 2022/);
const researchText = 'context' in research && research.context ? research.context.text : (research as { prompt?: string }).prompt || '';
assert.match(researchText, /Preliminary cause[^\n]*\[2\]/, 'the view and its numbered sources are the draft context');
assert.doesNotMatch(researchText, /17%/, 'nothing known only later is in the context');

// Writing a view: a later source is refused, so is an uncollected one and a date in the future; a proper view is kept.
const operator = sample.items.find(kept => pub(kept) === '2022-06-14T13:28:00Z')!.key;
assert.throws(() => records.addView(sample.id, { asOf: '2022-06-10T00:00:00Z', view: 'Early view.', claims: [{ id: 'cause', kind: 'fact', text: 'Transfer line rupture.', sources: [operator] }] }), /not public by this view's date/);
assert.throws(() => records.addView(sample.id, { asOf: '2022-06-20T00:00:00Z', view: 'View.', claims: [{ id: 'x', kind: 'fact', text: 'Something.', sources: ['story:https://example.org/not-here'] }] }), /not collected/);
assert.throws(() => records.addView(sample.id, { asOf: '2099-01-01T00:00:00Z', view: 'View.' }), /future/);
assert.throws(() => records.addView(sample.id, { asOf: '2022-06-20T00:00:00Z', view: 'View.', claims: [{ id: 'f', kind: 'fact', text: 'No source.' }] }), /cites at least one/);
assert.throws(() => records.addView(sample.id, { asOf: '2022-06-20T00:00:00Z', view: 'View.', claims: [{ id: 'c', kind: 'calculation', text: 'Too early.', calc: { measure: 'henry-hub', op: 'change', from: '2022-07-01' } }] }), /starts after/);
const added = records.addView(sample.id, { asOf: '2022-07-26T12:00:00Z', view: 'Partial restart now expected in early October, later than about 90 days.', because: 'EIA reported an early October partial restart.', claims: [{ id: 'duration', kind: 'fact', text: 'Partial liquefaction expected to resume in early October 2022.', sources: [titles('2023-01-01T00:00:00Z').known.at(-1)!.key] }] });
assert.equal(added.views, 4); assert.equal(sinceLastVisit(added.items, added.thesis, undefined).unreflected.length, 0, 'the new view reflects the July 25 note');

// The thesis is in the investigation's Memory record: a new session reads the same history. Withdrawing keeps it, marked.
const again = new InvestigationRecords(store, db, now).read(sample.id);
assert.equal(thesisTimeline(again.thesis).length, 4);
const latest = thesisTimeline(again.thesis).at(-1)!;
const withdrawn = records.withdrawView(sample.id, latest.id);
assert.equal(withdrawn.views, 3); assert.equal(thesisTimeline(withdrawn.thesis, true).length, 4); assert.ok(thesisTimeline(withdrawn.thesis, true).at(-1)!.withdrawnAt);
assert.throws(() => records.withdrawView(sample.id, latest.id), /not in this thesis/);

// A thesis that no longer reads is never overwritten.
const record = store.getWorldMemoryObject(sample.id)!;
store.upsertWorldMemoryObject({ ...record, metadata: { ...record.metadata, thesis: { contract: 'investigation-thesis/v1', views: 'broken' } } });
assert.equal(records.read(sample.id).thesisUnreadable, true);
assert.throws(() => records.addView(sample.id, { asOf: '2022-07-27T00:00:00Z', view: 'View.' }), /could not be read/);
assert.deepEqual(store.getWorldMemoryObject(sample.id)!.metadata.thesis, { contract: 'investigation-thesis/v1', views: 'broken' });
console.log('investigation thesis: dated views, no later facts, computed calculations, change lists and the sample replay');
