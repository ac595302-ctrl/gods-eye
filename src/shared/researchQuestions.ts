import { z } from 'zod';

export const researchQuestionsSchema = z.array(z.object({
  id: z.string().min(1).max(100), header: z.string().max(100), question: z.string().min(1).max(2000),
  options: z.array(z.object({ label: z.string().min(1).max(200), description: z.string().max(1000) }).strict()).max(6).nullable(),
}).strict()).min(1).max(3).refine(items => new Set(items.map(item => item.id)).size === items.length);
export const researchAnswersSchema = z.record(z.string().min(1).max(100), z.object({ answers: z.array(z.string().min(1).max(2000)).min(1).max(1) }).strict());
