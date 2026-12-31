import assert from 'node:assert/strict';
import type {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import type {WorldMemoryReadService} from '../src/platform/memory/server/worldMemoryReadService';
import {readerOwnerCheck,ReaderOwnerChanged,currentReaderOwner} from '../src/features/article-reader/server/readerOwner';
import {readNewsCitationEvidence} from '../src/platform/citations/server/newsCitationEvidence';
import {checkCitations,citationCheckRequest} from '../src/platform/citations/server/citationCheck';
import {figureClaims} from '../src/shared/figureClaims';

const reference={articleId:'article-a',revisionId:'revision-1'},url='https://example.test/a?edition=one';
const object={id:'record-a',createdAt:'2026-01-01T00:00:00Z',sensitivity:'public',reviewStatus:'approved',quarantineStatus:'clear',metadata:{}};
const source={id:'source-a',sourceApp:'global-feed',sourceKind:'feed_item',sensitivity:'public',quarantineStatus:'clear',contentHash:'digest-a',
 metadata:{canonicalArticleId:reference.articleId,canonicalRevisionId:reference.revisionId,canonicalProjectionId:'projection-a',normalizedUrl:url,
 policyEnvelope:{version:1,approvedBy:'server_policy_v1',approvedAt:new Date().toISOString(),sensitivity:'public',retention:'indefinite',modelProcessing:'allowed',allowedApplications:['global-feed']}}};
let liveSource=structuredClone(source),current={status:'available',...reference,url,objectId:object.id,worldMemorySourceId:source.id,projectedSourceApproved:true,projectionId:'projection-a',summary:'Reporting preview.'};
const store={resolveCanonicalFeedReferences:()=>[current],getWorldMemoryObject:()=>object,getWorldMemorySourceById:()=>liveSource,
 readerAnalysisSources:()=>[{projectionId:'projection-a',revisionId:reference.revisionId,sourceId:source.id,articleObjectId:object.id}]} as unknown as IntelRuntimeStore;
const binding={reference,url,objectId:object.id,sourceId:source.id};
const check=readerOwnerCheck(store,binding,'model');
assert.equal(check().source?.id,source.id);
assert.throws(()=>currentReaderOwner(store,{...binding,url:'https://example.test/a?edition=two'},'model'),ReaderOwnerChanged);
assert.throws(()=>currentReaderOwner(store,{...binding,reference:{...reference,revisionId:'revision-2'}},'model'),ReaderOwnerChanged);
liveSource.metadata.policyEnvelope.allowedApplications=['files'];
assert.throws(check,ReaderOwnerChanged);
liveSource=structuredClone(source);
liveSource.metadata.policyEnvelope.approvedAt='2000-01-01T00:00:00Z';
liveSource.metadata.policyEnvelope.retention='30_days';
assert.throws(check,ReaderOwnerChanged);
liveSource=structuredClone(source);

let workerReads=0,withdrawDuringRead=false,full=false;
const worker={record:async(query:{id:string;sourceId:string})=>{
 workerReads++;assert.deepEqual(query,{id:object.id,sourceId:source.id});
 const detail={object,selectedSource:source.id,selectedSourceRecord:structuredClone(source),chunks:[{sourceId:source.id,text:'The licensed report counted 224 people.'},{sourceId:'wrong-source',text:'Another publication claimed 999 people.'}],
 readerBody:{revisionId:'revision-2',text:'Unrelated edition claimed 777 people.'},
 readerSource:full?{schema:'gods-eye.reader-source/v1',...reference,sourceUrl:url,text:'The licensed report counted 224 people.'}:null};
 if(withdrawDuringRead)liveSource.metadata.policyEnvelope.allowedApplications=['files'];
 return detail;
}} as unknown as Pick<WorldMemoryReadService,'record'>;
let otherReads=0;
const deps={reads:()=>({record:async()=>{otherReads++;throw Error('Unexpected generic record');},feedReferences:async()=>{otherReads++;throw Error('Unexpected URL lookup');}}),
 exactNews:(ref:typeof reference,address:string,signal?:AbortSignal)=>readNewsCitationEvidence(store,worker,ref,address,signal),
 fetch:async()=>{throw Error('No external check in this fixture');}} as any;
const request=(ref=reference)=>citationCheckRequest.parse({links:false,citations:[{key:'C1',provider:'news',url,newsReference:ref,quotes:['The licensed report counted 224 people.'],figures:['224','999','777']}]});
let result=await checkCitations(request(),deps);
assert.equal(result.checks[0].quote.verdict,'exact');
assert.deepEqual(result.checks[0].figures?.map(row=>row.verdict),['found','unreadable','unreadable'],'another source or revision cannot establish a figure; partial text cannot establish absence');
full=true;result=await checkCitations(request(),deps);
assert.deepEqual(result.checks[0].figures?.map(row=>row.verdict),['found','missing','missing']);
const readsBefore=workerReads;
result=await checkCitations(request({...reference,revisionId:'revision-2'}),deps);
assert.equal(result.checks[0].quote.verdict,'no-source-text');assert.equal(workerReads,readsBefore,'wrong revision denied before point read');
result=await checkCitations({...request(),citations:[{key:'old',provider:'news',url,quotes:['The licensed report counted 224 people.']}]},deps);
assert.equal(result.checks[0].quote.verdict,'no-source-text');assert.equal(otherReads,0,'legacy URL does not look up a current or blended retained object');
withdrawDuringRead=true;result=await checkCitations(request(),deps);
assert.equal(result.checks[0].quote.verdict,'no-source-text');assert.equal(result.checks[0].figures?.[0].verdict,'unreadable','withdrawal between worker read and response fails closed');
const claims=figureClaims('Reported 224 people [C1].\nReported 224 people [C2].',[{id:'C1',url},{id:'C2',url}]);
assert.deepEqual(claims.map(claim=>claim.citationId),['C1','C2'],'different editions at one URL remain individually attributable');
console.log('Reader owner and citation checks refuse revised, mismatched and revoked source proofs.');
