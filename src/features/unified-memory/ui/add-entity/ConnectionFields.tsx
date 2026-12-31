import { useState } from 'react';
import { ArrowRight, ArrowLeftRight, ArrowUpRight, ChevronDown, X } from 'lucide-react';
import { directedEditorLink, editorConnectionLimit, editorLinks, editorRef, editorRelationLabel, type EditorConnection, type EditorLink, type EditorMatch } from '../../../../shared/entityEditing';
import { useOpenEditorItem } from '../../runtime/entityEditor';
import { MatchDescription, RecordLookup } from './EditorFields';

export type ConnectionDraft=Omit<EditorConnection,'to'|'direction'>&{key:string;to:EditorMatch;direction:'outgoing'|'incoming'};
export function newConnection(to:EditorMatch,kind:EditorLink='related_to'):ConnectionDraft{
  return {key:crypto.randomUUID(),to,kind,direction:'outgoing',from:'',until:''};
}
export function connectionInput({to,kind,direction,from,until}:ConnectionDraft):EditorConnection{
  return {to:editorRef(to),kind,...(directedEditorLink(kind)?{direction}:{}),from,until};
}

function ConnectionPreview({subject,link}:{subject:string;link:ConnectionDraft}){
  const incoming=directedEditorLink(link.kind)&&link.direction==='incoming';
  const Arrow=link.kind==='related_to'?ArrowLeftRight:ArrowRight;
  return <div className="ee-connection-preview">
    <strong>{incoming?link.to.name:subject}</strong><span><Arrow size={14} aria-hidden="true"/>{editorRelationLabel[link.kind]}</span><strong>{incoming?subject:link.to.name}</strong>
  </div>;
}

export default function ConnectionFields({record,subject,connections,update,issue}:{record?:EditorMatch;subject:string;
  connections:ConnectionDraft[];update:(links:ConnectionDraft[])=>void;issue?:string}){
  const [expanded,expand]=useState(connections.at(-1)?.key);
  const openEditorItem=useOpenEditorItem(record?.id);
  const active=connections.find(link=>link.key===expanded);
  const rest=connections.filter(link=>link.key!==expanded);
  const change=(key:string,patch:Partial<ConnectionDraft>)=>update(connections.map(link=>link.key===key?{...link,...patch}:link));
  const remove=(key:string)=>{
    const remaining=connections.filter(link=>link.key!==key);
    update(remaining);
    if(expanded===key)expand(remaining.at(-1)?.key);
  };
  function pick(hit:EditorMatch){
    if(connections.length>=editorConnectionLimit)return;
    const draft=newConnection(hit);
    update([...connections,draft]);expand(draft.key);
  }
  return <section className="ee-connection-fields" aria-label="New connections">
    <div className="ee-between">
      <div className="ee-connection-heading"><strong>{record?'Add connections':'Connections'}{connections.length?` · ${connections.length} to save`:''}</strong>
        {record&&<small>{subject}</small>}</div>
      {record&&<button className="ee-text-link" type="button" onClick={()=>openEditorItem('files',record)}>View saved connections<ArrowUpRight size={14}/></button>}
    </div>
    {connections.length<editorConnectionLimit?<RecordLookup title="Connect to another record" id={record?.id} onPick={pick}/>
      :<p className="ee-hint">You can save up to {editorConnectionLimit} connections at once.</p>}
    {active&&<div className="ee-connection-card" aria-label={'Connection to '+active.to.name}>
      <div className="ee-connection-head">
        <button type="button" title="Inspect in Unified Files" onClick={()=>openEditorItem('files',active.to)}><MatchDescription match={active.to}/><ArrowUpRight size={15}/></button>
        <button className="ee-icon" type="button" aria-label={'Remove connection to '+active.to.name} onClick={()=>remove(active.key)}><X size={16}/></button>
      </div>
      <div className="ee-pair">
        <label className="add-entity-field"><span>Relationship</span><span className="ee-select"><select aria-label="Relationship" value={active.kind} onChange={event=>change(active.key,{kind:event.target.value as EditorLink,direction:'outgoing'})}>
          <optgroup label="Hierarchy"><option value="child">{editorRelationLabel.child}</option><option value="parent">{editorRelationLabel.parent}</option></optgroup>
          <optgroup label="Other connections">{editorLinks.filter(kind=>kind!=='child'&&kind!=='parent').map(kind=><option key={kind} value={kind}>{editorRelationLabel[kind]}</option>)}</optgroup>
        </select></span></label>
        {directedEditorLink(active.kind)&&<label className="add-entity-field"><span>Direction</span><span className="ee-select"><select aria-label="Direction" value={active.direction} onChange={event=>change(active.key,{direction:event.target.value as ConnectionDraft['direction']})}>
          <option value="outgoing">From this record</option><option value="incoming">To this record</option>
        </select></span></label>}
        <label className="add-entity-field"><span>From</span><span className="ge-field"><input maxLength={10} placeholder="Optional date" value={active.from} onChange={event=>change(active.key,{from:event.target.value})}/></span></label>
        <label className="add-entity-field"><span>Until</span><span className="ge-field"><input maxLength={10} placeholder="Optional date" value={active.until} onChange={event=>change(active.key,{until:event.target.value})}/></span></label>
      </div>
      <ConnectionPreview subject={subject} link={active}/>
      <p className="ee-hint">{active.kind==='parent'||active.kind==='child'?'Your own grouping in Memory.':'Draft relationship, pending review.'} Dates can be a year, month or day. The end date is excluded.</p>
    </div>}
    {rest.length>0&&<div className="ee-connection-queue" aria-label="Other new connections">{rest.map(link=><div className="ee-match ee-connection-summary" key={link.key}>
      <button type="button" aria-label={'Edit connection to '+link.to.name+' · '+editorRelationLabel[link.kind]} onClick={()=>expand(link.key)}><ConnectionPreview subject={subject} link={link}/><ChevronDown size={15}/></button>
      <button type="button" className="ee-icon" aria-label={'Remove '+editorRelationLabel[link.kind].toLowerCase()+' connection to '+link.to.name} onClick={()=>remove(link.key)}><X size={15}/></button>
    </div>)}</div>}
    {issue&&<p className="ee-connection-issue" role="alert">{issue}</p>}
  </section>;
}
