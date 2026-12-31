import fs from 'node:fs';
import {execFileSync} from 'node:child_process';

export const CHECKPOINT = 'e6d2b843d68f199495dd27f4c0395ed3409970c4';
const LEDGER = 'tests/ledgers/feature-owner-reviews.jsonl';
const HEADER = JSON.stringify({version:1,checkpoint:CHECKPOINT});
const MAX = 1024*1024;
const full = /^[0-9a-f]{40}$/;
const fail = message => {throw Error('Feature owner review: '+message);};
const rawGit = (...args) => execFileSync('git',args,{
  maxBuffer:8*MAX,env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1'},
});
const git = (...args) => rawGit(...args).toString('utf8').trimEnd();
const blob = (revision,file) => rawGit('show',revision+':'+file);
const pathCommit = (revision,file) => git('log','-1','--format=%H',revision,'--',file);

function text(bytes) {
  const value=bytes.toString('utf8');
  if(!Buffer.from(value).equals(bytes))fail('invalid UTF-8');
  return value;
}

export function parseReviews(bytes,eligible){
  if(bytes.length>MAX)fail('review ledger is over 1 MiB');
  const lines=text(bytes).split('\n');
  if(lines.pop()!==''||lines.shift()!==HEADER)fail('missing checkpoint or final newline');
  const groups=new Map();
  for(const line of lines){
    const row=JSON.parse(line);
    const {file,previous,commit,reason,qualification}=row;
    // Require exactly these fields and canonical order. A duplicate JSON
    // key, empty qualification or shorthand revision cannot serve as a proof.
    if(line!==JSON.stringify({file,previous,commit,reason,qualification})||
       !eligible.has(file)||![previous,commit].every(ref=>typeof ref==='string'&&full.test(ref))||
       commit===previous||![reason,qualification].every(s=>typeof s==='string'&&s.trim().length>=12&&s.length<=1000&&!/[\u0000-\u001f]/.test(s)))
      fail('invalid or unsupported row for '+String(file));
    const chain=groups.get(file)||[];
    if(chain.length&&chain.at(-1).commit!==previous)fail('broken predecessor for '+file);
    if(chain.some(step=>step.previous===commit))fail('cycle for '+file);
    chain.push(row);
    groups.set(file,chain);
  }
  return groups;
}

export function requirePrefix(previous,current){
  if(previous.length>current.length||!current.subarray(0,previous.length).equals(previous))
    fail('review ledger history was edited, reordered or shortened');
}

function readLedger(){
  // Validate every historical prefix on the integration branch. A deletion
  // has no blob, so even removing and later recreating the ledger fails.
  const commits=git('log','--first-parent','--reverse','--format=%H',CHECKPOINT+'..HEAD','--',LEDGER);
  let previous=Buffer.from(HEADER+'\n');
  for(const id of commits.split('\n').filter(Boolean)){
    const saved=blob(id,LEDGER);
    requirePrefix(previous,saved);
    previous=saved;
  }
  if(!fs.lstatSync(LEDGER).isFile()||fs.statSync(LEDGER).size>MAX)fail('expected a regular ledger');
  const now=fs.readFileSync(LEDGER);
  requirePrefix(previous,now);
  // A local preflight may inspect a proposed append. Required-history
  // release verification admits only review rows already in the commit.
  if(process.env.GODS_EYE_REQUIRE_HISTORY==='1'&&!previous.equals(now))
    fail('commit the review ledger before release verification');
  return now;
}

