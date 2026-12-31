import assert from 'node:assert/strict';
import {dependencyDepths,FLOW_ITEM_HEIGHT,layoutStageFlow} from '../src/components/flow/stageFlowLayout';

// Columns follow stage order, and a shorter column centers against the tallest.
const placed=layoutStageFlow([{id:'a',title:'A'},{id:'b',title:'B'}],[{id:'1',stage:'a',title:'1'},{id:'2',stage:'b',title:'2'},{id:'3',stage:'b',title:'3'},{id:'x',stage:'missing',title:'x'}]);
assert.deepEqual(placed.stages.map(stage=>stage.count),[1,2]);
assert.ok(placed.stages[1].x>placed.stages[0].x);
assert.deepEqual(placed.items.map(item=>item.id),['1','2','3'],'an item outside every stage is not drawn');
const [one,two,three]=placed.items;
assert.equal(two.x,three.x);
assert.ok(three.y>=two.y+FLOW_ITEM_HEIGHT,'no overlap');
assert.equal(one.y+FLOW_ITEM_HEIGHT/2,(two.y+three.y+FLOW_ITEM_HEIGHT)/2,'the single item lines up with the middle of the pair');
assert.deepEqual(layoutStageFlow([{id:'a',title:'A'}],[{id:'1',stage:'a',title:'1'}]).items,layoutStageFlow([{id:'a',title:'A'}],[{id:'1',stage:'a',title:'1'}]).items,'same input, same layout');

// Depth is one more than the deepest dependency.
const depths=dependencyDepths([{id:'c',dependsOn:['a','b']},{id:'b',dependsOn:['a']},{id:'a',dependsOn:[]},{id:'d',dependsOn:[]}]);
assert.deepEqual(Object.fromEntries(depths),{a:0,b:1,c:2,d:0});
assert.equal(dependencyDepths([{id:'a',dependsOn:['gone']}]).get('a'),0,'a missing dependency is ignored');
const cycle=dependencyDepths([{id:'a',dependsOn:['b']},{id:'b',dependsOn:['a']}]);
assert.ok(cycle.has('a')&&cycle.has('b'),'a cycle in a draft does not hang');
console.log('Stage flow layout is deterministic and follows dependencies.');
