import { useCallback, useEffect, useRef, useState } from 'react';
import { memoryOriginLabel } from '../../../shared/memoryOriginLabel';
import { moveAppToTrash, moveFilesToTrash, readSavedRecordsByApp } from './memoryTrashClient';

/** What the operator saved, by the app that saved it, and moving it to Trash: one app, the files, or all of it. Used by
 * Settings and Unified Files. Counting reads one index; the moves run in short batches with progress and Stop. */
export const ALL = '*', FILES = '#files';
/** "1,240 records". */
export const amountOf = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
export interface SavedWork { apps: Array<{ sourceApp: string; count: number }>; files: { count: number; bytes: number } }
export function useSavedWork(onMoved?: () => void) {
  const [work, setWork] = useState<SavedWork | null>(null);
  const [busy, setBusy] = useState(''), [moved, setMoved] = useState(0), [message, setMessage] = useState(''), [error, setError] = useState('');
  const mounted = useRef(true), stop = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; stop.current = true; }; }, []);
  const count = useCallback(async () => {
    try { const value = await readSavedRecordsByApp(); if (mounted.current) setWork({ apps: value.apps, files: value.files ?? { count: 0, bytes: 0 } }); }
    catch (reason) { if (mounted.current) { setWork(current => current ?? { apps: [], files: { count: 0, bytes: 0 } }); setError(reason instanceof Error ? reason.message : 'Saved work could not be counted.'); } }
  }, []);
  useEffect(() => { void count(); }, [count]);
  /** `scope`: an app, FILES, or ALL. */
  const move = async (scope: string) => {
    setBusy(scope); setMoved(0); setMessage(''); setError(''); stop.current = false;
    let records = 0, files = 0;
    const show = () => { if (mounted.current) setMoved(records + files); }, stopped = () => stop.current;
    try {
      if (scope === ALL || scope === FILES) {
        const result = await moveFilesToTrash((done, withRecords) => { files = done; records = withRecords; show(); }, stopped);
        files = result.done; records = result.records;
      }
      for (const app of scope === ALL ? (await readSavedRecordsByApp()).apps.map(item => item.sourceApp) : scope === FILES ? [] : [scope]) {
        if (stop.current) break;
        const before = records;
        records = before + (await moveAppToTrash(app, done => { records = before + done; show(); }, stopped)).done;
      }
      const what = [files ? amountOf(files, 'file') : '', records ? amountOf(records, 'record') : ''].filter(Boolean).join(' and ') || 'Nothing';
      if (mounted.current) setMessage(`${what} moved to Trash${scope === ALL || scope === FILES ? '' : ` from ${memoryOriginLabel(scope)}`}.${stop.current ? ' Stopped before the end.' : ''}`);
    } catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'Not everything could be moved. Try again.'); }
    finally { if (mounted.current) { setBusy(''); await count(); } if (records + files) onMoved?.(); }
  };
  const total = (work?.apps ?? []).reduce((sum, app) => sum + app.count, 0);
  return { work, total, busy, moved, message, error, move, halt: () => { stop.current = true; } };
}
