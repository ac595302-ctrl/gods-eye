import {expect,test} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';

// The contact check through the real Build panel (mocked model transport, no paid run): a lid written 3 cm above its
// box is named as floating, Refine sends the measured piece to the model, and the attached reply clears the note.
const spec=(lidY:number)=>({version:1,title:'Storage box',summary:'A box with a lid.',space:'object',units:'cm',basis:{kind:'illustration',note:'Synthetic test geometry.'},
 groups:[{id:'wood',label:'Wood',color:'#b08a5a'}],points:[],links:[],
 parts:[{id:'body',label:'Body',group:'wood',shape:'box',size:[10,10,10],at:[0,5,0],count:3000,details:[]},{id:'lid',label:'Lid',group:'wood',shape:'box',size:[10,1,10],at:[0,lidY,0],count:2000,details:[]}],
 arrangements:[{id:'built',label:'Built',description:'As built, in centimetres.',axes:[{label:'Centimetres'}],layout:'as-built'}]});

test('Build names a floating piece and Refine sends it to the model',async({page})=>{
 test.setTimeout(90000);await page.setViewportSize({width:1500,height:950});
 const sent:any[]=[];
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
 await page.route('**/api/connectors/research/node-scene',route=>{const body=route.request().postDataJSON();sent.push(body);
  return route.fulfill({json:{spec:spec(sent.length===1?13.5:10.4),execution:{route:'codex:fixture',effort:'low',runs:1,createdAt:'2026-12-05T00:00:00Z'}}});});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true}),composer=build.getByLabel('What should the nodes build?');
 await expect(composer).toBeVisible({timeout:30000});await openBuild(page);
 await composer.fill('A storage box with a lid');await composer.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();
 await expect(page.getByTestId('node-engine')).toContainText('5,000 nodes',{timeout:30000});
 const note=build.getByText(/^Contact check:/);
 await expect(note).toHaveText(/^Contact check: 1 piece touches no other part and stands above the construct's base: Lid, about 3(\.\d)? cm from Body\. Refine to attach it, or keep it if meant to float\.$/);
 expect(sent[0].contactCheck,'a new build has no previous scene to measure').toBeUndefined();
 await build.screenshot({path:`${process.env.HOME}/Developer/ge-e2e/shots/contact/build-floating-lid-TEST-COPY.png`});

 // Refine: the previous scene and its measured floating piece go to the model together.
 await build.getByRole('button',{name:'Refine',exact:true}).click();
 await composer.fill('Attach the lid');await composer.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();
 await expect.poll(()=>sent.length).toBe(2);
 expect(sent[1].previousScene.parts.find((part:any)=>part.id==='lid').at).toEqual([0,13.5,0]);
 expect(sent[1].contactCheck.units).toBe('cm');
 expect(sent[1].contactCheck.floating.map((piece:any)=>[piece.parts.map((part:any)=>part.id),piece.nearest.id])).toEqual([[['lid'],'body']]);
 expect(sent[1].contactCheck.floating[0].gap).toBeGreaterThan(2.6);expect(sent[1].contactCheck.floating[0].gap).toBeLessThan(3.4);
 // The reply seats the lid on the body (10 percent overlap): measured again, nothing floats.
 await expect(build.getByText(/This refinement kept 1 of 2 parts exactly; (moved|changed) 1\./)).toBeVisible({timeout:30000});
 await expect(build.getByText(/^Contact check:/)).toHaveCount(0);
 await build.screenshot({path:`${process.env.HOME}/Developer/ge-e2e/shots/contact/build-lid-attached-TEST-COPY.png`});
 expect(sent).toHaveLength(2);
});
