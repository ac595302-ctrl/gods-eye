import type { ResearchTrace } from '../../../shared/externalResearch';

/** The step that names a check which a complete answer did not pass. It is saved with the answer like every other step,
 * so a reopened chat shows the same warning. */
export const ANSWER_CHECK_TOOL = 'answer_check';
export const answerWarnings = (traces: readonly ResearchTrace[] = []): string[] => traces.filter(trace => trace.tool === ANSWER_CHECK_TOOL).map(trace => trace.summary);
