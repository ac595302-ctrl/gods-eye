import {test,expect,type Page} from '@playwright/test';
import { openLiveFeed } from './liveFeed';

// Owner, 24 Nov: "the light outlooks don't feed into the proper predictions". A Coverage Lens story's light
// outlook item opens Predictions with the story beside the form, the most-reported person proposed as the
// subject, the question and how it settles filled in, and Check evidence ready. Synthetic browser fixture:
// the server-side story read is covered by tests/predictionStoryContext.test.ts on the real Memory owners.
const words=['Port agreement signed after negotiations','Port agreement vote set for December','Port agreement opponents plan appeal'];
const publishers=['Synthetic Coast Desk','Synthetic World Desk','Synthetic Public Desk'];
const articles=Array.from({length:3},(_,index)=>({id:'outlook-'+index,title:words[index],source:publishers[index],publisherDisplayName:publishers[index],publisherResolution:'item-source',sourceId:'fixture-'+index,
 link:`https://${['reuters.com','bbc.com','npr.org'][index]}/record/${index}`,pubDate:`2026-11-2${index}T06:00:00Z`,contentSnippet:'Synthetic qualification reporting, not a live news claim.',category:'WORLD',language:'en',biasRating:['lean-left','center','lean-right'][index],factualityRating:'high'}));
const analysis={sourceMix:{left:1,center:1,right:1,unknown:0},factualityMix:{high:3},clusters:[{id:'fixture-story',leadTitle:'Port agreement signed after negotiations',summary:'Synthetic story.',articleIds:articles.map(item=>item.id),sourceCount:3,coverage:{left:1,center:1,right:1,unknown:0},blindSpot:'none',sourceDiversity:3,framing:{left:'',center:'',right:''},ownership:[]}],blindSpots:[],ownershipInsights:[],generatedAt:'2026-11-22T06:00:00Z'};
const by='2027-01-15';
const outlook={key:'fixture-outlook',storyTitle:'Port agreement signed after negotiations',articles:articles.map((item,index)=>({id:`A${index+1}`,link:item.link,title:item.title,publisher:item.source,publishedAt:item.pubDate})),
 outlook:[{development:'The port agreement is ratified by the regional council',likelihood:'likely',by,why:'A council vote is scheduled for December [A2].',citations:['A2'],watch:'The council agenda'}],model:'fixture-model',createdAt:'2026-11-22T08:00:00Z',usedArticles:3,suppliedArticles:3};
const person={id:'person-fixture',label:'Maria Lopez',kind:'entity',subtype:'person',type:'person',description:'Regional council chair',articles:['A1','A2']};
const organisation={id:'org-fixture',label:'Regional Port Council',kind:'entity',subtype:'organization',type:'organization',description:'',articles:['A2']};

async function fixture(page:Page){
 const storyBodies:any[]=[],runs:any[]=[],seenVideos:string[]=[];
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(!url.pathname.startsWith('/api/'))return route.fallback();
  let json:unknown={items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[]};
  if(url.pathname==='/api/news/feed')json={articles,analysis,pagination:{hasMore:false,imagesEnriched:true,page:0}};
  if(url.pathname==='/api/connectors/research/engines')json={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Synthetic qualification model',efforts:['low','high']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
  if(url.pathname==='/api/predictions/light-outlook/lookup')json={outlook};
  if(url.pathname==='/api/global-feed/videos/seen'){seenVideos.push(...route.request().postDataJSON().ids);json={accepted:1};}
  if(url.pathname==='/api/global-feed/videos/story')json={searched:false,keyConfigured:false,channelsRead:42,quota:{used:0,budget:2000},videos:[{schema:'gods-eye.video.v1',key:'video:youtube:portvideo01',platform:'youtube',platformId:'portvideo01',url:'https://www.youtube.com/watch?v=portvideo01',
   title:'Port agreement signed: what changes for shipping',description:'',hashtags:[],channel:{id:'UCcoastdesk00000000000001',name:'Synthetic Coast Desk',url:''},publishedAt:'2026-11-21T09:00:00Z',live:'none',categories:['WORLD'],source:'test',licence:'platform-terms',
   match:{samePublisher:'Synthetic Coast Desk',shared:['port','agreement','signed']}}]};
  if(url.pathname==='/api/predictions/story-context'){storyBodies.push(route.request().postDataJSON());
   json={key:'fixture-outlook',storyTitle:outlook.storyTitle,unlinkedArticles:1,outlook,subjects:[person,organisation],
    articles:[...articles].reverse().map((item,index)=>({id:`A${index+1}`,link:item.link,title:item.title,publisher:item.source,publishedAt:item.pubDate,articleId:'article-'+index,revisionId:'revision-'+index}))};}
  if(url.pathname==='/api/predictions')json={predictions:[]};
  if(url.pathname==='/api/predictions/runs/active')json={job:null};
  if(url.pathname==='/api/predictions/attention')json={checkedAt:'2026-11-22T08:00:00Z',watched:0,items:[]};
  if(url.pathname==='/api/predictions/track-record')json={predictions:0,resolved:0,correct:0,bands:{},brier:{n:0,mean:null,baseline:null},calibration:[],sufficient:false,minimumSample:30};
  if(url.pathname==='/api/predictions/run'){runs.push(route.request().postDataJSON());json={status:'dry_run',packId:'pack-fixture',modelCalls:0,comparables:[],plan:['Subject: Maria Lopez (person)','Evidence pack: 2 members known now, 0 excluded','The model predicts, a critic objects, and the model revises once']};}
  return route.fulfill({json});
 });
 await openLiveFeed(page);
 await expect(page.locator('.global-article-card').first()).toBeVisible();
 return {storyBodies,runs,seenVideos};
}

