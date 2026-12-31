import type {StoryNode} from './NeuralFocusLabels';
import type {NeuralCameraPose} from './neuralViewState';
import type {OverlayBox} from './neuralOverlayBounds';

export type StoryLabelSize = {width:number;height:number};
export type StoryLabelSlot = StoryLabelSize & {dx:number;dy:number};
export type StorySceneNode = StoryNode & {fx:number;fy:number;fz:number;vx:number;vy:number;vz:number;storyLabel:StoryLabelSlot};
type Box = {x:number;y:number;width:number;height:number};
const endpoint = (value:unknown) => String(value && typeof value==='object' ? (value as {id?:unknown}).id : value);
// ForceGraph attaches scene objects and simulation indices to its input data.
// Those runtime handles must not be shared with the isolated presentation.
const presentationCopy = <T extends object>(value:T):T => Object.fromEntries(Object.entries(value).filter(([key])=>!key.startsWith('__')&&key!=='index')) as T;
const overlaps = (a:Box,b:Box,gap=14) => a.x < b.x+b.width+gap && a.x+a.width+gap > b.x && a.y < b.y+b.height+gap && a.y+a.height+gap > b.y;

export type NeuralStoryLayout = {
  nodes:StorySceneNode[];links:unknown[];leadId:string;camera:NeuralCameraPose;scale:number;
};

/** A reading arrangement, not a new graph. Only cloned presentation coordinates
 * change. Retained IDs, entity references, link direction and evidence survive.
 * The lead stays central; graph distance orders its surrounding branches.
 * Captions and neuron radii occupy space together, so a label cannot cover a
 * different node. This runs on Story/size changes, never on animation frames.
 * reserved: lasting panels inside the stage (stage pixels, top left origin), such as the camera controls. Captions are
 * placed clear of them, because a caption under a panel is hidden and leaves its neuron unnamed. */
