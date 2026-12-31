import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url),{createPictureSearch,onSite,PARTITION}=require('../desktop/pictureSearch.cjs');

/** Lens shows a site's own results in a guest view. The guest is an ordinary web page that holds nothing of the app, and
 * the picture goes only to the chosen site, through its own upload. Nothing here reaches the network. */
const origin='http://127.0.0.1:3467',opened:string[]=[];
const desk=createPictureSearch({origin,openExternal:async(url:string)=>{opened.push(url);},fs,path,os,wait:async()=>{}});

// What may be attached: an empty guest in the search's own storage.
const attach=(params:Record<string,unknown>,preferences:Record<string,unknown>={})=>{let stopped=false;desk.willAttach({preventDefault(){stopped=true;}},preferences,params);return {stopped,preferences};};
const good={src:'about:blank',partition:PARTITION};
const made=attach(good,{preload:'/app/preload.cjs',nodeIntegration:true,webSecurity:false,contextIsolation:false});
assert.equal(made.stopped,false);
assert.equal('preload' in made.preferences,false,'no bridge in the guest');
assert.deepEqual([made.preferences.nodeIntegration,made.preferences.contextIsolation,made.preferences.sandbox,made.preferences.webSecurity,made.preferences.webviewTag],[false,true,true,true,false]);
for(const bad of [{src:'https://example.org'},{partition:'persist:gods-eye-desktop'},{partition:''},{allowpopups:true},{preload:'file:///x.js'},{nodeintegration:true},{disablewebsecurity:true},{webpreferences:'nodeIntegration=1'}])
 assert.equal(attach({...good,...bad}).stopped,true,JSON.stringify(bad));

// Where a guest may go.
for(const [site,url,stays] of [['google','https://www.google.com/search?vsrid=1',true],['google','https://consent.google.co.uk/x',true],['google','https://accounts.google.com/signin',false],['google','https://google.com.evil.test/',false],['google','http://www.google.com/',false],
 ['bing','https://www.bing.com/images',true],['bing','https://notbing.com/',false],['yandex','https://yandex.com/images/search',true],['yandex','https://passport.yandex.com/auth',false],['yandex','https://example.org/',false]] as const)
 assert.equal(onSite(site,url),stays,`${site} ${url}`);

