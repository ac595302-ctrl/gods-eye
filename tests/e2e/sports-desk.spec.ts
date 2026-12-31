import {expect,test,type Page} from '@playwright/test';

/** Sports Desk review fixes and its Unified Memory links (owner, 28 Nov 2026: "click on every view and see if it's up to
 * standards ... link to and from unified memory e2e every feature inside of it"). Mocked provider answers, made-up
 * teams; nothing leaves the page. A league says "Loading" until it answers; cards say "Details"; a final game shows its
 * scoring, not a 100/0 bar; league news names the teams it mentions; the roster says when it comes from the box score;
 * team tiles are readable; an athlete keeps a listed salary; Escape closes the top dialog; each dialog opens its own
 * Unified Memory record. */
const shots=process.env.SPORTS_SHOTS||'test-results/sports-desk';
const logo=(id:string)=>`/fixture-logo/${id}.svg`;
const team=(id:string,name:string,score:string,record:string)=>({id,name,score,record,badge:logo(id),memoryObjectId:`wmobj_team${id}`});
const finalGame={id:'401',name:'Fixture Packers at Fixture Rams',status:'Final',statusDetail:'Final',venue:'Fixture Stadium',league:'NFL',memoryObjectId:'wmobj_match401',home:team('14','Fixture Rams','26','7-4'),away:team('9','Fixture Packers','13','6-5')};
const standings=[{id:'14',rank:1,team:{name:'Fixture Rams',abbreviation:'FXR',logo:logo('14')},record:'7-4',pct:.636,group:'Fixture Conference'},{id:'9',rank:2,team:{name:'Fixture Packers',abbreviation:'FXP',logo:logo('9')},record:'6-5',pct:.545,group:'Fixture Conference'}];
const bundle=(matches:unknown[])=>({league:{id:'NFL',label:'NFL',endpoint:'football/nfl'},feed:{news:[],headlines:[],videos:[]},matches,standings,diagnostics:{generatedAt:'2026-11-28T00:00:00Z',source:'espn',newsCount:0,matchCount:matches.length,standingCount:0,errors:[]}});

