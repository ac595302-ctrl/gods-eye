/** Investigation tools: one subject in, public records out, each fact with the source that said it. Shared by the
 * browser and the server; no I/O here. A missing source is listed as missing, never filled in. */
export const TOOL_IDS=['domain','host','history','username','company','spending','nonprofit','wallet','aircraft','flaw','mail','shadow'] as const;
export type ToolId=typeof TOOL_IDS[number];
export interface ToolSource{name:string;url:string;retrievedAt:string}
export interface ToolFact{label:string;value:string;url?:string;note?:string;warn?:boolean}
export interface ToolTable{columns:string[];rows:Array<{cells:string[];url?:string;warn?:boolean;/** What a press on its first cell looks up in this app. */look?:{tool:ToolId;subject:string}}>;more?:number}
export interface ToolSection{id:string;title:string;facts?:ToolFact[];table?:ToolTable;tags?:string[];note?:string}
/** Things named by a result, for the graph. The key is the thing's own identifier, never its display name. */
export interface ToolEntity{key:string;kind:'domain'|'ip-address'|'organization'|'wallet'|'account'|'page'|'aircraft'|'vulnerability';label:string;detail?:string;url?:string}
export interface ToolLink{from:string;to:string;relation:'linked_to'|'subsidiary_of'|'owns'|'located_at'|'reported_by';text:string;source:string}
export interface ToolResult<Extra=unknown>{tool:ToolId;subject:string;title:string;summary:string;retrievedAt:string;sections:ToolSection[];sources:ToolSource[];failed:Array<{source:string;reason:string}>;entities:ToolEntity[];links:ToolLink[];extra:Extra}

export interface DomainExtra{scans:Array<{url:string;time:string;screenshot:string;result:string;ip?:string;country?:string;title?:string;malicious?:boolean}>;archive:{first?:string;last?:string;years:Array<[string,number]>}}
export interface HistoryExtra{url:string;captures:Array<{timestamp:string;status:string;digest:string;length:number}>;truncated:boolean}
export interface PageComparison{url:string;from:string;to:string;added:string[];removed:string[];kept:number;truncated:boolean}
export type UsernameState='found'|'not found'|'unclear'|'refused';
export interface UsernameHit{site:string;category:string;url:string;state:UsernameState}
export interface UsernameExtra{checked:number;total:number;hits:UsernameHit[];categories:Array<[string,number]>}
export interface CompanyNode{lei:string;name:string;country?:string;status?:string;level:'ultimate parent'|'direct parent'|'company'|'child'}
export interface SanctionMatch{name:string;uid:string;type:string;programs:string;score:number;alias?:string;remarks:string;url:string}
export interface CompanyExtra{candidates:Array<{lei:string;name:string;country:string;city:string;status:string;registeredAs?:string}>;tree:CompanyNode[];childrenTotal:number;sanctions:SanctionMatch[];listDate?:string}
export interface WalletFlow{address:string;inAmount:number;outAmount:number;transactions:number;label?:string;listed?:SanctionMatch}
export interface WalletExtra{chain:'bitcoin'|'ethereum';unit:string;balance:number;received:number;sent:number;transactions:number;flows:WalletFlow[];series:Array<{time:string;amount:number;direction:'in'|'out';counterparty?:string;tx:string}>;listed?:SanctionMatch;sampled:number}

/** Amounts by year, drawn as columns: one or two kinds of amount, in US dollars. */
export interface YearsExtra{years:{heading:string;kinds:string[];rows:Array<{year:number;values:number[]}>;note?:string}|null}
export interface AircraftExtra{photo:{src:string;link?:string;credit:string}|null;position:{lat:number;lng:number;said:string}|null}
/** "$3.8 billion": a money amount the way a person says it. */
export const dollars=(value:number)=>{const size=Math.abs(value),sign=value<0?'−':'';for(const [step,word] of [[1e12,' trillion'],[1e9,' billion'],[1e6,' million']] as const)if(size>=step)return `${sign}$${(size/step).toLocaleString('en-US',{maximumSignificantDigits:3})}${word}`;return `${sign}$${Math.round(size).toLocaleString('en-US')}`;};

/** The first whole sentences within `size` characters, and never less than one: a text is not cut inside a sentence. */
export const wholeSentences=(text:string,size:number)=>{let kept='';for(const part of text.trim().split(/(?<=[.!?])\s+(?=[A-Z0-9])/)){if(kept&&kept.length+1+part.length>size)break;kept=kept?`${kept} ${part}`:part;}return kept;};
/** "10 Dec 2021" */
export const dayName=(value:unknown)=>{const day=isoDay(value);return day&&new Date(day).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});};
export const isoDay=(value:unknown)=>{const date=new Date(String(value??''));return Number.isNaN(date.getTime())?'':date.toISOString().slice(0,10);};
/** 14-digit archive time → a readable date. */
export const captureDate=(timestamp:string)=>`${timestamp.slice(0,4)}-${timestamp.slice(4,6)}-${timestamp.slice(6,8)} ${timestamp.slice(8,10)}:${timestamp.slice(10,12)}`;

