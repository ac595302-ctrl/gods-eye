import React, { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUp, ChevronRight, FileText, Folder } from 'lucide-react';
import { SectionHead } from '../../../../shared/ui/hubParts';
import type { AgentCapabilities, AgentEngineId, AgentFileChange, AgentFileView, AgentFolderEntry, AgentItem, AgentReview as Review, AgentSessionSummary } from '../../../../shared/agentSessions';
import type { AgentClient } from './agentClient';
import AgentMenu from './AgentMenu';
import AgentTranscript, { Request, Stats, type ChatActions } from './AgentTranscript';
import { count, diffRows, fileName, noteMessage, type DiffRow } from './agentWords';
import { useAgentChat, words } from './useAgentChat';

type Props = { client: AgentClient; engine: AgentEngineId; name: string; chat: AgentSessionSummary; caps: AgentCapabilities | null; active: boolean; actions: ChatActions; requests: Array<Extract<AgentItem, { kind: 'approval' }>>; /** Changes when the files may have changed. */ revision: string; model: { model: string; effort?: string } | null; error: string; listControl: React.ReactNode; onBack(): void; onSend(text: string): void; onError(text: string): void; onSession(session: AgentSessionSummary): void };
const LIMIT = 500;

/** A review of every changed file (a2), with the terminal, a preview, the files and a side chat below it. */
export default function AgentReview(props: Props) {
  const { client, engine, name, chat, actions, revision, onError } = props;
  const [review, setReview] = useState<Review | null>(null), [problem, setProblem] = useState(''), [picked, setPicked] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { const owner = new AbortController(); client.review(engine, chat.id, owner.signal).then(value => { setReview(value); setProblem(''); }, error => { if (!owner.signal.aborted) setProblem(words(error, 'The changes are not available.')); }); return () => owner.abort(); }, [client, engine, chat.id, revision]);
  const files = review?.files ?? [], file = files.find(entry => entry.path === picked) ?? files[0];
  const decide = async (action: 'keep' | 'undo', chosen: AgentFileChange[]) => { setBusy(true); try { setReview(await client.decide(engine, chat.id, action, chosen.flatMap(entry => entry.version ? [{ path: entry.path, version: entry.version }] : []))); } catch (error) { onError(words(error, 'This did not work.')); client.review(engine, chat.id).then(setReview, () => undefined); } finally { setBusy(false); } };
  const where = review?.place === 'copy' ? `in a copy of ${review.project?.name ?? 'the project'}` : review?.project ? `in ${review.project.name}` : '', off = busy || actions.busy;
  const removeCopy = async () => { try { props.onSession(await client.removeCopy(engine, chat.id, true)); setReview(await client.review(engine, chat.id)); } catch (error) { onError(words(error, 'The copy was not removed.')); } };
  return <section className="agent-review" aria-label="Review changes">
    <header className="agent-review-head">{props.listControl}<button type="button" className="agent-icon" aria-label="Back to the chat" title="Back to the chat" onClick={props.onBack}><ArrowLeft size={18} strokeWidth={1.5} /></button><h2>Review changes</h2>
      {files.length > 0 && <><button type="button" className="ge-btn ge-btn-small" disabled={off} onClick={() => void decide('undo', files)}>Undo all</button><button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={off} onClick={() => void decide('keep', files)}>Keep all</button></>}</header>
    {props.error && <p className="agent-error agent-review-error" role="alert">{props.error}</p>}
    <div className="ge-card agent-review-card">
      <nav aria-label="Changed files">{files.map(entry => <button key={entry.path} type="button" aria-current={entry === file || undefined} title={entry.path} onClick={() => setPicked(entry.path)}>{fileName(entry.movedTo ?? entry.path)}<Stats file={entry} /></button>)}
        <p className="agent-quiet">{files.length ? `${count(files.length, 'file')}, ${where}` : where ? `Looks ${where}` : ''}</p>
        {review?.copy && <><p className="agent-quiet agent-branch">Branch {review.copy.branch}</p>
          <AgentMenu label="Remove the copy" className="agent-list-link" disabled={off} button="Remove the copy">{close => <div className="agent-menu-sure"><strong>Remove the copy?</strong><p>{files.length ? `${count(files.length, 'changed file')} that you did not keep ${files.length === 1 ? 'goes' : 'go'} with it. ` : ''}The project stays as it is. The chat can then only read.</p><div><button type="button" className="ge-btn ge-btn-small ge-btn-danger" onClick={() => { close(); void removeCopy(); }}>Remove</button><button type="button" className="ge-btn ge-btn-small" onClick={close}>Cancel</button></div></div>}</AgentMenu></>}</nav>
      <div className="agent-review-diff">{file ? <><Numbered key={`${file.path}:${file.version}`} file={file} name={name} busy={actions.busy} onSend={props.onSend} /><footer><button type="button" className="ge-btn ge-btn-small" disabled={off} onClick={() => void decide('keep', [file])}>Keep {fileName(file.path)}</button><button type="button" className="ge-btn ge-btn-small" disabled={off} onClick={() => void decide('undo', [file])}>Undo {fileName(file.path)}</button></footer></>
        : <p className="agent-quiet agent-diff-none" role="status">{problem || review?.problem || (review ? 'No change waits for you.' : 'Reads the changes')}</p>}</div>
    </div>
    <Tools {...props} files={files} place={review?.copy ? 'In the copy' : 'In the project'} />
    {props.requests.length > 0 && <><SectionHead title={props.requests[0].request === 'command' ? 'Before it runs a command' : 'Before it goes on'} />{props.requests.map(item => <Request key={item.id} item={item} actions={actions} />)}</>}
  </section>;
}

