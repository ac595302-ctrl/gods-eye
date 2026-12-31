import React,{useEffect,useRef,useState} from 'react';
import { BadgeCheck, Check, ImagePlus, Plus, Search, Trash2 } from 'lucide-react';
import {marks,RecordIcon,toneColors} from './RecordIcon';
import { editorIcons, editorTones,editorRef, type EditorMatch,type EditorPersonal,type EditorType } from '../../../../shared/entityEditing';
import {findEditorRecords,useOpenEditorItem} from '../../runtime/entityEditor';

import { useEditorChecks } from './useEditorChecks';

type PersonalProps={value:EditorPersonal;onChange:(next:EditorPersonal)=>void};
export function Appearance({value,onChange,photo,onPhoto}:{photo?:string|null;onPhoto:(url:string|null)=>void}&PersonalProps){
  const [issue,setIssue]=useState('');
  const upload=useRef(0);
  useEffect(()=>()=>{upload.current++;},[]);
  async function choose(file?:File){
    if(!file)return;
    const request=++upload.current;
    setIssue('');
    try{
      if(file.size>524288||!['image/png','image/webp','image/jpeg'].includes(file.type))throw Error('Choose a JPEG, PNG or WebP image up to 512 KiB.');
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(upload.current!==request)return;
      let data='';
      for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.subarray(i,i+8192));
      onPhoto('data:'+file.type+';base64,'+btoa(data));
    }catch(error){if(upload.current===request)setIssue(error instanceof Error?error.message:'Could not read the picture.');}
  }
  return <div className="ee-columns">
    <section className="ee-photo">
      <RecordIcon icon={value.icon} tone={value.tone} photo={photo}/>
      <div><label className="ge-btn ge-btn-small"><ImagePlus size={15}/>{photo?'Replace photo':'Choose photo'}
        <input type="file" className="sr-only" accept="image/png,image/webp,image/jpeg" onChange={e=>{void choose(e.target.files?.[0]);e.target.value='';}}/></label>
        {photo?<button className="ge-btn ge-btn-small" onClick={()=>onPhoto(null)}>Remove</button>:null}
        <small>Local portrait · JPEG, PNG or WebP · 512 KiB</small>
      </div>
    </section>
    {issue&&<p role="alert">{issue}</p>}
    <fieldset><legend>Icon{photo?' when the photo is hidden':''}</legend>
      <div className="ee-choices ee-icons">{editorIcons.map(icon=>{const Mark=marks[icon];return <button key={icon} title={icon} aria-label={'Icon · '+icon}
        aria-pressed={icon===value.icon} onClick={()=>onChange({...value,icon})}><Mark size={19} strokeWidth={1.6}/></button>;})}</div>
    </fieldset>
    <fieldset><legend>Color</legend><div className="ee-choices">{editorTones.map(color=><button key={color} title={color}
      aria-pressed={color===value.tone} aria-label={'Color · '+color} onClick={()=>onChange({...value,tone:color})}>
      <span className="ee-swatch" style={{background:toneColors[color]}}>{color===value.tone?<Check size={15}/>:null}</span></button>)}</div>
    </fieldset>
  </div>;
}

export function MetaFields({value,onChange}:PersonalProps){
  const {notes,attributes}=value;
  function set(index:number,patch:Partial<typeof attributes[number]>){
    onChange({...value,attributes:attributes.map((a,i)=>i===index?{...a,...patch}:a)});
  }
  return <div className="ee-columns">
    <label className="add-entity-field"><span>Private notes</span><span className="ge-field">
      <textarea rows={3} value={notes} maxLength={12000} placeholder="Keep a working note for this record" onChange={e=>onChange({...value,notes:e.target.value})}/>
    </span></label>
    <div className="ee-between"><strong>Properties</strong>
      <button className="ge-btn ge-btn-small" disabled={attributes.length>=32} onClick={()=>onChange({...value,attributes:[...attributes,{name:'',value:'',kind:'text',unit:''}]})}>
        <Plus/>Add property</button></div>
    {attributes.map((field,index)=><div className="ee-property" key={index}>
      <input aria-label={'Property '+(index+1)} value={field.name} placeholder="Property" maxLength={72} onChange={e=>set(index,{name:e.target.value})}/>
      <select aria-label={'Format '+(index+1)} value={field.kind} onChange={e=>set(index,{kind:e.target.value as typeof field.kind,unit:'',value:e.target.value==='boolean'?'true':''})}>
        <option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="boolean">True or false</option>
      </select>
      {field.kind==='boolean'?<select aria-label={'Value '+(index+1)} value={field.value} onChange={e=>set(index,{value:e.target.value})}>
        <option value="true">True</option><option value="false">False</option></select>
        :<input aria-label={'Value '+(index+1)} maxLength={500} value={field.value} placeholder={field.kind==='date'?'YYYY-MM-DD':'Value'} onChange={e=>set(index,{value:e.target.value})}/>}
      {field.kind==='number'&&<input aria-label={'Units '+(index+1)} maxLength={32} value={field.unit} placeholder="Units" onChange={e=>set(index,{unit:e.target.value})}/>}
      <button className="ee-icon" aria-label={'Remove property '+(index+1)} onClick={()=>onChange({...value,attributes:attributes.filter((_,i)=>i!==index)})}><Trash2 size={15}/></button>
    </div>)}
    <p className="ee-hint">Notes and properties stay in your local editor. A record’s original source stays intact.</p>
  </div>;
}

