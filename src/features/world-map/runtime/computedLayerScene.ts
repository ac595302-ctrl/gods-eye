import {MAX_SCENE_NODES,stackedFormation,type NodeScene,type SceneFormation} from '../../../components/nodeEngine/nodeScene';
import {plainHeader,type LayerColumns,type LayerResult,type LayerTable} from './computedLayer';

const MAX_DETAILS=8,MAX_GROUPS=12;

/** The table as the Node Engine reads it: its true shape on the ground, seen from above. North stays
 * up, and a degree of longitude is shrunk by latitude so a place keeps its real proportions. */
function placeFormation(points:LayerResult['points'],size=2.4):Float32Array{
 const positions=new Float32Array(points.length*3);
 let south=90,north=-90,west=180,east=-180,low=Infinity,high=-Infinity;
 for(const point of points){south=Math.min(south,point.lat);north=Math.max(north,point.lat);west=Math.min(west,point.lng);east=Math.max(east,point.lng);low=Math.min(low,point.value);high=Math.max(high,point.value);}
 const middle=(south+north)/2,shrink=Math.cos(middle*Math.PI/180),span=Math.max(north-south,(east-west)*shrink,1e-9),centre=(west+east)/2,rise=Math.max(high-low,1e-9);
 points.forEach((point,index)=>{
  positions[index*3]=(point.lng-centre)*shrink/span*size;
  positions[index*3+1]=(point.lat-middle)/span*size;
  positions[index*3+2]=(point.value-low)/rise*.55;
 });
 return positions;
}

/** One column per group, each a block of dots, so the larger group is visibly the larger group. */
function groupFormation(labels:string[],groups:string[],width=4.4,height=2.05):Float32Array{
 const positions=new Float32Array(labels.length*3),columns=groups.length,slot=width/columns,seen=new Map<string,number>();
 const counts=new Map(groups.map(group=>[group,labels.filter(label=>label===group).length])),tallest=Math.max(1,...counts.values());
 const across=Math.max(1,Math.ceil(Math.sqrt(tallest*(slot*.8)/height))),gap=Math.min(slot*.8/across,height/Math.ceil(tallest/across));
 labels.forEach((label,index)=>{
  const order=seen.get(label)||0;seen.set(label,order+1);
  const column=groups.indexOf(label);
  positions[index*3]=(column+.5)*slot-width/2+((order%across)-(across-1)/2)*gap;
  positions[index*3+1]=Math.floor(order/across)*gap-height/2;
 });
 return positions;
}

/** The computed layer's translator. Every node is one row, and opening it shows that row's own cells. */
export function computedLayerScene(table:LayerTable,columns:LayerColumns,result:LayerResult):NodeScene{
 const points=result.points.slice(0,MAX_SCENE_NODES);
 const measure=result.measureName.toLowerCase();
 const formations:SceneFormation[]=[
  {id:'place',label:'Where they are',description:`Seen from above with north up. Taller dots have a higher ${measure}. Drag to turn it.`,positions:placeFormation(points),axes:[{label:'East to west'},{label:'South to north'},{label:plainHeader(result.measureName),low:'Lower',high:'Higher'}]},
  {id:'measure',label:'By measure',description:`Stacked by ${measure}, so counting dots is reading the chart.`,positions:stackedFormation(points.map(point=>point.value),{bins:30,width:4.6,height:2.05,across:3}),axes:[{label:plainHeader(result.measureName),low:'Lower',high:'Higher'},{label:'How many'}]},
 ];
 for(const column of columns.categories){
  if(column===columns.label)continue;
  const labels=points.map(point=>table.rows[point.row]?.[column]||'Not in the table'),groups=[...new Set(labels)].sort();
  if(groups.length<2||groups.length>MAX_GROUPS)continue;
  formations.push({id:'group',label:`By ${plainHeader(table.headers[column]).toLowerCase()}`,description:`One block for each ${plainHeader(table.headers[column]).toLowerCase()}: ${groups.join(', ')}.`,positions:groupFormation(labels,groups),axes:[{label:plainHeader(table.headers[column])},{label:'How many'}]});
  break;
 }
 return {version:1,title:`${table.name}: ${points.length.toLocaleString()} ${points.length===1?'place':'places'}`,space:'geo',source:table.sample?'Made-up sample data':table.name,
  legend:`Each dot is one row of the table.${table.sample?' This is made-up data.':''}${result.points.length>points.length?` The first ${points.length.toLocaleString()} are shown.`:''}`,
  nodes:points.map(point=>({id:point.id,label:point.label,tone:point.tone,ref:{kind:'observation',id:`${table.name}:row:${point.row}`},
   details:[[result.measureName,`${point.value.toFixed(1)}${result.unit?` ${result.unit}`:''}`] as [string,string],...table.headers.slice(0,MAX_DETAILS).map((header,index):[string,string]=>[plainHeader(header),table.rows[point.row]?.[index]||'Not in the table'])]})),
  formations};
}
