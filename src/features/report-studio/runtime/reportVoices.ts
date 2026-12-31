import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { REPORT_VOICE_PROMPT_MAX, REPORT_VOICES, type ReportVoiceId } from './reportFormats';

/** The operator's edited voice prompts and last chosen style. A presentation preference on this device (not research
 * data and not a Memory record); reports save the style they were written with. */
const KEY = 'gods-eye:report-studio:voices:v1';
const voiceIds = REPORT_VOICES.map(item => item.id) as [ReportVoiceId, ...ReportVoiceId[]];
const stateSchema = z.object({
  version: z.literal(1),
  prompts: z.partialRecord(z.enum(voiceIds), z.string().max(REPORT_VOICE_PROMPT_MAX)).default({}),
}).strict();
export type ReportVoicePrompts = Partial<Record<ReportVoiceId, string>>;

let cached: ReportVoicePrompts | null = null;
const listeners = new Set<() => void>();
function read(): ReportVoicePrompts {
  if (cached) return cached;
  try { const parsed = stateSchema.safeParse(JSON.parse(localStorage.getItem(KEY) || 'null')); cached = parsed.success ? parsed.data.prompts : {}; }
  catch { cached = {}; }
  return cached;
}
export function saveReportVoicePrompt(voice: ReportVoiceId, prompt: string | null) {
  const next: ReportVoicePrompts = { ...read() };
  const text = (prompt || '').trim().slice(0, REPORT_VOICE_PROMPT_MAX);
  if (text) next[voice] = text; else delete next[voice];
  localStorage.setItem(KEY, JSON.stringify({ version: 1, prompts: next }));
  cached = next;
  for (const listener of listeners) listener();
}
export function useReportVoicePrompts(): ReportVoicePrompts {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    const storage = (event: StorageEvent) => { if (event.key === KEY) { cached = null; listener(); } };
    window.addEventListener('storage', storage);
    return () => { listeners.delete(listener); window.removeEventListener('storage', storage); };
  }, read, () => ({}));
}
