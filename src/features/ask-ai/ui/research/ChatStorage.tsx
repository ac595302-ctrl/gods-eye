import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '../../../../store/useAppStore';
import { chatStorageBase as base, formatBytes as size, plural, storageCall as call, type ChatStorageReport } from './chatStorageClient';

/** Settings → Data: what saved Codex and OpenCode chats keep on this computer (3 Dec 2026). Delete moves a chat to Trash;
 * the Recycle Bin restores it or deletes it and its thread files forever. Measuring reads folder sizes; it never starts a model. */
const day = (value: string) => new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const engineName = (engine: string) => engine === 'opencode' ? 'OpenCode' : 'Codex';
const SHOWN = 30;
const bytes = (chat: ChatStorageReport['chats'][number]) => (chat.fileBytes ?? chat.recordBytes) + chat.folderBytes;

function download(url: string) { const link = document.createElement('a'); link.href = url; link.download = ''; link.click(); }

export default function ChatStorage() {
  const [report, setReport] = useState<ChatStorageReport | null>(null);
  const [busy, setBusy] = useState(''), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null), [all, setAll] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const run = useCallback(async (label: string, work: () => Promise<string | void>) => {
    setBusy(label); setError(''); setMessage('');
    try { const done = await work(); if (mounted.current && done) setMessage(done); }
    catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'The request did not complete.'); }
    finally { if (mounted.current) { setBusy(''); setConfirm(null); } }
  }, []);
  const measure = useCallback(() => run('measure', async () => { const value = await call<ChatStorageReport>(base); if (mounted.current) setReport(value); }), [run]);
  useEffect(() => { void measure(); }, [measure]);

  const removeLeftovers = () => run('leftovers', async () => {
    const value = await call<{ removed: number; bytes: number; report: ChatStorageReport }>(`${base}/leftovers`, { confirm: true });
    if (mounted.current) setReport(value.report);
    return `Removed ${value.removed} leftover folder${value.removed === 1 ? '' : 's'} (${size(value.bytes)}).`;
  });
  const remove = (ids: string[] | 'all') => run('delete', async () => {
    const value = await call<{ trashed: number; running: number; report: ChatStorageReport }>(`${base}/chats/trash`, ids === 'all' ? { confirm: true, all: true } : { confirm: true, ids });
    if (mounted.current) setReport(value.report);
    return `Moved ${plural(value.trashed, 'chat')} to Trash.${value.running ? ` ${value.running} running chat${value.running === 1 ? ' was' : 's were'} kept; stop ${value.running === 1 ? 'it' : 'them'} first.` : ''}`;
  });

  const chats = report ? report.chats.filter(chat => !chat.trashedAt).sort((a, b) => bytes(b) - bytes(a)) : [];
  const leftoverBytes = report ? report.totals.leftovers + report.totals.temporary : 0;
  const leftoverCount = report ? report.leftoverFolders.length + report.temporaryFolders.length : 0;
  const inTrash = report ? report.chats.filter(chat => chat.trashedAt) : [];
  const working = Boolean(busy);
  const openTrash = () => { useAppStore.getState().openWindow('recycle-bin', 'Recycle Bin'); };

  return <section className="memory-recovery chat-storage" aria-label="Chats and job files">
    <div className="chat-storage-head">
      <div><h3>Chats and job files</h3><p>What saved Codex and OpenCode chats keep on this computer. Each chat has its own file, and its length has no limit. Deleting a chat moves it to Trash; delete it forever there to free its space.</p></div>
      <button type="button" className="chat-storage-quiet" onClick={() => void measure()} disabled={working}>{busy === 'measure' ? 'Measuring…' : 'Measure again'}</button>
    </div>
    {report && <dl className="chat-storage-totals">
      <div><dt>Saved chats</dt><dd>{size(report.totals.chats)}<small>{plural(chats.length, 'chat')}{inTrash.length ? `, ${inTrash.length} in Trash` : ''}</small></dd></div>
      <div><dt>Thread files</dt><dd>{size(report.totals.chatFolders)}<small>Codex and OpenCode folders</small></dd></div>
      <div><dt>Leftovers</dt><dd>{size(leftoverBytes)}<small>{leftoverCount ? `${leftoverCount} folder${leftoverCount === 1 ? '' : 's'} no chat uses` : 'None'}</small></dd></div>
      <div><dt>Other research files</dt><dd>{size(report.totals.related)}<small>Not chats; listed below</small></dd></div>
    </dl>}
    {report && !report.complete && <p>Some folders held more files than one measurement reads; the sizes shown are lower bounds.</p>}
    {report && <div className="reader-background-actions">
      <button type="button" disabled={working || !chats.length} onClick={() => download(`${base}/chats/export`)}>Export all chats</button>
      {confirm === 'leftovers'
        ? <span className="chat-storage-confirm">Remove {leftoverCount} folder{leftoverCount === 1 ? '' : 's'} ({size(leftoverBytes)})? No saved chat uses them.
            <button type="button" disabled={working} onClick={() => void removeLeftovers()}>{busy === 'leftovers' ? 'Removing…' : 'Remove'}</button>
            <button type="button" className="chat-storage-quiet" onClick={() => setConfirm(null)}>Cancel</button></span>
        : <button type="button" disabled={working || !leftoverCount} onClick={() => setConfirm('leftovers')}>Remove leftovers</button>}
      {confirm === 'all'
        ? <span className="chat-storage-confirm">Move all {plural(chats.length, 'chat')} to Trash? You can restore them from the Recycle Bin.
            <button type="button" className="chat-storage-danger" disabled={working} onClick={() => void remove('all')}>{busy === 'delete' ? 'Moving…' : 'Move all to Trash'}</button>
            <button type="button" className="chat-storage-quiet" onClick={() => setConfirm(null)}>Cancel</button></span>
        : <button type="button" className="chat-storage-danger" disabled={working || !chats.length} onClick={() => setConfirm('all')}>Move all chats to Trash…</button>}
    </div>}
    {inTrash.length > 0 && <p className="chat-storage-trash">In Trash: {plural(inTrash.length, 'chat')}, {size(report?.totals.trash ?? 0)}. {inTrash.length === 1 ? 'Restore it, or delete it and its files forever,' : 'Restore them, or delete them and their files forever,'} in the Recycle Bin.
      <button type="button" className="chat-storage-quiet" onClick={openTrash}>Open Recycle Bin</button></p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    {chats.length > 0 && <ul className="chat-storage-list" aria-label="Saved chats by size">
      {(all ? chats : chats.slice(0, SHOWN)).map(chat => <li key={chat.id}>
        <div className="chat-storage-row">
          <div className="chat-storage-name"><strong title={chat.title}>{chat.title}</strong>
            <small>{[chat.engines.map(engineName).join(' and ') || 'No thread files', `${chat.messageCount} message${chat.messageCount === 1 ? '' : 's'}`, day(chat.updatedAt), chat.archived ? 'Archived' : '', chat.inDrive ? 'In Google Drive' : ''].filter(Boolean).join(' · ')}</small></div>
          <span className="chat-storage-size">{size(bytes(chat))}</span>
          {confirm === chat.id
            ? <span className="chat-storage-confirm">Move this chat to Trash?
                <button type="button" className="chat-storage-danger" disabled={working} onClick={() => void remove([chat.id])}>{busy === 'delete' ? 'Moving…' : 'Move to Trash'}</button>
                <button type="button" className="chat-storage-quiet" onClick={() => setConfirm(null)}>Cancel</button></span>
            : <span className="chat-storage-actions">
                <button type="button" disabled={working} onClick={() => download(`/api/connectors/research/conversations/${encodeURIComponent(chat.id)}/export`)} aria-label={`Export ${chat.title}`}>Export</button>
                <button type="button" disabled={working} onClick={() => setConfirm(chat.id)} aria-label={`Move ${chat.title} to Trash`}>Delete</button></span>}
        </div>
      </li>)}
    </ul>}
    {chats.length > SHOWN && <button type="button" className="chat-storage-quiet" onClick={() => setAll(value => !value)}>{all ? 'Show the largest only' : `Show all ${chats.length} chats`}</button>}
    {report && <details><summary>Other research files ({size(report.totals.related)})</summary>
      <ul className="chat-storage-related">{report.related.map(item => <li key={item.id}><span>{item.label}</span><span className="chat-storage-size">{size(item.bytes)}</span><small>{item.note}</small></li>)}</ul>
    </details>}
    <p className="chat-storage-note">Google Drive backups keep the saved chats, research tasks and each chat's Codex thread files with Memory, in the same encrypted backup (External Apps → Google Drive). Chats that nobody opened for 30 days can wait in Google Drive: turn that on in Unified Files → Data health. OpenCode keeps the app's threads in its own database; an export holds their questions and answers.</p>
  </section>;
}