export function layoutNeuralStory(
  nodes:readonly StoryNode[], links:readonly unknown[], leadId:string,
  width:number, height:number, measured:Readonly<Record<string,StoryLabelSize>>={}, reserved:readonly OverlayBox[]=[], readerInset=0,
):NeuralStoryLayout {
  const byId=new Map(nodes.map(node=>[String(node.id),node]));
  const lead=byId.get(leadId)||nodes[0];
  if(!lead)return {nodes:[],links:[],leadId:'',scale:1,camera:{position:{x:0,y:0,z:400},target:{x:0,y:0,z:0}}};
  const retained=links.filter(raw=>{const link=raw as {source?:unknown;target?:unknown};return byId.has(endpoint(link.source))&&byId.has(endpoint(link.target));});
  const adjacent=new Map(nodes.map(node=>[node.id,new Set<string>()]));
  for(const raw of retained){const edge=raw as {source:unknown;target:unknown},a=endpoint(edge.source),b=endpoint(edge.target);if(a!==b){adjacent.get(a)!.add(b);adjacent.get(b)!.add(a);}}
  const compare=(a:string,b:string)=>(adjacent.get(b)?.size||0)-(adjacent.get(a)?.size||0)||a.localeCompare(b);
  const distance=new Map<string,number>([[lead.id,0]]),order:string[]=[lead.id];
  for(let i=0;i<order.length;i++)for(const id of [...adjacent.get(order[i])!].sort(compare))if(!distance.has(id)){distance.set(id,distance.get(order[i])!+1);order.push(id);}
  for(const id of [...byId.keys()].sort(compare))if(!distance.has(id)){distance.set(id,3);order.push(id);}
  const sizes=new Map(order.map(id=>{
    const node=byId.get(id)!,title=node.name||node.entity?.name||id;
    const w=id===lead.id?220:node.entity?.type==='document'?184:Math.min(156,Math.max(84,title.length*7+44));
    // DOM measurements replace this conservative first-paint estimate.
    const size=measured[id]||{width:w,height:Math.max(32,Math.ceil(title.length*5.8/(w-40))*16+16)};
    return [id,{width:Math.ceil(size.width),height:Math.ceil(size.height)}] as const;
  }));
  const area=order.reduce((sum,id)=>{const s=sizes.get(id)!;return sum+(s.width+52)*(s.height+28);},0);
  // While the inspector floats, arrange the story in the readable part of the
  // viewport. Project the resulting positions back into the original canvas.
  // Neither the camera nor the positions change when the inspector opens.
  const inset=Math.max(0,Math.min(readerInset,width-310));
  const centerX=(width-inset)/2;
  const viewWidth=Math.max(260,width-inset-(inset ? 48 : 160)),viewHeight=Math.max(220,height-90);
  let scale=Math.max(1,Math.sqrt(area*1.4/(viewWidth*viewHeight))),placed=new Map<string,Box>();
  // Derived communities are bounded to 80 members. Retry larger virtual bounds
  // rather than silently dropping captions when the physical viewport is small.
  for(let attempt=0;attempt<12;attempt++,scale*=1.12){
    placed=new Map();
    const w=viewWidth*scale,h=viewHeight*scale,leadSize=sizes.get(lead.id)!;
    // The default Story camera shows one scene unit as 1/scale pixels around the stage centre.
    const blocked=reserved.flatMap(box=>{
      const left=Math.max(0,box.x),top=Math.max(0,box.y),right=Math.min(width,box.x+box.width),bottom=Math.min(height,box.y+box.height);
      return right>left&&bottom>top?[{x:(left-centerX)*scale,y:(top-height/2)*scale,width:(right-left)*scale,height:(bottom-top)*scale}]:[];
    });
    placed.set(lead.id,{x:-leadSize.width/2,y:-16,width:leadSize.width,height:leadSize.height+42});
    const rest=order.slice(1),maxDepth=Math.max(2,...distance.values());
    // Large captions go first; deterministic angular targets still follow the
    // retained neighborhood traversal, not random simulation coordinates.
    const ranked=rest.slice().sort((a,b)=>sizes.get(b)!.height-sizes.get(a)!.height||order.indexOf(a)-order.indexOf(b));
    for(const id of ranked){
      const size=sizes.get(id)!,bw=size.width+40,bh=Math.max(32,size.height),index=rest.indexOf(id);
      const angle=-Math.PI/2+(index+.5)*Math.PI*2/Math.max(1,rest.length);
      const radius=.48+.32*Math.min(1,(distance.get(id)!-1)/(maxDepth-1));
      const idealX=Math.cos(angle)*Math.max(0,(w-bw)/2)*radius,idealY=Math.sin(angle)*Math.max(0,(h-bh)/2)*radius;
      let best:Box|undefined,bestScore=Infinity;
      const step=18,occupied=[...blocked,...placed.values()];
      for(let y=-h/2;y+bh<=h/2;y+=step)for(let x=-w/2;x+bw<=w/2;x+=step){
        const score=(x+bw/2-idealX)**2+(y+bh/2-idealY)**2;
        if(score>=bestScore)continue;
        const box={x,y,width:bw,height:bh};
        if(occupied.some(other=>overlaps(box,other)))continue;
        best=box;bestScore=score;
      }
      if(!best)break;
      placed.set(id,best);
    }
    if(placed.size===order.length)break;
  }
  const sceneNodes=order.map((id,index)=>{
    const node=byId.get(id)!,size=sizes.get(id)!;
    // The bounded retry has ample room; retain a deterministic extra row even
    // for pathological imported captions rather than lose a member.
    const box=placed.get(id)||{x:0,y:viewHeight*scale/2+index*(size.height+28),width:size.width+40,height:size.height};
    const center=id===lead.id,left=box.x+box.width/2<0;
    const x=(center?0:left?box.x+box.width-12:box.x+12)-inset*scale/2;
    const screenY=center?0:box.y+box.height/2;
    // Shallow, ordered depth keeps the original 3D neuron treatment without
    // stacking sources behind each other in the default reading view.
    const z=center?0:((distance.get(id)||1)%3-1)*5;
    const y=screenY===0?0:-screenY,dx=center?-size.width/2:left?-size.width-16:16,dy=center?24:-size.height/2;
    return {...presentationCopy(node),x,y,z,fx:x,fy:y,fz:z,vx:0,vy:0,vz:0,storyLabel:{...size,dx,dy}};
  });
  const target={x:0,y:0,z:0},z=Math.max(180,height)*scale/(2*Math.tan(50*Math.PI/360));
  return {nodes:sceneNodes,links:retained.map(raw=>{const edge=raw as {source:unknown;target:unknown};return {...presentationCopy(edge),source:endpoint(edge.source),target:endpoint(edge.target)};}),leadId:lead.id,scale,camera:{position:{x:0,y:0,z},target}};
}
