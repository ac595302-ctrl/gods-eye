import { z } from 'zod';

export const analyticsConfigSchema = z.object({
  template: z.enum(['document','presentation','spreadsheet','infographic']),
  style: z.enum(['brief','detailed','executive','technical']),
  visualPreference: z.enum(['text_heavy','balanced','visual_heavy']),
  textFormat: z.enum(['paragraphs','bullets']), tone: z.enum(['professional','casual','academic','persuasive']),
  customInstructions: z.string().max(10_000),
}).strict();
export const analyticsReportSchema = z.object({
  title: z.string().min(1).max(1000), summary: z.string().max(60_000),
  sections: z.array(z.object({
    title: z.string().max(1000), content: z.string().max(60_000),
    type: z.enum(['text','table','key_metric']).optional(),
    tableData: z.array(z.array(z.string().max(6000)).max(100)).max(2000).optional(),
    metricValue: z.string().max(1000).optional(), metricLabel: z.string().max(1000).optional(),
  }).strict()).max(80),
  charts: z.array(z.object({ title: z.string().max(1000), type: z.enum(['bar','line','pie']),
    data: z.array(z.object({name:z.string().max(1000),value:z.number().finite()}).strict()).max(10_000),
  }).strict()).max(20).optional(),
}).strict().superRefine((report,ctx)=>{
  if(new TextEncoder().encode(JSON.stringify(report)).byteLength>700_000)ctx.addIssue({code:'custom',message:'Report exceeds the safe local artifact size. Export or narrow the analysis; no data was silently removed.'});
});
export const analyticsSourceSchema=z.object({id:z.string().max(200),name:z.string().max(1000),type:z.string().max(200),size:z.number().finite().nonnegative(),coverage:z.enum(['text-excerpt','binary-provider-input'])}).strict();
export const savedAnalyticsReportSchema=z.object({version:z.literal('analytics-report/v1'),report:analyticsReportSchema,config:analyticsConfigSchema,sources:z.array(analyticsSourceSchema).max(12),createdAt:z.string().datetime(),method:z.literal('legacy-file-summaries')}).strict();
export const analyticsSessionSchema=z.object({version:z.literal('analytics-session/v1'),config:analyticsConfigSchema,report:analyticsReportSchema.nullable(),sources:z.array(analyticsSourceSchema).max(12).optional()}).strict();

// The store's check of these shapes, without zod (analyticsReportShape.ts).
export { analyticsPersistenceValue } from './analyticsReportShape';
export function readSavedAnalyticsReport(value: unknown, fallbackConfig: z.infer<typeof analyticsConfigSchema>) {
  if(value&&typeof value==='object'&&(value as Record<string,unknown>).version==='analytics-report/v1')return savedAnalyticsReportSchema.parse(value);
  return { report:analyticsReportSchema.parse(value),config:analyticsConfigSchema.parse(fallbackConfig),sources:[] };
}
