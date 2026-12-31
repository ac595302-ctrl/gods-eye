import React, { useState, useEffect, useRef } from 'react';
import { useEntityStore } from '../../../../store/useEntityStore';
import { useTimeStore } from '../../../../store/useTimeStore';
import { ArrowRight, Link, Upload, Database, Network, ArrowUpRight, Check, Undo2 } from 'lucide-react';
import { UnifiedAI as GoogleGenAI, Type } from '../../../../platform/ai/runtime/aiProvider';
import { fetchUploadLimits } from '../../../../utils/uploadPolicy';
import {
  AddEntityInputLimitError,
  assertAddEntityRequestFits,
  readAddEntityTextFile,
} from './addEntityInput';
import './addEntity.css';

import {editorExtractionSchema,editorLabel,editorRef,type EditorAction,type EditorCommit,type EditorExtraction,type EditorLaunch,type EditorMatch,type EditorRecord,type EditorType} from '../../../../shared/entityEditing';
import {useOpenEditorItem,commitEntityAction,findEditorRecords,readEditorRecord} from '../../runtime/entityEditor';
import {guardWindowClose} from '../../../../platform/windowLeaveGuard';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import {useEditorChecks} from './useEditorChecks';
import EntityEditor from './EntityEditor';

const typeName=(type:EditorType)=>editorLabel[type];
const failure=(e:unknown)=>e instanceof Error?e.message:'Unable to open this record. Try again.';

export default function AddEntity({launchData,windowId}:{launchData?:EditorLaunch;windowId?:string}){
  const id=launchData?.recordId, parent=launchData?.parentId;
  if ((id!==undefined&&(!id||typeof id!=='string'))||(parent!==undefined&&(!parent||typeof parent!=='string'))||id&&parent)
    return <p role="alert">Reopen this record from Memory.</p>;
  return <EditorSession key={JSON.stringify([id,parent])} recordId={id} parentId={parent} section={launchData?.section} windowId={windowId} from={launchData?.from}/>;
}