async function serve(page:Page,opened:string[]){
 let releaseNfl:()=>void=()=>undefined;const nflHeld=new Promise<void>(resolve=>{releaseNfl=resolve;});
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(!['127.0.0.1','localhost'].includes(url.hostname))return route.abort();
  const mark=/^\/fixture-logo\/(\d+)\.svg$/.exec(p);
  if(mark)return route.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="${mark[1]==='14'?'#2b4f8a':'#2f5d3a'}"/><text x="32" y="38" font-size="14" text-anchor="middle" fill="#e7eef5" font-family="sans-serif">FX</text></svg>`});
  if(p==='/api/sports/scoreboard/HOME')return route.fulfill({json:{league:{id:'HOME',endpoint:'all'},matches:[finalGame]}});
  if(p==='/api/sports/scoreboard/NFL'){await nflHeld;return route.fulfill({json:{league:{id:'NFL',endpoint:'football/nfl'},matches:[finalGame]}});}
  if(p.startsWith('/api/sports/scoreboard/'))return route.fulfill({json:{matches:[]}});
  if(p.startsWith('/api/sports/news/'))return route.fulfill({json:{feed:{news:[],headlines:[],videos:[]}}});
  if(p.startsWith('/api/sports/standings/'))return route.fulfill({json:{standings:p.endsWith('/NFL')?standings:[]}});
  if(p==='/api/sports/summary/NFL/401')return route.fulfill({json:{match:finalGame,probabilityModel:{source:'score-final',home:100,away:0,detail:'Final score outcome.'},probability:100,
   scoringEvents:[{id:'s1',sport:'football',type:'Field Goal',label:'Field Goal',teamId:'14',teamName:'Fixture Rams',period:'1',clock:'9:55',score:'0-3',text:'Fixture Kicker 43 Yd Field Goal'}],
   leaders:[],injuries:[],odds:[],broadcasts:[],plays:[],stats:[],gameInfo:{},rosters:{home:[{id:'77',name:'Fixture Quarterback',jersey:'9',position:'QB'}],away:[{id:'88',name:'Fixture Receiver',jersey:'11',position:'WR'}],basis:'boxscore'},
   news:[{headline:'League roundup: officiating review',description:'Other teams entirely.'},{headline:'Fixture Rams hold on late',description:'The Rams beat Green Bay.'}],videos:[]}});
  if(p==='/api/sports/teams/NFL')return route.fulfill({json:{teams:[{id:'14',name:'Fixture Rams',shortName:'Rams',abbreviation:'FXR',logo:logo('14'),recordSummary:'7-4',standingSummary:'2nd in Fixture West'},{id:'9',name:'Fixture Packers',shortName:'Packers',abbreviation:'FXP',logo:logo('9'),recordSummary:'6-5',standingSummary:'3rd in Fixture North'}]}});
  if(p==='/api/sports/team/NFL/14')return route.fulfill({json:{memoryObjectId:'wmobj_team14',team:{id:'14',name:'Fixture Rams',shortName:'Rams',abbreviation:'FXR',logo:logo('14'),recordSummary:'7-4',standingSummary:'2nd in Fixture West',venue:'Fixture Stadium'},
   stats:[{category:'Passing',label:'Completion Percentage',short:'CMP%',value:'67.5',rank:'4th'},{category:'Passing',label:'Net Passing Yards',short:'NYDS',value:'2,646',rank:'12th'},{category:'Passing',label:'Passing Touchdowns',short:'TD',value:'14'},{category:'Passing',label:'Interceptions',short:'INT',value:'10'},{category:'Rushing',label:'Rushing Yards',short:'YDS',value:'1,570',rank:'8th'},{category:'Rushing',label:'Yards Per Rush Attempt',short:'AVG',value:'4.6'}],leaders:[{label:'Passing Yards',value:'2,836',athlete:'Fixture Quarterback'},{label:'Receiving Yards',value:'1,100',athlete:'Fixture Receiver'},{label:'Receiving Yards',value:'1,100',athlete:'Fixture Receiver'}],
   roster:[{group:'offense',athletes:[{id:'77',name:'Fixture Quarterback',position:'QB',jersey:'9',salary:'$4,250,000'}]}],
   schedule:[{id:'390',date:'2026-11-20T18:00Z',name:'x',status:'Final',opponent:'Fixture Lions',homeAway:'away',result:'W',score:'27-20',teamScore:'27',opponentScore:'20'},{id:'401',date:'2026-11-27T18:00Z',name:'x',status:'Final',opponent:'Fixture Packers',homeAway:'home',result:'W',score:'26-13',teamScore:'26',opponentScore:'13'},
    {id:'410',date:'2026-12-06T18:00Z',name:'x',status:'SCHEDULED',opponent:'Fixture Jaguars',homeAway:'home'}],diagnostics:{generatedAt:'',errors:[]}}});
  if(p==='/api/sports/athlete/NFL/77'){opened.push(url.search);return route.fulfill({json:{id:'77',name:'Fixture Quarterback',position:'Quarterback',memoryObjectId:'wmobj_athlete77',salary:undefined,stats:[{category:'Passing',label:'Passing Yards',short:'YDS',value:'1,326'}]}});}
  if(p.startsWith('/api/'))return route.fulfill({json:{articles:[],sources:[],pagination:{page:1,pageSize:48,hasMore:false},projects:[],conversations:[],engines:[],objects:[],hits:[]}});
  return route.continue();
 });
 return releaseNfl;
}

test('only the visible current scoreboard revalidates without displacing games or ignoring a provider pause',async({page})=>{
 const release=await serve(page,[]);release();
 await page.clock.install();
 let reads=0,releaseUpdate!:()=>void;
 const waitForUpdate=new Promise<void>(resolve=>{releaseUpdate=resolve;});
 await page.route('**/api/sports/scoreboard/NFL**',async route=>{
  const index=++reads,now=await page.evaluate(()=>Date.now());
  const scope=new URL(route.request().url()).searchParams.get('date')||'current';
  if(index===2)await waitForUpdate;
  if(index===3)return route.fulfill({status:429,json:{error:'Fixture provider paused',retryAt:now+100_000}});
  const checks=[{league:'NFL',endpoint:'football/nfl',scope,provider:'ESPN',resource:'scoreboard',state:'ok',count:1,
   checkedAt:new Date(now).toISOString(),expiresAt:new Date(now+30_000).toISOString()}];
  return route.fulfill({json:{league:{id:'NFL',endpoint:'football/nfl'},matches:[{...finalGame,
   home:{...finalGame.home,score:String(40+index)}}],checks}});
 });
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.getByRole('button',{name:'NFL',exact:true}).click();
 const card=page.locator('.sb-card',{hasText:'Fixture Rams'}).first();
 await expect(card).toContainText('41');
 const rect=await card.boundingBox();
 await page.clock.fastForward(21_000);
 expect(reads).toBe(1);
 await page.clock.fastForward(11_000);
 await expect.poll(()=>reads).toBe(2);
 await expect(card).toContainText('41');
 expect(await card.boundingBox()).toEqual(rect);
 await expect(page.getByText(/Checking selected view/)).toHaveCount(0);
 releaseUpdate();
 await expect(card).toContainText('42');
 await page.clock.fastForward(32_000);
 await expect(page.getByText(/Fixture provider paused/)).toBeVisible();
 await expect(card).toContainText('42');
 await page.clock.fastForward(63_000);
 expect(reads).toBe(3);
 const hidden=(value:boolean)=>page.evaluate(hidden=>{
  Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
  document.dispatchEvent(new Event('visibilitychange'));
 },value);
 await hidden(true);
 await page.clock.fastForward(60_000);
 expect(reads).toBe(3);
 await hidden(false);
 await expect(card).toContainText('44');
 await page.getByRole('button',{name:'Next day',exact:true}).click();
 await expect(card).toContainText('45');
 await page.clock.fastForward(121_000);
 expect(reads).toBe(5);
});

test('a failed scoreboard day is retryable, and refresh reads the selected day again',async({page})=>{
 const release=await serve(page,[]);
 release();
 const requests:string[]=[];
 await page.route('**/api/sports/scoreboard/NFL**',async route=>{
  const day=new URL(route.request().url()).searchParams.get('date');if(!day)return route.fallback();
  requests.push(day);
  if(requests.length===1||requests.length===3)return route.fulfill({status:503,json:{error:'Fixture outage'}});
  return route.fulfill({json:{matches:requests.length===2?[finalGame]:[]}});
 });
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.getByRole('button',{name:'NFL',exact:true}).click();
 await page.getByRole('button',{name:'Next day',exact:true}).click();
 const retry=page.getByRole('button',{name:'Retry this day'});
 await expect(retry).toBeVisible();
 await expect(page.getByText(/No NFL games on/)).toHaveCount(0);
 await retry.click();
 await expect(page.locator('.sb-card',{hasText:'Fixture Rams'}).first()).toBeVisible();
 await page.getByRole('button',{name:'Refresh sports data'}).click();
 await expect(page.getByText(/Showing previously loaded scores/)).toBeVisible();
 await expect(page.locator('.sb-card',{hasText:'Fixture Rams'}).first()).toBeVisible();
 await retry.click();
 await expect(page.getByText(/No NFL games on/)).toBeVisible();
 expect(requests).toHaveLength(4);
 expect(requests[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
 expect(new Set(requests).size).toBe(1);
});

test('Sports Desk views read plainly and link each item to its Unified Memory record',async({page})=>{
 test.setTimeout(120_000);
 const opened:string[]=[];const releaseNfl=await serve(page,opened);
 await page.clock.setFixedTime(new Date('2026-11-30T18:00Z'));
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 const card=page.locator('.sb-card',{hasText:'Fixture Rams'}).first();
 await expect(card).toBeVisible({timeout:20_000});
 await expect(card).toContainText('Final');await expect(page.getByText('Data Uplink Ready')).toHaveCount(0);
 await page.screenshot({path:`${shots}/1-home.png`});

 // A league that has not answered yet says so; its games arrive after.
 await page.getByRole('button',{name:'NFL',exact:true}).click();
 await expect(page.getByText('Loading games…')).toBeVisible();await expect(page.getByText('No games listed for this league right now.')).toHaveCount(0);
 releaseNfl();await expect(card).toBeVisible();

 // A final game: its scoring, no probability bar; league news with the teams it names first; box-score roster labelled.
 await card.click();
 const game=page.getByRole('dialog',{name:'Game details'});
 await expect(game.getByText('Fixture Kicker 43 Yd Field Goal')).toBeVisible();
 await expect(game.getByText(/100% Fixture Rams/)).toHaveCount(0);
 await expect(game.getByRole('button',{name:'Open in Unified Memory'})).toBeVisible();
 await game.getByRole('button',{name:'Roster'}).click();
 await expect(game.getByText('Players with recorded statistics in this game; the provider lists no line-up.').first()).toBeVisible();
 await game.getByRole('button',{name:'League news'}).click();
 await expect(game.locator('h4').first()).toHaveText('Fixture Rams hold on late');await expect(game.getByText('Names Fixture Rams')).toBeVisible();
 await page.screenshot({path:`${shots}/2-game-news.png`});
 // The game's own record opens in Unified Memory (a window beside the desk); the dialog stays.
 await game.getByRole('button',{name:'Open in Unified Memory'}).click();
 await expect(page.getByRole('dialog',{name:/^Unified Memory/})).toBeVisible();
 await page.getByRole('button',{name:/^Close Unified Memory/}).click();
 await expect(game).toBeVisible();
 await page.keyboard.press('Escape');await expect(game).toHaveCount(0);

 await page.getByRole('button',{name:'Standings'}).click();await expect(page.getByText('Fixture Conference')).toBeVisible();
 await page.screenshot({path:`${shots}/2b-standings.png`});
 // A team: readable tiles, each leader once, results then the next game; its athlete keeps the listed salary.
 await page.getByRole('button',{name:'Teams and players'}).click();
 await expect(page.getByText('2 NFL teams')).toBeVisible();await page.screenshot({path:`${shots}/2c-teams.png`});
 await page.getByText('Fixture Rams').first().click();
 const teamDialog=page.getByRole('dialog',{name:'Team details'});
 await expect(teamDialog.getByText('Last game')).toBeVisible();await expect(teamDialog.getByText('Stat Fields')).toHaveCount(0);
 await expect(teamDialog.getByText('W 26-13 vs Fixture Packers')).toBeVisible();
 await expect(teamDialog.getByText('Receiving Yards')).toHaveCount(1);
 await expect(teamDialog.getByRole('button',{name:'Open in Unified Memory'})).toBeVisible();
 await expect(teamDialog.getByRole('button',{name:/^Win · Fixture Packers · 26-13/})).toBeVisible();
 await expect(teamDialog.getByText(/vs Fixture Jaguars ·/)).toBeVisible();
 await page.screenshot({path:`${shots}/3-team.png`});
 await teamDialog.getByRole('button',{name:/^Win · Fixture Packers · 26-13/}).click();
 await expect(teamDialog.locator('[data-chosen]')).toBeFocused();
 await expect(teamDialog.locator('[data-chosen]')).toContainText('Fixture Packers');
 await expect(teamDialog.getByText('x',{exact:true})).toHaveCount(0);
 await expect(teamDialog.getByRole('button',{name:'Last season'})).toBeDisabled();
 await page.setViewportSize({width:700,height:646});
 await expect(teamDialog.getByRole('button',{name:'Stats'})).toBeVisible();
 await expect(teamDialog.locator('[data-chosen]')).toBeInViewport({ratio:0.85});
 await page.screenshot({path:`${shots}/3-narrow.png`});
 await page.setViewportSize({width:1440,height:900});
 await teamDialog.getByRole('button',{name:'Stats'}).click();await expect(teamDialog.getByText('Net Passing Yards')).toBeVisible();
 await page.screenshot({path:`${shots}/3b-team-stats.png`});
 await teamDialog.getByRole('button',{name:'Roster'}).click();
 await teamDialog.getByText('Fixture Quarterback').first().click();
 const athlete=page.getByRole('dialog',{name:'Athlete details'});
 await expect(athlete.getByText(/Period unspecified/)).toBeVisible();
 await expect(athlete.getByText('1,326')).toBeVisible();await expect(athlete.getByRole('button',{name:'Open in Unified Memory'})).toBeVisible();
 await expect(athlete.getByText('$4,250,000')).toBeVisible();await expect(athlete.getByText('Role lens')).toHaveCount(0);
 expect(opened.at(-1)).toContain('teamId=14');
 await page.screenshot({path:`${shots}/4-athlete.png`});
 await page.keyboard.press('Escape');await expect(athlete).toHaveCount(0);await expect(teamDialog).toBeVisible();
 await page.keyboard.press('Escape');await expect(teamDialog).toHaveCount(0);
});

/** Headlines (owner, 28 Nov 2026: "make headlines richer ... a cheap model like 6 Luna on Medium"; "build it e2e"):
 * one story per event with every publisher; the teams it names with their game; what Memory holds for the article; the
 * league's injuries and roster moves; a briefing written only on request with the picked model, citing headlines and
 * opening its Memory record. Opening the view runs no model. Mocked answers, made-up teams; nothing leaves the page. */
test('Sports Desk Headlines link stories, injuries and a cited briefing to games, teams and Unified Memory',async({page})=>{
 test.setTimeout(120_000);
 const posted:{briefing:any[];lookups:number}={briefing:[],lookups:0};
 const story=(id:string,title:string,source:string,url:string,summary='')=>({id,title,summary,url,source,publishedAt:'2026-11-28T10:00:00Z',category:'sports',imageUrl:id==='h1'?logo('14'):undefined});
 const headlines=[story('h1','Fixture Rams hold off Packers 26-13','ESPN','https://espn.example/story/1','The Rams beat Green Bay at Fixture Stadium.'),
  story('h2','Fixture Rams hold off the Packers, 26-13','CBS Sports','https://cbs.example/rams'),story('h3','Lions sign kicker before Sunday','ESPN','https://espn.example/story/2')];
 const next={id:'410',name:'Fixture Jaguars at Fixture Packers',status:'Scheduled',statusDetail:'Sun 1:00 PM',venue:'Fixture Field',league:'NFL',startTime:'2026-12-06T18:00:00Z',home:team('9','Fixture Packers','0','6-5'),away:team('20','Fixture Jaguars','0','3-8')};
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),p=url.pathname;
  if(!['127.0.0.1','localhost'].includes(url.hostname))return route.abort();
  const mark=/^\/fixture-logo\/(\d+)\.svg$/.exec(p);
  if(mark)return route.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="${mark[1]==='14'?'#2b4f8a':'#2f5d3a'}"/></svg>`});
  if(p==='/api/connectors/research/engines')return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'GPT-6 Luna',efforts:['low','medium']},{id:'gpt-6',name:'GPT-6',efforts:['medium','high']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
  if(p==='/api/sports/scoreboard/NFL')return route.fulfill({json:{matches:[finalGame,next]}});
  if(p.startsWith('/api/sports/scoreboard/'))return route.fulfill({json:{matches:[]}});
  if(p==='/api/sports/news/NFL')return route.fulfill({json:{feed:{news:[],headlines,videos:[]}}});
  if(p.startsWith('/api/sports/news/'))return route.fulfill({json:{feed:{news:[],headlines:[],videos:[]}}});
  if(p==='/api/sports/teams/NFL')return route.fulfill({json:{teams:[{id:'14',name:'Fixture Rams',shortName:'Rams',abbreviation:'FXR',logo:logo('14'),recordSummary:'7-4'},{id:'9',name:'Fixture Packers',shortName:'Packers',abbreviation:'FXP',logo:logo('9'),recordSummary:'6-5'}]}});
  if(p==='/api/sports/moves/NFL')return route.fulfill({json:{generatedAt:'',errors:[],injuries:[{kind:'injury',id:'i1',date:'2026-11-28T09:00Z',teamId:'14',teamName:'Fixture Rams',athleteId:'77',athleteName:'Fixture Quarterback',position:'QB',status:'Questionable',text:'Quarterback (ankle) is questionable for Sunday.'},
   ...Array.from({length:7},(_,i)=>({kind:'injury',id:`i${i+2}`,date:'2026-11-28T08:00Z',teamId:'9',teamName:'Fixture Packers',athleteId:`8${i}`,athleteName:`Fixture Lineman ${i+1}`,position:'OL',status:'Out',text:`Lineman ${i+1} (knee) is out for Sunday's game against the Jaguars.`}))],
   moves:[{kind:'move',id:'m1',date:'2026-11-27T08:00Z',teamId:'9',teamName:'Fixture Packers',text:'Signed K Fixture Kicker to the practice squad.'}]}});
  if(p==='/api/sports/headlines/mentions')return route.fulfill({json:{byUrl:{'https://espn.example/story/1':{articleObjectId:'wmobj_article1',mentions:[{id:'wmobj_coach',label:'Fixture Coach',subtype:'person'}]}}}});
  if(p==='/api/sports/briefing/NFL/lookup'){posted.lookups++;return route.fulfill({json:{current:null,previous:null}});}
  if(p==='/api/sports/briefing/NFL'){const body=request.postDataJSON();posted.briefing.push(body);await new Promise(resolve=>setTimeout(resolve,600));
   return route.fulfill({json:{objectId:'wmobj_research_briefing',league:'NFL',leagueLabel:'NFL',headlineHash:'h',headlines:body.headlines,points:[{text:'The Rams held off the Packers 26-13, as reported by two publishers.',cites:[1]},{text:'The Lions signed a kicker before Sunday.',cites:[2]}],changed:null,model:body.model,effort:body.effort,createdAt:new Date().toISOString(),elapsedMs:4200,reused:false}});}
  if(p==='/api/sports/athlete/NFL/77')return route.fulfill({json:{id:'77',name:'Fixture Quarterback',position:'Quarterback',memoryObjectId:'wmobj_athlete77',stats:[]}});
  if(p==='/api/sports/summary/NFL/401')return route.fulfill({json:{match:finalGame,scoringEvents:[],leaders:[],injuries:[],odds:[],broadcasts:[],plays:[],stats:[],gameInfo:{},rosters:{home:[],away:[],basis:'none'},news:[],videos:[]}});
  if(p.startsWith('/api/'))return route.fulfill({json:{articles:[],sources:[],pagination:{page:1,pageSize:48,hasMore:false},projects:[],conversations:[],engines:[],objects:[],hits:[]}});
  return route.continue();
 });
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.getByRole('button',{name:'NFL',exact:true}).click();
 await page.getByRole('button',{name:'Headlines',exact:true}).click();

 // One story, two publishers; its teams with their games; what Memory holds; injuries and moves.
 const lead=page.locator('.sports-headline-story.is-lead');
 await expect(lead.getByRole('button',{name:'Fixture Rams hold off Packers 26-13'})).toBeVisible({timeout:20_000});
 await expect(lead).toContainText('Also reported by CBS Sports');
 await expect(page.locator('.sports-headline-story')).toHaveCount(2);
 await expect(lead.getByRole('button',{name:'Open game: W 26-13 vs Fixture Packers'})).toBeVisible();
 await expect(lead.getByRole('button',{name:/^Open game: .*at Fixture Packers$/})).toHaveCount(0);
 await expect(lead.getByRole('button',{name:'Open Fixture Coach in Unified Memory'})).toBeVisible();
 await expect(page.getByText('Quarterback (ankle) is questionable for Sunday.')).toBeVisible();
 await expect(page.getByText('Signed K Fixture Kicker to the practice squad.')).toBeVisible();
 // Opening the view wrote nothing and ran no model; the picker starts on GPT-6 Luna, medium.
 const briefing=page.getByRole('region',{name:'Briefing'});
 await expect(briefing).toContainText('Up to three points from the 2 stories shown');
 await expect(briefing.getByRole('button',{name:'Write briefing'})).toBeEnabled({timeout:20_000});
 expect(posted.briefing).toHaveLength(0);expect(posted.lookups).toBeGreaterThan(0);
 await page.screenshot({path:`${shots}/5-headlines.png`});

 await briefing.getByRole('button',{name:'Write briefing'}).click();
 await expect(briefing.getByRole('status')).toContainText('Writing with GPT-6 Luna');
 await expect(briefing.getByText('The Lions signed a kicker before Sunday.')).toBeVisible();
 expect(posted.briefing).toHaveLength(1);
 expect([posted.briefing[0].model,posted.briefing[0].effort,posted.briefing[0].headlines.length]).toEqual(['gpt-6-luna','medium',2]);
 await expect(briefing.getByRole('button',{name:'Open cited headline: Fixture Rams hold off Packers 26-13'})).toBeVisible();
 await expect(briefing).toContainText('GPT-6 Luna · medium');
 await expect(briefing.getByRole('button',{name:'Briefing is current'})).toBeDisabled();
 await page.screenshot({path:`${shots}/6-briefing.png`});
 await page.setViewportSize({width:1100,height:900});await expect(lead).toBeVisible();await page.screenshot({path:`${shots}/7-headlines-narrow.png`});await page.setViewportSize({width:1440,height:900});
 // The side column holds its place and scrolls by itself; the stories scroll without moving it (owner, 28 Nov 2026).
 await page.setViewportSize({width:1440,height:560});
 const desk=page.locator('.sports-command-scroll'),side=page.locator('.sports-headlines-side');
 const room=await page.evaluate(()=>{const m=document.querySelector('.sports-command-scroll')!,s=document.querySelector('.sports-headlines-side')!;return[m.scrollHeight-m.clientHeight,s.scrollHeight-s.clientHeight];});
 expect(room[0]).toBeGreaterThan(100);expect(room[1]).toBeGreaterThan(100);
 await expect(side).toHaveAttribute('data-more','true');
 const sideAt=(await side.boundingBox())!.y;
 await lead.hover();await page.mouse.wheel(0,400);
 await expect.poll(()=>desk.evaluate(e=>e.scrollTop)).toBeGreaterThan(100);
 expect(Math.abs((await side.boundingBox())!.y-sideAt)).toBeLessThan(2);expect(await side.evaluate(e=>e.scrollTop)).toBe(0);
 const deskAt=await desk.evaluate(e=>e.scrollTop);
 await side.hover();await page.mouse.wheel(0,400);
 await expect.poll(()=>side.evaluate(e=>e.scrollTop)).toBeGreaterThan(100);
 expect(await desk.evaluate(e=>e.scrollTop)).toBe(deskAt);
 await page.screenshot({path:`${shots}/8-side-scrolls-alone.png`});
 await side.evaluate(e=>e.scrollTo(0,e.scrollHeight));await expect(side).not.toHaveAttribute('data-more','true');
 await page.setViewportSize({width:1440,height:900});
 await briefing.getByRole('button',{name:'Open in Unified Memory'}).click();
 await expect(page.getByRole('dialog',{name:/^Unified Memory/})).toBeVisible();
 await page.getByRole('button',{name:/^Close Unified Memory/}).click();

 // The game, the team and the injured athlete open their own dialogs.
 await lead.getByRole('button',{name:'Open game: W 26-13 vs Fixture Packers'}).click();
 await expect(page.getByRole('dialog',{name:'Game details'})).toBeVisible();
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog',{name:'Game details'})).toHaveCount(0);
 await page.getByRole('button',{name:'Fixture Quarterback',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Athlete details'})).toBeVisible();
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog',{name:'Athlete details'})).toHaveCount(0);
});

