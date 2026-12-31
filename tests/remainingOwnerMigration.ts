import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
type Edit={start:number;end:number;before:string;after:string};
type Entry={from:string;to:string;sha256:string;afterSha256:string;edits:Edit[]};
export const REMAINING_OWNER_ENTRIES=JSON.parse(fs.readFileSync('tests/ledgers/remaining-owner-migration.json','utf8')).files as Entry[];
export const SERVICE_OWNER_ENTRIES=JSON.parse(fs.readFileSync('tests/ledgers/service-owner-migration.json','utf8')).files as Entry[];
// Explicit retired byte archives preserve the frozen migration proof without
// shipping an unused feature or accepting a changed source fingerprint.
export const RETIRED_SOURCE_ARCHIVES=JSON.parse(fs.readFileSync('tests/ledgers/retired-source-archives.json','utf8')) as Array<{source:string;archive:string;sha256:string}>;
export function remainingOwnerPath(file:string){const server=REMAINING_OWNER_ENTRIES.find(entry=>entry.from===file)?.to||file;const owner=SERVICE_OWNER_ENTRIES.find(entry=>entry.from===server)?.to||server;return RETIRED_SOURCE_ARCHIVES.find(entry=>entry.source===owner)?.archive||owner;}
export function restoreServiceOwnerLiterals(file:string,source:string,recordedImplementation=false){const entry=SERVICE_OWNER_ENTRIES.find(entry=>entry.from===file||entry.to===file);return entry?restoreEntry(entry,source,recordedImplementation):source;}
function restoreEntry(entry:Entry,source:string,recordedImplementation=false){
  for(const edit of [...entry.edits].sort((a,b)=>b.start-a.start)){const at=source.indexOf(edit.after);if(at<0){if(recordedImplementation)continue;throw Error('Ownership literal changed: '+entry.to+' '+edit.after);}source=source.slice(0,at)+edit.before+source.slice(at+edit.after.length);}return source;
}
/** Reverse only exact path edits before comparing the older frozen source. */
export function restoreRemainingOwnerLiterals(file:string,source:string,recordedImplementation=false){
  const serverPath=REMAINING_OWNER_ENTRIES.find(entry=>entry.from===file)?.to||file;
  const stages=[SERVICE_OWNER_ENTRIES.find(entry=>entry.to===file||entry.from===serverPath),REMAINING_OWNER_ENTRIES.find(entry=>entry.to===serverPath||entry.from===file)].filter(Boolean) as Entry[];
  for(const entry of stages)for(const edit of [...entry.edits].sort((a,b)=>b.start-a.start)){
    // Later implementation edits are qualified separately, so locate the
    // literal rather than trusting shifted offsets. Identical repeated path
    // literals are replaced once per recorded occurrence.
    const at=source.indexOf(edit.after);if(at<0){if(recordedImplementation)continue;throw Error('Remaining ownership literal changed: '+file+' '+edit.after);}
    source=source.slice(0,at)+edit.before+source.slice(at+edit.after.length);
  }
  return source;
}

export const RETIRED_GIT_SOURCES=JSON.parse(fs.readFileSync('tests/ledgers/retired-flow-git-proofs.json','utf8')) as Array<{source:string;gitCommit:string;sha256:string}>;
export function readRemainingOwnerSource(file:string){const owner=remainingOwnerPath(file),retired=RETIRED_GIT_SOURCES.find(entry=>entry.source===owner);return retired?execFileSync('git',['show',retired.gitCommit+':'+owner],{encoding:'utf8',maxBuffer:8*1024*1024}):fs.readFileSync(owner,'utf8');}
