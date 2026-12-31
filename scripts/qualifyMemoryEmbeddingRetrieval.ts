/** Owned, isolated headline→summary retrieval drill. This is paired-record
 * retrieval, not independently judged relevance, multilingual or identity proof.
 * Uses the production canonical port/index, with titles intentionally suppressed
 * only at the benchmark encoding boundary to prevent headline leakage. */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {sanitizeWorldMemoryLabel} from '../src/features/unified-memory/runtime/worldMemoryEngine';
import Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {createCanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';
import {EmbeddingIndexStore} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {EmbeddingIndexer} from '../src/platform/memory/server/embedding/embeddingIndexer';
import {createEmbeddingGemma2Provider} from '../src/platform/memory/server/embedding/embeddingProvider';
const [input,out,cache]=process.argv.slice(2).map(value=>path.resolve(value||''));
if(!process.argv[4]||fs.existsSync(out))throw Error('Pass exported search.sqlite, a NEW owned output directory and pinned model cache.');
fs.mkdirSync(out,{recursive:true,mode:0o700});
Object.assign(process.env,{GODS_EYE_DATA_DIR:out,GODS_EYE_WORLD_MEMORY_DIR:path.join(out,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const source=new Database(input,{readonly:true});
const rows=(source.prepare("SELECT record_id id,title,group_concat(text,'\n') text FROM chunks WHERE record_id LIKE 'article-revision:%' GROUP BY record_id ORDER BY record_id").all() as {id:string;title:string;text:string}[])
 .filter(row=>row.title.trim().length>10&&row.text.trim().length>40&&!row.text.includes(row.title)&&Boolean(sanitizeWorldMemoryLabel(row.title,220,{allowAttributedQuote:true})))
 .sort((a,b)=>createHash('sha256').update('godseye-adapter-20261026:'+a.id).digest('hex').localeCompare(createHash('sha256').update('godseye-adapter-20261026:'+b.id).digest('hex'))).slice(0,1024);
source.close();assert.equal(rows.length,1024);
const memory=new IntelRuntimeStore(path.join(out,'workspace.sqlite')),db=(memory as any).db;
const canonical=createCanonicalMemoryPort({db,readRecord:query=>memory.readMemoryRecord(query) as any,readOriginal:()=>{throw Error('text benchmark');}});
const provider=createEmbeddingGemma2Provider({cacheDir:cache,allowDownload:false});
const port={...canonical,eligibleSources:(limit:number,after?:string)=>canonical.eligibleSources(limit,after).map(row=>({...row,title:''})),sourceText:(sourceId:string,objectId:string,range?:{from:number;max:number})=>{const page=canonical.sourceText(sourceId,objectId,range);return {...page,chunks:page.chunks.map(row=>({...row,title:''}))};}};
const store=new EmbeddingIndexStore(db,provider.contract),indexer=new EmbeddingIndexer(store,provider,port);indexer.setEnabled(true);
db.exec('CREATE VIRTUAL TABLE benchmark_fts USING fts5(id UNINDEXED,summary)');
const receipt:any={schema:'godseye-embedding-retrieval-qualification/v1',inputSha256:createHash('sha256').update(fs.readFileSync(input)).digest('hex'),contract:provider.contract,seed:'godseye-adapter-20261026',limits:['Rows rejected by the current canonical readable-label gate are excluded and selection is deterministic.','New deterministic splits; original report query IDs were not provided, so scores are not a replication of those exact splits.','Headlines excluded from indexed summaries and document-title prompts.','Automatically derived title-summary pairing; no independently judged relevance or safe identity-merging labels.','Public article export only; no imagery or Spanish-specific relevance proof from this drill.'],runs:[]};
receipt.candidateIds=rows.map(row=>row.id);
const checkpoint=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
try {
 let admitted=0;
 for(const [size,start,queries] of [[512,0,60],[1024,512,120]]){
  for(;admitted<size;admitted++){
   const row=rows[admitted];
   const packet=memory.ingestWorldMemoryPacket({id:row.id,title:row.title,sourceApp:'qualification-news',sourceKind:'feed_item',text:row.text,sensitivity:'public',metadata:{exportRecordId:row.id}});
   memory.upsertWorldMemoryObject({id:row.id,kind:'evidence',subtype:'document',displayLabel:row.title,reviewStatus:'verified'},{sourceId:packet.source.id});
   db.prepare('INSERT INTO benchmark_fts VALUES(?,?)').run(row.id,row.text);
  }
  const begun=performance.now();
  for(let run=0;run<20;run++){
   const report=await indexer.run(200);console.log(JSON.stringify({size,indexing:report}));
   if(report.failed)throw Error(report.errors[0]);
   if(!report.sources)break;
  }
  const run:any={candidates:size,queries,indexingMs:performance.now()-begun,indexedSources:store.status().sources,bm25:{rank1:0,top5:0},semantic:{rank1:0,top5:0},cases:[],latencyMs:[]};
  assert.equal(run.indexedSources,size);
  for(const row of rows.slice(start,start+queries)){
   const terms=(row.title.match(/[\p{L}\p{N}]+/gu)||[]).map(word=>'"'+word+'"').join(' OR ');
   const lexical=db.prepare('SELECT id FROM benchmark_fts WHERE benchmark_fts MATCH ? ORDER BY bm25(benchmark_fts) LIMIT 5').all(terms) as {id:string}[];
   const queryStart=performance.now();
   const found=await indexer.search({modality:'text',role:'query',text:row.title},{limit:5,modalities:['text']});
   run.latencyMs.push(performance.now()-queryStart);
   const lexicalRank=lexical.findIndex(hit=>hit.id===row.id)+1,semanticRank=found.findIndex(hit=>hit.objectId===row.id)+1;
   if(lexicalRank===1)run.bm25.rank1++;if(lexicalRank>0)run.bm25.top5++;
   if(semanticRank===1)run.semantic.rank1++;if(semanticRank>0)run.semantic.top5++;
   run.cases.push({id:row.id,query:row.title,lexicalRank,semanticRank,returned:found.map(hit=>hit.objectId)});
  }
  run.latencyMs.sort((a:number,b:number)=>a-b);run.p50Ms=run.latencyMs[Math.floor(queries*.5)];run.p95Ms=run.latencyMs[Math.floor(queries*.95)];
  receipt.runs.push(run);checkpoint();console.log(JSON.stringify({size,bm25:run.bm25,semantic:run.semantic,p50Ms:run.p50Ms,p95Ms:run.p95Ms}));
 }
} finally {await provider.dispose?.();memory.close();checkpoint();}
