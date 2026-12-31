export type HeatmapInput = {symbol:string;volume?:number};
export type HeatmapCell = {symbol:string;x:number;y:number;width:number;height:number};
/** Bounded binary treemap. Volume weights only when every row has usable volume. */
export function marketHeatmap(items:HeatmapInput[]):{cells:HeatmapCell[];weighted:boolean}{
 const unique=[...new Map(items.slice(0,60).map(item=>[item.symbol,item])).values()];
 const weighted=unique.length>0&&unique.every(item=>Number.isFinite(item.volume)&&(item.volume||0)>0);
 const rows=unique.map(item=>({...item,weight:weighted?item.volume!:1})).sort((a,b)=>b.weight-a.weight);
 const cells:HeatmapCell[]=[];
 const split=(group:typeof rows,x:number,y:number,width:number,height:number)=>{
  if(!group.length)return;
  if(group.length===1){cells.push({symbol:group[0].symbol,x,y,width,height});return;}
  const total=group.reduce((sum,row)=>sum+row.weight,0);let pivot=1,first=group[0].weight;
  while(pivot<group.length-1&&Math.abs(first+group[pivot].weight-total/2)<Math.abs(first-total/2)){first+=group[pivot++].weight;}
  const ratio=first/total;
  if(width>=height){split(group.slice(0,pivot),x,y,width*ratio,height);split(group.slice(pivot),x+width*ratio,y,width*(1-ratio),height);}
  else{split(group.slice(0,pivot),x,y,width,height*ratio);split(group.slice(pivot),x,y+height*ratio,width,height*(1-ratio));}
 };
 split(rows,0,0,100,100);return {cells,weighted};
}
