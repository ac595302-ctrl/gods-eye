import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Ellipsis, GitFork, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type { AgentProject, AgentSessionSummary } from '../../../../shared/agentSessions';
import AgentMenu from './AgentMenu';
import { useClock } from './AgentTranscript';
import { chatLine, chatTitlePreview, count } from './agentWords';

export interface ChatMenuActions { rename(chat: AgentSessionSummary): void; fork?(chat: AgentSessionSummary): void; archive(chat: AgentSessionSummary, archived: boolean): void; remove(chat: AgentSessionSummary, withCopy: boolean): void }
/** The same menu in the list and beside the title. Delete states what goes with the chat before it is pressed. */
export function ChatMenu({ chat, actions, className = 'agent-icon', end }: { chat: AgentSessionSummary; actions: ChatMenuActions; className?: string; end?: boolean }) {
  const [sure, setSure] = useState(false), running = chat.state === 'running';
  return <AgentMenu label={`More for ${chat.title}`} title="More" className={className} end={end} button={<Ellipsis size={16} strokeWidth={1.5} />}>{close => sure
    ? <div className="agent-menu-sure"><strong>Delete this chat?</strong><p>{chat.copy ? `Its copy of the project goes too${chat.changed ? `, with ${count(chat.changed, 'changed file')} that you did not keep` : ''}. The project itself stays as it is.` : 'It cannot come back. Files stay as they are.'}</p>
      <div><button type="button" className="ge-btn ge-btn-small ge-btn-danger" onClick={() => { setSure(false); close(); actions.remove(chat, Boolean(chat.copy)); }}>Delete</button><button type="button" className="ge-btn ge-btn-small" onClick={() => { setSure(false); close(); }}>Cancel</button></div></div>
    : <><button type="button" role="menuitem" onClick={() => { close(); actions.rename(chat); }}><Pencil size={15} strokeWidth={1.5} />Rename</button>
      {actions.fork && !chat.archived && <button type="button" role="menuitem" disabled={running} onClick={() => { close(); actions.fork!(chat); }}><GitFork size={15} strokeWidth={1.5} />Continue in a second chat</button>}
      <button type="button" role="menuitem" disabled={running} onClick={() => { close(); actions.archive(chat, !chat.archived); }}>{chat.archived ? <ArchiveRestore size={15} strokeWidth={1.5} /> : <Archive size={15} strokeWidth={1.5} />}{chat.archived ? 'Take out of the archive' : 'Archive'}</button>
      <button type="button" role="menuitem" onClick={() => setSure(true)}><Trash2 size={15} strokeWidth={1.5} />Delete</button></>}</AgentMenu>;
}