/** Numbered lines. A press on a line leaves a note there for the engine. */
function Numbered({ file, name, busy, onSend }: { file: AgentFileChange; name: string; busy: boolean; onSend(text: string): void }) {
  const rows = useMemo(() => diffRows(file), [file]), [notes, setNotes] = useState<Record<number, string>>({}), [shown, setShown] = useState(LIMIT);
  const remove = (index: number) => setNotes(current => { const next = { ...current }; delete next[index]; return next; });
  if (!rows.length) return <p className="agent-quiet agent-diff-none">{file.binary ? 'This file is not text, so its change cannot be shown.' : 'There is no text to show for this change.'}</p>;
  return <div className="agent-numbered" role="group" aria-label={`Changes of ${file.path}`}>{rows.slice(0, shown).map((row, index) => <Fragment key={index}>{row.kind === 'gap' ? <div data-line="gap">{' '}</div>
    : <button type="button" data-line={row.kind} aria-label={`Line ${row.number}${row.kind === 'add' ? ', added' : row.kind === 'del' ? ', removed' : ''}: ${row.text}`} title={`Leave a note for ${name}`} onClick={() => setNotes(current => index in current ? current : { ...current, [index]: '' })}><i>{row.number}</i>{row.text || ' '}</button>}
    {index in notes && <Note row={row} value={notes[index]} name={name} busy={busy} onChange={value => setNotes(current => ({ ...current, [index]: value }))} onRemove={() => remove(index)} onSend={() => { onSend(noteMessage(file.path, row, notes[index])); remove(index); }} />}</Fragment>)}
    {rows.length > shown && <button type="button" className="agent-more" onClick={() => setShown(value => value + LIMIT)}>Show {count(Math.min(LIMIT, rows.length - shown), 'more line')}</button>}</div>;
}
function Note({ row, value, name, busy, onChange, onRemove, onSend }: { row: DiffRow; value: string; name: string; busy: boolean; onChange(value: string): void; onRemove(): void; onSend(): void }) {
  return <div className="agent-note"><textarea autoFocus rows={1} aria-label={`Note on line ${row.number}`} placeholder="What must change here?" value={value} onChange={event => onChange(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onRemove(); } }} />
    <div><button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={busy || !value.trim()} onClick={onSend}>Ask {name}</button><button type="button" className="ge-btn ge-btn-small" onClick={onRemove}>Remove</button></div></div>;
}

const TABS = ['Terminal', 'Preview', 'Files', 'Side chat'] as const;
type Tab = typeof TABS[number];
function Tools(props: Props & { files: AgentFileChange[]; place: string }) {
  const { client, engine, chat, caps, files } = props, folder = Boolean(chat.projectId), tabs = TABS.filter(tab => tab === 'Side chat' || folder && (tab !== 'Terminal' || caps?.terminal));
  const [tab, setTab] = useState<Tab>(tabs[0]), [preview, setPreview] = useState('');
  const page = preview || files.find(file => file.change !== 'delete' && /\.(html?|png|jpe?g|gif|webp|svg|avif)$/i.test(file.path))?.path || '';
  return <section className="ge-card agent-tools" aria-label="Tools">
    <header><div role="tablist" aria-label="Tools">{tabs.map(entry => <button key={entry} type="button" role="tab" aria-selected={entry === tab} tabIndex={entry === tab ? 0 : -1} onClick={() => setTab(entry)} onKeyDown={event => { const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0; if (!step) return; const next = tabs[(tabs.indexOf(entry) + step + tabs.length) % tabs.length]; setTab(next); (event.currentTarget.parentElement?.children[tabs.indexOf(next)] as HTMLElement | undefined)?.focus(); }}>{entry}</button>)}</div>{folder && <span className="agent-quiet">{props.place}</span>}</header>
    <div role="tabpanel" aria-label={tab}>
      {tab === 'Terminal' ? <Terminal client={client} engine={engine} chat={chat} /> : tab === 'Preview' ? <Preview client={client} engine={engine} id={chat.id} path={page} /> : tab === 'Files' ? <Files client={client} engine={engine} id={chat.id} onPreview={path => { setPreview(path); setTab('Preview'); }} /> : <SideChat {...props} />}
    </div>
  </section>;
}

