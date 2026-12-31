import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {captureDate,nameScore,normalizeDomain,normalizeUsername,walletChain} from '../src/features/tactical-tools/contracts/investigate';
import {connectedServices,certificateNames,domainProfile,readHomePage,readRdap} from '../src/features/tactical-tools/server/domainProfile';
import {hostExposure} from '../src/features/tactical-tools/server/hostExposure';
import {compareLines,comparePages,historyUrl,pageHistory,pageLines} from '../src/features/tactical-tools/server/pageHistory';
import {checkSite,usableSites,usernameTrace,type SiteRule} from '../src/features/tactical-tools/server/usernameTrace';
import {buildSanctions,csvRows,screenName} from '../src/features/tactical-tools/server/sanctionsList';
import {companyCheck} from '../src/features/tactical-tools/server/companyCheck';
import {bitcoinMoves,ethereumMoves,walletFlows,walletTrace} from '../src/features/tactical-tools/server/walletTrace';
import {readDirectory,searchDirectory} from '../src/features/tactical-tools/server/toolDirectory';
import {decodeWords,readMailHeaders} from '../src/features/tactical-tools/runtime/mailHeaders';
import {elevationFromShadow,readShadow,sunPosition} from '../src/features/tactical-tools/runtime/shadowClock';

const signal=()=>AbortSignal.timeout(20_000),now=new Date('2026-11-30T12:00:00Z');
const answer=(body:unknown,init:ResponseInit={})=>new Response(typeof body==='string'?body:JSON.stringify(body),{status:200,headers:{'content-type':'application/json'},...init});
/** A fake transport: the first matching fragment answers; everything asked for is recorded. */
const net=(routes:Array<[string,unknown|((url:string)=>Response)]>)=>{const urls:string[]=[];return {urls,fetchUrl:(async(url:string)=>{urls.push(url);const found=routes.find(([part])=>url.includes(part));if(!found)throw Error('offline');const value=found[1];return {response:typeof value==='function'?(value as (url:string)=>Response)(url):answer(value),finalUrl:url};}) as never};};

// Subjects: only public ones are accepted.
assert.equal(normalizeDomain('https://WWW.Example.org/path?x=1'),'example.org');assert.equal(normalizeDomain('sub.example.co.uk'),'sub.example.co.uk');
for(const bad of ['localhost','10.0.0.1','printer.local','http://[::1]/','no spaces here.com','','com','a..b.com'])assert.equal(normalizeDomain(bad),null,bad);
assert.equal(normalizeUsername('@some.handle'),'some.handle');assert.equal(normalizeUsername('../etc'),null);assert.equal(normalizeUsername('a b'),null);
assert.equal(walletChain('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'),'ethereum');assert.equal(walletChain('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'),'bitcoin');assert.equal(walletChain('hello'),null);
assert.equal(captureDate('20260102030405'),'2026-01-02 03:04');

// Names: spelled alike, never identical people.
assert.equal(nameScore('Rosneft Oil Company','OAO ROSNEFT OIL COMPANY'),1);
assert.ok(nameScore('Ivan Petrov','PETROV, Ivan')>.99,'word order does not matter');
assert.ok(nameScore('Ivan Petrov','Ivan Petrovsky')>.9&&nameScore('Ivan Petrov','Ivan Petrovsky')<1);
assert.ok(nameScore('Apple Inc','Appleton Estate Rum Distillers')<.86);assert.equal(nameScore('','x'),0);