test('Game details survives a failed summary, rejects another game and retries without an invented Memory link',async({page})=>{
 const release=await serve(page,[]);release();
 let attempt=0;
 await page.route('**/api/sports/summary/NFL/401*',async route=>{
   attempt++;
   if(attempt===1)return route.fulfill({status:429,json:{error:'Fixture limit'}});
   if(attempt===2)return route.fulfill({json:{match:{...finalGame,id:'402',name:'Another game'}}});
   if(attempt===3)return route.fulfill({json:{match:{...finalGame,away:{...finalGame.away,id:'2',name:'Other participant'}}}});
   return route.fulfill({json:{match:{...finalGame,memoryObjectId:undefined,memory:{state:'unavailable'},home:{...finalGame.home,score:'31'}},
     stats:[],plays:[],rosters:{},scoringEvents:[],odds:[],leaders:[],injuries:[],news:[]}});
 });
 await page.setViewportSize({width:1190,height:780});
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.locator('.sb-card',{hasText:'Fixture Rams'}).first().click();
 const dialog=page.getByRole('dialog',{name:'Game details'});
 const retry=dialog.getByRole('button',{name:'Retry summary'});
 await expect(retry).toBeVisible();
 await retry.click();
 await expect.poll(()=>attempt).toBe(2);
 await expect(retry).toBeVisible();
 await expect(dialog).not.toContainText('Another game');
 await retry.click();
 await expect.poll(()=>attempt).toBe(3);
 await expect(retry).toBeVisible();
 await expect(dialog).not.toContainText('Other participant');
 await retry.click();
 await expect(dialog.getByText('Memory save unavailable')).toBeVisible();
 await expect(dialog.getByRole('button',{name:'Open in Unified Memory'})).toHaveCount(0);
 await expect(dialog).toContainText('31');
 await dialog.getByRole('button',{name:'Close game details'}).click();
 await expect(dialog).toHaveCount(0);
});

