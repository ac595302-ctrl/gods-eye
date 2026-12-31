import {appDataSourceId,writeAppMemoryItem,type AppMemoryWriteDeps} from '../../../platform/memory/adapter/appDataAdapter';
import {findRetainedAppRecord} from '../../../platform/memory/adapter/appDataReceiver';
import {retainOriginal} from '../../../platform/workspace/client/originalClient';
import type {RetainedOriginal} from '../../../platform/workspace/shared/originals';
import {checkTimelapseSources} from './timelapseAccess';
import type {TimelapseFile} from './buildTimelapse';

/** Keeps an exported timelapse in Unified Memory: the file as one retained original, and one canonical record that
 * points to it and to the construct and source records it was made from. The record is a derived artifact. */
/** Under the `neural-map` prefix, so the operator's Neural Map contribution switch governs it. */
export const TIMELAPSE_FEATURE='neural-map-timelapses';

export function timelapseRecord(id:string,file:Pick<TimelapseFile,'name'|'provenance'>&{type:string},original:Pick<RetainedOriginal,'id'|'sha256'|'bytes'>,now=Date.now()){
 const {provenance}=file,{construct,output}=provenance,kind=provenance.method==='arrangements'?'arrangements':'construction';
 const title=`Timelapse, ${construct.title} (${kind}, ${output.format.toUpperCase()})`;
 const description=`Derived rendering of the Neural Map construct “${construct.title}”: ${output.seconds} s, ${output.frames} frames, ${output.width}×${output.height}. ${provenance.methodDetail} Not evidence; it does not corroborate its sources.`;
 // Linked back to the saved construct and its records; the host re-resolves their live grants.
 const parents=[...new Set([...(construct.recordId?[construct.recordId]:[]),...provenance.sources.map(source=>source.recordId)])].slice(0,200);
 return {item:{id,type:'node_timelapse',scope:id,timestamp:now,content:{title,summary:description,description,derived:true,originalId:original.id,originalSha256:original.sha256,originalBytes:original.bytes,fileName:file.name,mimeType:file.type,timelapse:provenance}},
  options:{memory:{record:'node_timelapse' as const,...(parents.length?{parentRecordIds:parents}:{}),labels:['Neural Map','Timelapse'],titleFields:['content.title']}},parents};
}

export async function saveTimelapse(file:TimelapseFile,signal:AbortSignal,deps:{retain?:typeof retainOriginal;write?:AppMemoryWriteDeps;find?:typeof findRetainedAppRecord;request?:typeof fetch;waitMs?:number}={}):Promise<{recordId:string;sourceId:string}|{pending:string}>{
 if(!file.provenance.construct.saved||!file.provenance.construct.recordId)throw Error('Save the construct to Unified Memory first, so the video can link to it.');
 const id=`timelapse:${crypto.randomUUID()}`,type=file.blob.type;
 const parents=timelapseRecord(id,{...file,type},{id:'pending',sha256:'',bytes:0}).parents;
 await checkTimelapseSources(parents,'save',signal,deps.request);
 const original=await (deps.retain||retainOriginal)(new File([file.blob],file.name,{type}),signal);
 signal.throwIfAborted();
 const record=timelapseRecord(id,{...file,type},original);
 const result=await writeAppMemoryItem(TIMELAPSE_FEATURE,record.item,record.options,deps.write,signal) as {status?:string;reason?:string};
 // The operator's adapter setting or a canonical owner can decline the write: say so, never "saved".
 if(result?.status==='working-state'||result?.status==='canonical-owner'||result?.status==='not-in-browser')throw Error(`Memory did not accept the video${result.reason?`: ${result.reason}`:'.'} The file stays in Unified Files → Originals.`);
 // Staged is not committed: report success only once the canonical record exists.
 const sourceId=appDataSourceId(TIMELAPSE_FEATURE,id),find=deps.find||findRetainedAppRecord,until=Date.now()+(deps.waitMs??60_000);
 for(;;){
  signal.throwIfAborted();
  const found=await find(sourceId,signal).catch(()=>null);
  if(found)return {recordId:found.recordId,sourceId};
  if(Date.now()>=until)return {pending:'Memory has the video and has not confirmed the record yet. It appears in Unified Files once delivered.'};
  await new Promise(resolve=>setTimeout(resolve,750));
 }
}
