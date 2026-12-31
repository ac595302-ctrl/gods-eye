import assert from 'node:assert/strict';import {readResearchSelection,saveResearchSelection,resolveResearchSelection,researchSelectionKey,SURFACE_MODEL_DEFAULTS,newestFamilyModel,effortAfterModelPick,surfaceModelDefault} from '../src/features/ask-ai/runtime/researchSelection';
const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>{values.set(key,value);}};
const chosen={version:1 as const,engine:'codex' as const,model:'luna',effort:'max'};saveResearchSelection(storage,'Report Studio',chosen);assert.deepEqual(readResearchSelection(storage,'Report Studio'),chosen);assert.equal(readResearchSelection(storage,'Intel Search'),null);
const engine={id:'codex' as const,installed:true,authenticated:true,models:[{id:'sol',name:'Sol',efforts:['low']},{id:'luna',name:'Luna',efforts:['max']}]};assert.equal(resolveResearchSelection(engine,'luna','max').model?.id,'luna');assert.equal(resolveResearchSelection(engine,'gone','max').model,null);assert.equal(resolveResearchSelection(engine,'gone','max').unavailable,true);assert.equal(resolveResearchSelection(engine,'luna','ultra').effort,undefined);assert.equal(resolveResearchSelection(engine,'luna','ultra').unavailable,true);assert.equal(resolveResearchSelection(engine,'','').model?.id,'sol','a surface with no owner default keeps the catalog first');
// Owner defaults (4 Dec 2026): the newest model of a family at the surface effort, found in the live catalog.
const catalog={id:'codex' as const,installed:true,authenticated:true,models:[
 {id:'gpt-6.2-sol',name:'GPT-6.2-Sol',efforts:['low','medium','high']},{id:'gpt-6.1-terra',name:'GPT-6.1 Terra',efforts:['low','medium','high'],defaultEffort:'low'},
 {id:'gpt-6-sol',name:'GPT-6-Sol',efforts:['medium']},{id:'gpt-5.6-terra',name:'GPT-5.6-Terra',efforts:['medium']},{id:'gpt-6-luna',name:'GPT-6-Luna',efforts:['medium']}]};
assert.deepEqual([resolveResearchSelection(catalog,'','',SURFACE_MODEL_DEFAULTS['Intel Search'])].map(r=>[r.model?.id,r.effort]),[['gpt-6.1-terra','medium']]);
assert.deepEqual([resolveResearchSelection(catalog,'','',SURFACE_MODEL_DEFAULTS['Report Studio'])].map(r=>[r.model?.id,r.effort]),[['gpt-6.2-sol','medium']]);
for(const surface of ['World Map','Stock Desk Research:stock'])assert.equal(SURFACE_MODEL_DEFAULTS[surface]?.family,'terra',surface);
assert.equal(SURFACE_MODEL_DEFAULTS['Neural Map']?.family,'sol');
// Any other surface without a saved choice starts on the everyday model, not on the largest one that the catalog lists first (26 Dec 2026).
assert.deepEqual(surfaceModelDefault('Global Feed'),{family:'terra',effort:'medium'});assert.equal(surfaceModelDefault('Report Studio').family,'sol');assert.equal(researchSelectionKey('Global Feed'),'gods-eye:research-selection:v1:Global Feed','saved choices there stay');
// A later release takes over without a code change; a saved explicit choice still wins; a missing family falls back.
const later={...catalog,models:[...catalog.models,{id:'gpt-6.10-terra',name:'GPT-6.10 Terra',efforts:['medium']}]};
assert.equal(resolveResearchSelection(later,'','',SURFACE_MODEL_DEFAULTS['Intel Search']).model?.id,'gpt-6.10-terra','6.10 is newer than 6.2, not older');
assert.equal(resolveResearchSelection(catalog,'gpt-6-luna','medium',SURFACE_MODEL_DEFAULTS['Intel Search']).model?.id,'gpt-6-luna');
assert.equal(resolveResearchSelection(engine,'','',SURFACE_MODEL_DEFAULTS['Intel Search']).model?.id,'sol','no terra model: the catalog first');
assert.equal(newestFamilyModel(catalog.models,'astra'),null);
assert.notEqual(researchSelectionKey('Intel Search'),'gods-eye:research-selection:v1:Intel Search','older saved Intel choices stop applying once');
assert.equal(researchSelectionKey('External Apps'),'gods-eye:research-selection:v1:External Apps');
for(const wrong of [{...chosen,version:2},{...chosen,engine:'other'},{...chosen,model:'x'.repeat(201)},{...chosen,effort:4},{...chosen,extra:1},[chosen],null]){values.set(researchSelectionKey('wrong'),JSON.stringify(wrong));assert.equal(readResearchSelection(storage,'wrong'),null,JSON.stringify(wrong)?.slice(0,60));}
values.set(researchSelectionKey('corrupt'),'not JSON');assert.equal(readResearchSelection(storage,'corrupt'),null);assert.equal(values.get(researchSelectionKey('corrupt')),'not JSON');assert.throws(()=>saveResearchSelection({...storage,setItem:()=>{}},'Report Studio',{...chosen,effort:'xhigh'}),/confirmed/);assert.deepEqual(readResearchSelection(storage,'Report Studio'),chosen);
assert.equal(effortAfterModelPick('a',{model:'a',effort:'medium'},''),'medium','re-choosing the model keeps the effort on screen');
assert.equal(effortAfterModelPick('a',{model:'a',effort:'medium'},'high'),'high');
assert.equal(effortAfterModelPick('b',{model:'a',effort:'medium'},'high'),'');
console.log('Scoped explicit model/effort persistence, corrupt storage preservation, refused-write detection and no silent unavailable-model substitution passed.');
