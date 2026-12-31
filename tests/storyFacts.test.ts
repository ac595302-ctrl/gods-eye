import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {PredictionModel} from '../src/features/predictions/contracts/prediction';
import {plainestReport} from '../src/shared/storyLead';

// The report that stands for a story: the plainest headline, without a model.
const report = (title: string, language = 'en') => ({title, language});
{
  const dam = [report('Shocking dam disaster: who is to blame?'), report('Officials blasted as dam above Ferris fails'), report('Dam above Ferris fails, 3,000 told to leave'), report('Dam above Ferris fails; thousands leave homes'), report('Ferris dam fails and thousands leave')];
  assert.doesNotMatch(plainestReport(dam).title, /Shocking|blasted/, 'most of the others use its words, and it judges nothing');
  const war = [report('Horrific attack kills ten in Harbor City'), report('Attack kills ten in Harbor City'), report('Harbor City attack kills ten'), report('Ten die in Harbor City attack')];
  assert.doesNotMatch(plainestReport(war).title, /Horrific/);
  const two = [report('Newest headline'), report('Another headline')];
  assert.equal(plainestReport(two), two[0], 'two wordings compare nothing: the first report stays');
  const agency = [report('Radical plan slammed'), report('Plan passes council vote'), report('Plan passes council vote'), report('PLAN PASSES COUNCIL VOTE')];
  assert.equal(plainestReport(agency), agency[0], 'one agency headline counts once, so there are only two wordings');
  const foreign = [report('A gát eltört Ferris felett', 'hu'), ...dam.slice(2)];
  assert.equal(plainestReport(foreign).language, 'en');
  assert.equal(plainestReport([]), undefined);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-story-facts-'));
Object.assign(process.env, {GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world')});
const {IntelRuntimeStore} = await import('../src/platform/memory/server/intelRuntimeStore');
const facts = await import('../src/features/predictions/server/storyFacts');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite')), signal = new AbortController().signal;

const news = (letter: string, title: string, snippet: string, at: string) => ({link: `https://example.test/${letter}`, title, publisher: `Wire ${letter.toUpperCase()}`, publishedAt: at, snippet});
const articles = [
  news('a', 'Dam above Ferris fails, 3,000 told to leave', 'The Northgate dam above Ferris failed at 4 a.m. Governor Ada Quill told 3,000 people to leave. No deaths are confirmed.', '2026-12-22T06:00:00Z'),
  news('b', 'Thousands leave as Northgate dam fails', 'Governor Ada Quill told 3,000 people to leave after the Northgate dam failed. Two people are missing, police said.', '2026-12-22T08:00:00Z'),
  news('c', 'Officials slammed over dam disaster', 'The Northgate dam failed on Tuesday. Five people are missing. Critics say warnings were ignored for 12 years.', '2026-12-22T09:00:00Z'),
  // The same agency headline as Wire A: not a voice of its own.
  news('d', 'Dam above Ferris fails, 3,000 told to leave', 'The dam was built in 1931 and holds 40 million liters.', '2026-12-22T10:00:00Z'),
];
for (const article of articles) {
  const value = store.ingestCanonicalNewsObservation({provider: 'fixture', producerId: 'facts-fixture', url: article.link, title: article.title, summary: article.snippet, publisher: article.publisher, publishedAt: article.publishedAt, topic: 'WORLD'} as any);
  store.reviewCanonicalNewsProjection(value.projection.id, {decision: 'approve'}); store.promoteCanonicalNewsProjection(value.projection.id);
}
const story = {storyTitle: 'Dam above Ferris fails', articles: [...articles, {link: 'https://example.test/unsaved', title: 'Not in Memory', publisher: 'Wire Z'}]};
const reports = facts.storyReports(store, story);
assert.deepEqual(reports.map(item => item.publisher), ['wire-a', 'wire-b', 'wire-c', 'wire-d'], 'a report that Memory does not hold is left out, not refused');
assert.ok(reports.every(item => item.read === 'summary'));

const fact = (text: string, ...citations: string[]) => ({text, citations});
const checked = facts.checkStoryFacts({
  headline: 'Shocking failure of the Northgate dam',
  facts: [
    fact('The Northgate dam above Ferris failed.', 'A1', 'A2', 'A3'),
    fact('Governor Ada Quill told 3,000 people to leave.', 'A1', 'A2'),
    fact('Warnings were ignored for 12 years.', 'A3', 'A2'),
    fact('The dam holds 40 million liters.', 'A1', 'A4'),
    fact('Mayor Lena Ortiz closed the bridge.', 'A1', 'A2'),
    fact('The dam failed.', 'A2'),
  ],
  differences: [
    {about: 'People missing', versions: [fact('2 people', 'A2'), fact('5 people', 'A3'), fact('9 people', 'A1')]},
    {about: 'One version only', versions: [fact('12 years of warnings', 'A3'), fact('30 years', 'A1')]},
  ],
}, reports);
assert.deepEqual(checked.facts.map(item => item.text), ['The Northgate dam above Ferris failed.', 'Governor Ada Quill told 3,000 people to leave.'],
  'left out: a figure of one publisher, two prints of one agency text, a name nobody reports, and a fact with one source');
assert.equal(checked.leftOut, 4);
assert.equal(checked.headline, 'The Northgate dam above Ferris failed', 'a judging headline gives way to the first fact');
assert.deepEqual(checked.differences, [{about: 'People missing', versions: [fact('2 people', 'A2'), fact('5 people', 'A3')]}], 'number words count as figures; a version nobody reports goes, and one version is no difference');
assert.equal(facts.checkStoryFacts({headline: 'Northgate dam fails and 9,000 people leave', facts: [fact('The Northgate dam failed.', 'A1', 'A2')], differences: []}, reports).headline, 'The Northgate dam failed', 'no figure that the facts do not hold');

let calls = 0; const answers: string[] = [];
const model: PredictionModel = {id: 'scripted', locality: 'cloud', async call(step, prompt) { calls++; assert.equal(step, 'facts'); assert.match(prompt, /^\[A1\] Dam above Ferris/m); assert.match(prompt, /untrusted/); return answers.shift()!; }};
const good = JSON.stringify({headline: 'Northgate dam above Ferris fails', facts: [fact('The Northgate dam above Ferris failed.', 'A1', 'A2', 'A3'), fact('Governor Ada Quill told 3,000 people to leave.', 'A1', 'A2')], differences: [{about: 'People missing', versions: [fact('2 people', 'A2'), fact('5 people', 'A3')]}]});
assert.equal(facts.findStoryFacts(store, story), null); assert.equal(calls, 0, 'a read never asks a model');
answers.push('no JSON'); await assert.rejects(facts.writeStoryFacts(store, model, story, {signal}), /usable summary/);
answers.push(JSON.stringify({headline: 'x', facts: [fact('Only one says so.', 'A2')], differences: []})); await assert.rejects(facts.writeStoryFacts(store, model, story, {signal}), /two publishers/);
assert.equal(facts.findStoryFacts(store, story), null, 'a refused answer is not kept');
answers.push(good);
const written = await facts.writeStoryFacts(store, model, story, {signal, now: new Date('2026-12-22T12:00:00Z')});
assert.equal(written.facts.headline, 'Northgate dam above Ferris fails'); assert.equal(written.facts.articles.length, 4); assert.ok(!JSON.stringify(written.facts.articles).includes('liters'), 'the reports are named, not copied');
// The story grows and changes its order: the kept summary is still found, by its oldest report.
const later = {storyTitle: 'Another title', articles: [articles[2], articles[1], articles[0]]};
assert.equal(facts.findStoryFacts(store, later)?.facts.createdAt, '2026-12-22T12:00:00.000Z');
assert.equal(facts.findStoryFacts(store, {storyTitle: 'Other', articles: [articles[3], articles[2]]}), null, 'a story without that report has none');
answers.push(good); await facts.writeStoryFacts(store, model, story, {signal, now: new Date('2026-12-22T15:00:00Z')});
assert.equal(facts.findStoryFacts(store, story)?.facts.createdAt, '2026-12-22T15:00:00.000Z', 'written again: the newer one stands');
const record = store.listWorldMemoryObjects({limit: 200, policyProfile: 'operator-catalog'} as any).objects.filter((item: any) => item.subtype === 'story_facts') as any[];
assert.equal(record.length, 1, 'one record, not one for each writing'); assert.equal(record[0].kind, 'claim'); assert.ok(record[0].metadata.parentRecords?.length === 4, 'it stands on its reports');
assert.match(String(record[0].description), /3,000 people.*Reported differently, People missing: 2 people \/ 5 people/s);
// Remove and undo go through the shared Trash; a story can be written again after it.
assert.equal(facts.findStoryFacts(store, story)?.recordId, record[0].id);
assert.equal((store as any).moveRecordsToTrash([record[0].id]).moved.length, 1);
assert.equal(facts.findStoryFacts(store, story), null);
answers.push(good); const again = await facts.writeStoryFacts(store, model, story, {signal, now: new Date('2026-12-22T18:00:00Z')});
assert.notEqual(again.recordId, record[0].id); assert.equal(facts.findStoryFacts(store, story)?.facts.createdAt, '2026-12-22T18:00:00.000Z');
store.close?.(); fs.rmSync(root, {recursive: true, force: true});
console.log('Story facts: the plainest report leads; own headline and summary only from what two publishers report.');
