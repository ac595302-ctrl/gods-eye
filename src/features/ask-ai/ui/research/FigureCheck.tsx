import {readerCitationLaunch} from '../../../article-reader/runtime/readerLaunchIdentity';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ScanSearch } from 'lucide-react';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import { figureClaims, figureInText, type FigureClaim } from '../../../../shared/figureClaims';
import { useAppStore } from '../../../../store/useAppStore';
import { getReaderBundle } from '../../../../utils/readerPrefetch';
import {requestNewsFigures} from '../../../../platform/citations/client/citationClient';
import {listenForMemoryChanges} from '../../../unified-memory/runtime/worldMemoryInvalidation';
import { readerBundleText, type ReaderText } from '../../../../utils/readerBundleText';

type Row = FigureClaim & { result: 'found' | 'missing' | 'unreadable'; sentence?: string; current?:boolean };
const sourceKey=(claim:FigureClaim)=>JSON.stringify([claim.citationId||'',claim.url]);

/** Each figure of an answer checked against the article it is credited to, word for word, on request. The articles are read
 * by the Reader (no model). A figure in a picture or a chart is not seen, and that is said. */
export default function FigureCheck({ text, citations }: { text: string; citations: ResearchCitation[] }) {
  const claims = useMemo(() => figureClaims(text, citations), [text, citations]);
  type FigureState={kind:'idle'|'checking'}|{kind:'done';rows:Row[];skipped:number;again?:boolean};
  const inputKey=JSON.stringify([claims,citations.map(({id,provider,newsReference})=>({id,provider,newsReference}))]);
  const [owned,setOwned]=useState<{key:string;value:FigureState}>({key:inputKey,value:{kind:'idle'}});
  const state:FigureState=owned.key===inputKey?owned.value:{kind:'idle'};
  const setState=(value:FigureState|((previous:FigureState)=>FigureState))=>setOwned(previous=>({key:inputKey,value:typeof value==='function'?value(previous.key===inputKey?previous.value:{kind:'idle'}):value}));
  const owner=useRef<AbortController|null>(null);
  useEffect(()=>{
    setState({kind:'idle'});const release=listenForMemoryChanges();
    const invalidate=()=>{owner.current?.abort();setState({kind:'idle'});};
    window.addEventListener('world-memory:invalidated',invalidate);
    return()=>{owner.current?.abort();release();window.removeEventListener('world-memory:invalidated',invalidate);};
  },[inputKey]);
  if (!claims.length) return null;
  /** One bounded check per cited edition. Older URL-only news citations
   * cannot inherit today's publisher page. Explicit bare public web links
   * can still be compared with the page as it reads now. */
  const check = async (earlier?:Row[]) => {
    owner.current?.abort();const controller=owner.current=new AbortController();
    const retry=new Set(earlier?.filter(row=>row.result==='unreadable').map(sourceKey));
    if(earlier)setState({kind:'done',rows:earlier,skipped:state.kind==='done'?state.skipped:0,again:true});else setState({kind:'checking'});
    const all=[...new Set(claims.map(sourceKey))],keys=earlier?[...retry]:all.slice(0,8);
    const reads=new Map<string,Row[]>();let next=0;
    await Promise.all(Array.from({length:Math.min(3,keys.length)},async()=>{
      for(let key=keys[next++];key;key=keys[next++]){
        const group=claims.filter(claim=>sourceKey(claim)===key);
        const first=group[0],citation=first.citationId?citations.find(item=>item.id===first.citationId&&item.url===first.url):undefined;
        const unreadable=()=>group.map(claim=>({...claim,result:'unreadable' as const}));
        try{
          if(citation?.provider==='news'&&citation.newsReference){
            const checked=await requestNewsFigures(citation,group.map(claim=>claim.figure),controller.signal);
            reads.set(key,group.map((claim,index)=>{
              const result=checked[index];
              return {...claim,result:result?.verdict||'unreadable',...(result?.sentence?{sentence:result.sentence}:{})};
            }));
          }else if(first.citationId||citations.some(item=>item.url===first.url)){
            // No explicit edition or a nonpublic cited provider. Keep the
            // source open action but do not probe it as a public publisher.
            reads.set(key,unreadable());
          }else{
            const bundle=await getReaderBundle({url:first.url,title:first.label},controller.signal,{refresh:retry.has(key)});
            const read=readerBundleText(bundle);
            reads.set(key,group.map(claim=>{
              if(read.state==='unreadable')return {...claim,result:'unreadable' as const,current:true};
              const match=figureInText(claim.figure,read.text);
              return {...claim,result:match.found?'found' as const:'missing' as const,current:true,...(match.sentence?{sentence:match.sentence}:{})};
            }));
          }
        }catch{if(controller.signal.aborted)return;reads.set(key,unreadable());}
      }
    }));
    if(controller.signal.aborted)return;
    const rows=claims.filter(claim=>reads.has(sourceKey(claim))).map(claim=>reads.get(sourceKey(claim))!.find(row=>row.figure===claim.figure)!);
    if(earlier)setState(current=>({kind:'done',skipped:current.kind==='done'?current.skipped:0,rows:earlier.map(row=>rows.find(next=>next.figure===row.figure&&sourceKey(next)===sourceKey(row))||row)}));
    else setState({kind:'done',rows,skipped:claims.length-rows.length});
  };
  const openAt=(row:Row)=>{
    const citation=row.citationId?citations.find(item=>item.id===row.citationId&&item.url===row.url):undefined;
    const launch=citation?readerCitationLaunch(citation,{focusFigure:row.figure,...(row.sentence?{focusSentence:row.sentence}:{})}):null;
    if(launch)useAppStore.getState().openWindow('reader','Article Reader',launch,{width:1100,height:760});
    else if(!citation&&!citations.some(item=>item.url===row.url&&item.provider!=='news'))useAppStore.getState().openWindow('reader','Article Reader',{link:row.url,title:row.label,readerAccess:'unbound-public/v1'},{width:1100,height:760});
  };
  return <section className="research-figure-check" aria-label="Figures and their articles">
    {state.kind !== 'done' ? <button type="button" className="research-figure-start" disabled={state.kind === 'checking'} onClick={() => void check()}>
      {state.kind === 'checking' ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ScanSearch size={13} aria-hidden="true" />}
      {state.kind === 'checking' ? 'Reading the articles…' : `Check ${claims.length === 1 ? 'the figure' : `the ${claims.length} figures`} against ${new Set(claims.map(claim => claim.url)).size === 1 ? 'its article' : 'their articles'}`}</button>
      : <>
        <h4>Figures and their articles</h4>
        <ul>{state.rows.map(row => <li key={row.figure+sourceKey(row)} data-result={row.result}>
          {row.result === 'found' ? <CheckCircle2 size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}
          <div><strong>{row.figure}</strong><span> · {row.label}{row.current?' · Current publisher page':''}</span>
            <p>{row.result === 'found' ? <>“{row.sentence}”</> : row.result === 'missing' ? 'This figure is not in the article’s text. It may be in a picture or a chart, or it may be wrong.' : 'The selected edition or its text could not be verified. Open the source to review.'}</p></div>
          <button type="button" className="research-figure-open" aria-label={`${row.result === 'found' ? 'Open at this sentence' : 'Open the article'}: ${row.label}, ${row.figure}`} onClick={() => openAt(row)}>{row.result === 'found' ? 'Open at this sentence' : 'Open the article'}</button>
        </li>)}</ul>
        <small>Checked word for word in the selected edition or the labeled current publisher page, without a model. A figure in a picture or a chart is not seen.{state.skipped > 0 ? ` ${state.skipped} more ${state.skipped === 1 ? 'figure was' : 'figures were'} not checked (eight articles at a time).` : ''}</small>
        {state.rows.some(row => row.result === 'unreadable') && <button type="button" className="research-figure-start" disabled={state.again} onClick={() => void check(state.rows)}>
          {state.again ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ScanSearch size={13} aria-hidden="true" />}{state.again ? 'Reading again…' : 'Check the unread articles again'}</button>}
      </>}
  </section>;
}
