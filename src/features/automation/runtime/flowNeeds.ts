import { flowRequest, type StepNeedState } from './flowClient';
import { stepKind, usesModel, type Flow } from './flowModel';

/** What is missing before these steps can run. It asks only what the steps need, and reads this Mac's own state: no
 * provider is called and no model starts. */
export async function missingNeeds(flow: Pick<Flow, 'steps' | 'model'>): Promise<StepNeedState[]> {
  const models = flow.steps.filter(usesModel), apps = flow.steps.filter(step => stepKind(step.kind).needs.includes('connected-app')), missing: StepNeedState[] = [];
  if (!models.length && !apps.length) return missing;
  const { CONNECT, model } = await import('./flowServices'), { StepProblem } = await import('./flowSteps');
  if (models.length) {
    try { await model(flow.model, new AbortController().signal); }
    catch (error) { if (error instanceof StepProblem && error.fix) missing.push(...models.map(step => ({ stepId: step.id, message: error.message, fix: error.fix! }))); else throw error; }
  }
  if (apps.length) {
    const { states = [] } = await flowRequest<{ states?: { connected?: boolean }[] }>('/api/hub/state');
    if (!states.some(state => state.connected)) missing.push(...apps.map(step => ({ stepId: step.id, message: 'No app is connected yet. Connect one, such as Gmail, Slack or Discord.', fix: CONNECT })));
  }
  return missing;
}
