import React, { Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, PanelLeft, RefreshCw, X } from 'lucide-react';
import { lazy } from '../../../../platform/lazyView';
import { detailsMenu } from '../../../../shared/ui/closeOnOutside';
import type { ResearchAttachment, ResearchEngineStatus } from '../../../../shared/externalResearch';
import type { AgentAccessMode, AgentCapabilities, AgentEngineId, AgentEvent, AgentFileChange, AgentItem, AgentProject, AgentSessionSummary } from '../../../../shared/agentSessions';
import { httpAgentClient, type AgentClient, type AgentSend } from './agentClient';
import AgentComposer, { ACCESS_WORDS, ProjectMenu, UsageLine } from './AgentComposer';
import AgentList, { ChatMenu, type ChatMenuActions } from './AgentList';
import AgentProjectForm from './AgentProjectForm';
import AgentTranscript, { type ChatActions } from './AgentTranscript';
import { chatTitlePreview, count, ENGINE_NAMES } from './agentWords';
import { useAgentChat, words } from './useAgentChat';
import './agents.css';
const AgentOpening = lazy(() => import('./AgentOpening'));
const AgentReview = lazy(() => import('./AgentReview'));

const preferenceKey = (engine: AgentEngineId) => `godseye.agents.${engine}.selection`;
const listPreferenceKey = (engine: AgentEngineId) => `godseye.agents.${engine}.listOpen`;
const COMPACT_WIDTH = 920;
const none = () => undefined;
type Props = { engine: AgentEngineId; active: boolean; client?: AgentClient; onManageEngine?(): void; onAvailability?(state: 'connected' | 'unavailable'): void;
  /** A message prepared elsewhere (Report Studio's agent hand-off). It opens a new chat draft; the person reads it and presses Send. */
  prefill?: { text: string; sequence: number } };

