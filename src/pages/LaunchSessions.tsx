import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, ArrowLeft, Bookmark, Boxes, Check, Library, MessageSquareText, Network, Pencil, RefreshCw, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import { conversationClient } from '../features/ask-ai/ui/research/conversationClient';
import { listRetainedAppRecords } from '../platform/memory/adapter/appDataReceiver';
import { currentSessionSettings, readStoredSessionSettings, saveSessionSettings, type SessionSettings } from '../platform/sessions/sessionSettings';
import SessionSettingsFields from './SessionSettingsFields';
import { readCachedSessions, writeCachedSessions } from './launchSessionCache';
import { namedSessions } from './launchNamedSessions';
import { savedConstructSessions, savedMapSessions, savedResearchSessions, type LaunchSession } from './launchSessionIndex';
import { removeWorkspaceSession, renameWorkspaceSession, SESSION_NAME_MAX } from '../platform/sessions/workspaceSessions';
import { renameNeuralWorkspace } from '../features/neural-map/runtime/neuralWorkspaceIndex';
import { openSessionWindow } from '../platform/sessions/windowSession';
import { useOpenSessions } from '../platform/sessions/openSessions';
import OpenSessionsList from '../platform/sessions/OpenSessionsList';
import SessionsTogetherSettings from '../platform/sessions/SessionsTogetherSettings';
import './launchSessions.css';