test('a failed visible summary refresh retires prior details and research context',async({page})=>{
 const release=await serve(page,[]);release();
 let attempts=0;
 await page.route('**/api/sports/summary/NFL/401*',route=>{
  attempts++;
  if(attempts===2)return route.fulfill({status:503,json:{error:'Fixture unavailable'}});
  return route.fulfill({json:{match:{...finalGame,home:{...finalGame.home,score:'31'}},stats:[],plays:[{text:'Old synthetic play'}],
   scoringEvents:[{id:'old',sport:'football',type:'Touchdown',label:'Old synthetic touchdown',text:'Old synthetic touchdown'}],
   leaders:[],injuries:[],odds:[],rosters:{},news:[]}});
 });
 await page.addInitScript(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
  if(k==='intel_search_pending_context')(window as any).__sportsHandoff=JSON.parse(v);return original.call(this,k,v);
 };});
 await page.setViewportSize({width:740,height:700});
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.locator('.sb-card',{hasText:'Fixture Rams'}).first().click();
 const dialog=page.getByRole('dialog',{name:'Game details'});
 await expect(dialog).toContainText('Old synthetic touchdown');
 await expect(dialog).toContainText('31');
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
 await expect(dialog.getByRole('button',{name:'Retry summary'})).toBeVisible();
 await expect(dialog).not.toContainText('Old synthetic touchdown');
 await expect(dialog).not.toContainText('31');
 await expect(dialog).toContainText('26');
 await page.screenshot({path:shots+'/refresh-failure-740.png'});
 await page.setViewportSize({width:470,height:700});
 await page.screenshot({path:shots+'/refresh-failure-470.png'});
 await dialog.getByRole('button',{name:'Research this game'}).click();
 const prompt=await page.evaluate(()=>(window as any).__sportsHandoff?.prompt as string);
 expect(prompt).toContain('26');expect(prompt).not.toContain('Old synthetic');expect(prompt).not.toContain('31');
});