/** Codex and OpenCode in one view. Opening it reads the status and the list; it starts no engine and no model. */
export default function AgentWorkspace({ engine, active, client = httpAgentClient, onManageEngine = none, onAvailability, prefill }: Props) {
  const name = ENGINE_NAMES[engine];
  const [caps, setCaps] = useState<AgentCapabilities | null>(null), [status, setStatus] = useState<ResearchEngineStatus | null>(null), [modelsError, setModelsError] = useState(''), [revision, setRevision] = useState(0);
  const [chats, setChats] = useState<AgentSessionSummary[]>([]), [projects, setProjects] = useState<AgentProject[]>([]), [cursor, setCursor] = useState<string>(), [listState, setListState] = useState<'loading' | 'ready' | 'failed'>('loading'), [listError, setListError] = useState('');
  const [search, setSearch] = useState(''), [archived, setArchived] = useState(false), [editing, setEditing] = useState<string | null>(null), [adding, setAdding] = useState(false);
  const [compact, setCompact] = useState(true), [drawerOpen, setDrawerOpen] = useState(false);
  const [wideListOpen, setWideListOpen] = useState(() => { try { return localStorage.getItem(listPreferenceKey(engine)) !== 'false'; } catch { return true; } });
  const workspace = useRef<HTMLDivElement>(null), listId = useId();
  // A narrow drawer is temporary navigation. It must not override the saved wide-layout choice.
  const listOpen = compact ? drawerOpen : wideListOpen;
  const setListOpen = (open: boolean) => {
    if (compact) setDrawerOpen(open);
    else { setWideListOpen(open); try { localStorage.setItem(listPreferenceKey(engine), String(open)); } catch { /* this view only */ } }
  };
  const focusListToggle = () => requestAnimationFrame(() => [...(workspace.current?.querySelectorAll<HTMLButtonElement>('.agent-list-toggle') ?? [])].find(button => button.getClientRects().length)?.focus());
  const closeList = () => { setListOpen(false); focusListToggle(); };
  useLayoutEffect(() => {
    const node = workspace.current; if (!node) return;
    const read = () => { if (node.clientWidth) setCompact(node.clientWidth <= COMPACT_WIDTH); };
    read();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : null; observer?.observe(node);
    return () => observer?.disconnect();
  }, [active, caps?.available]);
  const [selected, setSelected] = useState<string | null>(null), [draft, setDraft] = useState(''), drafts = useRef(new Map<string, string>());
  const [fresh, setFresh] = useState<{ projectId?: string; access: AgentAccessMode }>({ access: 'read' }), [plan, setPlan] = useState(false);
  const [selection, setSelection] = useState<{ model: string; effort?: string }>(() => { try { return { model: '', ...JSON.parse(localStorage.getItem(preferenceKey(engine)) || '{}') }; } catch { return { model: '' }; } });
  const [error, setError] = useState(''), [sending, setSending] = useState(false), [reviewing, setReviewing] = useState(false), [files, setFiles] = useState<ResearchAttachment[]>([]), [uploading, setUploading] = useState(0), [openModels, setOpenModels] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null), filter = useRef({ search, archived }); filter.current = { search, archived };

  const put = useCallback((rows: AgentSessionSummary[], removed: string[] = []) => setChats(current => {
    const { search: text, archived: kept } = filter.current, next = new Map(current.map(chat => [chat.id, chat]));
    for (const id of removed) next.delete(id);
    // While a search is open, a changed chat updates its own row only.
    for (const row of rows) if (Boolean(row.archived) !== kept) next.delete(row.id); else if (next.has(row.id) || !text) next.set(row.id, row);
    return [...next.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }), []);
  const onList = useCallback((events: AgentEvent[]) => { for (const event of events) if (event.type === 'sessions') put(event.sessions, event.removed); }, [put]);
  const { transcript, opening, stream, reconnect, begin, reply } = useAgentChat({ client, engine, id: selected, active, onSession: row => put([row]), onList, onError: setError });

  useEffect(() => {
    if (!active) return;
    const owner = new AbortController(), gone = () => owner.signal.aborted;
    client.capabilities(engine, owner.signal).then(value => { setCaps(value); onAvailability?.(value.available ? 'connected' : 'unavailable'); }, reason => { if (!gone()) { setCaps({ engine, available: false, reason: words(reason, `${name} is not available.`), send: false, interrupt: false, steer: false, compact: false, plan: false, questions: false, approvals: false, tools: [] }); onAvailability?.('unavailable'); } });
    setModelsError('');
    client.engine(engine, owner.signal).then(setStatus, reason => { if (!gone()) setModelsError(words(reason, 'The models are not available.')); });
    return () => owner.abort();
  }, [active, engine, client, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) return;
    const owner = new AbortController();
    const timer = setTimeout(() => { client.list(engine, { search: search.trim(), archived }, owner.signal).then(page => { setChats(page.sessions); setProjects(page.projects); setCursor(page.cursor); setListState('ready'); }, reason => { if (!owner.signal.aborted) { setListState('failed'); setListError(words(reason, 'The chats are not available.')); } }); }, search ? 180 : 0);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [active, engine, client, search, archived, revision]);
  // An open chat carries the changes of the list too; without one, the list has its own stream.
  useEffect(() => active && !selected ? client.watch(engine, onList) : undefined, [active, selected, client, engine, onList]);

  const chat = chats.find(row => row.id === selected), known = useRef<AgentSessionSummary | undefined>(undefined);
  if (chat) known.current = chat; else if (known.current?.id !== selected) known.current = undefined;
  const current = chat ?? known.current, projectId = selected ? current?.projectId : fresh.projectId, project = projects.find(entry => entry.id === projectId), access = selected ? current?.access ?? 'read' : fresh.access;
  const model = status?.models.find(item => item.id === selection.model) ?? status?.models[0] ?? null;
  // The level the control shows is the level that is sent: the saved one, else the model's own, else its first.
  const effort = (selection.model === model?.id ? selection.effort : undefined) || model?.defaultEffort || model?.efforts?.[0];
  const choose = (next: { model: string; effort?: string }) => { setSelection(next); try { localStorage.setItem(preferenceKey(engine), JSON.stringify(next)); } catch { /* this view only */ } };
  const running = transcript.run.state === 'running', items = useMemo(() => transcript.order.map(id => transcript.items.get(id)!), [transcript]);
  const requests = useMemo(() => items.filter((item): item is Extract<AgentItem, { kind: 'approval' }> => item.kind === 'approval' && item.state === 'pending'), [items]);
  const waiting = current?.changed ?? 0;
  useEffect(() => { if (active && engine === 'opencode' && transcript.run.state === 'failed') client.engine(engine).then(value => { if (value) setStatus(value); }, none); }, [active, engine, transcript.run.state, client]);

  const place = (id: string | null, text = '') => { if (selected) drafts.current.set(selected, draft); setSelected(id); setDraft(id ? drafts.current.get(id) ?? '' : text); setError(''); setDrawerOpen(false); setReviewing(false); setAdding(false); setFiles([]); };
  const open = (id: string) => { if (id === selected) { if (compact) closeList(); return; } place(id); if (compact) focusListToggle(); const row = chats.find(entry => entry.id === id); if (row?.model) setSelection({ model: row.model, ...(row.effort ? { effort: row.effort } : {}) }); };
  const start = (project?: string, text = '') => { place(null, text); setFresh({ projectId: project, access: 'read' }); setPlan(false); requestAnimationFrame(() => field.current?.focus()); };
  const applied = useRef(0);
  useEffect(() => {
    // The sequence is the moment of the hand-off; a restored window keeps its data, so an old hand-off is not opened again.
    if (!prefill?.text || prefill.sequence === applied.current || Date.now() - prefill.sequence > 120_000) return;
    applied.current = prefill.sequence; start(undefined, prefill.text);
  }, [prefill?.sequence]); // eslint-disable-line react-hooks/exhaustive-deps

  const attempt = async (work: () => Promise<unknown>, fallback: string) => { setError(''); try { await work(); } catch (reason) { setError(words(reason, fallback)); } };
  const send = async (input: Partial<AgentSend> & { text: string }, keep = false) => {
    const text = input.text.trim(), attachments = keep ? [] : files.map(file => file.id);
    if (!text && !attachments.length && !input.command || !caps?.send || !model || sending || running && !caps.steer) return;
    setSending(true); setError('');
    try {
      let id = selected;
      if (!id) { const made = await client.create(engine, { ...(fresh.projectId ? { projectId: fresh.projectId } : {}), access: fresh.access }), opened = begin(made.id); put([made]); known.current = made; setSelected(id = made.id); await opened; }
      await client.send(engine, id, { text, model: model.id, ...(effort ? { effort } : {}), mode: plan ? 'plan' : 'default', ...(attachments.length ? { attachments } : {}), ...(input.command ? { command: input.command } : {}) });
      if (!keep) { setDraft(''); drafts.current.delete(id); setFiles([]); }
    } catch (reason) { setError(words(reason, 'The message was not sent.')); }
    finally { setSending(false); }
  };
  const freeModel = model?.free;
  const latest = useRef({ send, selected, waiting, files }); latest.current = { send, selected, waiting, files };
  const actions = useMemo<ChatActions>(() => ({
    name, busy: running || sending, onReply: (item, answer) => void reply(item, answer), onReview: () => setReviewing(true),
    onDecide: (action, chosen) => { const id = latest.current.selected; if (id) void attempt(() => client.decide(engine, id, action, chosen.flatMap(file => file.version ? [{ path: file.path, version: file.version }] : [])), action === 'keep' ? 'The change was not kept.' : 'The change was not undone.'); },
    onAskChange: (file: AgentFileChange) => { setDraft(`In ${file.path}: `); requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(9999, 9999); }); },
    onContinue: () => void latest.current.send({ text: 'Continue.' }, true), onChooseModel: () => setOpenModels(value => value + 1), freeModel: engine === 'opencode' && Boolean(freeModel),
    ...(caps?.rewind ? { onEdit: (item: string, text: string) => { const id = latest.current.selected; if (id) void attempt(async () => { await client.rewind(engine, id, item); await latest.current.send({ text }, true); }, 'The chat did not go back.'); } } : {}),
  }), [name, running, sending, reply, client, engine, caps?.rewind, freeModel]); // eslint-disable-line react-hooks/exhaustive-deps

  const menu: ChatMenuActions = {
    rename: row => { if (!chats.some(entry => entry.id === row.id)) return; setEditing(row.id); setListOpen(true); },
    ...(caps?.fork ? { fork: row => void attempt(async () => { const made = await client.fork(engine, row.id); put([made]); place(made.id); }, 'The second chat was not started.') } : {}),
    archive: (row, value) => void attempt(async () => { put([await client.change(engine, row.id, { archived: value })]); if (row.id === selected) start(); }, 'The chat was not changed.'),
    remove: (row, withCopy) => void attempt(async () => { await client.remove(engine, row.id, withCopy); put([], [row.id]); drafts.current.delete(row.id); if (row.id === selected) start(); }, 'The chat was not deleted.'),
  };
  const rename = (id: string, title: string | null) => { setEditing(null); if (title) void attempt(async () => put([await client.change(engine, id, { title })]), 'The name was not changed.'); };
  const setAccess = (mode: AgentAccessMode) => { if (!selected) setFresh(value => ({ ...value, access: mode })); else void attempt(async () => put([await client.change(engine, selected, { access: mode })]), 'The choice was not changed.'); };
  const setProject = (id?: string) => setFresh(value => ({ projectId: id, access: id ? value.access === 'copy' && projects.find(entry => entry.id === id)?.copyOff ? 'read' : value.access : 'read' }));
  const addFiles = (picked: File[]) => { for (const file of picked.slice(0, 8 - files.length)) { setUploading(value => value + 1); client.upload(file).then(made => setFiles(value => [...value, made].slice(0, 8)), reason => setError(words(reason, 'The file was not added.'))).finally(() => setUploading(value => value - 1)); } };
  const accessOff: Partial<Record<AgentAccessMode, string>> = { ...(project ? project.copyOff ? { copy: project.copyOff } : {} : { ask: 'Choose a project folder first.', copy: 'Choose a project folder first.' }), ...caps?.accessOff };
  const acts: Record<string, { can: boolean; run(): void }> = {
    new: { can: true, run: () => start(projectId) }, plan: { can: Boolean(caps?.plan), run: () => setPlan(value => !value) }, diff: { can: Boolean(selected && project), run: () => setReviewing(true) },
    review: { can: Boolean(selected && waiting && !running), run: () => void send({ text: '', command: 'review' }, true) }, init: { can: Boolean(project && !running), run: () => void send({ text: '', command: 'init' }, true) },
    compact: { can: Boolean(selected && caps?.compact && !running && items.length && model), run: () => void attempt(() => client.compact(engine, selected!, { model: model!.id, ...(effort ? { effort } : {}) }), 'The chat was not shortened.') },
    fork: { can: Boolean(current && caps?.fork && !running), run: () => menu.fork?.(current!) }, rename: { can: Boolean(current), run: () => menu.rename(current!) },
  };
  const commands = (caps?.commands ?? [{ name: 'new', text: 'Start a new chat' }, { name: 'compact', text: 'Shorten the chat to free context' }]).filter(command => acts[command.name]?.can).map(command => ({ ...command, run: acts[command.name].run }));

  if (caps && !caps.available) return <div className="agents" data-engine={engine}><div className="ge-card agent-off" role="alert"><strong>{name} is not available here</strong><p>{caps.reason || 'It did not report its status.'}</p>
    <div><button type="button" className="ge-btn ge-btn-primary" onClick={() => setRevision(value => value + 1)}><RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />Check again</button><button type="button" className="ge-btn" onClick={onManageEngine}>Manage the connection</button></div></div></div>;

  const projectMenu = <ProjectMenu projects={projects} projectId={fresh.projectId} onProject={setProject} onAdd={() => setAdding(true)} />;
  const composer = <AgentComposer name={name} caps={caps} active={active} running={running} sending={sending} sessionKey={selected ?? 'new'} error={error} draft={draft} onDraft={setDraft} field={field} onSend={() => void send({ text: draft })}
    onStop={() => { if (selected) void attempt(() => client.interrupt(engine, selected), 'Stop did not arrive.'); }} files={files} uploading={uploading} onFiles={addFiles} onRemoveFile={id => { client.removeUpload(id); setFiles(value => value.filter(file => file.id !== id)); }} commands={commands} plan={plan} onPlan={setPlan}
    access={access} accessOff={accessOff} onAccess={setAccess} projectMenu={selected ? undefined : projectMenu} status={status} model={model} effort={effort} modelsLoading={!status && !modelsError} modelsError={modelsError} openModels={openModels}
    onModel={id => choose({ model: id })} onEffort={value => choose({ model: model?.id || '', effort: value })} onRetry={() => setRevision(value => value + 1)} onManage={onManageEngine} />;
  const form = adding && <AgentProjectForm client={client} engine={engine} onClose={() => setAdding(false)} onAdded={added => { setProjects(value => [...value.filter(entry => entry.id !== added.id), added]); setAdding(false); start(added.id, draft); }} />;
  const toggle = <button type="button" className="agent-icon agent-list-toggle" aria-label={listOpen ? 'Hide the chats' : 'Show the chats'} title={listOpen ? 'Hide chats' : 'Show chats'} aria-expanded={listOpen} aria-controls={listId} onClick={() => { if (listOpen) closeList(); else { setListOpen(true); if (compact) requestAnimationFrame(() => workspace.current?.querySelector<HTMLButtonElement>('.agent-list-close')?.focus()); } }}><PanelLeft size={18} strokeWidth={1.5} aria-hidden="true" /></button>;
  const title = current?.title ?? 'Chat', preview = chatTitlePreview(title, 52);
  return <div ref={workspace} className="agents" data-engine={engine} data-compact={compact || undefined} data-list-open={listOpen || undefined} data-review={reviewing && Boolean(current) || undefined}><div className="agents-grid">
    <nav id={listId} className="agent-list" aria-label={`${name} chats`} hidden={!listOpen} onKeyDown={event => { if (event.key === 'Escape') closeList(); }}>
      <button type="button" className="agent-icon agent-list-close" aria-label="Close the chats" title="Close chats" onClick={closeList}><X size={17} strokeWidth={1.5} aria-hidden="true" /></button>
      <AgentList name={name} chats={chats} projects={projects} selected={selected} search={search} archived={archived} state={listState} error={listError} more={Boolean(cursor)} active={active} editing={editing} actions={menu} onSearch={setSearch} onArchived={value => { setArchived(value); setChats([]); setListState('loading'); }} onOpen={open} onNew={project => start(project)}
        onMore={() => void attempt(async () => { const page = await client.list(engine, { search: search.trim(), archived, cursor }); setChats(value => [...value, ...page.sessions.filter(row => !value.some(entry => entry.id === row.id))]); setCursor(page.cursor); }, 'The older chats are not available.')} onTitle={rename} onAddProject={selected ? () => { place(selected); setAdding(true); } : undefined} onRemoveProject={id => void attempt(async () => { await client.removeProject(engine, id); setProjects(value => value.filter(entry => entry.id !== id)); }, 'The project stayed in the list.')} onRetry={() => setRevision(value => value + 1)} />
    </nav>
    {selected ? <section className="agent-main" aria-label={`${name} chat`}>
      <header className="agent-head"><div>{toggle}{title.trim() === preview ? <h2>{title}</h2> : <details key={`${selected}:${title}`} className="agent-title" onToggle={detailsMenu}><summary title="View full chat title" aria-label={`View full chat title: ${title}`}><h2>{preview}</h2><span>Full title <ChevronDown size={13} aria-hidden="true" /></span></summary><p className="agent-title-full">{title}</p></details>}{current && <ChatMenu chat={current} actions={menu} end />}</div>
        <p><span>{access === 'copy' ? current?.copy ? 'Works in its own copy of the project' : 'Gets its own copy with the next message' : project ? access === 'ask' ? 'Works in your project and asks first' : `Reads ${project.name}` : ACCESS_WORDS.read.text}</span>{project && <button type="button" className="ge-btn ge-btn-small" onClick={() => setReviewing(true)}>{waiting ? `Review ${count(waiting, 'file')}` : 'Files and tools'}</button>}</p></header>
      {stream === 'offline' && <div className="agent-banner" role="alert"><span>The connection to {name} was interrupted. What you see stays.</span><button type="button" className="ge-btn ge-btn-small" onClick={reconnect}>Connect again</button></div>}
      {form}
      <AgentTranscript transcript={transcript} actions={actions} label={`${name} conversation`} empty={<p className="agent-quiet agent-waiting" role={opening ? 'status' : undefined}>{opening ? 'Opens the chat' : sending ? '' : 'No messages yet.'}</p>} />
      <div className="agent-foot"><UsageLine usage={transcript.usage ?? current?.usage} />{composer}</div>
    </section> : <section className="agent-main agent-start" aria-label={`New ${name} chat`}>{toggle}
      <Suspense fallback={null}><AgentOpening engine={engine} status={status} model={model} onModel={id => choose({ model: id })} onAllModels={() => setOpenModels(value => value + 1)} onCheck={() => setRevision(value => value + 1)} projects={projects} projectId={fresh.projectId} adding={adding} onProject={setProject} onAddProject={() => setAdding(true)}>{form}{composer}</AgentOpening></Suspense></section>}
    {reviewing && current && <Suspense fallback={null}><AgentReview client={client} engine={engine} name={name} chat={current} caps={caps} active={active} actions={actions} requests={requests} revision={`${transcript.run.turnId}:${transcript.run.state}:${waiting}`} model={model ? { model: model.id, ...(effort ? { effort } : {}) } : null} error={error} listControl={toggle} onBack={() => setReviewing(false)} onSend={text => { setReviewing(false); void send({ text }, true); }} onError={setError} onSession={row => put([row])} /></Suspense>}
  </div></div>;
}
