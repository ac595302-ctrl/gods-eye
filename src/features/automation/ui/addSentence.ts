import { FLOW_LIMITS, draftFromSentence, stepKind, stepSentence, type Flow, type FlowStep, type FlowValue } from '../runtime/flowClient';

/**
 * "Also save it to Memory", "only the last 24 hours", "every Monday at 9": one more sentence changes the workflow by the
 * same local rules that read the first one (21 Dec 2026). A step that is there already takes the new words; a new step
 * goes where it belongs. Null when the sentence says nothing that the rules know.
 */
export type Added = { change: Partial<Flow>; select: string; says: string };
const changed = (step: FlowStep) => Object.fromEntries(Object.entries(step.settings).filter(([id, value]) => value !== stepKind(step.kind).controls[id]?.default && value !== '')) as Record<string, FlowValue>;
export async function addSentence(flow: Flow, sentence: string): Promise<Added | null> {
  const text = sentence.trim();
  if (!text) return null;
  // How recent and how many belong to "Find news", also when the sentence names no step. The probe gives them one.
  const [draft, probe] = await Promise.all([draftFromSentence(text), draftFromSentence(`find news about it ${text}`)]);
  const reach = changed(probe.flow.steps.find(step => step.kind === 'find-news') || { id: '', kind: 'find-news', settings: {} }), { hours, count } = reach;
  let steps = [...flow.steps], select = '', says = '';
  const say = (step: FlowStep) => { select ||= step.id; says ||= stepSentence(step); };
  const update = (step: FlowStep, settings: Record<string, FlowValue>) => { const next = { ...step, settings: { ...step.settings, ...settings } }; steps = steps.map(item => item.id === step.id ? next : item); say(next); };
  for (const step of draft.flow.steps) {
    const own = steps.find(item => item.kind === step.kind), settings = changed(step);
    if (own) { if (Object.keys(settings).length) update(own, settings); else say(own); continue; }
    if (step.kind === 'find-news' && !settings.words && steps.length) continue;
    if (steps.length >= FLOW_LIMITS.steps) continue;
    const group = stepKind(step.kind).group, gives = steps.findIndex(item => stepKind(item.kind).group === 'give'), gets = steps.reduce((last, item, at) => stepKind(item.kind).group === 'get' ? at : last, -1);
    // What gathers goes first, what works goes before what is given, and a result or a message goes last.
    steps.splice(group === 'get' ? gets + 1 : group === 'work' && gives >= 0 ? gives : steps.length, 0, step);
    say(step);
  }
  const finds = steps.find(step => step.kind === 'find-news' || step.kind === 'read-apps');
  if (finds && (hours && hours !== finds.settings.hours || count && count !== finds.settings.count)) update(finds, { ...(hours ? { hours } : {}), ...(count ? { count } : {}) });
  const when = draft.flow.when.kind === 'hand' ? null : draft.flow.when;
  if (when) { select = 'when'; says = ''; }
  return select ? { change: { ...(steps.some((step, index) => step !== flow.steps[index]) || steps.length !== flow.steps.length ? { steps } : {}), ...(when ? { when } : {}) }, select, says } : null;
}
