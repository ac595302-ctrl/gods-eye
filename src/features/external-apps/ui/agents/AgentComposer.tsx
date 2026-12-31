import React, { useRef, useState } from 'react';
import { ArrowUp, ChevronDown, Eye, Folder, ListChecks, Paperclip, Plus, Square, X } from 'lucide-react';
import DictationControl from '../../../../components/ai/DictationControl';
import CatalogModelControl from '../../../ask-ai/ui/research/CatalogModelControl';
import type { ResearchAttachment, ResearchEngineStatus, ResearchModel } from '../../../../shared/externalResearch';
import { AGENT_ACCESS_MODES, type AgentAccessMode, type AgentCapabilities, type AgentProject, type AgentUsage } from '../../../../shared/agentSessions';
import AgentMenu from './AgentMenu';
import { duration, money } from './agentWords';

export const ACCESS_WORDS: Record<AgentAccessMode, { name: string; text: string }> = {
  ask: { name: 'Ask me each time', text: 'It reads freely. It asks before it changes a file or runs a command.' },
  copy: { name: 'Work in its copy', text: 'It edits and runs tests in a separate copy. Nothing reaches your project until you say yes.' },
  read: { name: 'Read only', text: 'It can look and answer.' },
};
export function ProjectMenu({ projects, projectId, onProject, onAdd, className = 'ge-composer-quiet' }: { projects: AgentProject[]; projectId?: string; onProject(id?: string): void; onAdd(): void; className?: string }) {
  const name = projects.find(project => project.id === projectId)?.name ?? 'No project';
  return <AgentMenu label={`Project: ${name}`} className={className} button={<><Folder size={15} strokeWidth={1.5} /><span>{name}</span><ChevronDown size={13} strokeWidth={1.5} /></>}>{close => <>
    {[...projects, null].map(project => <button key={project?.id ?? 'none'} type="button" role="menuitemradio" aria-checked={projectId === project?.id} disabled={Boolean(project?.problem)} onClick={() => { close(); onProject(project?.id); }}><span>{project?.name ?? 'No project'}<small>{project ? project.problem ?? project.path : 'A question without a folder'}</small></span></button>)}
    <button type="button" role="menuitem" onClick={() => { close(); onAdd(); }}><Plus size={15} strokeWidth={1.5} />Add a project folder</button></>}</AgentMenu>;
}

/** What the engine reports about the chat: context, cost and allowance. A figure that it does not report is not shown. */
export function UsageLine({ usage }: { usage?: AgentUsage }) {
  if (!usage) return null;
  const { used, window: size, cost, allowance } = usage, share = used !== undefined && size ? Math.min(100, used / size * 100) : undefined;
  if (used === undefined && cost === undefined && !allowance?.length) return null;
  return <div className="agent-usage">{used !== undefined && <span>{used.toLocaleString('en-US')}{size ? ` of ${size.toLocaleString('en-US')}` : ''} tokens used</span>}
    {share !== undefined && <span className="agent-usage-bar" role="img" aria-label={`${Math.round(share)} percent of the context is used`}><i style={{ width: `${share}%` }} /></span>}
    {cost !== undefined && <span>Cost {money(cost)}</span>}
    {allowance?.map((part, index) => <span key={index}>{part.minutes ? part.minutes >= 1440 ? `${Math.round(part.minutes / 1440)} days` : duration(part.minutes * 60_000) : 'Plan'}: {Math.round(part.usedPercent)}% used</span>)}</div>;
}