class Guest extends EventEmitter{
 answer='https://www.google.com/search?vsrid=1';url='about:blank';loads:Array<{url:string;options?:any}>=[];field=true;files:string[]=[];kept='';muted=false;gone=false;open:any;
 session=Object.assign(new EventEmitter(),{request:null as any,check:null as any,setPermissionRequestHandler(value:any){this.request=value;},setPermissionCheckHandler(value:any){this.check=value;},webRequest:{seen:null as any,onBeforeRequest(_filter:unknown,value:any){this.seen=value;}}});
 /** How many offers the page misses because its own scripts do not run yet, and how often it was offered. */
 asleep=0;offers=0;asked:Array<[string,any]>=[];held=false;
 debugger={isAttached:()=>this.held,attach:()=>{assert.equal(this.held,false,'one hold on the guest');this.held=true;},sendCommand:async(name:string,input:any)=>{
  if(name.startsWith('Emulation.')){this.asked.push([name,input]);return {};}
  if(name==='DOM.getDocument')return {root:{nodeId:1}};if(name==='DOM.querySelectorAll')return {nodeIds:this.field?[7]:[]};
  this.offers++;this.files=input.files;this.kept=fs.readFileSync(input.files[0]).toString('hex');if(this.offers>this.asleep)this.url=this.url.includes('yandex')?'https://yandex.com/images/search?cbir_id=1&rpt=imageview':'https://www.bing.com/search?q=x&bcid=1';return {};}};
 constructor(readonly id:number){super();}
 async loadURL(url:string,options?:any){this.loads.push({url,options});this.url=url.includes('/v3/upload')?this.answer:url;}
 getURL(){return this.url;}isDestroyed(){return this.gone;}setAudioMuted(value:boolean){this.muted=value;}setWindowOpenHandler(value:any){this.open=value;}
}
const app={name:'app window'},other={name:'other window'},guest=new Guest(41);desk.didAttach(app,guest);
const jpeg=Uint8Array.from([0xff,0xd8,0xff,0xe0,1,2,3,4,5,6]);
assert.deepEqual(guest.asked,[['Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]}],['Emulation.setAutoDarkModeOverride',{enabled:true}]],'every site shows dark');
assert.equal(guest.muted,true);let allowed:unknown;guest.session.request(null,'geolocation',(value:boolean)=>{allowed=value;});
assert.equal(allowed,false);assert.equal(guest.session.check(),false);
let kept=false;guest.session.emit('will-download',{preventDefault(){kept=true;}});assert.equal(kept,true,'nothing is downloaded');

// Google: one form with the picture, and nothing else.
assert.deepEqual(await desk.search(app,{guest:41,site:'google',bytes:jpeg.buffer}),{shown:true});
const sent=guest.loads.at(-1)!;assert.match(sent.url,/^https:\/\/lens\.google\.com\/v3\/upload\?/);
const body=sent.options.postData[0].bytes as Buffer;assert.ok(body.includes(Buffer.from(jpeg)));assert.equal(body.toString('latin1').match(/form-data; name=/g)?.length,1);
// Bing: the site's own upload field; the file is gone afterwards.
assert.deepEqual(await desk.search(app,{guest:41,site:'bing',bytes:jpeg}),{shown:true});
assert.equal(guest.kept,Buffer.from(jpeg).toString('hex'));assert.equal(fs.existsSync(guest.files[0]),false);assert.equal(guest.offers,1,'a page that answers gets it once');
// A page whose scripts were not ready stayed on its start page (23 Dec 2026): the picture is offered again until it answers.
guest.offers=0;guest.asleep=2;assert.deepEqual(await desk.search(app,{guest:41,site:'yandex',bytes:jpeg}),{shown:true});assert.equal(guest.offers,3);
// While the picture is on its way, it is not offered a second time.
guest.offers=0;guest.asleep=9;const loadsBefore=guest.loads.length;guest.session.webRequest.seen({method:'GET',webContentsId:41},()=>{});
assert.deepEqual(await desk.search(app,{guest:41,site:'yandex',bytes:jpeg}),{shown:false},'a page that never answers is shown as it is');assert.equal(guest.offers,4);assert.equal(guest.loads.length,loadsBefore+2,'the last offer is on a fresh page');guest.asleep=0;
// Google's own robot check is not a result.
guest.answer='https://www.google.com/sorry/index?continue=x';assert.deepEqual(await desk.search(app,{guest:41,site:'google',bytes:jpeg}),{shown:false});guest.answer='https://www.google.com/search?vsrid=1';
guest.field=false;assert.deepEqual(await desk.search(app,{guest:41,site:'yandex',bytes:jpeg}),{shown:false},'a site that asks something first is shown as it is');

await assert.rejects(desk.search(other,{guest:41,site:'google',bytes:jpeg}),/choose a site again/,'only the window that holds the guest');
await assert.rejects(desk.search(app,{guest:41,site:'constructor',bytes:jpeg}),/choose a site again/);
await assert.rejects(desk.search(app,{guest:41,site:'google',bytes:new TextEncoder().encode('<svg/>')}),/JPEG or PNG/);
await assert.rejects(desk.search(app,{guest:41,site:'google',bytes:'/etc/passwd'}),/JPEG or PNG/);

// A result opens outside; the site's own tabs stay.
await desk.search(app,{guest:41,site:'google',bytes:jpeg});opened.length=0;
const go=(name:string,url:string,extra={})=>{let stopped=false;guest.emit(name,{url,isMainFrame:true,preventDefault(){stopped=true;},...extra});return stopped;};
assert.equal(go('will-navigate','https://www.google.com/search?udm=48'),false);
assert.equal(go('will-navigate','https://example.org/story'),true);assert.equal(go('will-redirect','http://127.0.0.1:3467/api/health'),true);
assert.deepEqual(opened,['https://example.org/story'],'a local address opens nowhere');
const loads=guest.loads.length;
assert.deepEqual(guest.open({url:'https://www.google.com/search?udm=48'}),{action:'deny'});assert.equal(guest.loads.length,loads+1);
assert.deepEqual(guest.open({url:'https://www.google.com/url?q=https://example.org'}),{action:'deny'});assert.equal(opened.length,2);
guest.emit('destroyed');assert.equal(desk.size(),0);

// The shell gives the page this one call and guards every other guest.
const main=fs.readFileSync('desktop/main.cjs','utf8'),preload=fs.readFileSync('desktop/preload.cjs','utf8');
assert.match(main,/params\?\.partition === PUBLISHER_PAGES \? publisherPages : pictureSearch\)\.willAttach\(event, preferences, params\)/,'each guest is checked by its own owner');
// A window that a feature was moved into holds the same guests, by the same check (24 Dec 2026). No window attaches one past it.
assert.equal(main.match(/['"]will-attach-webview['"]/g)?.length,1,'one place decides on every guest');
for(const [from,holds] of [['const guardPopOut =',/holdGuests\(contents, owner\.webContents\);/],['const guardAppWindow =',/holdGuests\(contents, contents\);/]] as const)assert.match(main.slice(main.indexOf(from),main.indexOf(from)+6_000),holds,from);

assert.equal(preload.match(/desktop-picture-search/g)?.length,1);
console.log('desktopPictureSearch ok');