test('the season on screen owns the saved schedule, and revocation retires its rows',async({page})=>{
  const release=await serve(page,[]);release();
  const objectId='wmobj_'+'1'.repeat(24),checkedAt='2026-11-30T14:31:00Z';
  const records=['schedule','schedule-2025'].map((slot,index)=>{
    const revision=index+1,sourceId='sports-desk:v2:'+objectId+':'+slot;
    const section={slot,sourceId,objectId,revision,generation:1,contentRevision:'1',policyRevision:'1',hash:'c'.repeat(64),checkedAt};
    const memory={state:'saved',objectId,revision,sections:[section]};
    const seasonYear=2026-index;
    const opponents=['Fixture Packers','Fixture Lions','Fixture Owls','Fixture Sharks','Fixture Arrows','Fixture Bears'];
    const schedule=opponents.map((opponent,n)=>({id:String(90+n),date:seasonYear+'-10-'+String(10+n*2)+'T20:00Z',
      opponent,name:'Fixture Rams vs '+opponent,status:'Final',result:n%3?'W':'L',score:n%3?'27-20':'7-21',homeAway:n%2?'away':'home'}));
    const rows=schedule.map(item=>({role:'fixture',label:item.opponent,result:item.result,instant:item.date,value:item.score,context:item.homeAway==='home'?'Home':'Away'}));
    const receipt={objectId,revision,observations:[{section:slot,sourceId,checkedAt,name:'Fixture Rams',description:'Test schedule',
      panels:[{slot,sourceId,checkedAt,rows,omitted:0}]}]};
    const team={id:'14',name:'Fixture Rams',shortName:'Rams',abbreviation:'FXR',logo:logo('14'),recordSummary:'4-2'};
    return {receipt,body:{memoryObjectId:objectId,memory,team,stats:[],roster:[],leaders:[],seasonYear,...(index?{requestedSeason:seasonYear}:{}),schedule,checkedAt:{schedule:checkedAt},diagnostics:{generatedAt:checkedAt,errors:[]}}};
  });
  const reads:string[]=[];let withdrawn=false;
  await page.route('**/api/sports/team/NFL/14**',route=>route.fulfill({json:records[new URL(route.request().url()).searchParams.get('season')==='2025'?1:0].body}));
  await page.route('**/api/sports/receipt',route=>{
    const request=route.request().postDataJSON();const found=records.find(item=>item.body.memory.revision===request.revision);
    reads.push(request.sections[0].slot);
    return withdrawn||!found?route.fulfill({status:409,json:{}}):route.fulfill({json:found.receipt});
  });
  await page.setViewportSize({width:1380,height:864});
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button',{name:/^sports$/i}).click();
  await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
  await page.getByRole('button',{name:'NFL',exact:true}).click();
  await page.getByRole('button',{name:'Teams and players'}).click();
  await expect(page.getByText('2 NFL teams')).toBeVisible();
  await page.getByText('Fixture Rams').first().click();
  const dialog=page.getByRole('dialog',{name:'Team details'});
  await dialog.getByRole('button',{name:'Schedule',exact:true}).click();
  const review=page.getByRole('region',{name:'Saved sports source review'});
  for(const [index,{body}] of records.entries()){
    if(index)await dialog.getByRole('button',{name:'Last season'}).click();
    await expect(dialog.getByText(new RegExp(body.seasonYear+' · Local time'))).toBeVisible();
    await dialog.getByRole('button',{name:'Open in Unified Memory'}).click();
    await expect(review.getByText('Source access verified')).toBeVisible();
    await expect(review.getByRole('button',{name:/Fixture Packers/})).toBeVisible();
    expect(reads.at(-1)).toBe(body.memory.sections[0].slot);
    if(!index)await page.getByRole('button',{name:/^Close Unified Memory/}).click();
  }
  await expect(review.getByRole('heading',{name:'2025 schedule'})).toBeVisible();
  await review.getByRole('button',{name:'Wins 4'}).click();
  await expect(review.getByRole('button',{name:/Fixture Packers/})).toHaveCount(0);
  await expect(review.getByRole('button',{name:/Fixture Lions/})).toBeVisible();
  await review.getByRole('button',{name:'All results'}).click();
  await review.getByRole('button',{name:/Fixture Packers/}).click();
  await expect(review.getByText('Observation',{exact:true}).first()).toBeVisible();
  await expect(review.getByText('Your time',{exact:true}).first()).toBeVisible();
  await review.locator('.sports-review-shell-body').evaluate(el=>el.scrollTop=0);
  await page.screenshot({path:shots+'/schedule-review.png'});
  await page.setViewportSize({width:620,height:514});
  await expect.poll(()=>review.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2);
  await review.getByRole('button',{name:/Fixture Packers/}).click();
  await review.locator('.sports-review-shell-body').evaluate(el=>el.scrollTop=0);
  await page.screenshot({path:shots+'/schedule-review-small.png'});
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',{detail:{kind:'policy'}})));
  await expect.poll(()=>reads.length).toBe(3);
  await expect(review.getByText('Source access verified')).toBeVisible();
  withdrawn=true;
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',{detail:{kind:'policy'}})));
  await expect(review.getByRole('alert')).toContainText('cannot be verified');
  await expect(review.getByText('Fixture Packers')).toHaveCount(0);
  expect(reads).toEqual(['schedule','schedule-2025','schedule-2025','schedule-2025']);
});

