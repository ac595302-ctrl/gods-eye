import { z } from 'zod';

/** A program that an answer's model wrote, run by the app in a locked frame of the open window: no files, no network, no
 * app data except the sources it names (26 Dec 2026: a model could only estimate a back-test or leave its proof unchecked). */
export const PROGRAM_LIMITS = { codeChars: 16_000, outputChars: 8_000, dataBytes: 3_000_000, seconds: 90, defaultSeconds: 30, runs: 16 } as const;
/** A source as the program sees it: rows of numbers and words, or its text. */
export type ProgramMarket = Pick<import('../features/stock-desk/contracts/researchHistory').MarketHistory,
  'symbol'|'source'|'currency'|'from'|'to'|'interval'|'basis'|'capturedAt'|'exchangeTimezone'|'sessionBasis'>;
export type ProgramData = Record<string, { columns: string[]; rows: string; market?: ProgramMarket } | { text: string }>;
export interface ResearchProgram { id: string; purpose: string; code: string; data: ProgramData; seconds: number }
/** What a step keeps: the program in full and what it said, so a person can read and repeat it. */
export interface ProgramReceipt { code: string; output: string; ms: number }
export const researchProgramInput = z.object({
  purpose: z.string().trim().min(3).max(160), code: z.string().trim().min(1).max(PROGRAM_LIMITS.codeChars),
  sources: z.array(z.string().regex(/^C\d{1,5}$/)).max(12).optional(), seconds: z.number().min(1).max(PROGRAM_LIMITS.seconds).optional(),
}).strict();
export const researchProgramResult = z.object({ output: z.string().max(PROGRAM_LIMITS.outputChars + 200), ms: z.number().min(0).max(600_000), error: z.string().max(600).optional(), stopped: z.boolean().optional() }).strict();
export type ResearchProgramResult = z.infer<typeof researchProgramResult>;
