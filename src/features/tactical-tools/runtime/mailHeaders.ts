import type {ToolResult,ToolSection} from '../contracts/investigate';

/** The path and the checks a message's own headers record. Read on this computer: nothing is sent anywhere. Every header
 * below the first trusted server can be forged, so the first "Received" line your own provider added is the one to trust. */
export interface MailHop{from:string;by:string;ip:string;time:string;delaySeconds:number|null;protocol:string;raw:string}
export interface MailExtra{hops:MailHop[];originIp:string;checks:Array<{name:string;result:string;detail:string}>;addresses:Array<{label:string;value:string}>}
const PRIVATE=/^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fc|fd|fe80:|::1$)/i;
/** Addresses kept for examples, tests and group traffic: nobody holds them, so there is nothing to look up. */
const RESERVED=/^(0\.|192\.0\.[02]\.|198\.1[89]\.|198\.51\.100\.|203\.0\.113\.|2(2[4-9]|[34]\d|5[0-5])\.|2001:0?db8:|ff|::$)/i;
export const canLookUpAddress=(ip:string)=>Boolean(ip)&&!PRIVATE.test(ip)&&!RESERVED.test(ip);
export function unfoldHeaders(text:string):Array<[string,string]>{
 const head=text.replace(/\r\n?/g,'\n').split(/\n\n/)[0],lines:Array<[string,string]>=[];
 for(const line of head.split('\n')){
  if(/^[ \t]/.test(line)&&lines.length)lines[lines.length-1][1]+=' '+line.trim();
  else{const at=line.indexOf(':');if(at>0&&/^[\x21-\x39\x3b-\x7e]+$/.test(line.slice(0,at)))lines.push([line.slice(0,at).toLowerCase(),line.slice(at+1).trim()]);}
 }
 return lines;
}
/** Encoded words (=?utf-8?B?…?=) as text. */
export function decodeWords(value:string){
 return value.replace(/=\?([\w-]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g,(_all,charset:string,kind:string,body:string)=>{
  try{const bytes=kind.toUpperCase()==='B'?Uint8Array.from(atob(body),char=>char.charCodeAt(0)):Uint8Array.from(body.replace(/_/g,' ').replace(/=([0-9A-Fa-f]{2})/g,(_hex,code:string)=>String.fromCharCode(parseInt(code,16))),char=>char.charCodeAt(0));return new TextDecoder(charset).decode(bytes);}
  catch{return body;}
 });
}
// The address is in the last angle brackets; a display name can hold another one to mislead.
const addressIn=(value:string)=>([...value.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)].at(-1)?.[1]||value.match(/[^\s<>"']+@[^\s<>"']+/)?.[0]||'').toLowerCase();
const domainOf=(address:string)=>address.split('@')[1]?.replace(/[>.]+$/,'')||'';
const base=(domain:string)=>domain.split('.').slice(/\.(co|com|org|gov|ac|net)\.[a-z]{2}$/.test(domain)?-3:-2).join('.');
export function parseHop(raw:string):Omit<MailHop,'delaySeconds'>{
 const [route,stamp='']=raw.split(/;(?=[^;]*$)/),ips=[...route.matchAll(/\[(?:IPv6:)?([0-9a-f:.]{3,45})\]|\((?:[^()]*?\s)?((?:\d{1,3}\.){3}\d{1,3})\)/gi)].map(match=>match[1]||match[2]).filter(value=>/^(\d{1,3}\.){3}\d{1,3}$|:/.test(value));
 // A date with no clock time would be read as midnight, so it counts as no time.
 const written=stamp.replace(/\([^)]*\)\s*$/,'').trim(),time=new Date(/\d{1,2}:\d{2}/.test(written)?written:'');
 return {from:route.match(/\bfrom\s+([^\s(;]+)/i)?.[1]||'',by:route.match(/\bby\s+([^\s(;]+)/i)?.[1]||'',ip:ips.find(value=>!PRIVATE.test(value))||ips[0]||'',time:Number.isNaN(time.getTime())?'':time.toISOString(),protocol:route.match(/\bwith\s+([A-Za-z0-9-]+)/i)?.[1]||'',raw:raw.slice(0,600)};
}
/** What the result of each sender check means, in plain words. */
const CHECKS:Record<string,{pass:string;fail:string;none:string}>={
 SPF:{pass:'the server that sent it may send for this domain',fail:'the server that sent it is not one the sender’s domain names',none:'the sender’s domain does not say which servers may send its mail'},
 DKIM:{pass:'the signature is genuine',fail:'the signature does not match, so the message was changed or signed by someone else',none:'the message carries no signature'},
 DMARC:{pass:'the sender’s domain vouches for this message',fail:'the sender’s domain does not vouch for this message',none:'the sender’s domain has no rule against forged mail'},
};
const upper=(text:string)=>text.charAt(0).toUpperCase()+text.slice(1);
const plainResult=(result:string)=>result==='pass'?'passed':result==='none'?'was not set up':result==='permerror'||result==='temperror'?'could not be checked':['fail','softfail'].includes(result)?'did not pass':`gave “${result}”`;
export function readMailHeaders(text:string,now=new Date()):ToolResult<MailExtra>|null{
 const headers=unfoldHeaders(text),all=(name:string)=>headers.filter(([key])=>key===name).map(([,value])=>value),one=(name:string)=>decodeWords(all(name)[0]||'');
 const received=all('received').map(parseHop);
 if(!received.length&&!one('from')&&!all('authentication-results').length)return null;
 // Headers are added on top, so the last one is where the message began.
 const ordered=[...received].reverse(),hops:MailHop[]=ordered.map((hop,index)=>{const before=ordered[index-1];return {...hop,delaySeconds:before?.time&&hop.time?Math.round((Date.parse(hop.time)-Date.parse(before.time))/1000):null};});
 const own=(all('x-originating-ip')[0]||'').replace(/[[\]]/g,'').trim(),originIp=(own&&!PRIVATE.test(own)?own:'')||hops.find(hop=>hop.ip&&!PRIVATE.test(hop.ip))?.ip||'';
 // The receiving server adds its results on top, so the first result of each check is the one of the reader's own provider.
 const checks=[...all('authentication-results'),...all('arc-authentication-results')].flatMap(value=>[...value.matchAll(/\b(spf|dkim|dmarc|arc|compauth)\s*=\s*([a-z]+)([^;]*)/gi)].map(match=>({name:match[1].toUpperCase(),result:match[2].toLowerCase(),detail:match[3].replace(/\s+/g,' ').trim().slice(0,200)}))).filter((check,index,list)=>list.findIndex(other=>other.name===check.name)===index);
 const from=one('from'),reply=one('reply-to'),path=one('return-path'),messageId=one('message-id'),fromAddress=addressIn(from),fromDomain=domainOf(fromAddress),flags:string[]=[];
 const differs=(value:string)=>{const domain=domainOf(addressIn(value));return domain&&fromDomain&&base(domain)!==base(fromDomain)?domain:'';};
 const display=from.replace(/<[^<>]*>\s*$/,'').replace(/["']/g,'').trim(),displayAddress=addressIn(display);
 if(displayAddress&&displayAddress!==fromAddress)flags.push(`The sender’s display name shows ${displayAddress}, but the message is from ${fromAddress}.`);
 if(differs(reply))flags.push(`Replies go to ${differs(reply)}, not to ${fromDomain}.`);
 if(differs(path))flags.push(`Bounces go to ${differs(path)}. Bulk senders often do this; a person usually does not.`);
 const means=(check:{name:string;result:string})=>{const own=CHECKS[check.name];return !own?'':check.result==='pass'?own.pass:check.result==='none'?own.none:check.result==='permerror'||check.result==='temperror'?'the record it needs has an error':own.fail;};
 for(const check of checks)if(['fail','softfail','permerror','none'].includes(check.result))flags.push(`${check.name} ${plainResult(check.result)}${means(check)?`: ${means(check)}`:''}.`);
 for(const hop of hops)if(hop.delaySeconds!==null&&hop.delaySeconds<-120)flags.push(`The clock goes back ${Math.round(-hop.delaySeconds/60)} minutes at ${hop.by||'one server'}; that line may have been added by hand.`);
 const date=new Date(one('date')),first=hops.find(hop=>hop.time);
 if(!Number.isNaN(date.getTime())&&first&&Math.abs(Date.parse(first.time)-date.getTime())>2*3_600_000)flags.push(`The message says it was written ${date.toISOString().slice(0,16).replace('T',' ')} UTC, but it was first handed over ${first.time.slice(0,16).replace('T',' ')} UTC.`);
 const addresses=([['From',from],['Reply to',reply],['Bounces to',path],['To',one('to')],['Subject',one('subject')],['Written',one('date')],['Message ID',messageId],['Sent with',one('x-mailer')||one('user-agent')]] as Array<[string,string]>).filter(([,value])=>value).map(([label,value])=>({label,value:value.slice(0,400)}));
 const sections:ToolSection[]=[{id:'flags',title:'Worth checking',...(flags.length?{table:{columns:['Reason'],rows:flags.map(flag=>({cells:[flag],warn:true}))}}:{note:'Nothing in these headers contradicts itself. That does not make the message safe.'})},...(addresses.length?[{id:'message',title:'Message',facts:addresses}]:[]),
  {id:'checks',title:'Sender checks',...(checks.length?{facts:checks.map(check=>({label:check.name,value:upper(plainResult(check.result)),note:[means(check)&&`${upper(means(check))}.`,check.detail].filter(Boolean).join(' ')||undefined,warn:check.result!=='pass'})),note:'Added by the receiving server. Trust them only if your own provider added them.'}:{note:'No receiving server recorded a sender check.'})},
  {id:'path',title:'Path',...(hops.length?{table:{columns:['Server','Received from','Address','Time (UTC)','Wait'],rows:hops.map(hop=>({cells:[hop.by||'Not named',hop.from||'Not named',hop.ip,hop.time?hop.time.slice(0,19).replace('T',' '):'Not given',hop.delaySeconds===null?'':hop.delaySeconds<60?`${hop.delaySeconds} s`:`${Math.round(hop.delaySeconds/60)} min`]}))},note:'Oldest first. A sender can add false lines below the first server you trust.'}:{note:'These headers hold no “Received” lines.'})}];
 // The verdict first, in one plain sentence: whether the sender is who the message says, and where an answer would go.
 const dmarc=checks.find(check=>check.name==='DMARC')?.result,partly=!dmarc&&checks.some(check=>check.result==='pass')&&!checks.some(check=>check.result!=='pass');
 const verdict=`${!checks.length?'No server checked who sent this message':dmarc==='pass'?'The sender’s domain vouches for this message':partly?'Only part of the sender checks was recorded':'The sender could not be confirmed'}${differs(reply)?`${dmarc==='pass'?', but':', and'} replies go to ${differs(reply)}`:''}`;
 const span=hops.length>1&&hops[0].time&&hops[hops.length-1].time?Math.round((Date.parse(hops[hops.length-1].time)-Date.parse(hops[0].time))/1000):null;
 return {tool:'mail',subject:fromAddress||messageId||'Message',title:one('subject')||fromAddress||'Message headers',retrievedAt:now.toISOString(),
  summary:`${verdict}. From ${fromAddress||'an unnamed sender'}${hops.length?` through ${hops.length} server${hops.length===1?'':'s'}${span!==null&&span>=0?` in ${span<120?`${span} s`:`${Math.round(span/60)} min`}`:''}`:''}.${checks.length?` Sender checks: ${checks.map(check=>`${check.name} ${plainResult(check.result)}`).join(', ')}.`:''}`,
  sections,sources:[],failed:[],
  entities:[...(fromDomain?[{key:`domain:${fromDomain}`,kind:'domain' as const,label:fromDomain}]:[]),...(originIp?[{key:`ip-address:${originIp}`,kind:'ip-address' as const,label:originIp}]:[])],
  links:fromDomain&&originIp?[{from:`domain:${fromDomain}`,to:`ip-address:${originIp}`,relation:'linked_to',text:`A message that says it is from ${fromDomain} records ${originIp} as its first public address.`,source:'Message headers'}]:[],extra:{hops,originIp,checks,addresses}};
}
