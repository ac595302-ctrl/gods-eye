import {readFileSync} from 'node:fs';
import {expect,test,type Page} from '@playwright/test';
import {steadyPicture} from './steadyPicture';
import type {ReviewBoard,ReviewDecision,ReviewSource} from '../../src/shared/reviewDecisions';

// Pictures of Memory Review (SYNTHETIC FIXTURES, no Memory is read): one question of each kind, the last question
// answered, nothing to review, in both looks at 1440 x 900 and 1111 x 722, and joins at three times their size.
test.use({serviceWorkers:'block',viewport:{width:1440,height:900},deviceScaleFactor:3});
const PHOTOS=['tests/fixtures/public-media/webb-first-deep-field.jpg','public/art/delta.avif','public/art/city.avif','public/art/water.avif','public/art/wing.avif','public/art/receiver.avif'];
const photo=(index:number)=>`https://example.com/photo-${index}.jpg`,ago=(hours:number)=>new Date(Date.now()-hours*3_600_000).toISOString();
const article=(title:string,publisher:string,hours:number,index?:number):ReviewSource=>({title,publisher,publishedAt:ago(hours),url:'https://example.com/'+title.replace(/\W+/g,'-'),...(index===undefined?{}:{imageUrl:photo(index)})});
const statements=(key:string,source:ReviewSource,rows:Array<[text:string,quote:string,note?:string]>):ReviewDecision=>({key,kind:'statements',source,items:rows.map(([text,quote,note],index)=>({ref:`record:${key}-${index}`,objectId:`${key}-${index}`,text,quotes:[quote],note}))});
const KINDS:Record<string,ReviewDecision>={
 statements:statements('sky',article('Telescope finds a galaxy older than any seen before','Northern Observer',3,0),[
  ['The galaxy formed 290 million years after the start of the universe','The light left the galaxy only 290 million years after the start of the universe, the team said.'],
  ['The telescope looked at it for 65 hours','Mira needed 65 hours of observing time for the image.'],
  ['A second team will check the distance in March','A second team has asked for time in March to check the distance.','The article expects this; it has not happened.'],
  ['The galaxy is brighter than the models allow','It shines far brighter than the usual models allow for that age.']]),
 one:statements('delta',article('River delta gains land for the first time in ninety years','Delta Wire',7,1),[['The delta grew by eleven square kilometres in 2026','Satellite pictures show that the delta grew by eleven square kilometres in 2026.']]),
 pair:{key:'pair',kind:'pair',items:[{ref:'pair:a:b',text:'Elena Marsh and E. Marsh'}],reasons:['Three articles use both names','Both lead the same observatory'],sides:[
  {objectId:'a',label:'Elena Marsh',type:'person',summary:'Astronomer. Leads the survey team of the Mira telescope.',links:14,sources:[article('Telescope finds a galaxy older than any seen before','Northern Observer',3,0),article('Survey team wins four more years of telescope time','Harbour Gazette',52)]},
  {objectId:'b',label:'E. Marsh',type:'person',summary:'Named as the head of the survey in two reports.',links:3,sources:[article('What the oldest galaxy tells us about the first stars','City Paper',20,4)]}]},
 companies:{key:'companies',kind:'companies',items:[['Northgate Terminals','NGT','northgate.example'],['Mira Optics','MIRO','mira-optics.example'],['Delta Grain','DLGR','deltagrain.example'],['Harbour Freight Lines','HFL','hfl.example'],['Coastline Power','CLPW','coastline.example'],['Union Rail Works','URW','unionrail.example']].map(([text,note,url])=>({ref:'record:'+note,objectId:note,text,note,url:'https://'+url}))},
 links:{key:'links',kind:'links',about:'Elena Marsh',items:[['Elena Marsh works for the Mira Observatory','“Marsh, who runs the observatory’s survey” was read in one article.'],['Elena Marsh studied with Jonas Pell','Both names stand in one report about the class of 2009.']].map(([text,note],index)=>({ref:'link:'+index,text,note}))},
 cleared:{key:'cleared',kind:'impossible-links',items:['Mira Observatory, link to a record that was removed','Delta Grain, link to itself'].map((text,index)=>({ref:'link:gone-'+index,text}))},
 articles:{key:'articles',kind:'articles',about:'Coast Wire',items:[['Night trains return to the coast line after two years',2],['Storm shelters open along the northern shore',3],['A new wing for the city library opens in spring',4],['Island radio station goes back on air',5]].map(([text,index],at)=>({ref:'article:'+at,text:String(text),imageUrl:photo(Number(index)),url:'https://example.com/coast-'+at,publishedAt:ago(4+at*3),quotes:[String(text)+'.']}))},
 failed:{key:'failed',kind:'failed',about:'The disk was full when they were written.',items:[{ref:'article:failed',text:'Port workers accept the new timetable',note:'Harbour Gazette',publishedAt:ago(30),url:'https://example.com/port',imageUrl:photo(1)}]},
};
async function open(page:Page,decisions:ReviewDecision[]){
 await page.addInitScript(()=>localStorage.setItem('gods-eye:canonical-news:auto-project:v1','0'));
 await page.route(/^https:\/\/example\.com\/photo-(\d)\.jpg/,route=>{const file=PHOTOS[Number(route.request().url().match(/photo-(\d)/)![1])];return route.fulfill({body:readFileSync(file),contentType:file.endsWith('jpg')?'image/jpeg':'image/avif'});});
 await page.route('**/api/news/feed**',route=>route.fulfill({json:{articles:[],pagination:{page:0,hasMore:false,imagesEnriched:true}}}));
 await page.route('**/api/connectors/research/image**',route=>route.fulfill({status:404,body:''}));
 const kept=['Night trains return to the coast line after two years','Storm shelters open along the northern shore','A new wing for the city library opens in spring','Island radio station goes back on air','River delta gains land for the first time in ninety years','Telescope finds a galaxy older than any seen before'];
 await page.route('**/api/news/canonical/projections?**',route=>route.fulfill({json:{projections:kept.map((title,index)=>({projection:{id:'kept-'+index,revisionId:'r'+index,status:'projected',reviewStatus:'approved'},articleId:'a'+index,normalizedUrl:'https://example.com/kept-'+index,publisherDisplayName:['Coast Wire','Harbour Gazette','City Paper','Northern Observer'][index%4],revision:{id:'r'+index,title,publisher:'Coast Wire',imageUrl:photo([2,3,4,5,1,0][index]),publishedAt:ago(2+index*3),metadata:{}}})),total:6,visible:6,hasNext:false,nextCursor:null,sort:'newest'}}));
 let waiting=decisions;
 await page.route('**/api/world-memory/review**',route=>{
  const request=route.request(),body=request.method()==='POST'?request.postDataJSON():null;
  if(body?.answers){const refs=new Set(body.answers.map((row:any)=>row.ref));waiting=waiting.filter(entry=>!entry.items.some(item=>refs.has(item.ref)));return route.fulfill({json:{outcomes:body.answers.map((row:any)=>({ref:row.ref,ok:true,receipt:{ref:row.ref,answer:row.answer}}))}});}
  const board:ReviewBoard={decisions:waiting,records:0,behind:{statements:0,articles:0},later:0,checkedAt:ago(0)};return route.fulfill({json:board});
 });
 await page.goto('/dashboard/global-feed');
 const region=page.getByRole('region',{name:'Decisions'});
 await page.getByRole('navigation',{name:'Global Feed sections'}).getByRole('button',{name:'Memory Review',exact:true}).click({timeout:40_000});
 await expect(region).toBeVisible({timeout:20_000});
 return region;
}
const look=async(page:Page,dark:boolean)=>{await page.evaluate(on=>document.documentElement.classList.toggle('theme-dark',on),dark);await page.mouse.move(2,2);await page.waitForTimeout(350);};

