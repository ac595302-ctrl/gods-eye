import { useMemo, useRef, useState } from 'react';
import ViewportImage from '../../../components/media/ViewportImage';
import type { Article } from '../../../store/useNewsStore';
import { publishedLabel } from '../../../shared/publishedLabel';
import { shownPublisher } from '../runtime/sources-review/newsPublisher';
import { askFeedStarts, type AskFeedStart as Start } from './askFeedStarts';
import { isPlaceholderSizedImage } from './newsMediaSize';

function Photo({ story, onOpen }: { story: Article; onOpen(story: Article): void }) {
  // A publisher's picture that fails, or is only a logo, leaves the words alone in the full width.
  const [failed, setFailed] = useState(false);
  if (failed || !/^(https?:|\/)/i.test(story.image || '')) return null;
  return <button type="button" className="ask-start-photo" onClick={() => onOpen(story)} aria-label={`Read ${story.title}`}>
    <ViewportImage src={story.image} alt="" decoding="async" referrerPolicy="no-referrer" observeViewport={false} onError={() => setFailed(true)}
      onLoad={event => { if (isPlaceholderSizedImage(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)) setFailed(true); }} />
  </button>;
}

/** The first thing in Ask Feed: the stories that are on the screen now. A question, where one fits, attaches its story and
 * goes into the message box; the headline attaches the story alone, for a question of one's own. The person sends it. */
export default function AskFeedStart({ stories, section, onAsk, onOpen }: {
  stories: readonly Article[]; section: string; onAsk(story: Article, question: string): void; onOpen(story: Article): void;
}) {
  // The list stays as it was when the conversation began, so nothing moves under the pointer while the Feed renews itself.
  const kept = useRef<{ section: string; starts: Start[] }>({ section: '', starts: [] });
  const starts = useMemo(() => {
    if (kept.current.section !== section || !kept.current.starts.length) kept.current = { section, starts: askFeedStarts(stories, { rows: 6 }) };
    return kept.current.starts;
  }, [stories, section]);
  const [lead, ...rest] = starts;
  if (!lead) return <p className="ask-start-none">No stories are on the screen yet. You can ask about anything in the news.</p>;
  const byline = (story: Article) => <small>{[shownPublisher(story), story.pubDate ? publishedLabel(story.pubDate) : ''].filter(Boolean).join(' · ')}</small>;
  const own = (story: Article) => <button type="button" className="ask-start-own" onClick={() => onAsk(story, '')} aria-label={`Ask about ${story.title}`}>{story.title}</button>;
  return <section className="ask-start" aria-label="Ask about the stories on screen">
    <article className="ask-start-lead" key={lead.story.id}>
      <Photo story={lead.story} onOpen={onOpen} />
      <h3>{lead.questions.length ? lead.story.title : own(lead.story)}</h3>
      {byline(lead.story)}
      {lead.questions.length > 0 && <ul>{lead.questions.map(question => <li key={question}><button type="button" onClick={() => onAsk(lead.story, question)}>{question}</button></li>)}</ul>}
    </article>
    {rest.length > 0 && <ul className="ask-start-rest">{rest.map(({ story, questions }) => <li key={story.id}>
      {questions.length ? <div><h4>{story.title}</h4><button type="button" className="ask-start-question" onClick={() => onAsk(story, questions[0])} aria-label={`${questions[0]} ${story.title}`}>{questions[0]}</button></div>
        : <div><h4>{own(story)}</h4>{byline(story)}</div>}
      <Photo story={story} onOpen={onOpen} />
    </li>)}</ul>}
  </section>;
}
