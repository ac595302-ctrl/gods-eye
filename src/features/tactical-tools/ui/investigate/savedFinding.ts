import {receiveAppRecord} from '../../../../platform/memory/adapter/appDataReceiver';
import {TOOL_IDS,type ToolId,type ToolResult} from '../../contracts/investigate';

/** A saved Tactical Tools finding to open again (18 Dec 2026). Unified Files hands over the record, the source that
 * holds the result and the result's payload name; the result is read back from Unified Memory as it was saved. */
export interface SavedFindingRef{recordId:string;sourceId:string;namespace:string;tool:ToolId;subject:string}
const RESULT_NAME=/^investigation-result-[a-f0-9]{24}$/;
const text=(value:unknown,max:number)=>typeof value==='string'&&value.length>0&&value.length<=max?value:undefined;

export function parseSavedFindingLaunch(value:unknown):SavedFindingRef|null{
 const launch=value&&typeof value==='object'?(value as {finding?:unknown}).finding:undefined;
 if(!launch||typeof launch!=='object')return null;
 const ref=launch as Record<string,unknown>,recordId=text(ref.recordId,300),sourceId=text(ref.sourceId,256),namespace=text(ref.namespace,80),subject=text(ref.subject,400);
 const tool=(TOOL_IDS as readonly unknown[]).includes(ref.tool)?ref.tool as ToolId:undefined;
 return recordId&&sourceId&&namespace&&RESULT_NAME.test(namespace)&&tool&&subject?{recordId,sourceId,namespace,tool,subject}:null;
}

/** The saved result, or null when it is not a result this build can draw. */
export function decodeSavedResult(payload:unknown):ToolResult|null{
 if(!payload||typeof payload!=='object')return null;
 const value=payload as Record<string,unknown>;
 if(!(TOOL_IDS as readonly unknown[]).includes(value.tool)||!text(value.subject,400)||!text(value.title,400)||typeof value.summary!=='string'||!text(value.retrievedAt,40))return null;
 for(const key of ['sections','sources','failed','entities','links'] as const)if(!Array.isArray(value[key]))return null;
 return value as unknown as ToolResult;
}

export async function readSavedFinding(ref:SavedFindingRef,signal?:AbortSignal):Promise<ToolResult>{
 const received=await receiveAppRecord({recordId:ref.recordId,sourceId:ref.sourceId,namespace:ref.namespace,title:''},decodeSavedResult,signal);
 if(received.status!=='received')throw Error(received.message);
 return received.value;
}
