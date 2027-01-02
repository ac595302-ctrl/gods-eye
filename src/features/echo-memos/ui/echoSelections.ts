import type { EchoPassage } from './echoTranscript';

/** Local copies prior to passage selection had no checked field. An explicit
 * empty selection must stay empty, even when reopening an older recording. */
export function savedPassageSelection(passages: readonly EchoPassage[], checked: unknown): string[] {
  if (checked === undefined) return passages.map(passage => passage.id);
  const selected = new Set(Array.isArray(checked) ? checked : []);
  return passages.filter(passage => selected.has(passage.id)).map(passage => passage.id);
}
