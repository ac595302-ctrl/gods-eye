import React, { useState } from 'react';
import { Check, Copy, Folder, HardDrive, KeyRound, Layers, Sparkles } from 'lucide-react';
import { PictureHeader, SectionHead } from '../../../../shared/ui/hubParts';
import type { ResearchEngineStatus, ResearchModel } from '../../../../shared/externalResearch';
import type { AgentEngineId, AgentProject } from '../../../../shared/agentSessions';

type Step = { text: string; code?: string };
/** One place OpenCode gets models from: what is ready, and the steps when it is not. */
interface Source { key: string; title: string; icon: React.ReactNode; models: ResearchModel[]; connected: boolean; ready: string; missing: string; steps: Step[] }

const LOGIN: Step = { text: 'Open the Terminal app and type this. Choose the provider and paste the key there. God\'s Eye never sees it.', code: 'opencode auth login' };
const CHECK: Step = { text: 'Come back here and press Check again.' };
const CODEX_TIP = { title: 'Codex on this computer', text: 'Codex can also use a model that runs here.', steps: [
  { text: 'Install Ollama or LM Studio and load a model in it. Large models need much free memory.' }, { text: 'Open the Terminal app and start Codex with that model.', code: 'codex --oss --local-provider ollama' }, { text: 'For LM Studio, use this one.', code: 'codex --oss --local-provider lmstudio' }, { text: 'For another local server, add a model_providers entry with its base_url to this file.', code: '~/.codex/config.toml' }] as Step[] };

const prefix = (model: ResearchModel) => { const slash = model.id.indexOf('/'); return slash > 0 ? model.id.slice(0, slash) : ''; };
const count = (models: ResearchModel[], word = 'model') => `${models.length} ${word}${models.length === 1 ? '' : 's'}`;

/** The sources, from the models and providers OpenCode itself reports. Nothing is counted that OpenCode did not list. */
export function modelSources(status: ResearchEngineStatus | null): Source[] {
  const models = status?.models ?? [], providers = status?.providers ?? [];
  const connected = (test: (id: string, name: string) => boolean) => providers.some(provider => provider.connected && test(provider.id, provider.name));
  const isGo = (id: string, name = '') => id === 'opencode-go' || /opencode\s*go\b/i.test(name);
  const zenFree = models.filter(model => prefix(model) === 'opencode' && model.free && !model.local);
  const go = models.filter(model => isGo(prefix(model), model.provider));
  const zenPaid = models.filter(model => prefix(model) === 'opencode' && !model.free && !model.local);
  const router = models.filter(model => prefix(model) === 'openrouter');
  const local = models.filter(model => model.local);
  const known = new Set([...zenFree, ...zenPaid, ...go, ...router, ...local]);
  const other = models.filter(model => !known.has(model));
  const list: Source[] = [
    { key: 'free', title: 'OpenCode free models', icon: <Sparkles size={15} strokeWidth={1.5} />, models: zenFree, connected: zenFree.length > 0,
      ready: `${count(zenFree)}. They share one free allowance: when it is used up, they all stop until it opens again.`, missing: 'OpenCode lists no free models now.', steps: [CHECK] },
    { key: 'go', title: 'OpenCode Go', icon: <Layers size={15} strokeWidth={1.5} />, models: go, connected: go.length > 0 || connected(isGo),
      ready: `Your plan. ${count(go)} with higher limits.`, missing: 'A paid OpenCode plan with more models and higher limits than the free ones.', steps: [
        { text: 'Open this page in your browser and choose the plan.', code: 'https://opencode.ai/go' }, { ...LOGIN, text: 'Open the Terminal app, type this and choose OpenCode Go. Paste the key there. God\'s Eye never sees it.' }, CHECK] },
    { key: 'zen', title: 'OpenCode Zen, paid', icon: <Layers size={15} strokeWidth={1.5} />, models: zenPaid, connected: zenPaid.length > 0,
      ready: `${count(zenPaid)}, billed by OpenCode from credit you add on opencode.ai.`, missing: 'OpenCode lists no paid models now.', steps: [CHECK] },
    { key: 'openrouter', title: 'OpenRouter', icon: <KeyRound size={15} strokeWidth={1.5} />, models: router, connected: router.length > 0 || connected(id => id === 'openrouter'),
      ready: `Your key. ${count(router)}, ${count(router.filter(model => model.free), 'free one')}.`, missing: 'One key gives many models, some of them free.', steps: [
        { text: 'Open this page in your browser and make a key.', code: 'https://openrouter.ai/keys' }, { ...LOGIN, text: 'Open the Terminal app, type this and choose OpenRouter. Paste the key there. God\'s Eye never sees it.' }, CHECK] },
    { key: 'local', title: 'On this computer', icon: <HardDrive size={15} strokeWidth={1.5} />, models: local, connected: local.length > 0,
      ready: `${count(local)}. They work offline and cost nothing.`, missing: 'Needs Ollama or LM Studio with a model loaded, and free memory.', steps: [
        { text: 'Install Ollama or LM Studio and load a model in it. Large models need much free memory.' }, CHECK] },
  ];
  if (other.length) list.push({ key: 'other', title: 'Your other keys', icon: <KeyRound size={15} strokeWidth={1.5} />, models: other, connected: true,
    ready: `${count(other)} from ${[...new Set(other.map(model => model.provider || prefix(model)))].join(', ')}.`, missing: '', steps: [] });
  return list;
}

