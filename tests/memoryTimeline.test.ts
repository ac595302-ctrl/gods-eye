import assert from 'node:assert/strict';
import {memoryTimeline,timelineDate} from '../src/shared/memoryTimeline';

// Unified Memory timeline: each record's own best date, labelled by kind; nothing borrowed or guessed.
const record=(id:string,kind:string,subtype:string,metadata:Record<string,unknown>,createdAt='2026-11-09T10:00:00Z')=>({id,displayLabel:id,kind,subtype,metadata,createdAt}) as any;
assert.deepEqual(timelineDate(record('a','event','event',{eventTime:'2026-11-01',publishedAt:'2026-11-02T08:00:00Z'})),{time:Date.parse('2026-11-01'),precision:'day',dateKind:'happened'},'event time wins over publication');
assert.deepEqual(timelineDate(record('b','evidence','news_article',{article:{pubDate:'2026-11-03T09:30:00Z'}})),{time:Date.parse('2026-11-03T09:30:00Z'),precision:'instant',dateKind:'published'});
assert.equal(timelineDate(record('c','entity','person',{}))!.dateKind,'saved');
assert.equal(timelineDate(record('d','entity','person',{eventTime:'soon'},'not a date')),null);
const view=memoryTimeline([record('a','event','event',{eventTime:'2026-11-01'}),record('b','evidence','news_article',{publishedAt:'2026-11-03T09:30:00Z'}),record('c','entity','person',{}),record('d','entity','person',{},'bad')]);
assert.deepEqual(view.items.map(item=>[item.id,item.lane,item.dateKind]),[['a','events','happened'],['b','sources','published'],['c','people','saved']]);
assert.equal(view.undated,1);
assert.deepEqual(view.lanes.map(lane=>lane.id),['events','people','sources'],'only lanes with records, in a fixed order');
assert.deepEqual(view.kinds,{happened:1,published:1,saved:1});
assert.equal(view.range!.start,Date.parse('2026-11-01'));
console.log('Memory timeline: own dates by kind (happened > published > saved), undated counted, fixed lanes');
const {timelineDatesFor}=await import('../src/shared/memoryTimelineDates');
// A source record and an event use their own source's dates; a person first seen in an article does not.
assert.deepEqual(timelineDatesFor({id:'s',kind:'evidence',metadata:{}},{metadata:{publishedAt:'2026-11-08T10:00:00Z'}}),{id:'s',publishedAt:'2026-11-08T10:00:00Z'});
assert.deepEqual(timelineDatesFor({id:'p',kind:'entity',metadata:{}},{metadata:{publishedAt:'2026-11-08T10:00:00Z'}}),{id:'p'});
assert.deepEqual(timelineDatesFor({id:'e',kind:'event',metadata:{occurredAt:'2026-11-01'}},{metadata:{publishedAt:'bad'}}),{id:'e',eventTime:'2026-11-01'});
console.log('Memory timeline dates: own source dates for sources and events only');
