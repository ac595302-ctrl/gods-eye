/** Saved conversations can outlive a desk, an account or a selected holding.
 * Keep the transcript intact, but do not use a different selection as evidence. */
export function sameDeskHistory(previous?: string, current?: string) {
  if (previous?.startsWith('stock:') || current?.startsWith('stock:')) return previous === current;
  return true;
}
