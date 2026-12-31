import { notify } from './notify';

/** What became true while nobody worked on it (22 Dec 2026): a prediction whose date passed, and a backup that failed by
 * itself. Asked once after the app opens and then when the person comes back to it, EVERY_MS apart at least; no timer runs.
 * Both reads are local to this computer and answer from what the owners keep; neither asks a model or an outside service. */
const EVERY_MS = 4 * 60 * 60_000, TOLD = 'gods-eye:due-told', TOLD_MOST = 200;
interface Dated { predictionId: string; question: string; attention?: string[] }
interface Backup { settings?: { autoSync?: boolean }; attempts?: Array<{ at: number; trigger: string; outcome: string; message: string }> }

const told = (): string[] => { try { const value: unknown = JSON.parse(localStorage.getItem(TOLD) || '[]'); return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []; } catch { return []; } };
export function tellDue(rows: readonly Dated[]): string | null {
  const known = told(), due = rows.filter(row => row.attention?.includes('due')), fresh = due.filter(row => !known.includes(row.predictionId));
  if (!fresh.length) return null;
  try { localStorage.setItem(TOLD, JSON.stringify([...known, ...fresh.map(row => row.predictionId)].slice(-TOLD_MOST))); } catch { /* told again another day */ }
  const one = fresh.length === 1 ? fresh[0] : null;
  return notify({ key: `due:${fresh.map(row => row.predictionId).join(',')}`, featureId: 'predictions', level: 'info', personal: true,
    title: one ? 'A prediction has reached its date' : `${fresh.length} predictions have reached their date`, message: one ? `${one.question} Record what happened.` : 'Record what happened.',
    action: { type: 'open-window', app: 'predictions', title: 'Predictions', data: { predictionId: fresh[0].predictionId } } });
}
/** One message a day at most while the backups that run by themselves fail; a later one that works ends it. */
export function tellBackup(status: Backup): string | null {
  const last = status.settings?.autoSync ? status.attempts?.[0] : undefined;
  if (!last || last.trigger !== 'automatic' || last.outcome !== 'failed') return null;
  return notify({ key: `backup:${new Date(last.at).toDateString()}`, featureId: 'files', level: 'warning', personal: true, title: 'The backup to Google Drive failed', message: last.message,
    action: { type: 'open-window', app: 'flash-wire', title: 'External Apps', data: { tab: 'drive' } } });
}
const read = async <T>(url: string): Promise<T | null> => { const response = await fetch(url, { credentials: 'same-origin' }).catch(() => null); return response?.ok ? await response.json().catch(() => null) as T | null : null; };
let checked = 0;
async function check() {
  if (Date.now() - checked < EVERY_MS) return;
  checked = Date.now();
  const [predictions, backup] = await Promise.all([read<{ predictions?: Dated[] }>('/api/predictions'), read<Backup>('/api/integrations/drive-backup/status?local=1')]);
  if (Array.isArray(predictions?.predictions)) tellDue(predictions.predictions);
  if (backup) tellBackup(backup);
}
export function watchReturns(): () => void {
  const back = () => void check();
  back();
  window.addEventListener('focus', back);
  return () => window.removeEventListener('focus', back);
}
