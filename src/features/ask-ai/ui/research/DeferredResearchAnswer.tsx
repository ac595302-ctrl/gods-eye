import React from 'react';
import {deferredResearchFeature} from './DeferredResearchFeature';

type AnswerProps=React.ComponentProps<typeof import('./ResearchAnswer').default>;
/** The answer is readable at once: its prose shows as plain text while the rich
 * renderer (Markdown, citations, visuals) loads. Fenced visual blocks wait for it. */
function PlainAnswer({text}:AnswerProps){
 const prose=String(text||'').replace(/```[\s\S]*?(```|$)/g,'').trim();
 return <div className="research-answer research-answer-plain" aria-busy="true">{prose.split(/\n{2,}/).filter(Boolean).map((paragraph,index)=><p key={index}>{paragraph}</p>)}</div>;
}
/** Answers and their rich renderers are needed only once a turn has content. */
export default deferredResearchFeature<AnswerProps>(()=>import('./ResearchAnswer'),'Answer',()=>true,props=>React.createElement(PlainAnswer,props));
