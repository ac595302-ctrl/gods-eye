import assert from 'node:assert/strict';
import test from 'node:test';
import {fileLeads,pictureLeads} from '../src/features/lens/ui/recordLeads';

const line=(text:string,confidence=.9)=>({text,confidence,box:[0,0,1,1] as [number,number,number,number]});
const said=(leads:Array<{tool:string;subject:string}>)=>leads.map(item=>`${item.tool} ${item.subject}`);

test('only clear addresses, names and codes in a picture become look-ups',()=>{
 const leads=pictureLeads({codes:[{value:'https://harbour.example.org/menu',kind:'qr',box:[0,0,1,1]}]} as never,[line('Visit www.harbour-cafe.com today'),line('@harbour_cafe'),line('call 555 0101, open 9.30-17.00'),line('St.Mary'),line('info@harbour-cafe.com'),line('8.8.8.8'),line('www.unclear.com',.1)],null);
 assert.deepEqual(said(leads),['history https://harbour.example.org/menu','domain harbour-cafe.com','username harbour_cafe','host 8.8.8.8']);
 assert.equal(leads[0].from,'A code in the picture');
 assert.deepEqual(said(pictureLeads({codes:[]},null,{subjects:[{label:'Acme Freight logo',kind:'logo'},{label:'A tower',kind:'landmark'}]} as never)),['company Acme Freight']);
});
test('the address that a picture came from, and those written in the file, become look-ups',()=>{
 const leads=fileLeads({sourceUrl:'https://news.example.com/a/tower.jpg',file:{findings:[],fields:[{group:'Editor',name:'Rights page',value:'https://photos.example.net/terms'},{group:'Editor',name:'How it was made',value:'http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture'}]}});
 assert.deepEqual(said(leads),['history https://news.example.com/a/tower.jpg','domain news.example.com','domain photos.example.net']);
 assert.match(leads[2].from,/Rights page/);
 assert.deepEqual(fileLeads({}),[]);
});

test('a Tools-only result and a personal or excluded answer never enter the picture save',async t=>{
 const {setLens,resetLens,getLens}=await import('../src/features/lens/ui/lensSession');
 const {startLead,keepAnswers,saveFollowUps,excludeLookups}=await import('../src/features/lens/ui/recordLeads');
 const {lensFinding}=await import('../src/features/lens/ui/lensMemory');
 const before=globalThis.fetch;
 const {useNotificationStore}=await import('../src/store/useNotificationStore');
 useNotificationStore.getState().updatePreferences({enabled:false});
 const history=await import('../src/features/unified-memory/searchHistory/searchHistory');
 history.setSearchHistoryEnabled(false);t.after(()=>history.resetSearchHistoryForTests());
 const calls:string[]=[];
 t.after(()=>{globalThis.fetch=before;resetLens();});
 const runFor=(tool:'username'|'domain',subject:string)=>({id:subject,tool,subject,askedIn:'lens' as const,state:'done' as const,
  startedAt:Date.now(),found:[],result:{tool,subject,title:subject,summary:'Synthetic answer.',retrievedAt:'2026-12-29T00:00:00.000Z',sections:[],sources:[],entities:[],failed:[],links:[],extra:null}});
 const person=runFor('username','synthetic_profile'),site=runFor('domain','example.test');
 globalThis.fetch=async(input,init)=>{
  const path=String(input);
  if(path.endsWith('/username'))return new Response(JSON.stringify({type:'result',result:person.result})+'\n');
  if(path.endsWith('/domain'))return Response.json(site.result);
  calls.push(path);
  return Response.json({error:'Refused'},{status:403});
 };
 setLens({picture:{imageId:'isolated',sha256:'a'.repeat(64),name:'Test.jpg',metadata:{},codes:[]} as never,
  regions:[{id:'whole',kind:'whole',box:[0,0,1,1],name:'Picture'}],decisions:{whole:{label:'Test',basis:'operator',rejected:[]}}});
 for(const run of [person,site])startLead({...run,from:'You typed it'});
 const signal=AbortSignal.timeout(2_000);
 keepAnswers([person,{...site,saved:{recordId:'private'}}]);
 keepAnswers([{...site,result:{...site.result,title:'x'.repeat(401)}}]);
 keepAnswers([{...site,result:{...site.result,tool:'username'}}]);
 keepAnswers([{...site,askedIn:undefined}]);
 await saveFollowUps([person,site],signal);
 assert.deepEqual(calls,[]);
 assert.equal(lensFinding(getLens()).followUps,undefined);
 keepAnswers([site]);
 assert.equal(getLens().followUps.length,1);
 await assert.rejects(saveFollowUps([site],signal),/Leave it out/);
 excludeLookups(getLens().followUps[0]);
 keepAnswers([person,site]);
 await saveFollowUps([person,site],signal);
 assert.deepEqual(calls,['/api/lens/pictures/isolated/lookup-result']);
 assert.equal(lensFinding(getLens()).followUps,undefined);
 assert.equal(lensFinding(getLens()).subjects[0].label,'Test');
});