// Domain: registration, certificate names and home page details, with a missing source named.
const rdap=readRdap({entities:[{roles:['registrar'],vcardArray:['vcard',[['fn',{},'text','Registrar Ltd']]]}],events:[{eventAction:'registration',eventDate:'2026-10-01T00:00:00Z'},{eventAction:'expiration',eventDate:'2027-10-01T00:00:00Z'}],status:['active'],secureDNS:{delegationSigned:true},nameservers:[{ldhName:'NS1.EXAMPLE.ORG'}]});
assert.deepEqual([rdap.registrar,rdap.registered,rdap.dnssec,rdap.nameservers[0]],['Registrar Ltd','2026-10-01',true,'ns1.example.org']);
assert.deepEqual(certificateNames([{dns_names:['*.example.org','example.org'],not_before:'2026-01-01',not_after:'2026-04-01'},{dns_names:['example.org','evil.test'],not_before:'2025-01-01',not_after:'2025-04-01'}],'example.org'),[{name:'example.org',first:'2025-01-01',last:'2026-04-01'}]);
const home=readHomePage('<title>Hi</title><script>gtag("config","G-ABC1234567");fbq(\'init\', \'12345678901234\')</script> mail us@example.org img@2x.png <a href="https://x.com/example">x</a><a href="https://twitter.com/intent/tweet">s</a>',new Headers({server:'nginx','strict-transport-security':'max-age=1'}),'example.org');
assert.deepEqual(home.trackers,[{name:'Google Analytics',id:'G-ABC1234567'},{name:'Meta Pixel',id:'12345678901234'}]);assert.deepEqual(home.emails,['us@example.org']);assert.deepEqual(home.social,['https://x.com/example']);assert.equal(home.hsts,true);
const domainNet=net([['rdap.org',{events:[{eventAction:'registration',eventDate:'2026-10-01'}]}],['certspotter',[{dns_names:['a.example.org'],not_before:'2026-01-01',not_after:'2026-04-01'}]],['web.archive.org',[['timestamp'],['20200101000000'],['20210101000000']]]]);
const domain=await domainProfile('example.org',{visit:false,signal:signal(),fetchUrl:domainNet.fetchUrl,dns:async()=>({a:['93.184.216.34'],aaaa:[],ns:[],mx:['mx (10)'],txt:[],caa:[],soa:'',dmarc:''}),now});
assert.deepEqual(domain.failed.map(item=>item.source),['urlscan.io']);assert.equal(domainNet.urls.some(url=>url==='https://example.org/'),false,'the site itself is not contacted unless asked');
assert.ok(domain.sections.find(item=>item.id==='registration')!.facts!.some(fact=>fact.label==='Registered'&&fact.warn),'a two-month-old domain is marked');
assert.ok(domain.sections.find(item=>item.id==='mail')!.facts!.filter(fact=>fact.warn).length>=2,'mail without SPF or DMARC is marked');
assert.deepEqual(domain.links.map(link=>[link.from,link.to]),[['domain:example.org','ip-address:93.184.216.34'],['domain:a.example.org','domain:example.org']]);
await assert.rejects(domainProfile('localhost',{visit:false,signal:signal()}),/public domain/);
// The proof records of a domain, as the names of the services that asked for them.
assert.deepEqual(connectedServices(['google-site-verification=abc','MS=ms123','facebook-domain-verification=x','_globalsign-domain-verification=y','atlassian-domain-verification=z','google-site-verification=second','v=spf1 -all']),['Google','Microsoft','Facebook','Globalsign','Atlassian']);

// Host: an existing public index, nothing scanned; private addresses are refused.
const hostNet=net([['internetdb',{ports:[443,3389],vulns:['CVE-2024-1234','junk'],hostnames:['a.example.org'],cpes:['cpe:/a:nginx:nginx'],tags:['cloud']}],['rdap.org/ip',{entities:[{roles:['abuse'],vcardArray:['v',[['fn',{},'text','Abuse desk']]]},{roles:['registrant'],vcardArray:['v',[['fn',{},'text','Holder Inc']]]}],country:'US'}]]);
const host=await hostExposure('93.184.216.34',{signal:signal(),fetchUrl:hostNet.fetchUrl,reverse:async()=>['ptr.example.org'],now});
assert.match(host.summary,/held by Holder Inc: 2 open services, 1 possible weakness/);assert.deepEqual(host.extra.vulns,['CVE-2024-1234']);
assert.equal(host.sections.find(item=>item.id==='ports')!.table!.rows.find(row=>row.cells[0]==='3389')!.warn,true);
for(const bad of ['192.168.1.1','127.0.0.1','::1','169.254.169.254'])await assert.rejects(hostExposure(bad,{signal:signal(),fetchUrl:hostNet.fetchUrl}),/private or reserved|public IP/);
assert.equal(hostNet.urls.length,2,'a refused address asks nobody');
const unlisted=await hostExposure('93.184.216.34',{signal:signal(),fetchUrl:net([['internetdb',()=>answer({detail:'No information available'},{status:404})]]).fetchUrl,reverse:async()=>[],now});
assert.match(unlisted.summary,/no open services in the public index/);