export function normalizeDomain(input:string):string|null{
 let text=input.trim().toLowerCase();
 if(!text||text.length>400)return null;
 if(!/^[a-z][a-z0-9+.-]*:\/\//.test(text))text='https://'+text.replace(/^\/+/,'');
 let host:string;
 try{host=new URL(text).hostname.replace(/\.$/,'');}catch{return null;}
 if(host.length>253||!host.includes('.')||/^\d+(\.\d+){3}$/.test(host)||host.startsWith('[')||/\.(local|localhost|internal|lan|home|arpa|test|invalid|example)$/.test(host))return null;
 return host.split('.').every(label=>/^[a-z0-9_]([a-z0-9-]{0,61}[a-z0-9_])?$/.test(label))?host.replace(/^www\./,''):null;
}
export function normalizeUsername(input:string):string|null{const value=input.trim().replace(/^@/,'');return /^[A-Za-z0-9][A-Za-z0-9._-]{1,38}$/.test(value)?value:null;}
export function walletChain(input:string):'bitcoin'|'ethereum'|null{const value=input.trim();return /^0x[0-9a-fA-F]{40}$/.test(value)?'ethereum':/^(bc1[a-z0-9]{8,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(value)?'bitcoin':null;}

/** How alike two names are, 0 to 1. Spelling only: a high value is a reason to look, never an identity. */
export function nameKey(value:string){return value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu,' ').replace(/\b(llc|ltd|limited|inc|incorporated|corp|corporation|co|company|plc|gmbh|ag|sa|sarl|srl|spa|bv|nv|oao|ooo|pao|ao|jsc|pjsc|cjsc|ojsc|the|of|and)\b/g,' ').replace(/\s+/g,' ').trim();}
function jaroWinkler(a:string,b:string){
 if(a===b)return 1;
 const window=Math.max(0,Math.floor(Math.max(a.length,b.length)/2)-1),matchedA=new Array<boolean>(a.length).fill(false),matchedB=new Array<boolean>(b.length).fill(false);
 let matches=0;
 for(let i=0;i<a.length;i++)for(let j=Math.max(0,i-window);j<Math.min(b.length,i+window+1);j++)if(!matchedB[j]&&a[i]===b[j]){matchedA[i]=matchedB[j]=true;matches++;break;}
 if(!matches)return 0;
 let transposed=0,k=0;
 for(let i=0;i<a.length;i++)if(matchedA[i]){while(!matchedB[k])k++;if(a[i]!==b[k])transposed++;k++;}
 const jaro=(matches/a.length+matches/b.length+(matches-transposed/2)/matches)/3;
 let prefix=0;while(prefix<4&&a[prefix]&&a[prefix]===b[prefix])prefix++;
 return jaro+prefix*.1*(1-jaro);
}
/** Compared word by word, so order does not matter, and a name of one word must be nearly exact. */
export const nameScore=(a:string,b:string)=>keyScore(nameKey(a),nameKey(b));
/** The same comparison for two names that are already keys (nameKey): a whole list is screened without cleaning every
 * name again. */
export function keyScore(left:string,right:string){
 if(!left||!right)return 0;
 if(left===right)return 1;
 const words=left.split(' '),others=right.split(' '),[few,many]=words.length<=others.length?[words,others]:[others,words];
 const used=new Set<number>();
 let total=0;
 for(const word of few){
  let best=0,at=-1;
  many.forEach((other,index)=>{if(used.has(index))return;const value=jaroWinkler(word,other);if(value>best){best=value;at=index;}});
  if(at>=0)used.add(at);
  total+=best<.8?0:best;
 }
 const coverage=few.length/many.length;
 return Math.round(total/few.length*(.72+.28*coverage)*1000)/1000;
}
/** The whole result as readable text: what later search and questions read, and what Copy text gives. */
export function investigationText(result:ToolResult){
 const lines=[result.title,result.summary,`Read ${result.retrievedAt}.`];
 for(const section of result.sections){
  lines.push('',section.title);
  for(const fact of section.facts||[])lines.push(`${fact.label}: ${fact.value}${fact.note?` (${fact.note})`:''}`);
  if(section.table)for(const row of section.table.rows.slice(0,200))lines.push(row.cells.map((cell,index)=>`${section.table!.columns[index]||''}: ${cell}`).join(' · ')+(row.url?` (${row.url})`:''));
  if(section.tags?.length)lines.push(section.tags.join(', '));
  if(section.note)lines.push(section.note);
 }
 lines.push('','Sources',...result.sources.map(source=>`${source.name}: ${source.url} (${source.retrievedAt})`));
 if(result.failed.length)lines.push(`Not available when this was read: ${result.failed.map(item=>`${item.source} (${item.reason})`).join('; ')}.`);
 return lines.join('\n').slice(0,180_000);
}
