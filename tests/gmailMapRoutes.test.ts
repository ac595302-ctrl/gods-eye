import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createConnectorEvidenceService} from '../src/features/external-apps/server/connectors/connectorEvidenceService';
import {registerGmailMapRoutes} from '../src/features/external-apps/server/connectors/gmailMapRoutes';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gmail-map-qualification-'));
const previous=process.env.GODS_EYE_DATA_DIR;process.env.GODS_EYE_DATA_DIR=dir;
const {ConnectorStore}=await import('../src/features/external-apps/server/connectors/connectorStore');
const store=new ConnectorStore(':memory:');store.setGmailReadsEnabled(true);
const rows=new Map<string,any>();let current={accountId:'operator@example.test',generation:'one',scopes:['https://www.googleapis.com/auth/gmail.readonly']};
const key='disposable-gmail-map-identity-key-32-bytes';
const authority:any={getWorldMemoryStorageInfo:()=>({encryptionState:'encrypted',keySource:'environment'}),listWorldMemorySources:()=>({sources:[...rows.values()],total:rows.size}),getWorldMemorySourceById:(id:string)=>rows.get(id)||null,
  ingestWorldMemoryEnvelopeV2:(envelope:any)=>{const p=envelope.packet,d=envelope.delivery;rows.set(p.id,{...p,deletedAt:null,createdAt:new Date().toISOString(),quarantineStatus:'clear',originClass:envelope.originClass,projectionPolicy:'observations_only',metadata:{...p.metadata,policyEnvelope:p.policy,worldMemoryDelivery:{...d}}});return {outcome:'created',receipt:{...d,id:'receipt',sourceIds:[p.id],producerId:envelope.producerId,originClass:envelope.originClass,projectionPolicy:'observations_only',idempotencyKey:envelope.idempotencyKey,status:'completed',effectCounts:{sources:1,candidateObjects:0,candidateRelations:0}},replayed:false};},deleteWorldMemorySource:()=>({})};
const service=createConnectorEvidenceService({identityKey:key,worldMemory:authority,authorizeConnection:()=>true});
const item:any={connectorId:'gmail',accountId:current.accountId,connectionGeneration:current.generation,remoteId:'message-1',title:'Private subject',text:'Saved private evidence',contentFormat:'text/plain',observedAt:new Date().toISOString(),sourceRevisionNumber:1};
const preview=service.preview({principal:{kind:'operator'},item,retention:'30_days'});
const receipt=service.save({principal:{kind:'operator'},item,retention:'30_days',previewDigest:preview.previewDigest,confirmed:true});
const source=rows.get(receipt.sourceId);const body={sourceId:receipt.sourceId,messageId:item.remoteId,contentRevision:preview.contentRevision,label:'Private reviewed map label',location:{lat:0,lng:0},topics:['#AI','ai'],confirmed:true};
const app=express();app.use(express.json());registerGmailMapRoutes(app,{store,key,source:id=>rows.get(id)||null,gateway:{getProviderConnection:()=>current,assertOperator:(req:any)=>{if(req.headers['x-fixture-role']==='agent')throw Object.assign(new Error('Operator required'),{statusCode:403});}} as any,guardRead:(_q,_s,next)=>next(),guardMutation:(_q,_s,next)=>next()});
const server=app.listen(0,'127.0.0.1');await once(server,'listening');const base=`http://127.0.0.1:${(server.address() as any).port}/api/connectors/gmail/map`;
const post=(value=body,headers={})=>fetch(base,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(value)});
const read=async()=>{const response=await fetch(base);return {status:response.status,value:await response.json()};};
try{
 assert.equal((await post()).status,201);let result=await read();assert.equal(result.status,200);assert.equal(result.value.pins.length,1);assert.equal(result.value.pins[0].modelProcessing,'prohibited');assert.equal('messageId' in result.value.pins[0],false);assert.deepEqual(result.value.pins[0].topics,['ai']);
 const raw=(store as any).db.prepare('SELECT envelope FROM connector_gmail_map_grants').get().envelope;assert.equal(raw.includes(body.label),false);assert.equal(raw.includes('location'),false,'private labels and coords are encrypted');
 assert.equal((await post(body,{'x-fixture-role':'agent'})).status,403);assert.equal((await post({...body,location:{lat:'',lng:0}} as any)).status,400);assert.equal((await post({...body,contentRevision:'forged'})).status,409);
 source.quarantineStatus='quarantined';assert.equal((await read()).value.pins.length,0);assert.equal((await post()).status,409);source.quarantineStatus='clear';
 source.deletedAt=new Date().toISOString();assert.equal((await read()).value.pins.length,0);source.deletedAt=null;source.metadata.worldMemoryDelivery.generation++;assert.equal((await read()).value.pins.length,0,'restore never resurrects a retired grant');assert.equal((await post()).status,201);
 source.createdAt='2020-01-01T00:00:00Z';assert.equal((await read()).value.pins.length,0);assert.equal((await post()).status,409);source.createdAt=new Date().toISOString();
 current={...current,generation:'two'};assert.equal((await read()).value.pins.length,0);assert.equal((await post()).status,409);assert.equal((store as any).db.prepare('SELECT COUNT(*) n FROM connector_gmail_map_grants').get().n,0,'obsolete generation payload is retired');current={...current,generation:'one'};
 assert.equal((await post()).status,201);current={...current,scopes:[]};assert.equal((await read()).status,403);
 assert.equal((await fetch(`${base}/${encodeURIComponent(body.sourceId)}`,{method:'DELETE',headers:{'x-fixture-role':'agent'}})).status,403);
 assert.equal((await fetch(`${base}/${encodeURIComponent(body.sourceId)}`,{method:'DELETE'})).status,200,'operator can revoke local storage after loss of Gmail read scope');
 assert.equal((store as any).db.prepare('SELECT COUNT(*) n FROM connector_gmail_map_grants').get().n,0);
 current={...current,scopes:['https://www.googleapis.com/auth/gmail.readonly']};
 assert.equal((await fetch(`${base}/${encodeURIComponent(body.sourceId)}`,{method:'DELETE'})).status,200);assert.equal((await read()).value.pins.length,0);
 await post();store.setGmailReadsEnabled(false);assert.equal((await read()).status,403);assert.equal((store as any).db.prepare('SELECT COUNT(*) n FROM connector_gmail_map_grants').get().n,0,'disabling Gmail clears grants');
 store.setGmailReadsEnabled(true);await post();store.purgeRetainedData(new Date(Date.now()+31*86400_000));assert.equal((store as any).db.prepare('SELECT COUNT(*) n FROM connector_gmail_map_grants').get().n,0,'retention erases encrypted payloads');
}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));store.close();if(previous===undefined)delete process.env.GODS_EYE_DATA_DIR;else process.env.GODS_EYE_DATA_DIR=previous;fs.rmSync(dir,{recursive:true,force:true});}
console.log('Gmail map scope, operator authority, encryption, quarantine, revocation, lifecycle/account generation and expiry passed.');
