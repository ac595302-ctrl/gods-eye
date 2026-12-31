import type {FlowItem,FlowLink,FlowStage} from '../../../components/flow/stageFlowLayout';
import type {MemoryProvenanceFilter} from '../../../shared/memoryProvenance';

export type MemoryFlowSummary={flows:Array<{app:string;kind:string;sources:number;latestAt:number}>;objects:number;relations:number;totalSources?:number;totalGroups?:number};
const APP_LABELS:Record<string,string>={'global-feed':'Global Feed','stock-desk':'Stock Desk','world-map':'World Map',analytics:'Analytics',research:'Research','connector-evidence':'Connected sources','neural-map':'Neural Map',notepad:'Notepad',files:'Unified Files','report-studio':'Report Studio','intel-search':'Intel Search',echo:'Echo Memos','echo-memos':'Echo Memos',lens:'Lens','lens-findings':'Lens',biometric:'Biometric Scan (earlier)',sports:'Sports',timeline:'Timeline'};
const words=(value:string)=>{const text=value.replace(/[-_]+/g,' ').trim();return text?text[0].toUpperCase()+text.slice(1):value;};
const appLabel=(app:string)=>APP_LABELS[app]||words(app);
const count=(value:number,one:string,many=one+'s')=>`${value.toLocaleString()} ${value===1?one:many}`;

/** Local deliveries that haven't reached Memory yet, so the chart isn't read as everything saved. */
export function memoryDeliveryLine(status?:{rejectedCaptures:number;recoverable:number;error:string|null}|null){
 if(!status)return '';
 const parts=[
  status.rejectedCaptures>0?`${count(status.rejectedCaptures,'change')} couldn't be saved.`:'',
  status.recoverable>0?`${count(status.recoverable,'saved change')} ${status.recoverable===1?"hasn't":"haven't"} reached Memory yet.`:'',
  status.error&&!status.rejectedCaptures?'Saving to Memory is paused.':'',
 ].filter(Boolean);
 return parts.length?parts.join(' ')+' These aren\'t counted here.':'';
}

/** Apps, then the kinds of source each sent, then what Memory holds. Every number is a count from the store. */
export function memoryFlowChart(summary:MemoryFlowSummary){
 const apps=new Map<string,number>();
 for(const flow of summary.flows)apps.set(flow.app,(apps.get(flow.app)||0)+flow.sources);
 const total=[...apps.values()].reduce((sum,value)=>sum+value,0);
 const items:FlowItem[]=[...apps].map(([app,sources])=>({id:'app:'+app,stage:'apps',title:appLabel(app),meta:count(sources,'source'),detail:'Show only this app on the map.'}));
 const links:FlowLink[]=[];
 const kinds=new Map<string,number>();
 for(const flow of summary.flows){
  const id=`kind:${flow.app}:${flow.kind}`;
  kinds.set(flow.kind,(kinds.get(flow.kind)||0)+flow.sources);
  items.push({id,stage:'kinds',title:words(flow.kind),meta:`${appLabel(flow.app)} · ${count(flow.sources,'source')}`,detail:'Show only this kind from this app on the map.'});
  links.push({from:'app:'+flow.app,to:id});
 }
 if(summary.flows.length){
  items.push({id:'memory',stage:'memory',title:'Unified Memory',meta:`${count(summary.objects,'record')} · ${count(summary.relations,'link')}`});
  for(const flow of summary.flows)links.push({from:`kind:${flow.app}:${flow.kind}`,to:'memory'});
 }
 const stages:FlowStage[]=summary.flows.length?[
  {id:'apps',title:'Came from',meta:count(apps.size,'app')},
  {id:'kinds',title:'Kind of source',meta:summary.totalGroups&&summary.totalGroups>summary.flows.length?`${count(total,'source')} in the ${summary.flows.length} largest groups · ${count(summary.totalSources||total,'source')} in all`:count(total,'source')},
  {id:'memory',title:'Held in',meta:''},
 ]:[];
 const filterFor=(id:string):MemoryProvenanceFilter|null=>{
  if(id.startsWith('app:'))return {app:id.slice(4)};
  if(id.startsWith('kind:')){const [, app,...kind]=id.split(':');return {app,kind:kind.join(':')};}
  return null;
 };
 return {stages,items,links,filterFor};
}
