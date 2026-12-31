import {z} from 'zod';
export const researchGoalCommandSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('get')}).strict(),z.object({action:z.literal('clear')}).strict(),
 z.object({action:z.literal('pause')}).strict(),z.object({action:z.literal('resume')}).strict(),
 z.object({action:z.literal('set'),objective:z.string().trim().min(1).max(4000),tokenBudget:z.number().int().positive().max(10000000).optional()}).strict(),
]);
export type ResearchGoalCommand=z.infer<typeof researchGoalCommandSchema>;
export const researchGoalSchema=z.object({objective:z.string().min(1).max(4000),status:z.enum(['active','paused','blocked','usageLimited','budgetLimited','complete']),tokenBudget:z.number().int().positive().nullable(),tokensUsed:z.number().finite().nonnegative(),timeUsedSeconds:z.number().finite().nonnegative()}).strict();
export type ResearchGoal=z.infer<typeof researchGoalSchema>;
export function publicNativeGoal(value:unknown):ResearchGoal|null{
 if(value===null)return null;if(!value||typeof value!=='object')throw Error('Native goal did not return a verified state.');
 const source=value as Record<string,unknown>;
 return researchGoalSchema.parse({objective:source.objective,status:source.status,tokenBudget:source.tokenBudget??null,tokensUsed:source.tokensUsed??0,timeUsedSeconds:source.timeUsedSeconds??0});
}
