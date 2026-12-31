import {graphSelectionLimits} from '../../../../shared/graphHandoff';
import {exactNeuralSelection} from './exactNeuralSelection';
import {candidateBlock,type CandidateBlock,type GraphTransferCandidate as Candidate,type GraphTransferInput} from './graphTransferModel';

type Node=Parameters<typeof exactNeuralSelection>[1][number]&{name?:string;entity?:{id?:string;name?:string}};
type Link=Parameters<typeof exactNeuralSelection>[2][number];
export type MapScope={nodes:readonly Node[];links:readonly Link[]};
export type TransferScopeInput={
  graph:MapScope; selectedNode?:string; selectedLink?:string; incomplete:boolean;
  busy:boolean; focused?:ReadonlySet<string>; picked?:ReadonlySet<string>;
};
const id=(v:unknown):string=>typeof v==='string'?v:
  v&&typeof v==='object'&&'id' in v&&typeof v.id==='string'?v.id:'';
const hint=(l:Link)=>l.isVisualAffinity||l.isInferred||l.connection?.metadata?.textMatch===true;
const positions=(l:Link)=>[id(l.source),id(l.target)] as const;

function describe(incomplete:boolean,scope:Candidate['scope'],coverage:Candidate['coverage'],rows:MapScope,block?:CandidateBlock){
  const {nodes,links}=rows;
  let hints=0;
  for(const link of links)if(hint(link))hints++;
  const records=nodes.length,relationships=links.length-hints;
  const candidate:Candidate={scope,coverage,incomplete,records,relationships,visualizationHints:hints,key:scope,block};
  // Only small scopes need a receipt identity. Neither hover, live camera
  // coordinates nor mutable force-engine object references affect it.
  candidate.block=candidateBlock(candidate);
  if(!candidate.block)candidate.operatorOnly=nodes.every(n=>
    n.entity?.metadata?.canonicalKey==='operator-entity:'+n.entity?.metadata?.worldMemoryNodeId);
  if(!candidate.block){
    const value=exactNeuralSelection({candidate,viewKey:'pending',target:{kind:'export',format:'json'},policy:'investigative'},nodes,links);
    if(!value)candidate.block='missing-revision';
    else candidate.key=JSON.stringify([scope,coverage,incomplete,hints,value.records,value.relations]);
  }
  return {candidate,rows};
}

