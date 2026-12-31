import { z } from 'zod';
import { mapActionSchema } from './mapResearch';
import {researchMarketSymbol} from './researchMarket';

/** Reversible UI-only commands. No auth, provider grants, consent, or writes. */
export const researchUiActionSchema = z.discriminatedUnion('action', [
  ...mapActionSchema.options,
  z.object({action:z.literal('market-symbol'),symbol:researchMarketSymbol}).strict(),
  z.object({ action: z.literal('panel'), mode: z.enum(['expand', 'dock', 'close']), width: z.number().min(0.22).max(0.65).optional() }).strict(),
  z.object({ action: z.literal('show'), section: z.enum(['sources', 'engine', 'reasoning', 'instructions', 'agents']) }).strict(),
  z.object({ action: z.literal('model'), engine: z.enum(['codex', 'opencode']), model: z.string().min(1).max(200), effort: z.string().max(30).optional() }).strict(),
  z.object({ action: z.literal('sources'), providers: z.array(z.enum(['gmail', 'x'])).max(2).refine(v => new Set(v).size === v.length) }).strict(),
]);
export const researchPreferencesSchema = z.object({ text: z.string().max(6000), enabled: z.boolean() }).strict();
export type ResearchPreferences = z.infer<typeof researchPreferencesSchema>;
