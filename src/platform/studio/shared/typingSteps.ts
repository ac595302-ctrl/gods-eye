/**
 * One Undo step for a run of typing (documents and decks): a keystroke joins the step before it when it is the same kind
 * of edit in the same place with no pause. Anything else starts a new step.
 */
type Step = { label: string; before: object; after: { updatedAt: number } };

const PAUSE_MS = 800;
const isRuns = (value: unknown) => Array.isArray(value) && typeof (value[0] as { text?: unknown } | undefined)?.text === 'string';

/** Where two snapshots differ. Styled runs count as one place; a list that grew or shrank never matches the next edit. */
function changedPlaces(a: unknown, b: unknown, path: string, out: string[]): string[] {
  if (a === b) return out;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || isRuns(a)) {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(path);
  } else if (Array.isArray(a) && a.length !== (b as unknown[]).length) {
    out.push(`${path}:${a.length}>${(b as unknown[]).length}`);
  } else {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (key !== 'updatedAt') changedPlaces((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`, out);
    }
  }
  return out;
}

export function continuesTyping(previous: Step, next: Step): boolean {
  if (previous.label !== next.label || !/^(Edit|Rename) /.test(next.label)) return false;
  if (next.after.updatedAt - previous.after.updatedAt > PAUSE_MS) return false;
  const place = changedPlaces(next.before, next.after, '', []).join();
  return !!place && place === changedPlaces(previous.before, previous.after, '', []).join();
}
