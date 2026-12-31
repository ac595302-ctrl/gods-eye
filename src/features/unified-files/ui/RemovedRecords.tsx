import ReadProblem from '../../../shared/ui/ReadProblem';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import React, {useRef, useState} from 'react';
import {RotateCcw} from 'lucide-react';
import {memoryOriginLabel} from '../../../shared/memoryOriginLabel';
import {useAppStore} from '../../../store/useAppStore';
import {restoreFromTrash, trashVersionValid, trashBatchNotice, type TrashRecord} from '../../recycle-bin/ui/memoryTrashClient';

/** Saved records the operator removed from Unified Memory that can still come back (the newest page of the Memory
 * Trash). The server applies the restore rules: records another owner or a policy withdrew, expired records and records
 * whose parent is gone are not listed. Deleting forever, bulk actions and every other kind of item are in the Recycle Bin. */
import {useTrashRecordPage, useTrashVisibility} from '../../recycle-bin/ui/useTrashRecordPage';

export default function RemovedRecords({onRestored}: {onRestored: () => void}) {
  const visible = useTrashVisibility();
  const page = useTrashRecordPage('', visible);
  const {records, next, error: problem} = page;
  const [status, setStatus] = useState(''), [busy, setBusy] = useState('');
  const running = useRef(false);
  const [shown, setShown] = useState(100);
  const restore = async (record: TrashRecord) => {
    if (running.current || !trashVersionValid(record)) { setStatus('Refresh Removed records to verify this item.'); return; }
    running.current = true; setBusy(record.sourceId); setStatus('');
    try {
      const result = await restoreFromTrash({ids: [record.sourceId], expectedVersion: record.version});
      if (!result.done) throw Error(result.refused[0] || 'This record could not be restored.');
      setStatus(`Restored “${record.title}”. ${trashBatchNotice(result)}`);
      onRestored();
    } catch (error) { setStatus(error instanceof Error ? error.message : 'This record could not be restored.'); }
    finally { running.current = false; setBusy(''); void page.reload(); }
  };
  const openTrash = () => { useAppStore.getState().openWindow('recycle-bin', 'Recycle Bin'); };
  const failed = problem && <ReadProblem onRetry={() => void page.reload()}>{problem}</ReadProblem>;
  if (!visible) return null;
  if (records === null && failed) return <div className="unified-library-removed">{failed}</div>;
  if (records === null) return <LoadingSkeleton label="Reading removed records" count={3} height={40} />;
  return <div className="unified-library-removed">
    {status && <p role="status">{status}</p>}
    {failed}
    {!records.length ? <p>{problem ? 'Removed records could not be confirmed.' : next ? 'Older records remain.' : 'No removed records can be restored.'}</p> : <ul>{records.slice(0, shown).map(record => <li key={record.sourceId}>
      <span><strong>{record.title}</strong><small>{memoryOriginLabel(record.sourceApp)} · removed {new Date(record.deletedAt).toLocaleDateString(undefined, {month: 'short', day: 'numeric'})}</small></span>
      <span className="unified-library-removed-actions">
        <button type="button" disabled={Boolean(busy)} onClick={() => void restore(record)} aria-label={`Restore ${record.title}`}><RotateCcw size={14} aria-hidden="true"/>{busy === record.sourceId ? 'Restoring…' : 'Restore'}</button></span>
    </li>)}</ul>}
    {records.length > shown && <button type="button" onClick={() => setShown(value => value + 100)}>Show more loaded records</button>}
    {next && !page.limitReached && <button type="button" disabled={page.pending || Boolean(busy)} onClick={() => void page.more()}>{page.pending ? 'Reading…' : 'Show older records'}</button>}
    <p className="unified-library-removed-foot">{next ? 'Showing a portion of removed records. ' : ''}Delete records forever, or restore many at once, in the Recycle Bin.
      <button type="button" onClick={openTrash}>Open Recycle Bin</button></p>
  </div>;
}
