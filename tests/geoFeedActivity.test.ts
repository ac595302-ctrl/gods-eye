import assert from 'node:assert/strict';
import {geoFeedActivity} from '../src/features/world-map/runtime/geoFeedActivity';

/** Live Geo Feed activity: stories fall into their own UTC hour; breaking, older and undated stories are counted apart. */
const now=Date.UTC(2026,10,28,15,40),hour=3_600_000;
const at=(hoursAgo:number,minute=10)=>Date.UTC(2026,10,28,15-hoursAgo,minute);
const activity=geoFeedActivity([
 {timestamp:at(0),priority:'breaking',region:'europe'},
 {timestamp:at(0,35),priority:'normal',region:'europe'},
 {timestamp:at(2),priority:'high',region:'africa'},
 {timestamp:at(23),priority:'normal',region:'global'},
 {timestamp:at(24),priority:'normal',region:'europe'}, // before the window
 {timestamp:Number.NaN,priority:'normal',region:'europe'}, // no time
 {timestamp:now+2*hour,priority:'normal',region:'europe'}, // later than this hour
],now);
assert.equal(activity.hours.length,24);
assert.equal(activity.hours[23].start,Date.UTC(2026,10,28,15));
assert.equal(activity.hours[0].start,Date.UTC(2026,10,27,16));
assert.deepEqual(activity.hours[23],{start:Date.UTC(2026,10,28,15),total:2,breaking:1});
assert.equal(activity.hours[21].total,1);
assert.equal(activity.hours[0].total,1,'23 hours ago is the first bar');
assert.equal(activity.inWindow,4);assert.equal(activity.breaking,1);assert.equal(activity.older,1);
assert.equal(activity.peak?.start,Date.UTC(2026,10,28,15));
assert.deepEqual(activity.regions,[{region:'europe',count:2},{region:'africa',count:1}],'global is not a region on the chart');
// A story whose publisher gave no date has only its receipt time: it is not placed in an hour (19 Dec 2026).
assert.equal(geoFeedActivity([{timestamp:now,priority:'breaking',region:'europe',recordDate:null}],now).inWindow,0);
// Nothing located: every bar is zero and there is no peak.
const empty=geoFeedActivity([],now);
assert.equal(empty.inWindow,0);assert.equal(empty.peak,null);assert.ok(empty.hours.every(item=>item.total===0));
console.log('geoFeedActivity: ok');
