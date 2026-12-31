import assert from 'node:assert/strict';
import {certificateRows,domainProfile,mailFacts,registrationState,type DomainDns} from '../src/features/tactical-tools/server/domainProfile';
import {hostExposure} from '../src/features/tactical-tools/server/hostExposure';
import {pageHistory,yearRanges} from '../src/features/tactical-tools/server/pageHistory';
import {usernameTrace,type SiteRule} from '../src/features/tactical-tools/server/usernameTrace';
import {companyCheck} from '../src/features/tactical-tools/server/companyCheck';
import {walletTrace} from '../src/features/tactical-tools/server/walletTrace';
import {buildSanctions,screenName,screenNames} from '../src/features/tactical-tools/server/sanctionsList';
import {gather,getJson,plainReason,readBounded} from '../src/features/tactical-tools/server/toolFetch';
import {canLookUpAddress,readMailHeaders} from '../src/features/tactical-tools/runtime/mailHeaders';

// 21 Dec 2026: what a look-up says is complete, plain, and says what happened when a source does not answer.
const signal=()=>AbortSignal.timeout(20_000),now=new Date('2026-12-21T12:00:00Z');
const answer=(body:unknown,init:ResponseInit={})=>new Response(typeof body==='string'?body:JSON.stringify(body),{status:200,...init});
const net=(serve:(url:URL)=>Response|Promise<Response>)=>{const urls:URL[]=[];return {urls,fetchUrl:(async(raw:string)=>{const url=new URL(raw);urls.push(url);return {response:await serve(url),finalUrl:raw};}) as never};};
const noDns=async():Promise<DomainDns>=>({a:[],aaaa:[],ns:[],mx:[],txt:[],caa:[],soa:'',dmarc:''});
const failing=(code:string)=>net(()=>{throw Object.assign(Error('fetch failed'),{cause:{code}});});

// F-433: the certificate list is read page by page; the first page alone is not the list.
const PAGE=100,all=Array.from({length:250},(_,index)=>({id:String(index+1),dns_names:[`h${index}.example.org`],not_before:`2026-${String(index%12+1).padStart(2,'0')}-01`,not_after:'2027-01-01'}));
const paged=(rows:typeof all)=>net(url=>{const after=Number(url.searchParams.get('after')||0);return answer(rows.filter(row=>Number(row.id)>after).slice(0,PAGE));});
const three=paged(all),read=await certificateRows(three.fetchUrl,'example.org',signal());
assert.equal(read.rows.length,250);assert.equal(read.complete,true);
assert.deepEqual(three.urls.map(url=>url.searchParams.get('after')),[null,'100','200','250'],'each page starts after the last one');
const small=paged(all.slice(0,6));assert.equal((await certificateRows(small.fetchUrl,'example.org',signal())).complete,true);
assert.equal(small.urls.length,1,'a short list costs one request');
const endless=net(url=>{const after=Number(url.searchParams.get('after')||0);return answer(Array.from({length:PAGE},(_,index)=>({id:String(after+index+1),dns_names:['a.example.org'],not_before:'2026-01-01',not_after:'2027-01-01'})));});
const bounded=await certificateRows(endless.fetchUrl,'example.org',signal());
assert.equal(endless.urls.length,6);assert.equal(bounded.complete,false);assert.match(bounded.why!,/longer than this look-up reads/);
const limited=net(url=>url.searchParams.get('after')?answer('',{status:429}):answer(all.slice(0,PAGE)));
const partial=await certificateRows(limited.fetchUrl,'example.org',signal());
assert.equal(partial.rows.length,PAGE,'names already read are kept when a later page is refused');assert.match(partial.why!,/limited the requests/);
await assert.rejects(certificateRows(net(()=>answer('',{status:429})).fetchUrl,'example.org',signal()),/limiting requests/);

