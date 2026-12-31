import React,{useLayoutEffect,useRef,useState} from 'react';
import {ArrowUpRight, ChevronDown, CircleUserRound, Link2, ListPlus, Network, Palette, ShieldCheck, X} from 'lucide-react';
import {editorDefaultIcon,editorLabel,editorRef,editorRelationLabel,editorTypes,emptyEditorPersonal,
  validEntityDate,editorPersonalSchema,editorConnectionsSchema,type EditorMatch,type EditorRecord,type EditorType,type EditorSave} from '../../../../shared/entityEditing';
import {RecordIcon} from './RecordIcon';
import {useOpenEditorItem} from '../../runtime/entityEditor';
import {Appearance,MatchDescription,MetaFields,RecordLookup,useNameSuggestions} from './EditorFields';
import ConnectionFields,{connectionInput,newConnection,type ConnectionDraft} from './ConnectionFields';

interface Props{
  record?:EditorRecord;parent?:EditorMatch;description:string;describe:(v:string)=>void;attach:React.ReactNode;
  section?:'Links';busy:boolean;readOnly:boolean;save:(action:EditorSave)=>void;message:(text:string)=>void;clear:()=>void;
  onExisting:(hit:EditorMatch)=>void;undo:(changeId:string)=>void;
}
import {useEditorChecks} from './useEditorChecks';

const sections=[['Record',CircleUserRound],['Details',ListPlus],['Appearance',Palette],['Links',Network]] as const;

