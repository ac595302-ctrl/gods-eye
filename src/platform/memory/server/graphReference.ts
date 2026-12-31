import type {Express,RequestHandler} from 'express';
import {z} from 'zod';
import {createHttpRequestLifetime} from '../../../server/httpRequestLifetime';
import {graphHandoffRequestSchema,graphHandoffVerification} from '../../../shared/graphHandoff';
import {ordinaryGraphReferenceSchema as graphReferenceSchema,graphBindingSchema,sameGraphBinding,type GraphBinding} from '../../../shared/graphReference';
import {encryptLocalBytes,decryptLocalBytes,hasLocalVaultKey,LocalVaultUnavailable} from '../../workspace/server/workspaceStore';
import type {WorldMemoryReadService} from './worldMemoryReadService';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import {GraphRefusal,requireGraphInput} from './graphSelectionProof';

const operation=z.discriminatedUnion('action',[
  z.object({action:z.literal('seal'),binding:graphBindingSchema,confirm:z.literal(true),
    selection:graphHandoffRequestSchema}).strict(),
  z.object({action:z.literal('open'),binding:graphBindingSchema,reference:graphReferenceSchema}).strict(),
]);
const purpose=(target:GraphBinding)=>JSON.stringify(['gods-eye.graph-reference.v1',target.kind,target.documentId,target.elementId]);
const max=96*1024;
function pack(target:GraphBinding,value:unknown){
  const data=Buffer.from(JSON.stringify(value),'utf8');
  requireGraphInput(data.length+28<=max*3/4,422);
  const {iv,tag,ciphertext}=encryptLocalBytes(data,purpose(target),'existing-only');
  return graphReferenceSchema.parse({...target,version:1,sealed:Buffer.concat([iv,tag,ciphertext]).toString('base64url')});
}
function unpack(target:GraphBinding,sealed:string){
  const data=Buffer.from(sealed,'base64url');
  requireGraphInput(data.toString('base64url')===sealed&&data.length>28);
  const text=decryptLocalBytes({iv:data.subarray(0,12),tag:data.subarray(12,28),ciphertext:data.subarray(28)},purpose(target),'existing-only');
  return graphHandoffRequestSchema.parse(JSON.parse(text.toString('utf8')));
}
// Local document owner stores only the encrypted verifier. Never accept a free-form
// payload, persist display rows, issue an export or mutate a report/worksheet here.
export function registerGraphReferenceRoute(app:Express,read:RequestHandler,mutate:RequestHandler,
  store:IntelRuntimeStore,reads:WorldMemoryReadService){
  const desk=store.documentAuthority(reads,{
    seal(data,context){
      const {iv,tag,ciphertext}=encryptLocalBytes(data,context,'existing-only');
      return Buffer.concat([iv,tag,ciphertext]);
    },
    open(data,context){
      return decryptLocalBytes({iv:data.subarray(0,12),tag:data.subarray(12,28),ciphertext:data.subarray(28)},context,'existing-only');
    },
  });
  app.post('/api/world-memory/graph-reference',read,mutate,async(req,res)=>{
    const life=createHttpRequestLifetime(req,res);
    res.setHeader('Cache-Control','private, no-store');
    try{
      requireGraphInput(!/^Bearer gek_v1\./i.test(req.get('authorization')||''),403);
      if(typeof req.body?.action==='string'&&req.body.action.startsWith('desk-')){
        if(req.body.action!=='desk-revoke')requireGraphInput(hasLocalVaultKey(),503);
        const result=await desk(req.body,life.signal);
        life.signal.throwIfAborted();
        return void res.json(result);
      }
      const parsed=operation.safeParse(req.body);
      requireGraphInput(parsed.success,400);
      const input=parsed.data,target=input.binding;
      requireGraphInput(hasLocalVaultKey(),503);
      if(input.action==='open')requireGraphInput(sameGraphBinding(target,input.reference),403);
      const expected=input.action==='seal'?input.selection:unpack(target,input.reference.sealed);
      requireGraphInput(expected.origin==='neural-map'&&expected.destination==='report-studio'&&
        expected.consumer===target.kind&&expected.stage==='verify'&&expected.purpose==='display',403);
      // The same bounded graph lane checks the complete current snapshot. If a
      // mutation overtakes the read, retry the exact proof once, never the head.
      for(let attempt=0;attempt<2;attempt++){
        life.signal.throwIfAborted();
        const stamp=store.graphReadStamp();
        const result=await reads.graphSelection(expected,life.signal);
        life.signal.throwIfAborted();
        if(!result.ok)throw new GraphRefusal(result.status);
        const graph=result.value;
        requireGraphInput(graph.consumer===target.kind&&graph.proofDigest===expected.proofDigest&&graph.stage==='verify');
        if(stamp!==store.graphReadStamp()||graph.graphRevision!==store.getWorldMemoryGraphRevision())continue;
        requireGraphInput(!graph.expiresAt||Date.parse(graph.expiresAt)>Date.now());
        if(input.action==='seal')return void res.json(pack(target,graphHandoffVerification(graph)));
        return void res.json(graph);
      }
      throw new GraphRefusal();
    }catch(error){
      if(!life.signal.aborted){
        const status=error instanceof LocalVaultUnavailable?503:error instanceof GraphRefusal?error.status:409;
        const reason=status===422?'Choose a smaller selection.':status===503?'Local protected storage is unavailable.':
          status===403?'This operation is not permitted for this selection.':'This reference changed or is unavailable.';
        res.status(status).json({error:reason});
      }
    }finally{life.dispose();}
  });
}
