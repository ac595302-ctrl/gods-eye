import Database from 'better-sqlite3';
import path from 'node:path';
import { auditWorldViewMemory } from '../src/features/world-map/server/memory';
const filename=process.argv[2];
if(!filename)throw new Error('Provide the exact runtime database path. This command is read-only.');
const db=new Database(path.resolve(filename),{readonly:true,fileMustExist:true});
try {db.pragma('query_only=ON');console.log(JSON.stringify(db.transaction(()=>auditWorldViewMemory(db))(),null,2));}
finally{db.close();}
