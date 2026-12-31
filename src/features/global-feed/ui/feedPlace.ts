/** Where the operator was in Global Feed, for this window only: a reload or a visit to another feature returns there.
 * An explicit launch (a shortcut, a handoff, a deep link) always wins. Nothing here is saved work. */
const KEY='gods-eye:feed-place:v1';
// Every tab, Radio and Review included (6 Dec 2026: returning from Radio fell back to Live Feed).
const VIEWS=new Set(['feed','wire','for-you','watch','radio','social','lens','timeline','memory-review','sports-desk','stock-desk']);
export interface FeedPlace{view:string;topic:string}
export function readFeedPlace(storage:Pick<Storage,'getItem'>|undefined=typeof sessionStorage==='undefined'?undefined:sessionStorage):FeedPlace|null{
 try{
  const value=JSON.parse(storage?.getItem(KEY)||'null');
  if(!value||typeof value.topic!=='string'||!VIEWS.has(value.view))return null;
  // A desk belongs to its own topic.
  if(value.view==='stock-desk'&&value.topic!=='FINANCE'||value.view==='sports-desk'&&value.topic!=='SPORTS')return null;
  return {view:value.view,topic:value.topic};
 }catch{return null;}
}
export function writeFeedPlace(place:FeedPlace,storage:Pick<Storage,'setItem'>|undefined=typeof sessionStorage==='undefined'?undefined:sessionStorage){
 if(!VIEWS.has(place.view))return;
 try{storage?.setItem(KEY,JSON.stringify(place));}catch{/* a private window forgets its place */}
}