test('selected game opens its checked Neural Map evidence only and retires its graph on withdrawal',async({page})=>{
 const release=await serve(page,[]);release();
 const objectId='wmobj_'+'1'.repeat(24),checkedAt='2026-11-30T14:31:00Z',revision=4;
 const pin=(slot:string)=>({slot,sourceId:'sports-desk:v2:'+objectId+':'+slot+':synthetic',objectId,revision,
   generation:1,contentRevision:'1',policyRevision:'1',hash:'c'.repeat(64),checkedAt});
 const listing=pin('listing'),event=pin('event');
 const memory={state:'saved',objectId,revision,sections:[listing,event]};
 const match={...finalGame,memoryObjectId:objectId,memory,observation:{endpoint:'football/nfl'}};
 const panel={slot:'event',sourceId:event.sourceId,checkedAt,rows:[
   {role:'score',label:'Fixture Rams',value:'26',context:'Final home score'},{role:'score',label:'Fixture Packers',value:'13',context:'Final away score'}],omitted:0};
 let withdrawn=false;
 const reads:unknown[]=[];
 await page.route('**/api/sports/summary/NFL/401*',route=>route.fulfill({json:{match,
   stats:[],plays:[],rosters:{},scoringEvents:[],odds:[],leaders:[],injuries:[],news:[]}}));
 await page.route('**/api/world-memory/handoff',route=>{
   const request=route.request().postDataJSON();
   reads.push(request);
   if(withdrawn&&request.kind==='sports-game-teams')return route.fulfill({status:409,json:{}});
   const game={objectId,name:match.name,kind:'match',revision,rootSourceId:listing.sourceId,teamsAvailable:true,
     rootCheckedAt:checkedAt,rootReviewStatus:'unreviewed',exportPolicy:'prohibited',expiresAt:Date.now()+60000,panels:[panel]};
   if(request.kind!=='sports-game-teams')return route.fulfill({json:game});
   const teams=(['home','away'] as const).map((side,i)=>{
     const owner='wmobj_'+String(i+2).repeat(24),key='sports-team:espn:football/nfl:'+match[side].id;
     const sourceId='sports-desk:v2:'+owner+':listing:'+listing.hash;
     return {side,key,name:match[side].name,listing:{...listing,sourceId,objectId:owner},reviewStatus:'unreviewed',
       relation:{id:'wmrel_'+String(i+3).repeat(24),revision,sourceId:listing.sourceId,sourceObjectId:owner,
         targetObjectId:objectId,type:'participates_in',direction:'directed',status:'draft'}};
   });
   return route.fulfill({json:{game,digest:'3'.repeat(64),teams}});
 });
 await page.setViewportSize({width:1380,height:864});
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.locator('.sb-card',{hasText:'Fixture Rams'}).first().click();
 await page.getByRole('button',{name:'Open selected game in Neural Map'}).click();
 const find=page.getByPlaceholder('Find on this map');
 await expect(find).toBeVisible();
 await expect(page.locator('.desk-trace-panel .sports-review-scoreboard strong')).toHaveText(['26','13']);
 expect(reads[0]).toEqual({version:2,kind:'sports-section',origin:'global-feed',destination:'neural-map',key:'sports-match:espn:football/nfl:401',objectId,revision,sections:memory.sections});
 const stage=page.locator('.neural-scoped-body [data-neural-stage]');
 await expect(stage.locator('canvas').first()).toBeVisible();
 await expect(page.locator('.neural-scoped-body .neural-stage-status')).toBeVisible();
 await page.evaluate(()=>document.fonts.ready);
 await expect(page.getByRole('button',{name:'Show both teams'})).toBeVisible();
 expect(reads).toHaveLength(1);
 await page.getByRole('button',{name:'Show both teams'}).click();
 await expect(page.locator('.neural-stage-status')).toContainText('3 records');
 await expect(page.locator('.neural-stage-status')).toContainText('2 links');
 expect(reads[1]).toEqual({kind:'sports-game-teams',version:2,game:reads[0]});
 await expect(page.locator('[data-story-node]:visible')).toHaveCount(3);
 await page.screenshot({path:shots+'/neural-sports.png'});
 await page.getByRole('button',{name:'Home Fixture Rams'}).click();
 await expect(page.locator('p.desk-trace-note').filter({hasText:/^Home team ·/})).toBeVisible();
 await page.getByRole('button',{name:'All records'}).click();
 await page.getByText('Recorded relationships (2)').click();
 await page.locator('.desk-trace-graph-list button').filter({hasText:'Fixture Rams →'}).click();
 await expect(page.getByText(/Directed relationship/)).toBeVisible();
 await page.getByRole('button',{name:'All records'}).click();
 await page.setViewportSize({width:816,height:600});
 await expect(find).toBeVisible();
 await expect(stage.locator('canvas').first()).toBeVisible();
 await expect.poll(()=>stage.evaluate(async el=>{
   const area=el.getBoundingClientRect();
   for(let i=0;i<4;i++){
     await new Promise(requestAnimationFrame);
     const names=[...el.querySelectorAll('[data-story-node]')];
     if(names.length!==3)return false;
     const boxes=names.map(n=>n.getBoundingClientRect());
     if(!boxes.every(b=>b.width>0&&b.x>area.left&&b.right<area.right&&b.y>=area.y&&b.bottom<=area.bottom))return false;
     if(Math.abs(boxes[1].y-boxes[2].y)>12||boxes[0].bottom>=boxes[1].y)return false;
   }return true;
 })).toBe(true);
 const scores=page.locator('.desk-trace-panel .sports-review-scoreboard');
 await expect(scores).toBeVisible();
 await expect.poll(()=>scores.evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('.desk-trace-body')!.getBoundingClientRect().bottom+1)).toBe(true);
 await page.screenshot({path:shots+'/neural-sports-small.png'});
 withdrawn=true;
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',{detail:{kind:'policy'}})));
 await expect(page.getByText(/The selected edition could not be confirmed/)).toBeVisible();
 await expect(find).toHaveCount(0);
 await expect(page.locator('.desk-trace-panel .sports-review-scoreboard')).toHaveCount(0);
 expect(reads.at(-1)).toEqual({kind:'sports-game-teams',version:2,game:reads[0],expectedDigest:'3'.repeat(64)});
 await page.getByRole('button',{name:'Game only'}).click();
 await expect(page.getByRole('button',{name:'Show both teams'})).toBeVisible();
 await expect(page.locator('.neural-stage-status')).toContainText('1 record');
 await expect(page.getByRole('button',{name:'Home Fixture Rams'})).toHaveCount(0);
});

