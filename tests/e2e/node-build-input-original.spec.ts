import {test,expect,type Page} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import { openBuild } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

// F-165 (7 Dec 2026): a Build input is kept whole with the saved construct. The model reads a bounded excerpt of an
// attached file, and earlier only that excerpt was saved. Save now keeps the complete file (and a reference picture)
// in the originals store and attaches it to the construct record. Synthetic data only.
const rows=Array.from({length:400},(_,index)=>`Station ${index+1},${['North','South','East'][index%3]},${(10+index*.37).toFixed(2)},Synthetic reading for a check of the kept original`);
const csv=Buffer.from('station,zone,level,note\n'+rows.join('\n')+'\n');

/** A small synthetic PNG: a light square on a dark ground. */
function png(size=48){
 const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
 const crc=(buffer:Buffer)=>{let c=0xffffffff;for(const byte of buffer)c=crcTable[(c^byte)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
 const chunk=(type:string,data:Buffer)=>{const head=Buffer.from(type);const length=Buffer.alloc(4);length.writeUInt32BE(data.length);const sum=Buffer.alloc(4);sum.writeUInt32BE(crc(Buffer.concat([head,data])));return Buffer.concat([length,head,data,sum]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header[8]=8;header[9]=2;
 const raw=Buffer.alloc(size*(size*3+1));
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){const inside=x>12&&x<36&&y>12&&y<36,at=y*(size*3+1)+1+x*3;raw[at]=inside?220:20;raw[at+1]=inside?200:30;raw[at+2]=inside?120:40;}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const picture=png();
const spec={version:1,title:'Kept input block',summary:'A synthetic block for the kept-input check.',space:'object',basis:{kind:'illustration',note:'Synthetic fixture, not an observed structure.'},groups:[{id:'g',label:'Block',color:'#7baec8'}],parts:[{id:'block',label:'Block',group:'g',shape:'box',size:[2,1,1],at:[0,0,0],count:300,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'Built',description:'Synthetic geometry.',axes:[{label:'Illustrated distance'}],layout:'as-built'}]};

async function savedSource(request:Page['request'],title:string){
 const rowsFound=(await(await request.get('/api/world-memory/objects?collection=sources&query='+encodeURIComponent(title)+'&limit=30')).json()).objects.filter((row:any)=>row.metadata?.sourceApp==='node-scenes');
 expect(rowsFound.length).toBeGreaterThan(0);
 const row=rowsFound[0];
 return {row,source:await(await request.get(`/api/world-memory/records/${row.id}/source-data?${new URLSearchParams({sourceId:row.metadata.originSourceId,namespace:row.metadata.payloadNamespace})}`)).json()};
}

test('an attached table is kept whole with the saved construct, not only its excerpt',async({page,request},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1500,height:1000});let models=0,retained=0;
 await page.route('**/api/connectors/research/node-scene',route=>{models++;return route.abort();});
 page.on('request',item=>{if(item.method()==='POST'&&/\/api\/workspace\/originals(\?|$)/.test(item.url()))retained++;});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
 await build.locator('input[type="file"][aria-label="Attach a file"]').setInputFiles({name:'kept-harbor-readings.csv',mimeType:'text/csv',buffer:csv});
 await expect(build.getByText(/kept-harbor-readings\.csv also stays attached/)).toBeVisible();
 expect(retained,'attaching keeps nothing yet: Save is the operator\'s decision').toBe(0);
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
 await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30_000});
 const {source}=await savedSource(request,'kept-harbor-readings');
 const excerpt=source.content.attachmentExcerpt;
 expect(excerpt.text.length).toBeLessThan(csv.length);
 expect(excerpt.original.bytes).toBe(csv.length);
 expect(source.content.originalIds).toContain(excerpt.original.originalId);
 const whole=await request.get('/api/workspace/originals/'+excerpt.original.originalId+'/content');
 expect(Buffer.from(await whole.body()).equals(csv),'the complete file, not the excerpt').toBe(true);
 // A second save references the kept original again; nothing is uploaded twice.
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click({timeout:3000}).catch(()=>{});
 await page.waitForTimeout(1500);expect(retained).toBe(1);
 // The Library detail says the complete file is kept and offers it.
 await page.goto('/dashboard/files');await page.getByLabel('Search your library').fill('kept-harbor-readings');
 const library=page.getByTestId('canonical-library');await library.getByRole('button',{name:/Node construct.*kept-harbor-readings/}).click({timeout:20_000});
 const detail=library.getByRole('region',{name:'Saved construct'});
 await detail.getByText(/Attached file · kept-harbor-readings\.csv/).click();
 await expect(detail).toContainText('The complete file');
 const [download]=await Promise.all([page.waitForEvent('download'),detail.getByRole('link',{name:'Download original'}).click()]);
 expect(readFileSync((await download.path())!).equals(csv)).toBe(true);
 await page.screenshot({path:info.outputPath('synthetic-kept-attachment-detail.png')});
 expect(models).toBe(0);
});

test('a reference picture a build used is kept with the saved construct',async({page,request})=>{
 test.setTimeout(150_000);await page.setViewportSize({width:1500,height:1000});
 const app=express();app.use(express.json({limit:'20mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 const reply=JSON.stringify(spec);
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>true,release:()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),
  engine:()=>({id:'codex',run:async(input:{onText?(text:string):void})=>{input.onText?.(reply);return reply;}} as any)} as any);
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
  await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
  await build.locator('input[type="file"][aria-label="Attach a file"]').setInputFiles({name:'kept-block-picture.png',mimeType:'image/png',buffer:picture});
  await expect(build.getByText(/attached as a reference picture/)).toBeVisible();
  const field=build.getByLabel('What should the nodes build?');await field.fill('Kept input block from this picture');await field.press('Enter');
  await build.getByRole('button',{name:'Build scene'}).click();
  await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('nodes',{timeout:120_000});
  await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
  await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30_000});
  const {source}=await savedSource(request,'Kept input block');
  const kept=source.content.referencePicture;
  expect(kept.title).toBe('kept-block-picture.png');
  expect(source.content.originalIds).toContain(kept.originalId);
  const whole=await request.get('/api/workspace/originals/'+kept.originalId+'/content');
  expect(Buffer.from(await whole.body()).equals(picture),'the picture as given, not the downscaled copy the model saw').toBe(true);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
