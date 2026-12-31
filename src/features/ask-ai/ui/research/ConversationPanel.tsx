import React, { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { conversationClient } from './conversationClient';
import { homeProject, type ResearchProject, type SavedResearchConversation } from '../../../../shared/researchConversations';
import type { ResearchRunRequest } from '../../../../shared/externalResearch';
import { publishedLabel } from '../../../../shared/publishedLabel';
import './conversationLibrary.css';

export default function ConversationPanel({ current, busy, selection, feedSelection, onSelect: selectChat, onDelete: deleteChat, onClose: closePanel, initialCreateProject = false, defaultWorkspace = 'External Apps', tasks, closable = false }: { /** Only where no title above it leads back. */ closable?: boolean; /** Tasks and schedules, where this list is their only place. */ tasks?: React.ReactNode; current: SavedResearchConversation | null; busy: boolean; selection?: ResearchRunRequest; feedSelection?: Pick<ResearchRunRequest, 'engine' | 'model' | 'effort' | 'workspaceId' | 'pluginToolIds' | 'allowUiControl' | 'surface' | 'neuralScope' | 'intelWorkflow'> & {deskContext?:import('../../../../shared/researchMarket').ResearchDeskContext}; onSelect(chat: SavedResearchConversation, created?: boolean): void; onDelete?(): void; onClose(): void; initialCreateProject?: boolean; defaultWorkspace?: string }) {
  const mounted = useRef(true), busyNow = useRef(busy), readController = useRef<AbortController | null>(null);
  busyNow.current = busy;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; readController.current?.abort(); }; }, []);
  const onSelect = (chat: SavedResearchConversation, created = false) => { if (mounted.current && !busyNow.current) selectChat(chat, created); };
  const onDelete = () => { if (mounted.current && !busyNow.current) deleteChat?.(); };
  const onClose = () => { if (mounted.current) { mounted.current = false; readController.current?.abort(); closePanel(); } };
  const [projects, setProjects] = useState<ResearchProject[]>([]);
  const [chats, setChats] = useState<SavedResearchConversation[]>([]);
  const [project, setProject] = useState(current?.projectId || '');
  const [projectName, setProjectName] = useState('');
  const [workspace, setWorkspace] = useState(defaultWorkspace);
  const [summary, setSummary] = useState(current?.summary || '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [title, setTitle] = useState(current?.title || '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [query, setQuery] = useState('');
  const [createProjectOpen, setCreateProjectOpen] = useState(initialCreateProject);
  const [listVersion,setListVersion] = useState(0);
  const loadedOnce = useRef(false);
  useEffect(() => { setTitle(current?.title || ''); setSummary(current?.summary || ''); setConfirmDelete(false); }, [current?.id]);
  useEffect(() => {
    let active = true;
    setLoading(true);setError('');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    conversationClient.list(controller.signal).then(data => { if (active) { setProjects(data.projects); setChats(data.conversations); if(!loadedOnce.current)setProject(value => value || homeProject(data.projects, defaultWorkspace)?.id || data.projects[0]?.id || '');loadedOnce.current=true; } }).catch(() => { if (active) setError('Saved chats are unavailable.'); }).finally(() => { clearTimeout(timeout); if (active) setLoading(false); });
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [defaultWorkspace,listVersion]);
  const action = async (work: () => Promise<void>) => { if (busyNow.current || loading || !mounted.current) return; setLoading(true); setError(''); try { await work(); } catch(error) { if (mounted.current) setError(error instanceof Error ? error.message : 'Saved chat action failed.'); } finally { if (mounted.current) setLoading(false); } };
  const readChat = async (id: string) => {
    readController.current?.abort();
    const controller = new AbortController(); readController.current = controller;
    const timer = setTimeout(() => controller.abort(), 10000);
    try { return await conversationClient.read(id, controller.signal); }
    finally { clearTimeout(timer); if (readController.current === controller) readController.current = null; }
  };
  const visibleChats = chats.filter(chat => (!project || chat.projectId === project) && Boolean(chat.archived) === showArchived && `${chat.title} ${chat.summary || ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  return <aside className="research-conversations" aria-label="Saved chats">
    <header className="chat-library-header"><h2>Chats</h2><div className="chat-library-header-actions"><button type="button" className="ge-btn ge-btn-small chat-library-new" disabled={busy || loading} onClick={() => void action(async () => { let projectId = project; if (!projectId) { const existing=projects.find(item=>item.workspace===defaultWorkspace); const created = existing || await conversationClient.createProject('General', defaultWorkspace); projectId = created.id; if(!existing)setProjects(values => [...values, created]); setProject(created.id); } const chat = await conversationClient.create(projectId, 'New chat'); onSelect(chat, true); onClose(); })}>New chat</button>{closable&&<button type="button" className="research-icon-button" aria-label="Close saved chats" onClick={onClose}><X size={18} strokeWidth={1.6} aria-hidden="true"/></button>}</div></header>
    <div className="chat-library-tools"><label className="chat-library-search"><Search size={15} aria-hidden="true"/><input aria-label="Search saved chats" placeholder="Search chats" maxLength={200} value={query} onChange={event=>setQuery(event.target.value)}/></label>
      {projects.length>0&&<select aria-label="Project" value={project} onChange={event=>setProject(event.target.value)}><option value="">All projects</option>{projects.map(item=><option key={item.id} value={item.id}>{item.name===item.workspace?item.name:`${item.name} · ${item.workspace}`}</option>)}</select>}
    </div>
    {error && <div className="chat-library-error" role="alert"><p>{error}</p><button type="button" className="ge-btn ge-btn-small" disabled={loading} onClick={()=>setListVersion(value=>value+1)}>Refresh chats</button></div>}
    <div className="chat-library-results">
      <nav className="chat-library-list" aria-label="Chat results">{visibleChats.map(chat => <button type="button" key={chat.id} aria-label={chat.title} disabled={busy || loading} aria-current={current?.id === chat.id ? 'page' : undefined} onClick={() => void action(async () => { onSelect(await readChat(chat.id)); onClose(); })}><span><strong>{chat.title}</strong>{!project && projects.length>1 && <small>{projects.find(item=>item.id===chat.projectId)?.name || 'Project'}</small>}</span>{chat.updatedAt && <time dateTime={chat.updatedAt}>{publishedLabel(chat.updatedAt)}</time>}</button>)}</nav>
      {!loading&&!error&&!visibleChats.length&&<p className="chat-library-none">{query?'No matching chats':showArchived?'No archived chats':'No saved chats yet'}</p>}
    </div>
    <div className="chat-library-more"><button type="button" className="research-chat-archive-filter" aria-pressed={showArchived} onClick={() => setShowArchived(value => !value)}>{showArchived ? 'Show active chats' : 'Archived chats'}</button><button type="button" onClick={()=>setCreateProjectOpen(value=>!value)} aria-expanded={createProjectOpen}>New project</button>{tasks}</div>
    {createProjectOpen&&<section className="chat-library-create" aria-label="New project"><h3>New project</h3><input aria-label="Project name" maxLength={100} autoFocus placeholder="Project name" value={projectName} onChange={event=>setProjectName(event.target.value)}/><input aria-label="Workspace name" maxLength={100} placeholder="Workspace label" value={workspace} onChange={event=>setWorkspace(event.target.value)}/><button type="button" disabled={busy||loading||!projectName.trim()||!workspace.trim()} onClick={()=>void action(async()=>{const item=await conversationClient.createProject(projectName.trim(),workspace.trim());setProjects(values=>[...values,item]);setProject(item.id);setProjectName('');setWorkspace('');setCreateProjectOpen(false);})}>Create project</button></section>}
    {current && <details className="research-chat-manage" aria-label="Manage selected chat"><summary>Manage current chat</summary>
      <label>Chat name<input aria-label="Chat name" maxLength={120} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <div className="research-chat-actions">
        <button type="button" disabled={busy || loading || !title.trim() || title.trim() === current.title} onClick={() => void action(async () => { const chat = await conversationClient.update(current.id, { title: title.trim() }); onSelect(chat); setChats(values => values.map(item => item.id === chat.id ? chat : item)); })}>Rename</button>
        <button type="button" disabled={busy || loading} onClick={() => void action(async () => { const chat = await conversationClient.update(current.id, { archived: !current.archived }); onSelect(chat); setChats(values => values.map(item => item.id === chat.id ? chat : item)); setShowArchived(Boolean(chat.archived)); })}>{current.archived ? 'Restore' : 'Archive'}</button>
        <button type="button" disabled={busy || loading} onClick={() => void action(async () => { const chat = await conversationClient.fork(current.id); onSelect(chat); onClose(); })}>Fork chat</button>
        <button type="button" disabled={busy || loading} onClick={() => void action(async () => { const data = await conversationClient.export(current.id); const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = `chat-${current.id}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); })}>Export</button>
        <button type="button" disabled={busy || loading} onClick={() => setConfirmDelete(value => !value)}>Move to Trash…</button>
      </div>
      {confirmDelete && <div role="alert"><p>Move this chat to Trash? You can restore it, or delete it and its thread files forever, in the Recycle Bin. Its notes leave Unified Memory until you restore it.</p><button type="button" disabled={busy || loading} onClick={() => void action(async () => { await conversationClient.remove(current.id); setChats(values => values.filter(item => item.id !== current.id)); onDelete?.(); onClose(); })}>Move to Trash</button><button type="button" onClick={() => setConfirmDelete(false)}>Cancel</button></div>}
      <details><summary>Shorten what the next question carries</summary><p>Write what the next questions must know. Earlier messages stay in this chat but are not sent again.</p><textarea aria-label="Compact context summary" maxLength={4000} value={summary} onChange={event => setSummary(event.target.value)} /><button type="button" disabled={busy || loading || !summary.trim()} onClick={() => void action(async () => { onSelect(await conversationClient.compact(current.id, summary)); onClose(); })}>Approve compact context</button></details>
      {(selection || feedSelection) && <details><summary>Let the engine shorten its own thread</summary><p>Ask {(selection || feedSelection)?.engine === 'codex' ? 'Codex' : 'OpenCode'} to shorten its own thread. This uses the selected model and your account. The chat itself stays complete.{selection ? ' Enable external processing before confirming.' : ''}</p><button type="button" disabled={busy || loading || !current.nativeEngines?.includes((selection || feedSelection)!.engine) || Boolean(selection && !selection.scope.allowExternalProcessing)} onClick={() => void action(async () => { const result = feedSelection ? await conversationClient.nativeFeedCompact(current.id, feedSelection) : await conversationClient.nativeCompact(current.id, selection!); onSelect(result.conversation); onClose(); })}>Confirm native compaction</button></details>}
    </details>}
    <details className="chat-library-storage"><summary>Storage & privacy</summary><p>Chats are saved on this computer, encrypted, apart from Unified Memory. The engines keep their own history in their own local files. A project name gives no access to files.</p></details>
  </aside>;
}
