import { noJson } from './noJson';
/** Client for explicit enrichment of selected articles. Preview and progress spend nothing;
 * only start queues model work, under the server's budgets and usage guard. */
export interface ReaderSelectionPreview{total:number;alreadyAnalysed:number;toAnalyse:number;unavailable:number;batches:number;model:string;effort:string;batchesLeftToday:number;articlesLeftToday:number;withinDailyBudget:boolean}
export interface ReaderSelectionProgress{total:number;done:number;queued:number;running:number;failed:number;unavailable:number;active:boolean;note:string;state:string}
async function call<T>(action:'preview'|'start'|'progress'|'cancel',revisionIds:string[],signal?:AbortSignal):Promise<T>{
 const response=await fetch('/api/connectors/research/reader-analysis/selection/'+action,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({revisionIds}),signal});
 const result=await response.json().catch(noJson);
 if(!response.ok)throw Error(result.error||'Enrichment is unavailable right now.');
 return result as T;
}
export const previewReaderSelection=(ids:string[],signal?:AbortSignal)=>call<ReaderSelectionPreview>('preview',ids,signal);
export const startReaderSelection=(ids:string[])=>call<ReaderSelectionProgress>('start',ids);
export const readReaderSelection=(ids:string[],signal?:AbortSignal)=>call<ReaderSelectionProgress>('progress',ids,signal);
export const cancelReaderSelection=(ids:string[])=>call<ReaderSelectionProgress>('cancel',ids);
