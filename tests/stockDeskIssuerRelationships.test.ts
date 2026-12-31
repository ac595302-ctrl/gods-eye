import assert from 'node:assert/strict';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { readMarketIssuer } from '../src/features/stock-desk/server/market/issuerRoute';
import { businessLinkGroup, readIssuerRelationships } from '../src/features/stock-desk/server/market/issuerRelationships';

// F-331 (7 Dec 2026). SYNTHETIC registrant "Northwind Semiconductor" (NWND) and companies around it.
assert.equal(businessLinkGroup('supplies', false, 'organization', ''), 'suppliers', 'X supplies the issuer: X is a supplier');
assert.equal(businessLinkGroup('supplies', true, 'organization', ''), 'customers', 'the issuer supplies X: X is a customer');
assert.equal(businessLinkGroup('subsidiary_of', true, 'organization', ''), 'owned_by');
assert.equal(businessLinkGroup('member_of', false, 'person', ''), 'people');
assert.equal(businessLinkGroup('linked_to', true, 'organization', 'Northwind competes with Eastgate (as reported; unreviewed)'), 'competitors');
assert.equal(businessLinkGroup('linked_to', true, 'organization', 'Northwind partners with Eastgate'), 'other');

const memory = new IntelRuntimeStore(':memory:'), db = (memory as any).db;
const entity = (label: string, subtype = 'organization', canonicalKey?: string) => memory.upsertWorldMemoryObject({ kind: 'entity', subtype, displayLabel: label, ...(canonicalKey ? { canonicalKey } : {}) } as any);
const issuer = entity('Northwind Semiconductor Inc.', 'organization', 'market-issuer:stock-desk:NWND');
memory.upsertWorldMemoryObject({ kind: 'entity', subtype: 'market_instrument', displayLabel: 'NWND', canonicalKey: 'market-symbol:stock-desk:NWND' });
const at = new Date('2026-12-01T12:00:00Z').toISOString();
db.prepare(`INSERT INTO intel_world_memory_sources(id,title,source_app,source_kind,scope_key,sensitivity,encryption_state,content_hash,metadata_json,created_at,updated_at)
  VALUES('src_wire','Wire copy','article-reader','article','global','internal','none','h1',?,?,?)`).run(JSON.stringify({ articleTitle: 'Northwind signs a wafer deal', url: 'https://wire.example.test/nwnd', publisherDisplayName: 'Synthetic Wire', publishedAt: '2026-11-30' }), at, at);
const relate = (source: string, target: string, relationType: string, description: string, extra: Record<string, unknown> = {}) =>
  memory.upsertWorldMemoryRelation({ sourceObjectId: source, targetObjectId: target, relationType, description, ...extra } as any);

const foundry = entity('Harbor Foundry'), carmaker = entity('Summit Motors'), rival = entity('Eastgate Chips'), parent = entity('Northwind Holdings'), chief = entity('Dana Reyes', 'person');
const topic = entity('semiconductors', 'topic');
relate(foundry.id, issuer.id, 'supplies', 'Harbor Foundry supplies Northwind Semiconductor (as reported; unreviewed)', { originSourceId: 'src_wire', evidence: [{ text: 'Harbor Foundry will make Northwind’s next chips.', field: 'body', start: 10, end: 58 }] });
relate(issuer.id, carmaker.id, 'supplies', 'Northwind Semiconductor supplies Summit Motors (as reported; unreviewed)', { status: 'verified' });
relate(issuer.id, rival.id, 'linked_to', 'Northwind Semiconductor competes with Eastgate Chips (as reported; unreviewed)');
relate(issuer.id, parent.id, 'subsidiary_of', 'Northwind Semiconductor is a subsidiary of Northwind Holdings');
relate(chief.id, issuer.id, 'member_of', 'Dana Reyes is chief executive of Northwind Semiconductor');
relate(issuer.id, topic.id, 'linked_to', 'Topic tag');
const dropped = entity('Old Partner');
relate(issuer.id, dropped.id, 'linked_to', 'Rejected link', { status: 'rejected' });

