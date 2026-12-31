import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Gap 8 (18 Dec 2026): an investigation's thesis is in its Unified Memory record's description, bounded, so search finds it
// and any reader of the record gets it. The brief the operator wrote reads back unchanged; the thesis stays in the metadata as before.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-thesis-record-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: folder, GODS_EYE_WORLD_MEMORY_DIR: path.join(folder, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { InvestigationRecords, investigationBrief } = await import('../src/features/investigations/server/investigationRecords');
const { LNG_OUTAGE_SAMPLE } = await import('../src/features/investigations/shared/thesisSamples');
const { THESIS_RECORD_CHARS, thesisRecordText, emptyThesis } = await import('../src/shared/investigationThesis');
type Store = InstanceType<typeof IntelRuntimeStore>;

const dbPath = path.join(folder, 'workspace.sqlite');
let store: Store = new IntelRuntimeStore(dbPath);
let clock = 0; const now = () => new Date(Date.parse('2026-12-01T12:00:00Z') + clock++ * 1000).toISOString();
const open = (value: Store) => new InvestigationRecords(value, (value as unknown as { db: ConstructorParameters<typeof InvestigationRecords>[1] }).db, now);
let records = open(store);
const description = (id: string) => store.getWorldMemoryObject(id)!.description || '';
// The Library's search (useLibraryCatalog): words over the operator catalog.
const search = (query: string) => store.listWorldMemoryObjects({ query, collection: 'all', limit: 50, includeRelations: false, includeTotal: false, policyProfile: 'operator-catalog' }).objects;