export function MatchDescription({match}:{match:EditorMatch}){
  return <span className="ee-match-detail"><strong>{match.name}{match.review==='verified'&&<BadgeCheck size={14} aria-label="Verified"/>}</strong>
    <small>{match.type.replaceAll('_',' ')} · {match.owned?'Your entry':'Memory'} · {new Date(match.updatedAt).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})} · {match.id.slice(-7)}</small></span>;
}

export function RecordLookup({id,onPick,title,exclude=[]}:{id?:string;title:string;onPick:(hit:EditorMatch)=>void;exclude?:string[]}){
  const [value,setValue]=useState(''),[busy,setBusy]=useState(false),[issue,setIssue]=useState(''),[hits,setHits]=useState<EditorMatch[]>([]);
  useEditorChecks(hits,invalid=>setHits(rows=>rows.filter(row=>!invalid.has(row.stamp))));
  const controller=useRef<AbortController|null>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const completed=useRef('');
  useEffect(()=>()=>{controller.current?.abort();clearTimeout(timer.current);},[]);
  const openEditorItem=useOpenEditorItem(id);
  function clear(){clearTimeout(timer.current);controller.current?.abort();completed.current='';setHits([]);setIssue('');setBusy(false);}
  async function find(query:string,force=false){
    const term=query.trim();
    clearTimeout(timer.current);
    if(!term||!force&&completed.current===term)return;
    clear();
    const abort=new AbortController();controller.current=abort;setBusy(true);
    try{
      const result=await findEditorRecords(term,{except:id,search:true},abort.signal);
      if(!abort.signal.aborted){completed.current=term;setHits(result);if(!result.length)setIssue('No matching records available. Try another name or alias.');}
    }catch(e){if(!abort.signal.aborted)setIssue(e instanceof Error?e.message:'Search failed.');}
    finally{if(!abort.signal.aborted)setBusy(false);}
  }
  const available=hits.filter(hit=>!exclude.includes(hit.id));
  return <div className="ee-lookup"><div className="add-entity-field"><span>{title}</span>
    <span className="ge-field"><Search size={16}/><input type="search" aria-label={title} maxLength={220} value={value} placeholder="Search Memory by name or alias"
      onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(!busy)void find(value,true);}}} onChange={event=>{
        const next=event.target.value;clear();setValue(next);
        if(next.trim().length>=2)timer.current=setTimeout(()=>void find(next),280);
      }}/>
      <button className="ee-find" aria-label={'Find · '+title} onClick={()=>void find(value,true)} disabled={busy||!value.trim()}>{busy?'Searching…':'Find'}</button></span></div>
    {issue&&<small role="status">{issue}</small>}
    {!issue&&hits.length>0&&!available.length&&<small role="status">These records are already linked.</small>}
    {available.map(hit=><div key={hit.id} className="ee-match">
      <button onClick={()=>{onPick(hit);setValue('');clear();}}><MatchDescription match={hit}/><Plus size={16}/></button>
      <button className="ge-btn ge-btn-small" onClick={()=>openEditorItem('files',hit)}>Inspect</button>
    </div>)}
  </div>;
}
export function useNameSuggestions(name:string,type:EditorType,except?:EditorRecordLike){
  const word=name.trim();
  const skip=!word||except?.name===word;
  const key=JSON.stringify([word,type,except?.id]);
  const [check,setCheck]=useState({key:'',matches:[] as EditorMatch[],error:''});
  const [tick,retry]=useState(0);
  useEditorChecks(!skip&&check.key===key?check.matches:[],()=>{
    setCheck({key:'',matches:[],error:''});retry(n=>n+1);
  });
  useEffect(()=>{
    if(skip)return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      void findEditorRecords(word,{type,except:except?.id},controller.signal).then(matches=>{
        if(!controller.signal.aborted)setCheck({key,matches,error:''});
      },error=>{if(!controller.signal.aborted)setCheck({key,matches:[],error:error.message||'Could not check this name.'});});
    },260);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[key,word,type,skip,tick,except?.id]);
  return {checking:!skip&&check.key!==key,matches:!skip&&check.key===key?check.matches:[],
    error:!skip&&check.key===key?check.error:'',retry:()=>{setCheck({key:'',matches:[],error:''});retry(n=>n+1);}};
}
type EditorRecordLike=Pick<EditorMatch,'id'|'name'>;
