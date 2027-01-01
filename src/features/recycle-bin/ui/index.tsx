import FeedStorage from '../../settings/ui/FeedStorage';
import { DelayedReadStatus } from '../../../shared/ui/DelayedReadStatus';
import { noJson } from '../../../shared/noJson';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { isText, oneOf, useRememberedState } from '../../../platform/rememberedPlace';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { listenForMemoryChanges, invalidatedSources, isSeenMedia } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { useTrashRecordPage, useTrashVisibility } from './useTrashRecordPage';
import { AudioLines, Database, File, FileArchive, FileCode, FileText, Film, Image, MessageSquare, NotebookPen, RotateCcw, Search, SlidersHorizontal, Table2, Trash2, Workflow, X } from 'lucide-react';
import { useFileSystem } from '../../../hooks/useFileSystem';
import { DESTRUCTIVE_CONFIRM_PHRASE, isDestructiveConfirmMatch } from '../../../utils/destructiveConfirm';
import { changeTrashedChats, chatStorageBase, formatBytes, plural, storageCall, type ChatStorageChat, type ChatStorageReport } from '../../ask-ai/ui/research/chatStorageClient';
import type { RetainedOriginal } from '../../../platform/workspace/shared/originals';
import { originalContentUrl } from '../../../platform/workspace/client/originalClient';
import { memoryOriginLabel } from '../../../shared/memoryOriginLabel';
import { deleteFromTrash, restoreFromTrash, trashBatchNotice, trashReadDenied, trashVersionValid, type TrashSelection } from './memoryTrashClient';
import { takeFromLocalTrash, withLocalTrashLock, useLocalTrash, type LocalTrashEntry } from '../runtime/localTrash';
import { restoreLocalTrash } from '../runtime/localTrashRestore';
import type { Flow } from '../../automation/runtime/flowModel';
import { storedNotepadPictures } from '../../../store/notepadPictures';
import { isPictureAddress, valuePreview, type ItemPreview } from '../../../shared/itemPreview';
import TrashPreview from './TrashPreview';
import './recycleBin.css';

/** One Trash (3 Dec 2026): chats, saved files, originals and Unified Memory records the operator removed wait here until
 * they are restored or deleted forever. One compact list with a type filter; Restore puts an item back with its Memory links.
 * A row shows its picture, or an icon of its kind; a press on it opens what the item holds beside the list (21 Dec 2026). */
type Kind = 'chat' | 'item' | 'file' | 'original' | 'record';
type Filter = 'all' | Kind;
interface Item { key: string; version: string; kind: Kind; name: string; meta: string; at: number; icon?: typeof FileText; thumb?: string; preview: (signal: AbortSignal) => Promise<ItemPreview>; restore: () => void; remove: () => void }
const KINDS: Array<{ id: Kind; label: string; one: string; icon: typeof FileText }> = [
  { id: 'chat', label: 'Chats', one: 'Chat', icon: MessageSquare },
  { id: 'item', label: 'App items', one: 'App item', icon: NotebookPen },
  { id: 'file', label: 'Saved files', one: 'Saved file', icon: FileText },
  { id: 'original', label: 'Originals', one: 'Original', icon: File },
  { id: 'record', label: 'Memory records', one: 'Memory record', icon: Database },
];
const kindOf = (kind: Kind) => KINDS.find(entry => entry.id === kind)!;
const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?)$/i;
/** The icon of a file's kind, by its type or its name. */
function fileIcon(name: string, type: string) {
  if (type.startsWith('image/') || PICTURE.test(name) || /\.svg$/i.test(name)) return Image;
  if (type.startsWith('audio/')) return AudioLines;
  if (type.startsWith('video/')) return Film;
  if (/\.(?:xlsx?|xlsm|ods|csv|tsv)$/i.test(name)) return Table2;
  if (/\.(?:zip|gz|tgz|tar|7z|rar)$/i.test(name)) return FileArchive;
  if (/\.(?:[cm]?[jt]sx?|json|py|rb|go|rs|java|c|h|cpp|cs|php|sh|sql|css|html?|xml|ya?ml|toml)$/i.test(name)) return FileCode;
  return FileText;
}
const day = (at: number) => Number.isFinite(at) ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
const engineName = (engine: string) => engine === 'opencode' ? 'OpenCode' : 'Codex';
const trashed = (report: ChatStorageReport) => report.chats.filter(chat => chat.trashedAt);
// Older saves name their app in capitals ("ECHO MEMOS"); those read like the app's own name.
const savedBy = (app: string) => memoryOriginLabel(/^[A-Z ]+$/.test(app) ? app.toLowerCase().replace(/ /g, '-') : app);
const count = (value: number, capped = false) => `${value.toLocaleString()}${capped ? '+' : ''}`;

