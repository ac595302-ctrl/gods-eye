import {contextCheckBaseline,type InvestigationCheck} from '../../../shared/investigationChecks';
import type {InvestigationContext} from '../../../shared/investigationContext';
export type ContextCheck=InvestigationCheck;
/** Explicit, current policy-bound reads only. A corpus revision is never a source-change signal. */
export async function checkInvestigationContext(context:InvestigationContext,signal:AbortSignal):Promise<ContextCheck>{
 const receipt={checkedAt:new Date().toISOString(),baseline:contextCheckBaseline(context)};
 const readSignal=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
 try{
  if(context.kind==='artifact'){
   const response=await fetch('/api/analytics/outputs/check',{method:'POST',signal:readSignal,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(context)});if(!response.ok)throw Error();const value=await response.json();if(value.check?.baseline!==receipt.baseline)throw Error();return value.check;
  }
  if(context.kind==='analytics'){
   const response=await fetch('/api/analytics/sources/'+encodeURIComponent(context.sourceId),{signal:readSignal,credentials:'same-origin',cache:'no-store',redirect:'error'});if(!response.ok)throw Error();const {source}=await response.json();
   if(source?.id!==context.sourceId||!/^[a-f0-9]{64}$/.test(source.sourceRevision))throw Error();
   const currentVersion=context.evidenceRevision?source.evidenceRevision:source.sourceRevision;if(!/^[a-f0-9]{64}$/.test(currentVersion))throw Error();
   const changed=currentVersion!==(context.evidenceRevision||context.sourceRevision)||Boolean(source.admission?.withdrawnAt)!==Boolean(context.withdrawn);
   return {...receipt,observedVersion:currentVersion+':'+(source.admission?.withdrawnAt?'withdrawn':'active'),state:changed?'changed':'unchanged',detail:changed?'Retained version, tracked extraction/review or contribution changed since pinning.':context.evidenceRevision?'Retained original, extraction/review and contribution match the pinned receipt.':'Retained original and contribution match. Re-pin to track extraction and prepared-record changes too.'};
  }
  if(context.kind==='memory'&&context.textRevision){
   const response=await fetch('/api/connectors/research/memory/read',{method:'POST',signal:readSignal,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:context.objectId,scope:{},textOffset:0})});if(!response.ok)throw Error();const value=await response.json();if(value.object?.id!==context.objectId||!/^[a-f0-9]{64}$/.test(value.textPage?.revision))throw Error();
   return {...receipt,observedVersion:value.textPage.revision,state:value.textPage.revision===context.textRevision?'unchanged':'changed',detail:'Compares this record’s text and review state. Relationships and other corpus changes are not included.'};
  }
  return {...receipt,state:'untracked',detail:context.kind==='article'?'Publisher version is not retained in this bookmark. Open Reader to inspect the current page.':context.kind==='market'?'Symbol and explicit time range retained. Live quote changes are not evidence revisions.':'No source-specific version was captured. Re-pin after inspecting the current source.'};
 }catch(error){if(signal.aborted)throw error;return {...receipt,state:'unavailable',detail:'Source unavailable or outside the current read policy. The bookmark grants no additional access.'};}
}
