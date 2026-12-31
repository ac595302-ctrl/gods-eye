import { useEffect, useRef, useState } from 'react';
import { listenForMemoryChanges, type EntityEditInvalidation } from '../../unified-memory/runtime/worldMemoryInvalidation';

type Options = {
  workspace:string;
  requestKey?:string;
  active:boolean;
  busy:boolean;
  visible:boolean;
  singlePage:boolean;
  includes(id:string):boolean;
  onChange():void;
  markStale():void;
};

/** Re-read the existing scope once after a related operator edit. Never
 * supersede an in-flight action, drop later pages, fit, or poll the catalog. */
export function useEditorChanges(options:Options){
  const latest=useRef(options);latest.current=options;
  const [pending,setPending]=useState<{workspace:string;requestKey:string}>();
  useEffect(()=>{
    const release=listenForMemoryChanges();
    const onEdit=(event:Event)=>{
      const edit=(event as CustomEvent<EntityEditInvalidation>).detail;
      if(edit?.type!=='invalidated'||edit.version!==1||edit.kind!=='entity-edit'
        ||!Array.isArray(edit.recordIds)||edit.recordIds.length>80)return;
      const state=latest.current;
      if(!state.active)return;
      const related=edit.recordIds.some(id=>typeof id==='string'&&state.includes(id));
      // Undo may also retire derived records outside its direct endpoints.
      // Keep the stale notice there without starting unrelated graph reads.
      if(!related){if(edit.undo)state.markStale();return;}
      state.markStale();
      if(state.singlePage&&state.requestKey)setPending(previous=>previous?.workspace===state.workspace&&previous.requestKey===state.requestKey?previous:{workspace:state.workspace,requestKey:state.requestKey!});
    };
    window.addEventListener('world-memory:invalidated',onEdit);
    return ()=>{window.removeEventListener('world-memory:invalidated',onEdit);release();};
  },[]);
  const {workspace,requestKey,visible,active,busy,singlePage}=options;
  useEffect(()=>{
    if(!pending)return;
    if(pending.workspace!==workspace||pending.requestKey!==requestKey||!active||!singlePage){setPending(undefined);return;}
    if(!visible||busy)return;
    setPending(undefined);
    latest.current.onChange();
  },[pending,workspace,requestKey,active,visible,busy,singlePage]);
}
