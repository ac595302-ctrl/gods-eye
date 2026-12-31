// Read-only Memory health report for a workspace database.
//   node --import tsx scripts/memoryHealthReport.mts <path/to/workspace.sqlite>
import Database from 'better-sqlite3';
import {readMemoryHealth} from '../src/platform/memory/server/health/memoryHealth';
const args=process.argv.slice(2);
const storageOnly=args.includes('--storage-only');
const identityOnly=args.includes('--identity-audit');
const file=args.find(value=>!value.startsWith('--'));
if(!file||storageOnly&&identityOnly)throw Error('Pass the workspace.sqlite path with optional --storage-only or --identity-audit for counts only.');
const db=new Database(file,{readonly:true,fileMustExist:true});
try{
 if(storageOnly){
  const pageSize=Number(db.pragma('page_size',{simple:true}));
  const allocatedBytes=pageSize*Number(db.pragma('page_count',{simple:true}));
  const freePageBytes=pageSize*Number(db.pragma('freelist_count',{simple:true}));
  const largestOwners=db.prepare('SELECT name, sum(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC, name LIMIT 12').all();
  console.log(JSON.stringify({allocatedBytes,freePageBytes,largestOwners},null,2));
 } else if(identityOnly){
  // A redirect is the current claim that two canonical IDs refer to one record.
  // An old journal may be missing or describe a different target after a later merge.
  // Count those cases for review without listing real names, linking or rewriting anything.
  const redirects=db.prepare(`SELECT count(*) activeRedirects,
    coalesce(sum(correction.merge_id IS NULL OR correction.reversed_at IS NOT NULL),0) noActiveCorrectionJournal,
    coalesce(sum(source.kind<>target.kind
      OR (source.subtype='market_instrument' AND coalesce(target.subtype,'')<>'market_instrument')
      OR (target.subtype='market_instrument' AND coalesce(source.subtype,'')<>'market_instrument')),0) typedConflicts
    FROM intel_world_memory_object_redirects r
    JOIN intel_world_memory_objects source ON source.id=r.source_object_id
    JOIN intel_world_memory_objects target ON target.id=r.target_object_id
    LEFT JOIN intel_world_memory_merge_corrections correction ON correction.merge_id=r.merge_id`).get();
  const candidates=db.prepare("SELECT status,count(*) count FROM intel_world_memory_identity_candidates GROUP BY status ORDER BY status").all();
  console.log(JSON.stringify({redirects,candidates},null,2));
 } else {
  const started=Date.now(),report=readMemoryHealth(db);
  console.log(`Memory health · ${report.liveObjects} live records · ${report.liveSources} live sources · ${Date.now()-started} ms`);
  for(const item of report.checks){
   console.log(`${item.severity.toUpperCase()} ${item.id}: ${item.count}`);
   for(const example of item.examples)console.log(`   ${String(example.label).slice(0,80)}${example.detail?'  ['+example.detail+']':''}`);
  }
 }
}finally{db.close();}
