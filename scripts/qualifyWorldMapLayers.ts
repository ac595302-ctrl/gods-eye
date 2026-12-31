/** Read-only, sample-sized live provider check. No account content, ingestion or credentials printed. */
import {MAP_LAYERS} from '../src/features/world-map/ui/layerRegistry';
import {MAP_POINT_ADAPTERS,validMapCoordinate} from '../src/features/world-map/ui/layerAdapters';
import {runPool} from '../src/utils/asyncPool';

const base='http://127.0.0.1:3000';
const providers=[...new Set(MAP_LAYERS.flatMap(layer=>layer.providers||[]))];
const probes=[
  ...Object.entries(MAP_POINT_ADAPTERS).map(([id,adapter])=>({id,path:adapter.path,kind:'points',normalize:adapter.normalize})),
  {id:'txdot',path:'/api/txdot/districts',kind:'districts',normalize:undefined},
  ...providers.map(id=>({id,path:`/api/public-traffic-cameras?providers=${encodeURIComponent(id)}&limit=1`,kind:'cameras',normalize:undefined})),
];
const results:Record<string,unknown>[]=[];
await runPool(probes,2,async probe=>{
  const start=performance.now();
  try {
    const response=await fetch(new URL(probe.path,base),{signal:AbortSignal.timeout(90_000)});
    const payload=await response.json();
    let status='ok',count=0;
    if(!response.ok) status=/not configured|missing.?key|credentials/i.test(String(payload?.error||''))||[401,403].includes(response.status)?'credentials':'error';
    else if(probe.kind==='cameras') {
      const provider=payload.providers?.find((row:any)=>row.id===probe.id);
      status=provider?.status==='missing-key'?'credentials':provider?.status==='ok'?'ok':'error';
      const rows=(payload.cameras||[]).filter((row:any)=>validMapCoordinate(row.latitude,row.longitude));
      count=rows.length;
      if(status==='ok'&&count===0)status='empty';
    } else if(probe.kind==='districts') {
      count=Array.isArray(payload)?payload.length:0;
      if(!count)status='error';
    } else if(probe.normalize) {
      const rows=probe.normalize(payload);
      count=rows.filter((row:any)=>validMapCoordinate(row.lat,row.lng)).length;
      if(!count)status='empty';
    }
    results.push({id:probe.id,status,http:response.status,count,ms:Math.round(performance.now()-start),kind:probe.kind});
  } catch(error) {results.push({id:probe.id,status:'error',message:error instanceof Error?error.message:'Provider unavailable',ms:Math.round(performance.now()-start),kind:probe.kind});}
});
console.log(JSON.stringify({checkedAt:new Date().toISOString(),registeredControls:MAP_LAYERS.length,scope:'public sample reads only; camera images/video, all feed sources and private Gmail are not implied',results:results.sort((a,b)=>String(a.id).localeCompare(String(b.id)))},null,2));
