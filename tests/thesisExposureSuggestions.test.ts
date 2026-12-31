import assert from 'node:assert/strict';
import { exposureFromSuggestion, exposureSuggestions, issuerReadTargets, linkedReadTargets, ISSUER_LINKS_PER_SYMBOL, ISSUER_READ_LIMIT, LINKED_READ_LIMIT, SUGGESTION_LIMIT, type IssuerRead } from '../src/features/investigations/shared/exposureSuggestions';
import { thesisExposureSchema } from '../src/shared/investigationThesis';
import type { KeptInvestigationItem } from '../src/shared/investigationRecord';

const kept = (key: string, item: KeptInvestigationItem['item']): KeptInvestigationItem => ({ key, item, addedAt: '2026-12-01T00:00:00Z' });
const items = [
  kept('market:XOM', { kind: 'market', title: 'Exxon Mobil', symbol: 'XOM', from: 'stock-desk' }),
  kept('record:org1', { kind: 'record', title: 'Port Authority', objectId: 'org1', recordType: 'organization', from: 'memory' }),
  kept('record:person1', { kind: 'record', title: 'A Person', objectId: 'person1', recordType: 'person', from: 'memory' }),
  kept('story:a', { kind: 'story', title: 'Refinery outage cuts output', url: 'https://example.test/a', objectId: 'art1', from: 'global-feed' }),
  kept('record:src', { kind: 'record', title: 'Shipping report', objectId: 'src1', recordType: 'source', from: 'memory' }),
];

// Linked reads: records and stories that name a record, newest first, never an organization already collected.
assert.deepEqual(linkedReadTargets(items).map(target => target.objectId), ['src1', 'art1', 'person1']);
assert.equal(linkedReadTargets(Array.from({ length: 10 }, (_, index) => kept('r' + index, { kind: 'record', title: 'R' + index, objectId: 'r' + index, from: 'memory' }))).length, LINKED_READ_LIMIT);

// An item that is no longer available (its record is gone or outside its read policy) is neither read nor suggested.
const gone = [kept('record:gone', { kind: 'record', title: 'Withdrawn report', objectId: 'gone1', from: 'memory' })].map(entry => ({ ...entry, state: 'unavailable' as const }));
const goneOrg = [kept('record:org9', { kind: 'record', title: 'Withdrawn Co', objectId: 'org9', recordType: 'organization', from: 'memory' })].map(entry => ({ ...entry, state: 'unavailable' as const }));
assert.deepEqual(linkedReadTargets(gone), []);
assert.deepEqual(exposureSuggestions(goneOrg, [], []), []);

const reads = [{
  item: { objectId: 'art1', title: 'Refinery outage cuts output' },
  relations: [
    { sourceObjectId: 'art1', targetObjectId: 'org2', relationType: 'mentions' },
    { sourceObjectId: 'place1', targetObjectId: 'art1', relationType: 'located_in', label: 'located in' },
    { sourceObjectId: 'art1', targetObjectId: 'topic1', relationType: 'tagged_with' },
    { sourceObjectId: 'art1', targetObjectId: 'org1', relationType: 'mentions' },
    { sourceObjectId: 'other', targetObjectId: 'org3', relationType: 'mentions' },
  ],
  neighbours: [
    { id: 'org2', kind: 'entity', subtype: 'organization', displayLabel: 'Gulf Refining Co' },
    { id: 'place1', kind: 'location', subtype: 'city', displayLabel: 'Port Arthur' },
    { id: 'topic1', kind: 'entity', subtype: 'topic', displayLabel: 'Energy' },
    { id: 'org1', kind: 'entity', subtype: 'organization', displayLabel: 'Port Authority' },
    { id: 'org3', kind: 'entity', subtype: 'organization', displayLabel: 'Unrelated Co' },
  ],
}];
const list = exposureSuggestions(items, reads, []);
assert.deepEqual(list.map(item => [item.subject, item.type]), [['XOM', 'market'], ['Port Authority', 'organization'], ['Gulf Refining Co', 'organization'], ['Port Arthur', 'place']],
  'collected instruments and organizations, then linked organizations and places; no person, topic or unlinked record; once each');
