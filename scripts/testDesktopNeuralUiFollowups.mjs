import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
import {_electron} from 'playwright';
import {expect} from '@playwright/test';
// Named native interaction run, with synthetic records and mocked discovery only.
// Use the separate table-to-Build journey for real canonical retention/CSV lineage.
const executable=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
assert(executable&&path.isAbsolute(executable),'Supply the exact packaged executable.');
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-neural-ui-profile-'));
const output=process.env.GE_UI_REVIEW_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-neural-ui-evidence-'));
await fs.mkdir(output,{recursive:true});
let desktop,release=()=>{},stage='starting',modelCalls=0,blocked=false;
const errors=[],captures=[];
const server=createServer((req,res)=>{res.setHeader('Content-Type','application/json');if(req.url==='/next'){release();res.end('{}');}else res.end(JSON.stringify({stage,profile,output}));}).listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const control=`http://127.0.0.1:${server.address().port}`;
const deadline=setTimeout(()=>{desktop?.process().kill('SIGKILL');console.error('Native UI deadline at '+stage);process.exit(1);},300000);deadline.unref();
const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP','SystemRoot','DISPLAY','XAUTHORITY'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
Object.assign(env,{GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_DESKTOP_PORT:'3468',GODS_EYE_DESKTOP_SKIP_SETUP:'1',GODS_EYE_CODEX_PATH:path.join(profile,'native-research-disabled')});
async function capture(name){const png=await desktop.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));await fs.writeFile(path.join(output,name+'.png'),Buffer.from(png,'base64'));captures.push(name+'.png');}
async function inspect(name){stage=name;await fs.writeFile(path.join(output,'status.json'),JSON.stringify({stage,control,profile,executable}));console.log(JSON.stringify({stage,control,profile,output}));if(process.env.GE_UI_REVIEW_PAUSE==='1')await new Promise(resolve=>release=resolve);}
try{
 desktop=await _electron.launch({executablePath:executable,args:[],env,timeout:45000});
 const page=await desktop.firstWindow();page.on('pageerror',error=>errors.push(error.message));
 await desktop.evaluate(({BrowserWindow},folder)=>{const window=BrowserWindow.getAllWindows()[0];window.setBounds({width:1280,height:900});globalThis.__uiDownloads=[];window.webContents.session.on('will-download',(_event,item)=>{item.setSavePath(folder+'/'+item.getFilename());item.once('done',(_event,state)=>globalThis.__uiDownloads.push({state,path:item.getSavePath()}));});},output);
 await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',installed:true,authenticated:true,health:'healthy',models:[{id:'synthetic-ui-model',name:'Synthetic UI model',efforts:['low','medium','high','max'],defaultEffort:'low'}]}]}}));
 await page.route('**/api/connectors/research/node-scene',r=>{modelCalls++;return r.abort();});
 await page.route('**/api/world-memory/revision*',r=>r.fulfill({json:{graphRevision:1}}));
 await page.route('**/api/world-memory/graph-v2*',r=>{
  const seedNodes=Array.from({length:95},(_,i)=>({id:'r'+i,nodeKey:'object:r'+i,sourceId:'s'+i%20,kind:'entity',label:'Synthetic research record '+i,weight:.5,metadata:{canonicalObjectId:'r'+i,objectType:i%3?'organization':'person'}}));
  const edges=Array.from({length:131},(_,i)=>({id:'e'+i,sourceId:'s'+i%20,sourceNodeKey:'object:r'+i%95,targetNodeKey:'object:r'+(i*7+3)%95,relation:'mentions',weight:.5}));
  return r.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'native-synthetic',policyFingerprint:'investigative',seedNodes,contextNodes:[],edges,counts:{returnedSeeds:95,returnedContext:0,returnedNodes:95,returnedEdges:131,totalMatchingSeeds:95,hasMore:false,supportingSources:20,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'connected'}}}});
 });
 await page.route('**/api/world-memory/library/origins?*',r=>r.fulfill({json:{origins:['global-feed','analytics'],counts:{'global-feed':90,analytics:5}}}));
 await page.route('**/api/world-view/sources?*',r=>r.fulfill({json:{records:[]}}));
 await page.route('**/api/world-memory/handoff',r=>{const body=r.request().postDataJSON();return r.fulfill({json:{items:body.records,policyFloor:{sensitivity:'internal',exportPolicy:blocked?'prohibited':'restricted'}}});});
 await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).waitFor({timeout:45000});
 await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).click();await page.keyboard.press('Enter');await page.getByRole('link',{name:'Neural Map',exact:true}).click();
 await page.getByTitle('Manually load the canonical Unified Memory graph using the current node limit').click();await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText('Nodes95');
 await expect(page.getByTestId('neural-renderer-status')).toContainText('ready',{timeout:30000});
 await page.getByRole('button',{name:'Labels',exact:true}).click();await page.getByRole('button',{name:'Fit map',exact:true}).click();await page.waitForTimeout(800);
 await capture('01-native-canonical-labels-synthetic');
 await page.getByRole('button',{name:'Filter records',exact:true}).click();const filter=page.getByRole('dialog',{name:'Filter Neural Map'});await expect(filter).toBeVisible();
 const header=await page.locator('.neural-map-header').boundingBox(),box=await filter.boundingBox();assert(box.y>=header.y+header.height,'Filter does not cover toolbar/status');await expect(page.getByTestId('neural-renderer-status')).toContainText('ready');
 await capture('02-native-filter-status-synthetic');await inspect('filter-open');if(await filter.isVisible())await filter.press('Escape');
 const mainBuild=page.getByRole('region',{name:'Build',exact:true});if(await mainBuild.getByRole('button',{name:/^Build/}).count())await mainBuild.getByRole('button',{name:/^Build/}).click();const prompt='Native synthetic verification draft';await page.getByRole('textbox',{name:'What should the nodes build?'}).fill(prompt);
 await page.getByRole('button',{name:'Map Only',exact:true}).click();const floating=page.locator('[data-window-app=neural-map]'),build=floating.getByRole('region',{name:'Build',exact:true});await expect(build.getByRole('textbox',{name:'What should the nodes build?'})).toHaveValue(prompt);
 await expect.poll(async()=>{const a=await floating.locator('.neural-map-drawing').boundingBox(),b=await build.boundingBox();return a.y+a.height<b.y&&a.height>=100;}).toBe(true);
 await capture('03-native-floating-build-synthetic');await inspect('floating-build');
 await build.getByRole('button',{name:'Model and reasoning picker'}).click();const picker=page.getByRole('dialog',{name:'Build model and reasoning'});await picker.getByRole('slider',{name:'Reasoning effort'}).press('End');await expect(picker.getByRole('slider')).toHaveAttribute('aria-valuetext','max');await capture('04-native-shared-picker-synthetic');await inspect('model-picker');if(await picker.isVisible())await picker.press('Escape');
 const menu=build.getByRole('combobox',{name:/Export/});await expect(menu).toBeVisible();await menu.selectOption('csv');
 await expect.poll(()=>desktop.evaluate(()=>globalThis.__uiDownloads.length)).toBe(1);const downloads=await desktop.evaluate(()=>globalThis.__uiDownloads);assert.equal(downloads[0].state,'completed');const csv=await fs.readFile(downloads[0].path,'utf8');assert.equal(csv.split('\r\n').filter(Boolean).length,96);assert.match(csv,/evidence_id/);assert.match(csv,/,record,r94,/);
 blocked=true;await menu.selectOption('csv');await expect(build.getByRole('alert')).toContainText('does not allow');assert.equal(await desktop.evaluate(()=>globalThis.__uiDownloads.length),1,'prohibited export writes no second file');
 assert.equal(modelCalls,0);assert.deepEqual(errors,[]);
 const display=await page.locator('[data-neural-stage] canvas').evaluate(canvas=>({width:canvas.width,height:canvas.height,css:canvas.getBoundingClientRect().toJSON(),ratio:devicePixelRatio}));
 const receipt={executable,profile,output,synthetic:true,realModelCalls:0,downloads,recordRows:95,prohibitedExportBlocked:true,display,captures,errors};await fs.writeFile(path.join(output,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
}finally{clearTimeout(deadline);await desktop?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
