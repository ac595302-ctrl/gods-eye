import React,{useEffect,useState} from 'react';
import {describeArticleRevisions,type ArticleRevisionRow} from '../../../shared/articleRevisions';
import './readerRevisionNotice.css';

/** Says when a retained report has more than one version, and what differs. Reads only. */
export default function ReaderRevisionNotice({articleId}:{articleId?:string}){
 const [rows,setRows]=useState<ArticleRevisionRow[]>([]);
 useEffect(()=>{
  setRows([]);
  if(!articleId)return;
  const owner=new AbortController();
  void fetch('/api/news/canonical/articles/'+encodeURIComponent(articleId)+'/revisions',{credentials:'same-origin',signal:owner.signal}).then(response=>response.ok?response.json():{revisions:[]}).then(value=>{if(!owner.signal.aborted&&Array.isArray(value.revisions))setRows(value.revisions);}).catch(()=>undefined);
  return()=>owner.abort();
 },[articleId]);
 if(rows.length<2)return null;
 const versions=describeArticleRevisions(rows);
 return <details className="reader-revision-notice" data-testid="reader-revision-notice">
  <summary>Changed since it was first saved · {rows.length} versions</summary>
  <ol>{[...versions].reverse().map(version=><li key={version.id}><time>{new Date(version.retainedAt).toLocaleString()}</time><span>{version.changes.join(' · ')}</span></li>)}</ol>
  <p>These are differences between the saved texts. The way a page is read can change too, so this does not prove a correction.</p>
 </details>;
}