try {
  // 1. Without a view the description is the brief, as before.
  const harbor = records.create({ name: 'Harbor review', brief: 'Why did the port close?', items: [
    { kind: 'story', title: 'Port closes after crane collapse', url: 'https://www.example.org/port', from: 'global-feed', publishedAt: '2026-11-20T10:00:00Z' },
  ] });
  assert.equal(description(harbor.id), 'Why did the port close?');
  assert.equal(harbor.brief, 'Why did the port close?');

  // 2. A view: its text, claims, exposures, what would change it and next steps reach the description, in plain lines.
  const story = harbor.items[0].key;
  records.addView(harbor.id, {
    asOf: '2026-11-25T09:00:00Z', view: 'The closure is a maintenance failure, not a labour action.',
    claims: [
      { id: 'crane', kind: 'fact', text: 'A gantry crane collapsed onto berth four.', sources: [story] },
      { id: 'cause', kind: 'inference', text: 'Deferred inspection is the likely cause.' },
      { id: 'reopen', kind: 'question', text: 'When will berth four reopen?' },
    ],
    exposures: [{ subject: 'Container rates', effect: 'raises', materiality: 'medium', reason: 'Fewer berths for the same ships.' }],
    changeMind: ['An inspection report that clears the crane.'], next: ['Read the port authority notice.'],
  });
  const text = description(harbor.id);
  assert.ok(text.startsWith('Why did the port close?\n\nThesis as of 2026-11-25 09:00 UTC: The closure is a maintenance failure, not a labour action.'), text);
  for (const line of ['Fact: A gantry crane collapsed onto berth four.', 'Inference: Deferred inspection is the likely cause.', 'Open question: When will berth four reopen?',
    'Exposure: Container rates, raises, medium materiality. Fewer berths for the same ships.', 'Would change this view: An inspection report that clears the crane.', 'Next: Read the port authority notice.'])
    assert.ok(text.split('\n').includes(line), `the description holds the whole line “${line}”`);
  const detail = records.read(harbor.id);
  assert.equal(detail.brief, 'Why did the port close?', 'the brief reads back unchanged');
  assert.equal(records.list().find(item => item.id === harbor.id)?.brief, 'Why did the port close?', 'and in the list');
  assert.equal(detail.thesis?.views.length, 1, 'the thesis itself stays in the metadata');

  // 3. After a restart, search finds the record by words that only its thesis holds, and its text carries the claims.
  store.close(); store = new IntelRuntimeStore(dbPath); records = open(store);
  const record = search('gantry crane berth').find(item => item.id === harbor.id);
  assert.ok(record, 'the investigation is found by words that only its thesis holds');
  assert.match(record!.description || '', /Deferred inspection is the likely cause\./, 'the record text holds the claim');
  assert.equal(records.read(harbor.id).brief, 'Why did the port close?', 'the brief survives the restart');

  // 4. Editing the brief keeps the thesis; clearing it leaves the thesis alone.
  records.update(harbor.id, { brief: 'What closed berth four?' });
  assert.ok(description(harbor.id).startsWith('What closed berth four?\n\nThesis as of 2026-11-25 09:00 UTC'));
  assert.equal(records.read(harbor.id).brief, 'What closed berth four?');
  records.update(harbor.id, { brief: '' });
  assert.ok(description(harbor.id).startsWith('Thesis as of 2026-11-25'));
  assert.equal(records.read(harbor.id).brief, '');
  records.update(harbor.id, { brief: 'Thesis as of today, what closed the port?' });
  assert.equal(records.read(harbor.id).brief, 'Thesis as of today, what closed the port?', 'a brief that starts like the summary still reads back whole');

  // 5. A newer view replaces the summary; withdrawing it brings back the earlier one, and the history is named.
  const second = records.addView(harbor.id, { asOf: '2026-11-28T09:00:00Z', view: 'A labour action now looks more likely.', because: 'The union called a stoppage.' });
  assert.match(description(harbor.id), /Thesis as of 2026-11-28 09:00 UTC: A labour action now looks more likely\.\nWhy the view changed: The union called a stoppage\./);
  assert.match(description(harbor.id), /The investigation keeps 1 earlier view\./);
  assert.doesNotMatch(description(harbor.id), /gantry crane/, 'only the current view is summarised');
  const latest = second.thesis!.views.find(view => view.asOf === '2026-11-28T09:00:00Z')!;
  records.withdrawView(harbor.id, latest.id);
  assert.match(description(harbor.id), /Thesis as of 2026-11-25 09:00 UTC/);
  assert.match(description(harbor.id), /The investigation keeps 1 withdrawn view\./);

  // 6. The sample: its calculations are computed from the values known by the view's date (worked out by hand:
  // 9.28 to 7.65 is −17.6%; the low after the fire is 5.65 on July 6).
  const sample = records.openSample(LNG_OUTAGE_SAMPLE.id);
  const sampleText = description(sample.id);
  assert.ok(sampleText.startsWith(LNG_OUTAGE_SAMPLE.brief + '\n\nThesis as of 2022-07-19 23:59 UTC (sample view): '));
  assert.match(sampleText, /\$9\.28\/MMBtu on Jun 7, 2022 to \$7\.65\/MMBtu on Jul 18, 2022 \(−17\.6%\)/);
  assert.match(sampleText, /\$5\.65\/MMBtu on Jul 6, 2022/);
  assert.match(sampleText, /The investigation keeps 2 earlier views\./);
  assert.equal(records.read(sample.id).brief, LNG_OUTAGE_SAMPLE.brief);

  // 7. Bounds: whole lines up to 6,000 characters; what does not fit is counted and named, never cut.
  const long = (index: number) => `Claim ${index}: ` + 'measured shipping delay '.repeat(48).trim() + '.';
  const big = { ...emptyThesis(), views: [{ id: '00000000-0000-4000-8000-000000000001', recordedAt: '2026-12-01T00:00:00Z', author: 'operator' as const, asOf: '2026-12-01T00:00:00Z',
    view: 'A view.', claims: Array.from({ length: 40 }, (_, index) => ({ id: 'c' + index, kind: 'inference' as const, text: long(index), sources: [] })), exposures: [], changeMind: ['A cleared inspection.'], next: [] }] };
  const bounded = thesisRecordText(big);
  assert.ok(bounded.length <= THESIS_RECORD_CHARS, `${bounded.length} characters`);
  const kept = bounded.split('\n').filter(line => line.startsWith('Inference: '));
  assert.ok(kept.length > 0 && kept.length < 40);
  assert.ok(kept.every((line, index) => line === 'Inference: ' + long(index)), 'kept claims are whole and in order');
  assert.ok(bounded.split('\n').includes('Would change this view: A cleared inspection.'), 'what would change the view is kept first');
  assert.ok(bounded.endsWith(`Left out of this summary to keep it under 6,000 characters: ${40 - kept.length} claims. The investigation keeps them all.`));

  // 8. A record written before this change (the brief alone in its description) reads as before and is summarised on its
  // next save; a description changed elsewhere still gives back the brief before the summary.
  const legacy = store.upsertWorldMemoryObject({ id: 'wmobj_investigation_legacy', canonicalKey: 'investigation:wmobj_investigation_legacy', kind: 'task', subtype: 'investigation', displayLabel: 'Older investigation',
    description: 'An older question.', reviewStatus: 'reviewed', sensitivity: 'internal', confidence: 1,
    metadata: { contract: 'investigation/v1', objectType: 'investigation', sourceApp: 'investigations', originClass: 'operator', status: 'open', items: [], createdAt: '2026-11-01T00:00:00Z', thesis: big } } as never);
  assert.equal(records.read(legacy.id).brief, 'An older question.');
  records.update(legacy.id, { status: 'paused' });
  assert.ok(description(legacy.id).startsWith('An older question.\n\nThesis as of 2026-12-01 00:00 UTC: A view.'));
  assert.equal(records.read(legacy.id).brief, 'An older question.');
  assert.equal(investigationBrief('Edited elsewhere.\n\nThesis as of 2026-12-01 00:00 UTC: A view.', { briefChars: 3 }), 'Edited elsewhere.');
  assert.equal(investigationBrief('Edited elsewhere, no summary.', { briefChars: 40 }), 'Edited elsewhere, no summary.');
  console.log('Investigation theses: bounded, searchable descriptions; briefs read back unchanged; restart, withdrawal, legacy and bound cases pass.');
} finally {
  store.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
