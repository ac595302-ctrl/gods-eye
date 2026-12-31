// Reviewed Unified Files model-processing migration (F-066). Run with the app closed:
//   node --import tsx scripts/filesLocalModelMigration.mjs --db <workspace.sqlite>                 (dry run)
//   node --import tsx scripts/filesLocalModelMigration.mjs --db <workspace.sqlite> --apply <planHash> --receipt <out.json>
//   node --import tsx scripts/filesLocalModelMigration.mjs --db <workspace.sqlite> --revert <receiptId> --receipt <out.json>
// Back up the profile first. The dry run writes nothing.
import Database from 'better-sqlite3';
import {existsSync,writeFileSync} from 'node:fs';
import {planFilesLocalModelMigration,applyFilesLocalModelMigration,revertFilesLocalModelMigration} from '../src/platform/memory/server/sources/filesLocalModelMigration.ts';

const arg=name=>{const index=process.argv.indexOf(name);return index>0?process.argv[index+1]:undefined;};
const dbPath=arg('--db'),apply=arg('--apply'),revert=arg('--revert'),receiptPath=arg('--receipt');
if(!dbPath||!existsSync(dbPath))throw Error('Pass --db with an existing workspace.sqlite.');
if((apply||revert)&&!receiptPath)throw Error('Pass --receipt <file> so the change has a durable record.');
const db=new Database(dbPath,{fileMustExist:true,readonly:!(apply||revert),timeout:1000});
try{
 if(!(apply||revert)){
  const plan=planFilesLocalModelMigration(db);
  console.log(JSON.stringify({dryRun:true,...plan,eligibleCount:plan.eligible.length,preservedCount:plan.preserved.length},null,2));
 }else{
  const receipt=apply?applyFilesLocalModelMigration(db,apply):revertFilesLocalModelMigration(db,revert);
  writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({receiptId:receipt.receiptId,mode:receipt.mode,changed:receipt.changed.length,skipped:receipt.skipped.length,receipt:receiptPath}));
 }
}finally{db.close();}