const domainNet=(rows:typeof all,last?:()=>Response)=>net(url=>url.hostname==='api.certspotter.com'?(last&&url.searchParams.get('after')?last():answer(rows.filter(row=>Number(row.id)>Number(url.searchParams.get('after')||0)).slice(0,PAGE))):url.hostname==='rdap.org'?answer({status:['client transfer prohibited','client delete prohibited'],events:[{eventAction:'registration',eventDate:'2015-01-01'}]}):answer('',{status:503}));
const domain=await domainProfile('example.org',{visit:false,signal:signal(),fetchUrl:domainNet(all).fetchUrl,dns:noDns,now}),names=domain.sections.find(item=>item.id==='names')!;
assert.equal(names.table!.rows.length,250,'every name is in the result');assert.equal(names.table!.more,undefined);assert.match(names.note!,/^All names on its certificates that are valid now/);assert.match(domain.summary,/, 250 names on certificates/);
const cut=await domainProfile('example.org',{visit:false,signal:signal(),fetchUrl:domainNet(all,()=>answer('',{status:429})).fetchUrl,dns:noDns,now});
assert.match(cut.sections.find(item=>item.id==='names')!.note!,/^Not the whole list: the certificate list limited the requests/);assert.match(cut.summary,/at least 100 names/);
assert.deepEqual(domain.sections.find(item=>item.id==='registration')!.facts!.find(fact=>fact.label==='Locked')!.value,'Cannot be moved to another registrar or deleted');

// Registry codes and mail records are said in plain words; the record itself stays in the note.
assert.deepEqual(registrationState(['clientHold']).map(fact=>[fact.value,fact.warn]),[['Switched off',true]]);
assert.deepEqual(registrationState(['redemption period','pendingDelete']).map(fact=>fact.value),['Being deleted']);assert.deepEqual(registrationState(['active']),[]);
const mail=(txt:string[],dmarc:string,mx=['mx.example.org (10)'])=>mailFacts({a:[],aaaa:[],ns:[],mx,txt,caa:[],soa:'',dmarc});
assert.deepEqual(mail(['v=spf1 include:x -all'],'v=DMARC1; p=reject').map(fact=>[fact.value,Boolean(fact.warn)]).slice(1),[['Only the senders it names',false],['Is refused',false]]);
assert.deepEqual(mail(['v=spf1 +all'],'v=DMARC1; p=none').map(fact=>[fact.value,Boolean(fact.warn)]).slice(1),[['Anyone',true],['Is still delivered',true]]);
assert.deepEqual(mail([],'').map(fact=>Boolean(fact.warn)),[false,true,true]);assert.deepEqual(mail([],'',[]).map(fact=>Boolean(fact.warn)),[false,false,false],'a domain without mail is not marked');
assert.match(mail(['v=spf1 include:x ~all'],'')[1].note!,/include:x ~all/);

// F-463: a busy page keeps its newest versions, and says so.
const versions=Array.from({length:5200},(_,index)=>[new Date(Date.UTC(2015,0,1)+index*6*3_600_000).toISOString().replace(/[-:T]/g,'').slice(0,14),'200',`d${index}`,'100','text/html']);
const archive=net(url=>{const limit=Number(url.searchParams.get('limit'));return answer([['timestamp','statuscode','digest','length','mimetype'],...(limit<0?versions.slice(limit):versions.slice(0,limit))]);});
assert.equal(yearRanges([2015,2016,2017,2019,2022,2023]),'2015 to 2017, 2019, 2022 to 2023');
const busy=await pageHistory('example.org',{signal:signal(),fetchUrl:archive.fetchUrl,now});
assert.equal(busy.extra.captures.length,3000);assert.equal(busy.extra.captures.at(-1)!.timestamp,versions.at(-1)![0],'the newest version is there');assert.equal(busy.extra.truncated,true);
assert.match(busy.summary,/^The newest 3,000 different versions/);assert.equal(busy.sections[0].facts![0].label,'Oldest version listed');
const quiet=await pageHistory('example.org/a',{signal:signal(),fetchUrl:net(()=>answer([['timestamp','statuscode','digest','length','mimetype'],versions[1],versions[0]])).fetchUrl,now});
assert.deepEqual(quiet.extra.captures.map(item=>item.digest),['d0','d1'],'oldest first, whatever the order of the answer');assert.equal(quiet.sections[0].facts![0].label,'First version');