const readPreview = async (url: string, signal: AbortSignal): Promise<ItemPreview> => {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal }), value = await response.json().catch(noJson);
  if (!response.ok) throw Object.assign(new Error(value.error || 'This item could not be read.'), { status: response.status });
  return value;
};
const originalPreview = (id: string, signal: AbortSignal) => readPreview(`/api/workspace/originals/${encodeURIComponent(id)}/preview`, signal);
/** A saved file carries its content, or names the kept file that holds it. */
const savedFilePreview = (data: unknown, signal: AbortSignal) => {
  const id = (data as { originalId?: unknown } | null)?.originalId;
  return typeof id === 'string' && id ? originalPreview(id, signal) : Promise.resolve(valuePreview(data));
};
/** A note's pictures and words, or a screener's fields, as they were saved. */
const localPreview = async (entry: LocalTrashEntry, signal: AbortSignal): Promise<ItemPreview> => {
  if (entry.kind === 'flow') return import('../../automation/runtime/flowModel').then(({ describeWhen, stepSentence }) => {
    const flow = (entry.payload as { flow?: Flow } | null)?.flow;
    return flow ? { show: 'fields' as const, text: flow.steps.map((step, index) => `${index + 1}. ${stepSentence(step)}`).join('\n'), fields: [{ name: 'Runs', value: describeWhen(flow.when) }] } : { show: 'none' as const, note: 'This workflow is empty.' };
  });
  const note = entry.payload as { body?: string; attachments?: Array<{ id?: string; name: string; dataUrl?: string; stored?: boolean }>; tags?: string[] } | null;
  if (entry.kind !== 'note' || !note) return valuePreview(entry.payload);
  const files = note.attachments ?? [], fields = [{ name: 'Attachments', value: files.map(file => file.name).join(', ') }, { name: 'Tags', value: (note.tags ?? []).join(', ') }].filter(field => field.value);
  const text = note.body?.trim();
  let image = files.map(file => file.dataUrl).find(isPictureAddress);
  const stored = files.find(file => file.stored && file.id);
  if (!image && stored?.id) {
    try {
      const value = (await storedNotepadPictures([stored.id], signal)).get(stored.id);
      if (isPictureAddress(value)) image = value;
      else fields.push({ name: 'Preview', value: 'This picture is missing from this device.' });
    } catch {
      signal.throwIfAborted();
      throw new Error('Pictures are unavailable. Retry the preview to read this note.');
    }
  }
  return text || image || fields.length ? { show: 'fields', ...(text ? { text } : {}), ...(image ? { image } : {}), ...(fields.length ? { fields } : {}) } : { show: 'none', note: 'This note is empty.' };
};

async function originalRequest(original: RetainedOriginal, action: 'restore' | 'delete') {
  const id = encodeURIComponent(original.id);
  const response = await fetch(action === 'restore' ? `/api/workspace/originals/${id}/restore` : `/api/workspace/originals/${id}`, {
    method: action === 'restore' ? 'POST' : 'DELETE', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({expectedTrashAt:original.trashedAt,...(action==='delete'?{sha256:original.sha256}:{})}) });
  const value = await response.json().catch(noJson);
  if (!response.ok || (action==='delete' ? value.removed!==true : value.original?.id!==original.id || value.original.trashedAt)) throw new Error(value.error || `“${original.name}” could not be changed.`);
}

/** The item's own picture, or the icon of its kind while there is none. */
function Tile({ icon: Icon, thumb }: { icon: typeof FileText; thumb?: string }) {
  const [failed, setFailed] = useState(false);
  return <span className="recycle-bin-kind">{thumb && !failed ? <img src={thumb} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} /> : <Icon size={18} strokeWidth={1.7} aria-hidden="true" />}</span>;
}