// Compute only on explicit invocation. The graph was filtered by the workspace
// owner before this read. Never expand a branch via names, links to related
// topics, visual hints, or records from outside the filtered view.
export function indexTransferScopes(input:Omit<TransferScopeInput,'picked'>){
  const {graph,selectedNode,selectedLink,incomplete,focused}=input;
  const visible=graph.nodes.filter(n=>!n.isDecorative&&(!focused||focused.has(id(n.id))));
  const order=new Map<string,number>();
  const ambiguous=new Set<string>();
  visible.forEach((node,i)=>{
    const key=id(node.id);
    if(!key||order.has(key))ambiguous.add(key);
    else order.set(key,i);
  });
  const links:Link[]=[];
  // One compact linked list per origin. Record adjacency once, never make a
  // second array of objects for every parent or scan the corpus on a toggle.
  const start=new Uint32Array(visible.length),next=new Uint32Array(graph.links.length);
  const parents=selectedNode?new Uint32Array(visible.length):null;
  const sibling=selectedNode?new Uint32Array(graph.links.length):null;
  let selected:Link|undefined,duplicate=false;
  for(const link of graph.links){
    const from=order.get(id(link.source)),to=order.get(id(link.target));
    if(from==null||to==null)continue;
    const n=links.length;
    links.push(link);
    next[n]=start[from];start[from]=n+1;
    const c=link.connection;
    if(!hint(link)&&c?.id&&c.id===selectedLink){duplicate ||= !!selected;selected=link;}
    if(parents&&sibling&&!hint(link)&&c?.direction==='directed'&&c.metadata?.hierarchyScheme&&
      c.id&&c.id===c.metadata.canonicalRelationId&&c.status!=='rejected'){
      sibling[n]=parents[to];parents[to]=n+1;
    }
  }
  const root=selectedNode&&order.has(selectedNode)?selectedNode:undefined;
  const branch=new Set<string>();
  if(root&&parents&&sibling&&parents[order.get(root)!]){
    branch.add(root);
    for(const name of branch){
      for(let k=parents[order.get(name)!];k;k=sibling[k-1])branch.add(id(links[k-1].source));
    }
  }
  function subset(ids:ReadonlySet<string>){
    if(ids.size>graphSelectionLimits.records){
      return {nodes:visible.filter(n=>ids.has(id(n.id))),
        links:links.filter(l=>ids.has(id(l.source))&&ids.has(id(l.target)))};
    }
    const indices:number[]=[],pickedLinks:number[]=[];
    for(const name of ids){
      const i=order.get(name);
      if(i==null||ambiguous.has(name))continue;
      indices.push(i);
      for(let k=start[i];k;k=next[k-1]){
        if(ids.has(id(links[k-1].target)))pickedLinks.push(k-1);
      }
    }
    return {nodes:indices.sort((a,b)=>a-b).map(i=>visible[i]),
      links:pickedLinks.sort((a,b)=>a-b).map(i=>links[i])};
  }
  const hold=input.busy?'not-loaded' as const:undefined;
  const branchRows=subset(branch);
  const descendants=describe(incomplete,'branch','resolved-branch',branchRows,hold??(!branch.size?'branch-incomplete':
    branchRows.nodes.length!==branch.size?'unavailable':undefined));
  const filtered=describe(incomplete,'visible',focused?'focused-story':incomplete?'partial-view':'loaded-view',{nodes:visible,links},
    hold??(ambiguous.size?'unavailable':undefined));
  return (picked?:ReadonlySet<string>)=>{
    const exactLink=!picked&&!selectedNode&&!duplicate&&selected;
    const ids=picked??new Set(root?[root]:exactLink?positions(exactLink):[]);
    const selection=subset(ids);
    if(exactLink)selection.links=[exactLink];
    const variants=[
      describe(incomplete,'selection','explicit-selection',selection,hold??(!ids.size?'no-canonical-selection':
        ids.size!==selection.nodes.length?'unavailable':undefined)),
      descendants,filtered,
    ];
    return {candidates:variants.map(v=>v.candidate),visible,ids,selection:selection.nodes,
      select(input:GraphTransferInput){
        const found=variants.find(v=>v.candidate.scope===input.candidate.scope);
        if(!found||candidateBlock(found.candidate)||input.candidate.key!==found.candidate.key)return;
        return exactNeuralSelection(input,found.rows.nodes,found.rows.links);
      }};
  };
}
export function neuralTransferScopes(input:TransferScopeInput){
  return indexTransferScopes(input)(input.picked);
}

// A bounded search is preferable to mounting an option per record in a 100k map.
export function choicesForTransfer(nodes:readonly Node[],ids:ReadonlySet<string>,query:string,checkedNodes?:readonly Node[]){
  const needle=query.trim().toLocaleLowerCase();
  const selected:{id:string;label:string}[]=[],other:typeof selected=[];
  const add=(n:Node,key:string,rows:typeof selected)=>{
    const label=n.entity?.name||n.name||key;
    if(needle&&!(label+' '+key).toLocaleLowerCase().includes(needle))return;
    rows.push({id:key,label});
  };
  if(checkedNodes)for(const n of checkedNodes)add(n,id(n.id),selected);
  for(const n of nodes){
    const key=id(n.id);
    if(!key)continue;
    if(ids.has(key)){if(!checkedNodes)add(n,key,selected);}
    else if(other.length<16)add(n,key,other);
    if((checkedNodes||selected.length===ids.size)&&other.length>=16)break;
  }
  return {choices:[...selected,...other],limit:graphSelectionLimits.records};
}
