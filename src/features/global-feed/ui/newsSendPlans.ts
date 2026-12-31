import {namedContextLines,storyContextLines,type ResolvedNewsReference} from '../../../shared/newsHandoff';
import type {NewsMapLayer} from '../../../store/useNewsMapLayerStore';
import {articlePlaceResolution,isCurrentArticlePlace} from '../../world-map/runtime/geographic-data/articlePlace';

/** One replaceable layer, so repeated sends do not pile up map layers. */
export const SENT_REPORTING_LAYER_ID='sent-reporting';

/** Only articles with a saved place go on the map; the others are counted, never given a guessed
 * or anchor coordinate. Opening the map is navigation: no model work. */
export function worldMapSendPlan(items:ResolvedNewsReference[],now=Date.now()){
 const placed=items.flatMap(item=>{
  const place=isCurrentArticlePlace(item.article.articlePlace)?articlePlaceResolution(item.article.articlePlace):null;
  return place?[{item,place}]:[];
 });
 const first=placed[0];
 if(!first)return {placed:0,total:items.length,layer:null,focus:null};
 const layer:NewsMapLayer={id:SENT_REPORTING_LAYER_ID,name:'Sent reporting',query:'',locationName:first.place.label,lat:first.place.lat,lng:first.place.lng,region:first.place.region,color:'#22d3ee',enabled:true,articles:placed.map(row=>row.item.article),createdAt:now,updatedAt:now};
 return {placed:placed.length,total:items.length,layer,focus:{lat:first.place.lat,lng:first.place.lng,title:first.item.article.title}};
}

/** The article's saved place, when it is current, as one draft line. */
function placeLine(item:ResolvedNewsReference):string[]{
 const place=isCurrentArticlePlace(item.article.articlePlace)?articlePlaceResolution(item.article.articlePlace):null;
 return place?[`Saved place: ${place.label}`]:[];
}
const passageLines=(item:ResolvedNewsReference)=>item.passage?['Selected passage (verbatim):',item.passage.text,'Passage locator: '+item.passage.sourceId+'/'+item.passage.namespace+' ['+item.passage.start+','+item.passage.end+']']:[];

/** An unsent Report Studio draft: canonical references for the operator to review and send, with the place and the
 * people, organizations, places and topics Memory links each article to (benchmark gap 5), and the stored story each
 * belongs to with its other reports, so the report can compare them (each story once). */
export function reportStudioSendPlan(items:ResolvedNewsReference[]){
 const stories=storyContextLines(items).join('\n');
 return {question:`Report on ${items.length===1?'this article':`these ${items.length} articles`}: what is supported, what differs, and what remains unconfirmed.`,
  context:[...items.map(item=>[item.article.title,`Publisher: ${item.article.source}`,`Published: ${item.article.pubDate||'Not recorded'}`,`Link: ${item.article.link}`,`Article revision: ${item.reference.revisionId}`,...(item.objectId?[`Canonical record: ${item.objectId}`]:[]),item.article.contentSnippet||'',...placeLine(item),...namedContextLines(item.named),...passageLines(item)].filter(Boolean).join('\n')),...(stories?[stories]:[])].join('\n\n')};
}

/** Intel Search keeps the first 3,000 characters of a draft's inline context (intel-search/ui/intelHandoff.ts). */
export const INTEL_DRAFT_TEXT_LIMIT=3000;
const OMITTED_NOTE_ROOM=160;

/** An unsent Intel Search draft: canonical references, the saved place and Memory's recorded links for each article,
 * then the stored stories they belong to with their other reports. Linked records are listed by name (Intel's Memory
 * tools find them by name). The stories come first, then linked records, each only while the whole text fits the draft's
 * limit; what does not fit is named as left out, never cut part way. */
export function intelSearchSendPlan(items:ResolvedNewsReference[]){
 const first=items[0];
 const blocks=items.map(item=>({
  base:[item.article.title,`Canonical record: ${item.objectId}`,`Article revision: ${item.reference.revisionId}`,...placeLine(item),...(item.passage?['Selected passage: '+item.passage.text,'Passage locator: '+item.passage.sourceId+'/'+item.passage.namespace+' ['+item.passage.start+','+item.passage.end+']']:[])].join('\n'),
  named:namedContextLines(item.named,{recordIds:false}).join('\n'),
 }));
 const stories=storyContextLines(items,{links:false}).join('\n');
 let room=INTEL_DRAFT_TEXT_LIMIT-(stories?2:1)*OMITTED_NOTE_ROOM-blocks.reduce((total,block,index)=>total+block.base.length+(index?2:0),0),left=0;
 const storyFits=Boolean(stories)&&stories.length+2<=room;
 if(storyFits)room-=stories.length+2;
 const text=blocks.map(block=>{
  if(!block.named)return block.base;
  if(block.named.length+1<=room){room-=block.named.length+1;return block.base+'\n'+block.named;}
  left++;return block.base;
 }).join('\n\n')+(left?`\n\nThe linked records of ${left} selected ${left===1?'article are':'articles are'} not listed here, to keep this draft short; search Unified Memory for them.`:'')
  +(storyFits&&stories?'\n\n'+stories:stories?'\n\nOther reports of the same story are not listed here, to keep this draft short; search the Feed for the story.':'');
 return {title:`${items.length} selected ${items.length===1?'article':'articles'}`,
  question:items.length===1&&first?`Investigate “${first.article.title}”. Say what is supported, by whom, and what remains unconfirmed.`:'Compare the selected reporting. Identify what is supported, what differs, and what remains unconfirmed.',
  context:{label:'Selected public Unified Memory records',text}};
}
