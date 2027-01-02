/** One billed read means one bounded provider query. Use the identical plan
 * for the confirmation, the server scope check and the actual transport. */
export const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;

export function publicXQuery(selected: readonly string[]) {
  const included: string[] = [], omitted: string[] = [], seen = new Set<string>();
  const queryOf = (names: string[]) => '(' + names.map(name => 'from:' + name.toLowerCase()).join(' OR ') + ') -is:retweet -is:reply';
  for (const handle of selected) {
    if (!X_HANDLE.test(handle) || seen.has(handle.toLowerCase())) continue;
    seen.add(handle.toLowerCase());
    if (queryOf([...included, handle]).length <= 512) included.push(handle);
    else omitted.push(handle);
  }
  return { included, omitted, query: included.length ? queryOf(included) : '' };
}