export default function RecycleBin() {
  const { trashFiles, restoreFile, permanentlyDeleteFile } = useFileSystem(true);
  const { entries: localItems, error: localError, refresh: rereadLocal } = useLocalTrash();
  // Its place comes back after another feature was open (owner, 6 Dec 2026: every feature keeps its last view).
  const [hasFeedTrash,setHasFeedTrash] = useState(false);
  const [filter, setFilter] = useRememberedState<Filter>('recycle-bin:filter', 'all', oneOf(['all', 'chat', 'item', 'file', 'original', 'record'] as const)), [app, setApp] = useRememberedState('recycle-bin:app', '', isText), [query, setQuery] = useRememberedState('recycle-bin:query', '', isText);
  const owner = useOwnerWindow(), visible = useTrashVisibility();
  const visibleRef = useRef(visible); visibleRef.current = visible;
  const memory = useTrashRecordPage(app, visible);
  const {records, next, counts, pending: readingMore} = memory;
  const [chats, setChats] = useState<ChatStorageChat[] | null>(null);
  const [originals, setOriginals] = useState<RetainedOriginal[] | null>(null);
  const [readError, setReadError] = useState(''), [readPending, setReadPending] = useState(false);
  const [busy, setBusy] = useState(''), [progressText, setProgressText] = useState(''), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null), [phrase, setPhrase] = useState('');
  const [acting, setActing] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [renderCount, setRenderCount] = useState(100);
  const mounted = useRef(true), stop = useRef(false), rows = useRef<HTMLUListElement>(null);
  const action = useRef(false);
  const readOwner = useRef<AbortController | undefined>(undefined);
  const readOthers = useCallback(async (retire = false) => {
    if (!visibleRef.current) return;
    readOwner.current?.abort();
    const request = new AbortController(); readOwner.current = request;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
    if (retire) { setChats(null); setOriginals(null); }
    setReadPending(true); setReadError('');
    const [report, list] = await Promise.allSettled([
      storageCall<ChatStorageReport>(`${chatStorageBase}/trash`, undefined, signal),
      storageCall<{ originals: RetainedOriginal[] }>('/api/workspace/originals', undefined, signal)]);
    if (!mounted.current || request.signal.aborted || !visibleRef.current || readOwner.current !== request) return;
    setReadPending(false);
    if (report.status === 'fulfilled') setChats(trashed(report.value));
    else if (trashReadDenied(report.reason)) setChats(null);
    if (list.status === 'fulfilled') setOriginals(list.value.originals.filter(original => original.trashedAt));
    else if (trashReadDenied(list.reason)) setOriginals(null);
    const failed = [report.status === 'rejected' ? 'chats' : '', list.status === 'rejected' ? 'originals' : ''].filter(Boolean);
    setReadError(failed.length ? `Trash could not read its ${failed.join(', ')}.` : '');
  }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; stop.current = true; readOwner.current?.abort(); }; }, []);
  useEffect(() => {
    if (!visible) {
      readOwner.current?.abort(); readOwner.current = undefined;
      setChats(null); setOriginals(null); setReadPending(false); setOpen(null); setConfirm(null); return;
    }
    void readOthers(true);
    let timer: number | undefined;
    const invalidate = (event: Event) => {
      if (isSeenMedia(event)) return;
      if (invalidatedSources(event) && (event as CustomEvent).detail?.kind !== 'policy') return;
      setOpen(null); setConfirm(null); setPreviewEpoch(value => value + 1);
      setChats(null); setOriginals(null);
      readOwner.current?.abort();
      owner.clearTimeout(timer);
      timer = owner.setTimeout(() => { if (!action.current) void readOthers(true); }, 150);
    };
    const focus = () => { if (!action.current) { setPreviewEpoch(value => value + 1); void readOthers(); } };
    const release = listenForMemoryChanges();
    window.addEventListener('world-memory:invalidated', invalidate);
    owner.addEventListener('focus', focus);
    return () => { readOwner.current?.abort(); owner.clearTimeout(timer); release(); window.removeEventListener('world-memory:invalidated', invalidate); owner.removeEventListener('focus', focus); };
  }, [visible, owner, readOthers]);
  const load = async () => { setPreviewEpoch(value => value + 1); await Promise.all([readOthers(), memory.reload()]); };
  const more = () => memory.more();
  const run = async (label: string, work: () => Promise<string>) => {
    if (action.current) return;
    action.current = true;
    setBusy(label); setError(''); setMessage(''); setProgressText(''); stop.current = false;
    readOwner.current?.abort();
    try { const done = await work(); if (mounted.current) setMessage(done); }
    catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'The request did not complete.'); }
    finally {
      action.current = false;
      if (mounted.current) { setBusy(''); setActing(''); setProgressText(''); setConfirm(null); setPhrase(''); void load(); }
    }
  };
  const progress = (verb: string) => (done: number) => { if (mounted.current) setProgressText(`${verb} ${done.toLocaleString()}…`); };

  const chatAction = (action: 'restore' | 'delete', list: ChatStorageChat[]) => run(action, async () => {
    const value = await changeTrashedChats(action, list);
    if (mounted.current) setChats(trashed(value.report));
    return action === 'restore' ? `Restored ${plural(value.restored ?? 0, 'chat')}.` : `Deleted ${plural(value.deleted ?? 0, 'chat')} and ${value.deleted === 1 ? 'its' : 'their'} thread files forever.`;
  });
  const originalAction = (list: RetainedOriginal[], action: 'restore' | 'delete') => run(action, async () => {
    const failed: string[] = []; let done = 0;
    for (const original of list) {
      if (stop.current) break;
      try { await originalRequest(original, action); done++; if (mounted.current) setOriginals(values => (values ?? []).filter(item => item.id !== original.id)); }
      catch { failed.push(`“${original.name}”`); }
    }
    return `${action === 'restore' ? 'Restored' : 'Deleted forever:'} ${done === 1 && list.length === 1 ? `“${list[0].name}”` : plural(done, 'file')}.${failed.length ? ` Not changed: ${failed.join(', ')}.` : ''}`;
  });
  const fileAction = (list: Array<{ id: string; name: string }>, action: 'restore' | 'delete') => run(action, async () => {
    const kept: string[] = [], reasons = new Set<string>();let done=0;
    for (const file of list) {
      if(stop.current)break;
      const problem = await (action==='delete'?permanentlyDeleteFile(file.id):restoreFile(file.id));
      if (problem) { kept.push(`“${file.name}”`); reasons.add(problem); }else done++;
    }
    const verb = action === 'restore' ? 'Restored' : 'Deleted forever:';
    const still = [kept.length ? `Still in Trash: ${kept.join(', ')}. ${[...reasons].join(' ')}` : '',stop.current?'Stopped before the end.':''].filter(Boolean).join(' ');
    if (!done) throw new Error(still||'Stopped before changing a file.');
    return [list.length === 1 ? `${verb} “${list[0].name}”.` : `${verb} ${plural(done, 'saved file')}.`, still].filter(Boolean).join(' ');
  });
  const itemAction = (ids: string[], action: 'restore' | 'delete') => run(action, async () => {
    if (action === 'delete') { const gone = await withLocalTrashLock(() => takeFromLocalTrash(ids)); return gone.length === 1 ? `Deleted forever: “${gone[0].title}”.` : `Deleted forever: ${plural(gone.length, 'app item')}.`; }
    const result = await restoreLocalTrash(ids);
    return `Restored ${plural(result.restored, 'app item')}.${result.reasons.length ? ` ${result.reasons.join(' ')}` : ''}`;
  });
  const recordAction = (selection: TrashSelection, action: 'restore' | 'delete') => run(action, async () => {
    const result = await (action === 'restore' ? restoreFromTrash : deleteFromTrash)(selection, progress(action === 'restore' ? 'Restoring' : 'Deleting'), () => stop.current);
    return `${action === 'restore' ? 'Restored' : 'Deleted forever:'} ${plural(result.done, 'Memory record')}.${trashBatchNotice(result) ? ` ${trashBatchNotice(result)}` : ''}`;
  });

  const items: Item[] = [
    ...(chats ?? []).map(chat => ({ key: `chat:${chat.id}`, version: chat.trashVersion ?? '', kind: 'chat' as const, name: chat.title, at: Date.parse(chat.trashedAt!),
      meta: [chat.engines.map(engineName).join(' and '), plural(chat.messageCount, 'message'), formatBytes(chat.recordBytes + chat.folderBytes)].filter(Boolean).join(' · '),
      preview: signal => chat.trashVersion
        ? readPreview(`${chatStorageBase}/trash/${encodeURIComponent(chat.id)}?trashVersion=${encodeURIComponent(chat.trashVersion)}`, signal)
        : Promise.reject(new Error('Refresh Trash to verify this chat.')),
      restore: () => void chatAction('restore', [chat]), remove: () => void chatAction('delete', [chat]) })),
    ...localItems.map(entry => ({ key: `item:${entry.id}`, version: String(entry.trashedAt), kind: 'item' as const, name: entry.title, at: entry.trashedAt, meta: entry.detail, icon: entry.kind === 'screener' ? SlidersHorizontal : entry.kind === 'flow' ? Workflow : NotebookPen,
      preview: signal => localPreview(entry, signal),
      restore: () => void itemAction([entry.id], 'restore'), remove: () => void itemAction([entry.id], 'delete') })),
    ...trashFiles.map(file => ({ key: `file:${file.id}`, version: `${file.timestamp}:${file.memoryLifecycle?.state ?? 'local'}`, kind: 'file' as const, name: file.name, at: file.timestamp, meta: savedBy(file.sourceApp), icon: fileIcon(file.name, file.type), ...(isPictureAddress(file.data) ? { thumb: file.data } : {}),
      preview: signal => savedFilePreview(file.data, signal),
      restore: () => void fileAction([file], 'restore'), remove: () => void fileAction([file], 'delete') })),
    ...(originals ?? []).map(original => ({ key: `original:${original.id}`, version: `${original.trashedAt}:${original.sha256}`, kind: 'original' as const, name: original.name, at: Date.parse(original.trashedAt!), meta: formatBytes(original.bytes), icon: fileIcon(original.name, original.mimeType),
      // Lens deliberately refuses trashed originals. Use the original owner's
      // checked read for small ordinary browser-drawable pictures only; larger
      // or protected originals remain icons until their explicit preview opens.
      ...(!original.role && !original.mapParent && !original.buildingView && original.bytes <= 1024 * 1024 && /^image\/(?:png|jpeg|gif|webp|avif|bmp)$/.test(original.mimeType)
        ? { thumb: originalContentUrl(original.id) } : {}), preview: signal => originalPreview(original.id, signal),
      restore: () => void originalAction([original], 'restore'), remove: () => void originalAction([original], 'delete') })),
    ...(records ?? []).filter(record=>filter==='record'||!trashFiles.some(file=>(file.sourceApp==='ECHO MEMOS'||file.sourceApp==='echo-memos')&&file.memoryLifecycle?.state==='trashed'&&file.memoryLifecycle.matchesLocal===true&&record.sourceId==='wm_app_data_files_'+file.id)).map(record => ({ key: `record:${record.sourceId}`, version: record.version, kind: 'record' as const, name: record.title, at: Date.parse(record.deletedAt), meta: memoryOriginLabel(record.sourceApp),
      preview: signal => trashVersionValid(record) ? readPreview(`/api/world-memory/restorable-records/preview?id=${encodeURIComponent(record.sourceId)}&expectedVersion=${encodeURIComponent(record.version)}`, signal) : Promise.reject(new Error('Refresh Trash to verify this record.')),
      restore: () => trashVersionValid(record) ? void recordAction({ ids: [record.sourceId], expectedVersion: record.version }, 'restore') : setError('Refresh Trash to verify this record.'),
      remove: () => trashVersionValid(record) ? void recordAction({ ids: [record.sourceId], expectedVersion: record.version }, 'delete') : setError('Refresh Trash to verify this record.') })),
  ].sort((a, b) => b.at - a.at);

  // The record count is exact once every page is loaded; before that it comes from the bounded server count.
  const mirrored=(records??[]).filter(record=>trashFiles.some(file=>(file.sourceApp==='ECHO MEMOS'||file.sourceApp==='echo-memos')&&file.memoryLifecycle?.state==='trashed'&&file.memoryLifecycle.matchesLocal===true&&record.sourceId==='wm_app_data_files_'+file.id)).length;
  // The bounded server counts include some withdrawn records which fail the live restore checks.
  // The list therefore reports verified records seen, with a continuation marker until the scan ends.
  const recordTotal = Math.max(0,(records?.length ?? 0)-(filter==='record'?0:mirrored));
  const recordCapped = Boolean(next);
  const totals: Record<Kind, number> = { chat: chats?.length ?? 0, item: localItems.length, file: trashFiles.length, original: originals?.length ?? 0, record: recordTotal };
  const total = totals.chat + totals.item + totals.file + totals.original + totals.record;
  const loading = readPending || readingMore || (!readError && (chats === null || originals === null)) || (!memory.error && records === null), known = useRef(false);
  if (!loading) known.current = true;
  const needle = query.trim().toLocaleLowerCase();
  const matching = visible ? items.filter(item => (filter === 'all' || item.kind === filter) && (!needle || `${item.name} ${item.meta}`.toLocaleLowerCase().includes(needle))) : [];
  const shown = matching.slice(0, renderCount);
  useEffect(() => { setRenderCount(100); setOpen(null); setConfirm(null); }, [filter, app, query]);
  useEffect(() => { if (open && !matching.some(item => item.key === open)) { setOpen(null); setConfirm(null); } }, [open, matching]);
  const scope: Kind[] = filter === 'all' ? ['chat', 'item', 'file', 'original', 'record'] : [filter];
  const inScope = scope.filter(kind => totals[kind] > 0 || kind === 'record' && Boolean(next));
  const working = Boolean(busy) || !visible;
  const unconfirmed = loading || Boolean(memory.error || readError || localError);
  const opened = open ? shown.find(item => item.key === open) : undefined;
  const metaOf = (item: Item) => [filter === 'all' || item.key === open ? kindOf(item.kind).one : '', item.meta].filter(Boolean).join(' · ');
  const openRow = (index: number) => { const item = shown[index]; if (!item) return; setOpen(item.key); setConfirm(null); rows.current?.querySelectorAll<HTMLElement>('.recycle-bin-open')[index]?.focus(); };
  const closePreview = () => { const at = shown.findIndex(item => item.key === open); setOpen(null); setConfirm(null); owner.requestAnimationFrame(() => rows.current?.querySelectorAll<HTMLElement>('.recycle-bin-open')[at]?.focus()); };
  // With a preview open, the arrows walk through the list and Escape closes it.
  const keys = (event: React.KeyboardEvent) => {
    if (!opened) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePreview(); return; }
    if (!(event.target as HTMLElement).classList.contains('recycle-bin-open')) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); openRow(shown.indexOf(opened) + (event.key === 'ArrowDown' ? 1 : -1)); }
  };

  // Retire a review of the group as soon as its visible identities change.
  // Leave typing and unrelated refreshes alone while the set is stable.
  const groupIdentity=()=>JSON.stringify([filter,app,next,items.filter(row=>scope.includes(row.kind)).map(row=>[row.key,row.version])]);
  const confirmingGroup=Boolean(confirm?.startsWith('group:')&&confirm==='group:'+groupIdentity());
  useEffect(()=>{
    if(confirm?.startsWith('group:')&&!confirmingGroup){setPhrase('');setConfirm(null);}
  },[confirm,confirmingGroup]);
  const deleteScope = () => {
    if (!isDestructiveConfirmMatch(phrase)) return;
    void run('empty', async () => {
      const done: string[] = [], problems: string[] = [];
      if (scope.includes('chat') && chats?.length) {
        const value = await changeTrashedChats('delete', chats);
        done.push(plural(value.deleted ?? 0, 'chat'));
      }
      if (scope.includes('item') && localItems.length) {
        try { const gone = await withLocalTrashLock(() => takeFromLocalTrash(localItems.map(entry => entry.id))); done.push(plural(gone.length, 'app item')); }
        catch { problems.push('app items'); }
      }
      if(scope.includes('file')&&trashFiles.length){
        let removed=0;for(const file of trashFiles){if(stop.current)break;const why=await permanentlyDeleteFile(file.id);
          if(why)problems.push(`“${file.name}”: ${why}`);else removed++;}
        if(removed)done.push(plural(removed,'saved file'));
      }
      if (scope.includes('original')) {
        let removed = 0;
        for (const original of originals ?? []) { if (stop.current) break; try { await originalRequest(original, 'delete'); removed++; } catch { problems.push(`“${original.name}”`); } }
        if (removed) done.push(plural(removed, 'original'));
      }
      if (scope.includes('record') && (totals.record || next)) {
        try {
          const result = await deleteFromTrash(app ? { sourceApp: app } : { all: true }, progress('Deleting'), () => stop.current);
          if (result.done) done.push(plural(result.done, 'Memory record'));
          if (trashBatchNotice(result)) problems.push(trashBatchNotice(result));
        } catch(error) { problems.push(error instanceof Error?error.message:'Memory could not confirm the deletions.'); }
      }
      const stopped = stop.current;
      return `Deleted forever: ${done.join(', ') || 'nothing'}.${problems.length ? ` Not deleted: ${problems.join(', ')}.` : ''}${stopped ? ' Stopped before the end.' : ''}`;
    });
  };
  const restoreScope = () => {
    if (filter === 'chat') void chatAction('restore', chats ?? []);
    else if (filter === 'item') void itemAction(localItems.map(entry => entry.id), 'restore');
    else if (filter === 'file') void fileAction(trashFiles, 'restore');
    else if (filter === 'original') void originalAction(originals ?? [], 'restore');
    else if (filter === 'record') void recordAction(app ? { sourceApp: app } : { all: true }, 'restore');
  };
  // Rows of one app never stand under the name of another one while the next list is read.
  const chooseApp = (value: string) => { if (value === app) return; setOpen(null); setConfirm(null); setApp(value); };
  const chooseFilter = (value: Filter) => { setFilter(value); setConfirm(null); if (value !== 'record') chooseApp(''); };

  // A repeated deletion of the same ID must require its own confirmation.
  const identity = (item:Item)=>JSON.stringify([item.key,item.version]);
  const itemActions = (item: Item, words = false) => confirm === identity(item)
    ? <span className="recycle-bin-actions recycle-bin-ask">Delete forever?
        <button type="button" className="recycle-bin-danger" disabled={working || (item.kind === 'record' && readingMore)} onClick={item.remove}>{busy === 'delete' ? 'Deleting…' : 'Delete'}</button>
        <button type="button" onClick={() => setConfirm(null)}>Cancel</button></span>
    : <span className="recycle-bin-actions">
        <button type="button" disabled={working || (item.kind === 'record' && readingMore)} onClick={() => { setActing(item.key); item.restore(); }} aria-label={`Restore ${item.name}`}><RotateCcw size={13} aria-hidden="true" />{busy === 'restore' && acting === item.key ? 'Restoring…' : 'Restore'}</button>
        {words ? <button type="button" className="recycle-bin-danger" disabled={working} onClick={() => setConfirm(identity(item))}><Trash2 size={13} aria-hidden="true" />Delete forever</button>
          : <button type="button" className="recycle-bin-icon" disabled={working} onClick={() => setConfirm(identity(item))} aria-label={`Delete ${item.name} forever`} title="Delete forever"><X size={14} aria-hidden="true" /></button>}</span>;
  const scopeWords = inScope.map(kind => kind === 'chat' ? `${plural(totals.chat, 'chat')} with thread files`
    : kind === 'record' ? `${next ? 'all remaining' : count(totals.record, recordCapped)} Memory record${!next && totals.record === 1 ? '' : 's'}${app ? ` from ${memoryOriginLabel(app)}` : ''}`
    : plural(totals[kind], kind === 'item' ? 'app item' : kind === 'file' ? 'saved file' : 'original'));

  return <div className="recycle-bin">
    {visible && filter==='all' && <FeedStorage bin onTrash={setHasFeedTrash}/>}
    {/* An empty Trash has nothing to sort or search: the message stands alone. Until the first answer nobody knows, so the
        bar keeps its place unseen: it stood there and went. */}
    {visible && (loading || total > 0 || next || readError || memory.error || localError) && <div className="recycle-bin-bar" style={loading && !known.current ? { visibility: 'hidden' } : undefined}>
      <div className="recycle-bin-tabs ge-tabs" role="group" aria-label="Show in Trash">
        <button type="button" className="ge-tab" aria-pressed={filter === 'all'} onClick={() => chooseFilter('all')}>All<small>{loading ? '…' : count(total, recordCapped)}</small></button>
        {KINDS.map(kind => <button key={kind.id} type="button" className="ge-tab" aria-pressed={filter === kind.id} data-empty={!loading && !totals[kind.id] ? '' : undefined} onClick={() => chooseFilter(kind.id)}>{kind.label}<small>{loading ? '…' : count(totals[kind.id], kind.id === 'record' && recordCapped)}</small></button>)}
      </div>
      {(total > 0 || Boolean(query) || Boolean(next)) && <div className="recycle-bin-tools">
        <label className="recycle-bin-search"><Search size={14} aria-hidden="true" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search Trash" aria-label="Search Trash" /></label>
        <button type="button" disabled={working || loading} onClick={()=>void load()} aria-label="Refresh Trash"><RotateCcw size={14} aria-hidden="true" />Refresh</button>
        {filter !== 'all' && (totals[filter] > 0 || filter === 'record' && next) && <button type="button" disabled={working || unconfirmed} onClick={restoreScope}><RotateCcw size={14} aria-hidden="true" />{busy === 'restore' && !acting ? 'Restoring…' : 'Restore all'}</button>}
        {!confirmingGroup && <button type="button" className="recycle-bin-danger" disabled={working || unconfirmed || (!inScope.length && !next)} onClick={() => { setPhrase(''); setConfirm('group:'+groupIdentity()); }}>
          <Trash2 size={14} aria-hidden="true" />{filter === 'all' ? 'Empty Trash…' : 'Delete all forever…'}</button>}
      </div>}
    </div>}
    {filter === 'record' && ((counts?.apps.length ?? 0) > 1 || Boolean(app)) && <div className="recycle-bin-apps" role="group" aria-label="Memory records by app">
      <button type="button" aria-pressed={!app} onClick={() => chooseApp('')}>All apps</button>
      {(counts?.apps??[]).map(entry => <button key={entry.sourceApp} type="button" aria-pressed={app === entry.sourceApp} onClick={() => chooseApp(entry.sourceApp)}>{memoryOriginLabel(entry.sourceApp)}</button>)}
    </div>}

    {confirmingGroup && <div className="recycle-bin-confirm">
      <p>Delete forever {scopeWords.join(', ')}? This cannot be undone. Type <code>{DESTRUCTIVE_CONFIRM_PHRASE}</code> to confirm.</p>
      <input value={phrase} onChange={event => setPhrase(event.target.value)} placeholder={DESTRUCTIVE_CONFIRM_PHRASE} aria-label="Type DELETE to empty Trash" />
      <button type="button" className="recycle-bin-danger" disabled={working || unconfirmed || !isDestructiveConfirmMatch(phrase)} onClick={deleteScope}>{busy === 'empty' ? 'Deleting…' : 'Delete forever'}</button>
      <button type="button" onClick={() => { setConfirm(null); setPhrase(''); }}>Cancel</button>
    </div>}
    {progressText && <p className="recycle-bin-message" role="status">{progressText}<button type="button" onClick={() => { stop.current = true; }}>Stop</button></p>}
    {message && <p className="recycle-bin-message" role="status">{message}</p>}
    {localError && <p className="recycle-bin-message" role="alert">{localError} <button type="button" className="ge-btn ge-btn-small" onClick={rereadLocal}>Try again</button></p>}
    {(error || readError || memory.error) && <p className="recycle-bin-message" role="alert">{[error, readError, memory.error].filter(Boolean).join(' ')} <button type="button" className="ge-btn ge-btn-small" disabled={working} onClick={()=>void load()}>Retry</button></p>}

    {!visible ? <p className="recycle-bin-empty" role="status">Trash reads resume when this window is active.</p> : loading && !shown.length ? <DelayedReadStatus><p className="recycle-bin-empty" role="status">Reading Trash…</p></DelayedReadStatus>
      : hasFeedTrash && filter==='all' && !total && !next && !readError && !memory.error && !localError ? null
      : !shown.length ? <div className="recycle-bin-empty ge-start">
          <strong>{(readError || memory.error || localError) ? 'Some items could not be read' : next && (filter === 'all' || filter === 'record') ? 'Older Memory records remain' : total && needle ? 'Nothing matches your search' : filter === 'all' || !total ? 'Trash is empty' : `No ${kindOf(filter).label.toLowerCase()} in Trash`}</strong>
          {/* The search covers what is loaded, so it must not say that nothing matches while older records wait. */}
          {next && !memory.limitReached && (filter === 'all' || filter === 'record') && <><span>Only the newest {plural(records?.length ?? 0, 'Memory record')} {records?.length === 1 ? 'was' : 'were'} searched.</span><button type="button" className="ge-btn ge-btn-small" disabled={working || readingMore} onClick={() => void more()}>{readingMore ? 'Reading more…' : 'Search older records'}</button></>}
          {!total && !unconfirmed && !next && <span>What you delete in the app comes here first, and can be restored.</span>}</div>
      : <div className="recycle-bin-body" data-open={opened ? '' : undefined} onKeyDown={keys}>
        <ul className="recycle-bin-list" aria-label="Items in Trash" ref={rows}>{shown.map(item => <li key={item.key} data-open={item === opened ? '' : undefined}>
          <button type="button" className="recycle-bin-open" aria-expanded={item === opened} title={item === opened ? undefined : 'Preview'} onClick={() => item === opened ? closePreview() : (setOpen(item.key), setConfirm(null))}>
            <Tile key={item.version} icon={item.icon ?? kindOf(item.kind).icon} thumb={item.thumb} />
            <span className="recycle-bin-name"><strong>{item.name}</strong><small>{metaOf(item)}</small></span>
            <time className="recycle-bin-when" dateTime={Number.isFinite(item.at) ? new Date(item.at).toISOString() : undefined}>{day(item.at)}</time>
          </button>
          {!opened && itemActions(item)}
        </li>)}
          {matching.length > shown.length && <li className="recycle-bin-more"><button type="button" onClick={() => setRenderCount(value => value + 100)}>Show more items ({shown.length.toLocaleString()} of {matching.length.toLocaleString()} loaded)</button></li>}
          {memory.limitReached && <li className="recycle-bin-more">Loaded list limit reached. Choose a Memory app or refresh to narrow the list.</li>}
          {next && !memory.limitReached && (filter === 'all' || filter === 'record') && <li className="recycle-bin-more"><button type="button" disabled={working || readingMore} onClick={() => void more()}>{readingMore ? 'Reading more…' : 'Show more Memory records'}</button></li>}
        </ul>
        {opened && <TrashPreview key={`${opened.key}:${opened.version}:${memory.generation}:${previewEpoch}`} name={opened.name} meta={[metaOf(opened), Number.isFinite(opened.at) ? `in Trash since ${day(opened.at)}` : ''].filter(Boolean).join(' · ')} load={opened.preview} onClose={closePreview}>{itemActions(opened, true)}</TrashPreview>}
      </div>}
    {total > 0 && <p className="recycle-bin-foot">Restore puts an item back with its Unified Memory links. Delete forever cannot be undone.</p>}
  </div>;
}