const link = readMarketIssuer(db, 'NWND');
let view = readIssuerRelationships(db, link);
assert.equal(view.issuer?.objectId, issuer.id);
assert.deepEqual(view.links.map((item) => [item.group, item.counterpart.label]), [
  ['suppliers', 'Harbor Foundry'], ['customers', 'Summit Motors'], ['competitors', 'Eastgate Chips'], ['owned_by', 'Northwind Holdings'], ['people', 'Dana Reyes'],
], 'grouped from the issuer’s side; topics, instruments and rejected links stay out');
const supplier = view.links[0].statements[0];
assert.equal(supplier.quote, 'Harbor Foundry will make Northwind’s next chips.');
assert.deepEqual(supplier.source, { title: 'Northwind signs a wafer deal', url: 'https://wire.example.test/nwnd', publisher: 'Synthetic Wire', publishedAt: '2026-11-30' });
assert.equal(supplier.reviewed, false);
assert.equal(view.links[1].statements[0].reviewed, true, 'a verified relation reads as reviewed');
assert.deepEqual(view.candidates, [], 'no other record has the issuer’s name');

// Reporting extracted onto a separate "Northwind Semiconductor" record is offered, never linked: same name, not verified.
const extracted = entity('Northwind Semiconductor');
assert.deepEqual(readIssuerRelationships(db, link).candidates, [], 'a same-name record without business links is not offered here');
const cloud = entity('Bluecloud Systems');
relate(extracted.id, cloud.id, 'supplies', 'Northwind Semiconductor supplies Bluecloud Systems (as reported; unreviewed)');
entity('Northwind Semiconductor', 'person');
entity('Northwind');
view = readIssuerRelationships(db, link);
assert.deepEqual(view.candidates.map((item) => [item.objectId, item.businessLinks]), [[extracted.id, 1]], 'a company record with the short name; a person of that name and a shorter name are not offered');
assert.ok(!view.links.some((item) => item.counterpart.label === 'Bluecloud Systems'), 'the candidate’s links are not shown as the issuer’s');

// "Not this company" removes the offer for good.
memory.keepWorldMemoryEntitiesSeparate(issuer.id, extracted.id, 'stock_desk_issuer_identity_review');
assert.deepEqual(readIssuerRelationships(db, link).candidates, []);

// "This is the company" uses the existing reversible merge: the reporting then belongs to the issuer.
const other = entity('Northwind Semiconductor Inc.', 'company');
relate(other.id, cloud.id, 'supplies', 'Northwind Semiconductor Inc. supplies Bluecloud Systems (as reported; unreviewed)');
assert.deepEqual(readIssuerRelationships(db, link).candidates.map((item) => item.objectId), [other.id]);
memory.mergeWorldMemoryObjects({ primaryObjectId: issuer.id, secondaryObjectId: other.id, reason: 'stock_desk_issuer_identity_review' });
view = readIssuerRelationships(db, link);
assert.deepEqual(view.candidates, []);
assert.ok(view.links.some((item) => item.group === 'customers' && item.counterpart.label === 'Bluecloud Systems'), 'after the merge the reported customer is the issuer’s');

// No issuer record: an empty answer, not an error.
assert.deepEqual(readIssuerRelationships(db, { symbol: 'ZZZZ', instrument: null, issuer: null, identifiers: {} }), { symbol: 'ZZZZ', issuer: null, links: [], candidates: [] });

// The reads use the relation indexes, never a whole-table scan.
const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_source WHERE source_object_id = ?`).all('x') as Array<{ detail: string }>;
assert.ok(plan.some((row) => /USING (COVERING )?INDEX idx_world_memory_relations_source/.test(row.detail)));
console.log('Issuer relationships: suppliers, customers, competitors, owners and people from stored relations with quote and source; a same-name company is offered, never linked; keep-separate and merge decide it.');
