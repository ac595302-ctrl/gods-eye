import assert from 'node:assert/strict';
import {dayLabel,daySpan,groupByDay,localDayKey,recentWindowRange} from '../src/shared/newsDays';

// F-194: news across many days. Day grouping keeps the list's own order and refuses to split a ranked list.
const now=new Date(2026,10,11,12,0,0);
const at=(day:number,hour=10)=>new Date(2026,10,day,hour).toISOString();
assert.equal(localDayKey(at(9)),'2026-11-09');assert.equal(localDayKey('nope'),null);assert.equal(localDayKey(''),null);
assert.equal(dayLabel('2026-11-11',now),'Today');assert.equal(dayLabel('2026-11-10',now),'Yesterday');assert.equal(dayLabel(null,now),'Date not recorded');
assert.match(dayLabel('2026-10-15',now),/Oct/);assert.match(dayLabel('2025-10-15',now),/2025/);
const items=[{id:'a',d:at(11,9)},{id:'b',d:at(11,8)},{id:'c',d:at(10)},{id:'d',d:at(15-0)},{id:'e',d:''}].slice(0,3).concat([{id:'f',d:new Date(2026,9,15).toISOString()},{id:'g',d:''}]);
const groups=groupByDay(items,item=>item.d,now)!;
assert.deepEqual(groups.map(group=>[group.label,group.items.map(item=>item.id).join('')]),[['Today','ab'],['Yesterday','c'],[dayLabel('2026-10-15',now),'f'],['Date not recorded','g']]);
assert.equal(groupByDay([{d:at(11)},{d:at(10)},{d:at(11)}],item=>item.d,now),null,'a ranked list that returns to an earlier day is not split into headed blocks');
const span=daySpan(items,item=>item.d);
assert.deepEqual(span.days,['2026-11-11','2026-11-10','2026-10-15']);assert.equal(span.undated,1);assert.equal(span.count('2026-11-11'),2);
assert.deepEqual(recentWindowRange(7,new Date('2026-11-11T12:00:00Z')),{publishedFrom:'2026-11-05',publishedTo:'2026-11-11'});
assert.deepEqual(recentWindowRange(1,new Date('2026-11-11T12:00:00Z')),{publishedFrom:'2026-11-11',publishedTo:'2026-11-11'});
console.log('News days: local day keys, plain labels, order-preserving groups, ranked lists not split, recent windows');
