import type {LocatedPoint} from '../../../components/nodeEngine/located/locatedScene';
import {CATEGORY_MODELS} from '../../world-map/runtime/categoryModelSpecs';
import {airportModelCategory,powerPlantModelCategory} from '../../world-map/runtime/categoryModels';
import {number,text,type Cell,type SourceGeography} from './sourceGeography';

/** The located scene's points for the rows that have a position: the row's own values as details, its kind's model when
 * the column is that vocabulary, sized by the size column when there is one. */
export function sourcePoints(sourceId:string,headers:readonly string[],rows:ReadonlyArray<{id:string;location:string;values:ReadonlyArray<Cell>}>,geography:SourceGeography):LocatedPoint[]{
 const points:LocatedPoint[]=[];
 for(const row of rows){
  const lat=number(row.values[geography.lat]),lng=number(row.values[geography.lng]);
  if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)continue;
  const kind=geography.kind===null?'':text(row.values[geography.kind]),size=geography.size===null?NaN:number(row.values[geography.size]);
  const category=geography.models==='power-plants'?powerPlantModelCategory(kind):geography.models==='airports'?airportModelCategory(kind):null;
  const details:Array<[string,string]>=[['Source row',row.location],...headers.map((header,index):[string,string]=>[header||`Field ${index+1}`,text(row.values[index])||'Empty']).slice(0,12)];
  points.push({id:row.id,label:(geography.label===null?'':text(row.values[geography.label]))||row.location,lat,lng,size:Number.isFinite(size)?size:null,
   model:category?{key:category,spec:CATEGORY_MODELS[category]}:null,ref:{kind:'observation',id:`${sourceId}:${row.id}`},details});
 }
 return points;
}
