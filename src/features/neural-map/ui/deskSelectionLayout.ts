import {projectWorldMemoryGraph} from '../runtime/canonicalGraphProjection';
import type {ScopedTraceGraph} from './scopedDeskTraceProjection';

/** A small, bounded source selection has a known root. Lay out only the
 * admitted records in one plane. Never mutate canonical data, synthesize a
 * neighbor or let a force simulation drag captions through a dense center. */
export function drawDeskSelection(graph:ScopedTraceGraph){
  const projected=projectWorldMemoryGraph(graph);
  const first=graph.provenance.sourceRefs?.[0];
  const roots=graph.nodes.filter(node=>node.kind==='evidence');
  const root=roots.find(node=>node.sourceId===first)??roots[0]??graph.nodes[0];
  if(!root)return projected;
  const chart=roots.find(node=>node!==root);
  const focus=chart&&graph.edges.find(edge=>edge.sourceNodeKey===chart.nodeKey)?.targetNodeKey;
  const others=graph.nodes.filter(node=>node!==root&&node!==chart)
    .sort((a,b)=>Number(b.nodeKey===focus)-Number(a.nodeKey===focus));
  const positions=new Map<string,[number,number]>([[root.nodeKey,[0,0]]]);
  if(graph.provenance.originLabel==='Sports Desk'&&others.length===2){
    positions.set(root.nodeKey,[0,68]);
    positions.set(others[0].nodeKey,[-92,-66]);positions.set(others[1].nodeKey,[92,-66]);
  }else{
    const count=others.length,radius=Math.max(90,count*20);
    others.forEach((node,i)=>{
      const angle=i*Math.PI*2/count;
      positions.set(node.nodeKey,[Math.cos(angle)*radius,Math.sin(angle)*radius]);
    });
    if(chart)positions.set(chart.nodeKey,count===1?[radius*1.72,0]:[radius*1.60,radius*.8]);
  }
  const nodes=projected.nodes.map(node=>{
    const [x,y]=positions.get(node.id)!;
    return {...node,x,y,z:0};
  });
  return {nodes,links:projected.links};
}
