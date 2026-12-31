import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

// Public identifiers for an instrument and its issuer (23 Nov 2026). SYNTHETIC store; the SEC and OpenFIGI answers are
// recorded shapes served by a fake fetch, so no network is used. Expectations are written out here.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-public-ids-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {applyPublicIdentifiers,lookupSecRegistration}=await import('../src/features/stock-desk/server/market/publicIdentifiers');
const {readMarketIssuer}=await import('../src/features/stock-desk/server/market/issuerRoute');
const dbPath=path.join(root,'workspace.sqlite');
const store=new IntelRuntimeStore(dbPath);
const calls:string[]=[];
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
let secDown=false;
const fetcher=async(url:string,init?:RequestInit)=>{
 calls.push(url);
 assert.equal((init?.headers as Record<string,string>)['User-Agent'],'GodsEye-desktop/1.0 (research app)','a generic client name, no personal contact');
 if(url.startsWith('https://efts.sec.gov/')){
  if(secDown)return json({},503);
  const q=new URL(url).searchParams.get('keysTyped');
  if(q==='AAPL')return json({hits:{hits:[{_id:'2055491',_source:{entity:'Permuto Capital AAPL Trust I'}},{_id:'320193',_source:{entity:'Apple Inc. (AAPL)',tickers:'AAPL'}}]}});
  if(q==='MISS')return json({hits:{hits:[{_id:'999',_source:{entity:'Other (MISS)',tickers:'MISS'}}]}});
  return json({hits:{hits:[]}});
 }
 if(url==='https://data.sec.gov/submissions/CIK0000320193.json')return json({cik:'320193',name:'Apple Inc.',tickers:['AAPL'],exchanges:['Nasdaq'],sicDescription:'Electronic Computers',stateOfIncorporation:'CA',
  formerNames:[{name:'APPLE INC',from:'2007-01-10T05:00:00.000Z',to:'2019-08-05T04:00:00.000Z'},{name:'APPLE COMPUTER INC',from:'1994-01-26T05:00:00.000Z',to:'2007-01-04T05:00:00.000Z'}]});
 // A search candidate whose own record does not list the ticker is not accepted.
 if(url==='https://data.sec.gov/submissions/CIK0000000999.json')return json({cik:'999',name:'Other Corp',tickers:['OTHR']});
 if(url==='https://api.openfigi.com/v3/mapping'){const [{idValue}]=JSON.parse(String(init?.body));
  return json([{data:idValue==='AAPL'?[{figi:'BBG000B9XRY4',name:'APPLE INC',ticker:'AAPL',exchCode:'US',compositeFIGI:'BBG000B9XRY4',securityType:'Common Stock',marketSector:'Equity',shareClassFIGI:'BBG001S5N8V8'}]:[]}]);}
 throw Error('unexpected url '+url);
};
try{
 const issuer=store.upsertWorldMemoryObject({canonicalKey:'market-issuer:stock-desk:AAPL',kind:'entity',subtype:'organization',displayLabel:'Apple Inc',description:'Provider-reported issuer',metadata:{}} as any);
 const instrument=store.upsertWorldMemoryObject({canonicalKey:'market-symbol:stock-desk:AAPL',kind:'entity',subtype:'market_instrument',displayLabel:'AAPL',description:'',metadata:{}} as any);
 // Opening the issuer card reads Memory only: nothing saved yet, and no network call.
 const readonly=()=>new Database(dbPath,{readonly:true});
 let link=readMarketIssuer(readonly(),'aapl');
 assert.deepEqual(link.identifiers,{});
 assert.equal(calls.length,0);

 const now=new Date('2026-11-23T12:00:00Z');
 const result=await applyPublicIdentifiers(store,'aapl',{issuerId:issuer.id,instrumentId:instrument.id,fetcher:fetcher as never,now});
 assert.equal(result.sec?.cik,'0000320193','exact ticker match, not the AAPL trust');
 assert.deepEqual(result.sec?.formerNames.map(item=>item.name),['APPLE INC','APPLE COMPUTER INC']);
 assert.equal(result.figi?.shareClassFigi,'BBG001S5N8V8');
 assert.deepEqual(result.saved,{issuer:true,instrument:true});
 assert.ok(result.notes.some(note=>/ISIN and CUSIP are licensed/.test(note)));
 assert.ok(!result.notes.some(note=>/differs/.test(note)),'"Apple Inc." and "Apple Inc" are the same name');
 link=readMarketIssuer(readonly(),'AAPL');
 assert.equal(link.identifiers.cik,'0000320193');
 assert.equal(link.identifiers.registrantName,'Apple Inc.');
 assert.equal(link.identifiers.figi,'BBG000B9XRY4');
 assert.equal(link.identifiers.stateOfIncorporation,'CA');
 assert.equal(link.identifiers.secUrl,'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000320193');
 const saved=store.getWorldMemoryObject(issuer.id)!;
 assert.equal(saved.identifiers.cik,'0000320193');
 assert.equal((saved.metadata.identifierSources as any).cik.source,'SEC EDGAR submissions');
 assert.equal(store.getWorldMemoryObject(instrument.id)!.identifiers.figi,'BBG000B9XRY4');

 // A candidate whose registrant record does not list the ticker is refused; no records means nothing is saved.
 assert.equal(await lookupSecRegistration('MISS',fetcher as never,now),null);
 const none=await applyPublicIdentifiers(store,'ZZZZ',{fetcher:fetcher as never,now});
 assert.equal(none.sec,null);assert.match(none.secNote||'',/lists no registrant with the ticker ZZZZ/);
 assert.match(none.figiNote||'',/no US listing/);assert.deepEqual(none.saved,{issuer:false,instrument:false});
 // An unreachable source is reported, never treated as "no identifier".
 secDown=true;
 const down=await applyPublicIdentifiers(store,'AAPL',{issuerId:issuer.id,fetcher:fetcher as never,now});
 assert.match(down.secNote||'',/could not be reached \(efts.sec.gov answered 503\)/);
 assert.equal(store.getWorldMemoryObject(issuer.id)!.identifiers.cik,'0000320193','an outage never removes a saved identifier');
 console.log('marketPublicIdentifiers: exact ticker match confirmed by the registrant record, saved on canonical records, read without network, failures reported');
 // A company that was never opened in Stock Desk (26 Dec 2026): reading its filings makes the issuer record from the SEC's own
 // registration, once; a symbol without a registrant says so and leaves nothing behind.
 const {resolveIssuerCik}=await import('../src/features/stock-desk/server/market/issuerRoute');
 secDown=false;
 const fresh=new IntelRuntimeStore(path.join(root,'fresh.sqlite')),reader=()=>new Database(path.join(root,'fresh.sqlite'),{readonly:true});
 const made=await resolveIssuerCik(()=>fresh,reader,'aapl',fetcher as never);
 assert.equal(made.cik,'0000320193');assert.equal(made.issuer.label,'Apple Inc.');assert.match(made.issuer.basis,/registered with the SEC under CIK 0000320193 and lists the ticker AAPL/);
 const before=calls.length,again=await resolveIssuerCik(()=>fresh,reader,'AAPL',fetcher as never);assert.equal(again.issuer.objectId,made.issuer.objectId);assert.equal(calls.length,before,'the saved record is enough the next time');
 await assert.rejects(()=>resolveIssuerCik(()=>fresh,reader,'MISS',fetcher as never),/lists no registrant for MISS/);assert.equal(readMarketIssuer(reader(),'MISS').issuer,null);
 fresh.close?.();
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
