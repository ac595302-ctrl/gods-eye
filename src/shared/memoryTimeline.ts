import {MEMORY_RECORD_TYPES,memoryRecordType,type MemoryRecordType} from './memoryRecordPresentation';

/** Unified Memory timeline: every loaded canonical record placed by its best supported date.
 * The date kind is always shown: when it happened (event time), when it was published, or only
 * when it was saved. A record never borrows another record's date, and nothing is interpolated. */
export type TimelineDateKind='happened'|'published'|'saved';
export interface TimelineItem{id:string;label:string;type:MemoryRecordType;lane:string;time:number;dateKind:TimelineDateKind;precision:'day'|'instant'}
type RecordShape=Parameters<typeof memoryRecordType>[0]&{id:string;displayLabel:string;createdAt:string;metadata?:Record<string,any>};
const LANES:Array<{id:string;label:string;types:MemoryRecordType[]}>=[
 {id:'events',label:'Events',types:['event']},
 {id:'people',label:'People & organizations',types:['person','organization']},
 {id:'places',label:'Places',types:['place']},
 {id:'sources',label:'Sources & articles',types:['source']},
 {id:'analysis',label:'Analysis, reports & notes',types:['analysis','report','note','task']},
 {id:'other',label:'Topics & other records',types:['topic','instrument','other']},
];
export const TIMELINE_LANES=LANES.map(({id,label})=>({id,label}));
const parse=(value:unknown)=>{if(typeof value!=='string'||!value.trim())return null;const time=Date.parse(value);if(!Number.isFinite(time))return null;return {time,precision:/^\d{4}-\d{2}-\d{2}$/.test(value.trim())?'day' as const:'instant' as const};};
export function timelineDate(record:RecordShape):{time:number;dateKind:TimelineDateKind;precision:'day'|'instant'}|null{
 const metadata=record.metadata||{};
 const happened=parse(metadata.eventTime)||parse(metadata.occurredAt);if(happened)return {...happened,dateKind:'happened'};
 const published=parse(metadata.publishedAt)||parse(metadata.pubDate)||parse(metadata.article?.pubDate);if(published)return {...published,dateKind:'published'};
 const saved=parse(record.createdAt);return saved?{...saved,dateKind:'saved'}:null;
}
export function memoryTimeline(records:readonly RecordShape[]){
 const items:TimelineItem[]=[];let undated=0;
 for(const record of records){
  const date=timelineDate(record);if(!date){undated++;continue;}
  const type=memoryRecordType(record),lane=LANES.find(row=>row.types.includes(type))?.id||'other';
  items.push({id:record.id,label:record.displayLabel,type,lane,...date});
 }
 items.sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id));
 const lanes=LANES.filter(lane=>items.some(item=>item.lane===lane.id)).map(({id,label})=>({id,label,count:items.filter(item=>item.lane===id).length}));
 return {items,lanes,undated,range:items.length?{start:items[0].time,end:items.at(-1)!.time}:null,
  kinds:{happened:items.filter(item=>item.dateKind==='happened').length,published:items.filter(item=>item.dateKind==='published').length,saved:items.filter(item=>item.dateKind==='saved').length}};
}
export const timelineColor=(type:MemoryRecordType)=>MEMORY_RECORD_TYPES[type].color;
