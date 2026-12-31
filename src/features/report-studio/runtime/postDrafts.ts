
import type { StudioReport } from '../contracts/report';
import type { ThreadDraft } from './reportPost';

export type PostWords = {
  text?: string;
  picture?: number;
  thread?: ThreadDraft;
  showThread?: boolean;
  subject?: string;
};
export interface PostBase {
  id: string;
  at: number;
  /** Compare the exact immutable source, even if two revisions share a millisecond. */
  document: string;
  parents: string;
}
export const postBase = (report: StudioReport): PostBase => ({
  id: report.id, at: report.updatedAt, document: JSON.stringify(report),
  // Reusing earlier text requires the same articles as well as the same view.
  parents: JSON.stringify(report.mapEvidence ?? null),
});
export const postSlot = (id: string, account: { app: string; id: string; name: string; server?: string }, kind: string) =>
  JSON.stringify([id, account.app, account.id, account.name, account.server || '', kind]);

/** Per held studio tab. No persistent storage, images, auth state, confirmations
 * or remote target IDs. Close the tab to release the drafts with its session. */
export class PostDrafts {
  private entries = new Map<string, { base: PostBase; words: PostWords }>();

  read(key: string, base: PostBase) {
    const saved = this.entries.get(key);
    return {
      words: saved?.base.document === base.document ? saved.words : {},
      previous: saved && saved.base.document !== base.document ? saved : undefined,
    };
  }
  set(key: string, base: PostBase, words: PostWords) {
    const rows = words.thread?.posts || [];
    const size = rows.reduce((n, item) => n + item.text.length + item.links.reduce((s, link) => s + link.length, 0), words.text?.length || 0);
    if (rows.length > 60 || size > 300_000 || base.document.length > 3_000_000) return false;
    this.entries.delete(key);
    this.entries.set(key, { base, words });
    if (this.entries.size > 8) this.entries.delete(this.entries.keys().next().value!);
    return true;
  }
  forget(key: string) { this.entries.delete(key); }
}

/** The operator can keep their words after reviewing an updated source.
 * A new report can have different picture positions and source mappings. */
export function reviewedPostWords(words: PostWords): PostWords {
  return { ...words, picture: -1, ...(words.thread ? { thread: { ...words.thread,
    posts: words.thread.posts.map(item => ({ ...item, picture: -1, links: [] })),
  } } : {}) };
}
