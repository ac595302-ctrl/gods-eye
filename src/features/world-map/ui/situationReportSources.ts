import { articlePublication, currentMapArticles, hasArticleIdentity } from '../../report-studio/runtime/reportArticles';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { publicSituationUrl, situationArticleIdentity, type SituationWatch } from './situation';
import type { SituationSnapshot } from './situationReport';

type Check = SituationWatch['verified'][number];

/** Project a fixed snapshot through the host's current public article policy.
 * Keep original mark positions for reconstruction and never rewrite the watch.
 * A local source disappearing must not promote a replacement to "verified". */
export async function checkedReportSnapshot(snapshot: SituationSnapshot, signal: AbortSignal) {
  const { scene, stories, at } = snapshot, { watch } = scene;
  const resolve = await currentMapArticles([...watch.verified, ...stories.map(situationArticleIdentity)], signal);
  const project = (identity: { canonicalArticleId?: string; canonicalRevisionId?: string }, row: Check | NewsGeoPoint) => {
    if (!hasArticleIdentity(identity, row.id)) return publicSituationUrl(row.url) ? 'link' : undefined;
    const article = resolve(identity, row.title);
    return article && articlePublication(article, at);
  };
  const point = (row: NewsGeoPoint, publication: ReturnType<typeof articlePublication>) => ({
    ...row, url: publication.url, recordDate: publication.date ?? null, source: publication.author || '',
    sourceNames: publication.author ? [publication.author] : [],
  });
  const verified: Check[] = [], matches: SituationSnapshot['matches'] = [];
  const omittedChecks: { index: number; at: string }[] = [];
  watch.verified.forEach((item, index) => {
    const publication = project(item, item), match = snapshot.matches[index];
    if (!publication) {
      omittedChecks.push({ index, at: item.at });
      return;
    }
    verified.push(publication === 'link' ? item : { ...item, url: publication.url, source: publication.author, publishedAt: publication.date });
    matches.push(publication === 'link' || !match ? match : point(match, publication));
  });
  const eligible = stories.flatMap(item => {
    const publication = project(situationArticleIdentity(item), item);
    return !publication ? [] : [publication === 'link' ? item : point(item, publication)];
  });
  const omittedReports = stories.length - eligible.length;
  return {
    selected: { at, scene: { ...scene, watch: { ...watch, verified } }, matches, stories: eligible,
      // Do not extrapolate eligibility from the selected twelve to the rest.
      total: omittedReports ? eligible.length : snapshot.total },
    omittedChecks, omittedReports,
  };
}
