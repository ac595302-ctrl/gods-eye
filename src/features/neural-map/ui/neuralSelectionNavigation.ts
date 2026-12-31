import { finiteVector3 } from './neuralRendererLifecycle';
import type { NeuralGraphModeData, NeuralGraphModeNode } from './neuralGraphTypes';

type Point = { x:number; y:number; z:number };
type Pose = { position:Point; target:Point };
const subtract = (a:Point,b:Point):Point => ({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
const add = (a:Point,b:Point):Point => ({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const length = (a:Point) => Math.hypot(a.x,a.y,a.z);
const dot = (a:Point,b:Point) => a.x*b.x+a.y*b.y+a.z*b.z;

export function sameSelectionPose(a:Pose,b:Pose) {
  return length(subtract(a.position,b.position)) < .01 && length(subtract(a.target,b.target)) < .01;
}

/** A distant destination, even at the same zoom, must be visually well away
 * from the current view and the previous record. Translate both endpoints of
 * the orbit together; the direction and camera-target distance are identical. */
export function selectionTranslation(from:unknown,to:unknown,pose:Pose):Pose|undefined {
  if (!finiteVector3(from)||!finiteVector3(to)||!finiteVector3(pose.position)||!finiteVector3(pose.target)) return;
  const orbit=subtract(pose.position,pose.target), distance=length(orbit);
  if (distance<1 || length(subtract(to,from))<Math.max(24,distance*.4)) return;
  const delta=subtract(to,pose.target), depth=dot(delta,orbit)/distance;
  const lateral=Math.sqrt(Math.max(0,dot(delta,delta)-depth*depth));
  if (lateral<Math.max(18,distance*.3) && Math.abs(depth)<distance*.8) return;
  return {position:add(pose.position,delta),target:{x:to.x,y:to.y,z:to.z}};
}

/** Connectivity refers only to the visible map's links. Build its index once,
 * lazily, on an eligible deliberate selection; ordinary drawing and refreshing
 * do not walk the graph for camera navigation. Use path halving + union by size. */
export function createSelectionNavigator<Node extends NeuralGraphModeNode>(graph: NeuralGraphModeData<Node>) {
  let byId:Map<string,number>|undefined, parent:Int32Array|undefined;
  function root(index:number) {
    const parents=parent!;
    while(parents[index]>=0){if(parents[parents[index]]>=0)parents[index]=parents[parents[index]];index=parents[index];}
    return index;
  }
  function components() {
    parent=new Int32Array(graph.nodes.length).fill(-1);
    for(const link of graph.links){
      const id=(endpoint:typeof link.source)=>typeof endpoint==='string'?endpoint:endpoint.id;
      const from=byId!.get(String(id(link.source))),to=byId!.get(String(id(link.target)));
      if(from===undefined||to===undefined)continue;
      let a=root(from),b=root(to);
      if(a===b)continue;
      if(parent[b]<parent[a]) [a,b]=[b,a];
      parent[a]+=parent[b];parent[b]=a;
    }
  }
  return (fromId:string|undefined,toId:string,pose:Pose):Pose|undefined=>{
    if(!fromId || fromId===toId)return;
    byId??=new Map(graph.nodes.map((node,index)=>[String(node.id),index]));
    const from=byId.get(fromId),to=byId.get(toId);
    if(from===undefined||to===undefined)return;
    const frame=selectionTranslation(graph.nodes[from],graph.nodes[to],pose);
    if(!frame)return;
    if(!parent)components();
    return root(from)===root(to)?undefined:frame;
  };
}
