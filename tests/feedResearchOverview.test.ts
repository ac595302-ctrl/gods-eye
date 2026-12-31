import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import Database from 'better-sqlite3';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {feedTodayRange,feedPublicationRange,feedSearchInput,wantsFeedOverview} from '../src/features/ask-ai/server/research/feedOverview';
const now=Date.parse('2026-10-13T17:00:00Z'),day=feedTodayRange(now,'America/Chicago');
assert.equal(new Date(day.from).toISOString(),'2026-10-13T05:00:00.000Z');assert.equal(day.to-day.from,86400000);
assert.equal(feedTodayRange(Date.parse('2026-03-08T18:00:00Z'),'America/Chicago').to-feedTodayRange(Date.parse('2026-03-08T18:00:00Z'),'America/Chicago').from,23*3600000);
assert.equal(feedTodayRange(Date.parse('2026-11-01T18:00:00Z'),'America/Chicago').to-feedTodayRange(Date.parse('2026-11-01T18:00:00Z'),'America/Chicago').from,25*3600000);
assert.equal(wantsFeedOverview('show me the most important news from today'),true);assert.equal(wantsFeedOverview('Hi'),false);assert.equal(wantsFeedOverview('Only web sources for the latest news'),false);assert.equal(wantsFeedOverview('Important news from 2019'),false);
assert.equal(feedSearchInput.safeParse({overview:true}).success,true);assert.equal(feedSearchInput.safeParse({}).success,false);assert.equal(feedSearchInput.safeParse({overview:true,from:'2026-10-13T00:00:00Z'}).success,false);
const dated=feedSearchInput.parse({query:'energy',from:'2026-10-13',to:'2026-10-14'});assert.equal(dated.overview,true,'Natural date-scoped queries need no extra overview flag');assert.deepEqual(feedPublicationRange(dated,now,'America/Chicago'),{from:day.from,to:day.to});
assert.equal(feedPublicationRange({from:'2026-11-01',to:'2026-11-02'},now,'America/Chicago').to-feedPublicationRange({from:'2026-11-01',to:'2026-11-02'},now,'America/Chicago').from,25*3600000);
assert.equal(feedPublicationRange({from:'2026-03-08',to:'2026-03-09'},now,'America/Chicago').to-feedPublicationRange({from:'2026-03-08',to:'2026-03-09'},now,'America/Chicago').from,23*3600000);
assert.equal(new Date(feedPublicationRange({from:'2026-10-13',to:'2026-10-14'},now,'Pacific/Kiritimati').from).toISOString(),'2026-10-12T10:00:00.000Z');
assert.equal(feedPublicationRange({from:'2026-10-13T00:00:00-05:00',to:'2026-10-14T00:00:00-05:00'},now,'Asia/Tokyo').from,day.from,'Timestamp offsets remain exact, independent of the operator zone');
assert.equal(feedPublicationRange({from:'2026-10-13',to:'2026-11-13'},now,'America/Chicago').to-feedPublicationRange({from:'2026-10-13',to:'2026-11-13'},now,'America/Chicago').from,31*86400000+3600000,'A 31-calendar-day window remains valid across the fall clock change');
for(const bounds of [{from:'2026-02-30',to:'2026-03-01'},{from:'2026-10-14',to:'2026-10-13'},{from:'2026-10-13',to:'2026-11-14'},{from:'2026-10-13T00:00:00',to:'2026-10-14T00:00:00'},{from:'',to:''}])assert.equal(feedSearchInput.safeParse({query:'energy',...bounds}).success,false);
assert.throws(()=>feedPublicationRange({from:'2026-10-13',to:'2026-10-13T04:00:00Z'},now,'America/Chicago'),/ordered/,'Mixed bounds are checked after applying the operator zone');
assert.equal(feedPublicationRange({from:'2026-10-13',to:'2026-10-13T06:00:00Z'},now,'America/Chicago').to-day.from,3600000);
assert.equal(feedSearchInput.safeParse({query:'energy',offset:24}).success,false,'Undated keyword searches cannot silently become a different paging mode');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'feed-overview-regression-')),file=path.join(root,'feed.sqlite');
try{
 const old=new Database(file);old.exec('CREATE TABLE feed_research_articles(id TEXT PRIMARY KEY,title TEXT NOT NULL,publisher TEXT NOT NULL,url TEXT NOT NULL,date TEXT NOT NULL,summary TEXT NOT NULL,image TEXT NOT NULL,seen_at INTEGER NOT NULL); CREATE VIRTUAL TABLE feed_research_fts USING fts5(id UNINDEXED,title,publisher,summary);');
 old.prepare('INSERT INTO feed_research_articles VALUES(?,?,?,?,?,?,?,?)').run('legacy','Recorded local policy','Publisher A','https://example.com/legacy','Tue, 13 Oct 2026 08:00:00 GMT','Retained public excerpt','',now);
 old.prepare('INSERT INTO feed_research_fts(rowid,id,title,publisher,summary) VALUES(1,?,?,?,?)').run('legacy','Recorded local policy','Publisher A','Retained public excerpt');old.close();
 const index=new FeedResearchSourceIndex(file);
 index.register([
  {id:'fresh',title:'Energy development',source:'Publisher A',link:'https://example.com/fresh',pubDate:'2026-10-13T16:00:00Z',contentSnippet:'Actual provider excerpt'},
  {id:'distinct',title:'Health development',source:'Publisher B',link:'https://example.com/distinct',pubDate:'2026-10-13T15:00:00Z'},
  {id:'duplicate',title:'Duplicate URL',source:'Publisher A',link:'https://example.com/fresh',pubDate:'2026-10-13T14:00:00Z'},
  {id:'overnight',title:'UTC date is still yesterday locally',source:'Publisher C',link:'https://example.com/overnight',pubDate:'2026-10-13T03:00:00Z'},
  {id:'future',title:'Future dated',source:'Publisher D',link:'https://example.com/future',pubDate:'2026-10-13T19:00:00Z'},
  {id:'missing',title:'Missing date',source:'Publisher D',link:'https://example.com/missing'},
  {id:'old',title:'Old article seen now',source:'Publisher D',link:'https://example.com/old',pubDate:'2026-09-21T10:00:00Z'},
 ]);
 assert.equal((await index.search('important news today',12,false,false)).length,0,'Natural-language overview terms need not appear in headlines');
 const first=(await index.overview(day.from,day.to,0,2,'',now));assert.equal(first.matchedArticles,3);assert.equal(first.indexedArticles,8);assert.equal(first.unknownPublicationDates,1);assert.equal(new Set(first.sources.map(s=>s.publisher)).size,2);
 const next=(await index.overview(day.from,day.to,first.nextOffset!,2,'',now));assert.equal(next.sources[0].id,'legacy');assert.equal(next.nextOffset,null);assert.match((await index.get('legacy'))!.date,/Tue/);assert.equal((await index.search('local policy',1,false))[0]?.id,'legacy','FTS identity survives migration');
 const range=feedPublicationRange(dated,now,'America/Chicago');assert.deepEqual((await index.overview(range.from,range.to,0,24,dated.query,now)).sources.map(s=>s.id),['fresh']);index.close();
 const reopened=new FeedResearchSourceIndex(file);assert.equal((await reopened.overview(day.from,day.to,0,24,'',now)).matchedArticles,3);reopened.close();
 const partialFile=path.join(root,'partial.sqlite'),partial=new Database(partialFile);partial.exec('CREATE TABLE feed_research_articles(id TEXT PRIMARY KEY,title TEXT NOT NULL,publisher TEXT NOT NULL,url TEXT NOT NULL,date TEXT NOT NULL,summary TEXT NOT NULL,image TEXT NOT NULL,seen_at INTEGER NOT NULL,published_at INTEGER); CREATE VIRTUAL TABLE feed_research_fts USING fts5(id UNINDEXED,title,publisher,summary);');
 partial.prepare('INSERT INTO feed_research_articles VALUES(?,?,?,?,?,?,?,?,?)').run('recover','Recoverable dated article','Publisher','https://example.com/recover','2026-10-13T09:00:00Z','Retained excerpt','',now,null);partial.prepare('INSERT INTO feed_research_fts(rowid,id,title,publisher,summary) VALUES(1,?,?,?,?)').run('recover','Recoverable dated article','Publisher','Retained excerpt');partial.close();
 const recovered=new FeedResearchSourceIndex(partialFile);assert.equal((await recovered.overview(day.from,day.to,0,24,'',now)).sources[0].id,'recover','An unfinished old publication-column backfill resumes without losing FTS/source identity');recovered.close();

}finally{fs.rmSync(root,{recursive:true,force:true});}
console.log('Feed overview preserves old data/FTS, parses RFC/ISO publication dates, respects DST/local days, excludes unknown/future arrivals, diversifies publishers and paginates exact source identities.');
