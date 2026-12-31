import { useGrowingRows } from '../../../shared/ui/growingRows';
import { citationAuthor } from '../../../shared/publisherLabel';
import {openInvestigationWorkspace} from '../../investigations/ui/investigationSelection';
import InvestigationSourceAttention from './InvestigationSourceAttention';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import { Activity, Bot, CircleHelp, Database, FileText, ListChecks, Maximize2, Minimize2, Network, Trash2, X } from 'lucide-react';
import ResearchActivity from '../../ask-ai/ui/research/ResearchActivity';
import type { ResearchWorkspaceSnapshot } from '../../ask-ai/ui/research/ResearchPanel';
import type { ResearchCitation } from '../../../shared/externalResearch';
import { emptyIntelInvestigation, type IntelAnnotation, type IntelInvestigation } from '../../../shared/intelInvestigation';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';
import { intelRoleLabels } from './intelRoleLabels';
import ExpertCoordination from './ExpertCoordination';

const InvestigationMemory=lazy(()=>import('./InvestigationMemory'));
const ClaimAssessment=lazy(()=>import('./ClaimAssessment'));
export const investigationTabs = ['plan', 'visuals', 'evidence', 'activity', 'agents', 'notes', 'questions'] as const;
export type InvestigationTab = typeof investigationTabs[number];
export function evidenceFor(snapshot: ResearchWorkspaceSnapshot) {
  return snapshot.turns.flatMap(turn => turn.citations.map(citation => ({ turnId: turn.id, citation, state: turn.state })));
}
const headings = { plan: 'Research plan', visuals: 'Agent coordination', evidence: 'Source evidence', activity:'Steps', agents: 'Expert activity', notes: 'Investigation notes', questions: 'Open questions' };
/** The names shown over the full width; each is a word of its heading. */
const tabNames = { plan: 'plan', visuals: 'coordination', evidence: 'evidence', activity: 'steps', agents: 'experts', notes: 'notes', questions: 'questions' };
const icons = { plan: ListChecks, visuals: Network, evidence: Database, activity:Activity, agents: Bot, notes: FileText, questions: CircleHelp };
/** What a run or an expert does now, in one word; finished work says nothing. */
const stateWords: Record<string, string> = { queued: 'Waiting', running: 'Working', failed: 'Did not finish', cancelled: 'Stopped' };
const providerWords: Record<string, string> = { web: 'Web', news: 'News', map: 'Map', memory: 'Memory', gmail: 'Gmail', x: 'X' };
const noteWords: Record<IntelAnnotation['kind'], string> = { note: 'Note', claim: 'Claim · unverified', decision: 'Decision', question: 'Question' };

type EvidenceRow = ReturnType<typeof evidenceFor>[number];
/** Every source of the investigation. A long one holds thousands: rows are added as the reader comes to them. */
const EvidenceRows = React.memo(function EvidenceRows({ evidence, turnIds, onOpenCitation }: { evidence: EvidenceRow[]; /** The questions of the chat, joined, so an unchanged list is not drawn again. */ turnIds: string; onOpenCitation(citation: ResearchCitation): void }) {
  const { shown, more, end } = useGrowingRows(evidence.length), turns = turnIds.split(' ');
  return <>{evidence.slice(0, shown).map(({ citation, turnId, state }) => <article className="intel-state-card" key={`${turnId}:${citation.id}`}><button type="button" className="intel-evidence-title" onClick={() => onOpenCitation(citation)}><h4>{citation.title}</h4></button><small>{[providerWords[citation.provider] || citation.provider, citationAuthor(citation.author), citation.date?.slice(0, 10), turns.length > 1 ? `question ${turns.indexOf(turnId) + 1}` : '', state === 'completed' || state === 'running' ? '' : 'the research stopped early'].filter(Boolean).join(' · ')}</small></article>)}{more && <span ref={end} aria-hidden="true" />}</>;
});
const OPTIONS = 200;

