import {Resolver} from 'node:dns/promises';
import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {captureDate,isoDay,normalizeDomain,type DomainExtra,type ToolEntity,type ToolFact,type ToolLink,type ToolResult,type ToolSection,type ToolSource} from '../contracts/investigate';
import {LIMITED,gather,getJson,getText,nothingAnswered,plainReason,toolError,type ToolFetch} from './toolFetch';

type Json=Record<string,any>;
const list=(value:unknown):Json[]=>Array.isArray(value)?value:[];
export interface DomainDns{a:string[];aaaa:string[];ns:string[];mx:string[];txt:string[];caa:string[];soa:string;dmarc:string}
/** One short-lived resolver; a record type the domain does not have is empty, not an error. */
export async function readDns(domain:string):Promise<DomainDns>{
 const resolver=new Resolver({timeout:4000,tries:2});
 const none=(error:NodeJS.ErrnoException)=>{if(['ENODATA','ENOTFOUND','ENOTIMP'].includes(String(error.code)))return null;throw error;};
 const [a,aaaa,ns,mx,txt,caa,soa,dmarc]=await Promise.all([resolver.resolve4(domain).catch(none),resolver.resolve6(domain).catch(none),resolver.resolveNs(domain).catch(none),resolver.resolveMx(domain).catch(none),resolver.resolveTxt(domain).catch(none),resolver.resolveCaa(domain).catch(none),resolver.resolveSoa(domain).catch(none),resolver.resolveTxt('_dmarc.'+domain).catch(none)]);
 return {a:a||[],aaaa:aaaa||[],ns:(ns||[]).sort(),mx:(mx||[]).filter(item=>item.exchange&&item.exchange!=='.').sort((left,right)=>left.priority-right.priority).map(item=>`${item.exchange} (${item.priority})`),txt:(txt||[]).map(parts=>parts.join('')),
  caa:(caa||[]).map(item=>Object.entries(item).filter(([key])=>key!=='critical').map(([key,value])=>`${key} ${value}`).join(' ')),soa:soa?`${soa.nsname} ${soa.hostmaster}`:'',dmarc:(dmarc||[]).map(parts=>parts.join('')).find(text=>/^v=DMARC1/i.test(text))||''};
}
const roleName=(entity:Json)=>{const card=list(entity.vcardArray?.[1]);const value=card.find(item=>item[0]==='fn')?.[3];return typeof value==='string'?value.slice(0,120):'';};
export function readRdap(body:Json){
 const entity=(role:string)=>list(body.entities).find(item=>list(item.roles).includes(role as never)||(Array.isArray(item.roles)&&item.roles.includes(role)));
 const event=(action:string)=>isoDay(list(body.events).find(item=>item.eventAction===action)?.eventDate);
 const registrant=entity('registrant'),registrar=entity('registrar');
 return {registrar:registrar?roleName(registrar):'',registrant:registrant?roleName(registrant):'',registered:event('registration'),changed:event('last changed'),expires:event('expiration'),status:list(body.status).map(String),nameservers:list(body.nameservers).map(item=>String(item.ldhName||'').toLowerCase()).filter(Boolean),dnssec:body.secureDNS?.delegationSigned===true};
}
/** Names seen on public certificates, newest first, without wildcards. */
export function certificateNames(rows:Json[],domain:string){
 const names=new Map<string,{name:string;first:string;last:string}>();
 for(const row of rows)for(const raw of list(row.dns_names).map(String)){
  const name=raw.toLowerCase().replace(/^\*\./,'');
  if(name!==domain&&!name.endsWith('.'+domain))continue;
  const first=isoDay(row.not_before),last=isoDay(row.not_after),known=names.get(name);
  names.set(name,known?{name,first:first&&first<known.first?first:known.first,last:last>known.last?last:known.last}:{name,first,last});
 }
 return [...names.values()].sort((a,b)=>b.first.localeCompare(a.first)||a.name.localeCompare(b.name));
}
/** The certificate list comes in pages, the oldest certificate first, and an empty page ends it (F-433: only the first
 * page was read, so a busy domain lost its newest names). At most CERTIFICATE_PAGES are read; a later page that fails
 * keeps the names already read. `complete` false: there are more, and `why` says what stopped it. */
