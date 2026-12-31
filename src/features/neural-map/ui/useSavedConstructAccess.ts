import {useEffect,useMemo,useRef,useState} from 'react';
import type {NodeConstructLaunch} from '../../../shared/nodeConstructLocator';
import type {SplatCapture} from '../../../components/nodeEngine/splat/splatCapture';
import {verifyCaptureReadAccess} from './captureReadAccess';
import {ConstructAccessDenied,verifyConstructReadAccess} from './constructReadAccess';

const RETRY_DELAYS=[1500,4000];
/** Memory changes many times a minute while background collection runs. A burst of invalidations becomes one
 * recheck after this quiet period, and a steady stream of them at most one recheck per RECHECK_MAX_WAIT_MS. */
const RECHECK_QUIET_MS=1500,RECHECK_MAX_WAIT_MS=8000;
const captureKeyOf=(capture:Pick<SplatCapture,'originalId'|'sha256'|'bytes'>)=>`${capture.originalId}:${capture.sha256}:${capture.bytes}`;

/** An open viewport is a projection, not permission to keep displaying withdrawn work. The canonical owner is
 * rechecked on invalidation, without polling or inference, and only a definite answer hides the construct.
 *
 * Owner, 26 Nov 2026: "We still keep getting the checking source access in neural map." With Build open, the loaded map
 * is itself a Build scene, so every map reload and every Memory write (background collection writes constantly) put
 * "Checking source access…" in place of the whole island, and a write during the check restarted it, so it could stay
 * there. Now:
 * - `pending` (which hides the construct until checked) is true only for records that were neither read live in this
 *   session (`trusted`: the map's own records, which the map just read under the current read policy, and a live
 *   build's Memory reads) nor confirmed by an earlier check. Reopened saved constructs still wait for their check;
 *   restored session drafts keep their own gate in NodeStudio.
 * - A recheck after an invalidation runs in the background; what is shown stays until a definite denial. Invalidations
 *   coalesce, and a write during a check schedules one more check instead of restarting it.
 * - A busy or offline server never hides shown content; it only blocks content that has not been checked yet. */
