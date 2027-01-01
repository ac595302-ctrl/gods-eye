import fs from 'node:fs';
import path from 'node:path';

/** Only automatic SQLite migration copies beside this database. Caller has
 * verified the new snapshot and committed all migrations. Never scan exports. */
export function rotateMigrationBackups(file:string, newest:string, budget:number) {
  const dir=path.dirname(file), base=path.basename(file)+'.pre-intel-v4-';
  const copies=fs.readdirSync(dir,{withFileTypes:true})
    .filter(f=>f.isFile() && f.name.startsWith(base) && /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.bak$/.test(f.name.slice(base.length)))
    .map(f=>path.join(dir,f.name)).sort().reverse();
  if (copies[0]!==newest || !Number.isFinite(budget) || budget<=0) return;
  let total=0;
  for(const [i,name] of copies.entries()){
    const info=fs.lstatSync(name);
    if(!info.isFile() || info.nlink!==1 || !info.size)return;
    total+=info.size;
    if(i>0 && (i>=3 || total>budget)) fs.unlinkSync(name);
  }
}
