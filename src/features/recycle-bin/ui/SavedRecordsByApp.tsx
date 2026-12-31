import React, { useState } from 'react';
import { useAppStore } from '../../../store/useAppStore';
import { memoryOriginLabel } from '../../../shared/memoryOriginLabel';
import { ALL, amountOf, FILES, useSavedWork } from './useSavedWork';

/** Settings → Data (3 Dec 2026): saved records in Unified Memory, counted by the app that saved them. One app's records,
 * the files, or all of it move to Trash in short batches, with progress and Stop, and the Recycle Bin restores them or
 * deletes them forever. Unified Files has the same moves (Select). Nothing here starts a model. */
export default function SavedRecordsByApp() {
  const { work, total, busy, moved, message, error, move, halt } = useSavedWork(), [confirm, setConfirm] = useState('');
  const openTrash = () => { useAppStore.getState().openWindow('recycle-bin', 'Recycle Bin'); };
  const rows = work ? [
    ...(work.files.count + total > 0 ? [{ scope: ALL, name: 'Everything you saved', detail: [work.files.count && amountOf(work.files.count, 'file'), total && amountOf(total, 'record')].filter(Boolean).join(' and '), size: total + work.files.count }] : []),
    ...(work.files.count ? [{ scope: FILES, name: 'Files', detail: `${amountOf(work.files.count, 'file')}, with their records`, size: work.files.count }] : []),
    ...work.apps.filter(app => app.sourceApp !== 'files' || app.count > work.files.count).map(app => ({ scope: app.sourceApp, name: memoryOriginLabel(app.sourceApp), detail: amountOf(app.count, 'record'), size: app.count })),
  ] : null;
  return <section className="memory-recovery chat-storage" aria-label="Saved records in Unified Memory">
    <div className="chat-storage-head">
      <div><h3>Saved records in Unified Memory</h3><p>Records each app saved to Unified Memory. Move an app's records to Trash to remove them from every view; the app's own copies are kept. Restore them, or delete them forever, in the Recycle Bin.</p></div>
      <button type="button" className="chat-storage-quiet" onClick={openTrash}>Open Recycle Bin</button>
    </div>
    {rows === null ? <p>Counting saved records…</p> : !rows.length ? <p>No saved records.</p>
      : <ul className="chat-storage-list" aria-label="Saved records by app">{rows.map(row => <li key={row.scope}>
          <div className="chat-storage-row">
            <div className="chat-storage-name"><strong>{row.name}</strong><small>{row.detail}</small></div>
            {busy === row.scope
              ? <span className="chat-storage-confirm">Moving… {moved.toLocaleString()} of {row.size.toLocaleString()}
                  <button type="button" className="chat-storage-quiet" onClick={halt}>Stop</button></span>
              : confirm === row.scope
              ? <span className="chat-storage-confirm">Move {row.detail} to Trash?
                  <button type="button" className="chat-storage-danger" disabled={Boolean(busy)} onClick={() => { setConfirm(''); void move(row.scope); }}>Move to Trash</button>
                  <button type="button" className="chat-storage-quiet" onClick={() => setConfirm('')}>Cancel</button></span>
              : <span className="chat-storage-actions"><button type="button" disabled={Boolean(busy)} onClick={() => setConfirm(row.scope)} aria-label={`Move ${row.name} records to Trash`}>Move to Trash…</button></span>}
          </div>
        </li>)}</ul>}
    {work && work.apps.length > 0 && <p className="chat-storage-note">{amountOf(total, 'saved record')} from {amountOf(work.apps.length, 'app')}. News, connector data and analysis are managed by their own features.</p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </section>;
}
