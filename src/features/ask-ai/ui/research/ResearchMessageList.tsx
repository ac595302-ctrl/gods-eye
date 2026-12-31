import React from 'react';
import CopyMessage from './CopyMessage';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import type { ResearchMessage } from '../../../../shared/researchMessages';
import ModelThinkingPanel from '../../../../components/ai/ModelThinkingPanel';
import ResearchAnswer from './DeferredResearchAnswer';
import type { AnswerSceneContext } from './ResearchAnswer';
import type { ResearchView } from '../../../../shared/researchView';

export default function ResearchMessageList({ messages, running, outcome, citations, onOpenCitation,richMedia=true, visualPlacement='inline', sceneContext, sceneMessageId, sourceMedia,assistantLabel='Codex',closedBy }: { /** null: the caller already says who wrote them. */assistantLabel?:string|null;/** The message whose Copy and sources stand in the turn's closing row. */closedBy?:string;sourceMedia?:ResearchView; messages: ResearchMessage[]; running: boolean; outcome?: string; citations: ResearchCitation[]; onOpenCitation(citation: ResearchCitation): void;richMedia?:boolean; visualPlacement?: 'inline' | 'workspace' | 'document'; sceneContext?: AnswerSceneContext; sceneMessageId?: string }) {
  const render=(item:ResearchMessage)=>
<section key={item.id} data-message-id={item.id} className="research-assistant-message">
      {item.kind === 'reasoning' ? <ModelThinkingPanel thinking={item.text} status={running && item.state === 'running' ? 'streaming' : 'done'} source="native">{assistantLabel !== null && <CopyMessage text={item.text} kind={item.kind} />}</ModelThinkingPanel> : <>
        {assistantLabel !== null && !(item.kind === 'assistant' && item.phase === 'final_answer') && <div className="research-assistant-label">{item.kind === 'plan' ? 'Plan' : item.phase === 'commentary' ? assistantLabel+' · update' : assistantLabel}{running && item.state === 'running' && <span> · streaming</span>}</div>}
        <ResearchAnswer sourceMedia={item.kind==='assistant'&&item.phase==='final_answer'?sourceMedia:undefined} visualPlacement={visualPlacement} text={item.text} citations={citations} onOpenCitation={onOpenCitation} arriving={running&&item.state==='running'} automaticVisuals={richMedia&&!running} sceneContext={item.id === sceneMessageId ? sceneContext : undefined}/>
      </>}
      {/* Under the finished answer of a turn, Copy stands in the turn's one closing row (AnswerEnd). */}
      {item.id !== closedBy && item.kind !== 'reasoning' && assistantLabel !== null && <footer className="research-answer-foot">
        <CopyMessage text={item.text} kind={item.kind} />
        {item.kind === 'assistant' && item.phase === 'final_answer' && <span className="research-assistant-label">{assistantLabel}</span>}
      </footer>}
    </section>;
  return <div className="research-message-list">
    {(outcome==='failed'||outcome==='cancelled')&&<p className="research-partial-label" role="status">Partial output · this run did not complete or pass verification</p>}
    {messages.filter(item=>item.text.trim()).map(render)}
  </div>;
}
