import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<main id="view"></main>', { pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window) });
const { showsLoading, timeFeatureOpen } = await import('../src/platform/navigation/featureOpenTimer');
const { uiTimingRecord } = await import('../src/server/bootstrap/slowRequestLog');
const view = dom.window.document.getElementById('view')!;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

view.innerHTML = '<div class="ge-skeleton" role="status" aria-label="Loading news"></div>'; assert.equal(showsLoading(view), true);
view.innerHTML = '<p role="status">Reading the sheets…</p>'; assert.equal(showsLoading(view), true);
view.innerHTML = '<p role="status">Loading finished. Nothing waits…here.</p><p>Loading docks reopen…</p>'; assert.equal(showsLoading(view), false, 'ordinary text is not a loading line');

{
  const sent: unknown[] = [];
  view.innerHTML = '<div aria-busy="true"></div>';
  timeFeatureOpen('world-map', () => view, opening => sent.push(opening));
  await wait(1000); view.innerHTML = '<p>Content</p>'; await wait(500);
  assert.equal(sent.length, 1);
  const opening = sent[0] as { feature: string; shownMs: number; readyMs: number; left?: boolean };
  assert.equal(opening.feature, 'world-map'); assert.ok(opening.readyMs >= 800 && opening.readyMs < 1400, String(opening.readyMs)); assert.ok(opening.shownMs < 300); assert.equal(opening.left, undefined);
}
{
  const sent: unknown[] = [];
  view.innerHTML = '<p>Already here</p>';
  timeFeatureOpen('alerts', () => view, opening => sent.push(opening)); await wait(600);
  assert.deepEqual(sent, [], 'a quick opening is not logged');
  view.innerHTML = '<div aria-busy="true"></div>';
  const leave = timeFeatureOpen('lens', () => view, opening => sent.push(opening)); await wait(1100); leave(); await wait(300);
  assert.equal((sent[0] as { left?: boolean }).left, true, 'the person went elsewhere before the content came'); assert.equal(sent.length, 1);
}
assert.deepEqual(uiTimingRecord({ feature: 'neural-map', shownMs: 80, readyMs: 2400, note: 'secret' }), { kind: 'feature-open', feature: 'neural-map', shownMs: 80, readyMs: 2400 });
for (const bad of [null, {}, { feature: 'A name with spaces', shownMs: 1, readyMs: 1 }, { feature: 'lens', shownMs: -1, readyMs: 1 }, { feature: 'lens', shownMs: 1, readyMs: 1e9 }]) assert.equal(uiTimingRecord(bad), null);
const { slowActionFrom } = await import('../src/platform/navigation/slowActionLog');
view.innerHTML = '<button data-testid="sidebar-nav-lens"><span id="in">Lens</span></button><textarea></textarea>';
const press = { name: 'click', startTime: 100, duration: 408, processingStart: 340, processingEnd: 460 };
assert.deepEqual(slowActionFrom({ ...press, target: view.querySelector('#in') }, 'flash-wire'), { feature: 'flash-wire', on: 'sidebar', ms: 408, waitMs: 240, workMs: 120 });
assert.equal(slowActionFrom({ ...press, name: 'keydown', target: view.querySelector('textarea') }, 'lens')!.on, 'text');
assert.equal(slowActionFrom({ ...press, duration: 120 }, 'lens'), null, 'a quick press is not kept'); assert.equal(slowActionFrom({ ...press, name: 'mouseover' }, 'lens'), null);
assert.deepEqual(uiTimingRecord({ feature: 'flash-wire', on: 'sidebar', ms: 408, waitMs: 240, workMs: 120, text: 'secret' }), { kind: 'slow-action', feature: 'flash-wire', on: 'sidebar', ms: 408, waitMs: 240, workMs: 120 });
assert.equal(uiTimingRecord({ feature: 'lens', on: 'sidebar', ms: 1 }), null);
const { paceOf } = await import('../src/platform/navigation/mapPaceLog');
assert.equal(paceOf(Array(20).fill(16.7), 'world-map', 'construct'), null, 'a short movement is not kept');
const pace = paceOf([...Array(90).fill(16.7), ...Array(9).fill(33.4), 120], 'world-map', 'construct');
assert.deepEqual(pace, { feature: 'world-map', on: 'move', look: 'construct', frames: 100, late: 10, every: 16.7, worstMs: 120 });
assert.deepEqual(uiTimingRecord({ ...pace, place: 'secret' }), { kind: 'map-pace', feature: 'world-map', look: 'construct', frames: 100, late: 10, every: 16.7, worstMs: 120 });
assert.equal(uiTimingRecord({ ...pace, look: 'A place name' }), null);
const { createDiagnostics } = createRequire(import.meta.url)('../desktop/diagnostics.cjs') as { createDiagnostics(profile: string): { consume(text: string): void } };
const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-feature-open-')));
try {
  createDiagnostics(profile).consume('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'feature-open', feature: 'lens', shownMs: 90, readyMs: 3000, left: true, title: 'secret' }) + '\n');
  createDiagnostics(profile).consume('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'map-pace', feature: 'world-map', look: 'construct', frames: 100, late: 10, every: 16.7, worstMs: 120, place: 'secret' }) + '\n');
  const kept = fs.readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim().split('\n').map(row => JSON.parse(row));
  assert.deepEqual({ ...kept[1], at: undefined }, { at: undefined, kind: 'map-pace', feature: 'world-map', look: 'construct', frames: 100, late: 10, every: 16.7, worstMs: 120 });
  const { at: _at, ...line } = kept[0];
  assert.deepEqual(line, { kind: 'feature-open', feature: 'lens', shownMs: 90, readyMs: 3000, left: true });
} finally { fs.rmSync(profile, { recursive: true, force: true }); }
console.log('Feature opening timer passed: loading shapes, slow openings only, leaving early, and names and durations only in the log.');
process.exit(0);