const CERTIFICATE_PAGES=6,SMALL_PAGE=10;
export async function certificateRows(fetchUrl:ToolFetch,domain:string,signal:AbortSignal):Promise<{rows:Json[];complete:boolean;why?:string}>{
 const rows:Json[]=[];let after='';
 for(let page=0;page<CERTIFICATE_PAGES;page++){
  let next:Json[];
  try{next=list(await getJson(fetchUrl,`https://api.certspotter.com/v1/issuances?${new URLSearchParams({domain,include_subdomains:'true',expand:'dns_names',...(after?{after}:{})})}`,signal,{limit:6*1024*1024}));}
  catch(error){signal.throwIfAborted();if(!page)throw error;const reason=plainReason(error);return {rows,complete:false,why:reason===LIMITED?'the certificate list limited the requests':'the certificate list stopped answering'};}
  rows.push(...next);
  const last=String(next.at(-1)?.id||'');
  // A page is much longer than this, so a short one is the last: most domains need one request.
  if(next.length<SMALL_PAGE||!last||last===after)return {rows,complete:true};
  after=last;
 }
 return {rows,complete:false,why:'the list is longer than this look-up reads'};
}
/** The registry's own codes in plain words. A hold or a deletion under way is worth checking; a lock is normal. */
export function registrationState(status:string[]):ToolFact[]{
 const codes=status.map(item=>item.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase()),has=(word:string)=>codes.some(item=>item.includes(word)),facts:ToolFact[]=[];
 if(has('hold'))facts.push({label:'State',value:'Switched off',warn:true,note:'The registrar or the registry has put it on hold, so it does not work.'});
 else if(has('redemption')||has('pending delete'))facts.push({label:'State',value:'Being deleted',warn:true,note:'The registration ended. Its owner can still get it back for a short time.'});
 const locks=[['transfer','moved to another registrar'],['update','changed'],['delete','deleted']].filter(([word])=>has(`${word} prohibited`)).map(([,text])=>text);
 if(locks.length)facts.push({label:'Locked',value:`Cannot be ${locks.length>1?`${locks.slice(0,-1).join(', ')} or ${locks.at(-1)}`:locks[0]}`,note:'A normal protection against theft.'});
 return facts;
}
/** Who may send mail in the domain's name, and what happens to mail that others send in its name. The record itself
 * stays with the fact, for the person who wants it. */
