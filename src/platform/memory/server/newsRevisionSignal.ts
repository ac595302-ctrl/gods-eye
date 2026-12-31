/** Tells background owners that a new News revision was retained (4 Dec 2026, news program pass 2). The article place
 * sweep uses it to place the revision within a minute or two instead of after its 30-minute rest; keyword alerts
 * (pass 4) check the revision's own text. In-process only. It fires inside the admission transaction, so a listener
 * must only queue work and return; it decides nothing for admission. */
export type NewsRevisionCreated = {
  articleId: string; revisionId: string; title: string; summary: string; publisher: string;
  publishedAt: string | null; url: string; topic: string | null;
};
type Listener = (revision: NewsRevisionCreated) => void;
const listeners = new Set<Listener>();

export function onNewsRevisionCreated(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function signalNewsRevisionCreated(revision: NewsRevisionCreated) {
  for (const listener of listeners) {
    try { listener(revision); } catch { /* a listener's failure never blocks admission */ }
  }
}
