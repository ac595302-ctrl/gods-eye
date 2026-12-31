import type { ResearchCitation } from '../../../../shared/externalResearch';

/** Host-owned encrypted receipts only. Ambiguous legacy IDs and private records are never revived automatically. */
export function priorPublicEvidence(receipts: ResearchCitation[]) {
  let highWater = 0;
  const identities = new Map<string, Set<string>>(), candidates = new Map<string, ResearchCitation>();
  for (const citation of receipts) {
    const number = /^C(\d+)$/.exec(citation.id);
    if (number && Number.isSafeInteger(Number(number[1]))) highWater = Math.max(highWater, Number(number[1]));
    const identitiesForId = identities.get(citation.id) || new Set<string>();
    identitiesForId.add(JSON.stringify([citation.provider,citation.remoteId,citation.title,citation.date || '',citation.author || '',citation.url || '',citation.newsReference?.articleId||'',citation.newsReference?.revisionId||''])); identities.set(citation.id,identitiesForId);
    if (citation.provider === 'news' || citation.provider === 'map') candidates.set(citation.id,citation);
  }
  const sources = [...candidates.values()].filter(citation=>identities.get(citation.id)?.size===1);
  return {highWater,sources};
}

/** Prompt coverage is byte-bounded; the complete receipts remain available for
 * citation validation and saving. No source-count limit or silent receipt loss. */
export function priorPublicPromptEvidence(sources: ResearchCitation[], byteBudget = 24_000) {
  const selected: ResearchCitation[] = [];
  let bytes = 2;
  for (let index = sources.length - 1; index >= 0; index--) {
    const { image: _image, ...citation } = sources[index];
    const size = Buffer.byteLength(JSON.stringify(citation)) + (selected.length ? 1 : 0);
    if (bytes + size > byteBudget) continue;
    selected.push(citation); bytes += size;
  }
  return selected.reverse();
}
