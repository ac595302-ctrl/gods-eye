import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {decodeHtmlText} from '../../../shared/htmlText';
import {captureDate,normalizeDomain,type HistoryExtra,type PageComparison,type ToolResult} from '../contracts/investigate';
import {getJson,getText,nothingAnswered,plainReason,toolError,type ToolFetch} from './toolFetch';

const MAX_CAPTURES=3000,MAX_LINES=1600;
export function historyUrl(input:string):string|null{
 const text=input.trim();
 if(!text||text.length>1500)return null;
 let url:URL;
 try{url=new URL(/^https?:\/\//i.test(text)?text:'https://'+text);}catch{return null;}
 if(!normalizeDomain(url.hostname)||url.username||url.password)return null;
 url.hash='';
 return url.href.replace(/^https?:\/\//,'').replace(/\/$/,'');
}
/** "2015 to 2019, 2022": a run of years is one entry. */
export const yearRanges=(years:number[])=>{const runs:Array<[number,number]>=[];for(const year of years){const last=runs.at(-1);if(last&&year===last[1]+1)last[1]=year;else runs.push([year,year]);}return runs.map(([from,to])=>from===to?String(from):`${from} to ${to}`).join(', ');};
/** The different versions of a page in the Wayback Machine (identical repeats are folded into one). A page with more
 * versions than the limit keeps the newest: a negative limit asks the archive for the last rows of its list (F-463). */
export async function pageHistory(input:string,options:{signal:AbortSignal;fetchUrl?:ToolFetch;now?:Date}):Promise<ToolResult<HistoryExtra>>{
 const url=historyUrl(input);
 if(!url)throw toolError('Enter a public web address, such as example.org/about.');
 const retrievedAt=(options.now||new Date()).toISOString();
 const rows=(await getJson<string[][]>(options.fetchUrl||safeExternalFetch,`https://web.archive.org/cdx/search/cdx?${new URLSearchParams({url,output:'json',fl:'timestamp,statuscode,digest,length,mimetype',collapse:'digest',limit:String(-MAX_CAPTURES)})}`,options.signal,{limit:4*1024*1024,timeoutMs:30_000}).catch(error=>{options.signal.throwIfAborted();const reason=plainReason(error);throw nothingAnswered([{reason}],`The Wayback Machine could not be read. ${reason}`);})).slice(1);
 const captures=rows.filter(row=>/^\d{14}$/.test(row[0])).map(([timestamp,status,digest,length])=>({timestamp,status:status||'-',digest,length:Number(length)||0})).sort((a,b)=>a.timestamp.localeCompare(b.timestamp)),truncated=rows.length>=MAX_CAPTURES;
 const pages=captures.filter(item=>item.status==='200'||item.status==='-'),years=new Map<string,number>();
 for(const item of captures)years.set(item.timestamp.slice(0,4),(years.get(item.timestamp.slice(0,4))||0)+1);
 return {tool:'history',subject:url,title:url,retrievedAt,
  summary:captures.length?`${truncated?'The newest ':''}${captures.length.toLocaleString('en-US')} different version${captures.length===1?'':'s'} of ${url}${truncated?',':''} between ${captureDate(captures[0].timestamp).slice(0,10)} and ${captureDate(captures[captures.length-1].timestamp).slice(0,10)}.`:`The Wayback Machine has no capture of ${url}.`,
  sections:captures.length?[{id:'span',title:'Archive',facts:[{label:truncated?'Oldest version listed':'First version',value:captureDate(captures[0].timestamp),url:`https://web.archive.org/web/${captures[0].timestamp}/${url}`},{label:'Latest version',value:captureDate(captures[captures.length-1].timestamp),url:`https://web.archive.org/web/${captures[captures.length-1].timestamp}/${url}`},...(pages.length<captures.length?[{label:'Can be opened',value:`${pages.length.toLocaleString('en-US')} of ${captures.length.toLocaleString('en-US')}`,note:'The others moved elsewhere or answered with an error.'}]:[]),{label:'Years covered',value:yearRanges([...years.keys()].map(Number).sort((a,b)=>a-b))}],...(truncated?{note:'This page changes often. The newest versions are listed; older ones are in the archive’s own calendar.'}:{})}]:[],
  sources:[{name:'Wayback Machine',url:`https://web.archive.org/web/*/${url}`,retrievedAt}],failed:[],entities:[{key:`page:${url}`,kind:'page',label:url,url:`https://${url}`},{key:`domain:${url.split('/')[0].replace(/^www\./,'')}`,kind:'domain',label:url.split('/')[0].replace(/^www\./,'')}],
  links:[{from:`page:${url}`,to:`domain:${url.split('/')[0].replace(/^www\./,'')}`,relation:'linked_to',text:`${url} is a page of this domain.`,source:'Wayback Machine'}],extra:{url,captures,truncated}};
}
/** Readable lines of an archived page: text blocks only, in order, without scripts, styles or navigation markup. */
export function pageLines(html:string):string[]{
 const body=html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi,' ');
 const text=body.replace(/<(br|hr)\b[^>]*>/gi,'\n').replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|td|th|table|section|article|header|footer|main|nav|aside|blockquote|dt|dd|figcaption|option|form|button)\b[^>]*>/gi,'\n').replace(/<[^>]+>/g,' ');
 return decodeHtmlText(text).split('\n').map(line=>line.replace(/\s+/g,' ').trim()).filter(line=>line.length>1).slice(0,MAX_LINES);
}
/** Lines added and removed between two versions, in page order (longest common run of lines). */
export function compareLines(before:string[],after:string[]){
 const rows=before.length,columns=after.length,table=new Uint16Array((rows+1)*(columns+1)),at=(row:number,column:number)=>row*(columns+1)+column;
 for(let row=rows-1;row>=0;row--)for(let column=columns-1;column>=0;column--)table[at(row,column)]=before[row]===after[column]?table[at(row+1,column+1)]+1:Math.max(table[at(row+1,column)],table[at(row,column+1)]);
 const added:string[]=[],removed:string[]=[];
 let row=0,column=0,kept=0;
 while(row<rows&&column<columns){
  if(before[row]===after[column]){kept++;row++;column++;}
  else if(table[at(row+1,column)]>=table[at(row,column+1)])removed.push(before[row++]);
  else added.push(after[column++]);
 }
 removed.push(...before.slice(row));added.push(...after.slice(column));
 return {added,removed,kept};
}
export async function comparePages(input:{url:string;from:string;to:string},options:{signal:AbortSignal;fetchUrl?:ToolFetch}):Promise<PageComparison>{
 const url=historyUrl(input.url);
 if(!url||!/^\d{14}$/.test(input.from)||!/^\d{14}$/.test(input.to))throw toolError('Choose two captures of one page.');
 const [from,to]=[input.from,input.to].sort();
 // "id_" asks the archive for the page as captured, without its own toolbar.
 const read=async(timestamp:string)=>pageLines((await getText(options.fetchUrl||safeExternalFetch,`https://web.archive.org/web/${timestamp}id_/http://${url}`,options.signal,{limit:3*1024*1024,timeoutMs:40_000,accept:'text/html',allowStatus:[403,404]})).text);
 const [before,after]=await Promise.all([read(from),read(to)]),result=compareLines(before,after);
 return {url,from,to,added:result.added.slice(0,300),removed:result.removed.slice(0,300),kept:result.kept,truncated:before.length>=MAX_LINES||after.length>=MAX_LINES||result.added.length>300||result.removed.length>300};
}