// F-458: an address is given whole everywhere in the result.
const own='bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',payer='bc1qexamplesyntheticaddress9re59gtzzwf5mdqqqqqqqqqqqqqqqqqqqqq';
const list=await buildSanctions('','','2026-12-21T00:00:00Z');
const wallet=await walletTrace(own,{signal:signal(),now,sanctions:async()=>list,fetchUrl:net(url=>url.pathname.endsWith('/txs')?answer([{txid:'t',status:{block_time:1},vin:[{prevout:{scriptpubkey_address:payer,value:1e8}}],vout:[{scriptpubkey_address:own,value:1e8}]}]):answer({chain_stats:{funded_txo_sum:1e8,spent_txo_sum:0,tx_count:1}})).fetchUrl});
assert.equal(wallet.sections.find(item=>item.id==='flows')!.table!.rows[0].cells[0],payer);assert.equal(wallet.extra.flows[0].address,payer);

// What happened, in words a person can act on: no connection, a limit, no answer. No code of the transport is shown.
assert.equal(plainReason(Object.assign(Error('fetch failed'),{cause:{code:'ENOTFOUND'}})),'It could not be reached.');
assert.equal(plainReason(Object.assign(Error('The operation was aborted due to timeout'),{name:'TimeoutError'})),'It took too long to answer.');
assert.equal(plainReason(Error('fetch failed')),'It did not answer.');
const status=async(work:Promise<unknown>)=>work.then(()=>assert.fail('should refuse'),error=>({message:String(error.message),code:error.statusCode}));
const offline=await status(domainProfile('example.org',{visit:false,signal:signal(),fetchUrl:failing('ENOTFOUND').fetchUrl,dns:async()=>{throw Object.assign(Error('x'),{code:'ENOTFOUND'});}}));
assert.deepEqual([offline.code,/looks offline/.test(offline.message)],[503,true]);
assert.deepEqual(await status(pageHistory('example.org',{signal:signal(),fetchUrl:net(()=>answer('',{status:429})).fetchUrl})),{message:'The source is limiting requests. Wait a minute, then try again.',code:429});
assert.match((await status(pageHistory('example.org',{signal:signal(),fetchUrl:net(()=>answer('',{status:502})).fetchUrl}))).message,/^The Wayback Machine could not be read\. It is not working just now \(502\)\.$/);
assert.match((await status(companyCheck({name:'Example'},{signal:signal(),fetchUrl:failing('ENOTFOUND').fetchUrl,sanctions:async()=>{throw Object.assign(Error('x'),{code:'ENOTFOUND'});}}))).message,/looks offline/);
assert.match((await status(hostExposure('example.org',{signal:signal(),fetchUrl:failing('ENOTFOUND').fetchUrl,resolve:async()=>{throw Object.assign(Error('x'),{code:'ENODATA'});}}))).message,/has no public server address/);
const rules=Array.from({length:5},(_,index):SiteRule=>({name:`S${index}`,uri_check:`https://s${index}.test/{account}`,e_code:200,e_string:'profile',m_code:404,cat:'social'}));
assert.match((await status(usernameTrace('sam',{signal:signal(),rules,fetchUrl:failing('ENOTFOUND').fetchUrl}))).message,/None of the 5 sites answered, so nothing is known/,'no connection is not "no pages found"');
assert.match((await usernameTrace('sam',{signal:signal(),rules,fetchUrl:net(()=>answer('gone',{status:404})).fetchUrl})).summary,/^0 of 5 sites/);
await assert.rejects(getJson(net(()=>answer('<html>')).fetchUrl,'https://a.test/',signal()),/cannot be read/);
assert.deepEqual((await gather({'A':async()=>{throw Object.assign(Error('request to https://a.test failed, reason: connect ECONNREFUSED 1.2.3.4:443'),{code:'ECONNREFUSED'});}},signal())).failed,[{source:'A',reason:'It did not answer.'}]);
// A body that stops half way ends by itself.
await assert.rejects(readBounded(new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array([60]));}})),1000,40),/too long/);

