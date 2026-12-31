import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {layoutNeuralStory} from '../src/features/neural-map/ui/neuralStoryLayout';

for(const count of [1,6,16,24,80])for(const [width,height] of [[940,590],[1800,950],[580,640]]){
 const nodes=Array.from({length:count},(_,i)=>({id:'n'+i,name:i===0?'Lead source with its complete retained headline':i%3?'Publication '+i+' retains an exact account of this recorded source':'Topic '+i,x:i%2,y:i%3,z:i%4,entity:{type:i%3?'document':'concept'} as any}));
 const links=nodes.slice(1).map((node,i)=>({id:'e'+i,source:nodes[Math.max(0,Math.floor(i/4))],target:node,evidence:'Retained quote '+i}));
 const before=JSON.stringify({nodes,links}),start=performance.now();
 const scene=layoutNeuralStory(nodes,links,'n0',width,height);
 assert.equal(scene.nodes.length,count,'every member, including members beyond sixteen, is retained');
 assert.equal(scene.links.length,links.length);assert.equal(JSON.stringify({nodes,links}),before,'overview positions and physical edge endpoints are untouched');
 assert.deepEqual(scene.nodes.find(n=>n.id==='n0')&&[scene.nodes[0].x,scene.nodes[0].y,scene.nodes[0].z],[0,0,0]);
 const rects=scene.nodes.map(node=>({id:node.id,x:node.x!+node.storyLabel.dx,y:-node.y!+node.storyLabel.dy,w:node.storyLabel.width,h:node.storyLabel.height}));
 for(const rect of rects)for(const other of rects){if(rect===other)continue;assert.ok(rect.x+rect.w+8<=other.x||other.x+other.w+8<=rect.x||rect.y+rect.h+8<=other.y||other.y+other.h+8<=rect.y,`${count}/${width}: captions ${rect.id}/${other.id} have separation`);}
 for(const node of scene.nodes){assert.equal(node.x,node.fx);assert.equal(node.y,node.fy);assert.equal(node.z,node.fz);for(const rect of rects)assert.ok(node.x!+7<=rect.x||node.x!-7>=rect.x+rect.w||-node.y!+7<=rect.y||-node.y!-7>=rect.y+rect.h,`${node.id} remains clear of ${rect.id}'s caption`);}
 const repeated=layoutNeuralStory(nodes.slice().reverse(),links.slice().reverse(),'n0',width,height);
 assert.deepEqual(scene.nodes,repeated.nodes,'input array order cannot randomize the reading arrangement');
 assert.ok(performance.now()-start<2000,'bounded Story packing stays out of long-running layout work');
 console.log(`${count} Story members at ${width}×${height}: scale ${scene.scale.toFixed(2)}, ${Math.round(performance.now()-start)} ms`);
}
console.log('Story arrangement retains topology and overview bytes, centers the lead, and separates every caption and neuron.');
const attached={id:'lead',name:'Original',x:0,y:0,z:0,__threeObj:{runtime:true},index:17};
const isolated=layoutNeuralStory([attached],[],'lead',900,600);
assert.ok(!('__threeObj' in isolated.nodes[0])&&!('index' in isolated.nodes[0]),'no vendor scene owner or simulation index crosses into Story clones');
assert.deepEqual(attached.__threeObj,{runtime:true});assert.equal(attached.index,17);

// Lasting panels inside the stage (the camera controls in a narrow window) are kept clear: a caption under a panel is
// hidden and leaves its neuron unnamed. Boxes are stage pixels; the default camera shows a scene unit as 1/scale px.
for(const [width,height,box] of [[684,591,{x:514,y:419,width:158,height:44}],[1168,791,{x:1010,y:610,width:150,height:44}],[580,640,{x:90,y:60,width:220,height:70}]] as const){
 // Panels sit at the stage edges; the lead stays pinned at the centre by design.
 const nodes=Array.from({length:24},(_,i)=>({id:'n'+i,name:i===0?'Lead source with its complete retained headline':i%3?'Additional retained source '+i+' with a complete publication caption':'Topic '+i,x:0,y:0,z:0,entity:{type:i%3?'document':'concept'} as any}));
 const links=nodes.slice(1).map((node,i)=>({id:'e'+i,source:nodes[0],target:node}));
 const scene=layoutNeuralStory(nodes,links,'n0',width,height,{},[box]);
 assert.equal(scene.nodes.length,24);
 const px=(x:number)=>x/scene.scale+width/2,py=(y:number)=>y/scene.scale+height/2;
 for(const node of scene.nodes){
  const left=px(node.x!+node.storyLabel.dx),top=py(-node.y!+node.storyLabel.dy),right=left+node.storyLabel.width/scene.scale,bottom=top+node.storyLabel.height/scene.scale;
  assert.ok(right<=box.x||left>=box.x+box.width||bottom<=box.y||top>=box.y+box.height,`${width}×${height}: ${node.id}'s caption stays clear of the panel`);
  const nx=px(node.x!),ny=py(-node.y!);
  assert.ok(nx<box.x||nx>box.x+box.width||ny<box.y||ny>box.y+box.height,`${node.id}'s neuron stays clear of the panel`);
 }
 const unreserved=layoutNeuralStory(nodes,links,'n0',width,height,{},[{x:-400,y:-400,width:100,height:100}]);
 assert.deepEqual(unreserved.nodes,layoutNeuralStory(nodes,links,'n0',width,height).nodes,'a panel outside the stage changes nothing');
}
console.log('Story captions and neurons stay clear of lasting panels inside the stage.');