// Read only one file at a time. Never recover a historical body from a
// different path, the index, HEAD, diff context, or a new working-tree hash.
export function reverseReviews(file,current,chain,expected,history){
  if(!chain?.length)return current;
  const oldest=chain[0].previous;
  if(expected){
    if(oldest!==history.expand(expected))fail('wrong original reviewed commit for '+file);
  }else if(history.expand(oldest)!==oldest||!history.blob(oldest,file).equals(history.blob(CHECKPOINT,file))){
    fail('first predecessor differs from original checkpoint for '+file);
  }
  const tip=chain.at(-1).commit;
  if(history.lastChange('HEAD',file)!==tip)fail('not the latest source-changing commit for '+file);
  let bytes=current;
  for(let i=chain.length-1;i>=0;i--){
    const {commit,previous}=chain[i];
    if(i<chain.length-1&&history.lastChange(commit,file)!==commit)
      fail('commit did not change '+file);
    history.ancestor(previous,commit);
    if(!history.blob(commit,file).equals(bytes))fail('unreviewed file bytes for '+file);
    const prior=history.blob(previous,file);
    if(bytes.equals(prior))fail('empty review for '+file);
    bytes=prior;
  }
  return bytes;
}

// Exactly these integration lines may be removed to recover the old verifier.
// Keep its original review table, post-edit table, path restorers, archives
// and frozen source hashes independent of the new handoff ledger.
const hooks=[
  "import { openOwnerReviews } from './featureOwnerReviews.mjs';\n",
  "const reverseOwnerReview = openOwnerReviews(FEATURE_OWNER_MOVES, reviewedCommits, retiredOwners, remainingOwnerPath);\n",
  "  body = reverseOwnerReview(move.to, body);\n",
];
function checkOriginal(){
  const script='scripts/verifyFeatureOwnerMigration.mjs';
  let source=text(fs.readFileSync(script));
  for(const line of hooks){
    if(source.split(line).length!==2)fail('unexpected hook in '+script);
    source=source.replace(line,'');
  }
  if(!Buffer.from(source).equals(blob(CHECKPOINT,script)))fail('original verifier changed');
  const ledgers=['feature-owner-migration','feature-owner-post-edits','remaining-owner-migration',
    'service-owner-migration','retired-flow-git-proofs','retired-source-archives'];
  for(const file of ['tests/featureOwnerMigration.ts','tests/remainingOwnerMigration.ts',...ledgers.map(name=>'tests/ledgers/'+name+'.json')]){
    if(!fs.readFileSync(file).equals(blob(CHECKPOINT,file)))fail('changed proof input '+file);
  }
}

export function openOwnerReviews(moves,reviewed,retired,ownerPath){
  const expanded=new Map(),checks=new Set();
  const history={blob,lastChange:pathCommit,
    expand(ref){
      if(!expanded.has(ref))expanded.set(ref,git('rev-parse','--verify',ref+'^{commit}'));
      return expanded.get(ref);
    },
    ancestor(a,b){
      const key=a+'..'+b;
      if(!checks.has(key)){git('merge-base','--is-ancestor',a,b);checks.add(key);}
    },
  };
  history.ancestor(CHECKPOINT,'HEAD');
  checkOriginal();
  const retiredGit=new Set(JSON.parse(fs.readFileSync('tests/ledgers/retired-flow-git-proofs.json','utf8')).map(item=>item.source));
  const eligible=new Set(moves.map(move=>move.to).filter(file=>
    !retired.has(file)&&!retiredGit.has(file)&&ownerPath(file)===file));
  const groups=parseReviews(readLedger(),eligible);
  const indexed=new Map();
  for(const row of git('ls-files','--stage','-z','--',...eligible).split('\0').filter(Boolean)){
    const match=/^(100644|100755) ([0-9a-f]{40}) 0\t(.+)$/.exec(row);
    if(!match||indexed.has(match[3]))fail('invalid, conflicted or untracked owner');
    indexed.set(match[3],match[2]);
  }
  return (file,body)=>{
    if(!eligible.has(file))return body;
    if(!indexed.has(file)||!fs.lstatSync(file).isFile())fail('expected tracked regular file '+file);
    const chain=groups.get(file);
    if(!chain)return body;
    const tip=chain.at(-1).commit;
    if(indexed.get(file)!==git('rev-parse','--verify',tip+':'+file))
      fail('index differs from review for '+file);
    const current=fs.readFileSync(file);
    if(text(current)!==body)fail('source changed while reading '+file);
    return text(reverseReviews(file,current,chain,reviewed[file]?.[0],history));
  };
}
