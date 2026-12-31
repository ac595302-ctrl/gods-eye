import assert from 'node:assert/strict';
import {activityPins} from '../src/features/world-map/ui/activity/activityPins';
import {mapArticleSet} from '../src/features/world-map/runtime/mapArticleSet';
import type {Article} from '../src/store/useNewsStore';

const row = (id:string,link='') => ({id,title:'Report '+id,link,source:'Example',contentSnippet:'',pubDate:'',image:''} satisfies Article);
const first:Article = {...row('1','https://www.example.org/report?id=1&utm_medium=social'),canonicalArticleId:'canonical-one'};
const same = {...row('syndicated','https://another.example/'),canonicalArticleId:'canonical-one'};
const dup = row('duplicate','https://example.org/report?id=1#story');
const next = row('2','https://example.org/report?id=2');
const tail = Object.defineProperty(row('tail'),'link',{get:()=>{throw Error('inspected tail');}});
assert.deepEqual(mapArticleSet(0,[tail]),[]);
assert.deepEqual(mapArticleSet(2,[first,same],[dup,next,tail],[tail]),[first,next]);
next.link=dup.link;
assert.deepEqual(mapArticleSet(2,[first,next]),[first]);
assert.equal(mapArticleSet(2,[{...row('1'),title:'台北'},{...row('2'),title:'香港'}]).length,2);

const point = {id:'1',lat:60,lng:24,group:'Example',knots:null,course:null,seenAt:'2026-12-27T08:00:00Z'};
const many = Array.from({length:3500},(_,i)=>({...point,id:'a'+i,lat:59+(i%40)/25,lng:22+Math.floor(i/40)/18}));
const view = {range:175000,center:{lat:60,lng:24}};
const a=activityPins(many,view,true), b=activityPins(many,view,false);
assert.equal(a.length,40);
assert.equal(b.length,96);
assert.ok(b.every(p=>many.some(x=>x.lat===p.lat && x.lng===p.lng && x.id===p.id)));
assert.ok(a.some(p=>p.count>1));
assert.equal(activityPins([point],{...view,center:{lat:0,lng:0}},false).length,0);
const seam = {range:20000,center:{lat:0,lng:179.99}};
assert.equal(activityPins([{...point,lat:0,lng:-179.99}],seam,false).length,1);
console.log('Map display: canonical links, capped iteration, exact observed positions, seam and marker budgets passed.');
