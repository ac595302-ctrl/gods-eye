import { RESEARCH_MESSAGE_CHARS } from '../../../../shared/researchMessages';

/** One host-owned source for enforcement, prompt declarations and receipts. The first numbers (10 calls and 24 KB, September
 * 2026) ended an investigation after two or three live reads; since 26 Dec 2026 a turn has room for the app's own sources,
 * and for a long investigation (24 calls and 96 KB ended one after three price histories).
 * `seriesBytes` is for long price tables, which are numbers to calculate with and not text to read: they do not use up the
 * room of the sources. `answerBytes` stops a broken program only; the model is not told a length. */
export const RESEARCH_LIMITS = { toolCalls: 60, sourceBytes: 240_000, seriesBytes: 480_000, answerBytes: RESEARCH_MESSAGE_CHARS, durationMs: 180_000 } as const;