// Page history and the line comparison.
assert.equal(historyUrl('https://example.org/about#x'),'example.org/about');assert.equal(historyUrl('http://localhost/x'),null);
const history=await pageHistory('example.org/about',{signal:signal(),fetchUrl:net([['cdx',[['timestamp','statuscode','digest','length','mimetype'],['20200101000000','200','A','10','text/html'],['20210101000000','301','B','10','text/html']]]]).fetchUrl,now});
assert.equal(history.extra.captures.length,2);assert.match(history.summary,/2 different versions/);
assert.deepEqual(pageLines('<head><title>no</title></head><script>x()</script><p>One  line</p><div>Two &amp; more</div>'),['One line','Two & more']);
assert.deepEqual(compareLines(['a','b','c'],['a','c','d']),{added:['d'],removed:['b'],kept:2});
const compared=await comparePages({url:'example.org',from:'20210101000000',to:'20200101000000'},{signal:signal(),fetchUrl:net([['20200101000000',()=>answer('<p>Old</p><p>Same</p>')],['20210101000000',()=>answer('<p>Same</p><p>New</p>')]]).fetchUrl});
assert.deepEqual([compared.from,compared.added,compared.removed],['20200101000000',['New'],['Old']],'always earlier to later');

// Usernames: only sites that answer an honest request; unclear is never called found.
const rule=(extra:Partial<SiteRule>={}):SiteRule=>({name:'S',uri_check:'https://s.test/{account}',e_code:200,e_string:'profile',m_code:404,m_string:'gone',cat:'social',...extra});
assert.equal(usableSites([rule(),rule({post_body:'x'}),rule({headers:{a:1}}),rule({protection:['cloudflare']}),rule({cat:'xx NSFW xx'}),rule({uri_check:'http://s.test/{account}'})]).length,1);
const state=async(status:number,body:string)=>(await checkSite(rule(),'sam',signal(),net([['s.test',()=>answer(body,{status})]]).fetchUrl)).state;
assert.equal(await state(200,'the profile page'),'found');assert.equal(await state(200,'something else'),'unclear');assert.equal(await state(404,''),'not found');assert.equal(await state(429,''),'refused');assert.equal(await state(200,'gone'),'not found');
const seen:number[]=[];
const trace=await usernameTrace('sam',{signal:signal(),rules:[rule(),rule({name:'T',uri_check:'https://t.test/{account}'})],fetchUrl:net([['s.test',()=>answer('profile')],['t.test',()=>answer('',{status:404})]]).fetchUrl,onProgress:checked=>seen.push(checked),now});
assert.deepEqual(seen,[1,2]);assert.match(trace.summary,/1 of 2 sites/);assert.match(trace.summary,/different people/);
await assert.rejects(usernameTrace('a/b',{signal:signal(),rules:[rule()]}),/user name/);

// Sanctions list: parsing, aliases, wallets, and spelling matches only above the line.
assert.deepEqual(csvRows('1,"A ""quoted"", name",-0- \n2,b,c\r\n'),[['1','A "quoted", name','-0- '],['2','b','c']]);
const sanctions=await buildSanctions('36,"ROSNEFT OIL COMPANY",-0- ,"UKRAINE-EO13662",-0-,-0-,-0-,-0-,-0-,-0-,-0-,"Digital Currency Address - XBT 1BoatSLRHtKNngkdXEeobR76b53LETtpyT; alt."\n99,"PETROV, Ivan Ivanovich","individual","SDGT",-0-,-0-,-0-,-0-,-0-,-0-,-0-,-0-\n','36,1,"aka","NK ROSNEFT",-0-\n','2026-11-30T00:00:00Z');
assert.equal(sanctions.entries.length,2);assert.equal(sanctions.wallets.get('1boatslrhtknngkdxeeobr76b53lettpyt')?.uid,'36');
assert.equal(screenName(sanctions,'Rosneft Oil Company')[0].score,1);assert.equal(screenName(sanctions,'NK Rosneft')[0].alias,'NK ROSNEFT');assert.deepEqual(screenName(sanctions,'Bakery of Lyon'),[]);

// Company: the register's own parent reports become relations; a name match stays a lead.
const lei='5493001KJTIIGC8Y1R12',parent='5493001KJTIIGC8Y1R20',record=(id:string,name:string)=>({id,attributes:{lei:id,entity:{legalName:{name},legalAddress:{country:'US'},status:'ACTIVE'}}});
const companyNet=net([['direct-parent',{data:record(parent,'Parent Corp')}],['ultimate-parent',()=>answer('',{status:404})],['direct-children',{data:[],meta:{pagination:{total:0}}}],[`lei-records/${lei}`,{data:record(lei,'Rosneft Oil Company')}],['fulltext',{data:[record(lei,'Rosneft Oil Company')]}]]);
const company=await companyCheck({lei},{signal:signal(),fetchUrl:companyNet.fetchUrl,sanctions:async()=>sanctions,now});
assert.deepEqual(company.extra.tree.map(item=>item.level),['direct parent','company']);assert.deepEqual(company.links.map(link=>[link.relation,link.to]),[['subsidiary_of',`organization:lei:${parent}`]]);
assert.match(company.summary,/1 similar name on the US sanctions list/);assert.deepEqual(company.failed,[],'no reported parent is an answer, not a failure');
const search=await companyCheck({name:'Rosneft'},{signal:signal(),fetchUrl:companyNet.fetchUrl,sanctions:async()=>{throw Error('down');},now});
assert.equal(search.extra.candidates.length,1);assert.match(search.summary,/sanctions not screened/);assert.deepEqual(search.links,[],'a list of candidates asserts no relation');

