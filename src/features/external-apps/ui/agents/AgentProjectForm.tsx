import React, { useEffect, useRef, useState } from 'react';
import { Folder, X } from 'lucide-react';
import type { AgentEngineId, AgentProject } from '../../../../shared/agentSessions';
import type { AgentClient } from './agentClient';
import { words } from './useAgentChat';

/** A folder to work on. The person types its path, takes a suggestion or drops the folder here; the server checks it. */
export default function AgentProjectForm({ client, engine, onAdded, onClose }: { client: AgentClient; engine: AgentEngineId; onAdded(project: AgentProject): void; onClose(): void }) {
  const [path, setPath] = useState('~/'), [found, setFound] = useState<Array<{ name: string; path: string }>>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false), field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => { const owner = new AbortController(), timer = setTimeout(() => client.folders(engine, path, owner.signal).then(setFound, () => { if (!owner.signal.aborted) setFound([]); }), 120); return () => { clearTimeout(timer); owner.abort(); }; }, [client, engine, path]);
  const add = async (folder: string) => { setBusy(true); setError(''); try { onAdded(await client.addProject(engine, folder)); } catch (reason) { setError(words(reason, 'The folder was not added.')); setBusy(false); } };
  const drop = (event: React.DragEvent) => { event.preventDefault(); event.stopPropagation(); const file = event.dataTransfer.files[0], folder = file && (window as unknown as { desktopFiles?: { pathForFile(file: File): string } }).desktopFiles?.pathForFile(file); if (folder) setPath(folder); };
  return <form className="ge-card agent-project-form" aria-label="Add a project folder" onSubmit={event => { event.preventDefault(); void add(path); }} onDragOver={event => event.preventDefault()} onDrop={drop} onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
    <header><strong>Add a project folder</strong><button type="button" className="agent-icon" aria-label="Close" onClick={onClose}><X size={15} strokeWidth={1.5} /></button></header>
    <label className="ge-field"><Folder size={16} strokeWidth={1.5} aria-hidden="true" /><input ref={field} aria-label="Path of the folder" spellCheck={false} autoComplete="off" value={path} onChange={event => { setPath(event.target.value); setError(''); }} /></label>
    {found.length > 0 && <ul aria-label="Folders">{found.slice(0, 8).map(folder => <li key={folder.path}><button type="button" onClick={() => { setPath(`${folder.path}/`); field.current?.focus(); }}><Folder size={15} strokeWidth={1.5} aria-hidden="true" />{folder.name}</button></li>)}</ul>}
    {error && <p className="agent-error" role="alert">{error}</p>}
    <footer><button type="submit" className="ge-btn ge-btn-small ge-btn-primary" disabled={busy || !path.trim()}>Use this folder</button><span className="agent-quiet">You can also drop the folder here.</span></footer>
  </form>;
}
