import assert from 'node:assert/strict';
import fs from 'node:fs';

// F-098: Neural Map staged at most 50 candidates per import packet, then deleted
// the packet, and each staging call replaced the drafts still awaiting review.
const {mergeEntityDrafts,useEntityStore}=await import('../src/store/useEntityStore');
const entity=(id:string,name=id)=>({id,name,type:'person' as const,description:'',createdAt:0,updatedAt:0});
const edge=(id:string)=>({id,source:'a',target:'b',label:'linked',createdAt:0});

const large=Array.from({length:180},(_,index)=>entity('candidate-'+index));
useEntityStore.setState({draftEntities:[entity('reviewing','Earlier draft')],draftConnections:[edge('earlier-edge')]});
useEntityStore.getState().stageDrafts(large,[edge('packet-edge')]);
let state=useEntityStore.getState();
assert.equal(state.draftEntities.length,181,'every candidate of a large packet is staged, and the earlier draft stays');
assert.equal(state.draftEntities[0].name,'Earlier draft');
assert.deepEqual(state.draftConnections.map(row=>row.id),['earlier-edge','packet-edge']);

useEntityStore.getState().stageDrafts([entity('candidate-5','Corrected name'),entity('late')],[]);
state=useEntityStore.getState();
assert.equal(state.draftEntities.length,182,'a repeated ID replaces in place; a new one is appended');
assert.equal(state.draftEntities.find(row=>row.id==='candidate-5')?.name,'Corrected name');
assert.deepEqual(mergeEntityDrafts([{name:'no id'}] as any[],[{name:'no id'}] as any[]).length,2,'entries without IDs are never collapsed');

const source=fs.readFileSync(new URL('../src/features/neural-map/ui/index.tsx',import.meta.url),'utf8');
assert.doesNotMatch(source,/GRAPH_IMPORT_CANDIDATE_CAP|entityList\.slice\(/,'staging has no first-N cut');
assert.doesNotMatch(source,/getState\(\)\.setDrafts\(/,'Neural Map imports add to drafts instead of replacing them');
// A reloaded profile must not cut a pending import before the drain stages it.
const {createAppStorePersistedProjection}=await import('../src/store/useAppStore');
const project=createAppStorePersistedProjection();
const persisted=project({settings:{} as any,shortcuts:[],archivedStorage:{},storage:{'neural-map':[{id:'packet',type:'graph_import_candidates',timestamp:1,content:{entities:large,connections:[edge('packet-edge')]}}],notes:[{id:'other',type:'list',timestamp:1,content:{rows:large}}]}} as any);
assert.equal((persisted.storage['neural-map'][0].content as any).entities.length,180,'every pending import candidate survives persistence');
assert.equal((persisted.storage.notes[0].content as any).rows.length,80,'other app data keeps its persistence bound');
console.log('Draft staging keeps every candidate and every earlier draft; same-ID candidates update in place; a pending import survives reload.');