export default function AgentList({ name, drafts = [], chats, projects, selected, search, archived, state, error, more, active, editing, actions, onSearch, onArchived, onOpen, onNew, onMore, onTitle, onAddProject, onRemoveProject, onRetry }: {
  name: string; drafts?: Array<{ id: string; label: string; detail: string; selected: boolean; open(): void }>; chats: AgentSessionSummary[]; projects: AgentProject[]; selected: string | null; search: string; archived: boolean; state: 'loading' | 'ready' | 'failed'; error: string; more: boolean; active: boolean; editing: string | null; actions: ChatMenuActions;
  onSearch(value: string): void; onArchived(value: boolean): void; onOpen(id: string): void; onNew(projectId?: string): void; onMore(): void; onTitle(id: string, title: string | null): void; /** Left out while the opening page shows its own card for this. */
  onAddProject?(): void; onRemoveProject(id: string): void; onRetry(): void;
}) {
  const now = useClock(active && chats.some(chat => chat.state === 'running'), 20_000), time = Math.max(now, ...chats.map(chat => chat.updatedAt));
  const groups = [...projects.map(project => ({ project, chats: chats.filter(chat => chat.projectId === project.id) })), { project: null, chats: chats.filter(chat => !projects.some(project => project.id === chat.projectId)) }]
    .filter(group => group.chats.length || group.project && !search && !archived).sort((a, b) => Number(!a.project) - Number(!b.project) || (b.chats[0]?.updatedAt ?? 0) - (a.chats[0]?.updatedAt ?? 0));
  return <>
    <button type="button" className="agent-new" onClick={() => onNew()}><Plus size={16} strokeWidth={1.5} aria-hidden="true" />New chat</button>
    <label className="agent-search"><Search size={16} strokeWidth={1.5} aria-hidden="true" /><input type="search" aria-label="Search chats" placeholder="Search chats" value={search} onChange={event => onSearch(event.target.value)} />{search && <button type="button" className="agent-icon" aria-label="Clear the search" onClick={() => onSearch('')}><X size={14} strokeWidth={1.5} /></button>}</label>
    <div className="agent-groups">
      {!!drafts.length && <section aria-label="Unsent drafts"><h3>Unsent drafts</h3><ul>{drafts.map(draft => <li key={draft.id} data-selected={draft.selected || undefined}><button type="button" className="agent-chat" aria-label={`${draft.label}, ${draft.detail}`} aria-current={draft.selected ? 'page' : undefined} onClick={draft.open}><span>{draft.label}</span><small>{draft.detail}</small></button></li>)}</ul></section>}
      {archived && <p className="agent-quiet agent-list-note">Archived chats</p>}
      {groups.map(({ project, chats: rows }) => <section key={project?.id ?? 'none'}>
        <h3><span title={project?.path}>{project?.name ?? 'No project'}</span>{project && !archived && <span className="agent-group-acts">{!rows.length && <button type="button" className="agent-icon" aria-label={`Take ${project.name} out of the list`} title="Take out of the list" onClick={() => onRemoveProject(project.id)}><X size={14} strokeWidth={1.5} /></button>}<button type="button" className="agent-icon" aria-label={`New chat in ${project.name}`} title="New chat here" onClick={() => onNew(project.id)}><Plus size={15} strokeWidth={1.5} /></button></span>}</h3>
        {project?.problem && <p className="agent-quiet agent-list-note">{project.problem}</p>}
        <ul>{rows.map(chat => { const line = chatLine(chat, time);
          return <li key={chat.id} data-selected={chat.id === selected || undefined}>{editing === chat.id ? <Rename title={chat.title} onDone={title => onTitle(chat.id, title)} />
            : <button type="button" className="agent-chat" title={chat.title} aria-label={`${chat.title} ${line.text}`} aria-current={chat.id === selected ? 'page' : undefined} onClick={() => onOpen(chat.id)}><span>{chatTitlePreview(chat.title, 44)}</span><small data-waits={line.waits}>{line.text}</small></button>}
            {editing !== chat.id && <ChatMenu chat={chat} actions={actions} end />}</li>; })}</ul>
      </section>)}
      {state === 'loading' && !chats.length && <p className="agent-quiet agent-list-note" role="status">Opens the chats</p>}
      {state === 'failed' && <div className="agent-list-note" role="alert"><p className="agent-quiet">{error}</p><button type="button" className="ge-btn ge-btn-small" onClick={onRetry}>Try again</button></div>}
      {state === 'ready' && !chats.length && <p className="agent-quiet agent-list-note">{search ? 'No chat has these words.' : archived ? 'Nothing is in the archive.' : 'No chats yet. Your first message starts one.'}</p>}
      {more && <button type="button" className="agent-list-link" onClick={onMore}>Show older chats</button>}
    </div>
    <div className="agent-list-foot">{onAddProject && <button type="button" className="agent-list-link" onClick={onAddProject}>Add a project folder</button>}<button type="button" className="agent-list-link" aria-pressed={archived} onClick={() => onArchived(!archived)}>{archived ? `Back to ${name} chats` : 'Archived chats'}</button></div>
  </>;
}
function Rename({ title, onDone }: { title: string; onDone(title: string | null): void }) {
  const [value, setValue] = useState(title), field = useRef<HTMLInputElement>(null), over = useRef(false);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const done = (next: string | null) => { if (over.current) return; over.current = true; onDone(next && next.trim() && next.trim() !== title ? next.trim() : null); };
  return <form className="agent-rename" onSubmit={event => { event.preventDefault(); done(value); }}><input ref={field} aria-label="Name of the chat" maxLength={120} value={value} onChange={event => setValue(event.target.value)} onBlur={() => done(value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); done(null); } }} /></form>;
}
