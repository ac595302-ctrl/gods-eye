import assert from 'node:assert/strict';
import {SPORTS_LEAGUES,getSportsHomeBundle,getSportsNews,getSportsHealthReport,searchSportsNews,readSportsTeams,readSportsStandings,releaseSportsCache,readSportsScoreboard} from '../src/features/global-feed/server/sports/service';
import {checkedSportsResource} from '../src/features/global-feed/runtime/sports/sportsApi';
import {sportsResourceKey,sportsResourceFresh,sportsNextCheck} from '../src/features/global-feed/runtime/sports/useSportsResource';
import {mergeSportsNews} from '../src/features/global-feed/runtime/sports/sportsNewsMerge';
import type {Article} from '../src/store/useNewsStore';

const observed=Date.parse('2026-08-01T11:00:00Z');
const receipt={league:'NFL',endpoint:'football/nfl',provider:'ESPN',state:'ok' as const,scope:'current',resource:'scoreboard' as const,count:1,
  checkedAt:new Date(observed).toISOString(),expiresAt:new Date(observed+45_000).toISOString()};
assert.equal(sportsNextCheck([receipt],observed),observed+45_250);
assert.equal(sportsNextCheck([receipt],observed+46_000),observed+76_000);
assert.equal(sportsNextCheck([{...receipt,retryAt:observed+120_000}],observed),observed+120_000);
assert.equal(sportsNextCheck([receipt],observed,observed+150_000,2),observed+150_000);
assert.equal(sportsNextCheck([receipt],observed,0,16),observed+900_000);
assert.equal(sportsNextCheck([{...receipt,scope:'2026-07-31'}],observed),undefined);
assert.equal(sportsNextCheck([],observed),undefined);
assert.throws(()=>checkedSportsResource('HOME','scoreboard','current',{checks:[{...receipt,league:'NBA'}]},[]),/different resource/);
const original=globalThis.fetch;
const requests:string[]=[];
try{
  globalThis.fetch=async(input)=>{
    const url=new URL(String(input));requests.push(url.href);
    if(url.pathname.endsWith('/news'))return Response.json({articles:Array.from({length:12},(_,i)=>({id:i,headline:`Fixture sports story ${i}`,description:'NFL football NBA basketball MLB baseball NHL hockey soccer Premier League La Liga MLS F1 Formula 1 racing WNBA college football Champions League',url:`https://example.test/${encodeURIComponent(url.pathname)}/${i}`}))});
    if(url.pathname.endsWith('/scoreboard'))return Response.json({events:[]});
    if(url.pathname.endsWith('/teams'))return Response.json({teams:[{id:'1',displayName:'Fixture team',abbreviation:'FT'}]});
    if(url.pathname.endsWith('/standings'))return Response.json({entries:[]});
    return new Response('<?xml version="1.0"?><rss version="2.0"><channel><title>Fixture</title></channel></rss>',{headers:{'Content-Type':'application/rss+xml'}});
  };
  const team=await readSportsTeams(SPORTS_LEAGUES.NFL);
  assert.equal(team.teams.length,1);assert.deepEqual(requests.map(url=>new URL(url).pathname.split('/').at(-1)),['teams']);
  const warm=await readSportsTeams(SPORTS_LEAGUES.NFL);assert.deepEqual(warm.checks,team.checks);assert.equal(requests.length,1);
  requests.length=0;
  const home=await getSportsHomeBundle();assert.equal(home.standings.length,0);assert.equal(requests.filter(url=>url.includes('/scoreboard')).length,6);
  assert.ok(!requests.some(url=>url.includes('/standings')||url.includes('/teams')),'Home never requests discarded standings and directory');
  const news=await getSportsNews(SPORTS_LEAGUES.NFL);assert.ok(news.headlines.length);assert.equal(news.headlines[0].publishedAt,'','missing publication time stays unknown');assert.ok(news.headlines[0].observedAt);
  const before=requests.length;await getSportsHealthReport();assert.equal(requests.length,before,'health is observation-only');
  releaseSportsCache();requests.length=0;
  await searchSportsNews('Fixture',30);assert.ok(requests.length>0);assert.ok(requests.every(url=>!url.includes('/scoreboard')&&!url.includes('/standings')&&!url.includes('/teams')),'search is news only');
  requests.length=0;
  const board=await readSportsScoreboard(SPORTS_LEAGUES.NFL,'2026-07-01');assert.equal(requests.length,1);
  const checks=board.checks;assert.throws(()=>checkedSportsResource('NFL','scoreboard','2026-07-02',{checks},[]),/different resource or period/);
  assert.ok(sportsResourceFresh(checks));assert.notEqual(sportsResourceKey('scoreboard','football/nfl','2026-07-01'),sportsResourceKey('scoreboard','football/nfl'));
  await readSportsStandings(SPORTS_LEAGUES.NFL);assert.equal(requests.filter(url=>url.includes('/standings')).length,1);
  const article:Article={id:'a',title:'Original title',source:'Fixture',link:'https://example.test/a?edition=1',pubDate:'2026-07-01T10:00:00Z',contentSnippet:'Original',image:'',sportsObservedAt:200,canonicalArticleId:'a',canonicalRevisionId:'r1'};
  const correction={...article,id:'b',title:'Corrected title',contentSnippet:'Correction',sportsObservedAt:300,canonicalArticleId:undefined,canonicalRevisionId:undefined};
  const merged=mergeSportsNews([article],[correction],10);assert.equal(merged.length,1);assert.equal(merged[0].title,'Corrected title');assert.equal(merged[0].canonicalRevisionId,undefined);
  assert.equal(mergeSportsNews(merged,[article],10)[0].title,'Corrected title','an old cached provider response cannot reverse a correction');
  assert.equal(mergeSportsNews(merged,[{...article,link:'https://example.test/a?edition=2'}],10).length,2,'meaningful query remains identity');
}finally{releaseSportsCache();globalThis.fetch=original;}
console.log('Sports resource acquisition, scope, health and correction boundaries passed.');
