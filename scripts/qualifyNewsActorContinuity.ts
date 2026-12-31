/** Acceptance probe for the owner's actual full-name/surname News example.
 * Synthetic public-looking titles only. Exit 2 records a missing actor path,
 * separately from the passing namespaced-anchor admission probe. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-news-actor-acceptance-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
try{
  const titles=[
    'US President Donald Trump discusses climate policy at the White House',
    'President Trump discusses data privacy rules at the White House',
    'Donald Trump Jr. discusses a new business project',
    'Trump Organization announces a hotel project',
  ];
  for(const [i,title] of titles.entries()){
    const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-actor-qualification',url:`https://example.com/actor-fixture/${i}`,title,summary:title,content:title,publisher:'Synthetic News Fixture',topic:'WORLD'});
    store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',actor:'fixture-operator',reason:'Synthetic source qualification, not a real article.'});
    store.promoteCanonicalNewsProjection(observed.projection.id,{actor:'fixture-operator',reason:'Exercise actual reviewed News projection.'});
  }
  const objects=store.listWorldMemoryObjects({limit:100,includeExactLabelMatches:true}).objects;
  const people=objects.filter(object=>object.kind==='entity'&&object.subtype==='person');
  const senior=people.find(object=>object.displayLabel==='Donald Trump');
  const relations=store.listWorldMemoryRelations({limit:100}).relations;
  const seniorNeighborhood=senior?relations.filter(relation=>relation.sourceObjectId===senior.id||relation.targetObjectId===senior.id):[];
  const passed=Boolean(senior&&seniorNeighborhood.length>=2);
  console.log(JSON.stringify({fixture:'Synthetic News source → reviewed promotion → actor neighborhood',retainedPublications:objects.filter(object=>object.kind==='evidence').length,canonicalPeople:people.length,seniorNeighborhood:seniorNeighborhood.length,namespacedAnchorProbe:'qualifyEntityAliasContinuity.ts is a separate acceptance scenario',passed,status:passed?'Actor projection present; namesake and scope qualification still required':'KNOWN GAP: News promotions retain publications/topics but do not project supported actor mentions. Lexical search is not entity-neighborhood resolution.'},null,2));
  process.exitCode=passed?0:2;
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