test('pictures: a question of each kind, and the joins',async({page},info)=>{
 test.setTimeout(240_000);
 const review=await open(page,Object.values(KINDS)),next=review.getByRole('group',{name:'All decisions'}).getByRole('button');
 const shot=(name:string)=>steadyPicture(page,{path:info.outputPath(name+'.png'),scale:'css'});
 await expect(next).toHaveCount(8);
 for(const [size,width,height] of [['1440',1440,900],['1111',1111,722]] as const){
  await page.setViewportSize({width,height});
  for(const [index,kind] of Object.keys(KINDS).entries()){
   await next.nth(index).click();
   await expect.poll(()=>review.locator(':is(.rv-photo,.rv-thumb,.rv-side-photo)>img').evaluateAll(nodes=>nodes.every(node=>(node as HTMLImageElement).complete))).toBe(true);
   // Nothing is cut, and the answers are always reachable without a scroll.
   await expect(review.getByRole('button',{name:'Later'})).toBeInViewport({ratio:1});
   const rows=await review.locator('.rv-answers > button').evaluateAll(nodes=>new Set(nodes.map(node=>Math.round(node.getBoundingClientRect().top))).size);
   expect(rows,`${kind} at ${size}: the answers stand on one line`).toBe(1);
   await expect(next.nth(index)).toBeInViewport({ratio:1});
   // A run gives back at most 40 pictures: the small window shows the three layouts, the large one everything.
   const looks=size==='1440'||kind==='statements'?[false,true]:kind==='pair'||kind==='articles'?[false]:[];
   for(const dark of looks){await look(page,dark);await shot(`review-${size}-${kind}-${dark?'dark':'blue'}`);}
  }
 }
 // Joins at three times their size: 300 x 200 css pixels each.
 await page.setViewportSize({width:1440,height:900});await next.first().click();
 const stage=(await review.locator('.rv-stage').boundingBox())!,ask=(await review.locator('.rv-ask').boundingBox())!,picture=(await review.locator('.rv-photo').boundingBox())!,strip=(await review.locator('.rv-next button').first().boundingBox())!;
 for(const dark of [false,true]){
  await look(page,dark);
  for(const [name,x,y] of [['corner-top-left',stage.x-20,stage.y-60],['photo-foot',ask.x-150,picture.y+picture.height-100],['corner-bottom-left',stage.x-20,stage.y+stage.height-120],['corner-bottom-right',stage.x+stage.width-270,stage.y+stage.height-160],['answers',ask.x+10,stage.y+stage.height-190],['strip',strip.x-40,strip.y-50]] as const)
   await steadyPicture(page,{path:info.outputPath(`join-${name}-${dark?'dark':'blue'}.png`),clip:{x,y,width:300,height:200},scale:'device'});
 }
});

test('pictures: the last question answered, and nothing to review',async({page},info)=>{
 test.setTimeout(150_000);
 const review=await open(page,[KINDS.one]);
 await review.getByRole('button',{name:'Yes, keep it'}).click();
 await expect(review.getByRole('heading',{name:'All done'})).toBeVisible();
 await expect(review.getByRole('region',{name:'New in Memory'}).getByRole('listitem')).toHaveCount(6);
 for(const [size,width,height] of [['1440',1440,900],['1111',1111,722]] as const){await page.setViewportSize({width,height});
  for(const dark of [false,true]){await look(page,dark);await steadyPicture(page,{path:info.outputPath(`review-${size}-done-${dark?'dark':'blue'}.png`),scale:'css'});}}
 await page.reload();
 await page.getByRole('navigation',{name:'Global Feed sections'}).getByRole('button',{name:'Memory Review',exact:true}).click({timeout:40_000});
 await expect(review.getByRole('heading',{name:'Nothing waits for you'})).toBeVisible({timeout:20_000});
 await page.setViewportSize({width:1440,height:900});
 for(const dark of [false,true]){await look(page,dark);await steadyPicture(page,{path:info.outputPath(`review-1440-empty-${dark?'dark':'blue'}.png`),scale:'css'});}
});
