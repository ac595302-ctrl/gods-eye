import { requestsInvestigationReport } from '../../../shared/newsResearchIntent';
import type {StockDeskResearchContext} from '../../stock-desk/ui/lib/marketResearchRequest';
import {readerCitationLaunch} from '../../article-reader/runtime/readerLaunchIdentity';
import React, { useMemo, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import type { Article } from '../../../store/useNewsStore';
import type { ResearchWorkspaceSnapshot, ResearchWorkspaceCommand } from '../../ask-ai/ui/research/ResearchPanel';
import type { ResearchCitation } from '../../../shared/externalResearch';
import '../../ask-ai/ui/interactiveSurface.css';
import NewsResearchWorkspace from './NewsResearchWorkspace';
const MarketResearchWorkbench=lazy(()=>import('../../stock-desk/ui/components/MarketResearchWorkbench'));

export function useFeedWorkbench({ expanded, onToggleExpanded, onClose, selected, availableStories, onOpenStory, onAddStory,desk,stockContext,onStockSymbol,stockScope = '' }: { expanded: boolean; onToggleExpanded(): void; onClose?(): void; selected: Article[]; availableStories: Article[]; onOpenStory(article: Article): void; onAddStory(article: Article): void;desk?:'stock'|'sports';stockContext?:StockDeskResearchContext;stockScope?:string;onStockSymbol?(symbol:string):void }) {
  const [snapshot, setSnapshot] = useState<ResearchWorkspaceSnapshot | null>(null);
  const [command,setCommand]=useState<ResearchWorkspaceCommand|null>(null);
  const commandSequence=React.useRef(0);
  const draft=React.useCallback((text:string)=>setCommand({sequence:++commandSequence.current,action:'draft',text}),[]);
  const send=React.useCallback((text:string)=>setCommand({sequence:++commandSequence.current,action:'draft',text,send:true}),[]);
  const suggest=React.useCallback((text:string)=>setCommand({sequence:++commandSequence.current,action:'draft',text,keepUnsent:true}),[]);
  const configureModel=React.useCallback(()=>setCommand({sequence:++commandSequence.current,action:'model-picker'}),[]);
  const conversationOpen = expanded;
  const [localSymbol,setLocalSymbol]=useState(stockContext?.symbol||'SPY');
  const chooseSymbol=React.useCallback((symbol:string)=>{setLocalSymbol(symbol);onStockSymbol?.(symbol);},[onStockSymbol]);
  const symbol=stockContext?.symbol||localSymbol;
  const contextKey=desk==='stock'?'stock:'+(stockContext?.view||'overview')+':'+symbol+stockScope:desk||'news';
  const sceneSnapshot=useMemo(()=>snapshot?{...snapshot,turns:snapshot.turns.filter(turn=>turn.contextKey===contextKey)}:null,[snapshot,contextKey]);
  const openCitation = React.useCallback((citation: ResearchCitation) => { if (citation.provider !== 'news') return; const launch=readerCitationLaunch(citation);if(launch)onOpenStory({id:citation.remoteId,link:citation.url||'',source:citation.author||'',title:citation.title,pubDate:citation.date||'',image:'',contentSnippet:'',...launch} as Article); }, [availableStories, onOpenStory]);
  const turn=[...(sceneSnapshot?.turns||[])].reverse().find(item=>item.state==='completed'||item.state==='failed');
  const reportQuestion = `Create an investigation report about “${selected[0]?.title || turn?.question || 'the current story'}”. Compare relevant inspected sources, explain changes and uncertainty, and preserve citations.`;
  const reportOffer = turn?.state==='completed' ? <section className="news-report-offer" aria-label="Optional investigation report"><button type="button" className="ge-btn ge-btn-small" onClick={()=>draft(reportQuestion)}>Prepare report</button></section> : undefined;
  const context = <NewsResearchWorkspace selected={selected} available={availableStories} turn={turn} onOpenStory={onOpenStory} onOpenCitation={openCitation} onAddStory={onAddStory} onDraft={draft}/>;
  return { className: expanded ? 'ask-feed-research ask-document-workspace' : 'ask-feed-research', command, conversationOpen, onSnapshot: setSnapshot, symbol,chooseSymbol,contextKey,visualPlacement: expanded ? 'document' as const : 'inline' as const, draft,send,suggest,configureModel,hasTurns:Boolean(snapshot?.turns.length),controls: null,
    // Market charts are not an empty-state decoration or a substitute for a
    // model-authored combined answer. A quote-only turn stays quote-only.
    documentFallback: desk==='stock' ? (turn?.view?.surface==='stock' && turn.view.marketHistory ? <React.Suspense fallback={<p>Preparing inspected market evidence…</p>}><MarketResearchWorkbench key={turn.id+':'+turn.view.marketHistory.capturedAt} history={turn.view.marketHistory} onSymbol={chooseSymbol}/></React.Suspense> : undefined) : turn && requestsInvestigationReport(turn.question) ? context : reportOffer };
}
