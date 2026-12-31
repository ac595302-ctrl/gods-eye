import {regionalNewsWindows} from '../src/features/world-map/runtime/regionalNewsWindows';
import assert from 'node:assert/strict';
import {forgetSourceCatalogForTests,selectRegionalMapSources,readRegionalMapWindow} from '../src/features/world-map/ui/mapNewsAcquisition';
const sources=[...Array.from({length:30},(_,i)=>({id:'dominant-'+i,region:'asia',language:'en',tags:['china']})),{id:'au',region:'asia',language:'en',tags:['australia']},{id:'nz',region:'asia',language:'en',tags:['new-zealand']},{id:'png',region:'asia',language:'en',tags:['papua-new-guinea']},{id:'wrong',region:'europe',tags:['australia']}];
const selected=selectRegionalMapSources(sources,'asia',undefined,5);for(const id of ['au','nz','png'])assert.ok(selected.includes(id));assert.deepEqual(selectRegionalMapSources(sources,'asia','oceania'),['au','nz','png']);assert.deepEqual(selectRegionalMapSources(sources,'asia','caribbean'),[]);
const fetch=globalThis.fetch,requests:string[]=[];
try{globalThis.fetch=async(url,init)=>{init?.signal?.throwIfAborted();requests.push(String(url));return String(url).includes('/sources?projection=map-windows-v1')?Response.json({sources}):Response.json({articles:[{id:'same',title:'Common source',link:'https://example.test/same'},{id:'page-'+new URL(String(url),'http://fixture').searchParams.get('page'),title:'Distinct source',link:'https://example.test/page/'+new URL(String(url),'http://fixture').searchParams.get('page')}],pagination:{hasMore:true}});};
 const value=await readRegionalMapWindow({region:'asia',subset:'oceania',signal:new AbortController().signal});assert.equal(value.articles.length,3);assert.equal(value.pages,2);assert.equal(value.hasMore,true);assert.equal(requests.length,3);assert.ok(requests[1].includes('includeSources=au%2Cnz%2Cpng'));const owner=new AbortController();owner.abort();await assert.rejects(readRegionalMapWindow({region:'asia',signal:owner.signal}));assert.equal(requests.length,3);
 // Older servers still share one read across regions. Retry after an unsuccessful read.
 await readRegionalMapWindow({region:'asia',signal:new AbortController().signal});assert.equal(requests.filter(url=>url.includes('/sources?projection=map-windows-v1')).length,1);
 forgetSourceCatalogForTests();const answer=globalThis.fetch;globalThis.fetch=async()=>new Response('{}',{status:503});await assert.rejects(readRegionalMapWindow({region:'asia',signal:new AbortController().signal}));globalThis.fetch=answer;requests.length=0;await readRegionalMapWindow({region:'asia',signal:new AbortController().signal});assert.equal(requests.filter(url=>url.includes('/sources?projection=map-windows-v1')).length,1);
 forgetSourceCatalogForTests();
 const projected=regionalNewsWindows(sources);
 assert.deepEqual(projected.windows.find(row=>row.region==='asia'&&!row.subset)?.ids,selectRegionalMapSources(sources,'asia',undefined,32));
 assert.deepEqual(projected.windows.find(row=>row.subset==='oceania')?.ids,['au','nz','png']);
 requests.length=0;
 let catalogs=0;
 globalThis.fetch=async(url,init)=>String(url).includes('projection=map-windows-v1')?(catalogs++,Response.json(projected)):answer(url,init);
 await Promise.all([readRegionalMapWindow({region:'asia',subset:'oceania',signal:new AbortController().signal}),readRegionalMapWindow({region:'asia',signal:new AbortController().signal})]);
 assert.equal(catalogs,1);
 assert.ok(requests[0].includes('includeSources=au%2Cnz%2Cpng'));
 assert.equal(requests.length,4);
}finally{globalThis.fetch=fetch;}
console.log('Regional acquisition fairly selects source countries, separates Oceania/Caribbean, follows bounded source pages, deduplicates receipts and cancels before IO.');
