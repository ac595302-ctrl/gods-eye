import type { ResearchCitation } from './externalResearch';
import { researchOutputUrl } from './researchOutputUrl';
import { generatedImageUrl } from './generatedImageUrl';

/** A publisher read may reveal missing media. Enrichment never reassigns an ID,
 * changes source identity, enables private images or counts as a new source. */
export function mergeResearchCitation(current: ResearchCitation[], next: ResearchCitation) {
  const index = current.findIndex(item => item.id === next.id && item.provider === next.provider);
  if (index < 0) return [...current, next];
  const prior = current[index];
  if (prior.provider !== 'news' || prior.remoteId !== next.remoteId || prior.url !== next.url || prior.newsReference?.articleId!==next.newsReference?.articleId||prior.newsReference?.revisionId!==next.newsReference?.revisionId|| prior.image || !next.image
    || !(generatedImageUrl(next.image) || researchOutputUrl(next.image))) return current;
  return current.map((item, at) => at === index ? { ...item, image: next.image } : item);
}
