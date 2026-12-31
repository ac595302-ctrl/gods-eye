import { create } from 'zustand';
import { readFullPromptDrafts, writeFullPromptDrafts, fullPromptDraftId, FullPromptDraftError, type FullPromptDraft } from './fullPromptDrafts';
type State = { entries: FullPromptDraft[]; changes: Record<string,FullPromptDraft|null>; initialized: boolean; status: 'saved'|'pending'|'error'; error: string; load(): void; stage(entry: FullPromptDraft): void; discard(entry: Pick<FullPromptDraft,'nodeId'|'role'>): void; flush(): void };
let timer: ReturnType<typeof setTimeout> | undefined;
const message = (error: unknown) => error instanceof FullPromptDraftError ? error.message : 'Prompt recovery storage is unavailable. Keep this view open or download your draft.';
export const useFullPromptDraftStore = create<State>((set,get)=>({
  entries:[],changes:{},initialized:false,status:'saved',error:'',
  load(){if(get().initialized)return;try{set({entries:readFullPromptDrafts(localStorage),initialized:true});}catch(error){set({initialized:true,status:'error',error:message(error)});}},
  stage(entry){get().load();const id=fullPromptDraftId(entry);set(state=>({entries:[...state.entries.filter(item=>fullPromptDraftId(item)!==id),entry],changes:{...state.changes,[id]:entry},status:'pending',error:''}));clearTimeout(timer);timer=setTimeout(()=>get().flush(),350);},
  discard(entry){get().load();const id=fullPromptDraftId(entry);set(state=>({entries:state.entries.filter(item=>fullPromptDraftId(item)!==id),changes:{...state.changes,[id]:null},status:'pending',error:''}));get().flush();},
  flush(){clearTimeout(timer);timer=undefined;if(!Object.keys(get().changes).length)return;try{const entries=writeFullPromptDrafts(localStorage,get().changes);set({entries,changes:{},status:'saved',error:''});}catch(error){set({status:'error',error:message(error)});}},
}));

export function downloadFullPromptDraft(entry: FullPromptDraft) {
  const url=URL.createObjectURL(new Blob([entry.text],{type:'text/plain;charset=utf-8'}));
  const anchor=document.createElement('a');anchor.href=url;anchor.download='intel-prompt-draft-'+entry.nodeId+'-'+entry.role+'.txt';anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
