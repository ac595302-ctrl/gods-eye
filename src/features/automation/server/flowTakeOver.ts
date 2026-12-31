import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import { FLOW_LIMITS, clip, needsModelAnswer, type Flow } from '../runtime/flowModel';
import { flowFromOldWorkflow } from '../runtime/flowOldRecords';
import type { FlowStore } from './flowStore';

/**
 * Schedules of the former Workflow Builder (22 Dec 2026). They only worked while that screen was open: the server made a
 * run and waited for the screen to do its steps. Each active one becomes an automation of its own here, switched on with
 * the same time between runs, and its old schedule is paused (not deleted), so nothing runs twice. An AI step asks the
 * person first, because the old schedule never asked how it may work. Going back: delete the automation and set the old
 * schedule active again.
 *
 * One that cannot be read, or has no step that this app can do, is not paused in silence: it stands in the list under its
 * old name, off and without steps, and its line says so. The person opens it to fill it, or deletes it.
 *
 * The former runtime kept them in a file of its own. Since the runtime is gone (22 Dec 2026) only this function opens that
 * file: when it exists, once at each start, to read the schedules that are still on and to pause them, and it closes the
 * file at once. The runs in it are a second copy of results that the app store and Memory hold; they stay as they are.
 */
type OldRow = { id: string; source_id: string; interval_ms: number; legacy_definition_json: string; manifest_json: string };

const parsed = (json: string): unknown => { try { return JSON.parse(json); } catch { return null; } };
const oldName = (row: OldRow) => {
  for (const from of [parsed(row.legacy_definition_json), parsed(row.manifest_json)] as ({ name?: unknown; title?: unknown } | null)[]) for (const name of [from?.name, from?.title]) if (typeof name === 'string' && name.trim()) return clip(name.replace(/\s+/g, ' ').trim(), FLOW_LIMITS.name);
  return 'Old schedule';
};
function readOld(row: OldRow): Flow | null {
  try { const read = flowFromOldWorkflow(parsed(row.legacy_definition_json) as Parameters<typeof flowFromOldWorkflow>[0]); return read?.steps.length ? read : null; } catch { return null; }
}

export function takeOverOldSchedules(flows: Pick<FlowStore, 'get' | 'save'>, file: string, now = Date.now): { taken: number; lost: number } {
  const done = { taken: 0, lost: 0 };
  if (!existsSync(file)) return done;
  const saved = (flow: Flow) => { try { flows.save(flow); return true; } catch { return false; } };
  const db = new Database(file, { fileMustExist: true, timeout: 5_000 });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workflow_legacy_schedules'").get()) return done;
    const pause = db.prepare("UPDATE workflow_legacy_schedules SET status='paused', lease_owner=NULL, lease_token=NULL, lease_expires_at=NULL, updated_at=? WHERE id=?");
    for (const row of db.prepare("SELECT id, source_id, interval_ms, legacy_definition_json, manifest_json FROM workflow_legacy_schedules WHERE status IN ('active','leased') ORDER BY created_at").all() as OldRow[]) {
      const read = readOld(row), when = { kind: 'every' as const, minutes: Math.min(1_440, Math.max(15, Math.round(row.interval_ms / 60_000) || 15)) };
      const id = read?.id || `old-workflow:${row.id}`;
      // The flow is kept first: a stop between the two leaves a schedule that the next start pauses.
      if (!flows.get(id)) {
        const flow: Flow | null = read && { ...read, id, when, on: true, ...(needsModelAnswer({ ...read, when }) ? { allowModelAlone: false } : {}) };
        // One with an open question stays off; its row in the list says what is missing.
        if (flow && (saved(flow) || saved({ ...flow, on: false }))) done.taken += 1;
        else if (saved({ id, name: oldName(row), steps: [], when, on: false, allowModelAlone: null, model: null, createdAt: now(), updatedAt: now(), origin: { kind: 'old-workflow', id: row.source_id, lost: true } })) done.lost += 1;
        // Nothing can be saved now, for example on a full disk: it stays as it is, and the next start tries again.
        else { console.error('An old schedule could not be taken over yet; the next start tries again.'); continue; }
      }
      pause.run(new Date(now()).toISOString(), row.id);
    }
  } finally { db.close(); }
  return done;
}
