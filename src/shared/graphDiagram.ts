// Shared by the selection preview, report/worksheet and local file. Bounded
// diagram coordinates never become geography or enter a live graph layout.
type Point={x:number;y:number};
type RoutedEdge={path:string;label:Point};
type Endpoint={sourceObjectId:string;targetObjectId:string};
const length=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
const along=(a:Point,b:Point,t:number)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const clip=(a:Point,b:Point,r:number)=>along(a,b,r/length(a,b));
const key=(a:number,b:number)=>Math.min(a,b)*12+Math.max(a,b);
const width=560;

/** A small selection can be read as a diagram when every edge has a clear
 * route to its own endpoints. Prefer an explicit matrix or keyed lanes to
 * placing a label on a crossing or running an edge through another node. */
export function graphDiagram(items:readonly {objectId:string}[],links:readonly Endpoint[]){
  const n=items.length;
  if(!n||n>12||links.length>24)return;
  const ids=new Map(items.map((v,i)=>[v.objectId,i]));
  if(ids.size!==n)return;
  const edges:{a:number;b:number;index:number}[]=[];
  const counts=new Map<number,number>(),neighbors=items.map(()=>new Set<number>());
  for(const edge of links){
    const a=ids.get(edge.sourceObjectId),b=ids.get(edge.targetObjectId);
    if(a==null||b==null||a===b)return;
    const pair=key(a,b),index=counts.get(pair)??0;
    if(index>=3)return;
    counts.set(pair,index+1);
    edges.push({a,b,index});neighbors[a].add(b);neighbors[b].add(a);
  }
  const hub=n>=3&&n<=6&&links.length===n-1?neighbors.findIndex(set=>set.size===n-1):-1;
  const flat=n<=2||n<=4&&edges.every(({a,b})=>Math.abs(a-b)===1);
  const height=flat?134:hub!==-1?214:n<=6?304:n<=9?404:552;
  const nodes=items.map((_,i)=>{
    if(flat)return {x:width*(i+1)/(n+1),y:height/2};
    if(hub!==-1)return i===hub?{x:width/2,y:44}:{x:(i<hub?i+1:i)*width/n,y:height-44};
    const angle=2*Math.PI*i/n-Math.PI/2+(n%2?0:Math.PI/n);
    return {x:width/2+(width/2-34)*Math.cos(angle),y:height/2+(height/2-34)*Math.sin(angle)};
  });
  const curves=edges.map(({a,b,index})=>{
    const p=nodes[a],q=nodes[b],span=length(p,q),mid=along(p,q,.5);
    const deflection=(index-(counts.get(key(a,b))!-1)/2)*(a<b?1:-1)*48;
    const control={x:mid.x+(p.y-q.y)*deflection/span,y:mid.y+(q.x-p.x)*deflection/span};
    const start=clip(p,control,24),end=clip(q,control,27);
    const at=(t:number)=>along(along(start,control,t),along(control,end,t),t);
    return {start,end,control,at,points:Array.from({length:65},(_,j)=>at(j/64))};
  });
  const routes:RoutedEdge[]=[];
  for(const [i,c] of curves.entries()){
    const {a,b}=edges[i],{start:s,end:e,control:m}=c;
    if(c.points.some(p=>nodes.some((q,j)=>j!==a&&j!==b&&length(p,q)<30)))return;
    // Distinct links must have distinct tails and arrowheads, even in reverse.
    if(curves.some((other,j)=>j!==i&&([other.start,other.end].some(p=>length(s,p)<6||length(e,p)<6))))return;
    const label=[.5,.36,.64,.26,.74].map(c.at).find(p=>
      nodes.every(q=>length(p,q)>=40)&&routes.every(r=>length(p,r.label)>=31)&&
      curves.every((other,j)=>j===i||other.points.every(q=>length(p,q)>=17)));
    if(!label)return;
    routes.push({path:'M '+s.x+' '+s.y+' Q '+m.x+' '+m.y+' '+e.x+' '+e.y,label});
  }
  return {width,height,nodes,routes};
}
