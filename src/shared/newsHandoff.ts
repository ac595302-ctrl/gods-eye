import {z} from 'zod';
import type {Article} from '../store/useNewsStore';
import type {CanonicalParentPin} from './canonicalParentPins';
import {newsPassageRequestSchema,type NewsPassageRequest,type RetainedNewsPassage} from './readerSource';

/** Public-News slice of the shared handoff. A transient selection, never a
 * research store or a permission grant. The server resolves every reference. */
export const newsReferenceSchema=z.object({articleId:z.string().min(1).max(180),revisionId:z.string().min(1).max(180)}).strict();
export type NewsReference=z.infer<typeof newsReferenceSchema>;
/** A nominated exact public Reader source. Identity only, never authority. */
export interface ReaderOwnerBinding {reference:NewsReference;url:string;objectId?:string;sourceId?:string}
export const newsHandoffSchema=z.object({version:z.literal(1),origin:z.enum(['global-feed','article-reader']),records:z.array(newsReferenceSchema).min(1).max(60),passage:newsPassageRequestSchema.optional(),pinMemoryInputs:z.literal(true).optional()}).strict()
 .refine(value=>new Set(value.records.map(record=>record.articleId)).size===value.records.length,'Choose each publication once.')
 .refine(value=>!value.passage||value.records.some(record=>record.articleId===value.passage!.articleId&&record.revisionId===value.passage!.revisionId),'The passage must belong to this selection.');
export type NewsHandoff=z.infer<typeof newsHandoffSchema>;
/** A person, organization, place, market instrument or topic that Memory's stored relations link to a handed-off article
 * (research benchmark gap 5). Read by the server; the client never supplies it. `link` is the recorded relation's words. */
export const NEWS_HANDOFF_NAMED_TYPES=['person','organization','place','instrument','topic'] as const;
export const NEWS_HANDOFF_NAMED_LIMIT=12;
export interface NewsHandoffNamed {objectId:string;label:string;type:(typeof NEWS_HANDOFF_NAMED_TYPES)[number];link:string}
/** The stored story a handed-off article belongs to, with other reports of it that are not in the selection (research
 * benchmark gap 5: the story cluster travels). Read by the server from the canonical story; the client never supplies it.
 * `reportCount` counts every report the story holds, the selected ones included; `reports` lists at most
 * NEWS_HANDOFF_STORY_LIMIT others, newest first, each checked like a handed-off article. */
export const NEWS_HANDOFF_STORY_LIMIT=8;
export interface NewsHandoffStoryReport {articleId:string;revisionId:string;title:string;publisher:string;date:string;url:string;objectId?:string}
export interface NewsHandoffStory {storyId:string;label:string;reportCount:number;reports:NewsHandoffStoryReport[]}
export interface ResolvedNewsReference {reference:NewsReference;readerSource?:{id:string;expiresAt:string|null};objectId?:string;article:Article;passage?:RetainedNewsPassage;parentPin?:CanonicalParentPin;named?:NewsHandoffNamed[];story?:NewsHandoffStory}
const NAMED_HEADINGS:Record<NewsHandoffNamed['type'],string>={person:'People',organization:'Organizations',place:'Places',instrument:'Market instruments',topic:'Topics'};
/** The named records of one article as draft lines, one line per type: "People: Name (mentions; record id); …". Empty when
 * none. `recordIds: false` leaves the ids out for a draft whose tools find records by name (Intel Search). */
export function namedContextLines(named:readonly NewsHandoffNamed[]|undefined,{recordIds=true}:{recordIds?:boolean}={}):string[]{
 if(!named?.length)return [];
 return ['Linked in Unified Memory (recorded links, as stored; not reviewed here):',...NEWS_HANDOFF_NAMED_TYPES.flatMap(type=>{
  const items=named.filter(item=>item.type===type);
  return items.length?[`${NAMED_HEADINGS[type]}: ${items.map(item=>`${item.label} (${item.link}${recordIds?`; record ${item.objectId}`:''})`).join('; ')}`]:[];
 })];
}
/** Each distinct story of the handed-off articles once, in selection order, as draft lines: the story, how many reports
 * it holds, and the other reports not selected (publisher, date, title; with the link and revision when `links`). A story
 * is listed when it holds other reports or joins two selected articles. */
export function storyContextLines(items:readonly ResolvedNewsReference[],{links=true}:{links?:boolean}={}):string[]{
 const seen=new Set<string>(),lines:string[]=[];
 for(const item of items){
  const story=item.story;if(!story||seen.has(story.storyId))continue;seen.add(story.storyId);
  const selected=items.filter(other=>other.story?.storyId===story.storyId).length,count=Math.max(story.reportCount,selected),others=count-selected;
  // A story of one selected report says nothing the article does not.
  if(!others&&selected<2)continue;
  lines.push(`Story “${story.label}”: ${count} ${count===1?'report':'reports'} recorded; ${selected} selected${others?`, ${others} not selected`:''}.`);
  if(story.reports.length)lines.push(...story.reports.map(report=>`- ${report.publisher}, ${report.date?report.date.slice(0,10):'no date'}: ${report.title}`+(links?` (${report.url}; revision ${report.revisionId})`:'')));
  if(others>story.reports.length)lines.push(`- ${others-story.reports.length} more not listed here.`);
 }
 return lines.length?['Same stories (stored story records; other reports not selected, as retained, not reviewed here):',...lines]:[];
}

export {NewsRevisionChanged,newsReference,resolveNewsReferences,type NewsUpdatedReference} from './newsReferences';
