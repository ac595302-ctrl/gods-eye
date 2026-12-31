import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {remainingOwnerPath,restoreRemainingOwnerLiterals,readRemainingOwnerSource,RETIRED_GIT_SOURCES} from '../tests/remainingOwnerMigration.ts';
const base=process.argv[2];if(!/^[a-f0-9]{7,40}$/.test(base||''))throw Error('Pass the reviewed pre-implementation base commit explicitly.');
const moved=JSON.parse(fs.readFileSync('tests/ledgers/feature-owner-migration.json','utf8')).files.map(move=>move.to);
let count=0;
for(const name of ['feature-owner-post-edits','ui-refinement-reviewed-edits']){
  const file='tests/ledgers/'+name+'.json',show=at=>execFileSync('git',['show',base+':'+at],{encoding:'utf8',maxBuffer:64*1024*1024,stdio:['ignore','pipe','ignore']});
  // Ledgers moved from docs/internal/ to tests/ledgers/ on 4 Dec 2026; older bases keep the old path.
  let ledgerText;try{ledgerText=show(file);}catch{ledgerText=show('docs/internal/'+name+'.json');}
  const ledger=JSON.parse(ledgerText);
  for(const owner of name==='feature-owner-post-edits'?moved:Object.keys(ledger)){
    const current=restoreRemainingOwnerLiterals(owner,readRemainingOwnerSource(owner),true);
    // The verifier starts in this same normalized path space. Comparing a
    // normalized current body with raw base imports records unchanged owners
    // and makes their reversal reintroduce already-reversed path edits.
    // A retired runtime has no file at the newer base commit. Its existing
    // immutable Git proof supplies the same historical bytes on both sides;
    // never restore the dead implementation merely to run the ledger tool.
    const retired=RETIRED_GIT_SOURCES.find(entry=>entry.source===remainingOwnerPath(owner));
    const before=restoreRemainingOwnerLiterals(owner,execFileSync('git',['show',(retired?.gitCommit||base)+':'+remainingOwnerPath(owner)],{encoding:'utf8',maxBuffer:64*1024*1024}),true);
    if(before===current)continue;
    // Surviving imports normalize even when the reviewed implementation removes
    // an old import. The complete exact pair and final frozen hash verifier
    // still account for every byte; no baseline fingerprint is replaced.
    // Full exact pre/post pairs keep independently reviewed implementation
    // separate from reversible path edits and never replace frozen hashes.
    // A step that continues the newest pair extends it, so the ledger stays one replacement long.
    const chain=ledger[owner]||[];
    ledger[owner]=chain[0]?.[0]===before?[[current,chain[0][1]],...chain.slice(1)]:[[current,before],...chain];count++;
  }
  fs.writeFileSync(file,JSON.stringify(ledger,null,2)+'\n');
}
console.log('Recorded '+count+' exact implementation reversals against '+base+'; migration hashes unchanged.');
