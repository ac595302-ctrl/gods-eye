/** Only the two research image endpoints. Report Studio verifies a map picture
 * through its own Memory record before it can read a workspace original. */
export function generatedImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return /^\/api\/connectors\/research\/generated-image\/[a-f0-9-]{36}$/i.test(value)
    || /^\/api\/connectors\/research\/retained-answer\/wmobj_research_[a-f0-9]{32}\/image\/[0-3]$/.test(value)
    ? value : null;
}