// Wallets: payments, change and shared inputs.
const btc='1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
assert.deepEqual(bitcoinMoves([{txid:'t',status:{block_time:1},vin:[{prevout:{scriptpubkey_address:btc,value:5e8}}],vout:[{scriptpubkey_address:'other',value:2e8},{scriptpubkey_address:btc,value:3e8}]}],btc).map(move=>[move.direction,move.counterparty,move.amount]),[['out','other',2]],'change is not a payment');
assert.deepEqual(bitcoinMoves([{txid:'t',vin:[{prevout:{scriptpubkey_address:'a',value:1e8}},{prevout:{scriptpubkey_address:'b',value:3e8}}],vout:[{scriptpubkey_address:btc,value:4e8}]}],btc).map(move=>[move.counterparty,move.amount]),[['a',1],['b',3]]);
assert.deepEqual(ethereumMoves([{hash:'h',from:{hash:'0xAA'},to:{hash:'0xBB'},value:'1000000000000000000',timestamp:'2026-01-01'},{hash:'e',from:{hash:'0xAA'},to:{hash:'0xBB'},value:'5',status:'error'}],'0xaa').map(move=>[move.direction,move.counterparty,move.amount]),[['out','0xBB',1]],'a failed payment is not counted');
assert.equal(walletFlows([{tx:'1',time:'',counterparty:'x',amount:1,direction:'in'},{tx:'2',time:'',counterparty:'y',amount:9,direction:'in'}],value=>value==='x'?{name:'L',uid:'1',type:'',programs:'',score:1,remarks:'',url:''}:undefined)[0].address,'x','a listed counterparty comes first');
const wallet=await walletTrace(btc,{signal:signal(),fetchUrl:net([['/txs',[]],['mempool.space',{chain_stats:{funded_txo_sum:100,spent_txo_sum:0,tx_count:3}}]]).fetchUrl,sanctions:async()=>sanctions,now});
assert.ok(wallet.extra.listed);assert.equal(wallet.title,btc);assert.ok(wallet.summary.includes(btc),'the address is given whole');assert.match(wallet.summary,/on the US sanctions list/);

// Message headers: the last angle-bracket address is the sender; forged or odd parts are named.
const mail=readMailHeaders(['Received: from mail.x.net (mail.x.net [203.0.113.9]) by mx.y.com with ESMTPS; Mon, 30 Nov 2026 18:00:05 +0000','Received: from [198.51.100.7] by mail.x.net with ESMTP;',' Mon, 30 Nov 2026 18:00:01 +0000','Authentication-Results: mx.y.com; spf=softfail a; dmarc=fail header.from=bank.com','From: "Help <help@bank.com>" <alert@other.biz>','Reply-To: r@third.biz','Subject: =?utf-8?B?VXJnZW50?=','Date: Mon, 30 Nov 2026 12:00:00 +0000','','Body: ignored'].join('\n'),now)!;
assert.equal(mail.subject,'alert@other.biz');assert.equal(mail.title,'Urgent');assert.equal(mail.extra.originIp,'198.51.100.7');assert.deepEqual(mail.extra.hops.map(hop=>[hop.by,hop.delaySeconds]),[['mail.x.net',null],['mx.y.com',4]]);
const flags=mail.sections.find(item=>item.id==='flags')!.table!.rows.map(row=>row.cells[0]).join('\n');
for(const reason of [/display name shows help@bank\.com/,/Replies go to third\.biz/,/DMARC did not pass/,/written 2026-11-30 12:00/])assert.match(flags,reason);
assert.equal(readMailHeaders('hello there'),null);assert.equal(decodeWords('=?iso-8859-1?Q?Caf=E9?='),'Café');

