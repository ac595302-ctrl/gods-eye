/** For `response.json().catch(noJson)`: an answer that is no JSON counts as an empty one. Nothing else does. A read that
 * was stopped or cut off while its text arrived fails as such: taken as an empty answer it went on to the screen, which
 * then stopped ("This feature couldn't load", 23 Dec 2026). */
export const noJson = (error: unknown): Record<string, never> => {
  if ((error as { name?: unknown } | null)?.name === 'SyntaxError') return {};
  throw error;
};