/** The person's own command line in the copy. It starts with the first command and stops when this part closes. */
function Terminal({ client, engine, chat }: { client: AgentClient; engine: AgentEngineId; chat: AgentSessionSummary }) {
  const [text, setText] = useState(''), [line, setLine] = useState(''), [error, setError] = useState(''), shell = useRef<{ run(line: string): Promise<void>; close(): void } | null>(null), gone = useRef(false), log = useRef<HTMLDivElement>(null), past = useRef<string[]>([]), at = useRef(0);
  const prompt = `${chat.copy ? fileName(chat.copy.path) : 'copy'} %`, usable = chat.access === 'copy' && chat.copy;
  useEffect(() => { gone.current = false; return () => { gone.current = true; shell.current?.close(); shell.current = null; }; }, []);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [text]);
  if (!usable) return <p className="agent-quiet agent-diff-none">The terminal opens in the copy of a chat. Choose "Work in its copy" and send a message first.</p>;
  const add = (more: string) => setText(current => (current + more).slice(-200_000));
  const run = async () => {
    const command = line; if (!command.trim()) return;
    setLine(''); setError(''); past.current.push(command); at.current = past.current.length; add(`${text && !text.endsWith('\n') ? '\n' : ''}${prompt} ${command}\n`);
    try {
      if (!shell.current) { const opened = await client.terminal(engine, chat.id, add, () => { shell.current = null; }); if (gone.current) { opened.close(); return; } shell.current = opened; }
      await shell.current.run(command);
    } catch (reason) { setError(words(reason, 'The command did not start.')); }
  };
  return <div className="agent-terminal" ref={log}>{text && <pre aria-live="polite">{text.split('\n').map((row, index, all) => <span key={index}>{row.startsWith(`${prompt} `) ? <><b>{prompt}</b>{row.slice(prompt.length)}</> : row}{index < all.length - 1 ? '\n' : ''}</span>)}</pre>}
    <form onSubmit={event => { event.preventDefault(); void run(); }}><label><b>{prompt}</b><input aria-label="Command" spellCheck={false} autoComplete="off" value={line} onChange={event => setLine(event.target.value)} onKeyDown={event => { const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0; if (!step || !past.current.length) return; event.preventDefault(); at.current = Math.max(0, Math.min(past.current.length, at.current + step)); setLine(past.current[at.current] ?? ''); }} /></label></form>
    {error && <p className="agent-error" role="alert">{error}</p>}{!text && <p className="agent-quiet">It starts with your first command and stops when you close it. It stays in the copy and has no network.</p>}</div>;
}
function useFile(client: AgentClient, engine: AgentEngineId, id: string, path: string) {
  const [state, setState] = useState<{ path: string; view?: AgentFileView; error?: string }>({ path: '' });
  useEffect(() => { if (!path) return; const owner = new AbortController(); client.file(engine, id, path, owner.signal).then(view => setState({ path, view }), error => { if (!owner.signal.aborted) setState({ path, error: words(error, 'The file is not available.') }); }); return () => owner.abort(); }, [client, engine, id, path]);
  return state.path === path ? state : { path };
}
function FileView({ view }: { view: AgentFileView }) {
  if (view.kind === 'image') return <img className="agent-picture" src={`data:${view.mime};base64,${view.data}`} alt={view.path} />;
  // No script, no link out and no access to the app: the page is shown in a closed frame.
  if (view.kind === 'page') return <iframe className="agent-page" title={`Preview of ${view.path}`} sandbox="" referrerPolicy="no-referrer" srcDoc={view.text} />;
  return view.kind === 'text' ? <pre className="agent-file-text" tabIndex={0}>{view.text}</pre> : <p className="agent-quiet agent-diff-none">This file cannot be shown here.</p>;
}
function Preview({ client, engine, id, path }: { client: AgentClient; engine: AgentEngineId; id: string; path: string }) {
  const file = useFile(client, engine, id, path);
  if (!path) return <p className="agent-quiet agent-diff-none">No page or picture changed. Choose one in Files to see it here.</p>;
  return <><p className="agent-quiet agent-place">{path}</p>{file.error ? <p className="agent-error" role="alert">{file.error}</p> : file.view && <FileView view={file.view} />}</>;
}
function Files({ client, engine, id, onPreview }: { client: AgentClient; engine: AgentEngineId; id: string; onPreview(path: string): void }) {
  const [folder, setFolder] = useState(''), [open, setOpen] = useState(''), [entries, setEntries] = useState<AgentFolderEntry[] | null>(null), [error, setError] = useState(''), file = useFile(client, engine, id, open);
  useEffect(() => { const owner = new AbortController(); client.folder(engine, id, folder, owner.signal).then(value => { setEntries(value); setError(''); }, reason => { if (!owner.signal.aborted) setError(words(reason, 'The folder is not available.')); }); return () => owner.abort(); }, [client, engine, id, folder]);
  const parts = folder ? folder.split('/') : [], go = (path: string) => { setOpen(''); setFolder(path); }, inside = (name: string) => folder ? `${folder}/${name}` : name;
  return <div className="agent-folder"><nav aria-label="Folder"><button type="button" onClick={() => go('')}>All files</button>{parts.map((part, index) => <Fragment key={index}><ChevronRight size={13} strokeWidth={1.5} aria-hidden="true" /><button type="button" onClick={() => go(parts.slice(0, index + 1).join('/'))}>{part}</button></Fragment>)}{open && <><ChevronRight size={13} strokeWidth={1.5} aria-hidden="true" /><span>{fileName(open)}</span></>}</nav>
    {error || file.error ? <p className="agent-error" role="alert">{error || file.error}</p> : open ? file.view && <FileView view={file.view} /> : <ul>{entries?.map(entry => <li key={entry.name}><button type="button" onClick={() => entry.folder ? go(inside(entry.name)) : /\.(html?|png|jpe?g|gif|webp|svg|avif)$/i.test(entry.name) ? onPreview(inside(entry.name)) : setOpen(inside(entry.name))}>{entry.folder ? <Folder size={15} strokeWidth={1.5} aria-hidden="true" /> : <FileText size={15} strokeWidth={1.5} aria-hidden="true" />}{entry.name}</button></li>)}{entries && !entries.length && <li className="agent-quiet">This folder is empty.</li>}</ul>}</div>;
}
/** A second, read-only chat that looks at the same files. The main chat does not see it. */
function SideChat({ client, engine, name, chat, active, model, onError }: Props) {
  const [id, setId] = useState<string | null>(null), [draft, setDraft] = useState(''), [sending, setSending] = useState(false);
  const { transcript, begin, reply } = useAgentChat({ client, engine, id, active, onError });
  const running = transcript.run.state === 'running';
  const send = async (text: string) => {
    if (!text.trim() || !model || sending || running) return;
    setSending(true);
    try { let target = id; if (!target) { const made = await client.create(engine, { sideOf: chat.id }), opened = begin(made.id); setId(target = made.id); await opened; } await client.send(engine, target, { text: text.trim(), ...model, mode: 'default' }); setDraft(current => current === text ? '' : current); } catch (error) { onError(words(error, 'The message was not sent.')); } finally { setSending(false); }
  };
  const actions: ChatActions = { name, busy: true, onReply: (item, answer) => void reply(item, answer), onDecide: () => undefined, onAskChange: () => undefined, onContinue: () => void send('Continue.') };
  return <div className="agent-side"><AgentTranscript transcript={transcript} actions={actions} label="Side chat" empty={<p className="agent-quiet agent-diff-none">Ask about the files while the main chat goes on. It can only look and answer.</p>} />
    <form className="ge-composer ge-composer-line" onSubmit={event => { event.preventDefault(); void send(draft); }}><input aria-label="Message in the side chat" placeholder={`Ask ${name} on the side`} value={draft} onChange={event => setDraft(event.target.value)} />
      {running ? <button key="stop" type="button" className="ge-btn ge-btn-small" onClick={() => { if (id) void client.interrupt(engine, id).catch(error => onError(words(error, 'It did not stop. Try again.'))); }}>Stop</button> : <button key="send" type="submit" className="ge-composer-send" aria-label="Send in the side chat" disabled={!draft.trim() || !model || sending}><ArrowUp size={16} strokeWidth={1.5} /></button>}</form></div>;
}
