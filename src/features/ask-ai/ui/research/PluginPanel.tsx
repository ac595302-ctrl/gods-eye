import React, { useEffect, useState } from 'react';
import { LoaderCircle, Plug, Plus, ShieldCheck, X } from 'lucide-react';
import type { ResearchEngineId, ResearchPluginCatalog } from '../../../../shared/externalResearch';
import type { ResearchClient } from './researchClient';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';

const IntelPluginPicker = React.lazy(() => import('./IntelPluginPicker'));

export default function PluginPanel({ client, engine, intel, selected, onSelected, onClose, busy }: { client: ResearchClient; engine: ResearchEngineId; intel?: boolean; selected: string[]; onSelected(ids: string[]): void; onClose(): void; busy: boolean }) {
  const [catalog, setCatalog] = useState<ResearchPluginCatalog>({ servers: [], tools: [] });
  const [loading, setLoading] = useState(false), [error, setError] = useState(''), [adding, setAdding] = useState(false);
  const [name, setName] = useState(''), [url, setUrl] = useState(''), [bearerEnv, setBearerEnv] = useState('');
  const ownerWindow = useOwnerWindow();
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }; ownerWindow.document.addEventListener('keydown', close); return () => ownerWindow.document.removeEventListener('keydown', close); }, [onClose, ownerWindow]);
  useEffect(() => { const controller = new AbortController(); if (!client.getPlugins) { setError('Plugins are unavailable.'); return; } setLoading(true); client.getPlugins(controller.signal).then(setCatalog).catch(() => { if (!controller.signal.aborted) setError('Plugins are unavailable.'); }).finally(() => { if (!controller.signal.aborted) setLoading(false); }); return () => controller.abort(); }, [client]);
  const action = async (work: () => Promise<ResearchPluginCatalog | undefined>) => { setLoading(true); setError(''); try { const value = await work(); if (value) { setCatalog(value); onSelected(selected.filter(id => value.tools.some(tool => tool.id === id))); } } catch (error) { setError(error instanceof Error ? error.message : 'Plugin request failed.'); } finally { setLoading(false); } };
  return <section className="research-plugin-panel" aria-label="Plugins">
    <header><div><Plug size={17} /><strong>Plugins</strong></div><button type="button" aria-label="Close plugins" onClick={onClose}><X size={16} /></button></header>
    {intel && engine === 'codex' && <React.Suspense fallback={<p role="status">Opening plugin settings…</p>}>
      <IntelPluginPicker busy={busy} />
    </React.Suspense>}
    <h3>Custom servers</h3>
    <p>Connect a trusted MCP server and choose tools for this chat. You review the inputs each time a custom server runs.</p>
    <div className="research-plugin-servers">{catalog.servers.filter(server => server.engines.includes(engine)).map(server => <article key={server.id}>
      <div><strong>{server.name}</strong><small>{server.endpoint} · {server.connected ? 'Connected' : 'Not connected'}</small></div>
      <button type="button" disabled={busy || loading || !server.authConfigured} onClick={() => void action(() => server.connected ? client.disconnectPlugin?.(server.id) : client.connectPlugin?.(server.id))}>{server.connected ? 'Disconnect' : 'Connect & review tools'}</button>
      {!server.authConfigured && <p>Set the bearer-token environment variable on the server and restart. Never paste a credential into chat.</p>}
      {server.connected && <div className="research-plugin-tools">{catalog.tools.filter(tool => tool.serverId === server.id).map(tool => <label key={tool.id}><input type="checkbox" disabled={busy || !selected.includes(tool.id) && selected.length >= 12} checked={selected.includes(tool.id)} onChange={event => onSelected(event.target.checked ? [...selected, tool.id] : selected.filter(id => id !== tool.id))} /><span><strong>{tool.name}</strong><small>{tool.description || 'No description supplied'} · approval every time</small></span></label>)}</div>}
      <button type="button" className="research-plugin-remove" disabled={busy || loading} onClick={() => void action(() => client.disconnectPlugin?.(server.id, true))}>Remove bridge</button>
    </article>)}</div>
    {loading && <p role="status"><LoaderCircle size={14} className="research-spin" />Connecting…</p>}
    {error && <p role="alert">{error}</p>}
    {!adding ? <button type="button" className="research-button" disabled={busy || loading} onClick={() => setAdding(true)}><Plus size={15} />Add MCP bridge</button> : <form onSubmit={event => { event.preventDefault(); void action(async () => { const value = await client.addPlugin?.({ name, url, ...(bearerEnv ? { bearerEnv } : {}), engines: [engine] }); if (value) { setAdding(false); setName(''); setUrl(''); setBearerEnv(''); } return value; }); }}>
      <label>Plugin name<input autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="My document tools" /></label>
      <label>MCP server URL<input required type="url" maxLength={2000} value={url} onChange={event => setUrl(event.target.value)} placeholder="https://your-server.example/mcp" /></label>
      <label>Bearer-token env name (optional)<input maxLength={100} pattern="[A-Z][A-Z0-9_]*" value={bearerEnv} onChange={event => setBearerEnv(event.target.value)} placeholder="MY_PLUGIN_TOKEN—not the token itself" /></label>
      <small>Public or bearer-authenticated Streamable HTTP MCP. Registration does not execute tools. Add credentials in the server’s ignored env file. OAuth-only and desktop-managed connectors need their own supported adapter.</small>
      <div><button type="submit" disabled={busy || loading}>Save bridge</button><button type="button" onClick={() => setAdding(false)}>Cancel</button></div>
    </form>}
    <footer><ShieldCheck size={13} />No native hooks, automatic installs, credential copying, or unattended plugin actions.</footer>
  </section>;
}
