import {useId,useMemo} from 'react';
import {graphDiagram} from '../../../../shared/graphDiagram';
import './graphEvidence.css';
const tag=(prefix:string,index:number)=>prefix+String(index+1).padStart(2,'0');
type FigureSource={
  items:readonly {objectId:string;title:string}[];
  relations:readonly {relationId:string;sourceObjectId:string;targetObjectId:string;status:string;direction:'directed'|'symmetric'}[];
};
/** A bounded, deterministic display-only figure. No image materialization,
 * model-derived links, external assets or live WebGL scene. */
export default function GraphFigure({graph}:{graph:FigureSource}) {
  const marker=useId().replace(/[^a-zA-Z0-9_-]/g,''),model=useMemo(()=>graphDiagram(graph.items,graph.relations),[graph]);
  if(!model){
    const n=graph.items.length, width=560,step=(width-74)/n,offset=56;
    const index=new Map(graph.items.map((node,i)=>[node.objectId,i]));
    const groups=new Map<string,{row:number;column:number;ids:string[];draft:boolean}>();
    graph.relations.forEach((edge,i)=>{
      const a=index.get(edge.sourceObjectId),b=index.get(edge.targetObjectId);
      if(a===undefined||b===undefined)return;
      const place=(row:number,column:number)=>{const key=row+':'+column,held=groups.get(key);
        if(held){held.ids.push(tag('R',i));held.draft ||= edge.status==='draft';}
        else groups.set(key,{row,column,ids:[tag('R',i)],draft:edge.status==='draft'});};
      place(a,b);if(edge.direction==='symmetric')place(b,a);
    });
    return <figure className="graph-evidence-figure"><div className="graph-evidence-grid" tabIndex={0} role="region" aria-label="Link matrix"><svg style={{minWidth:Math.max(320,n*16)}} viewBox={`0 0 ${width} ${width}`} role="img" aria-label="Relationship adjacency matrix. Exact records and links are keyed in the tables below.">
      <rect x={offset} y={offset} width={n*step} height={n*step} className="graph-evidence-matrix"/>
      {graph.items.map((item,i)=><g key={item.objectId}><text x={offset+(i+.5)*step} y={offset-9} textAnchor="start" transform={`rotate(-60 ${offset+(i+.5)*step} ${offset-9})`} fontSize={n>25?7:10}>{tag('N',i)}</text>
        <text x={offset-6} y={offset+(i+.7)*step} textAnchor="end" fontSize={n>25?7:10}>{tag('N',i)}</text></g>)}
      {[...groups.values()].map(cell=><rect key={cell.row+':'+cell.column} x={offset+cell.column*step+1} y={offset+cell.row*step+1}
        width={Math.max(1,step-2)} height={Math.max(1,step-2)} className="graph-evidence-tile" data-draft={cell.draft||undefined}>
        <title>{cell.ids.join(', ')}</title></rect>)}
      </svg></div><figcaption>Relationship matrix · rows are sources, columns are targets. A symmetric link appears in both directions. Every exact link and draft status is listed below.</figcaption></figure>;
  }
  const {width,height,nodes,routes}=model;
  return <figure className="graph-evidence-figure"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Exact record and relationship figure">
    <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0 L7 3.5 L0 7 Z" className="graph-evidence-arrow"/></marker></defs>
    {graph.relations.map((edge,i)=>{const {path,label}=routes[i];return <g key={edge.relationId}>
      <path d={path} className="graph-evidence-edge" data-draft={edge.status==='draft'||undefined}
        markerEnd={edge.direction==='directed'?`url(#${marker})`:undefined}/>
      <rect x={label.x-15} y={label.y-9} width={30} height={18} rx={5} className="graph-evidence-route"/>
      <text x={label.x} y={label.y+3.5} textAnchor="middle" fontSize="10" className="graph-evidence-edge-label">{tag('R',i)}</text>
    </g>;})}
    {graph.items.map((item,i)=>{const p=nodes[i];return <g key={item.objectId}><circle cx={p.x} cy={p.y} r="22" className="graph-evidence-node"/><text x={p.x} y={p.y+4} textAnchor="middle" fontSize="12" className="graph-evidence-label">{tag('N',i)}</text><title>{item.title}</title></g>;})}
    </svg><div className="graph-evidence-key">{graph.items.map((item,i)=><div key={item.objectId}>
      <b>{tag('N',i)}</b><span>{item.title}</span></div>)}</div>
    <figcaption>Arrows show direction. Plain lines show symmetric links. Dashes mark drafts.</figcaption></figure>;
}