export default function AgentComposer(props: {
  name: string; caps: AgentCapabilities | null; active: boolean; running: boolean; sending: boolean; sessionKey: string; error: string;
  draft: string; onDraft(text: string): void; field: React.RefObject<HTMLTextAreaElement | null>; onSend(): void; onStop(): void;
  files: ResearchAttachment[]; uploading: number; onFiles(files: File[]): void; onRemoveFile(id: string): void;
  commands: Array<{ name: string; text: string; run(): void }>;
  plan: boolean; onPlan(value: boolean): void;
  access: AgentAccessMode; accessOff: Partial<Record<AgentAccessMode, string>>; onAccess(mode: AgentAccessMode): void;
  projectMenu?: React.ReactNode;
  status: ResearchEngineStatus | null; model: ResearchModel | null; effort?: string; modelsLoading: boolean; modelsError: string; openModels: number;
  onModel(id: string): void; onEffort(value: string): void; onRetry(): void; onManage(): void;
}) {
  const { name, caps, running, draft, commands, plan, access, files } = props, picker = useRef<HTMLInputElement>(null), [at, setAt] = useState(0);
  const slash = draft.startsWith('/') && !/\s/.test(draft) ? commands.filter(command => `/${command.name}`.startsWith(draft.toLowerCase())) : [], chosen = slash[Math.min(at, slash.length - 1)];
  const steer = running && Boolean(caps?.steer) && Boolean(draft.trim()) && !files.length;
  const ready = Boolean(caps?.send && props.model && !props.sending && !props.uploading && (draft.trim() || files.length));
  const run = (command: { run(): void }) => { props.onDraft(''); setAt(0); command.run(); };
  const keys = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Tab' && event.shiftKey && caps?.plan) { event.preventDefault(); props.onPlan(!plan); return; }
    if (slash.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setAt((Math.min(at, slash.length - 1) + (event.key === 'ArrowDown' ? 1 : slash.length - 1)) % slash.length); return; }
    if (event.key === 'Escape' && slash.length) { event.preventDefault(); props.onDraft(''); return; }
    if (event.key === 'Escape' && running && caps?.interrupt) { event.preventDefault(); props.onStop(); return; }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (chosen) run(chosen); else props.onSend(); }
  };
  return <form className="agent-composer ge-composer" onSubmit={event => { event.preventDefault(); props.onSend(); }} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }} onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); props.onFiles([...event.dataTransfer.files]); } }}>
    {slash.length > 0 && <ul className="agent-menu agent-slash" role="listbox" aria-label="Commands" data-side="up">{slash.map(command => <li key={command.name} role="option" aria-selected={command === chosen}><button type="button" tabIndex={-1} onClick={() => run(command)}><b>/{command.name}</b><span>{command.text}</span></button></li>)}</ul>}
    {(props.projectMenu || files.length > 0 || props.uploading > 0) && <div className="agent-composer-top">{props.projectMenu}{files.map(file => <span key={file.id} className="agent-chip"><Paperclip size={13} strokeWidth={1.5} aria-hidden="true" />{file.name}<button type="button" aria-label={`Remove ${file.name}`} onClick={() => props.onRemoveFile(file.id)}><X size={13} strokeWidth={1.5} /></button></span>)}{props.uploading > 0 && <span className="agent-quiet" role="status">Adds the file</span>}</div>}
    <textarea ref={props.field} value={draft} rows={2} aria-label={`Message ${name}`} placeholder={`Ask ${name} anything, / for commands`} disabled={!caps?.send} aria-keyshortcuts="Shift+Tab Escape" onChange={event => { props.onDraft(event.target.value); setAt(0); }} onKeyDown={keys} onPaste={event => { const pasted = [...event.clipboardData.files]; if (pasted.length) { event.preventDefault(); props.onFiles(pasted); } }} />
    <input ref={picker} type="file" multiple hidden aria-hidden="true" tabIndex={-1} onChange={event => { props.onFiles([...event.target.files ?? []]); event.target.value = ''; }} />
    <div className="ge-composer-row">
      <AgentMenu label="Add" title="Add" className="ge-composer-quiet agent-plus" button={<Plus size={17} strokeWidth={1.5} />}>{close => <>
        <button type="button" role="menuitem" onClick={() => { close(); picker.current?.click(); }}><Paperclip size={15} strokeWidth={1.5} />Pictures and files</button>
        {caps?.plan && <button type="button" role="menuitemcheckbox" aria-checked={plan} onClick={() => { close(); props.onPlan(!plan); }}><ListChecks size={15} strokeWidth={1.5} /><span>Plan first<small>It makes a plan and changes nothing. Shift and Tab.</small></span></button>}</>}</AgentMenu>
      <span className="ge-composer-sep" />
      <AgentMenu label={`What ${name} may do: ${ACCESS_WORDS[access].name}`} className="ge-composer-quiet" panelClass="agent-access" disabled={running} title={running ? 'Stop the message first' : undefined} button={<><Eye size={16} strokeWidth={1.5} /><span>{ACCESS_WORDS[access].name}</span><ChevronDown size={13} strokeWidth={1.5} /></>}>{close => AGENT_ACCESS_MODES.map(mode => <button key={mode} type="button" role="menuitemradio" aria-checked={mode === access} disabled={Boolean(props.accessOff[mode])} onClick={() => { close(); if (mode !== access) props.onAccess(mode); }}><span>{ACCESS_WORDS[mode].name}<small>{ACCESS_WORDS[mode].text}</small>{props.accessOff[mode] && <small>{props.accessOff[mode]}</small>}</span></button>)}</AgentMenu>
      {plan && caps?.plan && <button type="button" className="ge-composer-quiet" aria-pressed="true" title="Shift and Tab" onClick={() => props.onPlan(false)}><ListChecks size={15} strokeWidth={1.5} />Plan first</button>}
      <CatalogModelControl label={`${name} model and reasoning`} engines={props.status ? [props.status] : []} engineIds={props.status ? [props.status.id] : []} engineId={props.status?.id} engine={props.status} model={props.model} effort={props.effort} disabled={running || props.sending} openRequest={props.openModels}
        loading={props.modelsLoading} error={props.modelsError} onRetry={props.onRetry} onEngine={() => undefined} onModel={props.onModel} onEffort={props.onEffort} onManage={props.onManage} />
      {/* The mic and Send wrap as one, so Send never drops to a row by itself. */}
      <span className="ge-composer-end"><DictationControl active={props.active} disabled={!caps?.send} sessionKey={props.sessionKey} onTranscript={text => { props.onDraft(draft ? `${draft.trimEnd()} ${text}` : text); props.field.current?.focus(); }} />
      {running && caps?.interrupt && !steer ? <button key="stop" type="button" className="ge-composer-send" aria-label="Stop" title="Stop (Escape)" onClick={props.onStop}><Square size={13} strokeWidth={1.5} aria-hidden="true" /></button>
        : <button key="send" type="submit" className="ge-composer-send" aria-label={running ? 'Add to the running message' : 'Send'} disabled={!ready || running && !steer}><ArrowUp size={17} strokeWidth={1.5} aria-hidden="true" /></button>}</span>
    </div>
    {props.error && <p className="agent-error" role="alert">{props.error}</p>}
  </form>;
}
