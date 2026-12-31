import { z } from 'zod';
import { INTEL_BASE_PROMPT_MAX_CHARS, INTEL_ROLE_IDS } from '../../../shared/intelWorkflow';

export const FULL_PROMPT_DRAFT_KEY = 'gods-eye:intel-full-prompt-drafts:v1';
export const FULL_PROMPT_DRAFT_MAX_BYTES = 2_000_000;
const entrySchema = z.object({ nodeId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), nodeName: z.string().max(80), role: z.enum(INTEL_ROLE_IDS), text: z.string().max(INTEL_BASE_PROMPT_MAX_CHARS), baseline: z.string().max(80), updatedAt: z.number().int().nonnegative() }).strict();
const envelopeSchema = z.object({ version: z.literal(1), entries: z.array(entrySchema).max(48) }).strict();
export type FullPromptDraft = z.infer<typeof entrySchema>;
type Storage = Pick<globalThis.Storage,'getItem'|'setItem'>;
export const fullPromptDraftId = (entry: Pick<FullPromptDraft,'nodeId'|'role'>) => entry.nodeId + ':' + entry.role;
export class FullPromptDraftError extends Error {}

export function readFullPromptDrafts(storage: Storage): FullPromptDraft[] {
  let raw: string | null;
  try { raw = storage.getItem(FULL_PROMPT_DRAFT_KEY); } catch { throw new FullPromptDraftError('Prompt recovery storage could not be read. Existing data was not changed.'); }
  if (raw === null) return [];
  if (new TextEncoder().encode(raw).byteLength > FULL_PROMPT_DRAFT_MAX_BYTES) throw new FullPromptDraftError('Prompt recovery storage exceeds its supported capacity. Existing data was not changed.');
  try {
    const { entries } = envelopeSchema.parse(JSON.parse(raw));
    if (new Set(entries.map(fullPromptDraftId)).size !== entries.length) throw Error('Duplicate identity');
    return entries;
  } catch { throw new FullPromptDraftError('Prompt recovery storage is unreadable or from an unsupported version. It was not overwritten.'); }
}

/** Merge the latest durable collection. Only explicitly edited/discarded roles change. */
export function writeFullPromptDrafts(storage: Storage, changes: Record<string,FullPromptDraft|null>): FullPromptDraft[] {
  const latest = readFullPromptDrafts(storage);
  const entries = latest.filter(entry => !Object.hasOwn(changes,fullPromptDraftId(entry)));
  for (const [key,value] of Object.entries(changes)) {
    if (value === null) continue;
    const parsed = entrySchema.safeParse(value);
    if (!parsed.success || fullPromptDraftId(parsed.data) !== key) throw new FullPromptDraftError('These instructions are too long to be kept. The text that was kept before is still there.');
    entries.push(parsed.data);
  }
  const parsed = envelopeSchema.safeParse({ version: 1, entries });
  if (!parsed.success) throw new FullPromptDraftError('There is no more room for instructions that are not used yet. Download or delete older ones; none was removed.');
  const serialized = JSON.stringify(parsed.data);
  if (new TextEncoder().encode(serialized).byteLength > FULL_PROMPT_DRAFT_MAX_BYTES) throw new FullPromptDraftError('There is no more room for instructions that are not used yet. Download or delete older ones; none was removed.');
  try {
    storage.setItem(FULL_PROMPT_DRAFT_KEY,serialized);
    if (storage.getItem(FULL_PROMPT_DRAFT_KEY) !== serialized) throw Error('Write not confirmed');
  } catch { throw new FullPromptDraftError('Your changed instructions could not be kept. Leave this page open and try again, or download them.'); }
  return entries;
}
