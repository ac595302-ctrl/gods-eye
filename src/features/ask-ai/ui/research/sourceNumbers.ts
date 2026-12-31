import { createContext, useContext } from 'react';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import { investigationUrlKey } from '../../../../shared/investigationLensMatch';

/** One number per source an answer cites, 1..N in the order the answer first names it (citedSources). The answer's
 * markers and links and the Sources list show the same number, so a reader can match them (owner, 6 Dec 2026: the
 * cards read L1, W4, C3 and matched nothing in the text). Sources the answer does not cite get no number. */
export type SourceNumbers = { list: readonly ResearchCitation[]; byKey: ReadonlyMap<string, number>; byUrl: ReadonlyMap<string, number> };

const citationKey = (citation: Pick<ResearchCitation, 'provider' | 'id'>) => `${citation.provider}:${citation.id}`;
const urlKey = (url: string) => investigationUrlKey(url) || url;

export function sourceNumbers(cited: readonly ResearchCitation[]): SourceNumbers {
  const byKey = new Map<string, number>(), byUrl = new Map<string, number>();
  cited.forEach((citation, index) => {
    if (!byKey.has(citationKey(citation))) byKey.set(citationKey(citation), index + 1);
    const url = citation.url && urlKey(citation.url);
    if (url && !byUrl.has(url)) byUrl.set(url, index + 1);
  });
  return { list: cited, byKey, byUrl };
}

/** The number of a cited source, or undefined when the answer does not cite it. */
export const numberOfSource = (numbers: SourceNumbers | null, citation: Pick<ResearchCitation, 'provider' | 'id'>) => numbers?.byKey.get(citationKey(citation));
/** The cited source a link in the answer points to, with its number. */
export function sourceOfLink(numbers: SourceNumbers | null, url: string): { number: number; citation: ResearchCitation } | undefined {
  const number = numbers?.byUrl.get(urlKey(url));
  const citation = number ? numbers!.list[number - 1] : undefined;
  return number && citation ? { number, citation } : undefined;
}

/** The number of a source by the short id that an answer writes ([C2]). */
export const numberOfId = (numbers: SourceNumbers, id: string) => { const at = numbers.list.findIndex(citation => citation.id === id); return at < 0 ? undefined : at + 1; };

export const SourceNumberContext = createContext<SourceNumbers | null>(null);
export const useSourceNumbers = () => useContext(SourceNumberContext);
