import assert from 'node:assert/strict';
import {applyDayWindow,dayWindowStart,normalizeDayWindow,dayWindowLabel} from '../src/shared/newsDays';

const now=new Date(2026,10,11,15,0,0);
const at=(day:number,hour=9)=>new Date(2026,10,day,hour).toISOString();
const items=[{id:'today',d:at(11)},{id:'late-yesterday',d:at(10,23)},{id:'week',d:at(5)},{id:'old',d:at(1)},{id:'undated',d:''}];

assert.equal(dayWindowStart(1,now),'2026-11-11');
assert.equal(dayWindowStart(7,now),'2026-11-05');
assert.equal(dayWindowStart(null,now),null);

const one=applyDayWindow(items,item=>item.d,1,now);
assert.deepEqual(one.shown.map(item=>item.id),['today','undated'],'one day keeps today and the undated item, in list order');
assert.equal(one.hidden,3);assert.equal(one.undated,1);
assert.equal(one.widerStop,2,'the newest hidden item is from yesterday, so two days would show it');

const week=applyDayWindow(items,item=>item.d,7,now);
assert.deepEqual(week.shown.map(item=>item.id),['today','late-yesterday','week','undated']);
assert.equal(week.widerStop,14,'11 days old needs the 14-day stop');

const any=applyDayWindow(items,item=>item.d,null,now);
assert.equal(any.shown.length,5);assert.equal(any.hidden,0);

const ancient=applyDayWindow([{d:new Date(2026,6,1).toISOString()}],item=>item.d,1,now);
assert.equal(ancient.widerStop,null,'older than 30 days needs Any date');

assert.equal(normalizeDayWindow('7'),7);assert.equal(normalizeDayWindow('9'),2,'unknown stored values fall back to the two-day default');
// The default since 26 Nov 2026: today and yesterday, so just after midnight yesterday's reporting stays in view.
const justAfterMidnight=new Date(2026,10,11,0,13);
const two=applyDayWindow(items,item=>item.d,2,justAfterMidnight);
assert.deepEqual(two.shown.map(item=>item.id),['today','late-yesterday','undated'],'at 00:13 two days still shows yesterday 23:00');
assert.equal(dayWindowStart(2,justAfterMidnight),'2026-11-10');assert.equal(dayWindowLabel(2),'Today and yesterday');
assert.equal(normalizeDayWindow(null),null);assert.equal(dayWindowLabel(null),'Any date');assert.equal(dayWindowLabel(1),'Today');
console.log('newsDayWindow ok');
