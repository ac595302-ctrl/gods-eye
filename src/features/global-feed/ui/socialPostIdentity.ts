/** The provider's post ID is the stable identity; never dedupe by text or title. */
export function uniqueSocialPosts<T extends { id: string }>(posts: T[], limit = 20): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const post of posts) {
    if (!post.id || seen.has(post.id)) continue;
    seen.add(post.id);
    unique.push(post);
    if (unique.length >= limit) break;
  }
  return unique;
}