export function useSavedConstructAccess(pointer:NodeConstructLaunch|undefined,active:boolean,recordIds:readonly string[]=[],captures:readonly SplatCapture[]=[],trusted:ReadonlySet<string>=new Set()){
 const [blocked,setBlocked]=useState(''),[revision,setRevision]=useState(0),[verifiedEpoch,setVerifiedEpoch]=useState(0);
 // Confirmed readable by a completed check (or by NodeStudio's own restore check), until a denial.
 const verified=useRef(new Set<string>()),verifiedCaptures=useRef(new Set<string>());
 const trustedRef=useRef(trusted);trustedRef.current=trusted;
 // After a denial, live reads are no longer taken on trust until a check passes again.
 const distrust=useRef(false);
 // A Retry (or a save) asks for one full recheck, not a full recheck on every later dependency change.
 const handledRevision=useRef(0);
 // While nothing is shown there is no recheck, so a Memory write makes earlier answers stale.
 const activeRef=useRef(active);activeRef.current=active;
 useEffect(()=>{
  const stale=()=>{if(!activeRef.current){verified.current.clear();verifiedCaptures.current.clear();}};
  window.addEventListener('world-memory:invalidated',stale);
  return()=>window.removeEventListener('world-memory:invalidated',stale);
 },[]);
 const recordId=pointer?.recordId,sourceId=pointer?.sourceId;
 const dependencies = useMemo(() => active ? JSON.stringify([...new Set(recordIds)].sort()) : '[]', [recordIds, active]);
 const ids = useMemo(() => JSON.parse(dependencies) as string[], [dependencies]);
 const captureKey=JSON.stringify(captures.map(c=>({originalId:c.originalId,sha256:c.sha256,bytes:c.bytes})));
 const known=(id:string)=>verified.current.has(id)||(!distrust.current&&trustedRef.current.has(id));
 const unchecked=(ids:readonly string[])=>ids.filter(id=>!known(id));
 useEffect(()=>{
  setBlocked('');
  if(!active||(!recordId&&!recordIds.length&&!captures.length))return;
  let disposed=false,running=false,dirty=false,firstDirtyAt=0;
  let timer:ReturnType<typeof setTimeout>|undefined,reader:AbortController|undefined;
  const captureList=JSON.parse(captureKey) as SplatCapture[];
  /** `full` rechecks every dependency (after an invalidation); otherwise only what is not yet known to be readable. */
  const check=async(full:boolean)=>{
   if(running){dirty=true;return;}
   running=true;
   const readIds=full?ids:unchecked(ids),readCaptures=full?captureList:captureList.filter(c=>!verifiedCaptures.current.has(captureKeyOf(c)));
   const firstCheck=readIds.some(id=>!known(id))||readCaptures.some(c=>!verifiedCaptures.current.has(captureKeyOf(c)));
   try{
    for(let attempt=0;!disposed;){
     reader=new AbortController();
     const timeout=setTimeout(()=>reader?.abort(),20000);
     try{
      await verifyConstructReadAccess(recordId?[recordId,...readIds]:readIds,reader.signal,fetch,recordId&&sourceId?{recordId,sourceId}:undefined);
      await verifyCaptureReadAccess(readCaptures,reader.signal);
      if(disposed)return;
      readIds.forEach(id=>verified.current.add(id));readCaptures.forEach(c=>verifiedCaptures.current.add(captureKeyOf(c)));
      distrust.current=false;setBlocked('');setVerifiedEpoch(value=>value+1);
      return;
     }catch(error){
      if(disposed)return;
      if(error instanceof ConstructAccessDenied){verified.current.clear();verifiedCaptures.current.clear();distrust.current=true;setBlocked(error.message);return;}
      // A timeout or a busy server is retried twice (bounded). After that, content already shown stays shown and the
      // next invalidation or Retry checks again; content not yet checked reports an unfinished check, never lost access.
      if(attempt<RETRY_DELAYS.length){await new Promise(resolve=>setTimeout(resolve,RETRY_DELAYS[attempt++]));continue;}
      if(firstCheck)setBlocked('The source access check did not finish because the app is busy. Your construct is safe. Retry in a moment.');
      return;
     }finally{clearTimeout(timeout);}
    }
   }finally{
    running=false;
    if(dirty&&!disposed){dirty=false;schedule();}
   }
  };
  const schedule=()=>{
   if(disposed)return;
   const now=Date.now();if(!firstDirtyAt)firstDirtyAt=now;
   if(timer)clearTimeout(timer);
   timer=setTimeout(()=>{timer=undefined;firstDirtyAt=0;void check(true);},Math.max(0,Math.min(RECHECK_QUIET_MS,firstDirtyAt+RECHECK_MAX_WAIT_MS-now)));
  };
  const changed=()=>{if(running)dirty=true;else schedule();};
  window.addEventListener('world-memory:invalidated',changed);
  // New dependencies: check only what is not yet known to be readable. The map's own records need no request at all.
  const full=revision!==handledRevision.current;handledRevision.current=revision;
  if(full||recordId||unchecked(ids).length||captureList.some(c=>!verifiedCaptures.current.has(captureKeyOf(c))))void check(full);
  return()=>{disposed=true;if(timer)clearTimeout(timer);reader?.abort();window.removeEventListener('world-memory:invalidated',changed);};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[recordId,sourceId,active,revision,dependencies,captureKey]);
 // Camera, composer and drawing updates can render Studio repeatedly with
 // tens of thousands of unchanged references. Every trust or verification
 // change still invalidates this scan; render-only updates reuse its result.
 const pending=useMemo(()=>active&&!blocked&&(ids.some(id=>!known(id))||captures.some(c=>!verifiedCaptures.current.has(captureKeyOf(c)))),
  [active,blocked,ids,captureKey,trusted,verifiedEpoch]);
 return {blocked,pending,recheck:()=>setRevision(value=>value+1),
  /** Records the caller has just checked itself (NodeStudio's restore gate), so they are not checked twice. */
  remember:(ids:readonly string[])=>{ids.forEach(id=>verified.current.add(id));setVerifiedEpoch(value=>value+1);}};
}
