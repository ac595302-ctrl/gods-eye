import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {NeuralResearchSources} from '../src/features/ask-ai/server/research/neuralSources';
import {neuralResearchScopeSchema} from '../src/shared/neuralResearch';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import type {ResearchEngine,ResearchEvent} from '../src/shared/externalResearch';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'neural-object-scope-')),previous=process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');
const store=new IntelRuntimeStore(path.join(root,'runtime.sqlite')),index=new FeedResearchSourceIndex(':memory:');
let service:ResearchService|undefined;
try{
  for(const id of ['root','peer','outside',...Array.from({length:14},(_,i)=>'page-'+i)])store.upsertWorldMemoryObject({id,kind:'entity',displayLabel:'Scope record '+id,description:'Synthetic record, not source reporting.',reviewStatus:'unreviewed',epistemicClass:'asserted_claim'});
  for(const target of ['peer','outside'])store.upsertWorldMemoryRelation({id:'root-'+target,sourceObjectId:'root',targetObjectId:target,relationType:'linked_to',status:'draft'});
  const sources=new NeuralResearchSources(store),scope={objectIds:['root','peer']};
  assert.deepEqual(new Set(sources.search(undefined,0,scope).objects.map(record=>record.id)),new Set(['root','peer']));
  const read=sources.read('root',scope)!;assert.equal(read.object.id,'root');assert.deepEqual(new Set(read.peers.map(peer=>peer.id)),new Set(['root','peer']));assert.deepEqual(read.relations.map(edge=>edge.id),['root-peer']);assert.equal(sources.read('outside',scope),null);
  assert.equal(sources.search(undefined,0,{objectIds:[]}).objects.length,0);assert.equal(sources.read('root',{objectIds:[]}),null);
  assert.equal(sources.read('root',{...scope,sourceIds:[]}),null,'Record scope cannot override explicitly empty source scope');assert.equal(sources.search(undefined,0,{...scope,sourceIds:[]}).objects.length,0);
  let attempts = 0;
  const probe = new NeuralResearchSources(store, async () => { attempts++; throw Error('No out-of-scope meaning lookup'); });
  for (const empty of [{objectIds:[]},{sourceIds:[]},{provenance:{apps:[]}}]) {
    assert.deepEqual(await probe.meaningMatches('root', empty, new Set()), []);
    assert.equal(probe.keptToLocalModels('root', [], empty), 0);
    assert.equal(probe.candidates(['outside'], empty),null);
  }
  assert.equal(attempts,0);
  assert.deepEqual(sources.candidates(['outside','peer','root','peer'],scope)?.objects.map(item=>item.id),['peer','root']);
  const pageScope={objectIds:Array.from({length:14},(_,i)=>'page-'+i)},page=sources.search(undefined,0,pageScope);assert.ok(page.nextCursor);
  assert.throws(()=>sources.search(undefined,0,{objectIds:['root']},page.nextCursor!),/another query or scope/);
  assert.equal(neuralResearchScopeSchema.safeParse({objectIds:Array(201).fill('root')}).success,false);
  // Exercise revocation on the exact reader that this surface receives.
  const scoped=sources.forAudience('neural-map');
  sources.forAudience=receiver=>{assert.equal(receiver,'neural-map');return scoped;};
  let engineError:unknown;
  const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
    try{const record=await input.callTool('neural_read',{id:'root'}) as any;assert.equal(record.object.id,'root');assert.deepEqual(record.peers.map((peer:any)=>peer.id),['peer']);
      const before = scoped.read.bind(scoped);
      scoped.read = (id, requested) => {const result = before(id, requested); return result ? {...result,peers:[],relations:[]} : null;};
      const refreshed = await input.callTool('neural_read',{id:'root'}) as any;
      assert.deepEqual(refreshed.peers, [], 'no cached peer survives withdrawal within a graph revision');
      assert.deepEqual(refreshed.relations, []);
      scoped.read = () => null;
      assert.ok((await input.callTool('neural_read',{id:'root'}) as any).error, 'a prior receipt is not a durable grant');
      scoped.read = before;
      assert.ok((await input.callTool('neural_read',{id:'outside'}) as any).error);return 'Scoped fictional root ['+record.object.citationId+'].';}catch(error){engineError=error;throw error;}
  }};
  service=new ResearchService({engines:[engine],feedSources:index,neuralSources:sources,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'object-scope-fixture',invoke:async()=>{throw Error('No private actions');}});
  const events:ResearchEvent[]=[];await service.runFeed({engine:'codex',model:'fixture',surface:'neural',neuralScope:scope,selectedIds:[],question:'Read the explicitly scoped fictional root',requestKey:crypto.randomUUID()},event=>events.push(event),new AbortController().signal);assert.ifError(engineError);assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));
  const bindings=(service as any).feedNativeBinding.bind(service),base={engine:'codex',model:'fixture',surface:'neural'};
  assert.notEqual(bindings({...base,neuralScope:{provenance:{app:'notepad'}}}),bindings({...base,neuralScope:{provenance:{app:'stock-desk'}}}));
  assert.notEqual(bindings({...base,neuralScope:{provenance:{apps:[]}}}),bindings({...base,neuralScope:{}}));
  assert.notEqual(bindings({...base,neuralScope:{objectIds:['root']}}),bindings({...base,neuralScope:{objectIds:['peer']}}));
  assert.equal(bindings({...base,neuralScope:{objectIds:['root','peer']}}),bindings({...base,neuralScope:{objectIds:['peer','root']}}));
}finally{await service?.dispose();store.close();index.close();if(previous===undefined)delete process.env.GODS_EYE_WORLD_MEMORY_DIR;else process.env.GODS_EYE_WORLD_MEMORY_DIR=previous;fs.rmSync(root,{recursive:true,force:true});}
console.log('Entity-map object scope: exact bounded reads/neighbors, empty-scope intersection, cursor/native-binding separation and no cross-map admission.');
