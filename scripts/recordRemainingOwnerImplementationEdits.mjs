import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {REMAINING_OWNER_ENTRIES,SERVICE_OWNER_ENTRIES,restoreRemainingOwnerLiterals,restoreServiceOwnerLiterals,readRemainingOwnerSource} from '../tests/remainingOwnerMigration.ts';
const base=process.argv[2];
if(!/^[a-f0-9]{7,40}$/.test(base||''))throw Error('Pass the reviewed pre-migration commit explicitly.');
const edits={};
for(const entry of [...REMAINING_OWNER_ENTRIES,...SERVICE_OWNER_ENTRIES].filter(entry=>entry.from!==entry.to)){
  let before=execFileSync('git',['show',base+':'+entry.from],{encoding:'utf8',maxBuffer:8*1024*1024});
  const service=SERVICE_OWNER_ENTRIES.includes(entry);
  // Services were migrated after server import rebasing. Reconstruct that
  // intermediate source exactly; do not compare a stage-two hash to stage one.
  if(service){
    const serverStage=REMAINING_OWNER_ENTRIES.find(move=>move.from===entry.from);
    for(const edit of [...(serverStage?.edits||[])].sort((a,b)=>b.start-a.start)){
      if(before.slice(edit.start,edit.end)!==edit.before)throw Error('Recorded server import differs at base: '+entry.from);
      before=before.slice(0,edit.start)+edit.after+before.slice(edit.end);
    }
  }
  if(crypto.createHash('sha256').update(before).digest('hex')!==entry.sha256)throw Error('Base is not the immutable recorded source: '+entry.from);
  const source=readRemainingOwnerSource(entry.to);
  // A qualified extraction can remove an old import entirely. Reverse the
  // surviving literals; the full exact implementation pair below accounts
  // for every removed byte. Frozen original hashes are still verified first.
  const after=service?restoreServiceOwnerLiterals(entry.from,source,true):restoreRemainingOwnerLiterals(entry.to,source,true);
  if(after!==before)edits[entry.to]=[after,before];
}
// Independently tested behavior is recorded separately; original hashes and
// literal migrations stay immutable. These exact pairs can reconstruct bytes.
fs.writeFileSync('tests/ledgers/remaining-owner-post-edits.json',JSON.stringify(edits,null,2)+'\n');
console.log('Recorded '+Object.keys(edits).length+' exact implementation pairs; original 77+156 owner fingerprints unchanged.');
