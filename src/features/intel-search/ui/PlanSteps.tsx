import React from 'react';
import { ArrowDown, CornerLeftUp, FileText, Layers, Minus, Plus, Trash2, UserCheck } from 'lucide-react';
import { Options, Word } from '../../automation/ui/Words';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';
import { FLOW_MOST_TIMES, FLOW_WHEN_MAX, flowRowOf, flowRows, wayBackName, wayOnName, type FlowWay } from '../../../shared/intelFlow';
import { changeWay, firstToFind, LEADER, placeName, rowTitle, stepByStep, stepTitle, times, withDecision, withWayBack } from '../runtime/planWays';
import { STEP_KINDS } from './stepKinds';

const ToggleSwitch = ({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange(on: boolean): void; label: string }) => <button type="button" role="switch" aria-checked={checked} disabled={disabled} className="words-switch" onClick={() => onChange(!checked)}><span>{label}</span><i className="ge-switch" aria-hidden="true" aria-checked={checked}><span /></i></button>;
type Change = (graph: IntelWorkflow, words?: string) => void;
/** Where a way back can lead: every row above the step. */
const placesAbove = (graph: IntelWorkflow, id: string) => flowRows(graph.nodes).slice(0, flowRowOf(graph.nodes, id)).map(row => ({ value: row[0].id, label: rowTitle(row) }));

/** One way back, open: when it is used, where it leads and how often at most. */
export function WayCard({ graph, way, busy, onChange }: { graph: IntelWorkflow; way: FlowWay; busy: boolean; onChange: Change }) {
  const [when, setWhen] = React.useState(way.when), places = placesAbove(graph, way.from);
  React.useEffect(() => setWhen(way.when), [way.when]);
  const count = (by: number) => onChange(changeWay(graph, way.from, { max: Math.min(FLOW_MOST_TIMES, Math.max(1, way.max + by)) }));
  return <section className="way-card" aria-label={`Goes back to ${placeName(graph, way.to)}`}>
    <h4><CornerLeftUp aria-hidden="true" /><span>Goes back to {places.length > 1 && !busy ? <Word label="Goes back to" text={placeName(graph, way.to)} panel={close => <Options label="Goes back to" value={places.find(place => flowRowOf(graph.nodes, place.value) === flowRowOf(graph.nodes, way.to))?.value} options={places} onPick={to => { onChange(changeWay(graph, way.from, { to })); close(); }} />} /> : placeName(graph, way.to)}</span></h4>
    <label><span>When</span><textarea className="ge-field" rows={1} value={when} maxLength={FLOW_WHEN_MAX} disabled={busy} onChange={event => { setWhen(event.target.value); if (event.target.value.trim().length > 2) onChange(changeWay(graph, way.from, { when: event.target.value.trim() })); }} onBlur={() => { if (when.trim().length < 3) setWhen(way.when); }} /></label>
    <div role="group" aria-label="At most"><span>At most</span><p><button type="button" className="way-round" aria-label="One time less" disabled={busy || way.max <= 1} onClick={() => count(-1)}><Minus aria-hidden="true" /></button><strong>{times(way.max)}</strong><button type="button" className="way-round" aria-label="One time more" disabled={busy || way.max >= FLOW_MOST_TIMES} onClick={() => count(1)}><Plus aria-hidden="true" /></button></p></div>
    <p>After that it goes on and says what is not settled.</p>
    {!busy && <button type="button" className="ge-btn ge-btn-small" onClick={() => onChange(changeWay(graph, way.from, null), 'The way back is removed.')}><Trash2 aria-hidden="true" />Remove this way</button>}
  </section>;
}

/** The plan in words: each step, and under it where it can go. What is chosen here is chosen in the drawing. */
export default function PlanSteps({ graph, busy, step, way, onStep, onWay, onChange }: { graph: IntelWorkflow; busy: boolean; step?: string; /** The step whose way back is open. */ way: string | null; onStep(id?: string): void; onWay(from: string | null): void; onChange: Change }) {
  const rows = flowRows(graph.nodes), flow = graph.flow, last = rows.at(-1)!, next = (row: number) => row < rows.length - 1 ? rowTitle(rows[row + 1]) : flow?.decide ? 'You decide' : 'The answer';
  return <div className="plan-words">
    <ol>
      {rows.map((row, at) => { const group = row.length > 1, first = row[0], { Icon, does } = STEP_KINDS[first.role], ways = flow?.back.filter(item => row.some(node => node.id === item.from)) || [], on = row.some(node => node.id === step);
        return <li key={first.id}>
          <button type="button" className="words-step" aria-pressed={on} onClick={() => onStep(on ? undefined : first.id)}>{group ? <Layers aria-hidden="true" /> : <Icon aria-hidden="true" />}<span><strong>{rowTitle(row)}</strong><small>{group ? `${row.length} steps at the same time.` : first.role === LEADER ? 'Splits the question into parts.' : does}</small></span></button>
          {ways.map(item => way === item.from ? <WayCard key={item.from} graph={graph} way={item} busy={busy} onChange={onChange} /> : <button key={item.from} type="button" className="words-way" onClick={() => onWay(item.from)}><CornerLeftUp aria-hidden="true" /><span>{wayBackName(item.when)}: <strong>{placeName(graph, item.to)}</strong></span></button>)}
          {ways.length > 0 && <p className="words-way"><ArrowDown aria-hidden="true" /><span>{wayOnName(ways[0].when)}: <strong>{next(at)}</strong></span></p>}
        </li>; })}
      {flow?.decide && <li><p className="words-step"><UserCheck aria-hidden="true" /><span><strong>You decide</strong><small>It waits for your answer.</small></span></p>
        <p className="words-way"><ArrowDown aria-hidden="true" /><span>Go on: <strong>The answer</strong></span></p>
        <div className="words-way"><CornerLeftUp aria-hidden="true" /><span>Look again: {busy ? <strong>{placeName(graph, flow.decide.again)}</strong> : <Word label="Look again starts at" text={placeName(graph, flow.decide.again)} panel={close => <Options label="Look again starts at" value={rows[flowRowOf(graph.nodes, flow.decide!.again)]?.[0].id} options={rows.map(row => ({ value: row[0].id, label: rowTitle(row) }))} onPick={again => { onChange(withDecision(graph, again)); close(); }} />} />}</span></div></li>}
      <li><p className="words-step"><FileText aria-hidden="true" /><span><strong>The answer</strong><small>Each claim names its source.</small></span></p></li>
    </ol>
    <section className="words-how" aria-label="How the steps run">
      <ToggleSwitch checked={Boolean(flow)} disabled={busy} onChange={on => { onWay(null); onChange(stepByStep(graph, on), on ? undefined : flow && (flow.back.length || flow.decide) ? 'The steps run together again, without ways back.' : undefined); }} label="One step at a time" />
      <p>{flow ? 'You see what each step found. Each step is a run of your model, so it uses more of your allowance.' : 'Now your model gets all steps at once. One at a time, a step can go back, and you can decide before the answer.'}</p>
      <ToggleSwitch checked={Boolean(flow?.decide)} disabled={busy} onChange={on => onChange(withDecision(graph, on ? firstToFind(graph) : null))} label="Ask me before the answer" />
      {!busy && rows.length > 1 && !flow?.back.some(item => last.some(node => node.id === item.from)) && <button type="button" className="ge-btn ge-btn-small" onClick={() => { onChange(withWayBack(graph, last[0].id)); onWay(last[0].id); }}><CornerLeftUp aria-hidden="true" />Let “{stepTitle(last[0])}” go back</button>}
    </section>
  </div>;
}
