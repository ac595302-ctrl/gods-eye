import fs from 'node:fs';
// The owner ledger stores [after, before] pairs, newest first, and the verifier replays them back
// to each frozen hash. When one pair's `before` is the next pair's `after`, the two are a single
// replacement, so merging them leaves the replay byte-identical. Git keeps each step. Run
// scripts/verifyFeatureOwnerMigration.mjs afterwards: it proves every owner still reverses exactly.
const file='tests/ledgers/feature-owner-post-edits.json';
export function compactChain(chain){
 const compact=[];
 for(const [after,before] of chain){
  const last=compact.at(-1);
  if(last&&last[1]===after)last[1]=before;
  else compact.push([after,before]);
 }
 return compact.filter(([after,before])=>after!==before);
}
if(process.argv[1]?.endsWith('compactOwnerEditLedger.mjs')){
 const ledger=JSON.parse(fs.readFileSync(file,'utf8'));
 let before=0,after=0;
 for(const [owner,chain] of Object.entries(ledger)){
  const compact=compactChain(chain);
  before+=chain.length;after+=compact.length;ledger[owner]=compact;
 }
 fs.writeFileSync(file,JSON.stringify(ledger,null,2)+'\n');
 console.log(`Merged ${before} recorded pairs into ${after}.`);
}
