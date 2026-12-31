import React,{useEffect,useMemo,useState} from 'react';
import {applyNodeChanges,Background,BackgroundVariant,Handle,Position,ReactFlow,type Connection,type Edge,type Node,type NodeChange,type NodeProps} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {Check,Circle,CircleAlert,LoaderCircle,Lock,OctagonX} from 'lucide-react';
import {FLOW_ITEM_HEIGHT,FLOW_ITEM_WIDTH,layoutStageFlow,type FlowItem,type FlowLink,type FlowStage,type FlowStatus,type PlacedItem,type PlacedStage} from './stageFlowLayout';
import './stageFlowChart.css';

const STATUS_ICONS:Record<Exclude<FlowStatus,'none'>,React.ReactNode>={
 done:<Check size={13} aria-hidden="true"/>,running:<LoaderCircle size={13} className="stage-flow-spin" aria-hidden="true"/>,waiting:<Circle size={13} aria-hidden="true"/>,
 'needs-you':<Lock size={13} aria-hidden="true"/>,failed:<CircleAlert size={13} aria-hidden="true"/>,stopped:<OctagonX size={13} aria-hidden="true"/>,
};
const STATUS_LABELS:Record<Exclude<FlowStatus,'none'>,string>={done:'done',running:'running',waiting:'waiting','needs-you':'needs approval',failed:'failed',stopped:'stopped'};

type ItemNode=Node<PlacedItem&{selected?:boolean;connectable:boolean},'item'>;
function ItemCard({data,selected}:NodeProps<ItemNode>){
 const status=data.status&&data.status!=='none'?data.status:null;
 return <div className="stage-flow-item" data-status={status||undefined} data-selected={selected||undefined} style={{width:FLOW_ITEM_WIDTH,minHeight:FLOW_ITEM_HEIGHT}}>
  <Handle type="target" position={Position.Left} isConnectable={data.connectable}/>
  {status&&<span className="stage-flow-status" aria-label={STATUS_LABELS[status]}>{STATUS_ICONS[status]}</span>}
  <div><strong title={data.title}>{data.title}</strong>{data.meta&&<small title={data.meta}>{data.meta}</small>}</div>
  {data.detail&&<div className="stage-flow-tip" role="tooltip"><strong>{data.title}</strong><span>{data.detail}</span></div>}
  <Handle type="source" position={Position.Right} isConnectable={data.connectable}/>
 </div>;
}
type StageNode=Node<PlacedStage,'stage'>;
function StageHeader({data}:NodeProps<StageNode>){
 return <div className="stage-flow-stage" data-status={data.status&&data.status!=='none'?data.status:undefined} style={{width:data.width}}>
  <div><strong>{data.title}</strong>{data.meta&&<small>{data.meta}</small>}</div>
  <i aria-hidden="true"/>
 </div>;
}
const nodeTypes={item:ItemCard,stage:StageHeader};

/**
 * The app's one stage chart. It draws what a host gives it and stores nothing: statuses and numbers
 * must come from a real run or record, and an unknown value is left out.
 */
export default function StageFlowChart({stages,items,links,selectedId,onSelect,onConnect,legend,ariaLabel,minZoom=.35,positions,onMove}:{
 stages:FlowStage[];items:FlowItem[];links:FlowLink[];selectedId?:string;onSelect?(id:string):void;onConnect?(connection:{from:string;to:string}):void;legend?:FlowStatus[];ariaLabel:string;minZoom?:number;
 /** Saved places for items. With onMove, items can be dragged, and moving one commits it once it settles. */
 positions?:Record<string,{x:number;y:number}>;onMove?(moves:Array<{id:string;x:number;y:number}>):void;
}){
 const layout=useMemo(()=>layoutStageFlow(stages,items),[stages,items]);
 const nodes=useMemo<Node[]>(()=>[
  ...layout.stages.filter(stage=>stage.title).map(stage=>({id:'stage:'+stage.id,type:'stage',position:{x:stage.x,y:stage.y},data:stage,draggable:false,selectable:false,connectable:false,focusable:false})),
  ...layout.items.map(item=>({id:item.id,type:'item',position:positions?.[item.id]??{x:item.x,y:item.y},data:{...item,connectable:Boolean(onConnect)},selected:item.id===selectedId,draggable:Boolean(onMove),connectable:Boolean(onConnect)})),
 ],[layout,selectedId,onConnect,positions,onMove]);
 // React Flow is controlled here: follow the pointer locally, then commit one settled move.
 const [shown,setShown]=useState<Node[]>(nodes);
 useEffect(()=>setShown(nodes),[nodes]);
 const onNodesChange=(changes:NodeChange[])=>{
  setShown(current=>applyNodeChanges(changes,current));
  if(!onMove)return;
  const settled=changes.flatMap(change=>change.type==='position'&&change.position&&!change.dragging?[{id:change.id,x:change.position.x,y:change.position.y}]:[]);
  if(settled.length)onMove(settled);
 };
 const edges=useMemo<Edge[]>(()=>links.map(link=>({id:link.from+'>'+link.to,source:link.from,target:link.to,type:'smoothstep',pathOptions:{borderRadius:8},focusable:false,style:link.reached===false?{stroke:'#5a7a90',strokeWidth:1.25,strokeDasharray:'4 4'}:{stroke:'#7fa9c1',strokeWidth:1.25}})),[links]);
 return <div className="stage-flow" role="group" aria-label={ariaLabel}>
  {!!legend?.length&&<div className="stage-flow-legend" aria-label="Status legend">{legend.filter(status=>status!=='none').map(status=><span key={status} data-status={status}><i aria-hidden="true"/>{STATUS_LABELS[status as Exclude<FlowStatus,'none'>]}</span>)}</div>}
  <ReactFlow nodes={shown} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} fitView fitViewOptions={{padding:.1,maxZoom:1}} minZoom={minZoom} maxZoom={1.6} nodesDraggable={Boolean(onMove)} nodesConnectable={Boolean(onConnect)} deleteKeyCode={null} proOptions={{hideAttribution:true}}
   onNodeClick={(_,node)=>{if(node.type==='item')onSelect?.(node.id);}} onConnect={(connection:Connection)=>{if(connection.source&&connection.target)onConnect?.({from:connection.source,to:connection.target});}}>
   <Background variant={BackgroundVariant.Dots} color="var(--ge-track)" gap={18} size={1}/>
  </ReactFlow>
 </div>;
}
