import React, { useMemo, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { startReaderIntelQuery } from '../../features/article-reader/runtime/readerIntelService';
import DictationControl from '../ai/DictationControl';
import { appendDictation } from '../../shared/dictation';
import { useAppStore } from '../../store/useAppStore';
import {readerLaunchKey,readerLaunchMode,sameReaderAddress} from '../../features/article-reader/runtime/readerLaunchIdentity';
import ReaderResearchControl from '../../features/article-reader/ui/ReaderResearchControl';
import type { ResearchSelection } from '../../features/ask-ai/runtime/researchSelection';
import { useReaderIntelStore, type GmailReaderIdentity, type ReaderIntelKind, type ReaderIntelSourceSnapshot } from '../../store/useReaderIntelStore';

const ARTICLE_QUESTIONS = [
  { label: 'What changed?', query: 'What changed in this story, and what remains unconfirmed?' },
  { label: 'Check the claims', query: 'Check the article’s key claims against relevant primary sources. Distinguish supported claims, contradictions and missing evidence.' },
  { label: 'Explain the implications', query: 'Explain the implications of this article, separating supported conclusions from uncertainty.' },
];

export default function ReaderIntelPanel({
  readerKey,
  readerKind,
  readerData,
  sourceSnapshot,
  gmailIdentity,
  onMailQuestion,
  requireCanonical = false,
}: {
  readerKey: string;
  readerKind: ReaderIntelKind;
  readerData: unknown;
  sourceSnapshot: ReaderIntelSourceSnapshot;
  gmailIdentity?: GmailReaderIdentity;
  onMailQuestion?: (question: string) => boolean;
  /** A restricted preview must not bypass withdrawal or create a new excerpt source. */
  requireCanonical?: boolean;
}) {
  const tabs = useReaderIntelStore((state) => state.tabs);
  const activeTabByReader = useReaderIntelStore((state) => state.activeTabByReader);
  const setActiveTab = useReaderIntelStore((state) => state.setActiveTab);
  const removeTab = useReaderIntelStore((state) => state.removeTab);
  const openWindow = useAppStore((state) => state.openWindow);
  const [question, setQuestion] = useState('');
  const [dictating, setDictating] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const pending=React.useRef<AbortController|null>(null);
  const edition=readerLaunchKey(readerData);
  React.useLayoutEffect(()=>{
    setPreparing(false);
    setHandoffError('');
    return ()=>{pending.current?.abort();pending.current=null;};
  },[readerKey,edition,requireCanonical,sourceSnapshot.url,sourceSnapshot.content]);
  const [handoffError, setHandoffError] = useState('');
  const [researchSelection, setResearchSelection] = useState<ResearchSelection | null>(null);

  // A question now goes to Intel Search with this item; what an earlier version answered here can still be read.
  const earlier = useMemo(
    () => tabs.filter((tab) => tab.readerKey === readerKey && tab.answer).sort((a, b) => b.createdAt - a.createdAt),
    [readerKey, tabs]
  );
  const publicArticle = readerKind === 'article' && !gmailIdentity;

  const startQuery = (query: string) => {
    if (dictating || preparing) return;
    const trimmed = query.trim();
    if (!trimmed) return;
    if (readerKind === 'gmail' || gmailIdentity) {
      if (onMailQuestion?.(trimmed.slice(0, 4000))) { setQuestion(''); setHandoffError(''); }
      else setHandoffError('Reopen this message in Gmail to confirm access and prepare your question.');
      return;
    }
    // Public articles use the rebuilt gateway. Do not replay retired sessions
    // or silently export Gmail/private content through a public source surface.
    if (publicArticle) {
      const asked = { question: trimmed.slice(0, 4000), ...(researchSelection ? { selection: researchSelection } : {}) };
      setHandoffError('');
      setPreparing(true);
      pending.current?.abort();
      const owner=new AbortController();
      pending.current=owner;
      const signal=AbortSignal.any([owner.signal,AbortSignal.timeout(15_000)]);
      void import('../../features/article-reader/runtime/readerArticleLaunch').then(async module=>{
        const mode=readerLaunchMode(readerData);
        // A prepared question belongs to precisely the visible article, not
        // another revision, URL query or a saved/unbound preview.
        if(mode.kind!=='public'&&mode.kind!=='exact'||mode.kind==='exact'&&mode.readOnly||
           !mode.url||!sameReaderAddress(mode.url,sourceSnapshot.url))throw Error('Unbound article');
        const excerpt=!requireCanonical&&module.publicReaderExcerpt(readerData,sourceSnapshot.url);
        const launch=excerpt?null:await module.canonicalArticleLaunch(readerData,signal);
        signal.throwIfAborted();
        if(pending.current!==owner)return;
        if(launch)openWindow('intel-search','INTEL SEARCH',{...launch.data,...asked},{width:1220,height:760});
        else if(excerpt)openWindow('intel-search','INTEL SEARCH',{
          ...asked,
          context:{label:sourceSnapshot.title||'Article',text:[sourceSnapshot.title,sourceSnapshot.url,sourceSnapshot.content]
            .filter(Boolean).join('\n\n').slice(0,3000)},
        },{width:1220,height:760});
        else throw Error('Unavailable');
        setQuestion(current=>current===query?'':current);
      }).catch(()=>{
        if(!owner.signal.aborted)setHandoffError('This article is unavailable in Unified Memory. Reopen it or check its source before asking.');
      }).finally(()=>{
        if(pending.current===owner){pending.current=null;setPreparing(false);}
      });
      return;
    }
    const tabId = startReaderIntelQuery({
      readerKey,
      readerKind,
      readerData,
      sourceSnapshot,
      question: trimmed,
      gmailIdentity,
    });
    if (!tabId) return;
    setActiveTab(readerKey, tabId);
    setQuestion('');
  };

  const subject = readerKind === 'article' ? 'article' : 'message';
  return (
    <section className="reader-question-panel">
      <div className="ge-composer reader-question-compose">
        <textarea
          aria-label={`Question about this ${subject}`}
          placeholder="Ask a question…"
          rows={2}
          maxLength={4000}
          value={question}
          onChange={event => {pending.current?.abort();pending.current=null;setPreparing(false);setQuestion(event.target.value);}}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault(); startQuery(question);
            }
          }}
        />
        <div className="ge-composer-row reader-question-actions">
          {publicArticle && <ReaderResearchControl remember="Article Reader" onSelection={setResearchSelection} />}
          <DictationControl sessionKey={readerKey} onBusyChange={setDictating} onTranscript={text => setQuestion(current => appendDictation(current, text))} />
          <button type="button" className="ge-composer-send reader-question-send" aria-label="Ask question" title="Ask question" disabled={dictating || preparing || !question.trim()} onClick={() => startQuery(question)}>
            <ArrowUp size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      {readerKind === 'gmail' && !handoffError && <p className="reader-note">Review the message and question in External Apps before sending.</p>}
      {handoffError && <p role="alert" className="mt-2 text-xs text-(--ge-ink-2)">{handoffError}</p>}
      {publicArticle && <div className="reader-question-suggestions" aria-label="Suggested questions">
        {ARTICLE_QUESTIONS.map(suggestion => <button key={suggestion.label} type="button" disabled={preparing} onClick={() => startQuery(suggestion.query)}>{suggestion.label}</button>)}
      </div>}
      {earlier.map(tab => <details key={tab.id} className="reader-earlier-answer" open={activeTabByReader[readerKey] === tab.id || undefined}>
        <summary>{tab.query}</summary>
        <p>{tab.answer}</p>
        <button type="button" className="ge-btn ge-btn-small" onClick={() => removeTab(tab.id)}>Remove this answer</button>
      </details>)}
    </section>
  );
}
