import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// F-100: a Feed item without an explicit raw label kept only the normalized publisher
// key, so Memory and the Reader showed "qualification" for "Qualification News".
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-publisher-label-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{automaticallyProjectUnifiedNewsArticles}]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/global-feed/server/canonical/canonicalNewsBridge')]);
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
try{
 automaticallyProjectUnifiedNewsArticles([{id:'label',title:'Publisher label fixture',link:'https://example.test/label',url:'https://example.test/label',source:'Qualification News',sourceId:'qualification-news',provider:'rss',pubDate:'2026-10-27T15:00:00Z',contentSnippet:'Teaser.',category:'WORLD',tags:[],image:''} as any],{topic:'WORLD',limit:5,writer:store});
 const db=(store as unknown as {db:import('better-sqlite3').Database}).db;
 assert.equal((db.prepare('SELECT publisher FROM intel_news_article_revisions').get() as {publisher:string}).publisher,'qualification','identity keeps the normalized key');
 assert.deepEqual(db.prepare("SELECT display_label FROM intel_world_memory_objects WHERE kind='source'").all(),[{display_label:'Qualification News'}],'the publisher record keeps its readable name');
 const source=db.prepare("SELECT json_extract(metadata_json,'$.publisherDisplayName') name FROM intel_world_memory_sources WHERE json_extract(metadata_json,'$.canonicalRevisionId') IS NOT NULL").get() as {name:string};
 assert.equal(source.name,'Qualification News','the Memory source carries the display name for the Reader handoff');
 // The Library handoff marks retained Memory text, and every Reader request path forwards it.
 const fs=await import('node:fs');
 assert.match(fs.readFileSync('src/utils/readerPrefetch.ts','utf8'),/snippetOrigin === 'unified-memory' \? \{ fallbackOrigin: 'unified-memory' \}/,'the reader bundle request forwards the retained-text flag');
 assert.match(fs.readFileSync('src/features/article-reader/server/legacyRoutes.ts','utf8'),/fallbackOrigin === "unified-memory"[\s\S]{0,200}text retained in Unified Memory/,'the source frame labels retained text as retained');
 assert.match(fs.readFileSync('src/features/unified-memory/ui/entities/CanonicalRecordDetails.tsx','utf8'),/snippetOrigin:'unified-memory'/,'the Library handoff marks its retained text');
 console.log('Feed publishers keep their readable name through Memory; retained text is labelled as retained.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
