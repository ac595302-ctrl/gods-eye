import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describeArticleRevisions} from '../src/shared/articleRevisions';

const row=(revision:number,extra={})=>({id:'r'+revision,revision,title:'Harbor reopens',summaryLength:40,contentLength:1000,publishedAt:'2026-10-30',retainedAt:'2026-10-30T00:00:00Z',...extra});
const out=describeArticleRevisions([row(1),row(2,{title:'Harbor partly reopens',contentLength:1250}),row(3,{title:'Harbor partly reopens',contentLength:1200,publishedAt:'2026-10-31'}),row(4,{title:'Harbor partly reopens',contentLength:1200,publishedAt:'2026-10-31',summaryLength:50}),row(5,{title:'Harbor partly reopens',contentLength:1200,publishedAt:'2026-10-31',summaryLength:50})]);
assert.deepEqual(out.map(item=>item.changes),[['First retained version'],['Headline changed','Text grew by 250 characters'],['Published date changed','Text shrank by 50 characters'],['Summary changed'],['Text changed, same length']]);

const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-article-revisions-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORLD_MEMORY_KEY:'article-revisions-disposable-world-memory-key'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite')) as any;
try{
 assert.deepEqual(store.readArticleRevisions('missing'),[]);
 const now='2026-10-31T00:00:00.000Z';
 store.db.pragma('foreign_keys=OFF');
 const add=store.db.prepare(`INSERT INTO intel_news_article_revisions(id,article_id,revision_number,title,summary,content,publisher,published_at,content_hash,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`);
 add.run('b','art',2,'Second','s','two words','Pub',null,'h2',now);
 add.run('a','art',1,'First','','one','Pub','2026-10-30','h1',now);
 add.run('z','other',1,'Other','','x','Pub',null,'h3',now);
 assert.deepEqual(store.readArticleRevisions('art').map((row:any)=>[row.id,row.revision,row.contentLength,row.publishedAt]),[['a',1,3,'2026-10-30'],['b',2,9,null]],'oldest first, one article, lengths rather than bodies');
 assert.equal('content' in store.readArticleRevisions('art')[0],false);
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
console.log('Article revisions report retained differences without claiming a correction.');