export default function EntityEditor({record,parent,section,description,describe,attach,busy,save,message,clear,onExisting,undo,readOnly}:Props){
  const annotation=!!record&&!record.owned;
  const openEditorItem=useOpenEditorItem(record?.id||parent?.id);
  const [tab,show]=useState<typeof sections[number][0]>(section||'Record');
  const body=useRef<HTMLDivElement>(null);
  const [below,more]=useState(false);
  useLayoutEffect(()=>{
    const node=body.current;
    if(!node)return;
    const measure=()=>more(node.scrollTop+node.clientHeight<node.scrollHeight-2);
    const observer=new ResizeObserver(measure);
    observer.observe(node);
    for(const part of node.children)observer.observe(part);
    node.addEventListener('scroll',measure,{passive:true});
    measure();
    return ()=>{observer.disconnect();node.removeEventListener('scroll',measure);};
  },[tab,record?.stalePersonal,record?.blockedEvidence]);
  const [name,setName]=useState(record?.name||'');
  const [type,setType]=useState<EditorType>(record?.basics?.type||'person');
  const [when,setWhen]=useState(record?.basics?.eventTime||'');
  const [personal,setPersonal]=useState(record?.personal||emptyEditorPersonal(type));
  const [photo,setPhoto]=useState<string|null|undefined>();
  const [evidence,setEvidence]=useState<EditorMatch[]>(record?.evidence||[]);
  const [connections,setConnections]=useState<ConnectionDraft[]>(()=>parent?[newConnection(parent,'child')]:[]);
  useEditorChecks([...evidence,...connections.map(link=>link.to)],invalid=>{
    if(busy)return;
    setEvidence(list=>list.filter(hit=>!invalid.has(hit.stamp)));
    setConnections(list=>list.filter(link=>!invalid.has(link.to.stamp)));
    message('A connection or source could no longer be verified. It was removed from this draft. Recheck Links before saving.');
  });
  const checkedConnections=editorConnectionsSchema.safeParse(connections.map(connectionInput));
  const [separate,confirm]=useState('');
  const [replace,allowReplace]=useState(false);
  const [opening,setOpening]=useState<EditorMatch>();
  const {matches,checking,error,retry}=useNameSuggestions(name,type,record);
  const matchKey=JSON.stringify([name.trim(),type,matches.map(m=>m.stamp)]);
  const portrait=photo===undefined?record?.photo:photo;
  const branch=connections.length===1&&['child','parent'].includes(connections[0].kind)?connections[0]:undefined;
  const invalid=type==='event'&&!validEntityDate(when);
  const needsConfirmation=matches.length>0&&separate!==matchKey;
  const pending=busy||readOnly||!!error||checking||invalid||!name.trim()||needsConfirmation||!!record?.stalePersonal&&!replace;
  const edit=(settings:typeof personal)=>{clear();setPersonal(settings);};
  function submit(){
    if(pending)return;
    const checked=editorPersonalSchema.safeParse({...personal,evidence:evidence.map(editorRef)});
    if(!checked.success){show('Details');message(checked.error.issues[0].message);return;}
    if(!checkedConnections.success){show('Links');message(checkedConnections.error.issues[0].message);return;}
    save({action:'save',operationId:crypto.randomUUID(),
      expected:record?editorRef(record):undefined,personal:checked.data,photo,
      basics:annotation?undefined:{name:name.trim(),type,description:description.trim(),eventTime:type==='event'?when.trim():''},
      ...(matches.length?{separate:true,separateFrom:matches.map(editorRef)}:{}),
      ...(replace?{replaceStale:true}:{}),
      ...(connections.length?{links:checkedConnections.data}:{})});
  }
  return <>
    <div className="ee-sections" role="group" aria-label="Entity sections">
      {sections.map(([label,Icon])=><button key={label} onClick={()=>show(label)} aria-pressed={tab===label}><Icon size={15}/>{label}
        {label==='Links'&&(connections.length||evidence.length)?<span>{evidence.length+connections.length}</span>:null}</button>)}
    </div>
    <div className="ee-scroll-wrap" onChangeCapture={clear}>
    <div className="ee-scroller" ref={body} key={tab}>
      {record?.stalePersonal&&<label className="ee-check"><input type="checkbox" checked={replace} onChange={e=>allowReplace(e.target.checked)}/>
        The source changed. Replace the previous private details with a fresh entry when I save.</label>}
      {record?.blockedEvidence?<p className="ee-hint">A source changed or was removed. Saving will drop {record.blockedEvidence} unavailable evidence {record.blockedEvidence===1?'link':'links'}.</p>:null}
      {tab==='Record'&&<div className="ee-columns">
        <div className="ee-identity">
          <button className="ee-profile" title="Customize appearance" aria-label="Customize appearance" onClick={()=>show('Appearance')}>
            <RecordIcon icon={personal.icon} tone={personal.tone} photo={portrait}/></button>
          {annotation?<div className="ee-about"><MatchDescription match={record}/><small>Original record · read only</small></div>
           :<label className="add-entity-field"><span>Name</span><span className="ge-field">
              <input value={name} data-testid="add-entity-manual-name" placeholder="Name this record" maxLength={220} autoComplete="off"
                onChange={e=>{setName(e.target.value);confirm('');setOpening(undefined);clear();}}/>
            </span></label>}
        </div>
        {(matches.length>0||!!error)&&<div className="ee-suggestions">
          {error?<div className="ee-between" role="alert">{error}<button className="ge-btn ge-btn-small" onClick={retry}>Retry</button></div>:<>
            <strong>Possible {matches.length===1?'match':'matches'}</strong>
            {matches.map(m=><div key={m.id} className="ee-match"><button title="Inspect in Unified Files" onClick={()=>openEditorItem('files',m)}>
              <MatchDescription match={m}/><ArrowUpRight size={14}/></button>
              <button className="ge-btn ge-btn-small" onClick={()=>setOpening(m)}>Use existing</button>
            </div>)}
            {opening?<div className="ee-between">Replace this draft and open {opening.name}?
              <button className="ge-btn ge-btn-small" onClick={()=>setOpening(undefined)}>Cancel</button>
              <button className="ge-btn ge-btn-small" onClick={()=>onExisting(opening)}>Open record</button></div>
              :<label className="ee-check"><input type="checkbox" checked={separate===matchKey} onChange={e=>confirm(e.target.checked?matchKey:'')}/>Keep as a separate record</label>}
          </>}
        </div>}
        <div className="ee-pair">
          {!annotation&&<label className="add-entity-field"><span>Type</span>
            <span className="ee-select"><select value={type} disabled={!!record} data-testid="add-entity-manual-type" onChange={event=>{
              const next=event.target.value as EditorType;
              setType(next);if(personal.icon===editorDefaultIcon[type])edit({...personal,icon:editorDefaultIcon[next]});setOpening(undefined);confirm('');clear();
            }}>{editorTypes.map(id=><option key={id} value={id}>{editorLabel[id]}</option>)}</select></span>
          </label>}
          <label className="add-entity-field"><span>Custom type <small>Optional</small></span><span className="ge-field">
            <input placeholder={type==='person'?'Researcher':'Field team'} maxLength={64} value={personal.customType} onChange={e=>edit({...personal,customType:e.target.value})}/>
          </span></label>
          {type==='event'&&<label className="add-entity-field"><span>Event date</span><span className="ge-field">
            <input data-testid="add-entity-manual-date" placeholder="2026, 2026-05 or 2026-05-14" aria-invalid={invalid} maxLength={10}
              value={when} onChange={e=>{setWhen(e.target.value);clear();}}/></span>
            {invalid&&<small role="alert">Enter a valid year, month or day.</small>}</label>}
        </div>
        <button className="ee-callout" onClick={()=>show('Links')}><Network size={17}/>{branch?`${editorRelationLabel[branch.kind]} ${branch.to.name}`:connections.length?`${connections.length} ${connections.length===1?'connection':'connections'} to save`:'Connect existing records'}<ChevronDown size={15}/></button>
        {annotation?<button className="ee-callout" onClick={()=>openEditorItem('files',record)}><ShieldCheck size={17}/>View the source record in Unified Files<ArrowUpRight size={15}/></button>
          :<label className="add-entity-field add-entity-grow"><span>Description</span><span className="ge-field">
            <textarea value={description} placeholder="What it is and why it matters" rows={3} data-testid="add-entity-manual-desc"
              onChange={e=>{describe(e.target.value);clear();}}/></span></label>}
      </div>}
      {tab==='Appearance'&&<Appearance value={personal} onChange={edit} photo={portrait} onPhoto={value=>{setPhoto(value);clear();}}/>}
      {tab==='Details'&&<MetaFields value={personal} onChange={edit}/>}
      {tab==='Links'&&<div className="ee-columns">
        <ConnectionFields record={record} subject={name||'New entity'} connections={connections}
          update={next=>{clear();setConnections(next);}} issue={checkedConnections.success?undefined:checkedConnections.error.issues[0].message}/>
        <div className="ee-rule"/>
        {evidence.length<20&&<RecordLookup title="Link evidence" id={record?.id} exclude={evidence.map(item=>item.id)} onPick={hit=>{clear();setEvidence(prev=>[...prev,hit]);}}/>}
        {evidence.map(hit=><div key={hit.id} className="ee-match">
          <button onClick={()=>openEditorItem('files',hit)}><Link2 size={15}/><MatchDescription match={hit}/><ArrowUpRight size={15}/></button>
          <button className="ee-icon" title="Remove evidence" aria-label={'Remove '+hit.name} onClick={()=>{clear();setEvidence(prev=>prev.filter(item=>item.id!==hit.id));}}><X size={15}/></button>
        </div>)}
        <p className="ee-hint">Evidence links keep the version you chose. You can inspect a result before adding it.</p>
      </div>}
    </div>
    {below&&<button className="ee-scroll-next" title="More fields below" aria-label="Scroll to more fields"
      onClick={()=>{const node=body.current;if(node)node.scrollBy({top:Math.max(80,node.clientHeight-42)});}}><ChevronDown size={14}/></button>}
    </div>
    <footer>
      {tab==='Record'&&!annotation?attach:record?.changeId?<button className="ge-btn ge-btn-small" disabled={busy||readOnly} onClick={()=>undo(record.changeId!)}>Undo last save</button>
        :tab!=='Record'?<button className="ge-btn ge-btn-small" onClick={()=>show('Record')}>Back to record</button>:<span/>}
      {tab!=='Record'&&(needsConfirmation||invalid||error||!name.trim())?<button className="ge-btn ge-btn-primary" onClick={()=>show('Record')}>Review record</button>
        :<button className="ge-btn ge-btn-primary" onClick={submit} disabled={pending} data-testid="add-entity-manual-save-btn">
          {busy?'Saving…':record?'Save changes':'Save to Memory'}</button>}
    </footer>
  </>;
}