assert.equal(list[0].basis, 'Collected market instrument: Exxon Mobil');
assert.equal(list[2].basis, 'Recorded link: mentions, in “Refinery outage cuts output”', 'each suggestion names the link it rests on');
assert.equal(list[3].basis, 'Recorded link: located in, in “Refinery outage cuts output”');
// Subjects already in the draft are not suggested again, by record or by name.
assert.deepEqual(exposureSuggestions(items, reads, [{ subject: 'xom', effect: 'raises', reason: 'r' }, { subject: 'Other name', effect: 'lowers', reason: 'r', objectId: 'org2' }]).map(item => item.subject), ['Port Authority', 'Port Arthur']);
// A name too long for an exposure subject is left out, never cut.
const longName = 'N'.repeat(161);
assert.equal(exposureSuggestions([kept('record:x', { kind: 'record', title: longName, objectId: 'x', recordType: 'organization', from: 'memory' })], [], []).length, 0);
assert.ok(exposureSuggestions(Array.from({ length: 20 }, (_, index) => kept('m' + index, { kind: 'market', title: 'S' + index, symbol: 'S' + index, from: 'stock-desk' })), [], []).length === SUGGESTION_LIMIT);
// An added suggestion is a valid exposure that starts as Unclear, keeps its record and states its basis as the reason.
const exposure = exposureFromSuggestion(list[2]);
assert.deepEqual(exposure, { subject: 'Gulf Refining Co', effect: 'unclear', reason: 'Recorded link: mentions, in “Refinery outage cuts output”.', objectId: 'org2' });
assert.ok(thesisExposureSchema.safeParse(exposure).success);

// Issuer business links (F-331): a collected instrument's issuer's reported suppliers, customers, competitors and owners.
assert.deepEqual(issuerReadTargets(items), ['XOM']);
assert.deepEqual(issuerReadTargets([...items, kept('market:xom2', { kind: 'market', title: 'Exxon again', symbol: 'xom', from: 'stock-desk' }), kept('market:bad', { kind: 'market', title: 'Bad', symbol: 'not a symbol', from: 'stock-desk' })]), ['XOM'], 'once per symbol; an invalid symbol is not read');
assert.equal(issuerReadTargets(Array.from({ length: 6 }, (_, index) => kept('m' + index, { kind: 'market', title: 'S' + index, symbol: 'S' + index, from: 'stock-desk' }))).length, ISSUER_READ_LIMIT);
assert.deepEqual(issuerReadTargets([{ ...items[0], state: 'unavailable' as const }]), [], 'an unavailable instrument is not read');
const link = (group: string, objectId: string, label: string, subtype = 'organization', reviewed = false) => ({ group, counterpart: { objectId, label, subtype }, statements: [{ reviewed }] });
const issuer: IssuerRead = { symbol: 'XOM', issuer: { objectId: 'iss1', label: 'Exxon Mobil Corp' }, links: [
  link('suppliers', 'sup1', 'Harbor Pipe Works'), link('customers', 'cus1', 'Gulf Refining Co'), link('competitors', 'com1', 'Lone Star Energy', 'organization', true),
  link('people', 'per1', 'Dana Reyes', 'person'), link('other', 'oth1', 'Partner Co'), link('owned_by', 'own1', 'Holding Trust'),
] };
const withIssuer = exposureSuggestions(items, reads, [], [issuer]);
assert.deepEqual(withIssuer.map(item => item.subject), ['XOM', 'Port Authority', 'Gulf Refining Co', 'Port Arthur', 'Harbor Pipe Works', 'Lone Star Energy', 'Holding Trust'],
  'after collected items and recorded links; once per subject (Gulf Refining Co is already linked); no person and no unclassified link');
assert.equal(withIssuer[4].basis, 'Reported supplier to Exxon Mobil Corp (issuer of XOM), not reviewed', 'the basis names the issuer, the symbol and the review state');
assert.equal(withIssuer[5].basis, 'Reported competitor of Exxon Mobil Corp (issuer of XOM)');
assert.equal(withIssuer[6].basis, 'Reported owner of Exxon Mobil Corp (issuer of XOM), not reviewed');
assert.equal(withIssuer[4].type, 'organization');
const many: IssuerRead = { ...issuer, links: Array.from({ length: 9 }, (_, index) => link('suppliers', 's' + index, 'Supplier ' + index)) };
assert.equal(exposureSuggestions([], [], [], [many]).length, ISSUER_LINKS_PER_SYMBOL, 'a few links per symbol, so one issuer cannot fill the list');
assert.deepEqual(exposureSuggestions([], [], [], [{ symbol: 'ZZZ', issuer: null, links: [] }]), [], 'no issuer record: nothing');
assert.ok(thesisExposureSchema.safeParse(exposureFromSuggestion(withIssuer[4])).success);
console.log('Thesis exposure suggestions: collected instruments, organizations and places, plus linked ones and the issuer\'s reported business links, each with the link it rests on; Unclear until the operator chooses.');
