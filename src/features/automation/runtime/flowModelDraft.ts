import { FLOW_LIMITS, STEP_KINDS, cleanWhen, isStepKind, makeFlow, makeStep, stepKind, type Flow, type FlowValue, type FlowWhen } from './flowModel';

/** The answer of "draft with a model", checked against the step catalogue: an unknown step or setting is dropped, an
 * empty place stays a blank, and a draft without one known step is refused. The model never switches anything on. */
export function flowFromModelDraft(raw: unknown): Flow {
  const draft = raw && typeof raw === 'object' ? raw as { name?: unknown; steps?: unknown; when?: unknown } : {};
  const steps = (Array.isArray(draft.steps) ? draft.steps : []).flatMap(item => {
    const step = item as { kind?: unknown; settings?: unknown };
    if (!isStepKind(step?.kind)) return [];
    const given = step.settings && typeof step.settings === 'object' ? step.settings as Record<string, FlowValue> : {}, controls = stepKind(step.kind).controls;
    return [makeStep(step.kind, Object.fromEntries(Object.entries(given).filter(([key]) => key in controls && key !== 'record')))];
  }).slice(0, FLOW_LIMITS.steps);
  if (!steps.length) throw new Error('The model did not give steps that this app has. Say it in other words, or choose the steps.');
  return makeFlow({ name: typeof draft.name === 'string' ? draft.name.slice(0, FLOW_LIMITS.name) : '', steps, when: cleanWhen(draft.when as FlowWhen) });
}

/** The catalogue as the model reads it: names, controls and choices only. */
export function catalogueForModel(): string {
  return STEP_KINDS.map(kind => `- ${kind.id} (${kind.group}): ${kind.does} Settings: ${Object.entries(kind.controls).filter(([id]) => id !== 'record')
    .map(([id, control]) => `${id}${control.required ? ' (required)' : ''} = ${control.choices ? control.choices.map(choice => JSON.stringify(choice.value)).join(' | ') : control.type === 'switch' ? 'true | false' : control.type === 'number' ? 'a number' : 'text'}`).join('; ') || 'none'}`).join('\n');
}
