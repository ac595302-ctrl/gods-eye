import assert from 'node:assert/strict';
import {askMapHudModel} from '../src/features/world-map/runtime/askMapHudModel';

/** Ask Map's full view is built from the captured snapshot only: kinds, signals, hourly counts, publishers, questions. */
const captured=Date.UTC(2026,10,29,12,30);
const iso=(hoursAgo:number)=>new Date(captured-hoursAgo*3_600_000).toISOString();
const model=askMapHudModel({camera:null,notices:[],
 layers:[{id:'newsWorld',name:'World',enabled:true,loaded:40},{id:'earthquakes',name:'Earthquakes',enabled:true,loaded:12},{id:'firms',name:'Active fires',enabled:false,loaded:90},{id:'cctv',name:'Cameras',enabled:true,loaded:0}],
 points:[
  {id:'a',title:'M 5.1 - near Lima',lat:-12,lng:-77,layerId:'earthquakes',source:'USGS',date:iso(1)},
  {id:'b',title:'Summit opens in Geneva',lat:46,lng:6,layerId:'newsWorld',source:'Reuters',date:iso(0.2),image:'https://img.test/b.jpg'},
  {id:'c',title:'Old story',lat:0,lng:0,layerId:'newsWorld',source:'Reuters',date:iso(30)},
  {id:'d',title:'Undated',lat:1,lng:1,layerId:'newsWorld'},
 ]},captured);
assert.equal(model.records,4);assert.equal(model.layersOn,2,'a layer that is off or empty is not counted as on');assert.equal(model.layersTotal,4);
assert.deepEqual(model.kinds,[{kind:'stories',label:'Stories',value:3},{kind:'events',label:'Events',value:1}],'kinds with none are left out');
assert.deepEqual(model.signals.map(signal=>signal.id),['b','a','c'],'newest first; undated records are not signals (a small earthquake is not one either: mapResearchRows)');
assert.equal(model.signalTotal,3);
assert.equal(model.dated,2,'only dated records in the 24 hours before capture');
assert.equal(model.hours[23],1);assert.equal(model.hours[22],1);assert.equal(model.hours.reduce((sum,value)=>sum+value,0),2);
assert.equal(model.storyHours[23],1);assert.equal(model.storyHours[22],0,'the earthquake is an event, not a story');
assert.deepEqual(model.publishers,[{label:'Reuters',value:2}],'publishers come from stories only (USGS reports an event)');
assert.deepEqual(model.questions,['What is happening in this view right now?','Summarize the World records on the map.','How do World and Earthquakes relate here?']);
assert.equal(model.near,null,'without a camera nothing is counted as near');

// Cameras (owner, 29 Nov 2026: London's cameras dominated four cards): many cameras are one "Places" kind, never a
// publisher, a signal or a question's subject.
const cams=askMapHudModel({camera:null,notices:[],
 layers:[{id:'cctv',name:'London · TfL',enabled:true,loaded:900},{id:'austinMobilityCams',name:'Austin Mobility',enabled:true,loaded:300},{id:'newsWorld',name:'World',enabled:true,loaded:20},{id:'earthquakes',name:'Earthquakes',enabled:true,loaded:5}],
 points:[...Array.from({length:6},(_,i)=>({id:'c'+i,title:'Cam '+i,lat:51,lng:0,layerId:i<4?'cctv':'austinMobilityCams',source:'cctv'})),
  {id:'n1',title:'Story',lat:1,lng:1,layerId:'newsWorld',source:'Reuters',date:iso(2)},{id:'n2',title:'Story 2',lat:1,lng:1,layerId:'newsWorld',source:'AP',date:iso(3)},{id:'q1',title:'Quake',lat:2,lng:2,layerId:'earthquakes',source:'USGS',date:iso(3)}]},captured);
assert.deepEqual(cams.kinds.map(kind=>[kind.kind,kind.value]),[['stories',2],['events',1],['places',6]]);
assert.deepEqual(cams.publishers.map(row=>row.label),['AP','Reuters']);
assert.ok(cams.signals.every(signal=>!signal.id.startsWith('c')),'cameras are never signals');
assert.equal(cams.questions[1],'Summarize the World records on the map.','the largest reporting layer, not the largest camera group');
assert.equal(cams.questions[2],'How do World and Earthquakes relate here?');

// A publisher's time that has not come yet is not the newest signal; five stories make the question about places.
const ahead=askMapHudModel({camera:null,notices:[],layers:[{id:'newsWorld',name:'World',enabled:true,loaded:6}],
 points:[{id:'soon',title:'Scheduled',lat:1,lng:1,layerId:'newsWorld',source:'A',date:iso(-1)},...Array.from({length:5},(_,i)=>({id:'p'+i,title:'Story '+i,lat:i,lng:i,layerId:'newsWorld',source:'B',date:iso(i+1)}))]},captured);
assert.equal(ahead.signals[0].id,'p0');
assert.ok(ahead.questions.includes('Which places have the most reporting, and what is it about?'));
assert.ok(ahead.questions.every(question=>!question.includes('Story')),'no headline is put into a question');

// A regional view counts the records within about the range of the view centre.
const regional=askMapHudModel({camera:{lat:46.2,lng:6.15,range:40_000},notices:[],layers:[{id:'newsWorld',name:'World',enabled:true,loaded:3}],
 points:[{id:'g',title:'Geneva',lat:46.2,lng:6.14,layerId:'newsWorld'},{id:'l',title:'Lausanne',lat:46.52,lng:6.63,layerId:'newsWorld'},{id:'t',title:'Tokyo',lat:35.7,lng:139.7,layerId:'newsWorld'}]},captured);
assert.equal(regional.records,3);assert.equal(regional.nearKm,40);assert.equal(regional.near,1,'Lausanne (about 50 km) and Tokyo are outside 40 km');
assert.equal(askMapHudModel({camera:{lat:0,lng:0,range:20_000_000},notices:[],layers:[],points:[]},captured).near,null,'from orbit no radius is given');

// Nothing captured yet: an empty, honest model.
const empty=askMapHudModel(null,captured);
assert.equal(empty.records,0);assert.deepEqual(empty.kinds,[]);assert.deepEqual(empty.signals,[]);assert.equal(empty.questions.length,2);
console.log('askMapHudModel: ok');
