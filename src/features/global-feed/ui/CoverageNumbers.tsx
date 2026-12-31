import {ArrowUpRight} from 'lucide-react';
import type {Article} from '../../../store/useNewsStore';
import type {FigureSentence} from '../../../shared/figureClaims';
import PublisherMark from './PublisherMark';
import type {ReadReport} from './useStoryReading';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The sentence with its figures in bold. */
function Marked({sentence, figures}: {sentence: string; figures: string[]}) {
  const pattern = new RegExp(`(?<![\\d.,])(${[...figures].sort((a, b) => b.length - a.length).map(escape).join('|')})(?!\\d)`, 'g');
  return <>{sentence.split(pattern).map((part, index) => index % 2 ? <strong key={index}>{part}</strong> : part)}</>;
}

/** Each read publisher's sentences that state figures, side by side, so differing numbers about the same event can be seen
 * and each opened at its sentence (2 December, a reader's question), and the original documents that the articles link to.
 * It shows the reading that the sides are compared with (useStoryReading.ts). When an article cannot be read, the
 * publisher's feed summary is used and labelled. */
export default function CoverageNumbers({reports: rows, onOpen}: {reports: ReadReport[]; onOpen(article: Article): void}) {
  const openAt = (article: Article, item?: FigureSentence) => onOpen(item ? {...article, focusFigure: item.figures[0], focusSentence: item.sentence} as Article : article);
  const readCount = rows.filter(row => row.from === 'article').length;
  const documents = [...new Map(rows.flatMap(row => row.documents.map(item => [item.url, {...item, by: rows.filter(other => other.documents.some(entry => entry.url === item.url)).map(other => other.publisher)}] as const))).values()];
  const stated = rows.filter(row => row.sentences.length > 0);
  // Publishers without a figure share one line; each name still opens its article.
  const rest = (label: string, list: ReadReport[]) => list.length > 0 && <div className="cv-documents"><h3>{label}</h3><p className="cv-names">{list.map((row, index) => <span key={row.publisher}><button type="button" className="cv-link" aria-label={`Open the article: ${row.publisher}`} onClick={() => openAt(row.article)}>{row.publisher}</button>{index < list.length - 1 ? ', ' : ''}</span>)}</p></div>;
  return <section className="cv-numbers" aria-label="Numbers each publisher reports">
    <header><h2>Figures and documents</h2></header>
    {stated.length > 0 && <ul className="cv-numbers-rows">{stated.map(row => <li key={row.publisher}>
      <h3><PublisherMark article={row.article} withName/></h3>
      <div>{row.sentences.map(item => <button type="button" key={item.sentence} aria-label={`Open at this sentence: ${row.publisher}, ${item.figures.join(', ')}`} title="Open at this sentence" onClick={() => openAt(row.article, item)}><Marked sentence={item.sentence} figures={item.figures}/></button>)}
        {row.from === 'summary' && <p>From the feed summary: the article could not be read here.</p>}</div>
    </li>)}</ul>}
    {rest('No figures', rows.filter(row => !row.sentences.length && row.from === 'article'))}
    {rest('Could not be read here', rows.filter(row => !row.sentences.length && row.from !== 'article'))}
    <div className="cv-documents"><h3>Original documents</h3>
        {documents.length ? <ul>{documents.map(item => <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer noopener">{item.title}<ArrowUpRight size={14} aria-hidden="true"/></a><span>{item.host}, linked by {item.by.join(', ')}</span></li>)}</ul>
          : <p>{readCount ? `None of the ${readCount === 1 ? 'one article' : `${readCount} articles`} that could be read links to an original document.` : 'No article could be read here, so its links are not known.'}</p>}</div>
    <p className="cv-note">Each article’s own words. The app does not decide which figures describe the same thing.</p>
  </section>;
}
