import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {nameSkeleton} from '../src/platform/memory/server/search/lexicalRecordSearch';

// Transliteration spellings in the word lane (23 Nov 2026). SYNTHETIC FIXTURES; expectations written out by hand.
assert.equal(nameSkeleton('Zelensky'),nameSkeleton('zelenskyy'));
assert.equal(nameSkeleton('Zelenskiy'),nameSkeleton('Selenskyj'));
assert.equal(nameSkeleton('Netanyahu'),nameSkeleton('Netanjahu'));
assert.notEqual(nameSkeleton('market'),nameSkeleton('marker'),'different words keep different skeletons');
assert.notEqual(nameSkeleton('putin'),nameSkeleton('putina'),'inflections are not spellings');

const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-spellings-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const record=(key:string,label:string)=>store.upsertWorldMemoryObject({canonicalKey:key,kind:'source',subtype:'news_article',displayLabel:label,description:'',metadata:{}} as any).id;
try{
 const ids={
  y2:[record('a1','Zelenskyy addresses parliament'),record('a2','Zelenskyy meets envoys')],
  y1:[record('b1','Zelensky visits Washington'),record('b2','Zelensky signs decree')],
  iy:[record('c1','Zelenskiy speaks in Kyiv'),record('c2','Zelenskiy names minister')],
  once:[record('d1','Zelenskij once in a typo')],
  market:[record('e1','Market report for Tuesday'),record('e2','Market closes higher')],
  marker:[record('f1','Marker buoys placed'),record('f2','Marker pen recall')],
 };
 const found=(query:string)=>new Set(store.lexicalRecordSearch(query,{limit:50}).map(hit=>hit.id));
 for(const query of ['Zelensky','Zelenskyy','zelenskiy']){
  const hits=found(query);
  for(const id of [...ids.y2,...ids.y1,...ids.iy])assert.ok(hits.has(id),`${query} finds every spelling held in two or more records`);
 }
 // A spelling seen in one record only is not used to widen a search, but a search for it still finds itself.
 assert.equal(found('Zelensky').has(ids.once[0]),false);
 assert.ok(found('Zelenskij').has(ids.once[0]));
 const market=found('market');for(const id of ids.marker)assert.equal(market.has(id),false,'market does not find marker');
 assert.deepEqual(store.spellingVariants('market report'),[]);
 const words=store.spellingVariants('Zelensky').map(item=>item.word);assert.deepEqual(words,['zelensky']);
 console.log('nameSpellings: skeletons, two-record threshold and no widening of ordinary words pass');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}

// F-259 (7 Dec 2026): identity review uses the same skeleton rule through a bounded, exact variant set.
{
  const { nameSpellingVariants, sameNameSpelling, MAX_SPELLING_VARIANTS } = await import('../src/shared/spellingVariants');
  for (const [left, right] of [['volodymyr zelensky', 'volodymyr zelenskyy'], ['volodymyr zelenskyy', 'volodymyr zelenskiy'], ['benjamin netanyahu', 'benjamin netanjahu'], ['muamar gaddafi', 'muammar gaddafi']]) {
    assert.ok(nameSpellingVariants(left).includes(right), `${left} finds ${right}`);
    assert.ok(nameSpellingVariants(right).includes(left), `${right} finds ${left}`);
    assert.ok(sameNameSpelling(left, right));
  }
  assert.equal(sameNameSpelling('john smith', 'jon smith'), false, 'short words are not spellings');
  assert.equal(sameNameSpelling('vladimir putin', 'vladimir putina'), false, 'inflections are not spellings');
  assert.equal(sameNameSpelling('anna market', 'anna marker'), false);
  assert.equal(sameNameSpelling('volodymyr zelensky', 'zelensky'), false, 'a different word count is not a spelling');
  assert.ok(nameSpellingVariants('alexandria ocasio cortez').length <= MAX_SPELLING_VARIANTS);
  assert.ok(nameSpellingVariants('volodymyr zelensky').every((variant) => sameNameSpelling('volodymyr zelensky', variant)), 'every variant has the same skeleton');
}