function Steps({ steps, onCheck }: { steps: Step[]; onCheck(): void }) {
  const [copied, setCopied] = useState('');
  return <div className="agent-source-steps">
    <ol>{steps.map((step, index) => <li key={index}>{step.text}{step.code && <button type="button" className="agent-code" aria-label={`Copy ${step.code}`} title="Copy" onClick={event => { const code = step.code!; void event.currentTarget.ownerDocument.defaultView?.navigator.clipboard.writeText(code).then(() => setCopied(code), () => undefined); }}><code>{step.code}</code>{copied === step.code ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}</button>}</li>)}</ol>
    <button type="button" className="ge-btn ge-btn-small" onClick={onCheck}>Check again</button>
  </div>;
}

/** One source: its state, a "Use" that picks its first usable model, or the steps to set it up. */
function SourceRow({ source, model, onModel, onCheck }: { source: Source; model: ResearchModel | null; onModel(id: string): void; onCheck(): void }) {
  const [open, setOpen] = useState(false);
  const usable = source.models.filter(entry => !entry.note), inUse = Boolean(model && source.models.some(entry => entry.id === model.id));
  const limit = source.models.length > 0 && !usable.length ? source.models.find(entry => entry.note)?.note : undefined;
  return <li className="agent-source" data-ready={source.connected || undefined}>
    <div className="agent-source-row">
      <span className="agent-choice-tile" aria-hidden="true">{source.icon}</span>
      <span><strong>{source.title}</strong><small>{limit ? `${limit}. Choose a model from another source.` : source.connected ? source.ready : source.missing}</small></span>
      {inUse ? <span className="agent-source-state">In use</span>
        : source.connected ? usable.length > 0 && <button type="button" className="ge-btn ge-btn-small" onClick={() => onModel(usable[0].id)}>Use</button>
        : source.steps.length > 0 && <button type="button" className="ge-btn ge-btn-small" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Hide the steps' : 'Set up'}</button>}
    </div>
    {open && !source.connected && <Steps steps={source.steps} onCheck={onCheck} />}
  </li>;
}

/** While the add form is open its own card is not repeated below it. */
function Projects({ projects, projectId, adding, onProject, onAddProject }: { projects: AgentProject[]; projectId?: string; adding?: boolean; onProject(id?: string): void; onAddProject(): void }) {
  if (adding && !projects.length) return null;
  return <><SectionHead title="Start in a project" />
    <ul className="ge-card agent-choices" aria-label="Projects">{projects.map(project => <li key={project.id}><button type="button" aria-pressed={projectId === project.id} disabled={Boolean(project.problem)} onClick={() => onProject(projectId === project.id ? undefined : project.id)}><span className="agent-choice-mark" aria-hidden="true"><Check size={14} strokeWidth={1.5} /></span><span><strong>{project.name}</strong><small>{project.problem ?? project.path}</small></span></button></li>)}
      {!adding && <li><button type="button" onClick={onAddProject}><span className="agent-choice-tile" aria-hidden="true"><Folder size={15} strokeWidth={1.5} /></span><span><strong>Add a project folder</strong><small>It opens in Read only until you choose more.</small></span></button></li>}</ul></>;
}

/** The first page of a new chat: the picture, the composer, the projects, then (OpenCode) where its models come from. */
export default function AgentOpening({ engine, status, model, onModel, onAllModels, onCheck, projects, projectId, adding, onProject, onAddProject, children }: { engine: AgentEngineId; status: ResearchEngineStatus | null; model: ResearchModel | null; onModel(id: string): void; onAllModels(): void; onCheck(): void; projects: AgentProject[]; projectId?: string; adding?: boolean; onProject(id?: string): void; onAddProject(): void; children: React.ReactNode }) {
  const [codexSteps, setCodexSteps] = useState(false);
  const all = status?.models.length ?? 0;
  return <div className="agent-opening">
    {engine === 'opencode' ? <PictureHeader art="binding" at="60% 40%" title="OpenCode" lead="Use many models in the same view as Codex. Start free." /> : <PictureHeader art="junction" at="60% 46%" title="Codex" lead="Work on a project, or ask a question." />}
    <div className="agent-opening-body">
      {children}
      <Projects projects={projects} projectId={projectId} adding={adding} onProject={onProject} onAddProject={onAddProject} />
      {engine === 'opencode' ? <><SectionHead title="Where the models come from">{all > 0 && <button type="button" className="ge-btn ge-btn-small agent-all-models" onClick={onAllModels}>All {all} models</button>}</SectionHead>
        {status ? <ul className="ge-card agent-sources" aria-label="Model sources">{modelSources(status).map(source => <SourceRow key={source.key} source={source} model={model} onModel={onModel} onCheck={onCheck} />)}</ul>
          : <p className="agent-quiet agent-list-note">Reading OpenCode's models.</p>}</>
      : <><SectionHead title="More ways to use Codex" />
        <section className="ge-card agent-tip" aria-label={CODEX_TIP.title}><h4>{CODEX_TIP.title}</h4><p>{CODEX_TIP.text}</p>
          {codexSteps ? <Steps steps={CODEX_TIP.steps} onCheck={onCheck} /> : <div><button type="button" className="ge-btn ge-btn-small" aria-expanded={false} onClick={() => setCodexSteps(true)}>Show me the steps</button></div>}</section></>}
    </div>
  </div>;
}
