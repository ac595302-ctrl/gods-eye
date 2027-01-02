import React, { Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, PanelLeft, RefreshCw, X } from 'lucide-react';
import { lazy } from '../../../../platform/lazyView';
import { detailsMenu } from '../../../../shared/ui/closeOnOutside';
import type { ResearchAttachment, ResearchEngineStatus } from '../../../../shared/externalResearch';
import { AGENT_TEXT_LIMIT, type AgentAccessMode, type AgentCapabilities, type AgentEngineId, type AgentEvent, type AgentFileChange, type AgentItem, type AgentProject, type AgentSessionSummary } from '../../../../shared/agentSessions';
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
const MAX_HELD_DRAFTS = 24, MAX_DRAFT_FILES = 8, MAX_PENDING_UPLOADS = 8;
type HandoffDraft = { sequence: number; projectId?: string; access: AgentAccessMode };
type ComposerDraft = { key: string; plan: boolean; handoff?: HandoffDraft; text: string; files: ResearchAttachment[]; uploads: Set<AbortController>; uploading: number; error: string; discarded: boolean };
const newDraft = (key: string): ComposerDraft => ({ key, plan: false, text: '', files: [], uploads: new Set(), uploading: 0, error: '', discarded: false });
const chatKey = (id: string) => `chat:${id}`;
const newKey = (project?: string) => `new:${project ?? ''}`;
const hasWork = (draft: ComposerDraft) => Boolean(draft.text || draft.files.length || draft.uploading);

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
  const [selected, setSelected] = useState<string | null>(null);
  const [firstDraft] = useState(() => newDraft(newKey())), currentDraft = useRef(firstDraft), drafts = useRef(new Map<string, ComposerDraft>());
  const [, drawDraft] = useState(0), pendingUploads = useRef(0), mounted = useRef(true);
  const [error, setError] = useState(''), [sending, setSending] = useState(false), sendOwner = useRef<ComposerDraft | null>(null), [reviewing, setReviewing] = useState(false), [openModels, setOpenModels] = useState(0);
  const refreshDraft = (owner: ComposerDraft) => { if (mounted.current && currentDraft.current === owner) drawDraft(value => value + 1); };
  const held = (owner: ComposerDraft) => {
    if (drafts.current.get(owner.key) === owner) return true;
    // Empty drafts carry no work and can be removed; a full collection never evicts unsent work.
    for (const [key, entry] of drafts.current) if (!hasWork(entry) && sendOwner.current !== entry) drafts.current.delete(key);
    if (drafts.current.size >= MAX_HELD_DRAFTS) { setError('There are 24 unsent chat drafts. Send or clear one before starting another.'); return false; }
    drafts.current.set(owner.key, owner); return true;
  };
  const setDraft = (text: string) => {
    const owner = currentDraft.current;
    const otherChars = [...drafts.current.values()].reduce((total, entry) => total + (entry === owner ? 0 : entry.text.length), 0);
    if (text.length > owner.text.length && otherChars + text.length > AGENT_TEXT_LIMIT) { setError('The unsent drafts are full. Send or clear a draft to make room.'); return; }
    if (text && !held(owner)) return;
    owner.text = text; refreshDraft(owner);
  };
  const draft = currentDraft.current.text, files = currentDraft.current.files, uploading = currentDraft.current.uploading;
  const forgetDraft = (owner: ComposerDraft) => {
    owner.discarded = true;
    for (const upload of owner.uploads) upload.abort();
    for (const file of owner.files) client.removeUpload(file.id);
    owner.files = []; owner.text = '';
    if (drafts.current.get(owner.key) === owner) drafts.current.delete(owner.key);
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; for (const owner of drafts.current.values()) if (sendOwner.current !== owner) forgetDraft(owner); };
  }, [client]);

  const [fresh, setFresh] = useState<{ projectId?: string; access: AgentAccessMode }>({ access: 'read' });
  const plan = currentDraft.current.plan;
  const [selection, setSelection] = useState<{ model: string; effort?: string }>(() => { try { return { model: '', ...JSON.parse(localStorage.getItem(preferenceKey(engine)) || '{}') }; } catch { return { model: '' }; } });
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
    client.capabilities(engine, owner.signal).then(value => { if (gone()) return; setCaps(value); onAvailability?.(value.available ? 'connected' : 'unavailable'); }, reason => { if (!gone()) { setCaps({ engine, available: false, reason: words(reason, `${name} is not available.`), send: false, interrupt: false, steer: false, compact: false, plan: false, questions: false, approvals: false, tools: [] }); onAvailability?.('unavailable'); } });
    setModelsError('');
    client.engine(engine, owner.signal).then(value => { if (!gone()) setStatus(value); }, reason => { if (!gone()) setModelsError(words(reason, 'The models are not available.')); });
    return () => owner.abort();
  }, [active, engine, client, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) return;
    const owner = new AbortController();
    const timer = setTimeout(() => { client.list(engine, { search: search.trim(), archived }, owner.signal).then(page => { if (owner.signal.aborted) return; setChats(page.sessions); setProjects(page.projects); setCursor(page.cursor); setListState('ready'); }, reason => { if (!owner.signal.aborted) { setListState('failed'); setListError(words(reason, 'The chats are not available.')); } }); }, search ? 180 : 0);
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

  const showDraft = (owner: ComposerDraft, id: string | null) => {
    currentDraft.current = owner;
    setSelected(id); setError(''); setDrawerOpen(false); setReviewing(false); setAdding(false);
    refreshDraft(owner);
  };
  const place = (id: string | null, project?: string) => {
    const key = id ? chatKey(id) : newKey(project);
    showDraft(drafts.current.get(key) ?? newDraft(key), id);
  };
  const focusComposer = () => requestAnimationFrame(() => field.current?.focus());
  const openUnsent = (owner: ComposerDraft) => {
    showDraft(owner, null);
    const projectId = owner.handoff ? owner.handoff.projectId : owner.key.slice(4) || undefined;
    setFresh({ projectId, access: owner.handoff?.access ?? 'read' });
    focusComposer();
  };
  const open = (id: string) => { if (id === selected) { if (compact) closeList(); return; } place(id); if (compact) focusListToggle(); const row = chats.find(entry => entry.id === id); if (row?.model) setSelection({ model: row.model, ...(row.effort ? { effort: row.effort } : {}) }); };
  const start = (project?: string) => { place(null, project); setFresh({ projectId: project, access: 'read' }); focusComposer(); };
  const applied = useRef(new Set<number>());
  useEffect(() => {
    // The sequence is the moment of the hand-off; a restored window keeps its data, so an old hand-off is not opened again.
    const now = Date.now();
    if (!prefill?.text || !Number.isSafeInteger(prefill.sequence) || prefill.sequence > now || now - prefill.sequence > 120_000 || applied.current.has(prefill.sequence)) return;
    for (const sequence of applied.current) if (now - sequence > 120_000) applied.current.delete(sequence);
    if (applied.current.size >= 128) { setError('Too many reports have been sent here recently. Wait a moment and try again.'); return; }
    // Each report hand-off is a new conversation. It must never inherit the local draft's text, files or upload owner.
    const owner = newDraft(`handoff:${prefill.sequence}`);
    const used = [...drafts.current.values()].reduce((total, entry) => total + entry.text.length, 0);
    if (used + prefill.text.length > AGENT_TEXT_LIMIT) { setError('The unsent drafts are full. Clear a draft, then send the report here again.'); return; }
    if (!held(owner)) return;
    owner.handoff = { sequence: prefill.sequence, access: 'read' }; owner.text = prefill.text;
    applied.current.add(prefill.sequence); openUnsent(owner);
  }, [prefill?.sequence]); // eslint-disable-line react-hooks/exhaustive-deps

  const attempt = async (work: () => Promise<unknown>, fallback: string) => { setError(''); try { await work(); } catch (reason) { setError(words(reason, fallback)); } };
  const executeSend = async (owner: ComposerDraft, target: string | null, request: AgentSend, inputText: string, sentFiles: string[], keep: boolean, before?: () => Promise<void>) => {
    if (sendOwner.current || owner.discarded || !held(owner)) return;
    sendOwner.current = owner; setSending(true); setError(''); owner.error = '';
    let rewound = false;
    try {
      let id = target;
      if (!id) {
        const made = await client.create(engine, { ...(fresh.projectId ? { projectId: fresh.projectId } : {}), access: fresh.access });
        const shown = currentDraft.current === owner && mounted.current;
        const opened = shown ? begin(made.id) : Promise.resolve();
        drafts.current.delete(owner.key); owner.key = chatKey(made.id); owner.handoff = undefined; drafts.current.set(owner.key, owner);
        if (mounted.current) { put([made]); if (shown) { known.current = made; setSelected(made.id); } }
        id = made.id; await opened;
      }
      if (before) { await before(); rewound = true; }
      await client.send(engine, id, request);
      if (!keep) {
        if (owner.text === inputText) owner.text = '';
        owner.files = owner.files.filter(file => !sentFiles.includes(file.id));
      }
    } catch (reason) {
      owner.error = words(reason, 'The message was not sent.');
      if (rewound) {
        if (!owner.text) { owner.text = inputText; owner.error += ' The edited message is in the draft.'; }
        else owner.error += ` The edited message was not resent: ${inputText}`;
      }
    }
    finally {
      sendOwner.current = null;
      if (mounted.current) { setSending(false); refreshDraft(owner); }
      else forgetDraft(owner);
    }
  };
  const send = async (input: Partial<AgentSend> & { text: string }, keep = false, before?: () => Promise<void>) => {
    const owner = currentDraft.current, text = input.text.trim(), attachments = keep ? [] : owner.files.map(file => file.id);
    if (!text && !attachments.length && !input.command || !caps?.send || !model || sendOwner.current || (!keep && owner.uploading) || running && (!caps.steer || attachments.length)) return;
    await executeSend(owner, selected, { text, model: model.id, ...(effort ? { effort } : {}), mode: owner.plan ? 'plan' : 'default', ...(attachments.length ? { attachments } : {}), ...(input.command ? { command: input.command } : {}) }, input.text, attachments, keep, before);
  };
  const freeModel = model?.free;
  const latest = useRef({ send, selected, waiting }); latest.current = { send, selected, waiting };
  const actions = useMemo<ChatActions>(() => ({
    name, busy: running || sending, onReply: (item, answer) => void reply(item, answer), onReview: () => setReviewing(true),
    onDecide: (action, chosen) => { const id = latest.current.selected; if (id) void attempt(() => client.decide(engine, id, action, chosen.flatMap(file => file.version ? [{ path: file.path, version: file.version }] : [])), action === 'keep' ? 'The change was not kept.' : 'The change was not undone.'); },
    onAskChange: (file: AgentFileChange) => { setDraft(`In ${file.path}: `); requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(9999, 9999); }); },
    onContinue: () => void latest.current.send({ text: 'Continue.' }, true), onChooseModel: () => setOpenModels(value => value + 1), freeModel: engine === 'opencode' && Boolean(freeModel),
    ...(caps?.rewind ? { onEdit: (item: string, text: string) => { const id = latest.current.selected; if (id) void latest.current.send({ text }, true, () => client.rewind(engine, id, item)); } } : {}),
  }), [name, running, sending, reply, client, engine, caps?.rewind, freeModel]); // eslint-disable-line react-hooks/exhaustive-deps

  const menu: ChatMenuActions = {
    rename: row => { if (!chats.some(entry => entry.id === row.id)) return; setEditing(row.id); setListOpen(true); },
    ...(caps?.fork ? { fork: row => void attempt(async () => { const made = await client.fork(engine, row.id); put([made]); place(made.id); }, 'The second chat was not started.') } : {}),
    archive: (row, value) => void attempt(async () => { put([await client.change(engine, row.id, { archived: value })]); if (row.id === latest.current.selected) start(); }, 'The chat was not changed.'),
    remove: (row, withCopy) => void attempt(async () => { const owner = drafts.current.get(chatKey(row.id)); if (owner && sendOwner.current === owner) throw Error('Wait for the message to finish sending before deleting this chat.'); await client.remove(engine, row.id, withCopy); put([], [row.id]); if (owner) forgetDraft(owner); if (row.id === latest.current.selected) start(); }, 'The chat was not deleted.'),
  };
  const rename = (id: string, title: string | null) => { setEditing(null); if (title) void attempt(async () => put([await client.change(engine, id, { title })]), 'The name was not changed.'); };
  const setAccess = (mode: AgentAccessMode) => {
    if (!selected) {
      const handoff = currentDraft.current.handoff;
      if (handoff) handoff.access = mode;
      setFresh(value => ({ ...value, access: mode }));
    } else void attempt(async () => put([await client.change(engine, selected, { access: mode })]), 'The choice was not changed.');
  };
  const choosePlan = (value: boolean) => {
    const owner = currentDraft.current;
    owner.plan = value;
    refreshDraft(owner);
  };
  const setProject = (id?: string) => {
    if (id !== fresh.projectId) {
      const owner = currentDraft.current, key = newKey(id), other = drafts.current.get(key);
      if (owner.handoff) {
        if (sendOwner.current === owner) { owner.error = 'Wait for this message to finish sending before changing its project.'; refreshDraft(owner); return; }
        const access = id ? fresh.access === 'copy' && projects.find(entry => entry.id === id)?.copyOff ? 'read' : fresh.access : 'read';
        owner.handoff.projectId = id; owner.handoff.access = access; setFresh({ projectId: id, access });
        return;
      }
      // Selecting a folder for the message in hand moves that draft with it. If a different message was kept for that
      // folder, show it separately. A message already being sent keeps the folder chosen when Send was pressed.
      if (sendOwner.current === owner || other && hasWork(other)) place(null, id);
      else {
        if (other) forgetDraft(other);
        if (drafts.current.get(owner.key) === owner) { drafts.current.delete(owner.key); drafts.current.set(key, owner); }
        owner.key = key; refreshDraft(owner);
      }
    }
    setFresh(value => ({ projectId: id, access: id ? value.access === 'copy' && projects.find(entry => entry.id === id)?.copyOff ? 'read' : value.access : 'read' }));
  };
  const addFiles = (picked: File[]) => {
    const owner = currentDraft.current;
    if (!held(owner)) return;
    const room = Math.max(0, Math.min(MAX_DRAFT_FILES - owner.files.length - owner.uploading, MAX_PENDING_UPLOADS - pendingUploads.current));
    if (picked.length > room) owner.error = 'Some files were not added. A draft can hold eight files; wait for uploads or remove an attachment.';
    else owner.error = '';
    const adding = picked.slice(0, room);
    owner.uploading += adding.length; pendingUploads.current += adding.length; refreshDraft(owner);
    for (const file of adding) {
      const controller = new AbortController(); owner.uploads.add(controller);
      void client.upload(file, controller.signal).then(made => {
        if (!mounted.current || owner.discarded) client.removeUpload(made.id);
        else owner.files = [...owner.files, made];
      }, reason => { if (!controller.signal.aborted) owner.error = words(reason, 'The file was not added.'); }).finally(() => {
        owner.uploads.delete(controller); owner.uploading--; pendingUploads.current--; refreshDraft(owner);
      });
    }
  };
  const removeFile = (id: string) => {
    const owner = currentDraft.current;
    if (sendOwner.current === owner) { owner.error = 'Wait for the message to finish sending before removing a file.'; refreshDraft(owner); return; }
    client.removeUpload(id); owner.files = owner.files.filter(file => file.id !== id); refreshDraft(owner);
  };
  const accessOff: Partial<Record<AgentAccessMode, string>> = { ...(project ? project.copyOff ? { copy: project.copyOff } : {} : { ask: 'Choose a project folder first.', copy: 'Choose a project folder first.' }), ...caps?.accessOff };
  const acts: Record<string, { can: boolean; run(): void }> = {
    new: { can: true, run: () => start(projectId) }, plan: { can: Boolean(caps?.plan), run: () => choosePlan(!plan) }, diff: { can: Boolean(selected && project), run: () => setReviewing(true) },
    review: { can: Boolean(selected && waiting && !running), run: () => void send({ text: '', command: 'review' }, true) }, init: { can: Boolean(project && !running), run: () => void send({ text: '', command: 'init' }, true) },
    compact: { can: Boolean(selected && caps?.compact && !running && items.length && model), run: () => void attempt(() => client.compact(engine, selected!, { model: model!.id, ...(effort ? { effort } : {}) }), 'The chat was not shortened.') },
    fork: { can: Boolean(current && caps?.fork && !running), run: () => menu.fork?.(current!) }, rename: { can: Boolean(current), run: () => menu.rename(current!) },
  };
  const commands = (caps?.commands ?? [{ name: 'new', text: 'Start a new chat' }, { name: 'compact', text: 'Shorten the chat to free context' }]).filter(command => acts[command.name]?.can).map(command => ({ ...command, run: acts[command.name].run }));

  if (caps && !caps.available) return <div className="agents" data-engine={engine}><div className="ge-card agent-off" role="alert"><strong>{name} is not available here</strong><p>{caps.reason || 'It did not report its status.'}</p>
    <div><button type="button" className="ge-btn ge-btn-primary" onClick={() => setRevision(value => value + 1)}><RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />Check again</button><button type="button" className="ge-btn" onClick={onManageEngine}>Manage the connection</button></div></div></div>;

  const projectMenu = <ProjectMenu projects={projects} projectId={fresh.projectId} onProject={setProject} onAdd={() => setAdding(true)} />;
  const composer = <AgentComposer name={name} caps={caps} active={active} running={running} sending={sending} sessionKey={currentDraft.current.key} error={error || currentDraft.current.error} draft={draft} onDraft={setDraft} field={field} onSend={() => void send({ text: draft })}
    onStop={() => { if (selected) void attempt(() => client.interrupt(engine, selected), 'Stop did not arrive.'); }} files={files} uploading={uploading} onFiles={addFiles} onRemoveFile={removeFile} commands={commands} plan={plan} onPlan={choosePlan}
    access={access} accessOff={accessOff} onAccess={setAccess} projectMenu={selected ? undefined : projectMenu} status={status} model={model} effort={effort} modelsLoading={!status && !modelsError} modelsError={modelsError} openModels={openModels}
    onModel={id => choose({ model: id })} onEffort={value => choose({ model: model?.id || '', effort: value })} onRetry={() => setRevision(value => value + 1)} onManage={onManageEngine} />;
  const form = adding && <AgentProjectForm client={client} engine={engine} onClose={() => setAdding(false)} onAdded={added => { setProjects(value => [...value.filter(entry => entry.id !== added.id), added]); setAdding(false); if (latest.current.selected) start(added.id); else setProject(added.id); }} />;
  const toggle = <button type="button" className="agent-icon agent-list-toggle" aria-label={listOpen ? 'Hide the chats' : 'Show the chats'} title={listOpen ? 'Hide chats' : 'Show chats'} aria-expanded={listOpen} aria-controls={listId} onClick={() => { if (listOpen) closeList(); else { setListOpen(true); if (compact) requestAnimationFrame(() => workspace.current?.querySelector<HTMLButtonElement>('.agent-list-close')?.focus()); } }}><PanelLeft size={18} strokeWidth={1.5} aria-hidden="true" /></button>;
  const title = current?.title ?? 'Chat', preview = chatTitlePreview(title, 52);
  const unsent = [...drafts.current.values()].filter(owner => !owner.key.startsWith('chat:') && hasWork(owner)).map(owner => {
    const projectName = projects.find(project => project.id === owner.key.slice(4))?.name;
    const label = owner.handoff ? 'Report Studio draft' : projectName ? `New chat · ${projectName}` : 'New chat draft';
    const detail = owner.handoff ? new Date(owner.handoff.sequence).toLocaleTimeString() : 'Unsent';
    return { id: owner.key, label, detail, selected: owner === currentDraft.current, open: () => openUnsent(owner) };
  });
  return <div ref={workspace} className="agents" data-engine={engine} data-compact={compact || undefined} data-list-open={listOpen || undefined} data-review={reviewing && Boolean(current) || undefined}><div className="agents-grid">
    <nav id={listId} className="agent-list" aria-label={`${name} chats`} hidden={!listOpen} onKeyDown={event => { if (event.key === 'Escape') closeList(); }}>
      <button type="button" className="agent-icon agent-list-close" aria-label="Close the chats" title="Close chats" onClick={closeList}><X size={17} strokeWidth={1.5} aria-hidden="true" /></button>
      <AgentList name={name} drafts={unsent} chats={chats} projects={projects} selected={selected} search={search} archived={archived} state={listState} error={listError} more={Boolean(cursor)} active={active} editing={editing} actions={menu} onSearch={setSearch} onArchived={value => { setArchived(value); setChats([]); setListState('loading'); }} onOpen={open} onNew={project => start(project)}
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
      <Suspense fallback={null}><AgentOpening engine={engine} status={status} model={model} onModel={id => choose({ model: id })} onAllModels={() => setOpenModels(value => value + 1)} onCheck={() => setRevision(value => value + 1)} projects={projects} projectId={fresh.projectId} adding={adding} onProject={setProject} onAddProject={() => setAdding(true)}>{form}{currentDraft.current.handoff && <p className="agent-quiet">Report Studio draft. Review this message before sending.</p>}{composer}</AgentOpening></Suspense></section>}
    {reviewing && current && <Suspense fallback={null}><AgentReview client={client} engine={engine} name={name} chat={current} caps={caps} active={active} actions={actions} requests={requests} revision={`${transcript.run.turnId}:${transcript.run.state}:${waiting}`} model={model ? { model: model.id, ...(effort ? { effort } : {}) } : null} error={error} listControl={toggle} onBack={() => setReviewing(false)} onSend={text => { setReviewing(false); void send({ text }, true); }} onError={setError} onSession={row => put([row])} /></Suspense>}
  </div></div>;
}
