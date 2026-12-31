import { isPost } from './firstReports';

/** The message an alert hands to its agent (news program pass 4): the rule's written instructions, then each matched
 * article with its source, date, address and canonical News IDs, so the agent's work can return to the same records.
 * It fills the agent's message box only; the operator reads it and presses Send. */
export const ALERT_BRIEF_MAX = 16_000;
export type AlertBriefArticle = { title: string; publisher: string; publishedAt: string | null; url: string; articleId: string; revisionId: string; terms: string[] };

export function alertBrief(rule: { name: string; instructions: string }, articles: AlertBriefArticle[]): string {
  // Posts on X come before a publisher's report: the first job is to find where the claim comes from.
  const posts = articles.filter(isPost).length, name = posts === articles.length ? 'post' : 'article';
  const care = posts ? `\n\n${posts === articles.length ? 'These are public social posts.' : `${posts} of these sources are public social posts.`} Such accounts often pass on a claim without its source. Find the first source, say who confirms it and what speaks against it, and compare the live sources of the app with it. Give times in UTC.` : '';
  const ask = rule.instructions.trim() || 'Read these articles. Summarise what is new, say which claims each source supports, and list open questions. Do not publish anything.';
  const head = `Alert "${rule.name}" matched ${articles.length} ${name}${articles.length === 1 ? '' : 's'}.\n\n${ask}${care}${/do not publish/i.test(ask) ? '' : '\n\nDo not publish anything.'}\n\n${name === 'post' ? 'Posts' : 'Articles'}:`;
  const lines: string[] = [];
  let used = head.length;
  for (const [index, article] of articles.entries()) {
    const date = article.publishedAt ? ` · ${isPost(article) ? `${article.publishedAt.slice(0, 16).replace('T', ' ')} UTC` : article.publishedAt.slice(0, 10)}` : '';
    const line = `\n${index + 1}. ${article.title} (${article.publisher}${date})\n   ${article.url}\n   ${article.terms.length ? `Matched: ${article.terms.join(', ')} · ` : ''}${article.articleId} · revision ${article.revisionId}`;
    const rest = articles.length - index;
    const tail = `\n\nand ${rest} more matched articles are in the alert list.`;
    if (used + line.length + (rest > 1 ? tail.length : 0) > ALERT_BRIEF_MAX) { lines.push(tail); break; }
    lines.push(line); used += line.length;
  }
  return head + lines.join('');
}
