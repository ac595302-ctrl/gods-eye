import {useEffect,useState} from 'react';
import type {EvidenceNavigation} from '../../../shared/evidenceNavigation';
import {resolveNewsReferences} from '../../../shared/newsHandoff';

/** A transient passage is re-resolved, not treated as fresh access authority. */
export default function EvidencePassage({value}:{value:EvidenceNavigation}){
 const passage=value.passage,[text,setText]=useState(''),[error,setError]=useState('');
 useEffect(()=>{
  if(!passage)return;
  let owner:AbortController|null=null;
  const check=()=>{owner?.abort();const next=new AbortController();owner=next;setText('');setError('');
   resolveNewsReferences([{articleId:passage.articleId,revisionId:passage.revisionId}],'article-reader',next.signal,{articleId:passage.articleId,revisionId:passage.revisionId,text:passage.text}).then(items=>{const resolved=items[0]?.passage;if(!next.signal.aborted){if(resolved?.namespace===passage.namespace)setText(resolved.text);else setError('The source snapshot changed. Reopen it to select the passage again.');}}).catch(reason=>{if(!next.signal.aborted)setError(reason.message);});
  };
  check();window.addEventListener('world-memory:invalidated',check);window.addEventListener('focus',check);
  return()=>{owner?.abort();window.removeEventListener('world-memory:invalidated',check);window.removeEventListener('focus',check);};
 },[passage?.articleId,passage?.revisionId,passage?.namespace,passage?.text]);
 if(!passage)return null;
 return <details className="evidence-selected-passage"><summary>Selected passage · retained source</summary>{text?<><blockquote>{text}</blockquote><small>Source revision {passage.revisionId} · characters {passage.start}–{passage.end}</small></>:<p role={error?'alert':'status'}>{error||'Checking the saved source…'}</p>}</details>;
}
