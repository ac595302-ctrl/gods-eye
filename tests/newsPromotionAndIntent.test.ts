import assert from 'node:assert/strict';
import {isPromotionalNews,editorialFirst} from '../src/shared/newsPromotion';
import {isStoryImage} from '../src/shared/newsStoryImage';
import {isFocusedNewsFollowup,requestsInvestigationReport} from '../src/shared/newsResearchIntent';
const promos=['Adorama Camera Coupon Codes & Promo Codes: October 2026','Mint Mobile Discounts for October 2026','Mattress Firm Coupons: Save up to $700','30% Off Canon Promo Codes | October 2026','Use a sportsbook bonus code to get $1,500 in bonus bets for the weekend games'];
for(const title of promos)assert.equal(isPromotionalNews({title}),true,title);
for(const title of ['Investigators uncover coupon fraud','The bond coupon market faces a shock','Court bans misleading coupon codes','Discounts reshape retail strategy','Bank bonus season starts as traders wait for year-end pay'])assert.equal(isPromotionalNews({title}),false,title);
assert.equal(isPromotionalNews({title:'Camera offers',url:'https://www.wired.com/coupons/store'}),true);
const rows=[{id:1,title:promos[0]},{id:2,title:'A semiconductor earnings report'},{id:3,title:promos[1]},{id:4,title:'Regional government announces an election'}];
assert.deepEqual(editorialFirst(rows).map(row=>row.id),[2,4,1,3]);assert.equal(rows[0].id,1);
for(const question of ['update?','any updates?','what has changed?'])assert.equal(isFocusedNewsFollowup(question,1),true);
assert.equal(isFocusedNewsFollowup('update?',0),false);assert.equal(isFocusedNewsFollowup('What are the top news stories today?',1),false);
assert.equal(requestsInvestigationReport('update?'),false);assert.equal(requestsInvestigationReport('Create an investigation report about the selected story.'),true);assert.equal(requestsInvestigationReport('Do not create an investigation report'),false);
assert.equal(isStoryImage('https://npr.example/assets/npr-logo.png'),false);assert.equal(isStoryImage('https://npr.example/photos/alberta.jpg'),true);
assert.equal(isStoryImage('https://cdn.example/wp-content/uploads/2026/12/C0023.mp4'),false);assert.equal(isStoryImage('https://cdn.example/wp-content/uploads/2026/12/bird-sound.m4a?x=1'),false,'a sound file is no picture');
console.log('Promotional listings rank after reporting; focused updates and optional report intent remain distinct.');

const {FeedResearchSourceIndex}=await import('../src/features/ask-ai/server/research/feedSources');
const index=new FeedResearchSourceIndex(':memory:');const now=Date.now();
try{index.register(rows.map(row=>({...row,id:String(row.id),source:row.id%2?'Wired':'News Desk',link:'https://example.test/'+row.id,pubDate:new Date(now-(row.id%2?1000:900000)).toISOString()})));assert.deepEqual((await index.overview(now-86400000,now,0,4)).sources.map(source=>source.id),['2','4','1','3']);}finally{index.close();}
