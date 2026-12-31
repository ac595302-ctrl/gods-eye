import type Database from 'better-sqlite3';
import {keepVector,readVector,searchVector} from './storedVector';
import {floatTableForSpace,rowsOfChunk,vectorModuleReady,vectorTableForSpace,vectorValue} from './vectorChunkCompaction';

/**
 * Moves vectors kept as 32-bit floats to the smaller form of storedVector.ts: the item's own vector becomes 16-bit, and its
 * row goes from the old search table to the new one. One transaction moves one slice, so a row is always in exactly one
 * of the tables and a search, which asks both, always finds it. An emptied table is dropped. A stop leaves a correct index;
 * the next run continues. It runs on the app's own connection for the reason given in vectorChunkCompaction.ts.
 */
export const VECTOR_UPGRADE_DEFAULTS={sliceRows:64,pauseMs:25,maxMs:240_000};
export type VectorUpgrade={moved:number;tablesDropped:number;complete:boolean};

export async function upgradeVectorTables(db:Database.Database,options:Partial<typeof VECTOR_UPGRADE_DEFAULTS>&{signal?:AbortSignal}={}):Promise<VectorUpgrade>{
 const settings={...VECTOR_UPGRADE_DEFAULTS,...options},deadline=Date.now()+settings.maxMs,done:VectorUpgrade={moved:0,tablesDropped:0,complete:true};
 const exists=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
 if(!exists.get('memory_embedding_spaces')||!vectorModuleReady(db))return done;
 for(const space of db.prepare('SELECT space_id id,dimensions FROM memory_embedding_spaces ORDER BY space_id').all() as {id:string;dimensions:number}[]){
  const older=floatTableForSpace(space.id);
  if(!exists.get(older))continue;
  const next=vectorTableForSpace(space.id);
  db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS ${next} USING vec0(embedding int8[${space.dimensions}])`);
  const move=sliceMover(db,older,next,space.dimensions);
  for(const {id} of db.prepare(`SELECT chunk_id id FROM ${older}_chunks ORDER BY chunk_id`).all() as {id:number}[])
   for(;;){
    if(options.signal?.aborted||Date.now()>=deadline)return {...done,complete:false};
    const moved=move(id,settings.sliceRows);
    if(!moved)break;
    done.moved+=moved;
    if(settings.pauseMs)await new Promise(resolve=>setTimeout(resolve,settings.pauseMs));
   }
  db.exec(`DROP TABLE ${older}`);
  done.tablesDropped++;
 }
 return done;
}

function sliceMover(db:Database.Database,older:string,next:string,dimensions:number){
 const item=db.prepare('SELECT vector FROM memory_embedding_items WHERE rowid=?'),keep=db.prepare('UPDATE memory_embedding_items SET vector=? WHERE rowid=?');
 const present=db.prepare(`SELECT 1 FROM ${next} WHERE rowid=?`),insert=db.prepare(`INSERT INTO ${next}(rowid,embedding) VALUES(?,${vectorValue(next)})`),remove=db.prepare(`DELETE FROM ${older} WHERE rowid=?`);
 return db.transaction((chunk:number,limit:number)=>{
  const rows=rowsOfChunk(db,older,chunk,limit);
  for(const row of rows){
   const stored=(item.get(row) as {vector:Buffer|null}|undefined)?.vector;
   remove.run(row);
   if(!stored)continue; // an item that is gone or holds no vector has no place in an index
   const kept=stored.byteLength===dimensions*2?stored:keepVector(readVector(stored,dimensions));
   if(kept!==stored)keep.run(kept,row);
   if(!present.get(row))insert.run(row,searchVector(readVector(kept,dimensions)));
  }
  return rows.length;
 });
}