export function mailFacts(dns:DomainDns):ToolFact[]{
 const spf=dns.txt.find(text=>/^v=spf1/i.test(text))||'',policy=dns.dmarc.match(/\bp=([a-z]+)/i)?.[1]?.toLowerCase()||'',sends=dns.mx.length>0;
 const allows=/\bredirect=/i.test(spf)?'The senders another domain names':/(^|\s)-all\b/i.test(spf)?'Only the senders it names':/(^|\s)~all\b/i.test(spf)?'The senders it names; others look suspect':/(^|\s)\+?all\b/i.test(spf)?'Anyone':'The senders it names; others are not refused';
 return [{label:'Mail servers',value:dns.mx.join(', ')||'None: it receives no mail'},
  {label:'Who may send its mail',value:spf?allows:'Not stated',warn:spf?allows==='Anyone':sends,note:spf?`Its SPF record: ${spf}`:'It has no SPF record.'},
  {label:'Forged mail',value:policy==='reject'?'Is refused':policy==='quarantine'?'Goes to spam':policy==='none'?'Is still delivered':'Can arrive in its name',warn:policy==='none'||(policy!=='reject'&&policy!=='quarantine'&&sends),note:dns.dmarc?`${policy==='none'?'The domain only asks for reports. ':''}Its DMARC record: ${dns.dmarc}`:'It has no DMARC record.'}];
}
/** The contact in a domain's own records: the first dot of the name stands for the @. */
const zoneContact=(soa:string)=>{const name=soa.split(' ')[1]||'';return name?name.replace(/([^\\])\./,'$1@').replace(/\\\./g,'.'):'';};
const TRACKERS:Array<[string,RegExp]>=[['Google Analytics',/\b(G-[A-Z0-9]{6,12}|UA-\d{4,10}-\d{1,3})\b/g],['Google Tag Manager',/\bGTM-[A-Z0-9]{4,9}\b/g],['Google Ads',/\bAW-\d{6,12}\b/g],['AdSense publisher',/\b(?:ca-)?pub-\d{10,20}\b/g],['Meta Pixel',/fbq\(\s*['"]init['"]\s*,\s*['"](\d{10,20})['"]/g],['Yandex Metrica',/ym\(\s*(\d{5,12})\s*,\s*['"]init['"]/g],['Hotjar',/hjid\s*[:=]\s*(\d{4,10})/g]];
/** What the home page says about who runs it: shared tracking IDs are a common way to tie sites together. */
export function readHomePage(html:string,headers:Headers,domain:string){
 const trackers=TRACKERS.flatMap(([name,pattern])=>[...new Set([...html.matchAll(pattern)].map(match=>match[1]||match[0]))].slice(0,4).map(id=>({name,id})));
 const emails=[...new Set([...html.matchAll(/[a-z0-9._%+-]{2,40}@[a-z0-9.-]+\.[a-z]{2,12}/gi)].map(match=>match[0].toLowerCase()))].filter(value=>!/\.(png|jpe?g|gif|svg|webp|css|js)$/.test(value)&&!/@(sentry\.|(example|domain|email|yourdomain)\.com$)/.test(value)).slice(0,8);
 const social=[...new Set([...html.matchAll(/https?:\/\/(?:www\.)?(?:x\.com|twitter\.com|facebook\.com|instagram\.com|linkedin\.com|youtube\.com|t\.me|github\.com|mastodon\.social|bsky\.app|tiktok\.com)\/[^\s"'<>)]{2,100}/gi)].map(match=>match[0].replace(/[),.;]+$/,'')))].filter(value=>!/\/(share|intent|sharer|plugins|dialog)\b/.test(value)).slice(0,10);
 const title=(html.match(/<title[^>]*>([^<]{1,300})/i)?.[1]||'').replace(/\s+/g,' ').trim(),generator=html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']{1,120})/i)?.[1]||'';
 const header=(name:string)=>headers.get(name)||'';
 return {title,generator,server:header('server'),poweredBy:header('x-powered-by'),hsts:Boolean(header('strict-transport-security')),csp:Boolean(header('content-security-policy')),frame:Boolean(header('x-frame-options'))||/frame-ancestors/i.test(header('content-security-policy')),trackers,emails:emails.filter(value=>value.endsWith('@'+domain)||!/@(gmail|outlook|hotmail|yahoo)\./.test(value)||emails.length<4),social};
}

/** Every name read is shown and saved, up to this bound (the saved finding has a size limit of its own). */
const MAX_NAMES=1000;
/** Services that asked the domain for a proof record, by a plain name: "google-site-verification=…" reads "Google". */
export const connectedServices=(records:string[])=>[...new Set(records.filter(text=>/verification|^MS=|^atlassian|^stripe/i.test(text)).map(text=>{
 const name=/^MS=/i.test(text)?'Microsoft':text.split(/[=: ]/)[0].replace(/[-_]?(site|domain)?[-_]?verification.*$/i,'').replace(/[-_]+/g,' ').trim().slice(0,60);
 return name&&name[0].toUpperCase()+name.slice(1);}).filter(Boolean))].slice(0,12);
export async function domainProfile(input:string,options:{visit:boolean;signal:AbortSignal;fetchUrl?:ToolFetch;dns?:typeof readDns;now?:Date}):Promise<ToolResult<DomainExtra>>{
 const domain=normalizeDomain(input);
 if(!domain)throw toolError('Enter a public domain or web address, such as example.org.');
 const {signal}=options,fetchUrl=options.fetchUrl||safeExternalFetch,retrievedAt=(options.now||new Date()).toISOString();
 const {values,failed}=await gather({
  'Registration (RDAP)':async()=>readRdap(await getJson(fetchUrl,`https://rdap.org/domain/${domain}`,signal)),
  'DNS':()=>(options.dns||readDns)(domain),
  'Certificates (Cert Spotter)':async()=>{const read=await certificateRows(fetchUrl,domain,signal);return {names:certificateNames(read.rows,domain),complete:read.complete,why:read.why};},
  'Wayback Machine':async()=>(await getJson<string[][]>(fetchUrl,`https://web.archive.org/cdx/search/cdx?${new URLSearchParams({url:domain,output:'json',fl:'timestamp',collapse:'timestamp:6',limit:'1500'})}`,signal,{timeoutMs:20_000})).slice(1).map(row=>String(row[0])),
  'urlscan.io':async()=>list((await getJson(fetchUrl,`https://urlscan.io/api/v1/search/?${new URLSearchParams({q:`page.domain:${domain}`,size:'50'})}`,signal)).results),
  ...(options.visit?{'Home page':async()=>{const page=await getText(fetchUrl,`https://${domain}/`,signal,{limit:1024*1024,accept:'text/html',allowStatus:[403,404,500,503]});return readHomePage(page.text,page.headers,domain);}}:{}),
 },signal);
 if(failed.length===Object.keys(values).length+failed.length)throw nothingAnswered(failed,'No public source answered for this domain. Check the spelling, or try again.');
 const rdap=values['Registration (RDAP)'] as ReturnType<typeof readRdap>|undefined,dns=values.DNS as DomainDns|undefined,certificates=values['Certificates (Cert Spotter)'] as {names:ReturnType<typeof certificateNames>;complete:boolean;why?:string}|undefined,names=certificates?.names,months=values['Wayback Machine'] as string[]|undefined,scans=values['urlscan.io'] as Json[]|undefined,page=(values as Json)['Home page'] as ReturnType<typeof readHomePage>|undefined;
 const sections:ToolSection[]=[],entities:ToolEntity[]=[{key:`domain:${domain}`,kind:'domain',label:domain,url:`https://${domain}/`}],links:ToolLink[]=[];
 const fact=(label:string,value:string|undefined,extra:Partial<ToolFact>={}):ToolFact[]=>value?[{label,value,...extra}]:[];
 const age=rdap?.registered?Math.floor((Date.parse(retrievedAt)-Date.parse(rdap.registered))/86_400_000):null;
 if(rdap)sections.push({id:'registration',title:'Registration',facts:[...fact('Registrar',rdap.registrar),...fact('Registrant',rdap.registrant||undefined,{note:'As published; often hidden by the registrar.'}),...fact('Registered',rdap.registered,age!==null&&age<120?{warn:true,note:`${age} days ago`}:age!==null?{note:`${Math.floor(age/365)} years ago`}:{}),...fact('Last changed',rdap.changed),...fact('Expires',rdap.expires,rdap.expires&&rdap.expires<retrievedAt.slice(0,10)?{warn:true}:{}),...registrationState(rdap.status),...fact('Signed records',rdap.dnssec?'Yes':'No',{note:rdap.dnssec?'Its address records cannot be forged (DNSSEC).':'Common. Its address records carry no signature (DNSSEC).'})]});
 if(dns){
  sections.push({id:'mail',title:'Mail protection',facts:mailFacts(dns)});
  sections.push({id:'dns',title:'Addresses and name servers',facts:[...fact('Server addresses',[...dns.a,...dns.aaaa].join(', ')),...fact('Name servers',dns.ns.join(', ')),...fact('Who may certify it',dns.caa.join(', ')),...fact('Contact in its records',zoneContact(dns.soa)),...fact('Connected services',connectedServices(dns.txt).join(', '),{note:'Each asked for a record as proof of who runs the domain.'})]});
  for(const ip of [...dns.a,...dns.aaaa].slice(0,6)){entities.push({key:`ip-address:${ip}`,kind:'ip-address',label:ip});links.push({from:`domain:${domain}`,to:`ip-address:${ip}`,relation:'linked_to',text:`${domain} resolves to ${ip}.`,source:'DNS'});}
 }
 if(names){
  sections.push({id:'names',title:'Names on certificates',table:{columns:['Name','First issued','Valid until'],rows:names.slice(0,MAX_NAMES).map(item=>({cells:[item.name,item.first,item.last],url:`https://${item.name}/`,warn:item.last<retrievedAt.slice(0,10)})),...(names.length>MAX_NAMES?{more:names.length-MAX_NAMES}:{})},note:`${certificates!.complete?'All names on its certificates that are valid now':`Not the whole list: ${certificates!.why}`}, the newest first. Expired certificates are not in this list; the Certificates source below has them.`});
  for(const item of names.filter(entry=>entry.name!==domain).slice(0,12)){entities.push({key:`domain:${item.name}`,kind:'domain',label:item.name});links.push({from:`domain:${item.name}`,to:`domain:${domain}`,relation:'linked_to',text:`${item.name} appears on certificates with ${domain} (first ${item.first}).`,source:'Cert Spotter'});}
 }
 if(page)sections.push({id:'page',title:'Home page',facts:[...fact('Title',page.title),...fact('Built with',[page.generator,page.poweredBy].filter(Boolean).join(', ')),...fact('Server',page.server),{label:'Secure connection',value:page.hsts?'Always used':'Not enforced',warn:!page.hsts},{label:'Other protections',value:[page.csp&&'limits what the page may load',page.frame&&'cannot be shown inside other sites'].filter(Boolean).join('; ')||'None set'},...page.trackers.map(item=>({label:item.name,value:item.id,note:'Sites that share this ID are often run by the same people.',url:item.name==='Google Analytics'||item.name==='AdSense publisher'?`https://publicwww.com/websites/${encodeURIComponent('"'+item.id+'"')}/`:undefined})),...fact('Contact addresses',page.emails.join(', '))],...(page.social.length?{table:{columns:['Linked accounts'],rows:page.social.map(url=>({cells:[url],url}))}}:{})});
 const years=new Map<string,number>();
 for(const month of months||[])years.set(month.slice(0,4),(years.get(month.slice(0,4))||0)+1);
 if(months)sections.push({id:'archive',title:'Archive',facts:months.length?[{label:'First capture',value:captureDate(months[0].padEnd(14,'0')),url:`https://web.archive.org/web/${months[0]}/${domain}`},{label:'Latest capture',value:captureDate(months[months.length-1].padEnd(14,'0')),url:`https://web.archive.org/web/${months[months.length-1]}/${domain}`},{label:'Months with captures',value:String(months.length)}]:[{label:'Captures',value:'None found'}],note:'Page history compares two captures.'});
 // Only pictures of the domain's own pages: a scan that merely contacted it shows an unrelated site.
 const own=(scan:Json)=>{const host=String(scan.page?.domain||'').toLowerCase();return host===domain||host.endsWith(`.${domain}`);};
 const shots=(scans||[]).filter(own).slice(0,12).flatMap(scan=>scan.task?.uuid?[{url:String(scan.page?.url||scan.task.url||''),time:String(scan.task.time||''),screenshot:`https://urlscan.io/screenshots/${scan.task.uuid}.png`,result:`https://urlscan.io/result/${scan.task.uuid}/`,ip:scan.page?.ip,country:scan.page?.country,title:scan.page?.title?String(scan.page.title).slice(0,120):undefined,malicious:scan.verdicts?.malicious===true}]:[]);
 const sources:ToolSource[]=[['Registration (RDAP)',`https://rdap.org/domain/${domain}`],['Certificates (Cert Spotter)',`https://crt.sh/?q=${encodeURIComponent(domain)}`],['Wayback Machine',`https://web.archive.org/web/*/${domain}`],['urlscan.io',`https://urlscan.io/domain/${domain}`],['Home page',`https://${domain}/`]].filter(([name])=>(values as Json)[name]!==undefined).map(([name,url])=>({name,url,retrievedAt}));
 if(dns)sources.push({name:'DNS',url:`https://dns.google/query?name=${domain}`,retrievedAt});
 const says=[rdap?.registered?`registered ${rdap.registered}${rdap.registrar?` through ${rdap.registrar}`:''}`:'',dns?.a.length?`points to ${dns.a.length} address${dns.a.length===1?'':'es'}`:'',names?`${certificates!.complete?'':'at least '}${names.length} name${names.length===1?'':'s'} on certificates`:'',months?.length?`archived since ${months[0].slice(0,4)}`:''].filter(Boolean);
 return {tool:'domain',subject:domain,title:domain,summary:says.length?`${domain}: ${says.join(', ')}.`:`${domain}: no registration details were published.`,retrievedAt,sections,sources,failed,entities,links,extra:{scans:shots,archive:{first:months?.[0],last:months?.[months.length-1],years:[...years].sort()}}};
}
