import {useSyncExternalStore} from 'react';
import type {SavedResearchConversation} from '../../../shared/researchConversations';
const key='gods-eye:active-investigation';let id='';try{id=localStorage.getItem(key)||'';}catch{}
let value:{id:string;chat?:SavedResearchConversation}={id};
export const investigationSelection=()=>value;
export function selectInvestigation(id:string,chat?:SavedResearchConversation){value={id,chat};try{id?localStorage.setItem(key,id):localStorage.removeItem(key);}catch{}window.dispatchEvent(new Event('gods-eye:scope-selection'));}
export function onInvestigationSelection(listener:()=>void){window.addEventListener('gods-eye:scope-selection',listener);return()=>window.removeEventListener('gods-eye:scope-selection',listener);}
window.addEventListener('storage',event=>{if(event.key===key)selectInvestigation(event.newValue||'');});
export function useActiveInvestigationId(){return useSyncExternalStore(onInvestigationSelection,()=>value.id);}
export function openInvestigationWorkspace(chat?:SavedResearchConversation){if(chat)selectInvestigation(chat.id,chat);window.dispatchEvent(new Event('gods-eye:open-investigation'));}