// The sun: checked against published values (NOAA solar calculator, Paris and Sydney).
const paris=sunPosition(new Date('2026-06-21T11:53:00Z'),48.8583,2.2945);
assert.ok(Math.abs(paris.elevation-64.6)<.2&&Math.abs(paris.azimuth-180)<1.5,JSON.stringify(paris));
const sydney=sunPosition(new Date('2026-12-21T02:00:00Z'),-33.8688,151.2093);
assert.ok(sydney.elevation>77&&sydney.elevation<80.5,JSON.stringify(sydney));
assert.equal(Math.round(elevationFromShadow(1,1)),45);
const shadow=readShadow({lat:48.8583,lng:2.2945,date:'2026-06-21',offsetMinutes:120,height:1.8,shadow:1.8},now);
assert.equal(shadow.extra.times.length,2,'morning and afternoon both fit a length alone');
assert.equal(readShadow({lat:48.8583,lng:2.2945,date:'2026-06-21',offsetMinutes:120,height:1.8,shadow:1.8,bearing:287},now).extra.times.length,1,'a direction settles which');
assert.match(readShadow({lat:60,lng:10,date:'2026-12-21',offsetMinutes:60,height:2,shadow:1},now).summary,/never gets this high/);
assert.match(readShadow({lat:80,lng:10,date:'2026-12-21',offsetMinutes:60},now).sections[1].facts![0].value,/None/);
assert.ok(Math.abs(shadow.extra.sunrise!-(5*60+47))<=2&&Math.abs(shadow.extra.sunset!-(21*60+58))<=2,`Paris midsummer sunrise 05:47 and sunset 21:58, got ${shadow.extra.sunrise} ${shadow.extra.sunset}`);

// 21 Dec 2026: an offset far from the place puts sunset before sunrise on the clock; that is not daylight all day.
const offset=readShadow({lat:48.8583,lng:2.2945,date:'2026-06-21',offsetMinutes:-360},now);
assert.deepEqual(offset.sections[1].facts!.slice(0,2).map(fact=>fact.label),['Sunrise','Sunset']);
assert.ok(offset.extra.sunset!<offset.extra.sunrise!);
assert.equal(readShadow({lat:80,lng:10,date:'2026-06-21',offsetMinutes:60},now).sections[1].facts![0].value,'All day');
// A date without a clock time is no time.
assert.equal(readMailHeaders('Received: from mail.example.com by mx.example.org; Mon, 21 Dec 2026',now)!.extra.hops[0].time,'');
// A vendor that is also the product is named once.
const software=await hostExposure('93.184.216.34',{signal:signal(),fetchUrl:net([['internetdb',{cpes:['cpe:/a:cloudflare:cloudflare','cpe:/a:openbsd:openssh:9.1']}]]).fetchUrl,reverse:async()=>[],now});
assert.deepEqual(software.sections.find(item=>item.id==='software')!.tags,['cloudflare','openbsd openssh 9.1']);
// Pictures of other sites that only contacted the domain are left out.
const scan=(uuid:string,domain:string)=>({task:{uuid},page:{domain,url:`https://${domain}/`}});
const pictureNet=net([['urlscan.io',{results:[scan('a','news.test'),scan('b','example.org'),scan('c','www.example.org'),scan('d','badexample.org')]}]]);
const pictured=await domainProfile('example.org',{visit:false,signal:signal(),fetchUrl:pictureNet.fetchUrl,dns:async()=>({a:[],aaaa:[],ns:[],mx:[],txt:[],caa:[],soa:'',dmarc:''}),now});
assert.deepEqual(pictured.extra.scans.map(item=>item.url),['https://example.org/','https://www.example.org/']);
assert.ok(pictureNet.urls.some(url=>url.includes('q=page.domain%3Aexample.org')));

// The directory: links only, filtered, with duplicates removed.
const tools=readDirectory({name:'OSINT Framework',children:[{name:'Archives',type:'folder',children:[{name:'Wayback',type:'url',url:'https://web.archive.org/',pricing:'free',opsec:'passive',bestFor:'Old pages',status:'live'},{name:'Wayback again',type:'url',url:'https://web.archive.org',pricing:'free'},{name:'Bad',type:'url',url:'javascript:alert(1)'},{name:'Paid',type:'url',url:'https://paid.test/',pricing:'paid',opsec:'active'}]}]});
assert.deepEqual(tools.map(tool=>tool.name),['Wayback','Paid']);assert.deepEqual(searchDirectory(tools,{q:'old',free:true}).tools.map(tool=>tool.name),['Wayback']);assert.equal(searchDirectory(tools,{passive:true}).total,1);

