import assert from 'node:assert/strict';
import {relatedRoleActivity} from '../src/features/intel-search/ui/intelRoleActivity';

const trace=(id:string,tool:string,state:'running'|'completed'|'failed'='completed',summary=id)=>({id,tool,state,summary});
const traces=[trace('s1','feed_search'),trace('s2','codex_web_search'),trace('open','codex_web_search','completed','Open page · harbor'),trace('r1','feed_read','failed'),trace('n1','neural_read'),trace('q1','market_quote')];
assert.deepEqual(relatedRoleActivity('discovery-search-scout',traces),{label:'2 searches',running:false,latest:'s2',failed:0});
assert.deepEqual(relatedRoleActivity('source-evidence-verifier',traces),{label:'2 sources read',running:false,latest:'r1',failed:1},'opening a page reads it, even through the search tool');
assert.equal(relatedRoleActivity('entity-relationship-mapper',traces)!.label,'1 map read');
assert.equal(relatedRoleActivity('data-document-analyst',traces)!.label,'1 data read');
assert.equal(relatedRoleActivity('discovery-search-scout',[trace('live','feed_search','running')])!.running,true);
// Nothing is claimed for roles no tool describes, or before anything happened.
assert.equal(relatedRoleActivity('alco-executive-orchestrator',traces),null);
assert.equal(relatedRoleActivity('red-team-failure-auditor',traces),null);
assert.equal(relatedRoleActivity('discovery-search-scout',[]),null);
assert.equal(relatedRoleActivity('synthesis-deliverable-compiler',traces),null);
assert.deepEqual(relatedRoleActivity('synthesis-deliverable-compiler',[], 'responding'),{label:'Writing the answer',running:true,failed:0});
console.log('Role activity is matched by tool type and claims nothing it cannot see.');