const FILTERS = [['all', 'All'], ['session', 'Named'], ['map', 'Maps'], ['construct', 'Constructs'], ['research', 'Research']] as const;
const ICONS = { session: Bookmark, map: Network, construct: Boxes, research: MessageSquareText };
const KIND = { session: 'Session', map: 'Neural Map', construct: 'Construct', research: 'Intel Search' };
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Saved work, listed at once from the last reading and refreshed behind it (owner, 30 Nov 2026). */
export default function LaunchSessions({ onClose, onOpen, onBrowse }: { onClose(): void; onOpen(session: LaunchSession): void; onBrowse(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [cached] = useState(() => readCachedSessions(localStorage));
  const [maps, setMaps] = useState(() => savedMapSessions(localStorage));
  const [named, setNamed] = useState(() => namedSessions(localStorage));
  const [renaming, setRenaming] = useState<{ key: string; name: string; busy?: boolean; error?: string } | null>(null);
  const [constructs, setConstructs] = useState<LaunchSession[]>(cached.constructs);
  const [research, setResearch] = useState<LaunchSession[]>(cached.research);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [generation, refresh] = useState(0);
  const [filter, setFilter] = useState<typeof FILTERS[number][0]>('all');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(40);
  const [own, setOwn] = useState(() => readStoredSessionSettings().sessions);
  const [editing, setEditing] = useState<string | null>(null);
  const [base, setBase] = useState<SessionSettings | null>(() => readStoredSessionSettings().defaults || null);
  useEffect(() => { dialog.current?.showModal(); back.current?.focus(); }, []);
  // Another window for a session: two sessions at once (owner, 6 Dec 2026).
  const [windowNotice, setWindowNotice] = useState('');
  const openInWindow = (key: string) => { setWindowNotice(''); void openSessionWindow(key).then(result => setWindowNotice(result.opened ? 'Opened in another window.' : result.reason || 'The window could not be opened.')); };
  // What a session without its own settings would use: read once, only when someone opens the settings.
  useEffect(() => {
    if (!editing || base) return;
    const owner = new AbortController();
    void currentSessionSettings(owner.signal).then(value => { if (!owner.signal.aborted) setBase(value); }).catch(() => { if (!owner.signal.aborted) setBase({ feed: true, off: [] }); });
    return () => owner.abort();
  }, [editing, base]);
  useEffect(() => {
    const controller = new AbortController(), deadline = setTimeout(() => controller.abort(), 10_000);
    setMaps(savedMapSessions(localStorage)); setErrors([]); setLoading(true);
    const signal = controller.signal;
    const load = async () => {
      let nextConstructs: LaunchSession[] | undefined, nextResearch: LaunchSession[] | undefined;
      await Promise.allSettled([
        listRetainedAppRecords('node-scenes', { limit: 200, signal }).then(refs => { if (!signal.aborted) setConstructs(nextConstructs = savedConstructSessions(refs)); }).catch(() => { if (!signal.aborted) setErrors(value => [...value, 'Saved constructs could not be read.']); }),
        conversationClient.list(signal).then(data => { if (!signal.aborted) setResearch(nextResearch = savedResearchSessions(data)); }).catch(() => { if (!signal.aborted) setErrors(value => [...value, 'Intel chats could not be read.']); }),
      ]);
      clearTimeout(deadline);
      if (signal.aborted) return;
      setLoading(false);
      writeCachedSessions(localStorage, { constructs: nextConstructs, research: nextResearch });
    };
    signal.addEventListener('abort', () => { if (controller.signal.reason === 'closed') return; setLoading(false); setErrors(value => [...value, 'Saved work took too long to answer.']); }, { once: true });
    void load();
    return () => { controller.abort('closed'); clearTimeout(deadline); };
  }, [generation]);
  const sessions = useMemo(() => [...named, ...maps.sessions, ...constructs, ...research].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)), [named, maps, constructs, research]);
  const working = useOpenSessions().filter(item => !item.here && (item.background || item.running.length));
  const words = query.trim().toLocaleLowerCase();
  const matching = sessions.filter(item => (filter === 'all' || item.kind === filter) && (!words || `${item.title} ${KIND[item.kind]}`.toLocaleLowerCase().includes(words)));
  const count = (id: typeof FILTERS[number][0]) => id === 'all' ? sessions.length : sessions.filter(item => item.kind === id).length;
  const change = (key: string, settings: SessionSettings | null) => { saveSessionSettings(key, settings); setOwn(readStoredSessionSettings().sessions); };
  /** A session and a map are renamed on this device; a chat keeps its name with the chat. */
  const rename = async () => {
    const session = renaming && sessions.find(item => item.key === renaming.key), name = renaming?.name.replace(/\s+/g, ' ').trim();
    if (!session || !name || renaming.busy) return;
    if (name === session.title) return setRenaming(null);
    const id = session.key.slice(session.kind.length + 1);
    try {
      if (session.kind === 'session') { if (!renameWorkspaceSession(id, name)) throw Error('This session is no longer saved.'); setNamed(namedSessions(localStorage)); }
      else if (session.kind === 'map') { if (!renameNeuralWorkspace(localStorage, id, name)) throw Error('This map could not be renamed here. Open it and rename it there.'); setMaps(savedMapSessions(localStorage)); }
      else {
        setRenaming({ ...renaming, busy: true });
        const saved = await conversationClient.update(id, { title: name });
        const next = research.map(item => item.key === session.key ? { ...item, title: saved.title || name } : item);
        setResearch(next); writeCachedSessions(localStorage, { research: next });
      }
      setRenaming(null);
    } catch (error) { setRenaming(current => current && { ...current, busy: false, error: error instanceof Error ? error.message : 'The new name was not saved.' }); }
  };
  const remove = (session: LaunchSession) => { removeWorkspaceSession(session.key.slice('session:'.length)); saveSessionSettings(session.key, null); setNamed(namedSessions(localStorage)); setEditing(null); };
  return <dialog ref={dialog} className="launch-sessions" aria-labelledby="launch-sessions-title" onCancel={event => { event.preventDefault(); if (renaming) setRenaming(null); else if (editing) setEditing(null); else onClose(); }}>
    <header>
      <button ref={back} type="button" className="launch-session-icon-button" aria-label="Back" title="Back" onClick={onClose}><ArrowLeft size={17}/></button>
      <h2 id="launch-sessions-title">Sessions</h2>
      <button type="button" className="launch-session-icon-button" aria-label="Refresh saved sessions" title="Refresh" disabled={loading} onClick={() => refresh(value => value + 1)}><RefreshCw size={16} className={loading ? 'is-turning' : ''}/></button>
    </header>
    <div className="launch-session-controls">
      <nav aria-label="Saved work types">{FILTERS.map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => { setFilter(id); setShown(40); }}>{label}<small>{count(id)}</small></button>)}</nav>
      <label><Search size={15}/><input type="search" aria-label="Find a saved session" placeholder="Find" value={query} onChange={event => { setQuery(event.target.value); setShown(40); }}/></label>
    </div>
    <div className="launch-session-list" aria-busy={loading}>
      {working.length > 0 && !words && <section className="launch-sessions-working" aria-labelledby="launch-sessions-working"><h3 id="launch-sessions-working">Working now</h3><OpenSessionsList sessions={working} inPlace onOpened={onClose}/></section>}
      {maps.error && <p role="alert">{maps.error}</p>}
      {errors.map(error => <p role="alert" key={error}>{error} <button type="button" onClick={() => refresh(value => value + 1)}>Retry</button></p>)}
      <ul>{matching.slice(0, shown).map(session => {
        const Icon = ICONS[session.kind], settings = own[session.key], open = editing === session.key;
        return <li key={session.key} data-open={open}>
          <div className="launch-session-row">
            {renaming?.key === session.key
              ? <form className="launch-session-rename" onSubmit={event => { event.preventDefault(); void rename(); }}>
                <Icon size={18} aria-hidden="true"/>
                <input autoFocus aria-label={`New name for ${session.title}`} maxLength={session.kind === 'session' ? SESSION_NAME_MAX : 120} disabled={renaming.busy} value={renaming.name} onFocus={event => event.currentTarget.select()}
                  onChange={event => setRenaming({ key: session.key, name: event.target.value })} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setRenaming(null); } }}/>
                <button type="submit" className="launch-session-gear" data-own="true" disabled={renaming.busy || !renaming.name.trim()} aria-label="Save name" title="Save name"><Check size={16}/></button>
              </form>
              : <><button type="button" className="launch-session-open" onClick={() => onOpen(session)}>
                <Icon size={18} aria-hidden="true"/>
                <span><strong>{session.title}</strong><small>{KIND[session.kind]}{session.updatedAt ? ` · ${day(session.updatedAt)}` : ''}{settings ? ' · own settings' : ''}</small></span>
              </button>
              {session.kind === 'session' && <button type="button" className="launch-session-gear" aria-label={`Open ${session.title} in another window`} title="Open in another window" onClick={() => openInWindow(session.key)}><AppWindow size={15}/></button>}
              {session.kind !== 'construct' && <button type="button" className="launch-session-gear" aria-label={`Rename ${session.title}`} title="Rename" onClick={() => { setEditing(null); setRenaming({ key: session.key, name: session.title }); }}><Pencil size={15}/></button>}
              <button type="button" className="launch-session-gear" data-own={Boolean(settings)} aria-label={`Settings for ${session.title}`} title="Session settings" aria-expanded={open} onClick={() => setEditing(open ? null : session.key)}><SlidersHorizontal size={15}/></button></>}
          </div>
          {renaming?.key === session.key && renaming.error && <p className="launch-session-error" role="alert">{renaming.error}</p>}
          {open && <section className="launch-session-settings" aria-label={`Settings for ${session.title}`}>
            {settings || base ? <SessionSettingsFields value={settings || base!} onChange={next => change(session.key, next)}/> : <p role="status">Reading the current settings…</p>}
            <footer>{session.kind === 'session' && <button type="button" onClick={() => remove(session)} aria-label={`Remove ${session.title} from Sessions`}><Trash2 size={13} aria-hidden="true"/> Remove from list</button>}<p>{settings ? 'Set when you open this session, and set back when you open another.' : 'Uses your usual settings. Change one to give this session its own.'}</p>{settings && <button type="button" onClick={() => change(session.key, null)}>Use the usual settings</button>}</footer>
          </section>}
        </li>;
      })}</ul>
      {!matching.length && !loading && <div className="launch-sessions-empty"><Library size={22}/><h3>{words ? 'No sessions match' : 'Nothing saved here yet'}</h3>{!words && <p>Map workspaces, constructs and Intel chats appear here as you save them.</p>}</div>}
      {!matching.length && loading && <div className="launch-sessions-empty" role="status"><p>Reading saved work…</p></div>}
      {matching.length > shown && <button type="button" className="launch-session-more" onClick={() => setShown(value => value + 40)}>Show {Math.min(40, matching.length - shown)} more</button>}
    </div>
    <div className="launch-session-together"><SessionsTogetherSettings compact /></div>
    <footer className="launch-session-foot"><button type="button" onClick={onBrowse}>All saved work</button><button type="button" onClick={() => openInWindow('new')}>New session in another window</button>{windowNotice && <p role="status">{windowNotice}</p>}</footer>
  </dialog>;
}
