import assert from 'node:assert/strict';
import type {DossierData} from '../src/types/intel';
import {legacyDossierArchivePacketSchema,legacyDossierArchiveNamespace,type LegacyDossierReceipt} from '../src/shared/legacyDossierArchive';
import {prepareLegacyDossierArchive,retainLegacyDossier} from '../src/features/report-studio/runtime/legacyDossierRetention';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

const owner={id:'legacy-session-a',updatedAt:123456};
const data={
 profile:{name:'Same name',narrativeSummary:'Private notes',api_key:'fixture credential'},
 network:[{name:'Another person',relation:'Unreviewed'}],
 timeline:[{date:'unknown',event:'Unreviewed assertion',source:'Legacy analysis'}],
 digitalFootprint:{platforms:['out-of-scope data']},
} as unknown as DossierData;
const first=await prepareLegacyDossierArchive(owner,data);
assert.deepEqual(first,await prepareLegacyDossierArchive(owner,data));
const another=await prepareLegacyDossierArchive({...owner,id:'legacy-session-b'},data);
assert.notEqual(another.packet.id,first.packet.id);
const next=await prepareLegacyDossierArchive({...owner,updatedAt:owner.updatedAt+1},{
 ...data,profile:{...data.profile,narrativeSummary:'Private changed notes'}});
assert.equal(next.packet.id,first.packet.id);
assert.notEqual(next.archive.sha256,first.archive.sha256);
assert.notEqual(legacyDossierArchiveNamespace(next.archive.sha256),legacyDossierArchiveNamespace(first.archive.sha256));
assert.equal(legacyDossierArchiveNamespace(first.archive.sha256).length,79);
assert.doesNotMatch(JSON.stringify(first.packet),/Same name|Private notes|Another person|Unreviewed assertion/);
const body=JSON.parse(first.archive.body);
assert.equal(body.profile.api_key,'[redacted]');
assert.deepEqual(body.network,data.network);
assert.deepEqual(body.timeline,data.timeline);
assert.deepEqual(Object.keys(body),['profile','timeline','network']);
assert.equal(legacyDossierArchivePacketSchema.safeParse({...first.packet,title:'Same name'}).success,false);
assert.equal(legacyDossierArchivePacketSchema.safeParse({...first.packet,policy:{...first.packet.policy,allowedApplications:['report-studio','neural-map']}}).success,false);
await assert.rejects(prepareLegacyDossierArchive({...owner,updatedAt:-1},data),/edition/);
await assert.rejects(prepareLegacyDossierArchive(owner,{...data,profile:{...data.profile,narrativeSummary:'x'.repeat(1024*1024)}}),/1 MiB/);
const expiresAt=new Date(Date.now()+86400000).toISOString(),generation=2;
const delivery=createWorldMemoryIngressEnvelope({...first.packet,policy:{...first.packet.policy,expiresAt}},{generation}).delivery!;
const receipt:LegacyDossierReceipt={status:'confirmed',sourceId:first.packet.id,revision:owner.updatedAt,digest:first.archive.sha256,
 receiptId:'fixture-receipt',deliveryKey:delivery.deliveryKey,contentRevision:delivery.contentRevision,
 policyRevision:delivery.policyRevision,generation,expiresAt};
assert.deepEqual(await retainLegacyDossier(owner,data,undefined,async(request,signal)=>{
 assert.deepEqual(request,first);assert.equal(signal,undefined);return receipt;
}),receipt);
for(const wrong of [{},{...receipt,status:'processing'},{...receipt,sourceId:another.packet.id},{...receipt,revision:owner.updatedAt+1},
 {...receipt,digest:next.archive.sha256},{...receipt,policyRevision:'wrong'},{...receipt,deliveryKey:'wrong'},{...receipt,generation:generation+1}])
 await assert.rejects(retainLegacyDossier(owner,data,undefined,async()=>wrong),/exact private archive edition/);
const aborted=new AbortController();aborted.abort();
await assert.rejects(retainLegacyDossier(owner,data,aborted.signal,async()=>{throw Error('Aborted owner submitted');}),{name:'AbortError'});
const later=new AbortController();
await assert.rejects(retainLegacyDossier(owner,data,later.signal,async()=>{later.abort();return receipt;}),{name:'AbortError'});
console.log('Legacy dossier: exact request, bounded body, receipt, revision and owner cancellation.');

// The policy and neutral labels are exact singletons, even in non-strict TS hosts.
for (const key of ['tags', 'labels'] as const) {
  const only = first.packet[key][0];
  for (const values of [[], [only, only], ['untrusted']]) {
    assert.equal(legacyDossierArchivePacketSchema.safeParse({ ...first.packet, [key]: values }).success, false);
  }
}
for (const allowedApplications of [[], ['report-studio', 'report-studio'], ['report-studio', 'external-apps'], ['external-apps']]) {
  assert.equal(legacyDossierArchivePacketSchema.safeParse({
    ...first.packet, policy: { ...first.packet.policy, allowedApplications },
  }).success, false);
}