export default function IntelInvestigationPanel({ snapshot, graph, tab, onTab, onOpenCitation, onCanvas, onSave, onRefresh, onDraft, expanded = false, onExpand, onClose }: {
  snapshot: ResearchWorkspaceSnapshot; graph: IntelWorkflow; tab: InvestigationTab; onTab(tab: InvestigationTab): void;
  onOpenCitation(citation: ResearchCitation): void; onCanvas(): void; onSave(value: IntelInvestigation): Promise<void>; onRefresh(): Promise<void>; onDraft(text: string): void; expanded?: boolean;
  /** Absent where it always has the full width. */
  onExpand?(on: boolean): void; onClose(): void;
}) {
  const investigation = snapshot.conversation?.investigation || emptyIntelInvestigation();
  const evidence = useMemo(() => evidenceFor(snapshot), [snapshot.turns]);
  const latest = snapshot.turns.at(-1);
  const retained = [...new Map(snapshot.turns.flatMap(turn => turn.traces.filter(trace => trace.memoryObjectId && trace.state === 'completed').map(trace => [trace.memoryObjectId!, {id: trace.memoryObjectId!, title: turn.question}] as const))).values()];
  const plans = latest?.messages?.filter(item => item.kind === 'plan') || [];
  const deep = snapshot.engine !== 'opencode' && graph.deepThink?.enabled ? graph.deepThink : undefined;
  const expertModeLabel = deep ? `${deep.count} experts work on each question, up to ${deep.concurrency ?? 2} at a time.` : graph.nativeExperts ? 'Up to three experts can help with a question.' : 'One model does all the steps.';
  const agents = (latest?.agents || []).map(agent => (agent.state === 'running' || agent.state === 'queued') && latest?.state !== 'running' ? { ...agent, state: latest?.state === 'cancelled' ? 'cancelled' as const : 'failed' as const } : agent);
  const owner = snapshot.conversation?.id || snapshot.draftKey || 'initial-draft';
  const previousOwner = useRef(owner);
  const [drafts, setDrafts] = useState<Record<string, { draft: string; kind: IntelAnnotation['kind']; selectedEvidence: string }>>({});
  useEffect(() => {
    const previous = previousOwner.current; previousOwner.current = owner;
    // Migrate only this new investigation's draft when its first saved chat is
    // created. Selecting an existing chat supplies a different draft key.
    if (previous !== owner && previous === snapshot.draftKey && snapshot.conversation) setDrafts(current => {
      if (!current[previous] || current[owner]) return current;
      const { [previous]: draft, ...others } = current;
      return { ...others, [owner]: draft };
    });
  }, [owner, snapshot.draftKey, snapshot.conversation?.id]);
  const { draft, kind, selectedEvidence } = drafts[owner] || { draft: '', kind: 'note', selectedEvidence: '' };
  const updateDraft = (patch: Partial<{ draft: string; kind: IntelAnnotation['kind']; selectedEvidence: string }>) => setDrafts(current => ({ ...current, [owner]: { draft, kind, selectedEvidence, ...patch } }));
  const setDraft = (draft: string) => updateDraft({ draft });
  const setKind = (kind: IntelAnnotation['kind']) => updateDraft({ kind });
  const setSelectedEvidence = (selectedEvidence: string) => updateDraft({ selectedEvidence });
  const [find, setFind] = useState('');
  const noteSources = useMemo(() => {
    if (evidence.length <= OPTIONS) return evidence;
    const words = find.toLowerCase().split(/\s+/).filter(Boolean), of = (row: EvidenceRow) => `${row.citation.id} ${row.citation.title} ${row.citation.author || ''}`.toLowerCase();
    const found = (words.length ? evidence.filter(row => { const text = of(row); return words.every(word => text.includes(word)); }) : evidence).slice(0, OPTIONS), chosen = evidence.find(row => `${row.turnId}:${row.citation.id}` === selectedEvidence);
    return chosen && !found.includes(chosen) ? [chosen, ...found] : found;
  }, [evidence, find, selectedEvidence]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const counts = { plan: plans.length, visuals: agents.length + (latest?.roomMessages?.length || 0), evidence: evidence.length + investigation.annotations.filter(item=>item.context?.kind==='memory').length + retained.filter(row=>!investigation.annotations.some(item=>item.context?.kind==='memory'&&item.context.objectId===row.id)).length, activity:latest?.traces.length||0, agents: agents.length, notes: investigation.annotations.filter(item => item.kind !== 'question').length, questions: investigation.annotations.filter(item => item.kind === 'question' && item.questionState!=='resolved').length };
  // Experts have their two sections only when some worked, or while the person looks at one.
  const shownTabs = investigationTabs.filter(value => value === tab || agents.length > 0 || (value === 'visuals' ? counts.visuals > 0 : value !== 'agents'));
  const canEdit = !!snapshot.conversation && !snapshot.running && !snapshot.conversation.archived && !saving;
  const save = async (value: IntelInvestigation) => { if (!canEdit) return; setSaving(true); setError(''); try { await onSave(value); return true; } catch (error) { setError(error instanceof Error ? error.message : 'The note was not saved.'); return false; } finally { setSaving(false); } };
  return <aside className={`intel-investigation-panel${expanded ? ' intel-investigation-expanded' : ''}`} aria-label="Investigation state" data-active-section={tab} data-revision={investigation.revision}>
    <header><h2>{headings[tab]}</h2>
      {onExpand && <button type="button" className="intel-bar-icon" aria-label={expanded ? 'Back beside the chat' : 'Use the full width'} title={expanded ? 'Back beside the chat' : 'Use the full width'} onClick={() => onExpand(!expanded)}>{expanded ? <Minimize2 size={16} strokeWidth={1.6} aria-hidden="true" /> : <Maximize2 size={16} strokeWidth={1.6} aria-hidden="true" />}</button>}
      <button type="button" className="intel-bar-icon" aria-label="Close the evidence" title="Close" onClick={onClose}><X size={17} strokeWidth={1.6} aria-hidden="true" /></button></header>
    <div className="intel-state-tabs" role="tablist" aria-label="Investigation sections">{shownTabs.map((value, index) => { const Icon = icons[value]; return <button key={value} type="button" role="tab" id={`intel-tab-${value}`} tabIndex={tab === value ? 0 : -1} aria-selected={tab === value} aria-controls="intel-state-content" aria-label={`${headings[value]} · ${counts[value]}`} title={headings[value]} onClick={() => onTab(value)} onKeyDown={event => { const length = shownTabs.length; const next = event.key === 'ArrowRight' ? (index + 1) % length : event.key === 'ArrowLeft' ? (index + length - 1) % length : event.key === 'Home' ? 0 : event.key === 'End' ? length - 1 : null; if (next !== null) { event.preventDefault(); onTab(shownTabs[next]); (event.currentTarget.parentElement?.children[next] as HTMLButtonElement | undefined)?.focus(); } }}><Icon size={16} aria-hidden="true" /><small>{tabNames[value]}</small>{counts[value] > 0 && <span>{counts[value]}</span>}</button>; })}</div>
    <div className="intel-state-content" id="intel-state-content" role="tabpanel" aria-labelledby={`intel-tab-${tab}`}>
      {tab === 'visuals' && <ExpertCoordination agents={agents} roomMessages={latest?.roomMessages} conversationId={snapshot.conversation?.id} activeRequestKey={latest?.state === 'running' ? latest.id : undefined} graph={graph} running={snapshot.running}/>}
      {tab==='activity'&&<ResearchActivity traces={(latest?.traces||[]).map(trace=>latest?.state!=='running'&&trace.state==='running'?{...trace,state:latest?.state==='cancelled'?'cancelled':'failed'}:trace)}/>}
      {tab === 'plan' && <>
        {latest && <article className="intel-state-card"><h4>{latest.question}</h4><small>{[stateWords[latest.state], `${snapshot.turns.length} ${snapshot.turns.length === 1 ? 'question' : 'questions'}`, `${evidence.length} ${evidence.length === 1 ? 'source' : 'sources'}`].filter(Boolean).join(' · ')}</small></article>}
        {plans.map(plan => <article className="intel-state-card" key={plan.id}><p className="intel-preformatted">{plan.text}</p></article>)}
        {!plans.length && <p className="intel-state-empty">{latest ? 'The model gave no plan for this question.' : 'No plan yet. Switch on Plan mode in the question field, and the plan shows here.'}</p>}
        <article className="intel-state-card"><h4>Steps in “{graph.name}”</h4><ol className="intel-role-list">{graph.nodes.map(node => <li key={node.id}>{node.name}{node.name !== intelRoleLabels[node.role] && <small>{intelRoleLabels[node.role]}</small>}</li>)}</ol><small>{expertModeLabel}</small><button type="button" className="ge-btn ge-btn-small" onClick={onCanvas}>Edit the steps</button></article>
        {snapshot.conversation && <button type="button" className="ge-btn ge-btn-small intel-across" onClick={() => openInvestigationWorkspace(snapshot.conversation!)}>Use across apps</button>}
      </>}
      {tab === 'evidence' && <><InvestigationSourceAttention investigation={investigation} traces={latest?.traces || []} disabled={!canEdit || saving} onSave={save} /><React.Suspense fallback={<small>Opening shared Memory…</small>}><InvestigationMemory key={owner} investigation={investigation} question={investigation.focus?.terms.join(' ') || latest?.question || ''} retained={retained} disabled={!canEdit} onSave={save} onOpen={onOpenCitation}/></React.Suspense>{!evidence.length && !retained.length && !investigation.annotations.some(item=>item.context?.kind==='memory') && <p className="intel-state-empty">No sources yet. They appear here while the research runs.</p>}{evidence.length > 0 && <EvidenceRows evidence={evidence} turnIds={snapshot.turns.map(turn => turn.id).join(' ')} onOpenCitation={onOpenCitation} />}{evidence.length > 0 && <p className="intel-state-note">These sources were found, not checked. Read one before you rely on it.</p>}</>}
      {tab === 'agents' && <>{!agents.length && <div className="intel-state-empty"><p>No expert has worked on this question.</p><button type="button" className="ge-btn ge-btn-small" onClick={onCanvas}>Choose experts</button></div>}{agents.map(agent => <article className="intel-state-card" key={agent.id}><h4>{agent.name}</h4><p>{agent.task}</p>{agent.summary && <p>{agent.summary}</p>}{stateWords[agent.state] && <small>{stateWords[agent.state]}</small>}</article>)}</>}
      {tab === 'evidence' && error && <p role="alert">{error} Refresh the investigation, then try again. <button type="button" className="ge-btn ge-btn-small" disabled={!canEdit} onClick={() => void onRefresh().then(()=>setError('')).catch(() => setError('Saved investigation could not be refreshed.'))}>Refresh investigation</button></p>}
      {(tab === 'notes' || tab === 'questions') && <>
        {investigation.annotations.filter(item => tab === 'questions' ? item.kind === 'question' : item.kind !== 'question').map(item => <article className="intel-state-card" key={item.id}><p className="intel-note-text">{item.text}</p><small>{noteWords[item.kind]}{item.kind === 'question' ? item.questionState === 'resolved' ? ' · answered' : ' · open' : ''}</small>{item.kind==='claim'&&<React.Suspense fallback={<small>Opening assessment…</small>}><ClaimAssessment key={item.id+JSON.stringify(item.assessment)} item={item} receipts={evidence} disabled={!canEdit} onSave={(assessment,evidence)=>save({...investigation,annotations:investigation.annotations.map(a=>a.id===item.id?{...a,assessment,evidence}:a)})}/></React.Suspense>}{item.evidence.map(ref => { const source = evidence.find(source => source.turnId === ref.turnId && source.citation.id === ref.citationId); return source ? <button key={`${ref.turnId}:${ref.citationId}`} type="button" className="intel-inline-action" onClick={() => onOpenCitation(source.citation)}>{ref.citationId} · {source.citation.title}</button> : <small key={`${ref.turnId}:${ref.citationId}`}>The source is no longer here</small>; })}<div className="intel-annotation-actions">{item.kind==='question'&&<button type="button" disabled={!canEdit} onClick={()=>void save({...investigation,annotations:investigation.annotations.map(value=>value.id===item.id?{...value,questionState:item.questionState==='resolved'?'open':'resolved'}:value)})}>{item.questionState==='resolved'?'Reopen question':'Mark resolved'}</button>}<button type="button" disabled={snapshot.running} onClick={() => onDraft(`Investigate this ${item.kind}: ${item.text}`)}>Use as next question</button><button type="button" aria-label={`Remove ${item.kind}`} disabled={!canEdit} onClick={() => void save({ ...investigation, annotations: investigation.annotations.filter(value => value.id !== item.id) })}><Trash2 size={13} /></button></div></article>)}
        <form className="intel-state-card intel-note-form" onSubmit={async event => { event.preventDefault(); if (!draft.trim()) return; const source = evidence.find(value => `${value.turnId}:${value.citation.id}` === selectedEvidence); const saved = await save({ ...investigation, annotations: [...investigation.annotations, { id: crypto.randomUUID(), kind: tab === 'questions' ? 'question' : kind, text: draft.trim(), evidence: source ? [{ turnId: source.turnId, citationId: source.citation.id }] : [] }] }); if (saved) updateDraft({ draft: '', selectedEvidence: '' }); }}>
          <label><span className="sr-only">{tab === 'questions' ? 'Open question' : 'Note'}</span><textarea aria-label="Investigation annotation" disabled={saving} value={draft} onChange={event => setDraft(event.target.value)} rows={4} maxLength={3000} placeholder={tab === 'questions' ? 'What is still open?' : 'Write a note…'} /></label>
          {tab !== 'questions' && <label>Type<select aria-label="Annotation type" disabled={saving} value={kind} onChange={event => setKind(event.target.value as IntelAnnotation['kind'])}>{(['note', 'claim', 'decision'] as const).map(value => <option key={value} value={value}>{value === 'claim' ? 'Claim' : noteWords[value]}</option>)}</select></label>}
          {evidence.length > OPTIONS && <label>Find a source<input type="search" aria-label="Find a source for the note" disabled={saving} value={find} onChange={event => setFind(event.target.value)} placeholder={`Words of a title. The list shows ${OPTIONS} of ${evidence.length} sources`} /></label>}
          <label>Source<select aria-label="Annotation evidence" disabled={saving} value={selectedEvidence} onChange={event => setSelectedEvidence(event.target.value)}><option value="">None</option>{noteSources.map(value => <option key={`${value.turnId}:${value.citation.id}`} value={`${value.turnId}:${value.citation.id}`}>{value.citation.id} · {value.citation.title}</option>)}</select></label>
          <button type="submit" className="ge-btn ge-btn-primary ge-btn-small" aria-label="Save annotation" disabled={!canEdit || !draft.trim() || investigation.annotations.length >= 1000}>{saving ? 'Saving…' : 'Save'}</button>
          {!snapshot.conversation && <small>Ask a question first; the note is kept with its chat.</small>}
          {snapshot.conversation?.archived ? <small>This chat is archived. Take it out of the archive to add notes.</small> : snapshot.running && <small>You can save when the research is done.</small>}
          {investigation.annotations.length >= 1000 && <small>This chat has 1,000 notes, the most it can hold. Remove one first.</small>}
          {error && <div><p role="alert">{error} Your draft is still here.</p><button type="button" className="ge-btn ge-btn-small" disabled={!canEdit} onClick={async () => { setSaving(true); try { await onRefresh(); setError(''); } catch { setError('The notes could not be read again.'); } finally { setSaving(false); } }}>Refresh saved annotations</button></div>}
        </form>
      </>}
    </div>
  </aside>;
}
