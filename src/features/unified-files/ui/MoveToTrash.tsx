import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { WorldMemoryObject } from '../../../types/worldMemory';
import { memoryOriginLabel } from '../../../shared/memoryOriginLabel';
import { useAppStore } from '../../../store/useAppStore';
import { formatBytes } from '../../ask-ai/ui/research/chatStorageClient';
import { moveRecordsToTrash, restoreFromTrash, type KeptRecord } from '../../recycle-bin/ui/memoryTrashClient';
import { ALL, amountOf, FILES, useSavedWork } from '../../recycle-bin/ui/useSavedWork';

/** Why chosen records stay, in words. */
function keptWords(kept: KeptRecord[]) {
  const count = (reason: KeptRecord['reason']) => kept.filter(item => item.reason === reason).length;
  const news = count('news'), other = count('other-owner'), made = count('made-from-sources');
  return [news && `${amountOf(news, 'news article')} ${news === 1 ? 'stays' : 'stay'}: Global Feed keeps the news.`,
    other && `${amountOf(other, 'record')} ${other === 1 ? 'stays' : 'stay'} with the feature that made ${other === 1 ? 'it' : 'them'}.`,
    made && `${amountOf(made, 'person, place, topic or publisher', 'people, places, topics or publishers')} ${made === 1 ? 'comes' : 'come'} from sources and ${made === 1 ? 'goes' : 'go'} when the sources go.`].filter(Boolean).join(' ');
}
const STAYS: Array<[KeptRecord['reason'], string, string, string, string]> = [
  ['news', 'news article', 'news articles', 'Global Feed keeps the news', 'Global Feed keeps the news'],
  ['other-owner', 'record', 'records', 'its own feature keeps it', 'their own features keep them'],
  ['made-from-sources', 'person, place, topic or publisher', 'people, places, topics or publishers', 'it goes when its sources go', 'they go when their sources go'],
  ['gone', 'record', 'records', 'already removed', 'already removed']];
/** One sentence before confirming: which records will not move, and why. One or two are named; more are counted. */
function staysWords(kept: KeptRecord[]) {
  const parts = STAYS.flatMap(([reason, one, many, why, whyMany]) => {
    const list = kept.filter(item => item.reason === reason); if (!list.length) return [];
    const which = list.length <= 2 && list.every(item => item.title) ? list.map(item => `“${item.title}”`).join(' and ') : amountOf(list.length, one, many);
    return [`${which} (${list.length === 1 ? why : whyMany})`];
  });
  return parts.length ? `Can’t be moved: ${parts.join(', ')}.` : '';
}
/** The second step of "Move to Trash": it first asks what can move, so nothing is offered that would stay. */
export function TrashConfirm({ records, label, onConfirm, onCancel }: { records: WorldMemoryObject[]; label: (count: number) => string; onConfirm: () => void; onCancel: () => void }) {
  const [check, setCheck] = useState<{ count: number; words: string } | null>(null);
  useEffect(() => {
    let live = true;
    // If the question fails, offer the move as chosen: the server still keeps what must stay, and says so.
    void moveRecordsToTrash(records.map(record => record.id), true)
      .then(done => { if (live) setCheck({ count: done.moved.length, words: staysWords(done.kept) }); }, () => { if (live) setCheck({ count: records.length, words: '' }); });
    return () => { live = false; };
  }, []);
  return <>{check?.words && <span className="unified-library-trash-stays" role="status">{check.words}</span>}
    {/* When nothing can move the button stays, off, beside the reason, so the row does not jump. */}
    <button type="button" className="is-danger" disabled={!check?.count} onClick={onConfirm}>{!check ? 'Checking' : check.count ? label(check.count) : 'Move to Trash'}</button>
    <button type="button" onClick={onCancel}>Cancel</button></>;
}
interface Moved { text: string; ids: string[] }
/** Moves chosen records to Trash, each with its source file, and says what stays. One Undo puts them back. */
export function useMoveToTrash(onChanged: () => void) {
  const [busy, setBusy] = useState(false), [result, setResult] = useState<Moved | null>(null);
  const run = async (work: () => Promise<Moved | null>, failed: string) => {
    setBusy(true);
    try { setResult(await work()); onChanged(); } catch (reason) { setResult({ text: reason instanceof Error ? reason.message : failed, ids: [] }); }
    finally { setBusy(false); }
  };
  const move = (records: WorldMemoryObject[]) => run(async () => {
    const done = await moveRecordsToTrash(records.map(record => record.id));
    const what = done.moved.length === 1 ? `“${done.moved[0].title}” is in Trash${done.files ? ' with its file' : ''}.`
      : done.moved.length ? `${amountOf(done.moved.length, 'record')}${done.files ? ` and ${amountOf(done.files, 'file')}` : ''} moved to Trash.` : 'Nothing was moved.';
    const stopped = done.stopped ? `${amountOf(done.stopped.left, 'record')} did not move: ${done.stopped.reason}` : '';
    return { text: [what, keptWords(done.kept), stopped].filter(Boolean).join(' '), ids: done.moved.map(item => item.sourceId) };
  }, 'The records could not be moved to Trash.');
  const undo = () => run(async () => {
    let restored = 0;
    const ids = result?.ids ?? [];
    for (let at = 0; at < ids.length; at += 25) {
      try { restored += (await restoreFromTrash({ ids: ids.slice(at, at + 25) })).done; }
      // Undo stays there for the ones that did not come back.
      catch (error) { return { text: `${restored ? `${amountOf(restored, 'record')} restored. ` : ''}${amountOf(ids.length - at, 'record')} still in Trash: ${error instanceof Error ? error.message : 'the connection was lost.'}`, ids: ids.slice(at) }; }
    }
    return { text: `${amountOf(restored, 'record')} restored.`, ids: [] };
  }, 'The records could not be restored.');
  return { busy, result, move, undo, clear: () => setResult(null) };
}
export function TrashResult({ trash }: { trash: ReturnType<typeof useMoveToTrash> }) {
  if (!trash.result) return null;
  return <p className="unified-library-trash-result" role="status"><span>{trash.result.text}</span>
    {trash.result.ids.length > 0 && <button type="button" disabled={trash.busy} onClick={() => void trash.undo()}>Undo</button>}
    <button type="button" onClick={trash.clear}>Close</button></p>;
}

