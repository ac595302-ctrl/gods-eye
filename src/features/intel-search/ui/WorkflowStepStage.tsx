import React, { useEffect, useMemo, useRef, useState } from 'react';
import DictationControl from '../../../components/ai/DictationControl';
import { appendDictation } from '../../../shared/dictation';
import { INTEL_BASE_PROMPT_MAX_CHARS } from '../../../shared/intelWorkflow';
import { stableHash } from '../../../utils/stableHash';
import { useFullPromptDraftStore, downloadFullPromptDraft } from '../runtime/fullPromptDraftStore';
import type { RoleActivity } from './intelRoleActivity';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';

export type Step = IntelWorkflow['nodes'][number];
/** What one step of the research plan must do, and the full instructions behind it. */
export default function WorkflowStepStage({ step, busy, seen, full, onFull, onChange, naming, onNamed }: { step: Step; busy: boolean; /** The name is being changed. */ naming: boolean; onNamed(): void; seen: RoleActivity | null; full: boolean; onFull(on: boolean): void; onChange(patch: Partial<Step>): void }) {
  const [base, setBase] = useState<{ text: string; hash: string; boundary: string } | null>(null), [text, setText] = useState(''), [problem, setProblem] = useState(''), [name, setName] = useState(step.name);
  const drafts = useFullPromptDraftStore(state => state.entries), status = useFullPromptDraftStore(state => state.status);
  useEffect(() => { setName(step.name); }, [step.id]);
  // A space at the end of the name stays while the person types; the saved name has none.
  useEffect(() => { setName(current => current.trim() === step.name ? current : step.name); }, [step.name]);
  useEffect(() => {
    const kept = () => useFullPromptDraftStore.getState().entries.find(item => item.nodeId === step.id && item.role === step.role);
    setBase(null); setProblem(''); setText(kept()?.text ?? step.basePrompt ?? '');
    if (!full) return;
    const owner = new AbortController();
    void fetch('/api/connectors/research/intel/roles/' + encodeURIComponent(step.role) + '/prompt', { credentials: 'same-origin', signal: owner.signal }).then(async response => {
      if (!response.ok) throw Error('The full instructions could not be loaded.'); const value = await response.json(); if (owner.signal.aborted) return;
      if (typeof value.text !== 'string' || value.text.length > INTEL_BASE_PROMPT_MAX_CHARS || typeof value.hash !== 'string' || typeof value.boundary !== 'string') throw Error('The full instructions returned unsupported data.');
      setBase(value); setText(kept()?.text ?? step.basePrompt ?? value.text);
    }).catch(error => { if (!owner.signal.aborted) setProblem(error.message); });
    return () => { owner.abort(); useFullPromptDraftStore.getState().flush(); };
  }, [step.id, step.role, full]);
  const kept = drafts.find(item => item.nodeId === step.id && item.role === step.role), accepted = step.basePrompt ?? base?.text ?? '', baseline = useMemo(() => stableHash(accepted), [accepted]);
  const draft = (words = text) => ({ nodeId: step.id, nodeName: step.name, role: step.role, text: words, baseline, updatedAt: Date.now() });
  const write = (words: string) => { setText(words); const store = useFullPromptDraftStore.getState(); if (words === accepted) store.discard({ nodeId: step.id, role: step.role }); else store.stage(draft(words)); };
  // The kept text was deleted elsewhere on this page: the box shows the instructions in use again.
  const had = useRef(false);
  useEffect(() => { if (had.current && !kept && base) setText(accepted); had.current = Boolean(kept); }, [Boolean(kept)]);
  const done = () => useFullPromptDraftStore.getState().discard({ nodeId: step.id, role: step.role });
  return <>
    {naming && <label className="intel-step-name"><span>Name</span><input className="ge-field" value={name} autoFocus maxLength={80} disabled={busy} onBlur={() => setName(step.name)} onKeyDown={event => { if (event.key === 'Enter') onNamed(); }} onChange={event => { setName(event.target.value); if (event.target.value.trim()) onChange({ name: event.target.value }); }} /></label>}
    <section className="intel-step-task"><label htmlFor={`task-${step.id}`}>What it must do</label><div><textarea id={`task-${step.id}`} value={step.prompt} disabled={busy} maxLength={1600} onChange={event => onChange({ prompt: event.target.value })} /><DictationControl disabled={busy} sessionKey={step.id} onTranscript={words => onChange({ prompt: appendDictation(step.prompt, words, 1600) })} /></div></section>
    {seen && <section className="flow-kept"><h3>In the last answer</h3><p>{seen.label}{seen.failed ? `, ${seen.failed} did not work` : ''}. {seen.latest}</p></section>}
    <section className="flow-kept"><div className="intel-step-full"><div><h3>Full instructions</h3><p>{step.basePrompt ? 'You changed the text that the app gives to this step.' : 'The app gives each kind of step a long text. You can read and change it.'}</p></div>
      <button type="button" className="ge-btn ge-btn-small" aria-expanded={full} onClick={() => onFull(!full)}>{full ? 'Close the full instructions' : 'Edit the full instructions'}</button></div>
      {full && <section className="intel-full-prompt-editor" aria-label="The full instructions of this step">{base ? <><textarea aria-label="Full instructions" value={text} disabled={busy} maxLength={INTEL_BASE_PROMPT_MAX_CHARS} onChange={event => write(event.target.value)} rows={18} spellCheck={false} />
        <div><button type="button" className="ge-btn ge-btn-primary ge-btn-small" disabled={busy || !text.trim()} onClick={() => { onChange({ basePrompt: text }); done(); }}>Use these instructions</button><button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => { setText(base.text); onChange({ basePrompt: undefined }); done(); }}>Go back to the original</button><button type="button" className="ge-btn ge-btn-small" onClick={() => downloadFullPromptDraft(draft())}>Download</button></div>
        {kept && <p role="status">{status === 'saved' ? 'Kept on this device, not used yet.' : status === 'pending' ? 'Keeping your text…' : 'Your text could not be kept yet.'}{kept.baseline !== baseline && ' The instructions of this step changed since you wrote this: read both before you use it.'}</p>}<p>{base.boundary}</p></>
        : <p role={problem ? 'alert' : 'status'}>{problem || 'Loading the instructions…'}</p>}</section>}</section>
  </>;
}
