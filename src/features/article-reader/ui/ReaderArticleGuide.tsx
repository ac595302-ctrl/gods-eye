import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Search } from 'lucide-react';
import { isPublisherChromeText } from '../contracts/readerTextQuality';

type Passage = { element: HTMLElement; text: string; heading: boolean };

/** Omit publisher calls to action from navigation. Leave the source body intact. */
function isPublisherPromo(text: string): boolean {
  return isPublisherChromeText(text)
    || /^(?:(?:sign up|register)\s+(?:here\s+|now\s+)?(?:for|to)\b|subscribe\b|get\b|receive\b).{0,160}\b(?:newsletters?|inbox|e-?mail alerts?)\b/i.test(text);
}

/** Local navigation over the displayed publisher DOM; these excerpts are not AI claims. */
export default function ReaderArticleGuide({ articleRoot, contentKey, parsed, onParsed, byline, wordCount }: {
  articleRoot: React.RefObject<HTMLDivElement | null>; contentKey: string; parsed: boolean;
  onParsed(): void; byline: string; wordCount: number;
}) {
  const [query, setQuery] = useState(''), [passages, setPassages] = useState<Passage[]>([]), [selected, setSelected] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSelected(null);
    const blocks = Array.from(articleRoot.current?.querySelectorAll<HTMLElement>('.prose h2, .prose h3, .prose p, .prose li') || []);
    setPassages(blocks.map(element => ({ element, text: (element.textContent || '').replace(/\s+/g, ' ').trim(), heading: /^H[23]$/.test(element.tagName) }))
      .filter(block => block.text.length >= (block.heading ? 8 : 65) && !isPublisherPromo(block.text)));
  }, [articleRoot, contentKey, parsed]);
  useEffect(() => {
    if (!selected) return;
    selected.classList.add('reader-guide-target');
    return () => selected.classList.remove('reader-guide-target');
  }, [selected]);
  const normalized = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => passages.filter(passage => passage.text.toLocaleLowerCase().includes(normalized)), [passages, normalized]);
  const headings = passages.filter(passage => passage.heading);
  const navigation = headings.length >= 2 ? headings.slice(0, 5) : Array.from(new Set([0, Math.floor(passages.length / 3), Math.floor(passages.length * 2 / 3), passages.length - 1])).map(index => passages[index]).filter(Boolean);
  const visible = normalized ? matches.slice(0, 5) : navigation;
  return <section className="reader-article-guide" aria-label="Article guide">
    <header><h3>Article guide</h3><span>{wordCount > 0 ? `About ${Math.max(1, Math.ceil(wordCount / 220))} min read` : 'Publisher text'}</span></header>
    {byline && <p className="reader-guide-byline">{byline}</p>}
    {parsed ? <>
      <label className="reader-guide-search"><Search size={15} aria-hidden="true" /><input aria-label="Find in this article" placeholder="Find in this article" type="search" maxLength={100} value={query} onChange={event => setQuery(event.target.value)} /></label>
      <p className="reader-guide-caption" role="status">{normalized ? `${matches.length} matching passage${matches.length === 1 ? '' : 's'}${matches.length > 5 ? ' · first 5 shown' : ''}` : headings.length >= 2 ? 'On this page · select to jump' : 'Publisher passages · select to jump'}</p>
      <div className="reader-guide-passages">{visible.map((passage, index) => <button key={passages.indexOf(passage)} type="button" aria-pressed={selected === passage.element} onClick={() => {
        setSelected(passage.element);
        passage.element.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      }}><span className="reader-guide-index">{String(index + 1).padStart(2, '0')}</span><span>{passage.text}</span><ArrowUpRight size={14} aria-hidden="true" /></button>)}</div>
      {!visible.length && <p className="reader-guide-empty">{normalized ? 'No matching publisher passages. Try another word.' : 'More navigation is available when full publisher text loads.'}</p>}
    </> : <button type="button" className="reader-guide-open" onClick={onParsed}>Find and navigate the parsed text<ArrowUpRight size={14} /></button>}
  </section>;
}
