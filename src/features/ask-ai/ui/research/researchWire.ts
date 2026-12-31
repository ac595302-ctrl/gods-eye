import { flowRunSchema } from '../../../../shared/intelFlow';
import { researchProgressSchema } from '../../../../shared/researchProgress';
import { researchUiActionSchema } from '../../../../shared/researchControls';
import { researchViewSchema } from '../../../../shared/researchView';
import { researchGoalSchema } from '../../../../shared/researchGoalSchema';
import { researchQuestionsSchema } from '../../../../shared/researchQuestions';

/** The checks of what a run sends to the window. They bring the validation library with them, so they load with the first
 * run and not with the panel (22 Dec 2026: the library was a seventh of what opening the panel read). */
export const researchWire = { progress: researchProgressSchema, view: researchViewSchema, goal: researchGoalSchema, questions: researchQuestionsSchema, uiAction: researchUiActionSchema, flow: flowRunSchema };
export type ResearchWire = typeof researchWire;
