import assert from 'node:assert/strict';
import test from 'node:test';
import {dollars,wholeSentences} from '../src/features/tactical-tools/contracts/investigate';
import {aircraftKey,aircraftRecord} from '../src/features/tactical-tools/server/aircraftRecord';
import {governmentSpending,plainName} from '../src/features/tactical-tools/server/governmentSpending';
import {einFrom,nonprofitRecord} from '../src/features/tactical-tools/server/nonprofitRecord';
import {securityFlaw} from '../src/features/tactical-tools/server/securityFlaw';
import {answerLine,sectionOrder,startsClosed} from '../src/features/tactical-tools/ui/investigate/answer';
import {detectLookup,fitLookup} from '../src/features/tactical-tools/ui/investigate/detectLookup';
import {fitTools} from '../src/features/tactical-tools/ui/investigate/fitTools';
import {AIRCRAFT,FLAW,FLAWS_OF_PRODUCT,NONPROFIT,SPENDING} from './e2e/fixtures/publicRecords';
import {ProxiedFeedCache} from '../src/features/world-map/server/proxiedFeedCache';

// SYNTHETIC bodies in the form that each public source had on 23 Dec 2026; no request leaves the test.
const now=new Date('2026-12-23T12:00:00Z'),signal=()=>AbortSignal.timeout(20_000);
const net=(routes:Array<[string,unknown]>)=>{const asked:Array<{url:string;method:string;body:any}>=[];return {asked,fetchUrl:(async(url:string,init?:RequestInit)=>{asked.push({url,method:init?.method||'GET',body:init?.body?JSON.parse(String(init.body)):null});const found=routes.find(([part])=>url.includes(part));if(!found)throw Error('offline');return {response:found[1]===404?new Response('{}',{status:404}):new Response(JSON.stringify(found[1]),{headers:{'content-type':'application/json'}}),finalUrl:url};}) as any};};
const fact=(result:any,label:string)=>result.sections.flatMap((section:any)=>section.facts||[]).find((item:any)=>item.label===label)?.value;

