import { useEffect, useRef, useState } from 'react';
import { CornerDownRight, Link2, Pencil } from 'lucide-react';
import type { EditorLaunch, EditorProfile } from '../../../../shared/entityEditing';
import { readEditorProfile } from '../../runtime/entityEditor';
import { launchEntityEditor } from '../../runtime/openEntityEditor';
import { useEditorChecks } from './useEditorChecks';
import { RecordIcon } from './RecordIcon';
import './addEntity.css';

/** Only the open inspector asks for a personal appearance. Keep photos and
 * private edits out of graph pages, article metadata and handoff packets. */
export default function EditorAccess({ id, from, legacyLink = false }: {
  id:string; from:EditorLaunch['from']; legacyLink?:boolean;
}) {
  const [profile, setProfile] = useState<EditorProfile | null>();
  const [revision, reload] = useState(0);
  const tools = useRef<HTMLDivElement>(null);
  const [pendingHeight, keepSpace] = useState<number>();
  const current = profile?.id===id ? profile : undefined;
  useEffect(()=>{
    const request=new AbortController();
    setProfile(undefined);
    keepSpace(undefined);
    void readEditorProfile(id, request.signal).then(item=>{
      if(!request.signal.aborted)setProfile(item?.id===id && item.stamp ? item : null);
    }).catch(()=>{ if(!request.signal.aborted)setProfile(null); });
    return ()=>request.abort();
  },[id,revision]);
  useEditorChecks(current?[current]:[],()=>{
    setProfile(undefined);
    reload(v=>v+1);
  },pending => {
    const height = tools.current?.offsetHeight;
    keepSpace(pending ? height || 40 : undefined);
  });
  // An unverified private appearance must disappear immediately on a
  // relevant invalidation, while the shared exact check is pending.
  // Reserve the single toolbar row while permission is checked. An unavailable
  // editor collapses completely and never exposes controls or private data.
  if(profile===undefined && from!=='neural-map')return <div aria-hidden="true" style={{minHeight:36}}/>;
  if(!current)return null;
  if(pendingHeight)return <div className="ee-access" ref={tools} style={{height:pendingHeight}} aria-busy="true" aria-label="Checking access" />;
  const style=current.customized;
  return <div className="ee-access" ref={tools} role="group" aria-label="Entity tools">
    {style&&<div className="ee-identity"><RecordIcon {...style}/><span>{style.customType||current.name}</span></div>}
    <div className="ee-tools">
      <button type="button" onClick={()=>launchEntityEditor({recordId:id,from})}><Pencil size={14} aria-hidden/>{current.owned?'Edit entity':'Personal details'}</button>
      <button type="button" onClick={()=>launchEntityEditor({parentId:id,from})}><CornerDownRight size={14} aria-hidden/>Add subentity</button>
      {!legacyLink&&<button type="button" onClick={()=>launchEntityEditor({recordId:id,section:'Links',from})}><Link2 size={14} aria-hidden/>Add link</button>}
    </div>
  </div>;
}
