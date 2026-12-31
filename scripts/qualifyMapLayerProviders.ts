/** Public provider sample qualification in an isolated, guarded local server. No operator DB,
 * native models, mailbox grants, source ingestion, media playback or new credentials. */
import express from 'express';import Database from 'better-sqlite3';import crypto from 'node:crypto';import fs from 'node:fs/promises';
import {registerWorldMapProxyRoutes} from '../src/features/world-map/server/proxyRoutes';
import {registerWorldViewProviderRoutes} from '../src/features/world-map/server/providers';
import {createTrafficCameraRuntime} from '../src/features/world-map/server/cameras/runtime';
import {createFixedProxy} from '../src/features/world-map/server/fixedProxy';
import {safeExternalFetch} from '../src/platform/network/server/safeExternalFetch';
import {readLimitedText,readLimitedArrayBuffer} from '../src/features/article-reader/server/networkHelpers';
import {readBoundedNewsJson} from '../src/features/global-feed/server/ingestion/network/newsResponseBody';
import {sanitizeProxyPath,parseCsvRecords} from '../src/features/world-map/server/proxyInput';
import {MAP_LAYERS} from '../src/features/world-map/ui/layerRegistry';import {MAP_POINT_ADAPTERS,validMapCoordinate} from '../src/features/world-map/ui/layerAdapters';
import {parseConditionPayload} from '../src/features/world-map/ui/conditionPayloads';import {runPool} from '../src/utils/asyncPool';
if(!process.argv.includes('--public-samples'))throw Error('Explicit --public-samples is required.');
const app=express(),db=new Database(':memory:'),token=crypto.randomUUID();const guard:express.RequestHandler=(req,res,next)=>req.get('X-Qualification-Owner')===token?next():void res.status(403).end();
// Existing process environment only. No config/key file reads or credential provisioning.
const env=(...names:string[])=>names.map(name=>process.env[name]).find(Boolean)||'';
const proxyFixedUpstream=createFixedProxy({safeExternalFetch,readLimitedText,readLimitedArrayBuffer});
registerWorldMapProxyRoutes(app,{expensiveApiLimiter:guard,requireSensitiveRead:guard,getEnv:env,safeExternalFetch,readLimitedText,parseCsvRecords,sanitizeProxyPath,proxyFixedUpstream});
registerWorldViewProviderRoutes(app,{guard,limiter:guard,env,db});
const cameras=createTrafficCameraRuntime({getEnv:env,safeExternalFetch,readLimitedJson:readBoundedNewsJson,readLimitedArrayBuffer});cameras.register(app,{expensiveApiLimiter:guard,requireSensitiveRead:guard});
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));const port=(server.address() as {port:number}).port;
const providers=[...new Set(MAP_LAYERS.flatMap(layer=>layer.providers||[]))],date=new Date(Date.now()-10*86400000).toISOString().slice(0,10);
const probes=[...Object.entries(MAP_POINT_ADAPTERS).map(([id,adapter])=>({id,path:adapter.path,kind:'point',normalize:adapter.normalize})),{id:'txdot',path:'/api/txdot/districts',kind:'district',normalize:undefined},...providers.map(id=>({id,path:'/api/public-traffic-cameras?providers='+encodeURIComponent(id)+'&limit=1',kind:'camera',normalize:undefined})),{id:'weatherTimeline',path:'/api/world-view/weather?lat=30.267&lng=-97.743&mode=forecast',kind:'weather',normalize:undefined},{id:'weatherHistory',path:'/api/world-view/weather?lat=30.267&lng=-97.743&mode=reanalysis&date='+date,kind:'weather',normalize:undefined},...['flow','incidents'].map(kind=>({id:'tomtom'+(kind==='flow'?'Flow':'Incidents'),path:'/api/world-view/traffic?lat=30.267&lng=-97.743&kind='+kind,kind:'traffic',normalize:undefined}))];
const onlyArg=process.argv.find(value=>value.startsWith('--only=')),onlyIds=onlyArg?.slice(7).split(',');
if(onlyIds?.some(id=>!probes.some(probe=>probe.id===id)))throw Error('Unknown registered probe selection.');
const selectedProbes=onlyIds?probes.filter(probe=>onlyIds.includes(probe.id)):probes;
const results:Record<string,unknown>[]=[];
try{await runPool(selectedProbes,2,async probe=>{const start=Date.now();try{const response=await fetch('http://127.0.0.1:'+port+probe.path,{headers:{'X-Qualification-Owner':token},signal:AbortSignal.timeout(45000)});const raw=await response.text();let payload:any;try{payload=JSON.parse(raw);}catch{results.push({id:probe.id,status:'invalid-json',http:response.status,contentType:response.headers.get('content-type'),ms:Date.now()-start});console.log(probe.id+': invalid-json');return;}
 let status='ready',count=0,message='';if(!response.ok)status=[401,403].includes(response.status)||/key|configured|credentials/i.test(payload.error||'')?'credentials':'error';else if(probe.kind==='camera'){const provider=payload.providers?.find((row:any)=>row.id===probe.id);status=provider?.status==='missing-key'?'credentials':provider?.status==='ok'?'ready':'error';message=String(provider?.error||'').slice(0,400);count=(payload.cameras||[]).filter((row:any)=>validMapCoordinate(row.latitude,row.longitude)).length;}else if(probe.normalize)count=probe.normalize(payload).length;else if(probe.kind==='district')count=Array.isArray(payload)?payload.length:0;else if(probe.kind==='weather')count=parseConditionPayload('weather',payload).frames.length;else if(probe.kind==='traffic')count=parseConditionPayload('traffic',payload).features.length;
 if(status==='ready'&&!count)status='empty';results.push({id:probe.id,status,count,...(message?{message}:{}),http:response.status,ms:Date.now()-start});console.log(probe.id+': '+status+' ('+count+')');}catch{results.push({id:probe.id,status:'error',ms:Date.now()-start});console.log(probe.id+': error');}});
 await fs.writeFile('output/ask-ai-repair/'+(onlyIds?'oct12-map-public-provider-focused-results.json':'oct12-map-public-provider-results.json'),JSON.stringify({at:new Date().toISOString(),scope:'Exact registered production adapters in isolated guarded server; public sample location Austin, no camera-media fetches/private reads/profile writes. Process-environment credential availability may differ from installed app.',registeredLayers:MAP_LAYERS.length,results,unconnected:MAP_LAYERS.filter(layer=>layer.unavailableReason).map(layer=>({id:layer.id,reason:layer.unavailableReason}))},null,2));
}finally{await new Promise<void>(resolve=>server.close(()=>resolve()));cameras.clearCaches();db.close();}
