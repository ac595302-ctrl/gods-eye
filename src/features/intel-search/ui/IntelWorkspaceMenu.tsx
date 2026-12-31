import { notify } from '../../../platform/notifications/notify';
import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, ArrowLeft, ChevronRight, Copy, Download, Folder, FolderInput, FolderPlus, Pencil, Search, SquarePen, Trash2, X } from 'lucide-react';
import { homeProject, type ResearchProject, type SavedResearchConversation } from '../../../shared/researchConversations';
import { conversationClient } from '../../ask-ai/ui/research/conversationClient';
import { changeTrashedChats } from '../../ask-ai/ui/research/chatStorageClient';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { useKeptState } from '../../../platform/keptState';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import { chatPeriod } from './chatPeriod';
import { menuKeys } from './menuKeys';

type Chats = { projects: ResearchProject[]; conversations: SavedResearchConversation[] };
const FIRST = 12;
const dots = <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.35" /><circle cx="8" cy="8" r="1.35" /><circle cx="13" cy="8" r="1.35" /></svg>;
const look = { size: 17, strokeWidth: 1.6, 'aria-hidden': true } as const;
const newestFirst = (chats: SavedResearchConversation[]) => [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/** The chats of Intel Search, beside the conversation (owner, 23 Dec 2026: "what is this sidebar button when it's not really a
 * sidebar, it's just another menu?"). One list for the chats, the projects and the archive; what can be done with a chat
 * stands on its row. In a narrow window the same list lies over the conversation. Opening it starts no model. */
export default function IntelChats({ current, changed, busy, beside, begun, onOpen, onDetails, onGone, onClose }: {
  current: SavedResearchConversation | null;
  /** Another value means that the open chat was saved or renamed: the list is read again. */
  changed: string; busy: boolean; beside: boolean;
  /** Another value means that a new chat was begun: a chat that is still being read must not replace it. */
  begun: number;
  onOpen(chat: SavedResearchConversation, created?: boolean): void; onDetails(chat: SavedResearchConversation): void; onGone(): void; onClose(): void;
}) {
  const [data, setData] = useKeptState<Chats | null>('intel-search:chats', null);
  const [readError, setReadError] = useState(''), [actionError, setActionError] = useState('');
  const problem = actionError || readError;
  const [working, setWorking] = useState(false), [version, setVersion] = useState(0);
  const [query, setQuery] = useState(''), [all, setAll] = useState(false), [opened, setOpened] = useState<string[]>([]), [archive, setArchive] = useState(false);
  const [naming, setNaming] = useState<{ id: string; title: string } | null>(null), [project, setProject] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ chat: SavedResearchConversation; top: number; page: 'all' | 'move' } | null>(null), [folder, setFolder] = useState<{ project: ResearchProject; top: number } | null>(null);
  const [undo, setUndo] = useState<{ words: string; back(): Promise<unknown> } | null>(null);
  const root = useRef<HTMLElement>(null), menuBox = useRef<HTMLDivElement>(null), alive = useRef(true), now = useRef(begun); now.current = begun;
  useCloseOnOutside(menuBox, Boolean(menu || folder), () => { setMenu(null); setFolder(null); });
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const owner = new AbortController(), limit = setTimeout(() => owner.abort(), 10_000); let active = true;
    conversationClient.list(owner.signal).then(value => { if (active) { setData(value); setReadError(''); } })
      .catch(() => { if (active) setReadError('Your chats could not be read.'); }).finally(() => clearTimeout(limit));
    return () => { active = false; clearTimeout(limit); owner.abort(); };
  }, [changed, version]);
  useEffect(() => { menuBox.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(); }, [menu?.chat.id, menu?.page, folder?.project.id]);

  const run = async (work: () => Promise<unknown>) => {
    if (working) return; setWorking(true); setActionError('');
    try { await work(); } catch (error) { if (alive.current) setActionError(error instanceof Error ? error.message : 'This did not work.'); }
    finally { if (alive.current) { setWorking(false); setVersion(value => value + 1); } }
  };
  const change = (chat: SavedResearchConversation, patch: { title?: string; archived?: boolean; projectId?: string }) => run(async () => {
    const saved = await conversationClient.update(chat.id, patch);
    if (chat.id === current?.id) onDetails(saved);
    if (patch.archived !== undefined) setUndo(patch.archived ? { words: 'The chat is in the archive.', back: () => conversationClient.update(chat.id, { archived: false }).then(value => { if (chat.id === current?.id) onDetails(value); }) } : null);
  });
  const open = (chat: SavedResearchConversation) => { if (chat.id === current?.id) { if (!beside) onClose(); return; } const at = begun; void run(async () => { const saved = await conversationClient.read(chat.id); if (!alive.current || now.current !== at) return; onOpen(saved); if (!beside) onClose(); }); };
  const remove = (chat: SavedResearchConversation) => run(async () => {
    const { trashVersion } = await conversationClient.remove(chat.id);
    if (chat.id === current?.id) onGone();
    setUndo(trashVersion ? { words: 'The chat is in the Recycle Bin.', back: () => changeTrashedChats('restore', [{ id: chat.id, trashVersion }]) } : null);
  });
  // The project goes, its chats stay. Undo makes the project again and files the same chats in it.
  const dissolve = (gone: ResearchProject) => run(async () => {
    const { project: old, moved } = await conversationClient.removeProject(gone.id, home!); if (current && moved.includes(current.id)) onDetails({ ...current, projectId: home! });
    setUndo({ words: moved.length ? `The project is gone. ${moved.length === 1 ? 'Its chat stands' : `Its ${moved.length} chats stand`} with your other chats.` : 'The project is gone.', back: () => conversationClient.createProject(old.name, old.workspace, moved) });
  });
  const save = (chat: SavedResearchConversation) => run(async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await conversationClient.export(chat.id), null, 2)], { type: 'application/json' })), link = document.createElement('a');
    link.href = url; link.download = `chat-${chat.id}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify({ featureId: 'intel-search', level: 'success', passing: true, title: 'The chat is saved as a file', message: chat.title });
  });

  const projects = data?.projects || [], chats = newestFirst(data?.conversations || []), words = query.trim().toLocaleLowerCase();
  const home = homeProject(projects, 'Intel Search')?.id, active = chats.filter(chat => !chat.archived), archived = chats.filter(chat => chat.archived);
  const known = new Set(projects.map(item => item.id)), own = active.filter(chat => chat.projectId === home || !known.has(chat.projectId)), others = projects.filter(item => item.id !== home);
  const found = words ? chats.filter(chat => `${chat.title} ${chat.summary || ''}`.toLocaleLowerCase().includes(words)) : [];
  const shown = all ? own : own.slice(0, FIRST);
  const below = (button: HTMLElement, room: number) => { const box = button.parentElement!.getBoundingClientRect(), host = root.current!.getBoundingClientRect(); return Math.max(8, Math.min(box.bottom - host.top + 4, host.height - room)); };
  const row = (chat: SavedResearchConversation, note?: string) => naming?.id === chat.id
    ? <form key={chat.id} className="intel-chat-name" onSubmit={event => { event.preventDefault(); const title = naming.title.trim(); setNaming(null); if (title && title !== chat.title) void change(chat, { title }); }}>
        <input autoFocus aria-label="Chat name" maxLength={120} value={naming.title} onFocus={event => event.target.select()} onChange={event => setNaming({ id: chat.id, title: event.target.value })} onBlur={event => event.currentTarget.form?.requestSubmit()} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setNaming(null); } }} />
      </form>
    : <div key={chat.id} className="intel-chat" data-menu={menu?.chat.id === chat.id || undefined}>
        <button type="button" className="intel-chat-open" aria-label={chat.title} aria-current={current?.id === chat.id ? 'page' : undefined} disabled={(busy && chat.id !== current?.id) || working} title={busy && chat.id !== current?.id ? 'Another chat can open when this answer is complete.' : undefined} onClick={() => open(chat)}><span>{chat.title}</span>{note && <small>{note}</small>}</button>
        <button type="button" className="intel-chat-more" aria-label={`Actions for ${chat.title}`} title="Rename, move, archive or remove" aria-haspopup="menu" aria-expanded={menu?.chat.id === chat.id} onClick={event => { const top = below(event.currentTarget, 300); setFolder(null); setMenu(value => value?.chat.id === chat.id ? null : { chat, top, page: 'all' }); }}>{dots}</button>
      </div>;
  const item = (icon: React.ReactNode, label: string, act: () => void, off = false) => <button type="button" role="menuitem" disabled={off} onClick={() => { setMenu(null); setFolder(null); act(); }}>{icon}<span>{label}</span></button>;
  const locked = working || Boolean(menu && busy && menu.chat.id === current?.id);
  let period = '';
  return <aside ref={root} className="intel-chats" id="intel-chats" aria-label="Saved chats" data-beside={beside || undefined} onKeyDown={event => { if (event.key !== 'Escape') return; if (menu || folder) { event.stopPropagation(); setMenu(null); setFolder(null); } else if (!beside) { event.stopPropagation(); onClose(); } }}>
    <label className="intel-chats-search"><Search size={15} aria-hidden="true" /><input aria-label="Search saved chats" placeholder="Search chats" maxLength={200} value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" aria-label="Clear the search" onClick={() => setQuery('')}><X size={14} aria-hidden="true" /></button>}</label>
    {problem && <div className="intel-chats-problem" role="alert"><span>{problem}</span><button type="button" className="ge-btn ge-btn-small" onClick={() => { setActionError(''); setVersion(value => value + 1); }}>Try again</button></div>}
    <div className="intel-chats-list">
      {!data && !problem && <LoadingSkeleton label="Reading your chats" shape="lines" count={6} />}
      {data && (words
        ? <nav aria-label="Chat results">{found.map(chat => row(chat, [chat.projectId !== home && projects.find(entry => entry.id === chat.projectId)?.name, chat.archived && 'Archive'].filter(Boolean).join(', ')))}{!found.length && <p>No chat has these words.</p>}</nav>
        : <>
          <nav aria-label="Chats">{shown.map(chat => { const next = chatPeriod(chat.updatedAt), head = next !== period; period = next; return <React.Fragment key={chat.id}>{head && <h3>{next}</h3>}{row(chat)}</React.Fragment>; })}
            {!own.length && <p>Your chats stand here.</p>}
            {own.length > FIRST && <button type="button" className="intel-chats-line" onClick={() => setAll(value => !value)}>{all ? 'Show fewer chats' : `Show ${own.length - FIRST} older ${own.length - FIRST === 1 ? 'chat' : 'chats'}`}</button>}</nav>
          <section aria-label="Projects"><header><h3>Projects</h3><button type="button" aria-label="New project" title="New project" disabled={working} onClick={() => setProject(value => value === null ? '' : null)}><FolderPlus {...look} /></button></header>
            {project !== null && <form className="intel-chat-name" onSubmit={event => { event.preventDefault(); const name = project.trim(); if (!name) return; setProject(null); void run(async () => { const made = await conversationClient.createProject(name, 'Intel Search'); setOpened(values => [...values, made.id]); }); }}><input autoFocus aria-label="Project name" placeholder="Name of the project" maxLength={100} value={project} onChange={event => setProject(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setProject(null); } }} /><button type="submit" className="ge-btn ge-btn-small" disabled={!project.trim()}>Create</button></form>}
            {others.map(entry => { const inside = active.filter(chat => chat.projectId === entry.id), on = opened.includes(entry.id); return <div key={entry.id} className="intel-project">
              {naming?.id === entry.id ? <form className="intel-chat-name" onSubmit={event => { event.preventDefault(); const name = naming.title.trim(); setNaming(null); if (name && name !== entry.name) void run(() => conversationClient.renameProject(entry.id, name)); }}>
                <input autoFocus aria-label="Project name" maxLength={100} value={naming.title} onFocus={event => event.target.select()} onChange={event => setNaming({ id: entry.id, title: event.target.value })} onBlur={event => event.currentTarget.form?.requestSubmit()} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setNaming(null); } }} />
              </form>
              : <div className="intel-chat" data-menu={folder?.project.id === entry.id || undefined}><button type="button" className="intel-chats-line" aria-expanded={on} onClick={() => setOpened(values => on ? values.filter(id => id !== entry.id) : [...values, entry.id])}><ChevronRight size={14} aria-hidden="true" /><Folder {...look} /><span>{entry.name}</span><em>{inside.length || ''}</em></button>
                <button type="button" className="intel-chat-more" aria-label={`Actions for ${entry.name}`} title="New chat, rename or remove" aria-haspopup="menu" aria-expanded={folder?.project.id === entry.id} onClick={event => { const top = below(event.currentTarget, 170); setMenu(null); setFolder(value => value?.project.id === entry.id ? null : { project: entry, top }); }}>{dots}</button></div>}
              {on && <div className="intel-project-chats">{inside.map(chat => row(chat))}{!inside.length && <p>No chat yet.</p>}</div>}</div>; })}</section>
          {archived.length > 0 && <section aria-label="Archive"><button type="button" className="intel-chats-line" aria-expanded={archive} onClick={() => setArchive(value => !value)}><ChevronRight size={14} aria-hidden="true" /><Archive {...look} /><span>Archive</span><em>{archived.length}</em></button>{archive && <div className="intel-project-chats">{archived.map(chat => row(chat))}</div>}</section>}
        </>)}
    </div>
    {undo && <div className="intel-chats-undo" role="status"><span>{undo.words}</span><button type="button" className="ge-btn ge-btn-small" disabled={working} onClick={() => { const { back } = undo; setUndo(null); void run(back); }}>Undo</button></div>}
    {menu && <div ref={menuBox} className="intel-menu intel-chat-actions" role="menu" aria-label={`Actions for ${menu.chat.title}`} style={{ top: menu.top }} onKeyDown={menuKeys}>
      {menu.page === 'all' ? <>
        {item(<Pencil {...look} />, 'Rename', () => setNaming({ id: menu.chat.id, title: menu.chat.title }), locked)}
        <button type="button" role="menuitem" disabled={locked || projects.length < 2} onClick={() => setMenu({ ...menu, page: 'move' })}><FolderInput {...look} /><span>Move to a project</span></button>
        {item(<Copy {...look} />, 'Make a copy', () => void run(async () => { onOpen(await conversationClient.fork(menu.chat.id)); if (!beside) onClose(); }), busy || working)}
        {item(<Download {...look} />, 'Save as a file', () => void save(menu.chat), working)}
        {menu.chat.archived ? item(<ArchiveRestore {...look} />, 'Take out of the archive', () => void change(menu.chat, { archived: false }), locked) : item(<Archive {...look} />, 'Archive', () => void change(menu.chat, { archived: true }), locked)}
        <hr />
        {item(<Trash2 {...look} />, 'Move to Recycle Bin', () => void remove(menu.chat), locked)}
      </> : <>
        <button type="button" className="intel-menu-back" onClick={() => setMenu({ ...menu, page: 'all' })}><ArrowLeft {...look} /><span>Move to a project</span></button>
        {projects.filter(entry => entry.id !== menu.chat.projectId).map(entry => <React.Fragment key={entry.id}>{item(<Folder {...look} />, entry.id === home ? 'Chats, without a project' : entry.name, () => void change(menu.chat, { projectId: entry.id }), locked)}</React.Fragment>)}
      </>}
    </div>}
    {folder && <div ref={menuBox} className="intel-menu intel-chat-actions" role="menu" aria-label={`Actions for ${folder.project.name}`} style={{ top: folder.top }} onKeyDown={menuKeys}>
      {item(<SquarePen {...look} />, 'New chat in this project', () => { const { id } = folder.project; void run(async () => { onOpen(await conversationClient.create(id, 'New chat'), true); setOpened(values => values.includes(id) ? values : [...values, id]); if (!beside) onClose(); }); }, busy || working)}
      {item(<Pencil {...look} />, 'Rename', () => setNaming({ id: folder.project.id, title: folder.project.name }), working)}
      {/* The project of another feature is that feature's own; its chats would lose their place there. */}
      {folder.project.workspace === 'Intel Search' && <><hr />{item(<Trash2 {...look} />, 'Remove the project', () => void dissolve(folder.project), working || busy || !home)}</>}
    </div>}
  </aside>;
}
