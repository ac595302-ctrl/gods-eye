import {useEffect,useMemo,useState} from 'react';
import {ArrowUpRight,Camera,Clock3,Copy,EyeOff,PencilLine,Search,Sparkles} from 'lucide-react';
import type {LensFileField,LensFileFinding,LensPicture} from '../contracts/lens';
import {pictureUrl,previewUrl} from './lensClient';
import FollowUps from './FollowUps';
import {fileLeads} from './recordLeads';
import {useLens} from './lensSession';

import {openRecord} from './lensActions';
function SavedLookups(){
 const items=useLens(state=>state.followUps);
 return items.length?<section><h3>Saved lookups</h3>{items.map(item=><div key={item.tool+item.subject}>
  <strong>{item.title}</strong><p>{item.answer}</p>
  {item.recordId&&<button className="ge-btn ge-btn-small" onClick={()=>openRecord(item.recordId!)}>Open record</button>}
 </div>)}</section>:null;
}
const size=(bytes:number)=>bytes<1024*1024?`${Math.round(bytes/1024).toLocaleString('en-US')} KB`:`${(bytes/1024/1024).toFixed(1)} MB`;
/** Error level: the picture is compressed again and the difference is shown, brightened. */
async function errorLevel(url:string):Promise<string>{
 const bitmap=await createImageBitmap(await (await fetch(url,{credentials:'same-origin'})).blob()),scale=Math.min(1,1400/Math.max(bitmap.width,bitmap.height)),width=Math.round(bitmap.width*scale),height=Math.round(bitmap.height*scale);
 const canvas=new OffscreenCanvas(width,height),context=canvas.getContext('2d',{willReadFrequently:true})!;
 context.drawImage(bitmap,0,0,width,height);bitmap.close();
 const before=context.getImageData(0,0,width,height),again=await createImageBitmap(await canvas.convertToBlob({type:'image/jpeg',quality:.9}));
 context.drawImage(again,0,0);again.close();
 const after=context.getImageData(0,0,width,height);
 for(let index=0;index<before.data.length;index+=4)for(let channel=0;channel<3;channel++)after.data[index+channel]=Math.min(255,Math.abs(before.data[index+channel]-after.data[index+channel])*18);
 context.putImageData(after,0,0);
 return URL.createObjectURL(await canvas.convertToBlob({type:'image/jpeg',quality:.86}));
}
const KIND:Record<LensFileFinding['kind'],typeof Camera>={made:Sparkles,edited:PencilLine,time:Clock3,origin:Camera,hidden:EyeOff};
/** In the order that a person asks: when, with what, where, then the words, the editor and the bytes. */
const GROUPS=['File','Camera','Position','Caption','Editor','Text in the file','Compression'];
const OPEN=new Set(['File','Camera','Position','Caption']);
function fileFields(picture:LensPicture):LensFileField[]{
 const data=picture.metadata,own:LensFileField[]=[['Name',picture.name],['Format',`${picture.mimeType.replace('image/','').toUpperCase()}, ${size(picture.bytes)}${data.frames&&data.frames>1?`, ${data.frames} frames`:''}`],...(picture.width?[['Size',`${(data.width||picture.width).toLocaleString('en-US')} × ${(data.height||picture.height).toLocaleString('en-US')} pixels, ${(picture.width*picture.height/1e6).toFixed(1)} megapixels`]]:[])].map(([name,value])=>({group:'File',name,value}));
 const read=picture.file?.fields||[];
 // Without the full reading (it is still running), the system's own few details.
 const short=read.some(field=>field.group==='Camera')?[]:([['Taken',data.taken],['Camera maker',data.make],['Camera',data.model],['Lens',data.lens],['Software',data.software]] as Array<[string,string|undefined]>).flatMap(([name,value])=>value?[{group:'Camera',name,value}]:[]);
 return [...own,...short,...read];
}
/** What the file says about itself, and what does not add up. A file can be edited, so nothing here is proof. */
export default function FilePanel(){
 const picture=useLens(state=>state.picture)!,looking=useLens(state=>state.looking),[level,setLevel]=useState<{state:'idle'|'running'|'failed';url?:string}>({state:'idle'}),[copied,setCopied]=useState(''),[wanted,setWanted]=useState('');
 useEffect(()=>setLevel({state:'idle'}),[picture.imageId]);
 useEffect(()=>()=>{if(level.url)URL.revokeObjectURL(level.url);},[level.url]);
 const fields=useMemo(()=>fileFields(picture),[picture]),leads=useMemo(()=>fileLeads(picture),[picture]),findings=picture.file?.findings||[],history=picture.file?.history||[],preview=picture.file?.preview,find=wanted.trim().toLowerCase();
 const copy=async(name:string,value:string)=>{try{await navigator.clipboard.writeText(value);setCopied(name);}catch{setCopied('failed');}};
 const words=(name:string,idle:string)=>copied===name?'Copied':copied==='failed'?'Could not copy':idle;
 return <div className="lens-file">
  {findings.length>0?<section><h3>What stands out</h3><ul className="lens-findings">{findings.map((item,index)=>{const Icon=KIND[item.kind];return <li key={index}><Icon size={17} strokeWidth={1.6} aria-hidden="true"/><div><strong>{item.title}</strong>{item.detail&&<p>{item.detail}</p>}</div></li>;})}</ul></section>
   :looking?<p className="lens-note" role="status">Reading the file</p>:null}
  {preview&&<section><h3>The small preview in the file</h3><div className="lens-previews"><figure><img src={previewUrl(picture.imageId)} alt="The preview that the file carries"/><figcaption>Inside the file, {preview.width} × {preview.height}</figcaption></figure><figure><img src={pictureUrl(picture.imageId)} alt="The picture as it is now"/><figcaption>The picture now</figcaption></figure></div><p className="lens-note">A camera writes it when the picture is taken, and some editors leave it as it was. If the two differ, the picture was changed later.</p></section>}
  <section><div className="lens-fields-head"><h3>All details</h3>{fields.length>14&&<label className="lens-find"><Search size={14} aria-hidden="true"/><input aria-label="Find a detail" value={wanted} onChange={event=>setWanted(event.target.value)} placeholder={`Find in ${fields.length}`}/></label>}{!picture.localOnly&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>void copy('fields',GROUPS.flatMap(group=>{const rows=fields.filter(field=>field.group===group);return rows.length?[group,...rows.map(field=>`${field.name}: ${field.value}`),'']:[];}).join('\n').trim())}><Copy/>{words('fields','Copy all')}</button>}</div>
   {GROUPS.map(group=>{const rows=fields.filter(field=>field.group===group&&(!find||`${field.name} ${field.value}`.toLowerCase().includes(find)));return rows.length?<details key={`${group}:${Boolean(find)}`} className="lens-fields" open={Boolean(find)||OPEN.has(group)}><summary>{group}<span>{rows.length}</span></summary><dl className="lens-facts">{rows.map((field,index)=><div key={index}><dt>{field.name}</dt><dd>{field.value}</dd></div>)}</dl></details>:null;})}
   {find&&!fields.some(field=>`${field.name} ${field.value}`.toLowerCase().includes(find))&&<p className="lens-note">No detail has “{wanted.trim()}”.</p>}
  </section>
  {history.length>1&&<section><h3>What was done to it</h3><ol className="lens-history">{history.map((item,index)=><li key={index}><b>{item.action.charAt(0).toUpperCase()+item.action.slice(1)}</b><small>{[item.when,item.software].filter(Boolean).join(' · ')}</small></li>)}</ol></section>}
  {!picture.localOnly&&picture.sourceUrl&&<p className="lens-note">Opened from <a href={picture.sourceUrl} target="_blank" rel="noopener noreferrer">{(()=>{try{return new URL(picture.sourceUrl).hostname;}catch{return picture.sourceUrl;}})()} <ArrowUpRight size={12}/></a></p>}
  {!picture.localOnly?<FollowUps leads={leads} title="Where it came from"/>:<SavedLookups/>}
  <section><h3>Fingerprints</h3><dl className="lens-facts lens-hash"><div><dt>SHA-256</dt><dd>{picture.sha256}</dd></div>{picture.hash&&<div><dt>Likeness code</dt><dd>{picture.hash}</dd></div>}</dl>
   {!picture.localOnly&&<div className="lens-actions"><button type="button" className="ge-btn ge-btn-small" onClick={()=>void copy('hash',picture.sha256)}><Copy/>{words('hash','Copy SHA-256')}</button></div>}</section>
  <section><h3>Compression check</h3><p className="lens-note">Shows where the picture changes most when it is compressed again. Parts from another file can stand out, and sharp edges always do. It can raise a question, never settle one.</p>
   {level.url?<img className="lens-level" src={level.url} alt="Compression difference of the picture, brightened"/>:<div className="lens-actions"><button type="button" className="ge-btn ge-btn-small" disabled={level.state==='running'} onClick={()=>{setLevel({state:'running'});void errorLevel(pictureUrl(picture.imageId)).then(url=>setLevel({state:'idle',url}),()=>setLevel({state:'failed'}));}}>{level.state==='running'?'Measuring':'Show the difference'}</button></div>}
   {level.state==='failed'&&<p className="lens-error" role="alert">The difference could not be measured for this picture.</p>}</section>
 </div>;
}
