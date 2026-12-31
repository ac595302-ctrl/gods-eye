import {graphHandoffRequestSchema,graphSelectionLimits,type MapGraphPin} from '../../../shared/graphHandoff';
import type {SituationCoverage} from '../contracts/situationCoverage';

export type MapChoice={objectId:string;title:string;kind:string;pin?:MapGraphPin};
export function mapChoices(data:SituationCoverage,name:string,visible:ReadonlyMap<string|undefined,string|undefined>,
  media:SituationCoverage['media'],labels:ReadonlyMap<string|undefined,string>){
  const rows=new Map<string,MapChoice>(),pins=new Map((data.graphPins||[]).map(p=>[p.objectId,p]));
  function add(id:string|undefined,title:string,kind:string,sourceId?:string,edition?:string,articleId?:string){
    if(!id||rows.has(id))return;
    const pin=pins.get(id);
    const same=pin&&pin.sourceId===sourceId&&pin.article?.revision===edition&&pin.article?.id===articleId&&
      (id!==data.pin.objectId||pin.version===data.pin.version);
    rows.set(id,{objectId:id,title,kind,pin:same?pin:undefined});
  }
  add(data.pin.objectId,name,'Situation',data.pin.sourceId);
  for(const {article,recordId,sourceId} of data.articles){
    const id=article.canonicalArticleId,edition=article.canonicalRevisionId;
    if(id&&edition&&visible.get(id)===edition)add(recordId,article.title,'Report',sourceId,edition,id);
  }
  for(const row of data.checked||[])if(row.revision&&visible.get(row.id)===row.revision)
    add(row.recordId,labels.get(row.id)||row.id,'Report',row.sourceId,row.revision,row.id);
  for(const row of media)add(row.id,row.title,row.kind==='radio_station'?'Station':row.kind==='video'?'Video':'Post',row.sourceId);
  return [...rows.values()];
}
export function situationSelection(rows:MapChoice[],selection:ReadonlySet<string>){
  if(selection.size<1||selection.size>graphSelectionLimits.records)return;
  const chosen=rows.filter(row=>selection.has(row.objectId));
  if(chosen.length!==selection.size||chosen.some(row=>!row.pin||row.pin.objectId!==row.objectId))return;
  const result=graphHandoffRequestSchema.safeParse({version:2,stage:'prepare',purpose:'display',
    origin:'world-map',destination:'neural-map',scope:'investigative',relations:[],
    records:chosen.map(row=>({objectId:row.objectId,expectedRevision:row.pin!.revision,mapPin:row.pin}))});
  return result.success?result.data:undefined;
}
