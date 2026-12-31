import {useMemo,useState} from 'react';
import {Copy,Search} from 'lucide-react';
import FollowUps from './FollowUps';
import {pictureLeads} from './recordLeads';
import {addRegion,searchReferences,useLens} from './lensSession';

/** A line worth reading: a word of three letters, or two characters of a script that does not use spaces. */
const clear=(line:{text:string;confidence:number})=>line.confidence>=.3&&(/\p{L}{3,}/u.test(line.text.normalize('NFC'))||/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]{2,}/u.test(line.text)||/\d{3,}/.test(line.text));
/** Words in the picture: read on this Mac, with the model's translation when there is one. */
export default function TextPanel({onTab}:{onTab(tab:'matches'):void}){
 const text=useLens(state=>state.text),picture=useLens(state=>state.picture)!,reading=useLens(state=>state.lookUp.reading),[copied,setCopied]=useState(''),[unclear,setUnclear]=useState(false);
 const readable=(text||[]).filter(line=>clear(line)),rest=(text||[]).filter(line=>!clear(line)),shown=unclear?text||[]:readable.length?readable:text||[];
 const meaning=new Map((reading?.text||[]).filter(item=>item.meaning).map(item=>[item.text.toLowerCase(),item]));
 const translated=(reading?.text||[]).filter(item=>item.meaning&&item.meaning!==item.text);
 const leads=useMemo(()=>pictureLeads(picture,text,reading),[picture,text,reading]);
 if(text===null&&picture.reader)return <p className="lens-empty ge-late" role="status">Reading the words in the picture…</p>;
 return <div className="lens-text">
  {!text?.length&&!translated.length&&<p className="lens-empty">No readable words were found in this picture.</p>}
  {(text?.length||0)>0&&<><div className="lens-actions"><button type="button" className="ge-btn ge-btn-small" onClick={()=>void navigator.clipboard.writeText(shown.map(line=>line.text).join('\n')).then(()=>setCopied('done'),()=>setCopied('failed'))}><Copy/>{copied==='done'?'Copied':copied==='failed'?'Could not copy':'Copy all'}</button></div>
  <ol className="lens-lines">{shown.map((line,index)=><li key={index}><button type="button" onClick={()=>addRegion(line.box,line.text.slice(0,40))} title="Show where this is">{line.text}</button>{meaning.get(line.text.toLowerCase())&&<span>{meaning.get(line.text.toLowerCase())!.meaning}</span>}<button type="button" className="lens-icon" aria-label={`Find pictures for ${line.text}`} title="Find pictures" onClick={()=>{void searchReferences(line.text);onTab('matches');}}><Search size={13}/></button></li>)}</ol>{readable.length>0&&rest.length>0&&<button type="button" className="lens-more" aria-expanded={unclear} onClick={()=>setUnclear(value=>!value)}>{unclear?'Hide':'Show'} {rest.length} unclear {rest.length===1?'fragment':'fragments'}</button>}</>}
  {translated.length>0&&<section><h3>Meaning, from the model</h3><dl className="lens-facts">{translated.map((item,index)=><div key={index}><dt>{item.text}{item.language?` · ${item.language}`:''}</dt><dd>{item.meaning}</dd></div>)}</dl></section>}
  {(text||[]).some(line=>line.confidence<.5)&&<p className="lens-note">Some lines were hard to read and may be wrong.</p>}
  {picture.codes.length>0&&<section><h3>Codes in the picture</h3><ul className="lens-list">{picture.codes.map(code=><li key={code.value}>{code.value}</li>)}</ul><p className="lens-note">Check an address before you open it.</p></section>}
  <FollowUps leads={leads} title="Look up what it names" field/>
 </div>;
}
