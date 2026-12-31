import {measuredFormation,stackedFormation,type NodeScene} from '../../../components/nodeEngine/nodeScene';
import type {SimulatedPath} from './valuationModel';

/** The valuation's translator: one node for each simulated future, with its own settings. */
export function valuationNodeScene({symbol,paths,price,source,format}:{symbol:string;paths:SimulatedPath[];price?:number;source:string;format(value:number):string}):NodeScene{
 // Colour by place in this range, so the settings that drive value show even when all beat the price.
 const sorted=paths.map(path=>path.perShare).sort((a,b)=>a-b),middle=sorted[Math.floor(sorted.length/2)]??0,spread=Math.max((sorted[Math.floor(sorted.length*.95)]??0)-(sorted[Math.floor(sorted.length*.05)]??0),1e-9);
 const above=price===undefined?null:sorted.filter(value=>value>price).length;
 const pct=(value:number)=>`${value.toFixed(1)}%`;
 return {version:1,title:`${symbol}: every simulated future`,space:'abstract',source,
  legend:`Each dot is one future. Warm dots are its lower values, cool its higher.${above===null?'':` ${above} of ${sorted.length} are worth more than today's price.`}`,
  nodes:paths.map((path,index)=>({id:`future-${index}`,label:`Future ${index+1}`,tone:Math.max(-1,Math.min(1,(path.perShare-middle)/spread*2)),ref:{kind:'calculation',id:`${symbol}:future:${index}`},
   details:[['Worth per share',format(path.perShare)],['Revenue growth',pct(path.settings.growthPct)],['Cash margin',pct(path.settings.fcfMarginPct)],['Discount rate',pct(path.settings.discountPct)],['Long-run growth',pct(path.settings.terminalGrowthPct)]]})),
  formations:[
   {id:'value',label:'By value',description:'Stacked by what each future makes a share worth.',positions:stackedFormation(paths.map(path=>path.perShare),{bins:30,width:6.4,height:2.05,across:4}),axes:[{label:'Worth per share',low:'Less',high:'More'}]},
   {id:'settings',label:'By settings',description:'Placed by the settings that produced each future. Drag to turn it.',positions:measuredFormation(paths.map(path=>[path.settings.growthPct,path.settings.fcfMarginPct,path.settings.discountPct]),[4.6,2.1,2.4]),axes:[{label:'Across: revenue growth'},{label:'Up: cash margin'},{label:'Depth: discount rate'}]},
  ]};
}