// Run with node --import tsx scripts/testDeskDocuments.mjs to set up a dedicated workspace and sealed provider receipt.
for(const target of ['report','sheet','sheet with main tabs'] as const)test('checked document reference inserts and withdraws in a '+target,async({page})=>{
 const preserveTabs=target==='sheet with main tabs',kind=target==='report'?'report':'sheet';
 test.skip(!process.env.PLAYWRIGHT_DESK_RECEIPT,'Dedicated Memory fixture required.');
 test.setTimeout(70_000);
 const release=await serve(page,[]);release();
 const fixture=JSON.parse(process.env.PLAYWRIGHT_DESK_RECEIPT!);
 await page.route('**/api/sports/summary/NFL/401*',route=>route.fulfill({json:{...fixture,
   plays:[],rosters:{},scoringEvents:[],odds:[],leaders:[],injuries:[],news:[]}}));
 await page.route(/^http:\/\/127\.0\.0\.1:\d+\/api\/(world-memory|workspace|sheets|studio-together)\//,r=>r.continue());
 const actions:string[]=[];
 let access:unknown;
 page.on('response',r=>{
  if(!r.url().endsWith('/api/world-memory/graph-reference'))return;
  const action=r.request().postDataJSON().action;
  actions.push(action+' '+r.status());
  if(action==='desk-open'&&r.ok())access=r.request().postDataJSON();
 });
 await page.setViewportSize({width:1380,height:864});
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.locator('.sb-card',{hasText:'Fixture Rams'}).first().click();
 await page.getByRole('button',{name:'Open selected game in Neural Map'}).click();
 await expect(page.locator('.desk-trace-panel .sports-review-scoreboard strong')).toHaveText(['13','26']);
 await expect(page.locator('.desk-trace-panel .sports-review-scoreboard span')).toHaveText(['Fixture Packers','Fixture Rams']);
 await page.getByRole('button',{name:'Map tools'}).click();
 await page.getByText('Review document reference',{exact:true}).click({timeout:5_000});
 const review=page.getByRole('dialog',{name:'Review document evidence'});
 const main='gods-eye:place:report-studio:tabs';
 if(preserveTabs)await page.evaluate(k=>sessionStorage.setItem(k,JSON.stringify({open:[{title:'Independent working tab'}],active:0})),main);
 await review.getByLabel('Document type').selectOption(kind);
 await expect(review).toContainText('First downs');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',{detail:{
   type:'invalidated',version:1,scope:'sources',sourceIds:['wm_app_data_news_unrelated'],at:Date.now()
 }})));
 await expect(review).toContainText('First downs');
 await page.screenshot({path:shots+'/reference-'+kind+'-preview.png'});
 await review.getByRole('button',{name:/Choose/}).click();
 const arrival=page.getByRole('region',{name:'Approve desk reference'});
 if(kind==='report')await arrival.getByLabel('Report name').fill('Example game review');
 await arrival.getByRole('checkbox').check();
 await page.screenshot({path:shots+'/reference-'+kind+'-approval.png'});
 await arrival.getByRole('button',{name:'Insert reference'}).click();
 await expect(arrival).toHaveCount(0,{timeout:10_000});
 const block=page.getByRole('region',{name:'Protected desk reference'});
 await block.scrollIntoViewIfNeeded({timeout:7000});
 await expect(block).toContainText('First downs',{timeout:10_000});
 await page.screenshot({path:shots+'/reference-'+kind+'-held.png'});
 expect(actions).toEqual(expect.arrayContaining(['desk-preview 200','desk-seal 200','desk-open 200']));
 const reads=actions.filter(a=>a==='desk-open 200').length;
 if(preserveTabs)expect(await page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)!).open,main)).toEqual([{title:'Independent working tab'}]);
 await page.goto('/dashboard/report-studio');
 if(preserveTabs){
   await expect(block).toHaveCount(0);
   await page.getByRole('button',{name:'Reports',exact:true}).click();
   await page.locator('.studio-library').getByRole('button',{name:/Desk evidence/}).first().click();
 }
 await block.scrollIntoViewIfNeeded({timeout:10_000});
 await expect(block).toContainText('First downs',{timeout:10_000});
 expect(actions.filter(a=>a==='desk-open 200').length).toBeGreaterThan(reads);
 await expect(block.locator('.sports-review-scoreboard strong')).toHaveText(['13','26']);
 await page.setViewportSize({width:716,height:550});
 await block.locator('.sports-review-scoreboard').scrollIntoViewIfNeeded();
 await expect(block.getByRole('button',{name:/Revoke/})).toBeEnabled();
 expect(await block.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await page.screenshot({path:shots+'/reference-'+kind+'-reopened.png'});
 await block.getByRole('button',{name:/Revoke/}).click();
 await expect(block).toHaveCount(0);
 expect(actions).toContain('desk-revoke 200');
 expect(access).toBeTruthy();
 const replay=await page.request.post('/api/world-memory/graph-reference',{data:access as any});
 expect(replay.status()).toBe(409);
 expect(await replay.text()).not.toContain('Fixture');
});

