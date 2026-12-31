import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{createSiteSignIn}=require('../desktop/siteSignIn.cjs'),{PARTITION}=require('../desktop/pictureSearch.cjs');

/** The optional sign-in for Lens's web search. The window is an ordinary web page with nothing of the app in it, it goes
 * only where that site signs people in, and the app learns no more than whether a sign-in is kept. No network here. */
type Cookie={domain:string;name:string;path?:string;value:string};
let jar:Cookie[]=[];const cleared:string[]=[],outside:string[]=[],views:View[]=[],partitions:string[]=[],asked:any[]=[];
const under=(cookie:Cookie,domain:string)=>{const host=cookie.domain.replace(/^\./,'');return host===domain||host.endsWith('.'+domain);};
const store=Object.assign(new EventEmitter(),{permission:null as any,
 setPermissionRequestHandler(value:any){this.permission=value;},setPermissionCheckHandler(){},
 cookies:{get:async(filter:any)=>{asked.push(filter);return jar.filter(cookie=>(!filter.domain||under(cookie,filter.domain))&&(!filter.name||cookie.name===filter.name));},
  remove:async(url:string,name:string)=>{const host=new URL(url).hostname;jar=jar.filter(cookie=>!(cookie.domain.replace(/^\./,'')===host&&cookie.name===name));},flushStore:async()=>{}},
 clearStorageData:async(input:any)=>{cleared.push(input.origin);}});
class Page extends EventEmitter{url='about:blank';open:any;async loadURL(url:string){this.url=url;}getURL(){return this.url;}setWindowOpenHandler(value:any){this.open=value;}
 go(url:string,kind='will-navigate'){let stopped=false;this.emit(kind,{url,isMainFrame:true,preventDefault(){stopped=true;}});if(!stopped){this.url=url;this.emit('did-navigate');}return !stopped;}}
class View extends EventEmitter{webContents=new Page();title='';gone=false;focused=0;constructor(readonly options:any){super();views.push(this);}
 isDestroyed(){return this.gone;}setTitle(value:string){this.title=value;}focus(){this.focused++;}close(){if(!this.gone){this.gone=true;this.emit('closed');}}}
const desk=createSiteSignIn({BrowserWindow:View,session:{fromPartition:(name:string)=>{partitions.push(name);return store;}},origin:'http://127.0.0.1:3467',openExternal:async(url:string)=>{outside.push(url);},getParent:()=>null,wait:async()=>{}});
const settle=()=>new Promise(resolve=>setTimeout(resolve,5));

assert.deepEqual((await desk.state()).map((site:any)=>[site.id,site.signedIn]),[['google',false],['bing',false],['yandex',false]]);
assert.throws(()=>desk.signIn('__proto__'),/not known/);

const first=desk.signIn('google'),view=views[0],web=view.options.webPreferences;
assert.equal(web.partition,PARTITION,'the storage of Lens’s web search, and of nothing else');
assert.ok(partitions.every(name=>name===PARTITION));
assert.deepEqual([web.nodeIntegration,web.contextIsolation,web.sandbox,web.webSecurity,web.webviewTag,'preload' in web],[false,true,true,true,false,false],'no bridge in the window');
assert.match(view.webContents.url,/^https:\/\/accounts\.google\.com\//);
void desk.signIn('google');assert.equal(views.length,1,'a second press shows the same window');assert.equal(view.focused,1);
let allowed:unknown;store.permission(null,'camera',(value:boolean)=>{allowed=value;});assert.equal(allowed,false);
// It stays with the site that was chosen; its address is the title.
assert.equal(view.webContents.go('https://accounts.google.com.evil.test/signin'),false);assert.deepEqual(outside,['https://accounts.google.com.evil.test/signin']);
assert.equal(view.webContents.go('http://accounts.google.com/x','will-redirect'),false,'never without encryption');
assert.equal(view.webContents.go('https://accounts.google.com/v3/signin/challenge'),true);assert.equal(view.title,'accounts.google.com');
let named=false;view.emit('page-title-updated',{preventDefault(){named=true;}});assert.ok(named,'a page cannot name the window');
assert.deepEqual(view.webContents.open({url:'https://accounts.google.com/help'}),{action:'deny'});
// Back at the first page without a sign-in: the window stays. With one: it closes by itself.
view.webContents.go('https://www.google.com/');await settle();assert.equal(view.gone,false);
jar=[{domain:'.google.com',name:'SID',value:'secret'},{domain:'.google.com',name:'HSID',value:'secret'},{domain:'.youtube.com',name:'SID',value:'secret'},{domain:'.yandex.com',name:'yandexuid',value:'x'}];
view.webContents.go('https://www.google.com/');
assert.deepEqual(await first,{signedIn:true,refused:false});assert.equal(view.gone,true);
const state=await desk.state();assert.deepEqual(state[0],{id:'google',name:'Google',signedIn:true});
assert.equal(JSON.stringify(state).includes('secret'),false,'nothing of what the site keeps reaches the app');

// History opens only with a sign-in, and stays open.
await assert.rejects(desk.history('bing'),/Sign in to Bing first/);await assert.rejects(desk.history('yandex'),/no such page/);
await desk.history('google');assert.match(views[1].webContents.url,/myactivity\.google\.com/);views[1].webContents.go('https://www.google.com/');await settle();assert.equal(views[1].gone,false);

// Sign out takes this site's cookies and pages, and leaves the other sites alone.
assert.deepEqual(await desk.signOut('google'),{signedIn:false});assert.equal(views[1].gone,true);
assert.deepEqual(jar.map(cookie=>cookie.domain),['.yandex.com']);assert.deepEqual(cleared,['https://google.com','https://youtube.com']);

// Google's own refusal of a sign-in inside an app is told as such; a closed window is only "not signed in".
const again=desk.signIn('google');views[2].webContents.go('https://accounts.google.com/v3/signin/rejected?rrk=46');views[2].close();
assert.deepEqual(await again,{signedIn:false,refused:true});
const left=desk.signIn('yandex');views[3].close();assert.deepEqual(await left,{signedIn:false,refused:false});assert.equal(desk.open(),0);

const main=fs.readFileSync('desktop/main.cjs','utf8');
assert.match(main,/desktop-site-sign-in:\$\{step\}`, \(event, site\) => \{\s+if \(!ownsLauncher\(event, 'app'\)\)/,'only an app window may ask');
console.log('site sign-in ok');
