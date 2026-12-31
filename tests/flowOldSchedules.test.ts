import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { takeOverOldSchedules } from '../src/features/automation/server/flowTakeOver';
import { createFlowStore } from '../src/features/automation/server/flowStore';
import { cleanFlow, describeStatus, makeStep } from '../src/features/automation/runtime/flowModel';

/** Old schedules of the former Workflow Builder become automations of the one runner. The old file is the one that the
 * former runtime wrote (its own tables, rows and a run), kept in the fixture; the runtime itself is gone. */
type Row = Record<string, string | number | null>;
const { schedules } = JSON.parse(readFileSync('tests/fixtures/oldWorkflows.json', 'utf8')) as { schedules: { sql: string[]; rows: Record<string, Row[]> } };
const directory = mkdtempSync(path.join(tmpdir(), 'ge-old-flows-')), now = new Date(2026, 11, 22, 7, 0, 0).getTime();
const db = new Database(path.join(directory, 'flows.sqlite')), file = path.join(directory, 'workflow-runtime.sqlite');
const inOld = <T>(work: (old: Database.Database) => T): T => { const old = new Database(file); old.pragma('foreign_keys = OFF'); try { return work(old); } finally { old.close(); } };
const insert = (old: Database.Database, table: string, row: Row) => old.prepare(`INSERT INTO ${table}(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
const status = (sourceId: string) => inOld(old => old.prepare('SELECT status FROM workflow_legacy_schedules WHERE source_id=?').pluck().get(sourceId));
const everything = () => inOld(old => JSON.stringify(Object.keys(schedules.rows).map(table => old.prepare(`SELECT * FROM ${table} ORDER BY id`).all())));
try {
  const flows = createFlowStore(db, () => now);
  assert.deepEqual(takeOverOldSchedules(flows, file), { taken: 0, lost: 0 }); assert.equal(existsSync(file), false, 'a profile without the old file gets none');

  // The file as the former runtime left it: one schedule with a run, one that it had just begun, one untouched, one that the person had stopped.
  inOld(old => { old.pragma('journal_mode = WAL'); for (const sql of schedules.sql) old.exec(sql); for (const [table, rows] of Object.entries(schedules.rows)) for (const row of rows) insert(old, table, row); });
  const runs = inOld(old => JSON.stringify([old.prepare('SELECT * FROM workflow_runs').all(), old.prepare('SELECT * FROM workflow_node_executions').all()]));
  assert.deepEqual(schedules.rows.workflow_legacy_schedules.map(row => row.status), ['active', 'leased', 'active', 'cancelled']);
  assert.deepEqual(takeOverOldSchedules(flows, file), { taken: 3, lost: 0 });
  const real = Object.fromEntries(flows.list().map(flow => [flow.name, flow]));
  assert.deepEqual(Object.keys(real).sort(), ['Case File Chronology', 'Global News Evidence Binder', 'Untitled workflow'], 'the one that the person had stopped stays stopped');
  assert.deepEqual(real['Global News Evidence Binder'].steps.map(step => step.kind), ['find-news', 'people-places', 'save-memory', 'ask-model', 'save-file', 'report']);
  assert.deepEqual(Object.values(real).map(flow => [flow.on, flow.when, flow.nextRunAt]), Object.values(real).map(() => [true, { kind: 'every', minutes: 15 }, now + 15 * 60_000]), 'each goes on by itself, also with the window closed');
  assert.equal(real['Global News Evidence Binder'].allowModelAlone, false, 'an AI step asks first');
  assert.deepEqual(['scene-1766217600001', 'scene-1766217600002', 'scene-1766217600003', 'scene-1766217600004'].map(status), ['paused', 'paused', 'paused', 'cancelled'], 'and the old side is off, so nothing runs twice');
  assert.equal(inOld(old => JSON.stringify([old.prepare('SELECT * FROM workflow_runs').all(), old.prepare('SELECT * FROM workflow_node_executions').all()])), runs, 'its runs stay as they were');
  const rest = everything();
  assert.deepEqual(takeOverOldSchedules(flows, file), { taken: 0, lost: 0 }); assert.equal(everything(), rest, 'the next start writes nothing');
  for (const flow of flows.list()) flows.remove(flow.id);

  const scene = (id: string, name: string, engines: [string, string, Record<string, unknown>?][]) => ({ id, name, repeatMode: 'scheduled', nodes: engines.map(([engine, prompt, config], index) => ({ id: `${id}-${index}`, appId: 'tools', role: 'source', prompt, enabled: true, automation: { engine, ...config } })), edges: [] });
  const like = schedules.rows.workflow_legacy_schedules[0]; let order = 0;
  const schedule = (id: string, definition: unknown, minutes: number, more: Row = {}) => inOld(old => insert(old, 'workflow_legacy_schedules', { ...like, id: `workflow_schedule_${id.replace(/ /g, '_')}`, source_id: id, legacy_definition_json: typeof definition === 'string' ? definition : JSON.stringify(definition), manifest_json: JSON.stringify({ id }), interval_ms: minutes * 60_000, last_run_id: null, created_at: `2026-12-21T00:00:${String(order += 1).padStart(2, '0')}.000Z`, ...more }));
  const news = scene('news', 'Port watch', [['global-feed-news-reader', '', { globalFeed: { query: 'Panama ports', recencyHours: 24 } }], ['dossier-assembly', 'A short source list']]);
  schedule('news', news, 45); schedule('asks', scene('asks', 'With a model', [['global-feed-news-reader', '', { globalFeed: { query: 'lithium' } }], ['intel-search-background-queue', 'Who owns the mines?']]), 5);
  schedule('stopped', scene('stopped', 'Stopped before', [['global-feed-news-reader', '']]), 15, { status: 'cancelled' });
  schedule('empty', scene('empty', 'No step that works', [['none', '']]), 15);
  schedule('broken', { id: 'broken', title: 'Written by a very old version', nodes: 'not a list' }, 90);
  schedule('cut', '{"id":"cut","name":"Cut off in the mid', 30, { manifest_json: JSON.stringify({ name: 'Cut off in the middle' }) });
  schedule('odd', { id: 'odd', name: 'A step that is no step', nodes: [7, null, { automation: 'x' }, { automation: { engine: 'global-feed-news-reader', globalFeed: 5 } }] }, 30);
  schedule('after the broken one', { ...news, id: 'after the broken one', name: 'Port watch two' }, 60);

  assert.deepEqual(takeOverOldSchedules(flows, file), { taken: 4, lost: 3 }, 'one that cannot be read does not stop the ones after it');
  const list = flows.list(), port = list.find(flow => flow.name === 'Port watch')!, model = list.find(flow => flow.name === 'With a model')!;
  assert.deepEqual(list.map(flow => flow.name).sort(), ['A step that is no step', 'Cut off in the middle', 'No step that works', 'Port watch', 'Port watch two', 'With a model', 'Written by a very old version']);
  assert.equal(list.find(flow => flow.name === 'Port watch two')!.on, true, 'an old ID with spaces is no reason to lose it');
  // Nothing is paused in silence: it stands in the list under its old name, off, and says so.
  for (const [name, minutes] of [['No step that works', 15], ['Written by a very old version', 90], ['Cut off in the middle', 30]] as const) {
    const lost = list.find(flow => flow.name === name)!;
    assert.deepEqual([lost.on, lost.steps, lost.when, lost.nextRunAt], [false, [], { kind: 'every', minutes }, null]);
    assert.match(describeStatus(lost), /^This old schedule could not be taken over, so it is off\. Open it and add its steps again, or delete it\.$/);
    assert.doesNotMatch(describeStatus(cleanFlow({ ...lost, steps: [makeStep('tell-me')] })), /could not be taken over/, 'with a step it is a workflow like any other');
  }
  const gone = list.find(flow => flow.name === 'Written by a very old version')!;
  flows.remove(gone.id);
  assert.deepEqual([port.on, port.when, port.origin, port.steps.map(step => step.kind)], [true, { kind: 'every', minutes: 45 }, { kind: 'old-workflow', id: 'news' }, ['find-news', 'report']]);
  assert.equal(port.steps[0].settings.words, 'Panama ports'); assert.equal(port.nextRunAt, now + 45 * 60_000);
  assert.deepEqual([model.on, model.when, model.allowModelAlone], [true, { kind: 'every', minutes: 15 }, false], 'an AI step asks first, and the shortest time is 15 minutes');
  assert.deepEqual(['news', 'asks', 'empty', 'broken', 'cut', 'after the broken one', 'stopped'].map(status), ['paused', 'paused', 'paused', 'paused', 'paused', 'paused', 'cancelled']);

  // The next start changes nothing, also not what the person changed since; a stop between the two steps is made good.
  flows.save({ ...port, name: 'My ports', on: false });
  assert.deepEqual(takeOverOldSchedules(flows, file), { taken: 0, lost: 0 }); assert.equal(flows.get(gone.id), null, 'a deleted one does not come back'); assert.equal(flows.get(port.id)!.name, 'My ports'); assert.equal(flows.get(port.id)!.on, false);
  inOld(old => old.prepare("UPDATE workflow_legacy_schedules SET status='active' WHERE source_id='news'").run());
  assert.deepEqual(takeOverOldSchedules(flows, file), { taken: 0, lost: 0 }); assert.equal(status('news'), 'paused'); assert.equal(flows.get(port.id)!.on, false, 'it is not switched on again');

  // A full disk: nothing is saved, so the old schedule is not paused, and the next start takes it over.
  schedule('later', scene('later', 'Later', [['global-feed-news-reader', '']]), 30);
  const said = console.error; console.error = () => undefined;
  assert.deepEqual(takeOverOldSchedules({ get: flows.get, save: () => { throw new Error('database or disk is full'); } }, file), { taken: 0, lost: 0 });
  console.error = said;
  assert.equal(status('later'), 'active'); assert.deepEqual(takeOverOldSchedules(flows, file), { taken: 1, lost: 0 });
  // A file from before schedules were kept there: nothing to do, and nothing is added to it.
  const early = path.join(directory, 'early.sqlite'), first = new Database(early); first.exec('CREATE TABLE workflow_runs(id TEXT)'); first.close();
  assert.deepEqual(takeOverOldSchedules(flows, early), { taken: 0, lost: 0 });
} finally {
  db.close();
  rmSync(directory, { recursive: true, force: true });
}
console.log('flowOldSchedules: ok');
