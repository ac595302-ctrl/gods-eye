export type FlowStatus='done'|'running'|'waiting'|'needs-you'|'failed'|'stopped'|'none';
export type FlowStage={id:string;title:string;meta?:string;status?:FlowStatus};
export type FlowItem={id:string;stage:string;title:string;meta?:string;detail?:string;status?:FlowStatus};
export type FlowLink={from:string;to:string;reached?:boolean};
export type PlacedItem=FlowItem&{x:number;y:number};
export type PlacedStage=FlowStage&{x:number;y:number;width:number;count:number};

export const FLOW_ITEM_WIDTH=196,FLOW_ITEM_HEIGHT=54;
const COLUMN_GAP=44,ROW_GAP=12,HEADER_HEIGHT=46;

/** Stage columns with items centered in each, so a chart reads the same every time it opens. */
export function layoutStageFlow(stages:FlowStage[],items:FlowItem[]):{stages:PlacedStage[];items:PlacedItem[];height:number}{
 const columns=stages.map(stage=>items.filter(item=>item.stage===stage.id));
 const tallest=Math.max(1,...columns.map(column=>column.length));
 const height=tallest*FLOW_ITEM_HEIGHT+(tallest-1)*ROW_GAP;
 const placedItems:PlacedItem[]=[];
 const placedStages=stages.map((stage,index)=>{
  const column=columns[index],x=index*(FLOW_ITEM_WIDTH+COLUMN_GAP);
  const used=column.length*FLOW_ITEM_HEIGHT+Math.max(0,column.length-1)*ROW_GAP,top=HEADER_HEIGHT+(height-used)/2;
  column.forEach((item,row)=>placedItems.push({...item,x,y:top+row*(FLOW_ITEM_HEIGHT+ROW_GAP)}));
  return {...stage,x,y:0,width:FLOW_ITEM_WIDTH,count:column.length};
 });
 return {stages:placedStages,items:placedItems,height:HEADER_HEIGHT+height};
}

/** How many dependencies deep each node is. A node sits one column after its deepest dependency. */
export function dependencyDepths(nodes:Array<{id:string;dependsOn:string[]}>){
 const byId=new Map(nodes.map(node=>[node.id,node])),depths=new Map<string,number>();
 const visit=(id:string,path:Set<string>):number=>{
  const known=depths.get(id);
  if(known!==undefined)return known;
  // The schema refuses cycles; this only keeps a bad draft from hanging the view.
  if(path.has(id))return 0;
  const node=byId.get(id);
  if(!node)return 0;
  const next=new Set(path).add(id);
  const depth=node.dependsOn.reduce((deepest,dependency)=>byId.has(dependency)?Math.max(deepest,visit(dependency,next)+1):deepest,0);
  depths.set(id,depth);
  return depth;
 };
 nodes.forEach(node=>visit(node.id,new Set()));
 return depths;
}
