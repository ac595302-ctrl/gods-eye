import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {gunzipSync,inflateRawSync,inflateSync,brotliDecompressSync,zstdDecompressSync} from 'node:zlib';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

/** Owner, 23 Dec 2026: "Make sure trash actually deletes from the whole database. I don't want to delete stuff and then
 * not have it be deleted." A record and a file carry words that stand nowhere else; after Delete forever every column of
 * every table, and every file of the profile, is searched for them. Synthetic data only. */
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-delete-forever-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),originals=new OriginalStore();
const TITLE='Quorvexil harbour ledger',BODY='Zanthopriv meeting at the Blimwick quay',MARKS=['quorvexil','zanthopriv','blimwick','drosselkant'];
const opened=(bytes:Buffer)=>{const all=[bytes];for(const open of [gunzipSync,inflateSync,inflateRawSync,brotliDecompressSync,zstdDecompressSync])try{all.push(Buffer.from(open(bytes)));}catch{/* Not packed this way. */}return all;};
const has=(value:unknown)=>{if(value===null||value===undefined||typeof value==='number'||typeof value==='bigint')return [];const parts=Buffer.isBuffer(value)?opened(value).map(part=>part.toString('latin1')):[String(value)];return MARKS.filter(mark=>parts.some(part=>part.toLowerCase().includes(mark)));};
function rows(){
 const db=(store as any).db,found:string[]=[];
 for(const {name} of db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all() as Array<{name:string}>){
  let list:Array<Record<string,unknown>>=[];try{list=db.prepare(`SELECT * FROM "${name}"`).all();}catch{continue;}
  for(const row of list)for(const [column,value] of Object.entries(row))for(const mark of has(value))found.push(`${name}.${column}: ${mark}`);
 }
 return [...new Set(found)].sort();
}
async function files(folder=root):Promise<string[]>{
 const found:string[]=[];
 for(const entry of await readdir(folder,{withFileTypes:true})){const at=path.join(folder,entry.name);if(entry.isDirectory())found.push(...await files(at));else for(const mark of has(await readFile(at)))found.push(`${path.relative(root,at)}: ${mark}`);}
 return found;
}
try{
 const plan=planAppMemoryWrite('notepad',{id:'note-secret',type:'fixture_snapshot',timestamp:Date.now(),content:{title:TITLE,body:BODY,tags:['Drosselkant']}},{memory:{titleFields:['content.title']}});
 if(plan.mode!=='retained')throw Error('not retained');
 const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as {objectId?:string};assert.ok(saved.objectId);
 const file=originals.retain(Buffer.from(`${BODY}. Drosselkant.`),'quorvexil.txt','text/plain').original;
 store.reconcileLibrarySources();
 assert.ok(rows().length>0,'the words are in the store before');
 assert.equal(store.moveRecordsToTrash([saved.objectId!]).moved.length,1);
 assert.equal(store.deleteTrashedAppData({ids:[plan.packet.id!]}).deleted,1);
 originals.trash(file.id);store.trashRecordsOfFiles([file.id]);
 const {trashedAt,sha256}=originals.get(file.id) as {trashedAt?:string;sha256:string};
 originals.remove(file.id,sha256);store.deleteRecordsOfFile(file.id,trashedAt);
 (store as any).db.pragma('wal_checkpoint(TRUNCATE)');
 // A second record that names the same subject keeps its own words, and the search still works.
 const other=planAppMemoryWrite('notepad',{id:'note-other',type:'fixture_snapshot',timestamp:Date.now(),content:{title:'Fennimore pier report',body:'It stays.'}},{memory:{titleFields:['content.title']}});
 if(other.mode!=='retained')throw Error('not retained');
 const kept=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(other.packet)) as {objectId?:string};
 assert.ok(store.readMemoryRecord({id:kept.objectId!}),'other records stay');
 assert.equal((store as any).db.prepare("SELECT count(*) n FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH 'fennimore'").get().n,1,'the index still finds them');
 assert.deepEqual(rows(),[],'no table keeps a word of what was deleted forever');
 // The old capture, sent again by a late delivery, does not come back.
 const late=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as {outcome?:string};assert.equal(late.outcome,'revoked','a late copy is refused');
 assert.equal(store.readMemoryRecord({id:saved.objectId!}),null,'a late copy does not bring it back');
 (store as any).db.pragma('wal_checkpoint(TRUNCATE)');
 assert.deepEqual(rows(),[],'no table keeps a word of what was deleted forever');
 assert.deepEqual(await files(),[],'no file of the profile keeps a word of it');
}finally{store.close();await rm(root,{recursive:true,force:true});}
console.log('Delete forever: no table, index or file keeps a word of a deleted record or file. No provider/model calls.');
