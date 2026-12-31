import { z } from 'zod';

/** Paging is a retrieval budget, never a limit on the size of Unified Memory. */
export const memoryOffsetSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const memoryCursorSchema = z.string().min(1).max(16384);
