import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{createPublisherPages,PARTITION,AUCTIONS,siteOf,pageURL}=require('../desktop/publisherPage.cjs'),{advertRequest,LEFT_OUT}=require('../desktop/quietPage.cjs');

/** The Reader shows a publisher's own page in a guest view. The guest is an ordinary web page that holds nothing of the
 * app; the app reads the text that the page shows. Nothing here reaches the network. */
const origin='http://127.0.0.1:3467',opened:string[]=[];
const desk=createPublisherPages({origin,openExternal:async(url:string)=>{opened.push(url);},wait:async()=>{}});

const attach=(params:Record<string,unknown>,preferences:Record<string,unknown>={})=>{let stopped=false;desk.willAttach({preventDefault(){stopped=true;}},preferences,params);return {stopped,preferences};};
const good={src:'about:blank',partition:PARTITION},made=attach(good,{preload:'/app/preload.cjs',nodeIntegration:true,webSecurity:false,contextIsolation:false});
assert.equal(made.stopped,false);assert.equal('preload' in made.preferences,false,'no bridge in the guest');
assert.deepEqual([made.preferences.nodeIntegration,made.preferences.contextIsolation,made.preferences.sandbox,made.preferences.webSecurity,made.preferences.webviewTag],[false,true,true,true,false]);
for(const bad of [{src:'https://example.org'},{partition:'persist:gods-eye-desktop'},{partition:'persist:lens-web'},{allowpopups:true},{preload:'file:///x.js'},{nodeintegration:true},{disablewebsecurity:true},{webpreferences:'x'}])
 assert.equal(attach({...good,...bad}).stopped,true,JSON.stringify(bad));

// Only the open web: no address of this computer or its network.
for(const url of ['http://127.0.0.1:3467/api','http://localhost:8080/','https://192.168.1.1/','https://[::1]/','https://router.lan/','https://intranet/','file:///etc/passwd','https://user:pass@example.org/',origin])assert.equal(pageURL(url,origin),null,url);
assert.equal(pageURL('https://www.example.org/a',origin),'https://www.example.org/a');
assert.equal(siteOf('www.news.example.co.uk'),'example.co.uk');assert.equal(siteOf('www.example.org'),'example.org');
// Advertising auctions are left out; the publisher's own scripts, its subscriber rules and robot checks are not.
for(const host of ['ib.adnxs.com','cdn.taboola.com','securepubads.pubmatic.com','x.media.net'])assert.ok(AUCTIONS.test(host),host);
for(const host of ['cdn.tinypass.com','experience.piano.io','js.stripe.com','geo.captcha-delivery.com','challenges.cloudflare.com','www.google.com','static01.nyt.com','media.nettavisen.no','www.example.com'])assert.equal(AUCTIONS.test(host),false,host);

// Owner, 23 Dec 2026: "Please find a way to NEVER see these". No request for an advertisement, and no frame of an unknown site.
const advert=(host:string,type='script',path='/x',allFrames=false)=>advertRequest({host,path,type,site:'example.org',siteOf,allFrames});
for(const [host,type,path] of [['securepubads.g.doubleclick.net','script'],['tpc.googlesyndication.com','subFrame'],['a.exoclick.com','image'],['ads.some-network.com','image'],['cdn.other.net','script','/js/prebid9.1.js'],['unknown-network.net','subFrame'],['imasdk.googleapis.com','script']] as const)assert.equal(advert(host,type,path),true,host);
for(const [host,type,path] of [['www.example.org','script','/ads/app.js'],['www.youtube.com','subFrame'],['geo.captcha-delivery.com','subFrame'],['challenges.cloudflare.com','subFrame'],['buy.tinypass.com','subFrame'],['www.google.com','subFrame','/recaptcha/api2/anchor'],['images.example-cdn.net','image'],['unknown-network.net','mainFrame']] as const)assert.equal(advert(host,type,path),false,host);
assert.equal(advert('login.partner.net','subFrame','/x',true),false,'the whole page, for a sign-in, keeps its frames');assert.equal(advert('tpc.googlesyndication.com','subFrame','/x',true),true,'and still no advertisement');