test('A light outlook item opens a full prediction already filled from its story',async({page},info)=>{
 test.setTimeout(120000);await page.setViewportSize({width:1600,height:1000});
 const seen=await fixture(page);
 await page.getByRole('button',{name:'Coverage Lens',exact:true}).click();
 await page.getByRole('navigation',{name:'Coverage stories'}).getByRole('button').first().click();
 // The story's newsroom: its videos, the story's own publisher first, playable here; a played video is reported for Memory.
 const newsroom=page.getByRole('region',{name:'Videos on this story'});
 await expect(newsroom.getByRole('heading',{name:'From this story’s publishers'})).toBeVisible();await expect(newsroom.locator('.story-videos-list').first()).toContainText('Port agreement signed: what changes for shipping');
 await newsroom.getByRole('button',{name:/Port agreement signed: what changes for shipping/}).click();
 await expect(newsroom.getByRole('button',{name:'Close the player'})).toBeVisible();
 await expect.poll(()=>seen.seenVideos).toContain('video:youtube:portvideo01');
 await page.screenshot({path:info.outputPath('synthetic-coverage-newsroom.png')});
 await newsroom.getByRole('button',{name:'Close the player'}).click();
 const lens=page.getByRole('region',{name:'Light outlook'});
 await expect(lens).toContainText('The port agreement is ratified by the regional council');
 await lens.getByRole('button',{name:'Full prediction'}).first().click();

 const story=page.getByRole('region',{name:'From the story'});
 await expect(story).toBeVisible({timeout:30000});
 await expect(story).toContainText('Port agreement signed after negotiations');
 await expect(story).toContainText('Likely');
 await expect(story).toContainText('3 articles in the story');
 expect(seen.storyBodies[0].articles.map((item:any)=>item.link).sort()).toEqual(articles.map(item=>item.link).sort());

 // The most-reported person is proposed, with how much of the story their evidence covers.
 await page.getByRole('button',{name:'About Maria Lopez'}).click();
 const chip=page.locator('.predictions-subject-chip').first();
 await expect(chip).toContainText('Maria Lopez');
 await expect(chip).toContainText('in 2 of 3 story articles');
 await expect(page.getByRole('button',{name:/Regional Port Council/})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('textbox',{name:'Question'})).toHaveValue('Will this happen by Jan 15, 2027: The port agreement is ratified by the regional council?');
 await expect(page.getByLabel('Outcome 1 is settled when')).toHaveValue(/ratified by the regional council, confirmed by a published report/);
 await expect(page.getByLabel('Outcome 2 is settled when')).toHaveValue(/^Not confirmed by the end of the settle date/);
 await page.getByRole('button',{name:'Settles by Jan 15, 2027'}).click();
 await expect(page.locator('input[data-date-field]').first()).toHaveValue(by);
 await page.keyboard.press('Escape');
 await page.screenshot({path:info.outputPath('synthetic-outlook-to-prediction.png')});
 // At the desktop app's usual window size each settling source reads in full (owner, 25 Nov 2026: it was cut off).
 await page.setViewportSize({width:1402,height:840});
 for(const index of [1,2]){const source=page.getByLabel(`Outcome ${index} settling source`);await source.fill('official statement or news');
  expect(await source.evaluate(element=>(element as HTMLInputElement).scrollWidth<=(element as HTMLInputElement).clientWidth),`outcome ${index} source fits`).toBe(true);}
 await page.setViewportSize({width:1600,height:1000});

 // Check evidence is a dry run with that subject and those settle conditions (no model call).
 await page.getByRole('button',{name:'Check evidence'}).click();
 await expect(page.getByText('Ready to run')).toBeVisible();
 expect(seen.runs[0].dryRun).toBe(true);
 expect(seen.runs[0].question.subjectId).toBe(person.id);
 expect(seen.runs[0].question.outcomes.map((item:any)=>item.id)).toEqual(['yes','no']);

 // A second story subject is added as another subject, not a replacement.
 await page.getByRole('button',{name:'About Maria Lopez'}).click();
 await page.getByRole('button',{name:/Regional Port Council/}).click();
 await expect(page.locator('.predictions-subject-chip')).toHaveCount(2);
 await expect(page.locator('.predictions-subject-chip').nth(1)).toContainText('in 1 of 3 story articles');
 await page.screenshot({path:info.outputPath('synthetic-outlook-to-prediction-two-subjects.png')});

});
