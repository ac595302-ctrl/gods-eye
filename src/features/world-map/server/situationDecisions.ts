import type Database from 'better-sqlite3';
import { committedAlertArticles } from '../../alerts/server/alertPlaces';
import { situationMarks, newSituationMarks, needsPublication, changedPublication } from '../contracts/situationChecks';

const marks = (value: unknown) => (value as { watch?: { verified?: unknown } } | undefined)?.watch?.verified;
const line = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Run in the capture transaction. Editing a question or removing an old
 * decision must still work when its original is no longer available. */
export function checkNewSituationMarks(db: Database.Database, before: unknown, after: unknown) {
  const refuse = () => Object.assign(Error(changedPublication), { statusCode: 409 });
  const selected = marks(after);
  if (selected === undefined) return;
  const next = situationMarks.safeParse(selected);
  if (!next.success) throw refuse();
  const prior = situationMarks.safeParse(marks(before));
  const added = newSituationMarks(prior.success ? prior.data : [], next.data);
  if (added.some(mark => !needsPublication(mark) && !mark.url)) throw refuse();
  const publications = added.filter(needsPublication);
  if (!publications.length) return;
  const items = committedAlertArticles(db, publications.map(mark => ({
    articleId: mark.canonicalArticleId || '', revisionId: mark.canonicalRevisionId || '',
    title: '', publisher: '', summary: '', url: '', topic: null, publishedAt: null,
  })));
  if (!publications.every(mark => items.some(item => item.articleId === mark.canonicalArticleId &&
      item.revisionId === mark.canonicalRevisionId && line(item.title) === line(mark.title)))) throw refuse();
}