test('a conflicting team schedule explains omissions and clears after retry',async({page},testInfo)=>{
 const release=await serve(page,[]);release();
 let reads=0;
 const base={team:{id:'14',name:'Fixture Rams',shortName:'Rams',abbreviation:'FXR',logo:logo('14')},
  stats:[],roster:[],leaders:[],seasonYear:2026,schedule:[{id:'401',date:'2026-11-27T18:00Z',name:'Fixture Rams vs Fixture Packers',status:'Final',opponent:'Fixture Packers',homeAway:'home',result:'W',score:'26-13'}]};
 await page.route('**/api/sports/team/NFL/14**',route=>{
  reads++;
  return route.fulfill({json:{...base,scheduleOmitted:reads===1?1:0,
   diagnostics:{generatedAt:'2026-11-30T00:00:00Z',errors:reads===1?['schedule:conflicting-duplicates','schedule:partial']:[]}}});
 });
 await page.setViewportSize({width:700,height:646});
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.getByRole('button',{name:'NFL',exact:true}).click();
 await page.getByRole('button',{name:'Teams and players'}).click();
 await page.getByText('Fixture Rams').first().click();
 const dialog=page.getByRole('dialog',{name:'Team details'});
 const warning=dialog.getByRole('status').filter({hasText:'Conflicting schedule entries were omitted. Check the source or retry.'});
 await expect(warning).toBeVisible();
 await dialog.getByRole('button',{name:'Schedule',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'Schedule',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(dialog.getByRole('button',{name:'Overview',exact:true})).toHaveAttribute('aria-pressed','false');
 await expect(dialog.getByText(/1 entry omitted/)).toBeVisible();
 await expect(dialog.getByText(/Fixture Packers/).first()).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('conflict-schedule-narrow.png'),animations:'disabled'});
 await warning.getByRole('button',{name:'Retry',exact:true}).click();
 await expect.poll(()=>reads).toBe(2);
 await expect(warning).toHaveCount(0);
 await expect(dialog.getByText(/entr(?:y|ies) omitted/)).toHaveCount(0);
 await expect(dialog.getByText(/Fixture Packers/).first()).toBeVisible();
});

test('a race research handoff uses session and order without team or odds placeholders',async({page},testInfo)=>{
 const release=await serve(page,[]);release();
 const race={id:'1',name:'Fixture Grand Prix',status:'Final',statusDetail:'Final',venue:'Fixture Circuit',league:'F1',
  home:team('1','Synthetic Home Placeholder','0',''),away:team('2','Synthetic Away Placeholder','0',''),
  race:{name:'Fixture Grand Prix',circuit:'Fixture Circuit',place:'Testville',session:'Race',
   sessions:[{name:'Qualifying',time:'2026-11-28T18:00Z',status:'Final'},{name:'Race',time:'2026-11-29T16:00Z',status:'Final'}],
   order:[{position:1,name:'First Driver'},{position:2,name:'Second Driver'}]}};
 await page.route('**/api/sports/scoreboard/F1**',route=>route.fulfill({json:{matches:[race]}}));
 await page.route('**/api/sports/summary/F1/1**',route=>route.fulfill({json:{match:race,stats:[],leaders:[],plays:[],scoringEvents:[],injuries:[],rosters:{},news:[],
  odds:[{provider:{name:'Synthetic Odds Provider'},details:'synthetic line',overUnder:99,spread:7}]}}));
 await page.addInitScript(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
  if(k==='intel_search_pending_context')(window as any).__sportsHandoff=JSON.parse(v);return original.call(this,k,v);
 };});
 await page.setViewportSize({width:700,height:646});
 await page.goto('/dashboard/global-feed');
 await page.getByRole('button',{name:/^sports$/i}).click();
 await page.getByRole('button',{name:'Sports Desk',exact:true}).click();
 await page.getByRole('button',{name:'Formula 1',exact:true}).click();
 const summary=page.waitForResponse(response=>response.url().includes('/api/sports/summary/F1/1')&&response.ok());
 await page.locator('.sb-card',{hasText:'Fixture Grand Prix'}).first().click();
 await summary;
 const dialog=page.getByRole('dialog',{name:'Game details'});
 await expect(dialog.getByRole('button',{name:'Research this race'})).toBeVisible();
 await expect(dialog).not.toContainText('Synthetic Home Placeholder');
 await expect(dialog).not.toContainText('Synthetic Away Placeholder');
 await page.screenshot({path:testInfo.outputPath('race-narrow.png')});
 await dialog.getByRole('button',{name:'Research this race'}).click();
 const prompt=await page.evaluate(()=>(window as any).__sportsHandoff?.prompt as string);
 expect(prompt).toContain('Race session: Race');
 expect(prompt).toContain('Order: 1. First Driver, 2. Second Driver');
 expect(prompt).toContain('Intel Search task: verify race context');
 expect(prompt).not.toMatch(/Synthetic (Home|Away) Placeholder|Synthetic Odds Provider|synthetic line|Team boxscore telemetry|Market\/odds signals|Win probability|^Score:/m);
});
