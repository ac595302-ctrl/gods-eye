import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadFrontlineArchive } from '../src/features/world-map/runtime/frontlineArchive';

test('the local archive retries a failed read and expands only dated settlement estimates', async t => {
  const bytes = readFileSync('public/assets/world-map/frontline-archive.json');
  const integrity = 'sha256-' + createHash('sha256').update(bytes).digest('base64');
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    assert.equal(path, '/assets/world-map/frontline-archive.json');
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.integrity, integrity);
    return ++attempts === 1 ? new Response(null, { status: 404 }) : new Response(bytes.toString());
  });
  await assert.rejects(loadFrontlineArchive(), /unavailable/);
  const [dates, concurrent] = await Promise.all([loadFrontlineArchive(), loadFrontlineArchive()]);
  assert.equal(attempts, 2);
  assert.equal(dates, concurrent);
  assert.equal(dates.length, 60);
  assert.equal(dates[0].date, '2022-02-24');
  assert.equal(dates.at(-1)?.date, '2025-12-31');
  assert.deepEqual(dates.filter(d => d.date.startsWith('2022-05')).map(d => [d.date, d.areas.length]),
    [['2022-05-01', 13], ['2022-05-15', 20], ['2022-05-27', 17]]);
  let holes = 0;
  let previous = '';
  for (const { date, license, source, url, areas } of dates) {
    assert.ok(date > previous);
    previous = date;
    assert.equal(license, 'ODbL 1.0');
    assert.match(source, /VIINA.*Wikipedia/);
    assert.ok(url.startsWith('https://github.com/zhukovyuri/VIINA/tree/'));
    assert.ok(areas.length > 0 && areas.length <= 46);
    let pairs = 0;
    for (const { kind, rings } of areas) {
      assert.ok(kind === 'control' || kind === 'contested');
      assert.ok(rings.length > 0);
      holes += rings.length - 1;
      rings.forEach((ring, index) => {
        pairs += ring.length / 2;
        assert.ok(ring.length >= 8 && ring.length % 2 === 0);
        assert.deepEqual(ring.slice(0, 2), ring.slice(-2));
        let signed = 0;
        for (let i = 0; i < ring.length - 2; i += 2) {
          assert.ok(ring[i] > 22 && ring[i] < 41 && ring[i+1] > 44 && ring[i+1] < 53);
          signed += ring[i] * ring[i+3] - ring[i+2] * ring[i+1];
        }
        assert.ok(index === 0 ? signed > 0 : signed < 0);
      });
    }
    assert.ok(pairs <= 4813);
  }
  assert.ok(holes > 0);
});
