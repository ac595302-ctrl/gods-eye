import {readerCitationLaunch} from '../../../article-reader/runtime/readerLaunchIdentity';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, CircleHelp, Link2, Loader2 } from 'lucide-react';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import { citationCheckText, textFragmentUrl, type CitationCheck as Check } from '../../../../shared/citationIntegrity';
import { citedSources } from '../../runtime/citedSources';
import { requestCitationChecks,invalidateNewsCitationChecks,citationCheckInput, type CitationCheckResult } from '../../../../platform/citations/client/citationClient';
import { useAppStore } from '../../../../store/useAppStore';
import {listenForMemoryChanges} from '../../../unified-memory/runtime/worldMemoryInvalidation';
import { wholeWebTitle } from '../../../../shared/wordLines';

export type CitationFindings = { broken: number; notFound: number };
/** Neither the site nor the app's own store says anything about this citation. */
const unclear = (item: Check) => item.quote.verdict !== 'exact' && item.link.verdict !== 'ok' && item.link.verdict !== 'redirected' && !item.held;

/** Each cited source of an answer checked (research benchmark, 7 Dec 2026): does the link open, and are the words the
 * answer quotes from it in the text the app retains? No model. The latest answer is checked when it finishes; an earlier
 * one on request. A found quote opens the source at that passage. */
