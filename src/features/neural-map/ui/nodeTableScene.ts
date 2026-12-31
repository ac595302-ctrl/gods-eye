import {measuredFormation,stackedFormation,MAX_SCENE_NODES,type NodeScene,type SceneNode} from '../../../components/nodeEngine/nodeScene';
import {SCENE_PALETTE} from '../../../components/nodeEngine/buildSceneFromSpec';
import {parseLayerTable,plainHeader} from '../../world-map/runtime/computedLayer';

const number=(value?:string)=>{const clean=(value||'').replace(/[$€£,\s%]/g,'');return /^-?\d*\.?\d+$/.test(clean)?Number(clean):NaN;};
const MAX_GROUPS=12,MAX_DETAILS=10;

/** Any table as nodes, for free. One dot per row, arranged only by the columns it actually has. */
export function tableScene(text:string,name:string):NodeScene|null{
 const table=parseLayerTable(text,name);
 if(table.rows.length<2||table.headers.length<2)return null;
 const rows=table.rows.slice(0,MAX_SCENE_NODES),columns=table.headers.map((_,column)=>rows.map(row=>row[column]));
 const numeric=columns.flatMap((values,column)=>{const filled=values.filter(Boolean);return filled.length&&filled.filter(value=>Number.isFinite(number(value))).length/filled.length>=.9?[column]:[];});
 const category=columns.findIndex((values,column)=>{if(numeric.includes(column))return false;const distinct=new Set(values.filter(Boolean)).size;return distinct>=2&&distinct<=MAX_GROUPS&&distinct<rows.length;});
 const labelColumn=columns.findIndex((values,column)=>!numeric.includes(column)&&column!==category&&new Set(values).size>rows.length*.5);
 if(!numeric.length)return null;
 const measure=numeric[0],values=rows.map(row=>number(row[measure])),known=rows.map((_,index)=>index).filter(index=>Number.isFinite(values[index]));
 if(known.length<2)return null;
 const kept=known.map(index=>rows[index]),measured=known.map(index=>values[index]);
 let low=Infinity,high=-Infinity;for(const value of measured){low=Math.min(low,value);high=Math.max(high,value);}
 const span=Math.max(high-low,1e-9),groups=category>=0?[...new Set(kept.map(row=>row[category]||'Not in the table'))].sort():[];
 const nodes:SceneNode[]=kept.map((row,index)=>({id:`row-${known[index]}`,label:row[labelColumn>=0?labelColumn:0]||`Row ${known[index]+2}`,tone:(measured[index]-low)/span*2-1,...(category>=0?{group:`g-${groups.indexOf(row[category]||'Not in the table')}`}:{}),ref:{kind:'observation',id:`${name}:row:${known[index]+2}`},details:table.headers.slice(0,MAX_DETAILS).map((header,column):[string,string]=>[plainHeader(header),row[column]||'Not in the table'])}));
 const axis=(column:number,index:number)=>{const value=number(kept[index][column]);return Number.isFinite(value)?value:0;};
 const formations:NodeScene['formations']=[];
 if(numeric.length>=2){
  const third=numeric[2],rowsAt=kept.map((_,index):[number,number,number]=>[axis(numeric[0],index),axis(numeric[1],index),third!==undefined?axis(third,index):0]);
  formations.push({id:'measured',label:'Plotted',description:`Placed by ${[numeric[0],numeric[1],third].filter(column=>column!==undefined).map(column=>plainHeader(table.headers[column as number]).toLowerCase()).join(', ')}. A missing value sits at zero on that axis.`,positions:measuredFormation(rowsAt,[3.2,2.2,third!==undefined?2:0]),axes:[{label:plainHeader(table.headers[numeric[0]]),low:'Lower',high:'Higher'},{label:plainHeader(table.headers[numeric[1]])},...(third!==undefined?[{label:plainHeader(table.headers[third])}]:[])]});
 }
 formations.push({id:'stack',label:`By ${plainHeader(table.headers[measure]).toLowerCase()}`,description:`Stacked by ${plainHeader(table.headers[measure]).toLowerCase()}, so counting dots is reading the chart.`,positions:stackedFormation(measured,{bins:28,width:4.4,height:2.05,across:3}),axes:[{label:plainHeader(table.headers[measure]),low:'Lower',high:'Higher'},{label:'How many'}]});
 if(category>=0){
  const positions=new Float32Array(kept.length*3),seen=new Map<string,number>(),counts=groups.map(group=>kept.filter(row=>(row[category]||'Not in the table')===group).length),tallest=Math.max(...counts),across=Math.max(1,Math.ceil(Math.sqrt(tallest/4))),slot=4.4/groups.length,gap=Math.min(slot*.8/across,2.05/Math.max(1,Math.ceil(tallest/across)));
  kept.forEach((row,index)=>{const group=row[category]||'Not in the table',order=seen.get(group)||0;seen.set(group,order+1);positions[index*3]=(groups.indexOf(group)+.5)*slot-2.2+((order%across)-(across-1)/2)*gap;positions[index*3+1]=Math.floor(order/across)*gap-1.02;});
  formations.push({id:'group',label:`By ${plainHeader(table.headers[category]).toLowerCase()}`,description:`One block for each ${plainHeader(table.headers[category]).toLowerCase()}: ${groups.join(', ')}.`,positions,axes:[{label:plainHeader(table.headers[category])},{label:'How many'}]});
 }
 const dropped=rows.length-kept.length;
 return {version:1,title:`${name}: ${kept.length.toLocaleString()} rows`,space:'abstract',source:name,nodes,formations,
  ...(category>=0?{groups:groups.map((group,index)=>({id:`g-${index}`,label:group,color:SCENE_PALETTE[index%SCENE_PALETTE.length]}))}:{}),
  legend:`One dot per row.${dropped?` ${dropped.toLocaleString()} rows without a ${plainHeader(table.headers[measure]).toLowerCase()} are left out.`:''}${table.rows.length>rows.length?` The first ${rows.length.toLocaleString()} rows are shown.`:''}`,
  basis:{kind:'source',note:`Every dot is a row of ${name}. Nothing was estimated or filled in.`}};
}