// Several names are screened in one pass over the list, with the same answers as one at a time.
const sanctions=await buildSanctions('36,"ROSNEFT OIL COMPANY",-0- ,"A",-0-,-0-,-0-,-0-,-0-,-0-,-0-,-0-\n99,"PETROV, Ivan Ivanovich","individual","SDGT",-0-,-0-,-0-,-0-,-0-,-0-,-0-,-0-\n','36,1,"aka","NK ROSNEFT",-0-\n','x');
const wanted=['Rosneft','Ivan Petrov','Rosneft Oil','Nobody At All','x'];
assert.deepEqual(await screenNames(sanctions,wanted.map(name=>({name}))),wanted.map(name=>screenName(sanctions,name)));
assert.ok(screenName(sanctions,'Rosneft Oil').length===1&&screenName(sanctions,'x').length===0);

// Message headers: the answer first, each check in plain words with its own name kept.
const letter=readMailHeaders(['Received: from a.test ([203.0.113.9]) by mx.test; Mon, 30 Nov 2026 18:00:05 +0000','Authentication-Results: mx.test; spf=softfail; dkim=pass; dmarc=fail','From: help@example.org'].join('\n'),now)!;
assert.match(letter.summary,/^The sender could not be confirmed\. From help@example\.org/);assert.match(letter.summary,/SPF did not pass, DKIM passed, DMARC did not pass/);
assert.deepEqual(letter.sections.find(item=>item.id==='checks')!.facts!.map(fact=>[fact.label,fact.value,Boolean(fact.warn)]),[['SPF','Did not pass',true],['DKIM','Passed',false],['DMARC','Did not pass',true]]);
// The verdict names the odd reply address, and a check that did not pass is said once: beside its result, not again below.
const turned=readMailHeaders(['Received: from a.test ([203.0.113.9]) by mx.test; Mon, 30 Nov 2026 18:00:05 +0000','Authentication-Results: mx.test; spf=fail; dkim=pass; dmarc=fail','From: help@example.org','Reply-To: other@example.net'].join('\n'),now)!;
assert.match(turned.summary,/^The sender could not be confirmed, and replies go to .*example\.net/);
const odd=(await import('../src/features/tactical-tools/ui/investigate/answer')).sectionOrder(turned);
const flags=[...odd.first,...odd.rest].filter(section=>section.id==='flags').flatMap(section=>section.table!.rows.map(row=>row.cells.join(' ')));
assert.ok(flags.length>0&&flags.some(text=>/example\.net/.test(text)));assert.ok(!flags.some(text=>/^(SPF|DKIM|DMARC) /.test(text)));
// An address that nobody can hold is not offered as the next look-up: it could only be refused.
for(const ip of ['198.51.100.7','203.0.113.9','192.0.2.1','10.0.0.4','100.64.0.1','224.0.0.1','2001:db8::1','fe80::1','']) assert.equal(canLookUpAddress(ip),false,ip);
for(const ip of ['93.184.216.34','8.8.8.8','198.52.1.1','223.5.5.5','2606:2800:220:1::1']) assert.equal(canLookUpAddress(ip),true,ip);
const bare=readMailHeaders('From: a@example.org\nDate: Mon, 30 Nov 2026 18:00:05 +0000',now)!;
assert.equal(bare.summary,'No server checked who sent this message. From a@example.org.');
assert.match(bare.sections.find(section=>section.id==='flags')!.note!,/^Nothing in these headers contradicts itself/);
// Outside tools: the number beside a kind is for the words and limits that are set, in every kind.
const {searchDirectory}=await import('../src/features/tactical-tools/server/toolDirectory');
const entry=(name:string,kind:string,change:object={})=>({name,path:[kind],url:`https://${name}.example/`,description:'',bestFor:'',input:'',output:'',pricing:'free',opsec:'passive',status:'live',...change}) as any;
const shelf=[entry('ship map','Transport'),entry('plane map','Transport',{pricing:'paid'}),entry('old pages','Archives',{opsec:'active'}),entry('file reader','Files')];
assert.deepEqual([searchDirectory(shelf,{}).all,searchDirectory(shelf,{}).categories],[4,[['Transport',2],['Archives',1],['Files',1]]]);
const free=searchDirectory(shelf,{free:true,passive:true,category:'Transport'});
assert.deepEqual([free.total,free.all,free.categories],[1,2,[['Transport',1],['Files',1]]]);
assert.deepEqual(searchDirectory(shelf,{q:'pages',category:'Transport'}).categories,[['Transport',0],['Archives',1]],'the chosen kind stays, so that it can be left');
console.log('investigation answers ok');
