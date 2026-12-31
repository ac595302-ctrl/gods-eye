import { investigationUrlKey } from '../../../shared/investigationLensMatch';
import type { ResearchCitation } from '../../../shared/externalResearch';

/** A picture's own address is not a page that the answer stands on. */
const LINK = /(?<!!)\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{4,2000})\)/g;
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** The sources an answer stands on, in the order it names them: those cited by number ([C1]) and those it links. An answer
 * that searched the web links its pages in the text; counted by number alone it seemed to cite one source where it named
 * eight (1 December 2026). A linked page that was not among the retrieved sources is listed by its link. */
export function citedSources(answer: string, citations: readonly ResearchCitation[]): ResearchCitation[] {
  const found: Array<{ at: number; citation: ResearchCitation }> = [], seen = new Set<string>();
  const add = (at: number, citation: ResearchCitation) => { const key = `${citation.provider}:${citation.id}`; if (!seen.has(key)) { seen.add(key); found.push({ at, citation }); } };
  for (const citation of citations) { const at = answer.indexOf(`[${citation.id}]`); if (at >= 0) add(at, citation); }
  // An "Expected and found" block or an interactive view names its sources by id ("citationIds": ["C4"]) or, in a view, by
  // address ("citationUrls"); those are cited too, so they get a number, and the view's source buttons show it.
  for (const block of answer.matchAll(/```godseye-(?:expectations|ui)[\s\S]*?```/g)) for (const citation of citations) {
    const byId = block[0].indexOf(`"${citation.id}"`), byAddress = citation.url ? block[0].indexOf(`"${citation.url}"`) : -1;
    const at = byId < 0 ? byAddress : byAddress < 0 ? byId : Math.min(byId, byAddress);
    if (at >= 0) add(block.index! + at, citation);
  }
  const byUrl = new Map<string, ResearchCitation>();
  for (const citation of citations) { const key = citation.url && investigationUrlKey(citation.url); if (key && !byUrl.has(key)) byUrl.set(key, citation); }
  for (const match of answer.matchAll(LINK)) {
    const url = match[2], key = investigationUrlKey(url) || url, known = byUrl.get(key);
    if (known) add(match.index!, known);
    else if (!seen.has('link:' + key)) { seen.add('link:' + key); found.push({ at: match.index!, citation: { id: `L${found.length + 1}`, provider: 'news', remoteId: url, title: match[1].replace(/[*_`]/g, ''), author: hostOf(url), url } as ResearchCitation }); }
  }
  return found.sort((a, b) => a.at - b.at).map(item => item.citation);
}
