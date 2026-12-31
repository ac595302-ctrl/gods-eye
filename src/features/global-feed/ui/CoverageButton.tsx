import { Columns3 } from 'lucide-react';
import type { Article } from '../../../store/useNewsStore';
import { getArticlePublisherDisplayName } from '../runtime/sources-review/newsPublisher';
import { useCardCoverage } from './cardCoverageStore';
import PublisherMark from './PublisherMark';
import './coverageButton.css';

/** The way from one report to every report on its story (owner, 23 Dec 2026: "It doesn't look that great. It's a pretty
 * important thing"). A story that other publishers carry shows their marks and how many they are. */
export default function CoverageButton({ article, onCoverage }: { article: Article; onCoverage(article: Article): void }) {
  const story = useCardCoverage(article.id), own = getArticlePublisherDisplayName(article);
  const others = story?.publishers.filter(publisher => publisher.source !== own) || [], more = story ? story.count - 1 - others.length : 0;
  return <button type="button" className="ge-btn ge-btn-small coverage-button" data-story={story ? true : undefined} aria-label={story ? `${story.count} publishers, view coverage` : undefined} onClick={event => { event.stopPropagation(); onCoverage(article); }}
    title={story ? `Also from ${others.map(publisher => publisher.source).join(', ')}${more > 0 ? ` and ${more} more` : ''}. See every report side by side.` : 'See every report on this story, side by side'}>
    {story ? <><span className="coverage-button-marks" aria-hidden="true">{others.slice(0, 3).map(publisher => <PublisherMark key={publisher.source} article={publisher} missing="none" />)}</span>{story.count} publishers</>
      : <><Columns3 aria-hidden="true" />View coverage</>}
  </button>;
}
