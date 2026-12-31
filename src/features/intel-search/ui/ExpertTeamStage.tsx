import React, { useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { lazy } from '../../../platform/lazyView';
import { Options, Toggles, Word } from '../../automation/ui/Words';
import type { useModelChoice } from '../../ask-ai/ui/research/useModelChoice';
import { DEFAULT_EXPERT_TEAM, EXPERTS_MAX, EXPERTS_MIN, EXPERT_TASK_MAX_CHARS, expertModelProblem, type ExpertSeat, type ExpertTeam, type IntelWorkflow } from '../../../shared/intelWorkflow';
import { OFFERED, STEP_KINDS } from './stepKinds';

const CatalogModelControl = lazy(() => import('../../ask-ai/ui/research/CatalogModelControl'));
export type ExpertMode = 'none' | 'helpers' | 'team';
const MODES: Record<ExpertMode, { label: string; text: string }> = {
  none: { label: 'One model', text: 'It does all the steps.' },
  helpers: { label: 'One model with helpers', text: 'It can ask up to three helpers.' },
  team: { label: 'A team of experts', text: 'Each takes a part of the question.' },
};
export type ExpertChange = Partial<Pick<IntelWorkflow, 'deepThink' | 'nativeExperts'>>;
/** A team needs an engine that has Deep Think; without it the plan falls back to what the engine can do. */
export const expertMode = (graph: IntelWorkflow, available: boolean): ExpertMode => available && graph.deepThink?.enabled ? 'team' : graph.nativeExperts ? 'helpers' : 'none';
export const expertChange = (graph: IntelWorkflow, mode: ExpertMode): ExpertChange => ({ deepThink: graph.deepThink || mode === 'team' ? { ...DEFAULT_EXPERT_TEAM, ...graph.deepThink, enabled: mode === 'team' } : undefined, ...(mode === 'team' ? {} : { nativeExperts: mode === 'helpers' }) });
export const expertOptions = (available: boolean) => (['none', 'helpers', ...(available ? ['team' as const] : [])] as ExpertMode[]).map(value => ({ value, ...MODES[value] }));
/** The experts of Deep Think: how many, how many at once, and for each one its kind of work, its task, its model and its
 * reasoning (owner, 23 Dec 2026). What is not set for one expert follows the team. Nothing here starts a model. */
export default function ExpertTeamStage({ graph, catalog: control, busy, onChange }: { graph: IntelWorkflow; catalog: ReturnType<typeof useModelChoice>['control']; busy: boolean; onChange(change: ExpertChange): void }) {
  const value = graph.deepThink || DEFAULT_EXPERT_TEAM, onTeam = (deepThink: ExpertTeam) => onChange({ deepThink });
  const engine = control.engines.find(item => item.id === 'codex') || null, models = engine?.models || [];
  const [writing, setWriting] = useState<number | null>(null);
  const seats = Array.from({ length: value.count }, (_, index): ExpertSeat => value.experts?.[index] || {});
  const keep = (next: ExpertSeat[]) => onTeam({ ...value, count: next.length, experts: next.some(seat => Object.keys(seat).length) ? next : undefined });
  const change = (index: number, patch: Partial<ExpertSeat>) => keep(seats.map((seat, at) => at === index ? Object.fromEntries(Object.entries({ ...seat, ...patch }).filter(([, entry]) => entry !== undefined && entry !== '')) as ExpertSeat : seat));
  const pick = (label: string, place: string, chosen: { model: string; effort: string }, onPick: (next: { model: string; effort: string }) => void) => {
    const model = models.find(item => item.id === chosen.model) || null;
    return <React.Suspense fallback={<span className="flow-note">{chosen.model}</span>}><CatalogModelControl {...control} label={label} place={place} chosen={chosen} engineIds={['codex']} engineId="codex" engine={engine} model={model} effort={chosen.effort} disabled={busy}
      unavailable={Boolean(model && !model.efforts.includes(chosen.effort))} onRetry={control.onRefresh} onEngine={() => undefined} onEffort={effort => onPick({ ...chosen, effort })}
      onModel={id => { const next = models.find(item => item.id === id); onPick({ model: id, effort: next?.efforts.includes(chosen.effort) ? chosen.effort : next?.defaultEffort || next?.efforts.at(-1) || chosen.effort }); }} /></React.Suspense>;
  };
  const problem = models.length ? expertModelProblem(value, models) : null;
  return <>
    <fieldset className="intel-team-set" disabled={busy}><legend className="sr-only">For the whole team</legend>
        <div><span>How many</span><div className="intel-count" role="group" aria-label="Number of experts"><button type="button" aria-label="One expert fewer" disabled={value.count <= EXPERTS_MIN} onClick={() => keep(seats.slice(0, -1))}><Minus aria-hidden="true" /></button><output aria-live="polite">{value.count}</output><button type="button" aria-label="One expert more" disabled={value.count >= EXPERTS_MAX} onClick={() => keep([...seats, {}])}><Plus aria-hidden="true" /></button></div></div>
        <div><span>At the same time</span><Toggles round label="Working together" options={([1, 2, 3, 4, 8] as const).map(count => ({ value: count, label: String(count), name: count === 1 ? 'One at a time' : `${count} at a time` }))} chosen={[value.concurrency ?? 2]} onToggle={concurrency => onTeam({ ...value, concurrency: concurrency as ExpertTeam['concurrency'] })} /></div>
        <div><span>Model of the team</span>{pick('Model and reasoning of the team', 'intel-experts:team', { model: value.model, effort: value.effort }, next => onTeam({ ...value, ...next }))}</div>
      </fieldset>
      {problem && <p className="flow-problem" role="alert">{problem}</p>}
      <ol className="intel-team" aria-label="The experts">{seats.map((seat, index) => { const kind = seat.role && STEP_KINDS[seat.role], own = Boolean(seat.model || seat.effort); return <li key={index}>
        <span className="flow-tile" aria-hidden="true">{kind ? <kind.Icon size={17} /> : index + 1}</span>
        <div className="intel-team-work"><p className="flow-sentence">{busy ? <strong>{kind?.name || 'The plan chooses the work'}</strong> : <Word label={`Work of expert ${index + 1}`} text={kind?.name || 'The plan chooses the work'} panel={close => <Options label={`Work of expert ${index + 1}`} value={seat.role} onPick={role => { change(index, { role }); close(); }}
          options={[{ value: undefined, label: 'The plan chooses the work', text: 'It fits the work to each question.' }, ...OFFERED.map(role => { const { Icon, name, does } = STEP_KINDS[role]; return { value: role as ExpertSeat['role'], label: name, text: does, icon: <Icon size={16} /> }; })]} />} />}</p>
          {writing === index || seat.task ? <textarea aria-label={`Task of expert ${index + 1}`} placeholder="What this expert always does" rows={1} autoFocus={writing === index} disabled={busy} maxLength={EXPERT_TASK_MAX_CHARS} value={seat.task || ''} onChange={event => change(index, { task: event.target.value })} onBlur={() => setWriting(null)} />
            : <button type="button" className="flow-quiet" disabled={busy} onClick={() => setWriting(index)}>Give it a task</button>}</div>
        <div className="intel-team-model">{pick(`Model and reasoning of expert ${index + 1}`, `intel-experts:${index}`, { model: seat.model || value.model, effort: seat.effort || value.effort }, next => change(index, next.model === value.model && next.effort === value.effort ? { model: undefined, effort: undefined } : next))}
          {own ? <button type="button" className="flow-quiet" disabled={busy} onClick={() => change(index, { model: undefined, effort: undefined })}>Use the team's model</button> : null}</div>
        <button type="button" className="flow-icon" aria-label={`Remove expert ${index + 1}`} title="Remove this expert" disabled={busy || value.count <= EXPERTS_MIN} onClick={() => keep(seats.filter((_, at) => at !== index))}><Trash2 aria-hidden="true" /></button>
      </li>; })}</ol>
      {value.count < EXPERTS_MAX && <button type="button" className="flow-byitself intel-team-add" disabled={busy} onClick={() => keep([...seats, {}])}><Plus aria-hidden="true" />Add an expert</button>}
      <p className="flow-note">One question uses up to {value.count + 3} model runs: {value.count} experts, and one each for the sources, the plan and the answer. The answer uses the model of your chat. The answer keeps where the experts disagree.</p>
  </>;
}
