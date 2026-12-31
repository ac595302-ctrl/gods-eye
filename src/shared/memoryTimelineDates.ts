/** Timeline dates for canonical records: the record's own event time, else its source's publication
 * time or reported event time. Read only; dates are never borrowed from another record. */
export interface TimelineDates{id:string;eventTime?:string;publishedAt?:string}
const iso=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?value:undefined;
export function timelineDatesFor(object:{id:string;kind?:string;metadata?:Record<string,any>}|null,source:{metadata?:Record<string,any>}|null):TimelineDates|null{
 if(!object)return null;
 // A person or organization first seen in an article is not dated by that article: only a source
 // record (evidence) or an event may use its own source's dates.
 const own=object.metadata||{},from=object.kind==='evidence'||object.kind==='event'?source?.metadata||{}:{};
 const eventTime=iso(own.eventTime)||iso(own.occurredAt)||iso(from.eventTime)||iso(from.occurredAt);
 const publishedAt=iso(own.publishedAt)||iso(own.pubDate)||iso(from.publishedAt)||iso(from.pubDate)||iso(from.article?.pubDate);
 return {id:object.id,...(eventTime?{eventTime}:{}),...(publishedAt?{publishedAt}:{})};
}
