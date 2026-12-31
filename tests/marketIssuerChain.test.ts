import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { readMarketIssuer } from '../src/features/stock-desk/server/market/issuerRoute';

// Stock Desk instrument -> issuer -> reporting (owner, 20 Nov 2026): the instrument page resolves the canonical
// instrument and the issuer the retained equity profile names, read-only, with its provenance stated.
const db = new Database(':memory:');
db.exec(`CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY, canonical_key TEXT UNIQUE, display_label TEXT, description TEXT DEFAULT '', deleted_at TEXT)`);
const insert = db.prepare('INSERT INTO intel_world_memory_objects VALUES (?,?,?,?,?)');
insert.run('obj-nvda', 'market-symbol:stock-desk:NVDA', 'NVDA', '', null);
insert.run('obj-nvidia', 'market-issuer:stock-desk:NVDA', 'NVIDIA Corporation', 'The retained equity profile associates NVIDIA Corporation with NVDA. Provider-reported issuer context; not an independently verified legal-entity identity.', null);
insert.run('obj-spy', 'market-symbol:stock-desk:SPY', 'SPY', '', null);
insert.run('obj-old', 'market-issuer:stock-desk:OLD', 'Old Corp', '', '2026-11-01T00:00:00Z');

const nvda = readMarketIssuer(db, ' nvda ');
assert.equal(nvda.symbol, 'NVDA', 'symbols are normalised');
assert.deepEqual(nvda.instrument, { objectId: 'obj-nvda', label: 'NVDA' });
assert.equal(nvda.issuer?.objectId, 'obj-nvidia');
assert.match(nvda.issuer?.basis || '', /not an independently verified legal-entity identity/, 'provenance travels with the link');
const spy = readMarketIssuer(db, 'SPY');
assert.equal(spy.issuer, null, 'a fund has no issuer and none is invented');
assert.equal(spy.instrument?.objectId, 'obj-spy');
assert.equal(readMarketIssuer(db, 'OLD').issuer, null, 'a withdrawn issuer is not shown');
assert.throws(() => readMarketIssuer(db, 'DROP TABLE;'), /valid market symbol/);
console.log('The instrument page resolves its canonical instrument and provider-named issuer, read-only.');
