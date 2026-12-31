import {createHash} from 'node:crypto';
import {z} from 'zod';
import {canonicalParentPinSchema} from '../../../shared/canonicalParentPins';

const hex=z.string().regex(/^[0-9a-f]{64}$/);
const id=z.string().min(1).max(240);
const origin=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('upload')}).strict(),
 z.object({kind:z.literal('url'),requested:hex,final:hex}).strict(),
 z.object({kind:z.literal('original'),originalId:id}).strict(),
]);
export const acquisition=z.object({
 version:z.literal(1),sha256:hex,bytes:z.number().int().positive().max(32*1024*1024),origin,
 // A host-selected association is stable. Its particular edition is not.
 association:z.object({objectId:id,sourceId:id}).strict().optional(),
}).strict();
export type LensAcquisition=z.infer<typeof acquisition>;
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unavailable=()=>Object.assign(Error('This picture or its access changed. Reopen it from its source.'),{statusCode:409});
export function lensAddressKey(raw:string){
 const url=new URL(raw);
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw unavailable();
 url.hash='';
 return digest(url.href);
}
/** For server-resolved acquisitions only. A content hash or the key returned
 * here is not a grant. Never accept a caller-supplied binding as authority. */
export function lensFindingKey(context:LensAcquisition){
 const c=acquisition.parse(context);
 if(c.origin.kind==='upload'&&c.association)throw unavailable();
 return 'lens:v5:'+digest(c);
}
export type LensOwnerWitness={
 parent:z.infer<typeof canonicalParentPinSchema>;
 sourceProofs:{sourceId:string;generation:number;policyRevision:string;grantDigest:string}[];
};
/** Call after the host has independently checked current application, action,
 * expiry and all parents. This function only compares verified witnesses. */
export function lensEditionKey(context:LensAcquisition,owner?:LensOwnerWitness){
 const key=lensFindingKey(context),bound=context.association;
 if(!bound){if(owner)throw unavailable();return digest([key]);}
 if(!owner)throw unavailable();
 const parent=canonicalParentPinSchema.parse(owner.parent);
 const rows=z.array(z.object({sourceId:id,generation:z.number().int().nonnegative(),policyRevision:id,grantDigest:hex}).strict()).min(1).max(2000).parse(owner.sourceProofs);
 const byId=new Map(rows.map(row=>[row.sourceId,row]));
 if(byId.size!==rows.length||byId.size!==parent.sources.length||parent.objectId!==bound.objectId||!byId.has(bound.sourceId))throw unavailable();
 const ordered=parent.sources.map(({sourceId,version})=>{
  const proof=byId.get(sourceId);
  if(!proof)throw unavailable();
  return [sourceId,version,proof.generation,proof.policyRevision,proof.grantDigest] as const;
 }).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 return digest([key,parent.revision,ordered]);
}
