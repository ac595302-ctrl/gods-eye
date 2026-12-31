import { trackRunningWork } from '../../../platform/sessions/runningWork';
import type { IntakeSource } from '../contracts/intake';
import { intakeClient } from './intakeClient';

/** A file is read by the app's server and goes on when Analytics closes (22 Dec 2026). This follows it from this app window
 * until it ends, so the sidebar shows it and a person who left is told, with the file one press away. One light read of the
 * list every EVERY_MS while a file is being read; nothing before or after it. */
const EVERY_MS = 6_000, MISSES = 5, READING = ['extracting', 'mapping', 'structuring'];
const followed = new Map<string, string>();
let waiting = false;

function end(id: string, source: IntakeSource | null | undefined) {
  const name = followed.get(id);
  followed.delete(id);
  trackRunningWork(`intake:${id}`, false, undefined, !source || name === undefined || source.status === 'interrupted' ? null
    : source.status === 'failed' ? { title: `${name} could not be read`, message: source.error, failed: true, data: { sourceId: id } }
      : { title: `${name} is read`, message: 'Analytics shows what it found.', data: { sourceId: id } });
}
async function follow() {
  let missed = 0;
  while (followed.size) {
    await new Promise(done => setTimeout(done, EVERY_MS));
    try {
      const { sources } = await intakeClient.list();
      missed = 0;
      for (const id of [...followed.keys()]) { const source = sources.find(item => item.id === id); if (!source || !READING.includes(source.status)) end(id, source); }
    } catch { if (++missed >= MISSES) for (const id of [...followed.keys()]) end(id, null); }
  }
  waiting = false;
}
export function followIntake(source: IntakeSource, stop: () => void) {
  if (!READING.includes(source.status) || followed.has(source.id)) return;
  followed.set(source.id, source.name);
  trackRunningWork(`intake:${source.id}`, true, { label: `Reading ${source.name}`, feature: 'analytics', life: 'server', host: { kind: 'app', feature: 'analytics' }, stop });
  if (!waiting) { waiting = true; void follow(); }
}
