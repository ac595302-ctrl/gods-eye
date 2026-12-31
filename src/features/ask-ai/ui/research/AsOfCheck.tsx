import { useMemo } from 'react';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import { asOfBounds, asOfWords, knownBy } from '../../../../shared/researchAsOf';

/** Host tools that already stopped at the as-of day: their sources were never given to the model when dated later or not
 * dated (Feed, Unified Memory), and market receipts carry the day itself. Only the model's own web sources can be outside. */
const HOST_BOUNDED = new Set<ResearchCitation['provider']>(['news', 'memory', 'map']);

/** Under an answer that ran as of a date: names every cited web source dated after that day, or not dated. Nothing is
 * hidden or rewritten; the operator decides. Reads no store and starts no run. */
export default function AsOfCheck({ asOf, citations, onOpenCitation }: { asOf: string; citations: ResearchCitation[]; onOpenCitation(citation: ResearchCitation): void }) {
  const split = useMemo(() => {
    const bounds = asOfBounds(asOf, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    const web = citations.filter(citation => !HOST_BOUNDED.has(citation.provider) && !citation.remoteId.startsWith('market'));
    return { after: web.filter(citation => knownBy(citation.date, bounds) === 'after'), undated: web.filter(citation => knownBy(citation.date, bounds) === 'undated') };
  }, [asOf, citations]);
  const words = asOfWords(asOf);
  const list = (items: ResearchCitation[]) => <ul>{items.map(citation => <li key={citation.id}><button type="button" onClick={() => onOpenCitation(citation)}>{citation.title}</button>{citation.author && <span>{citation.author}</span>}</li>)}</ul>;
  return <section className="research-asof-check" aria-label="Sources and the as-of date">
    <p><strong>As of {words}.</strong> {split.after.length || split.undated.length
      ? 'The app’s own searches stopped at that day. These cited web sources are outside it, so they must not support this answer.'
      : 'The app’s own searches stopped at that day, and no cited web source is dated later.'}</p>
    {split.after.length > 0 && <div><small>Published after {words} · {split.after.length}</small>{list(split.after)}</div>}
    {split.undated.length > 0 && <div><small>No publication date shown · {split.undated.length}</small>{list(split.undated)}</div>}
  </section>;
}