test('government money: the sum, the years, who paid, and contracts of this company only',async()=>{
 const source=net(SPENDING),result=await governmentSpending('Example Aerospace',{signal:signal(),fetchUrl:source.fetchUrl,now});
 assert.equal(result.title,'Example Aerospace Corp');
 assert.equal(result.summary,'Example Aerospace Corp: $3.5 billion from the US government in the fiscal years 2024 to 2026, most of it from the Department of Defense.');
 assert.deepEqual(result.extra.years?.kinds,['Contracts','Grants and other']);assert.deepEqual(result.extra.years?.rows.map(row=>row.year),[2024,2025,2026]);
 const awards=result.sections.find(section=>section.id==='awards')!;
 assert.deepEqual(awards.table!.rows.map(row=>row.cells[2]),['Department of Defense','NASA']);assert.match(awards.note!,/1 of the first 3 contracts stand under another company/);
 assert.equal(awards.table!.rows[1].cells[1],'Not described','a row of codes is not shown as words');
 assert.ok(startsClosed('spending',result.sections.find(section=>section.id==='years')!),'the chart shows it; the table waits');
 assert.equal(answerLine(result).startsWith('$3.5 billion'),true);
 assert.deepEqual(source.asked.filter(item=>item.method==='POST').length,4);assert.equal(source.asked[0].body.keyword,'Example Aerospace');
 assert.equal(result.links[0].text,'Department of Defense paid Example Aerospace Corp $3 billion in the fiscal years 2024 to 2026.');
 const unknown=await governmentSpending('Quite Another Name',{signal:signal(),fetchUrl:net(SPENDING).fetchUrl,now});
 assert.equal(unknown.extra.years,null);assert.deepEqual(unknown.sections.find(section=>section.id==='candidates')!.table!.rows[0].look,{tool:'spending',subject:'UEIEXAMPLE01'});
 await assert.rejects(governmentSpending('Example Aerospace',{signal:signal(),fetchUrl:net([]).fetchUrl,now}),/offline|did not answer/);
 assert.equal(plainName('LOCAL BOARD OF TRADE AND THE ARTS LLC'),'Local Board of Trade and the Arts LLC');
});
test('a nonprofit: income beside spending, one return for each year, and its own links only',async()=>{
 const result=await nonprofitRecord('Example Relief Fund',{signal:signal(),fetchUrl:net(NONPROFIT).fetchUrl,now});
 assert.equal(result.summary,'Example Relief Fund: $12 million came in and $15 million was spent in the tax year 2025.');
 assert.equal(fact(result,'Tax number (EIN)'),'01-2345678','a number that begins with zero keeps its nine digits');
 assert.equal(fact(result,'Field'),'Human services');
 assert.deepEqual(result.extra.years?.rows,[{year:2024,values:[10_000_000,9_000_000]},{year:2025,values:[12_000_000,15_000_000]}],'the corrected return of a year is the one that counts');
 assert.deepEqual(sectionOrder(result).first.map(section=>section.id),['money']);
 assert.equal(einFrom('EIN: 01-2345678'),'012345678');assert.equal(einFrom('123'),null);
 const none=await nonprofitRecord('99-9999999',{signal:signal(),fetchUrl:net([['organizations',404]]).fetchUrl,now});
 assert.match(none.summary,/No US nonprofit with the tax number 99-9999999/);
});
test('a security flaw: severity, use in attacks, and versions in words; a product gives its newest flaws',async()=>{
 const result=await securityFlaw('cve-2026-10001',{signal:signal(),fetchUrl:net(FLAW).fetchUrl,now});
 assert.equal(result.summary,'CVE-2026-10001: critical severity, 9.8 of 10. It is used in attacks, listed as such since 1 Dec 2026.');
 assert.equal(fact(result,'Chance of an attack in 30 days'),'87%');
 assert.equal(result.sections.find(section=>section.id==='affected')!.table!.rows[0].cells[2],'2.0 to before 2.4; Before 1.9');
 assert.equal(result.sections.find(section=>section.id==='references')!.table!.rows.length,1,'only pages that can be opened safely');
 const partial=await securityFlaw('CVE-2026-10001',{signal:signal(),fetchUrl:net(FLAW.slice(0,1)).fetchUrl,now});
 assert.deepEqual(partial.failed.map(item=>item.source),['EPSS estimate']);assert.equal(fact(partial,'Chance of an attack in 30 days'),undefined,'a missing estimate is not filled in');
 const source=net(FLAWS_OF_PRODUCT),product=await securityFlaw('exampled',{signal:signal(),fetchUrl:source.fetchUrl,now});
 assert.equal(product.summary,'exampled: 45 published flaws name it. The newest 2 are here, 1 of them critical.');
 assert.match(source.asked[1].url,/startIndex=25/);assert.deepEqual(product.sections[0].table!.rows.map(row=>row.look?.subject),['CVE-2026-10001','CVE-2025-20002'],'newest first');
 await assert.rejects(securityFlaw('CVE-2026-10001',{signal:signal(),fetchUrl:net([]).fetchUrl,now}),/offline|did not answer/);
});
test('an aircraft: what it is and whose, and a position only when it sends one',async()=>{
 const result=await aircraftRecord('n100ex',{signal:signal(),fetchUrl:net(AIRCRAFT).fetchUrl,now});
 assert.equal(result.summary,'N100EX: an Example Jet 7, registered to Example Air. Its last reported position was in the air at 34,000 feet.');
 assert.deepEqual(result.extra.position,{lat:41.5,lng:-87.25,said:'in the air at 34,000 feet'});assert.equal(result.entities[0].key,'aircraft:a00001');
 const quiet=await aircraftRecord('N100EX',{signal:signal(),fetchUrl:net([AIRCRAFT[0],['adsb.lol',{ac:[]}]]).fetchUrl,now});
 assert.equal(quiet.extra.position,null);assert.match(quiet.summary,/The sample returned no position/);
 assert.equal(aircraftKey('N100EX/../x'),null);assert.equal(aircraftKey('Hello World'),null);assert.equal(aircraftKey(' g-viia '),'G-VIIA');
});
test('the aircraft lookup shares the ADSB read ledger and keeps its acquisition clock',async()=>{
 let at=now.getTime(),calls=0,limit=false;
 const feedCache=new ProxiedFeedCache({now:()=>at,fetchAnswer:async()=>{
  calls++;
  if(limit)return {status:429,contentType:'application/json',body:'{}',retryAfterSeconds:600};
  const fixture=AIRCRAFT[1][1] as {ac:Array<Record<string,unknown>>};
  return {status:200,contentType:'application/json',body:JSON.stringify({now:at,ac:fixture.ac.map(row=>({...row,seen_pos:3}))})};
 }});
 const source=net([AIRCRAFT[0],AIRCRAFT[2]]),first=await aircraftRecord('N100EX',{signal:signal(),now,fetchUrl:source.fetchUrl,feedCache});
 assert.equal(fact(first,'Position at'),new Date(at-3000).toISOString());
 assert.equal(fact(first,'Feed retrieved'),now.toISOString());
 assert.match(first.sections[1].note!,/ODbL 1\.0/);
 at+=60_000;
 const repeated=await aircraftRecord('N100EX',{signal:signal(),now:new Date(at),fetchUrl:source.fetchUrl,feedCache});
 assert.equal(calls,1);assert.equal(fact(repeated,'Feed retrieved'),now.toISOString());
 assert.ok(source.asked.every(({url})=>!url.includes('adsb.lol')));
 at+=400_000;limit=true;
 const stale=await aircraftRecord('N100EX',{signal:signal(),now:new Date(at),fetchUrl:source.fetchUrl,feedCache});
 assert.equal(stale.extra.position,null);assert.match(stale.summary,/Position source unavailable/);
 const other=await aircraftRecord('N200EX',{signal:signal(),now:new Date(at),fetchUrl:source.fetchUrl,feedCache});
 assert.equal(other.extra.position,null);assert.equal(calls,2,'a different lookup cannot bypass the provider embargo');
});
test('one field knows the new kinds of value, and a chosen tool keeps what it can read',()=>{
 const tool=(value:string)=>detectLookup(value)?.tool;
 assert.deepEqual(['CVE-2021-44228','cve 2021-44228','53-0196605','N806NA','G-VIIA','VH-OQA','D-AIMA'].map(tool),['flaw','flaw','nonprofit','aircraft','aircraft','aircraft','aircraft']);
 assert.deepEqual(['D-LINK','E-MAIL','NATO','Deutsche Bahn','IBM','C-SPAN'].map(tool),Array(6).fill('company'));
 for(const pane of ['spending','nonprofit','flaw'] as const)assert.deepEqual([fitLookup(pane,'Deutsche Bahn')?.moved,fitLookup(pane,'example.com')?.tool],[false,'domain'],pane);
 assert.equal(fitLookup('username','N806NA')?.moved,false);
});
test('the line of tools shows what has room, always with the open one',()=>{
 const widths=Array(13).fill(100);
 assert.equal(fitTools(widths,1300,90,0).length,13);assert.deepEqual(fitTools(widths,500,90,12),[0,1,2,12]);assert.deepEqual(fitTools(widths,150,90,5),[5]);
});
test('amounts and texts read as a person says them',()=>{
 assert.deepEqual([3.8e9,49_770_192_569,950,-2.5e6,1.2e12].map(dollars),['$3.8 billion','$49.8 billion','$950','−$2.5 million','$1.2 trillion']);
 assert.equal(wholeSentences('One is here. Two is here. Three is here.',26),'One is here. Two is here.');assert.equal(wholeSentences('A long first sentence that has no end',5),'A long first sentence that has no end');
});