function EditorSession({recordId,parentId,windowId,section,from}:EditorLaunch&{windowId?:string}){
  const owner=useOwnerWindow();
  const tabId=React.useId();
  const frozen=useEntityStore(s=>s.isFrozen);
  const [id,select]=useState(recordId||parentId||'');
  const [child,createChild]=useState(!!parentId);
  const openEditorItem=useOpenEditorItem(id);
  const [loaded,setLoaded]=useState<EditorRecord>();
  const [loadError,setLoadError]=useState('');
  const [loadTick,refresh]=useState(0);
  const [dirty,setDirty]=useState(false);
  const [changed,setChanged]=useState(false);
  const [busy,setBusy]=useState(false);
  const [receipt,setReceipt]=useState<EditorCommit>();
  const [mode,setMode]=useState<'manual'|'ai'>(id||from?'manual':'ai');
  const [hasForm,setHasForm]=useState(!!id||!!from);
  const [possible,suggest]=useState<Record<string,EditorMatch[]>>({});
  const [choices,choose]=useState<Record<string,string>>({});
  const [checking,check]=useState(false);
  const [tick,retry]=useState(0);
  const [matchError,setMatchError]=useState('');
  const saving=useRef(false);
  const retryId=useRef({data:'',id:''});

  // AI Parsing State
  const [naturalText, setNaturalText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [parsedData, setParsedData] = useState<EditorExtraction | null>(null);
  const [inputError, setInputError] = useState('');
  const [isReadingFile, setIsReadingFile] = useState(false);

  /** The link being typed; null while the link field is closed. (A browser prompt does not exist in the desktop app.) */
  const [link, setLink] = useState<string | null>(null);
  const parseControllerRef = useRef<AbortController | null>(null);
  const parseGenerationRef = useRef(0);
  const fileControllerRef = useRef<AbortController | null>(null);
  const fileGenerationRef = useRef(0);
  
  const [manualDesc,setManualDesc]=useState('');
  useEffect(()=>{
    if(!windowId||receipt||!(dirty||busy||parsedData||isParsing||isReadingFile||naturalText||manualDesc&&!id))return;
    return guardWindowClose(windowId,()=>!saving.current&&owner.confirm('Close this entity editor and discard the unsaved changes?'));
  },[windowId,receipt,dirty,busy,parsedData,isParsing,isReadingFile,naturalText,manualDesc,id,owner]);
  useEffect(()=>{
    if(!id)return;
    const controller=new AbortController();
    setLoadError('');setLoaded(undefined);setChanged(false);
    readEditorRecord(id,controller.signal).then(item=>{
      if(controller.signal.aborted)return;
      setLoaded(item);setDirty(false);setManualDesc(child?'':item.basics?.description||'');
    },error=>{if(!controller.signal.aborted)setLoadError(failure(error));});
    return ()=>controller.abort();
  },[id,child,loadTick]);

  useEditorChecks(receipt?.records??(loaded?[loaded]:Object.values(possible).flat()),()=>{
    if(saving.current)return;
    if(receipt){setChanged(true);return;}
    if(loaded){setChanged(true);return;}
    suggest({});choose({});setMatchError('A selected record changed. Check for matches again.');
  });

  useEffect(()=>{
    if(!parsedData)return;
    const controller=new AbortController();
    check(true);suggest({});choose({});setMatchError('');
    void (async()=>{
      const list=parsedData.entities;
      const result:Record<string,EditorMatch[]>=Object.create(null);
      for(let i=0;i<list.length;i+=3){
        await Promise.all(list.slice(i,i+3).map(async ent=>{
          const hits=await findEditorRecords(ent.name,{type:ent.type},controller.signal);
          if(hits.length||list.filter(e=>e.name.toLowerCase()===ent.name.toLowerCase()).length>1)result[ent.id]=hits;
        }));
      }
      if(!controller.signal.aborted)suggest(result);
    })().catch(error=>{if(!controller.signal.aborted)setMatchError(failure(error));})
      .finally(()=>{if(!controller.signal.aborted)check(false);});
    return ()=>controller.abort();
  },[parsedData,tick]);

  useEffect(() => () => {
    parseGenerationRef.current += 1;
    fileGenerationRef.current += 1;
    parseControllerRef.current?.abort();
    fileControllerRef.current?.abort();
  }, []);

  const switchMode = (nextMode: 'manual' | 'ai') => {
    parseGenerationRef.current += 1;
    fileGenerationRef.current += 1;
    parseControllerRef.current?.abort();
    fileControllerRef.current?.abort();
    parseControllerRef.current = null;
    fileControllerRef.current = null;
    setIsParsing(false);
    setIsReadingFile(false);
    setInputError('');
    if(nextMode==='manual')setHasForm(true);
    setLink(null);
    setMode(nextMode);
  };

  const handleAIParsing = async () => {
    if (!naturalText.trim()) return;
    parseGenerationRef.current += 1;
    const generation = parseGenerationRef.current;
    parseControllerRef.current?.abort();
    const controller = new AbortController();
    parseControllerRef.current = controller;
    const ownsRequest = () => parseGenerationRef.current === generation && !controller.signal.aborted;
    setIsParsing(true);
    setInputError('');
    
    try {
      const uploadLimits = await fetchUploadLimits(controller.signal);
      assertAddEntityRequestFits(naturalText, uploadLimits.jsonBodyLimitBytes);
      const ai = new GoogleGenAI();
      
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash',
        contents: `Parse the following text and extract entities and their connections. 
        ${useTimeStore.getState().getTimeContext()}
        Valid entity types are: person, organization, location, event, concept, document, other.
        
        Text to parse:
        ${naturalText}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              entities: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING, description: "A unique temporary ID for this entity within this JSON" },
                    name: { type: Type.STRING },
                    type: { type: Type.STRING, description: "Must be one of: person, organization, location, event, concept, document, other" },
                    description: { type: Type.STRING }
                  },
                  required: ["id", "name", "type", "description"]
                }
              },
              connections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sourceId: { type: Type.STRING, description: "Must match an entity id" },
                    targetId: { type: Type.STRING, description: "Must match an entity id" },
                    label: { type: Type.STRING, description: "Relationship description" }
                  },
                  required: ["sourceId", "targetId", "label"]
                }
              }
            },
            required: ["entities", "connections"]
          }
        },
        signal: controller.signal,
      });

      const data = JSON.parse(response.text || '{}');
      const proposal=editorExtractionSchema.safeParse(data);
      if(!proposal.success)throw Error(proposal.error.issues[0]?.message||'Check the proposed records and try again.');
      if (ownsRequest()){setParsedData(proposal.data);check(true);}
    } catch (error) {
      if (ownsRequest()) {
        console.error('Failed to parse text:', error);
        setInputError(error instanceof AddEntityInputLimitError
          ? error.message
          : error instanceof Error ? error.message : 'The text could not be read. Try again.');
      }
    } finally {
      if (ownsRequest()) {
        if (parseControllerRef.current === controller) parseControllerRef.current = null;
        setIsParsing(false);
      }
    }
  };

  function reset(target='',parent=false){
    switchMode('manual');select(target);createChild(parent);refresh(v=>v+1);
    setLoaded(undefined);setChanged(false);setReceipt(undefined);setManualDesc('');setDirty(false);
    setNaturalText('');setParsedData(null);retryId.current={data:'',id:''};
  }
  async function submit(request:EditorAction){
    if(saving.current||frozen||changed)return;
    saving.current=true;setBusy(true);setInputError('');
    const data=JSON.stringify({...request,operationId:undefined});
    if(retryId.current.data!==data)retryId.current={data,id:request.operationId};
    try{
      const result=await commitEntityAction({...request,operationId:retryId.current.id});
      retryId.current={data:'',id:''};
      setReceipt(result);
      setDirty(false);setNaturalText('');setManualDesc('');setParsedData(null);setLoaded(undefined);
    }catch(e){setInputError(failure(e));}
    finally{saving.current=false;setBusy(false);}
  }
  const undo=(changeId:string)=>void submit({action:'undo',operationId:crypto.randomUUID(),changeId});
  const handleSaveParsed=()=>{
    if(!parsedData||checking||matchError)return;
    const decisions=Object.entries(possible).map(([id,hits])=>{
      const choice=choices[id];
      const existing=hits.find(hit=>hit.id===choice);
      return existing?{id,reuse:editorRef(existing)}:{id,separate:choice==='separate',separateFrom:hits.map(editorRef)};
    });
    void submit({action:'import',operationId:crypto.randomUUID(),draft:parsedData,decisions});
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    fileGenerationRef.current += 1;
    const generation = fileGenerationRef.current;
    edit();
    fileControllerRef.current?.abort();
    const controller = new AbortController();
    fileControllerRef.current = controller;
    const modeAtSelection = mode;
    const ownsRead = () => fileGenerationRef.current === generation && !controller.signal.aborted;
    setIsReadingFile(true);
    setInputError('');
    try {
      const existingText = modeAtSelection === 'ai' ? naturalText : manualDesc;
      const nextText = await readAddEntityTextFile(file, existingText, controller.signal);
      if (!ownsRead()) return;
      if (modeAtSelection === 'ai') setNaturalText(nextText);
      else setManualDesc(nextText);
    } catch (error) {
      if (ownsRead()) {
        setInputError(error instanceof Error ? error.message : 'The selected text file could not be read.');
      }
    } finally {
      if (ownsRead()) {
        if (fileControllerRef.current === controller) fileControllerRef.current = null;
        setIsReadingFile(false);
      }
    }
  };

  const addLink = () => {
    const url = link?.trim();
    setLink(null);
    if (!url) return;
    if(!/^https?:\/\//i.test(url)){setInputError('Enter an http or https link.');return;}
    edit();
    const append = (current: string) => `${current}${current ? '\n\n' : ''}[Link: ${url}]\n`;
    if (mode === 'ai') setNaturalText(append);
    else setManualDesc(append);
  };

  const edit = () => { setInputError(''); setDirty(true); };
  const attach = (busy: boolean) => <div className="add-entity-attach">
    {link === null
      ? <button type="button" className="ge-btn ge-btn-small" onClick={() => setLink('')}><Link />Add a link</button>
      : <form className="ge-field" onSubmit={event => { event.preventDefault(); addLink(); }}>
        <Link size={14} />
        <input autoFocus type="url" aria-label="Link to add" placeholder="https://" value={link} onChange={event => setLink(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setLink(null); } }} />
        <button type="submit">Add</button>
      </form>}
    <label className="ge-btn ge-btn-small" aria-disabled={busy}>
      <Upload />{isReadingFile ? 'Reading…' : 'Add a text file'}
      <input type="file" className="sr-only" accept="text/plain,text/markdown,text/csv,text/tab-separated-values,application/json,.txt,.md,.markdown,.csv,.tsv,.json,.log" disabled={busy} onChange={handleFileUpload} />
    </label>
  </div>;
  const message=inputError||(isReadingFile?'Reading the text file…':frozen?'Editing is frozen in Unified Memory.':'');
  const note=message?<p role={inputError?'alert':'status'} className="add-entity-message" data-tone={inputError?'error':undefined}>{message}</p>:null;
  if(receipt&&changed)return <div className="add-entity"><section className="ee-confirm">
    <p role="alert">This saved record or its access changed. Check the latest version in Memory.</p>
    <button className="ge-btn" onClick={()=>reset()}>New record</button>
  </section></div>;
  if(receipt){
    const [record]=receipt.records;
    return <div className="add-entity"><section className="ee-confirm">
      <span className="ee-done"><Check size={25}/></span>
      <h2>{receipt.undone?'Change undone':receipt.records.length===1?record.name:receipt.records.length+' records'}</h2>
      <p role="status">{receipt.undone?'Unified Memory is up to date.':(receipt.added?'Saved to Unified Memory':'Changes saved in Unified Memory')+(receipt.links?' · '+receipt.links+(receipt.links===1?' link':' links'):'')}</p>
      {note}
      {receipt.records.length>1&&<ul className="ee-saved">{receipt.records.map(item=><li key={item.id}>
        <button onClick={()=>openEditorItem('files',item)}>{item.name}<ArrowUpRight size={14}/></button></li>)}</ul>}
      <div className="ee-actions">
        {record&&<><button className="ge-btn ge-btn-primary" onClick={()=>openEditorItem('neural-map',record)}><Network/>Open in Neural Map</button>
          <button className="ge-btn" onClick={()=>openEditorItem('files',record)}><Database/>View in Files</button>
          <button className="ge-btn" onClick={()=>reset(record.id)}>Edit record</button></>}
        <button className="ge-btn" onClick={()=>reset()}>New record</button>
        {!receipt.undone&&<button className="ge-btn" disabled={frozen||busy} onClick={()=>undo(receipt.changeId)}><Undo2/>Undo</button>}
      </div>
    </section></div>;
  }
  if(id&&(!loaded||loaded.id!==id))return <div className="add-entity"><section className="ee-confirm">
    {loadError?<><p role="alert">{loadError}</p><button className="ge-btn" onClick={()=>refresh(v=>v+1)}>Retry</button></>:<p role="status">Opening record…</p>}
  </section></div>;

  return (
    <div className="add-entity" aria-busy={busy}>
      <div className="ee-top">
        <div className="ee-ident"><Database size={17}/><strong>{child?'New subentity':loaded?.owned?'Edit entity':loaded?'Personal details':'New entity'}</strong></div>
        {!id&&<div className="ge-tabs" role="tablist" aria-label="How to add" onKeyDown={event=>{
          if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)||busy)return;
          event.preventDefault();
          const next=event.key==='Home'?'ai':event.key==='End'?'manual':mode==='manual'?'ai':'manual';
          switchMode(next);
          event.currentTarget.querySelector<HTMLButtonElement>('[data-testid="add-entity-mode-'+next+'"]')?.focus();
        }}>
          <button type="button" role="tab" className="ge-tab" disabled={busy} id={tabId+'-ai'} aria-controls={tabId+'-ai-form'} tabIndex={mode==='ai'?0:-1} aria-selected={mode==='ai'} onClick={()=>switchMode('ai')} data-testid="add-entity-mode-ai">From text</button>
          <button type="button" role="tab" className="ge-tab" disabled={busy} id={tabId+'-manual'} aria-controls={tabId+'-manual-form'} tabIndex={mode==='manual'?0:-1} aria-selected={mode==='manual'} onClick={()=>switchMode('manual')} data-testid="add-entity-mode-manual">By hand</button>
        </div>}
        {id&&loaded&&<button className="ge-btn ge-btn-small" onClick={()=>openEditorItem('files',loaded)}>Unified Files<ArrowUpRight/></button>}
      </div>
      {changed&&<div className="ee-between" role="alert"><span>This record changed. Review the latest version before saving.</span><button className="ge-btn ge-btn-small" onClick={()=>reset(id,child)}>{dirty?'Discard draft and reload':'Reload'}</button></div>}
      {note}
      {!id&&<div className="ee-text" id={tabId+'-ai-form'} role="tabpanel" aria-labelledby={tabId+'-ai'} hidden={mode!=='ai'}>
      {mode === 'ai' && !parsedData && <>
        <label className="add-entity-field add-entity-grow">
          <span className="ee-between">Text to read <small>Review before saving</small></span>
          <span className="ge-field"><textarea readOnly={isParsing||isReadingFile} value={naturalText} onChange={event => { setNaturalText(event.target.value); edit(); }} data-testid="add-entity-natural-text"
            placeholder="Paste an article, a report or notes. The people, organizations, places and events in it are listed for you to check before anything is saved." /></span>
        </label>
        <footer>
          {attach(isReadingFile || isParsing)}
          <button type="button" className="ge-btn ge-btn-primary" onClick={handleAIParsing} disabled={isParsing || isReadingFile || !naturalText.trim()} data-testid="add-entity-parse-btn">{isParsing ? 'Reading the text…' : 'Find records'}</button>
        </footer>
      </>}

      {mode === 'ai' && parsedData && <>
        <section className="add-entity-grow" aria-label="Found records">
          <h3>{parsedData.entities.length} {parsedData.entities.length === 1 ? 'record' : 'records'} found</h3>
          {matchError&&<p role="alert">{matchError} <button className="ge-btn" onClick={()=>retry(t=>t+1)}>Retry</button></p>}
          {checking&&<small role="status">Checking names in Memory…</small>}
          <ul className="add-entity-found">
            {parsedData.entities.map((ent, idx) => <li key={idx}><small>{typeName(ent.type)}</small><strong>{ent.name}</strong><p>{ent.description}</p>
              {Object.hasOwn(possible,ent.id)&&<select aria-label={'Match for '+ent.name} value={Object.hasOwn(choices,ent.id)?choices[ent.id]:''}
                onChange={e=>choose({...choices,[ent.id]:e.target.value})}>
                <option value="">Check possible match</option><option value="separate">Create separately</option>
                {possible[ent.id].map(item=><option key={item.id} value={item.id}>Use {item.name} · {item.type} · {item.id.slice(-7)}</option>)}
              </select>}
            </li>)}
          </ul>
          {parsedData.connections.length > 0 && <>
            <h3>{parsedData.connections.length} {parsedData.connections.length === 1 ? 'connection' : 'connections'}</h3>
            <ul className="add-entity-links">
              {parsedData.connections.map((conn, idx) => <li key={idx}>
                <strong>{parsedData.entities.find(e => e.id === conn.sourceId)?.name}</strong><span>{conn.label}<ArrowRight size={13} aria-hidden="true" /></span><strong>{parsedData.entities.find(e => e.id === conn.targetId)?.name}</strong>
              </li>)}
            </ul>
          </>}
        </section>
        <footer>
          <button type="button" className="ge-btn" onClick={() => setParsedData(null)} data-testid="add-entity-discard-btn">Discard</button>
          <button type="button" className="ge-btn ge-btn-primary" disabled={busy||frozen||checking||!!matchError||Object.keys(possible).some(k=>!Object.hasOwn(choices,k)||!choices[k])} onClick={handleSaveParsed} data-testid="add-entity-save-parsed-btn">Save to Memory</button>
        </footer>
      </>}

      </div>}
      <div className="ee-form" id={tabId+'-manual-form'} role={id?undefined:'tabpanel'} aria-labelledby={id?undefined:tabId+'-manual'} hidden={mode!=='manual'||changed} inert={busy||undefined}>
        {hasForm&&<EntityEditor key={String(loadTick)} record={child?undefined:loaded} parent={child?loaded:undefined} section={!loadTick?section:undefined}
          attach={attach(busy||isReadingFile)} description={manualDesc} describe={setManualDesc}
          busy={busy||isReadingFile} message={setInputError} clear={edit} save={submit}
          onExisting={hit=>reset(hit.id)} undo={undo} readOnly={frozen||changed}/>}
      </div>
    </div>
  );
}
