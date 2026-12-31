import {test,expect,type Page} from '@playwright/test';
import { expectView, toggleView } from './helpers/neuralMapBar';

// F-160 (7 Dec 2026): a Unified Memory Build that lays records out in its own units (a 120-unit story row) drew its links
// but dots too small to see, and no names. The model reply is synthetic and served here; no model runs.
const ids=['synthetic-record-a','synthetic-record-b','synthetic-record-c'];
const spec={version:1,title:'Synthetic strike story',summary:'Three synthetic articles between a port and a union.',space:'abstract',
 basis:{kind:'illustration',note:'Synthetic test layout.'},
 groups:[{id:'article',label:'Articles',color:'#7aa7d8'},{id:'place',label:'Place',color:'#d8a24a'},{id:'org',label:'Organisation',color:'#a98bd8'}],
 points:[
  {id:'a1',label:'Synthetic dockworkers begin a two-day strike',group:'article',at:[-60,0,0],details:[],evidenceId:ids[0]},
  {id:'a2',label:'Synthetic talks stall on the second day',group:'article',at:[0,0,0],details:[],evidenceId:ids[1]},
  {id:'a3',label:'Synthetic shipping lines reroute',group:'article',at:[60,0,0],details:[],evidenceId:ids[2]},
  {id:'port',label:'Synthetic port',group:'place',at:[0,35,0],details:[]},
  {id:'union',label:'Synthetic union',group:'org',at:[0,-35,0],details:[]}],
 links:[['a1','port'],['a2','port'],['a3','port'],['a1','union'],['a2','union'],['a3','union']],
 arrangements:[{id:'story',label:'Reading order',description:'Articles left to right; the port above and the union below.',axes:[{label:'Reading order'}],layout:'as-built'}]};

/** Pixels of the middle article's light-blue dot in the middle of the view (its links are dimmer and warmer or violet). */
async function brightDotPixels(page:Page){
 const stage=(await page.locator('[data-neural-stage]').boundingBox())!;
 const shot=await page.screenshot({clip:{x:stage.x+stage.width*.45,y:stage.y+stage.height*.3,width:stage.width*.1,height:stage.height*.4}});
 return page.evaluate(async bytes=>{
  const image=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'})),canvas=new OffscreenCanvas(image.width,image.height),ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0);
  const {data}=ctx.getImageData(0,0,image.width,image.height);let bright=0;
  for(let i=0;i<data.length;i+=4)if(data[i+1]>130&&data[i+2]>170)bright++;
  return bright;
 },[...shot]);
}

test('a Memory Build in its own units draws visible dots, names them and fits the view after Build collapses',async({page})=>{
 test.setTimeout(90000);let calls=0;
 await page.route('**/api/connectors/research/node-scene',route=>{calls++;return route.fulfill({json:{spec,memoryRecordIds:ids,evidence:ids.map(id=>({id,title:id})),execution:{route:'codex:fixture',effort:'low',runs:1}}});});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true});
 await build.getByLabel('What should the nodes build?').fill('Arrange the synthetic strike coverage as a story with each article title');
 const memory=build.getByRole('checkbox',{name:'Use Unified Memory'});if(await memory.isEnabled()&&!(await memory.isChecked()))await memory.check();
 // Labels start on; this check needs them off to see Build turn them on.
 await toggleView(page,'Labels');await expectView(page,'Labels',false);
 await build.getByRole('button',{name:'Build',exact:true}).click();await build.getByRole('button',{name:'Build scene',exact:true}).click();
 await expect(page.getByTestId('node-count')).toContainText('5 nodes',{timeout:30000});expect(calls).toBe(1);
 // A construct made only of named nodes is read by its names: Labels turns on once, and every name is shown whole.
 await expectView(page,'Labels',true);
 const names=page.getByRole('list',{name:'Names in this construct'}).getByRole('listitem');
 await expect(names).toHaveCount(5);
 for(const point of spec.points)await expect(names.filter({hasText:point.label})).toBeVisible();
 await build.getByRole('button',{name:'Collapse Build'}).click();await page.waitForTimeout(1200);
 // After Build collapses, the untouched view is framed again: every name and dot stays inside the stage.
 const stage=(await page.locator('[data-neural-stage]').boundingBox())!;
 for(const point of spec.points){const box=(await names.filter({hasText:point.label}).boundingBox())!;
  expect(box.x,point.label).toBeGreaterThanOrEqual(stage.x);expect(box.x+box.width,point.label).toBeLessThanOrEqual(stage.x+stage.width);}
 // The record ids are not shown as text: a picked record offers its full record instead.
 await expect(page.getByText(ids[0],{exact:true})).toHaveCount(0);
 // With names off, the dots themselves are still drawn bright enough to see.
 await toggleView(page,'Labels');await expect(names).toHaveCount(0);await page.waitForTimeout(400);
 expect(await brightDotPixels(page),'the middle article dot is drawn').toBeGreaterThan(40);
});
