import { z } from 'zod';
import { RESEARCH_MESSAGE_CHARS, RESEARCH_MESSAGE_KINDS, RESEARCH_MESSAGE_PHASES } from './researchMessages';

/** For the store on disk. The window uses `researchMessage`, which accepts and refuses the same values (tests/researchMessages). */
export const researchMessageSchema = z.object({ id: z.string().min(1).max(160), kind: z.enum(RESEARCH_MESSAGE_KINDS), text: z.string().max(RESEARCH_MESSAGE_CHARS), state: z.enum(['running', 'completed']), phase: z.enum(RESEARCH_MESSAGE_PHASES).optional() }).strict();
