import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'investigation-scope-index-'));
process.env.GODS_EYE_DATA_DIR=directory;
const {FeedResearchSourceIndex}=await import('../src/features/ask-ai/server/research/feedSources');
const {compileInvestigationLens,investigationLensMatch}=await import('../src/shared/investigationLensMatch');
const index=new FeedResearchSourceIndex(':memory:');
try{
 index.register([
  {id:'linked',title:'Inspection completed',link:'https://www.example.com/retained/?utm_source=feed',source:'Local reporting',pubDate:'2026-10-17',contentSnippet:'Retained coverage beyond the visible page.'},
  {id:'name',title:'Saudi-Arabia airport inspection',link:'https://example.com/name',source:'Local reporting',pubDate:'2026-10-17',contentSnippet:'Riyadh airport reopened.'},
  {id:'broad',title:'Saudi football and Arabia tourism',link:'https://example.com/broad',source:'Local reporting',pubDate:'2026-10-17',contentSnippet:'No complete subject phrase.'},
  {id:'unrelated',title:'Other reporting',link:'https://example.com/unrelated',source:'Local reporting',pubDate:'2026-10-17',contentSnippet:'Unrelated.'},
 ]);
 const result=(await index.scope({queries:['Saudi Arabia'],urls:['https://example.com/retained'],limit:200}));
 assert.ok(result.sources.some(s=>s.id==='linked'),'canonical URL retrieves a tracked historical source without matching headline text');
 const scope=compileInvestigationLens({terms:['Saudi Arabia']},['https://example.com/retained']);
 const matches=result.sources.filter(s=>investigationLensMatch(scope,{text:s.title+' '+s.summary,url:s.url,date:s.date}));
 assert.deepEqual(new Set(matches.map(s=>s.id)),new Set(['linked','name']),'strict final matcher rejects broad token co-occurrence');
 const bounded=(await index.scope({queries:['Saudi Arabia'],urls:['https://example.com/retained'],limit:1}));
 assert.equal(bounded.sources.length,1);assert.equal(bounded.truncated,true,'candidate bounds stay visible');
 const express=(await import('express')).default;
 const {registerNewsRoutes}=await import('../src/features/global-feed/server/newsRoutes');
 const app=express();app.use(express.json());let reads=0;
 const pass:any=(_req:any,_res:any,next:()=>void)=>next();
 registerNewsRoutes(app,{newsApiLimiter:pass,searchApiLimiter:pass,requireSensitiveRead:(_req,res,next)=>{reads++;next();},feedResearchSources:index,getUnifiedNewsSources:()=>[]} as any);
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
 try{
  const origin='http://127.0.0.1:'+((server.address() as any).port);
  const send=(body:unknown)=>fetch(origin+'/api/news/feed/articles/scope',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const response=await send({queries:['Saudi Arabia'],urls:['https://example.com/retained'],limit:200});
  assert.equal(response.status,200);const payload=await response.json();assert.ok(payload.articles.some((a:any)=>a.id==='linked'));
  assert.equal((await send({queries:Array(17).fill('Harbor North'),urls:[]})).status,400);
  assert.equal((await send({queries:[],urls:Array(121).fill('https://example.com/retained')})).status,400);
  assert.equal(reads,3,'the scope endpoint uses the sensitive-read guard');
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}finally{index.close();fs.rmSync(directory,{recursive:true,force:true});}
console.log('Retained investigation news lookup, URL identity, complete phrases and bounded results passed.');
