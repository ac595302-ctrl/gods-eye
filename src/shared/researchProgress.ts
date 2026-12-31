import {z} from 'zod';
export const researchProgressSchema=z.object({runId:z.string().uuid(),phase:z.enum(['preparing','searching','reading','responding','working']),elapsedMs:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),limitMs:z.number().int().positive().max(3600000).optional(),lastActivity:z.string().max(240),quietMs:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)}).strict();
export type ResearchProgress=z.infer<typeof researchProgressSchema>;
