/** Columns of a News actor receipt that SQL reads in place of its JSON (migration 74, 5 Dec 2026), so that the JSON can be
 * packed (coldJson.ts): the resolver coverage the repair query compares, and the recorded names the review search looks
 * in ("Find an article or recorded name"). One function makes them, for a new receipt and for an older one as it is packed. */
export const ACTOR_RESULT_COLUMNS = ['coverage_version', 'mention_text'] as const;
export type ActorResultColumns = { coverage_version: number; mention_text: string };

export function actorResultColumns(text: string): ActorResultColumns {
  let result: { coverageVersion?: unknown; mentions?: unknown } = {};
  try { result = JSON.parse(text) || {}; } catch { /* an unreadable receipt records no names */ }
  const names = new Set<string>();
  for (const mention of Array.isArray(result.mentions) ? result.mentions : []) {
    for (const name of [mention?.rawText, mention?.label]) if (typeof name === 'string' && name.trim()) names.add(name.trim().toLowerCase());
  }
  return { coverage_version: Number(result.coverageVersion) || 0, mention_text: [...names].join('\n') };
}
