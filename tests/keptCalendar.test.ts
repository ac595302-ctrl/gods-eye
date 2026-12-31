import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KeptCalendar, withGrace } from '../src/features/stock-desk/server/keptCalendar';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-calendar-'));
try {
  const file = path.join(folder, 'stock-desk', 'market-calendar.json');
  let now = new Date(2026, 11, 14, 9).getTime();
  const calendar = () => new KeptCalendar(file, () => now);
  assert.equal(calendar().read('earnings'), null, 'nothing kept yet');
  calendar().write('earnings', [{ isoDate: '2026-12-14' }, { isoDate: '2026-12-17' }]);
  // A restart opens on the kept list; within the hour it is current, later it is shown while the providers are read.
  assert.deepEqual(calendar().read('earnings'), { at: now, rows: [{ isoDate: '2026-12-14' }, { isoDate: '2026-12-17' }], stale: false });
  now = new Date(2026, 11, 16, 9).getTime();
  assert.deepEqual(calendar().read('earnings')?.rows, [{ isoDate: '2026-12-17' }], 'a day that has passed is left out');
  assert.equal(calendar().read('earnings')?.stale, true);
  calendar().write('earnings', []);
  assert.equal(calendar().read('earnings')?.rows.length, 1, 'an empty read never replaces a good list');
  now = new Date(2026, 11, 20, 9).getTime();
  assert.equal(calendar().read('earnings'), null, 'not used after five days');
  fs.writeFileSync(file, '{broken');
  assert.equal(calendar().read('earnings'), null);
  assert.equal(fs.statSync(path.dirname(file)).isDirectory(), true);

  // The second provider adds to a good answer only when it is quick; with nothing from the first, it is waited for.
  const slow = () => new Promise<string[]>((resolve) => setTimeout(() => resolve(['late']), 60));
  assert.deepEqual(await withGrace(Promise.resolve(['first']), slow(), 5), [['first'], []]);
  assert.deepEqual(await withGrace(Promise.resolve(['first']), Promise.resolve(['quick']), 5), [['first'], ['quick']]);
  assert.deepEqual(await withGrace(Promise.resolve([]), slow(), 5), [[], ['late']]);
} finally { fs.rmSync(folder, { recursive: true, force: true }); }
console.log('Kept calendar: opens at once, drops past days, bounded age, quick second provider only.');
