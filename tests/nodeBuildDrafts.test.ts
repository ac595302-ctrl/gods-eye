import assert from 'node:assert/strict';
import {NodeBuildDrafts} from '../src/features/neural-map/ui/nodeBuildDrafts';
const drafts=new NodeBuildDrafts(500,2),a={draft:'First map instructions',budget:'1000'},b={draft:'Second map instructions',budget:'2000'};
assert.equal(drafts.put('first',a),true);assert.equal(drafts.put('second',b),true);assert.equal(drafts.get('first')?.draft,'First map instructions');assert.equal(drafts.get('second')?.budget,'2000');
assert.equal(drafts.put('third',{draft:'x',budget:'100'}),false,'capacity never silently evicts another unsaved draft');
assert.equal(drafts.put('first',{draft:'x'.repeat(1000),budget:'100'}),false);assert.equal(drafts.get('first'),a,'rejected replacement preserves the previous draft');
drafts.delete('first');assert.equal(drafts.get('first'),undefined);assert.equal(drafts.get('second'),b,'clear only affects the current map');
console.log('Workspace drafts are isolated and bounded; rejected writes/clear preserve other map work.');
