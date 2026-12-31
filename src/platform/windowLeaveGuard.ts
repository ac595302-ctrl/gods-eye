/** Synchronous, session-only guards for an active feature moving between route
 * and floating hosts. A transition must preserve its draft before React renders
 * the replacement host; passive unmount cleanup is too late for that read. */
const guards=new Map<string,Set<()=>boolean>>();
export function guardFeatureHostTransition(feature:string,prepare:()=>boolean){
 const group=guards.get(feature)||new Set<()=>boolean>();group.add(prepare);guards.set(feature,group);
 return ()=>{group.delete(prepare);if(!group.size)guards.delete(feature);};
}
export function prepareFeatureHostTransition(feature:string):boolean{
 for(const prepare of guards.get(feature)||[])if(!prepare())return false;
 return true;
}

/** Asked only when a window closes, for typed input that closing would drop (opening or moving a window drops nothing).
 * Register only while there is such input; `ask` returns false to keep the window. */
const closeGuards=new Map<string,()=>boolean>();
export function guardWindowClose(windowId:string,ask:()=>boolean){
 closeGuards.set(windowId,ask);
 return ()=>{if(closeGuards.get(windowId)===ask)closeGuards.delete(windowId);};
}
export const hasWindowCloseGuard=(windowId:string)=>closeGuards.has(windowId);
export const confirmWindowClose=(windowId:string)=>closeGuards.get(windowId)?.()!==false;
