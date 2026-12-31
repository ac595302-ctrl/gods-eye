import { useEffect, useRef } from 'react';
import type { EditorMatch,EditorDelivery } from '../../../../shared/entityEditing';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { useNativeWindowVisible } from '../../../../shared/nativeVisibility';
import { checkEditorItems } from '../../runtime/entityEditor';
import { isSeenMedia, listenForMemoryChanges, type EntityEditInvalidation } from '../../runtime/worldMemoryInvalidation';

/** Verify the identities actually on screen, including unsaved evidence picks.
 * Coalesce invalidations into one running check and one trailing generation.
 * A superseded transport must not fan out into repeated synchronous proof reads. */
export function useEditorChecks(items:Pick<EditorMatch,'id'|'stamp'|'expiresAt'>[],invalidate:(invalid:Set<string>)=>void, onChecking?:(checking:boolean)=>void,destination?:EditorDelivery['target']) {
  const owner=useOwnerWindow(), shown=useScreenShown(), nativeVisible=useNativeWindowVisible();
  const visible=shown&&nativeVisible;
  const callback=useRef(invalidate), checking=useRef(onChecking), recheckOnShow=useRef(false);
  callback.current=invalidate;
  checking.current=onChecking;
  const key=JSON.stringify(items.map(({id,stamp,expiresAt})=>[id,stamp,expiresAt]));
  useEffect(()=>{
    if(!items.length){recheckOnShow.current=false;return;}
    if(!visible){recheckOnShow.current=true;checking.current?.(true);return;}
    const refs=[...new Map(items.map(item=>[item.stamp,item])).values()];
    const ids=new Set(refs.map(ref=>ref.id));
    const release=listenForMemoryChanges();
    let timer:ReturnType<typeof setTimeout>|undefined,expiry:ReturnType<typeof setTimeout>|undefined;
    let controller:AbortController|undefined,disposed=false,running=false,dirty=false;
    const arm=()=>{
      if(!disposed&&!running&&!timer&&dirty&&!owner.document.hidden)timer=setTimeout(()=>void check(),300);
    };
    const schedule=()=>{
      dirty=true;
      checking.current?.(true);
      arm();
    };
    const check=async()=>{
      timer=undefined;
      if(disposed||running||!dirty||owner.document.hidden)return;
      dirty=false;running=true;
      const request=new AbortController();controller=request;
      const invalid=new Set<string>();
      try{
        for(let i=0;i<refs.length;i+=64){
          const page=refs.slice(i,i+64);
          const valid=await checkEditorItems(page,AbortSignal.any([request.signal,AbortSignal.timeout(12_000)]),destination);
          if(disposed||request.signal.aborted)return;
          page.forEach((ref,index)=>{if(!valid[index])invalid.add(ref.stamp);});
        }
      }catch{if(!disposed&&!request.signal.aborted)refs.forEach(ref=>invalid.add(ref.stamp));}
      finally{
        if(controller===request)controller=undefined;
        running=false;
        if(!disposed&&!request.signal.aborted&&invalid.size)callback.current(invalid);
        if(!disposed){
          if(dirty)arm();
          else checking.current?.(false);
        }
      }
    };
    const invalidation=(event:Event)=>{
      if(isSeenMedia(event))return;
      const edit=(event as CustomEvent<EntityEditInvalidation & {complete?:boolean}>).detail;
      // Direct non-undo editor mutations name their complete endpoint scope.
      // An undo/withdrawal can also affect transitive derived records.
      if(edit?.type==='invalidated'&&edit.version===1&&edit.kind==='entity-edit'&&edit.complete===true&&!edit.undo&&Array.isArray(edit.recordIds)&&!edit.recordIds.some(id=>ids.has(id)))return;
      schedule();
    };
    const clock=()=>{
      if(disposed)return;
      const now=Date.now(),invalid=new Set<string>();
      let next=Infinity;
      for(const ref of refs)if(ref.expiresAt){
        const time=Date.parse(ref.expiresAt);
        if(!Number.isFinite(time)||time<=now)invalid.add(ref.stamp);
        else next=Math.min(next,time);
      }
      if(invalid.size)callback.current(invalid);
      if(next!==Infinity)expiry=setTimeout(clock,Math.min(2_147_000_000,next-now));
    };
    const focus=()=>{clearTimeout(expiry);clock();schedule();};
    const visibility=()=>{
      if(owner.document.hidden){
        clearTimeout(timer);timer=undefined;
        dirty=true;checking.current?.(true);
        controller?.abort();
      }else focus();
    };
    window.addEventListener('world-memory:invalidated',invalidation);
    owner.addEventListener('focus',focus);
    owner.document.addEventListener('visibilitychange',visibility);
    clock();
    if(recheckOnShow.current||owner.document.hidden){recheckOnShow.current=false;schedule();}
    return ()=>{
      disposed=true;controller?.abort();clearTimeout(timer);clearTimeout(expiry);release();
      window.removeEventListener('world-memory:invalidated',invalidation);
      owner.removeEventListener('focus',focus);
      owner.document.removeEventListener('visibilitychange',visibility);
    };
  },[key,owner,visible,destination]);
}
