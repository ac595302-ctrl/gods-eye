import assert from 'node:assert/strict';
import { Script, runInNewContext } from 'node:vm';
import { browserMapFixture, noticeLayers, syntheticNotice, source } from '../scripts/packagedMapFixtures.mjs';
import { mapActivityRecord } from '../src/features/world-map/contracts/worldActivity';
import { projectNotices } from '../src/features/world-map/ui/activity/noticeMap';

const now = Date.now();
for (const layer of noticeLayers) {
  const { objectId, sourceId, versionId, history, state, ...record } = syntheticNotice(layer, now);
  assert.ok(objectId.includes('synthetic') && sourceId.includes('synthetic'));
  assert.equal(state, 'current');
  assert.equal(history[0].count, 1);
  assert.equal(versionId, 'fixture-v1');
  const parsed = mapActivityRecord.parse(record);
  assert.equal(parsed.source, source);
  assert.equal(parsed.snapshot.kind, layer);
  const receipt = { ...parsed, objectId, sourceId, versionId, history, state: 'current' as const };
  const current = projectNotices(receipt, undefined, now);
  assert.equal(current.local.length, 1);
  assert.equal(current.mapped.size, 1);
  assert.equal(projectNotices({ ...receipt, state: 'saved' }, undefined, now).mapped.size, 0);
}
assert.throws(() => syntheticNotice('unrecognized'));

const { standInMaps } = await browserMapFixture('standInMaps');
const { mapProviders } = await browserMapFixture('mapProviders');
assert.equal(typeof mapProviders, 'function');
let scripts = 0;
await standInMaps({
  route: async (pattern, callback) => {
    if (!(pattern instanceof RegExp)) return;
    await callback({ fulfill: ({ body }) => {
      // Execute the exact generated JavaScript, requiring no private loader helper
      // or web access. A DOM-shaped VM supplies only the stand-in's setup needs.
      const tags = new Map();
      const win: { mapMeter: object; google?: any } = { mapMeter: {} };
      const scope = { window: win, HTMLElement: class {}, customElements: {
        get: name => tags.get(name),
        define: (name, value) => tags.set(name, value)
      }};
      new Script(body);
      runInNewContext(body, scope);
      assert.ok(tags.has('gmp-map-3d'));
      assert.equal(typeof win.google.maps.importLibrary, 'function');
      scripts++;
    } });
  },
  addInitScript: async () => {}
});
assert.equal(scripts, 1);
console.log('Synthetic notice receipts and browser-only Maps SDK script verified.');
