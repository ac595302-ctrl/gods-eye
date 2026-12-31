import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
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
let desktop,release=()=>{},stage='starting',modelCalls=0;
const errors=[],captures=[];
const server=createServer((req,res)=>{res.setHeader('Content-Type','application/json');if(req.url==='/next'){release();res.end('{}');}else res.end(JSON.stringify({stage,profile,output}));}).listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const control=`http://127.0.0.1:${server.address().port}`;
const deadline=setTimeout(()=>{desktop?.process().kill('SIGKILL');console.error('Native UI deadline at '+stage);process.exit(1);},420000);deadline.unref();
const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP','SystemRoot','DISPLAY','XAUTHORITY'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
Object.assign(env,{GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_DESKTOP_PORT:'3468',GODS_EYE_DESKTOP_SKIP_SETUP:'1',GODS_EYE_CODEX_PATH:path.join(profile,'native-research-disabled')});
async function capture(name){const png=await desktop.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));await fs.writeFile(path.join(output,name+'.png'),Buffer.from(png,'base64'));captures.push(name+'.png');}
async function inspect(name){stage=name;await fs.writeFile(path.join(output,'status.json'),JSON.stringify({stage,control,profile,executable}));console.log(JSON.stringify({stage,control,profile,output}));if(process.env.GE_UI_REVIEW_PAUSE==='1')await new Promise(resolve=>release=resolve);}
try{
 desktop=await _electron.launch({executablePath:executable,args:[],env,timeout:45000});
 const page=await desktop.firstWindow();page.on('pageerror',error=>errors.push(error.message));
 await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setBounds({width:1440,height:1000}));
 await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',installed:true,authenticated:true,health:'healthy',models:[{id:'synthetic-ui-model',name:'Synthetic UI model',efforts:['low'],defaultEffort:'low'}]}]}}));
 await page.route('**/api/world-memory/handoff',r=>r.fulfill({json:{items:r.request().postDataJSON().records}}));
 await page.route('**/api/world-memory/graph-v2*',r=>r.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'native-followups',policyFingerprint:'investigative',seedNodes:Array.from({length:600},(_,i)=>({id:'r'+i,nodeKey:'object:r'+i,sourceId:'s'+i,kind:'entity',label:'Synthetic record '+i,weight:.5,metadata:{canonicalObjectId:'r'+i,objectType:i%3?'article':'person'}})),contextNodes:[],edges:[],counts:{returnedSeeds:600,returnedContext:0,returnedNodes:600,returnedEdges:0,totalMatchingSeeds:600,hasMore:false,supportingSources:600,seedClassificationExact:true},diagnostics:{integrity:'sparse'},quality:{connectivity:'sparse'}}}}));
 await page.route('**/api/connectors/research/node-scene',r=>{modelCalls++;return r.fulfill({json:{spec:{version:1,title:'Synthetic signet ring',summary:'Synthetic arrangement only.',space:'object',basis:{kind:'illustration',note:'Synthetic arrangement, not evidence.'},groups:[{id:'gold',label:'Gold',color:'#bba264',material:'metal'}],parts:[{id:'band',label:'Band',group:'gold',shape:'torus',size:[10,2,10],at:[0,0,0],count:1000,details:[]}],points:[],links:[],arrangements:[{id:'built',label:'As built',description:'Synthetic shape.',layout:'as-built',axes:[{label:'Presentation position'}]}]}}});});
 await expect(page.getByRole('button',{name:/INITIATE|NEW SESSION/})).toBeVisible({timeout:45000});await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).click();await page.keyboard.press('Enter');
 await page.getByRole('link',{name:'Neural Map',exact:true}).click();
 const build=page.getByRole('region',{name:'Build',exact:true});await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});
 const legend=await page.locator('.neural-type-legend').first().boundingBox(),empty=await page.getByText('Unified Memory is ready to load.',{exact:true}).boundingBox();assert(empty.y>=legend.y+legend.height-1);
 await capture('01-native-empty-clearance-synthetic');
 await page.getByRole('combobox',{name:'Neural Map node load limit'}).selectOption('1000');await page.getByTitle('Manually load the canonical Unified Memory graph using the current node limit').click();
 await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('600 nodes',{timeout:30000});
 const input=build.getByLabel('What should the nodes build?');await input.fill('Arrange these records into a signet ring');await input.press('Enter');
 const consent=build.getByRole('group',{name:'Build with a model'});await expect(consent).toContainText('600 loaded records');await expect(consent).toContainText('no record text or map picture');
 await capture('02-native-shape-consent-synthetic');await inspect('shape-consent');
 await consent.getByRole('button',{name:'Build scene',exact:true}).click();await expect(build).toContainText('Placed all 600 loaded records');
 await expect(page.locator('.neural-navigation-hint')).toBeVisible();const hint=await page.locator('.neural-navigation-hint').boundingBox(),provenance=await page.locator('.neural-build-provenance').boundingBox();assert(hint.x>=provenance.x+provenance.width,'navigation hint clears source disclosure');await capture('03-native-shape-result-synthetic');await inspect('shape-result');
 await page.getByRole('link',{name:'Notepad',exact:true}).click();await page.getByRole('link',{name:'Neural Map',exact:true}).click();await expect(build).toContainText('600 nodes',{timeout:30000});assert.equal(modelCalls,1);
 await build.getByRole('button',{name:'Clear construct',exact:true}).click();await page.getByRole('button',{name:'Clear graph',exact:true}).click();
 const splat=Buffer.alloc(96);for(let i=0;i<3;i++){splat.writeFloatLE(i,i*32);splat.writeFloatLE(.1,i*32+12);splat.fill(255,i*32+24,i*32+28);}
 await build.locator('input[type=file]').setInputFiles({name:'Native-synthetic-room.splat',mimeType:'application/octet-stream',buffer:splat});await expect(build.getByRole('status').filter({hasText:'retained capture'})).toBeVisible();
 await build.getByRole('button',{name:/Scene parts/}).click();const outliner=build.getByRole('region',{name:'Scene constructs and node editing'});await expect(outliner).toContainText('3 splats');await outliner.getByRole('combobox',{name:'Capture orientation'}).selectOption('z-up');
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
 if(process.env.GE_UI_LARGE_CAPTURE==='1'){
  await page.unrouteAll({behavior:'wait'}); // No CDP body interception on the streamed large-file path.
  page.on('request',r=>{if(r.url().includes('/originals'))console.log('ORIGINAL_REQUEST',r.method(),new URL(r.url()).pathname);});
  page.on('response',r=>{if(r.url().includes('/originals'))console.log('ORIGINAL_RESPONSE',r.status(),new URL(r.url()).pathname);});
  const api=async url=>page.evaluate(async url=>{const response=await fetch(url);if(!response.ok)throw Error('Fixture API '+response.status);return response.json();},url);
  const large=Buffer.alloc(40*1024*1024);splat.copy(large);
  await build.locator('input[type=file]').setInputFiles({name:'Native-large.splat',mimeType:'application/octet-stream',buffer:large});
  await expect(build.getByRole('status').filter({hasText:'2 retained captures'})).toBeVisible({timeout:90000});await expect(build).toContainText('Backup archives currently omit captures over 32 MiB');
  await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
  const rows=(await api('/api/world-memory/objects?collection=sources&query=Native-synthetic-room&limit=30')).objects.filter(row=>row.metadata?.sourceApp==='node-scenes');assert.equal(rows.length,1);
  const data=await api('/api/world-memory/records/'+rows[0].id+'/source-data?'+new URLSearchParams({sourceId:rows[0].metadata.originSourceId,namespace:rows[0].metadata.payloadNamespace}));
  const retained=data.content.composedScene.constructs.find(c=>c.capture?.name==='Native-large.splat').capture;assert.equal(retained.bytes,large.length);
  const hash=await page.evaluate(async url=>{const r=await fetch(url);if(!r.ok)throw Error('Original '+r.status);return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('');},'/api/workspace/originals/'+retained.originalId+'/content');assert.equal(hash,createHash('sha256').update(large).digest('hex'),'native large-file original is byte-identical');
  await fs.writeFile(path.join(output,'large-capture-receipt.json'),JSON.stringify({synthetic:true,bytes:large.length,splatCount:retained.splatCount,exactRoundTrip:true,archiveOmissionVisible:true})+'\n');
 }
 await page.reload();await expect(build.getByRole('status').filter({hasText:'retained capture'})).toBeVisible({timeout:30000});await build.getByRole('button',{name:/Scene parts/}).click();await expect(outliner.getByRole('combobox',{name:'Capture orientation'})).toHaveValue(process.env.GE_UI_LARGE_CAPTURE==='1'?'y-up':'z-up');
 await capture('04-native-retained-capture-synthetic');await inspect('capture-reopened');
 await page.route('**/api/connectors/research/reader-analysis/status',r=>r.fulfill({json:{settings:{enabled:false,model:'gpt-6-luna',effort:'low',dailyArticles:100,dailyCalls:13,batchSize:8,windowCalls:6},state:'paused',today:{calls:2,articles:16,inputCharacters:0,outputCharacters:0,elapsedMs:0},counts:{completed:8,queued:7,failed:2},recent:[]}}));
 await page.getByRole('link',{name:'Global Feed',exact:true}).click();await page.getByRole('button',{name:'More for Global Feed',exact:true}).click();await page.getByRole('menuitem',{name:'Global Feed settings',exact:true}).click();const panel=page.getByRole('region',{name:'Automatic news analysis'});await expect(panel.getByRole('switch')).toHaveAttribute('aria-checked','false');await expect(panel).toContainText('Saved results stay available');await expect(panel).toContainText('Attempted today');
 await capture('05-native-news-analysis-synthetic');await inspect('news-analysis');
 assert.equal(modelCalls,1);assert.deepEqual(errors,[]);const receipt={executable,profile,output,synthetic:true,realModelCalls:0,fixtureModelCalls:modelCalls,captures,errors};await fs.writeFile(path.join(output,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
}finally{clearTimeout(deadline);await desktop?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