export default function CitationCheck({ text, citations, auto, onOpenCitation, onFindings }: { text: string; citations: ResearchCitation[]; auto: boolean; onOpenCitation(citation: ResearchCitation): void;
  /** Inside a list of sources: the row above it names the faults, and only what there is to say about a source is listed. */ onFindings?(found: CitationFindings): void }) {
  const cited = useMemo(() => citedSources(text, citations).filter(citation => citation.url || citation.provider === 'memory'), [text, citations]);
  type CheckState={kind:'idle'|'checking'}|{kind:'done';result:CitationCheckResult}|{kind:'failed';message:string};
  const checkKey=JSON.stringify(citationCheckInput(text,cited));
  const [owned,setOwned]=useState<{key:string;value:CheckState}>({key:checkKey,value:{kind:'idle'}});
  const state:CheckState=owned.key===checkKey?owned.value:{kind:'idle'};
  const setState=(value:CheckState)=>setOwned({key:checkKey,value});
  const owner=useRef<AbortController|null>(null);
  const check = (refresh = false) => {
    owner.current?.abort(); const controller = owner.current = new AbortController();
    setState({ kind: 'checking' });
    requestCitationChecks(text, cited, controller.signal, refresh)
      .then(result => { if (!controller.signal.aborted) { setState({ kind: 'done', result }); onFindings?.({ broken: result.summary.broken, notFound: result.summary.notFound }); } })
      .catch(error => { if (!controller.signal.aborted) setState({ kind: 'failed', message: error instanceof Error ? error.message : 'The citations could not be checked.' }); });
  };
  useEffect(() => {setState({kind:'idle'});if (auto && cited.length) check(); return () => owner.current?.abort(); }, [auto,checkKey]);
  useEffect(()=>{
    if(!cited.some(citation=>citation.newsReference))return;
    const release=listenForMemoryChanges();
    const invalidate=()=>{owner.current?.abort();invalidateNewsCitationChecks();setState({kind:'idle'});};
    window.addEventListener('world-memory:invalidated',invalidate);
    return()=>{release();window.removeEventListener('world-memory:invalidated',invalidate);invalidateNewsCitationChecks();};
  },[checkKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cited.length) return null;
  const byKey = new Map(cited.map(citation => [citation.id, citation]));
  const openAt = (check: Check, citation: ResearchCitation) => {
    if(check.quote.verdict==='exact'&&check.quote.context&&citation.provider==='news'&&citation.newsReference&&check.newsReference?.articleId===citation.newsReference.articleId&&check.newsReference.revisionId===citation.newsReference.revisionId){
      const launch=readerCitationLaunch(citation,{focusSentence:check.quote.context,focusPassage:{text:check.quote.context}});
      if(launch){useAppStore.getState().openWindow('reader','Article Reader',launch,{width:1100,height:820});return;}
    }
    onOpenCitation(citation);
  };
  if (state.kind !== 'done') return <section className="research-figure-check research-citation-check" aria-label="Citation checks">
    <button type="button" className="research-figure-start" disabled={state.kind === 'checking'} onClick={() => check(state.kind === 'failed')}>
      {state.kind === 'checking' ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Link2 size={13} aria-hidden="true" />}
      {state.kind === 'checking' ? 'Checking the citations…' : state.kind === 'failed' ? `${state.message} Check again` : `Check ${cited.length === 1 ? 'the citation' : `the ${cited.length} citations`}: links and quotes`}
    </button>
  </section>;
  const { summary, checks, checkedAt } = state.result;
  const problems = checks.filter(item => item.link.verdict === 'broken' || item.quote.verdict === 'not-found');
  const opened = checks.filter(item => item.link.verdict === 'ok' || item.link.verdict === 'redirected').length;
  // Under the list of sources their number is said already.
  const line = [onFindings ? '' : `${summary.checked} cited ${summary.checked === 1 ? 'source' : 'sources'}`,
    onFindings && opened === summary.checked ? opened === 1 ? 'The link opens' : 'All links open' : `${opened} links open`,
    summary.unanswered ? `${summary.unanswered} ${summary.unanswered === 1 ? 'site does' : 'sites do'} not answer checks${summary.held ? ` (${summary.held === summary.unanswered ? summary.held === 1 ? 'the app keeps that article' : 'the app keeps those articles' : `the app keeps ${summary.held} of them`})` : ''}` : '',
    summary.broken ? `${summary.broken} broken` : '', summary.exact ? `${summary.exact} quotes found in the source` : '',
    summary.notFound ? `${summary.notFound} quotes not found` : ''].filter(Boolean).join(' · ');
  // A link that opens, with nothing quoted from it, needs no row of its own next to the list of sources.
  const told = onFindings ? checks.filter(item => item.quote.verdict === 'exact' || item.quote.verdict === 'not-found' || item.link.verdict !== 'ok' && item.link.verdict !== 'redirected') : checks;
  const again = <button type="button" className="research-text-button" onClick={() => check(true)}>Check again</button>;
  const rows = <ul>{told.map(item => {
      const citation = byKey.get(item.key);
      if (!citation) return null;
      const bad = item.link.verdict === 'broken' || item.quote.verdict === 'not-found';
      return <li key={item.key} data-result={bad ? 'missing' : item.quote.verdict === 'exact' || item.link.verdict === 'ok' || item.link.verdict === 'redirected' || item.held ? 'found' : 'unreadable'}>
        {bad ? <AlertTriangle size={14} aria-hidden="true" /> : unclear(item) ? <CircleHelp size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
        <div><strong>{wholeWebTitle(citation.title)}</strong>{citation.author ? <span> · {citation.author}</span> : null}
          <p>{citationCheckText(item)}{item.quote.verdict === 'exact' && item.quote.context ? <> “{item.quote.context}”</> : null}</p></div>
        <span className="research-citation-actions">
          <button type="button" className="research-figure-open" onClick={() => openAt(item, citation)}>{item.quote.verdict === 'exact' ? 'Open at the quote' : 'Open the source'}</button>
          {citation.url && !citation.newsReference && item.quote.verdict === 'exact' && item.quote.context && <a className="research-figure-open" href={textFragmentUrl(citation.url, item.quote.context)} target="_blank" rel="noopener noreferrer nofollow">Publisher page at the quote</a>}
        </span>
      </li>;
    })}</ul>;
  if (onFindings) return <section className="research-figure-check research-citation-check" aria-label="Citation checks">
    {told.length > 0 && rows}
    <small>{line}. {again}</small>
  </section>;
  // One line; which source, and what was found in it, opens from the line. It only takes a warning's colour for a real fault.
  return <section className="research-figure-check research-citation-check" aria-label="Citation checks" data-problems={problems.length || undefined}>
    <details><summary>{problems.length ? <AlertTriangle size={14} strokeWidth={1.7} aria-hidden="true" /> : <CheckCircle2 size={14} strokeWidth={1.7} aria-hidden="true" />}<span>{line}</span><ChevronDown size={14} aria-hidden="true" /></summary>
    {rows}
    <small>Links checked {new Date(checkedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}; a quote is looked up word for word in the text the app keeps for the source, without a model. A quote found shows the source says it, not that it is true. {again}</small></details>
  </section>;
}