class Guest extends EventEmitter{
 sheets:string[]=[];tidied:string[]=[];busyTurns=0;async insertCSS(css:string,options:any){assert.equal(options.cssOrigin,'user');this.sheets.push(css);}
 url='about:blank';loads:string[]=[];muted=false;gone=false;open:any;words=[0,300,300,300];html='<!doctype html><html><body><p>Story</p></body></html>';asks=0;silent=false;
 filter:any;session=Object.assign(new EventEmitter(),{request:null as any,check:null as any,setPermissionRequestHandler(value:any){this.request=value;},setPermissionCheckHandler(value:any){this.check=value;},webRequest:{onBeforeRequest:(_:unknown,seen:any)=>{this.filter=seen;}}});
 debugger={isAttached:()=>true,attach(){},sendCommand:async()=>({})};
 constructor(readonly id:number){super();}
 async loadURL(url:string){this.loads.push(url);this.url=url;this.emit('did-navigate',{},url,200);this.emit('dom-ready');}
 async executeJavaScriptInIsolatedWorld(_world:number,scripts:Array<{code:string}>){
  if(this.silent)return new Promise(()=>{});
  if(scripts[0]!.code.includes('__quietPage')){if(this.busyTurns-->0)throw Error('busy');this.tidied.push(scripts[0]!.code);return {article:true,bars:true};}
  return scripts[0]!.code.includes('outerHTML')?{html:this.html,url:this.url,title:'Story'}:(this.asks++,this.words.length>1?this.words.shift():this.words[0]);}
 getURL(){return this.url;}isDestroyed(){return this.gone;}setAudioMuted(value:boolean){this.muted=value;}setWindowOpenHandler(value:any){this.open=value;}
}
const app={name:'app window'},guest=new Guest(7);desk.didAttach(app,guest);
assert.equal(guest.muted,true);let allowed:unknown;guest.session.request(null,'geolocation',(value:boolean)=>{allowed=value;});assert.equal(allowed,false);assert.equal(guest.session.check(),false);
let stopped=false;guest.session.emit('will-download',{preventDefault(){stopped=true;}});assert.equal(stopped,true,'nothing is downloaded');
const asked=(url:string,resourceType='script')=>{let answer:any;guest.filter({url,resourceType},(value:any)=>{answer=value;});return answer.cancel;};
assert.equal(asked('https://ib.adnxs.com/x'),true);assert.equal(asked('https://www.example.org/app.js'),false);
assert.equal(asked('http://127.0.0.1:3467/api/news/feed','xhr'),true,'a page cannot ask this computer');assert.equal(asked('http://192.168.1.1/','xhr'),true);

const page=await desk.open(app,{guest:7,url:'https://www.example.org/story'});
assert.deepEqual(page,{html:guest.html,url:'https://www.example.org/story',title:'Story',status:200});assert.equal(guest.asks,4,'it waits until the text stops growing');
// Read out of sight: no advertisement, and the page is otherwise whole. In view: the article only, asked again while the page is busy.
assert.equal(guest.sheets.length,1);assert.match(guest.sheets[0]!,new RegExp(LEFT_OUT));assert.equal(guest.tidied.length,0);
guest.busyTurns=2;assert.deepEqual(await desk.quiet(app,{guest:7}),{article:true,bars:true});assert.equal(guest.tidied.length,1);assert.match(guest.tidied[0]!,/"whole":false/);
await desk.quiet(app,{guest:7,whole:true});assert.match(guest.tidied[1]!,/"whole":true/);assert.equal(guest.sheets.length,1,'one sheet for each page');
await assert.rejects(desk.quiet({name:'other'},{guest:7}),/Open the article again/);
await desk.open(app,{guest:7,url:'https://www.example.org/story',shown:true});assert.equal(guest.sheets.length,2);assert.ok(guest.tidied.length>=3,'a page that opens in view is made ready at once');assert.match(guest.tidied.at(-1)!,/"whole":false/);
await assert.rejects(desk.open({name:'other'},{guest:7,url:'https://www.example.org/'}),/Open the article again/,'only the window that holds the guest');
await assert.rejects(desk.open(app,{guest:7,url:'http://127.0.0.1:3467/'}),/cannot be opened/);
guest.html='x'.repeat(3_000_001);assert.equal(await desk.read(app,{guest:7}),null,'a page has a size limit');guest.html='<html></html>';
// The page stays on its site; a link elsewhere opens outside.
const leave=(url:string)=>{let kept=false;guest.emit('will-navigate',{url,isMainFrame:true,preventDefault(){kept=true;}});return kept;};
assert.equal(leave('https://account.example.org/sign-in'),false,'the publisher’s own sign-in');assert.equal(leave('https://elsewhere.net/'),true);assert.deepEqual(opened,['https://elsewhere.net/']);
assert.equal(leave('file:///etc/passwd'),true);assert.equal(opened.length,1);
assert.deepEqual(guest.open({url:'https://www.example.org/two'}),{action:'deny'});assert.equal(guest.loads.at(-1),'https://www.example.org/two');
guest.gone=true;await assert.rejects(desk.read(app,{guest:7}),/Open the article again/);guest.emit('destroyed');assert.equal(desk.size(),0);
console.log('publisher page guest: ok');

// Owner, 24 Dec 2026, a Reader in its own macOS window: "this never loads in macos". Electron does not hand the right to hold
// a page on to a window that the app opens, and the app page that draws such a window is the one that asks for its page.
{const main=(await import('node:fs')).readFileSync(new URL('../desktop/main.cjs',import.meta.url),'utf8');
 const popOut=main.slice(main.indexOf('if (isPopOutRequest(details)) return {'),main.indexOf('// OAuth/local popup flows'));assert.match(popOut,/webPreferences: \{ webviewTag: true \}/);
 const guard=main.slice(main.indexOf('const guardPopOut ='),main.indexOf('const guardAppWindow ='));assert.match(guard,/holdGuests\(contents, owner\.webContents\)/);
 assert.match(main.slice(main.indexOf('const guardAppWindow =')),/holdGuests\(contents, contents\)/);
 for(const view of ['article-reader/ui/PublisherPage.tsx','lens/ui/WebResults.tsx'])assert.doesNotMatch((await import('node:fs')).readFileSync(new URL('../src/features/'+view,import.meta.url),'utf8'),/in the main window/);}