// Saving: one finding, its things and stated relations; a second read revises it.
process.env.GODS_EYE_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-investigation-'));
const folder=process.env.GODS_EYE_DATA_DIR;process.once('exit',()=>fs.rmSync(folder,{recursive:true,force:true}));
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {retainInvestigation}=await import('../src/features/tactical-tools/server/investigationMemory');
const store=new IntelRuntimeStore(path.join(process.env.GODS_EYE_DATA_DIR,'intel.db'));
const first=retainInvestigation(store,domain),again=retainInvestigation(store,{...domain,summary:'example.org: changed.',retrievedAt:'2026-12-01T00:00:00Z'});
assert.equal(first.recordId,again.recordId,'the same subject is the same record');
const kept=store.getWorldMemoryObject(first.recordId)!;
assert.equal(kept.subtype,'investigation_finding');assert.ok(String(kept.description).startsWith('example.org: changed.\n'),'the summary first');
 assert.match(String(kept.description),/Registered: 2026-10-01/,'then the facts, so that other features read what was found');
const relations=store.listWorldMemoryRelations?.({limit:200})||[];
assert.ok(first.relations>=4,'mentions and the stated links are kept');void relations;
// 18 Dec 2026: the whole result, with the data a tool's visuals are drawn from, is kept with the finding under its own
// source, so Tactical Tools can open it again as it was.
const {INVESTIGATION_RESULT_NAMESPACE,INVESTIGATION_VISUALS_NAMESPACE}=await import('../src/features/tactical-tools/server/investigationMemory');
const flows={chain:'bitcoin',flows:[{from:'a',to:'b',value:1.5}],series:[{date:'2026-11-01',balance:3}]};
const withVisuals=retainInvestigation(store,{...domain,subject:'visuals.example',title:'visuals.example',extra:flows});
const withVisualsRecord=store.getWorldMemoryObject(withVisuals.recordId)!;
const resultName=String(withVisualsRecord.metadata.result);
assert.match(resultName,new RegExp(`^${INVESTIGATION_RESULT_NAMESPACE}-[a-f0-9]{24}$`),'each saved version has its own payload name');
assert.equal(withVisualsRecord.metadata.originSourceId,withVisuals.sourceId,'the record names the source that holds the result');
assert.deepEqual(store.readStructuredMemoryPayload(withVisuals.sourceId,resultName),JSON.parse(JSON.stringify({...domain,subject:'visuals.example',title:'visuals.example',extra:flows})),'the whole result reads back exactly (as JSON)');
assert.equal(store.readStructuredMemoryPayload(withVisuals.sourceId,INVESTIGATION_VISUALS_NAMESPACE),null,'the visual data is not kept twice');
const huge=retainInvestigation(store,{...domain,subject:'huge.example',title:'huge.example',extra:{blob:'x'.repeat(950_000)}});
const hugeRecord=store.getWorldMemoryObject(huge.recordId)!;
assert.equal(hugeRecord.metadata.visualsOmitted,'The visual data was over 900 KB and was not kept.','over the bound the visual data is left out, and the record says so');
const hugeKept=store.readStructuredMemoryPayload(huge.sourceId,String(hugeRecord.metadata.result)) as {extra:unknown;sections:unknown[]};
assert.equal(hugeKept.extra,null);
assert.equal(hugeKept.sections.length,domain.sections.length,'the rest of the result is kept');
// Saving the same subject again with changed visual data revises the record and keeps the new version (it failed with 409).
const flowsLater={...flows,flows:[...flows.flows,{from:'b',to:'c',value:0.5}]};
const resaved=retainInvestigation(store,{...domain,subject:'visuals.example',title:'visuals.example',retrievedAt:'2026-12-02T00:00:00Z',extra:flowsLater});
assert.equal(resaved.recordId,withVisuals.recordId,'the same record');
const laterName=String(store.getWorldMemoryObject(resaved.recordId)!.metadata.result);
assert.notEqual(laterName,resultName);
assert.deepEqual((store.readStructuredMemoryPayload(resaved.sourceId,laterName) as {extra:unknown}).extra,flowsLater,'the record names the new version');
assert.deepEqual((store.readStructuredMemoryPayload(withVisuals.sourceId,resultName) as {extra:unknown}).extra,flows,'the earlier version is kept as it was');
const person=retainInvestigation(store,trace);
assert.equal(store.getWorldMemoryObject(person.recordId)!.sensitivity,'sensitive','a search about a handle is private');
console.log('investigationTools ok');
process.exit(0);
