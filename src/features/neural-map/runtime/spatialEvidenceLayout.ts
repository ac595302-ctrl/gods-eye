import type {ResearchView} from '../../../shared/researchView';
/** A small static spatial asset, not a physics engine or inferred connection.
 * Coordinates correspond to view.nodes in order; all edges stay source-owned. */
export function spatialEvidenceLayout(view:Pick<ResearchView,'nodes'|'edges'>){
  const nodes=view.nodes.slice(0,40),ids=new Set(nodes.map(node=>node.id));
  const degree=new Map(nodes.map(node=>[node.id,0]));
  for(const edge of view.edges)if(edge.source!==edge.target&&ids.has(edge.source)&&ids.has(edge.target)){degree.set(edge.source,(degree.get(edge.source)||0)+1);degree.set(edge.target,(degree.get(edge.target)||0)+1);}
  const sorted=[...nodes].sort((a,b)=>(degree.get(b.id)||0)-(degree.get(a.id)||0)||a.id.localeCompare(b.id));
  const positions=new Map<string,[number,number]>();
  // Place high-degree anchors inside the neighborhood; shared records form
  // an open surrounding ring rather than a repeated middle-column diagram.
  const hubs=sorted.length>2&&degree.get(sorted[0].id)===degree.get(sorted[1].id)&&degree.get(sorted[0].id)!>=3?2:1;
  // Shared-neighbour evidence reads benefit from two source anchors with
  // one occurrence of each common topic between them. Layout remains inert.
  const shared=hubs===2&&sorted.length<=10&&sorted.slice(2).every(node=>sorted.slice(0,2).every(hub=>view.edges.some(edge=>(edge.source===node.id&&edge.target===hub.id)||(edge.target===node.id&&edge.source===hub.id))));
  // Larger neighborhoods use two separated rings. The former successively
  // shrinking rings could place a topic directly over a source anchor.
  if(sorted.length>14){
    const second=degree.get(sorted[1]?.id)||0,denseHubs=second>=3&&second*2>=(degree.get(sorted[0].id)||0)?2:hubs;
    sorted.slice(0,denseHubs).forEach((node,index)=>positions.set(node.id,[denseHubs===1?50:38+index*24,50]));
    const remaining=sorted.slice(denseHubs),outer=Math.min(20,remaining.length);
    remaining.forEach((node,index)=>{const inner=index>=outer,count=inner?remaining.length-outer:outer,at=inner?index-outer:index,angle=-Math.PI/2+(at+(inner ? .5 : 0))*Math.PI*2/count,radiusX=inner?27:40,radiusY=inner?27:40;positions.set(node.id,[50+Math.cos(angle)*radiusX,50+Math.sin(angle)*radiusY]);});
    return nodes.map(node=>positions.get(node.id)!);
  }
  sorted.slice(0,hubs).forEach((node,index)=>positions.set(node.id,[hubs===1?50:shared?37+index*28:35+index*30,shared?48+index*6:50]));
  sorted.slice(hubs).forEach((node,index)=>{
    if(shared){const count=sorted.length-hubs,angle=-Math.PI/2+index*Math.PI*2/count;positions.set(node.id,[Math.round((50+Math.cos(angle)*34)*10)/10,Math.round((50+Math.sin(angle)*35)*10)/10]);return;}
    const ring=Math.floor(index/12),count=Math.min(12,sorted.length-hubs-ring*12),angle=-Math.PI/2+(index%12)*Math.PI*2/Math.max(1,count);
    const radius=ring?26-ring*6:39;positions.set(node.id,[Math.round((50+Math.cos(angle)*radius)*10)/10,Math.round((50+Math.sin(angle)*radius)*10)/10]);
  });
  return nodes.map(node=>positions.get(node.id)!);
}