/** Everything the operator saved, moved to Trash at once, or one app or the files only (owner, 21 Dec 2026: "No easy way
 * to delete all files from unified memory into trash"). */
export default function MoveAllToTrash({ onMoved }: { onMoved: () => void }) {
  const { work, total, busy, moved, message, error, move, halt } = useSavedWork(onMoved), [confirm, setConfirm] = useState('');
  if (!work) return <p className="unified-library-clear" role="status">Counting what you saved…</p>;
  const amount = [work.files.count && `${amountOf(work.files.count, 'file')} (${formatBytes(work.files.bytes)})`, total && amountOf(total, 'record')].filter(Boolean).join(' and ');
  const row = (scope: string, name: string, detail: string, size: number, lead = false) => <li key={scope} data-lead={lead || undefined}>
    <span><strong>{name}</strong><small>{detail}</small></span>
    {busy === scope ? <span className="unified-library-clear-actions"><small role="status">Moved {moved.toLocaleString()} of {size.toLocaleString()}</small><button type="button" onClick={halt}>Stop</button></span>
      : confirm === scope ? <span className="unified-library-clear-actions"><button type="button" className="is-danger" onClick={() => { setConfirm(''); void move(scope); }}>Yes, move to Trash</button><button type="button" onClick={() => setConfirm('')}>Cancel</button></span>
      : <span className="unified-library-clear-actions"><button type="button" disabled={Boolean(busy)} aria-label={`Move ${name} to Trash`} onClick={() => setConfirm(scope)}><Trash2 size={14} aria-hidden="true"/>Move to Trash</button></span>}
  </li>;
  return <section className="unified-library-clear" aria-label="Move saved work to Trash">
    {!amount ? <p>You have no saved work in Unified Memory.</p> : <ul>
      {row(ALL, 'Everything you saved', `${amount}. The Recycle Bin can restore all of it.`, total + work.files.count, true)}
      {work.files.count > 0 && row(FILES, 'Files', `${amountOf(work.files.count, 'file')}, ${formatBytes(work.files.bytes)}, with their records`, work.files.count)}
      {work.apps.filter(app => app.sourceApp !== 'files' || app.count > work.files.count).map(app => row(app.sourceApp, memoryOriginLabel(app.sourceApp), amountOf(app.count, 'record'), app.count))}
    </ul>}
    {message && <p role="status">{message} <button type="button" onClick={() => useAppStore.getState().openWindow('recycle-bin', 'Recycle Bin')}>Open Recycle Bin</button></p>}
    {error && <p role="alert">{error}</p>}
    <p>News, connector records and analysis stay with the features that keep them. An app’s own copy of its work stays in that app.</p>
  </section>;
}
