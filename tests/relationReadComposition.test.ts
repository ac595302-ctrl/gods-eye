import assert from 'node:assert/strict';
import { beforeMemoryPaging } from './reviewedMemoryPage';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {requireGitHistory} from './gitHistory';
requireGitHistory('relationReadComposition', ["f49a019"]);
const ledger=JSON.parse(fs.readFileSync('tests/ledgers/world-memory-relations-extraction.json','utf8'));
// Reviewed edits merged on main after the recorded version are reversed first, exactly, in order.
const mainEdits=JSON.parse(fs.readFileSync('tests/ledgers/relations-reviewed-main-edits.json','utf8'));
const head=beforeMemoryPaging(ledger.module, fs.readFileSync(ledger.module,'utf8'));
assert.equal(createHash('sha256').update(head).digest('hex'),mainEdits.sha256,'The relation reader changed outside its reviewed records');
let live=head;for(const block of mainEdits.replacements){assert.equal(live.split(block.after).length,2);live=live.replace(block.after,()=>block.before);}
const refinement=JSON.parse(fs.readFileSync('tests/ledgers/relations-identity-provenance-refinement.json','utf8'));
assert.equal(createHash('sha256').update(live).digest('hex'),refinement.sha256,'Every new scope predicate belongs to the reviewed refinement');
assert.doesNotMatch(live,/\b(?:INSERT INTO|UPDATE intel_|DELETE FROM)\b/);
const source=execFileSync('git',['show',refinement.originCommit+':'+ledger.module],{encoding:'utf8'});
const reverse=(value:string)=>value.replace(/reader\.db/g,'this.db').replace(/reader\.getGraphRevision/g,'this.getWorldMemoryGraphRevision').replace(/reader\.relationFromRow/g,'this.worldRelationFromRow');
const listStart=source.indexOf('input:WorldMemoryRelationReadInput={}){')+'input:WorldMemoryRelationReadInput={}){'.length;
const listBody=source.slice(listStart,source.indexOf('\n}',listStart));
assert.equal(reverse(listBody),ledger.methods.list.slice(ledger.methods.list.indexOf('  } = {}) {')+'  } = {}) {'.length,ledger.methods.list.lastIndexOf('\n  }')));
const getStart=source.indexOf('relationId:string):WorldMemoryRelation|null{')+'relationId:string):WorldMemoryRelation|null{'.length;
assert.equal(reverse(source.slice(getStart,source.indexOf('\n}',getStart))),ledger.methods.get.slice(ledger.methods.get.indexOf(') {')+3,ledger.methods.get.lastIndexOf('\n  }')));
assert.doesNotMatch(source,/\bthis\.|\b(?:INSERT INTO|UPDATE intel_|DELETE FROM)\b/);
const store=fs.readFileSync(ledger.source,'utf8');
assert.match(store,/listWorldMemoryRelations\(input: WorldMemoryRelationReadInput[\s\S]*?return readWorldMemoryRelations/);
assert.match(store,/getWorldMemoryRelation\(relationId: string\)[\s\S]*?return readWorldMemoryRelation/);
console.log('Relation page/detail read owners preserve original policy, snapshot, count, timing and detail compatibility bytes.');
