import React,{useEffect,useMemo,useState} from 'react';
import type {WorldMemoryObject} from '../../../types/worldMemory';
import {memoryTimeline,timelineColor,type TimelineDateKind} from '../../../shared/memoryTimeline';
import {memoryRecordLabel} from '../../../shared/memoryRecordLabel';

const KIND_LABEL:Record<TimelineDateKind,string>={happened:'Happened',published:'Published',saved:'Saved'};
const DAY=86400_000;

/** The library's loaded records as a vertical timeline, newest first, grouped by day (by month when the records
 * span more than four months). Same canonical catalog, search, collection and app filter as the list; selecting a
 * row selects that exact record. 23 Nov 2026: the owner could not read the horizontal lane chart. */
export default function MemoryTimeline({records,activeId,onSelect,hasMore,onMore,busy,checked,onToggle}:{records:WorldMemoryObject[];activeId?:string;onSelect(id:string):void;hasMore:boolean;onMore():void;busy:boolean;
 checked?:Record<string,WorldMemoryObject>;onToggle?(record:WorldMemoryObject):void}){
 // Dates come from each record and, for sources and events, from their own retained source.
 const [dates,setDates]=useState<Record<string,{eventTime?:string;publishedAt?:string}>>({});
 const idKey=records.map(record=>record.id).join('|');
 useEffect(()=>{const owner=new AbortController();const ids=records.map(record=>record.id).slice(0,200);if(!ids.length)return;
  fetch('/api/world-memory/timeline-dates',{method:'POST',signal:owner.signal,credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({objectIds:ids})})
   .then(response=>response.ok?response.json():{dates:[]}).then(value=>{if(!owner.signal.aborted)setDates(Object.fromEntries((value.dates||[]).map((row:any)=>[row.id,row])));}).catch(()=>undefined);
  return ()=>owner.abort();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[idKey]);
 const byId=useMemo(()=>new Map(records.map(record=>[record.id,record])),[records]);
 const timeline=useMemo(()=>memoryTimeline(records.map(record=>dates[record.id]?{...record,metadata:{...record.metadata,...(dates[record.id].eventTime?{eventTime:dates[record.id].eventTime}:{}),...(dates[record.id].publishedAt?{publishedAt:dates[record.id].publishedAt}:{})}}:record) as any),[records,dates]);
 const groups=useMemo(()=>{
  if(!timeline.range)return [];
  const monthly=timeline.range.end-timeline.range.start>120*DAY;
  const out:Array<{key:string;label:string;items:typeof timeline.items}>=[];
  for(const item of [...timeline.items].reverse()){
   const date=new Date(item.time);
   const key=monthly?`${date.getFullYear()}-${date.getMonth()}`:date.toDateString();
   if(out.at(-1)?.key!==key)out.push({key,label:date.toLocaleDateString(undefined,monthly?{month:'long',year:'numeric'}:{weekday:'long',month:'long',day:'numeric',year:'numeric'}),items:[]});
   out.at(-1)!.items.push(item);
  }
  return out;
 },[timeline]);
 if(!timeline.range)return <div className="unified-library-empty"><h2>No dated records loaded</h2><p>{timeline.undated?`${timeline.undated} loaded records have no usable date.`:'Load records to place them in time.'}</p></div>;
 return <section className="memory-timeline" aria-label="Records over time">
  {timeline.undated>0&&<p className="memory-timeline-summary">{timeline.undated} without a date</p>}
  {groups.map(group=><section key={group.key} className="memory-timeline-day" aria-label={group.label}>
   <h3>{group.label}<small>{group.items.length}</small></h3>
   <ol>{group.items.map(item=>{const record=byId.get(item.id),publisher=typeof record?.metadata?.publisher==='string'?record.metadata.publisher:'';
    const time=item.precision==='day'?'':new Date(item.time).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
    return <li key={item.id} className="memory-timeline-item" data-kind={item.dateKind} style={{['--mark' as any]:timelineColor(item.type)}}>
     {checked&&record&&<input type="checkbox" aria-label={`Select ${item.label}`} checked={Boolean(checked[item.id])} onChange={()=>onToggle?.(record)}/>}
     <button type="button" aria-pressed={activeId===item.id} onClick={()=>onSelect(item.id)}>
      <time>{time||KIND_LABEL[item.dateKind]}</time><i aria-hidden="true"/>
      <span><strong>{item.label}</strong><small>{record?memoryRecordLabel(record):item.type}{publisher?' · '+publisher:''}{time?' · '+KIND_LABEL[item.dateKind].toLowerCase():''}</small></span>
     </button>
    </li>;})}</ol>
  </section>)}
  {hasMore&&<button type="button" className="unified-library-more" disabled={busy} onClick={onMore}>Load older records</button>}
 </section>;
}
