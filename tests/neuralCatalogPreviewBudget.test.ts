import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {NeuralResearchSources} from '../src/features/ask-ai/server/research/neuralSources';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import type {ResearchEngine,ResearchEvent} from '../src/shared/externalResearch';
import {sceneProgramSource} from '../src/features/ask-ai/runtime/sceneProgram';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'neural-preview-budget-')),previous=process.env.GODS_EYE_WORLD_MEMORY_DIR;process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');
const store=new IntelRuntimeStore(path.join(root,'runtime.sqlite')),index=new FeedResearchSourceIndex(':memory:');let service:ResearchService|undefined,problem:unknown,mode='catalog',links=0;
const overflowHub='wide-'+ 'w'.repeat(80);
const hub='root-'+ 'r'.repeat(80),peerIds=Array.from({length:20},(_,i)=>'peer-'+i+'-'+ 'p'.repeat(80));
try{
  for(const id of [...Array.from({length:26},(_,i)=>'catalog-'+i),hub,overflowHub,...peerIds])store.upsertWorldMemoryObject({id,kind:'entity',displayLabel:(id.startsWith('catalog')?'Signal ':'Neighbor ')+id,description:'Synthetic canonical description. '.repeat(160),reviewStatus:'unreviewed',epistemicClass:'asserted_claim'});
  // The original 20 links now fit in one turn. A second equal-length, multibyte
  // neighborhood must still be bounded by UTF-8 bytes, not character count.
  const ordinary = 'Fictional context of this link. '.repeat(200);
  const wide = '示例资料'.repeat(ordinary.length / 4);
  assert.equal(wide.length, ordinary.length);
  for (const source of [hub, overflowHub]) {
    for (const [i, target] of peerIds.entries()) {
      store.upsertWorldMemoryRelation({
        id: (source === hub ? 'edge-' : 'wide-') + i + '-' + 'e'.repeat(80),
        sourceObjectId: source, targetObjectId: target, relationType: 'linked_to', status: 'draft',
        evidence: [{text:'Supplied fictional link evidence. '.repeat(60)}],
        metadata: {relationContext: source === hub ? ordinary : wide},
      });
    }
  }
  let included: string[] = [];
  const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
    try{
      if(mode==='catalog'){
        let cursor:string|undefined,total=0,citation='';
        do{const page=await input.callTool('neural_search',{query:'Signal',...(cursor?{cursor}:{})}) as any;for(const object of page.objects){assert.equal(object.coverage,'canonical_catalog_preview');assert.equal(JSON.parse(object.excerpt).description.length,320);citation=object.citationId;}total+=page.objects.length;cursor=page.nextCursor||undefined;}while(cursor);
        assert.equal(total,26,'Long descriptions do not prevent complete candidate pages inside the existing budget');
        return 'Twenty-six scoped fictional catalog candidates ['+citation+'].';
      }
      const overflow = mode === 'overflow';
      const id = overflow ? overflowHub : hub;
      const read = await input.callTool('neural_read', {id}) as any;
      assert.equal(read.object.coverage, 'canonical_record_excerpt');
      assert.equal(JSON.parse(read.object.excerpt).description.length, 2500);
      assert.equal(read.peers.length, 20);
      assert.ok(read.peers.every((peer: any) => peer.coverage === 'canonical_catalog_preview'));
      included = read.relations.map((edge: {id: string}) => edge.id);
      links = included.length;
      assert.equal(new Set(included).size, links);
      assert.ok(read.relations.every((edge: {source: string, target: string}) =>
        edge.source === id && peerIds.includes(edge.target)));
      if (overflow) {
        assert.ok(links > 0 && links < 20, 'A bounded real-link subset survives instead of dropping the entire graph');
      } else {
        assert.equal(links, 20, 'All twenty original links now fit in the current turn allowance');
      }
      assert.equal(read.truncated, overflow);
      return 'A bounded fictional neighborhood ['+read.object.citationId+'].';
    }catch(error){problem=error;throw error;}
  }};
  service=new ResearchService({engines:[engine],feedSources:index,neuralSources:new NeuralResearchSources(store),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'synthetic-budget',invoke:async()=>{throw Error('No private action');}});
  for(const next of ['catalog','neighbors','overflow']){mode=next;problem=undefined;const events:ResearchEvent[]=[];await service.runFeed({engine:'codex',model:'fixture',surface:'neural',neuralScope:mode==='catalog'?{}:{selectedIds:[mode==='overflow'?overflowHub:hub]},selectedIds:[],question:'Qualify bounded fictional '+mode,requestKey:crypto.randomUUID()},event=>events.push(event),new AbortController().signal);assert.ifError(problem);assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));const view=events.filter(event=>event.type==='view').at(-1);assert.ok(view?.type==='view');if(mode==='catalog'){
    assert.equal(view.view.nodes.length,26);const citations=events.flatMap(event=>event.type==='citation'?[event.citation]:[]),program=sceneProgramSource('return {html:String(data.view.nodes.length),state:{}};',citations,'neural',{},null,undefined,view.view);
    assert.ok(Buffer.byteLength(program)<=32*1024);assert.equal(JSON.parse(new Function(program)().content).html,'26','All 26 compact preview records reach trusted synthetic scene computation within the unchanged ceiling');
  }else{
    assert.equal(view.view.edges.length,links);
    assert.deepEqual(view.view.edges.map(edge => edge.id).sort(), [...included].sort());
    assert.equal(Boolean(view.view.truncated), mode==='overflow');
  }}
}finally{await service?.dispose();index.close();store.close();if(previous===undefined)delete process.env.GODS_EYE_WORLD_MEMORY_DIR;else process.env.GODS_EYE_WORLD_MEMORY_DIR=previous;fs.rmSync(root,{recursive:true,force:true});}
console.log('Metadata-only catalog/peer previews retain 26 candidates and bounded actual links; full 2500-character reads and byte-limited graph previews agree with the displayed edges.');
