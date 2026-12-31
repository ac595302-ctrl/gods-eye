import type {DeskReference,GraphReference} from './graphReference';

// UI interlock only. This is never a grant or source of read authority.
// The server deletes the positive permit before removal is allowed locally.
const retired=new Map<string,number>();
export function noteDeskWithdrawal(ref:DeskReference){
  const now=Date.now();
  for(const [key,until] of retired)if(until<=now)retired.delete(key);
  if(retired.size>=1024)retired.delete(retired.keys().next().value!);
  retired.set(ref.permit,ref.until);
}
export function keepsDeskEvidence(before:readonly GraphReference[]|undefined,after:readonly GraphReference[]|undefined){
  return !before?.some(ref=>ref.version===2&&ref.until>Date.now()&&!retired.has(ref.permit)&&
    !after?.some(r=>r.version===2&&r.permit===ref.permit&&r.documentId===ref.documentId&&r.elementId===ref.elementId&&
      r.kind===ref.kind&&r.sealed===ref.sealed&&r.until===ref.until));
}
export function keepsDeskWorksheets(before:readonly {graphReference?:GraphReference}[],after:readonly {graphReference?:GraphReference}[]|undefined){
  if(!after)return true;
  const refs=(sheets:readonly {graphReference?:GraphReference}[])=>sheets.flatMap(s=>s.graphReference?[s.graphReference]:[]);
  return keepsDeskEvidence(refs(before),refs(after));
}
