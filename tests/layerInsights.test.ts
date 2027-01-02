import assert from 'node:assert/strict';
import {aircraftInsight,binBy,cameraInsight,countBy,countryGroupInsight,datasetInsight,fireInsight,newsInsight,populationInsight,quakeInsight} from '../src/features/world-map/runtime/layerInsights';

/** Layer insight: counts come only from the loaded records; bins, top lists and items follow them exactly. */
assert.deepEqual(countBy([{k:'a'},{k:'b'},{k:'a'},{k:null},{k:'c'}],row=>row.k,2),[{label:'a',value:2},{label:'b',value:1},{label:'Other',value:1,aggregate:true}]);
assert.deepEqual(binBy([0.5,2.5,2.9,4.1,7,Number.NaN,-3],[0,2,4],['0–2','2–4','4+']).map(row=>row.value),[1,2,2],'NaN and values under the first edge are not counted');

const now=Date.UTC(2026,10,29,12);
const quakes=quakeInsight([{id:'a',mag:1.2,title:'M 1.2',lat:1,lng:2,timestamp:now-30*60_000},{id:'b',mag:5.4,title:'M 5.4 - Chile',lat:-30,lng:-71,timestamp:now-3*3600_000,url:'https://x.test'},{id:'c',mag:null,title:'Unknown',lat:0,lng:0}],now);
assert.deepEqual(quakes.figures.map(figure=>figure.value),['3','M 5.4','1']);
assert.deepEqual(quakes.bars!.rows.map(row=>row.value),[1,0,0,0,1,0]);
assert.equal(quakes.items![0].title,'M 5.4 - Chile');assert.equal(quakes.items![0].detail,'M 5.4 · 3 h ago');
assert.deepEqual(quakes.items![0].info,{name:'M 5.4 - Chile',lat:-30,lng:-71,summary:'Magnitude: 5.4',spots:['Earthquake'],url:'https://x.test'},'an item opens the same card as the marker');
assert.equal(quakes.items!.length,2,'a quake without a magnitude is not ranked');

const fires=fireInsight([{id:'1',confidence:'h',frp:80,lat:1,lng:1,title:'F1'},{id:'2',confidence:'n',frp:3,lat:2,lng:2,title:'F2'},{id:'3',confidence:'l',lat:3,lng:3,title:'F3'}]);
assert.deepEqual(fires.figures.map(figure=>figure.value),['3','1','80 MW']);
assert.deepEqual(fires.bars!.rows,[{label:'High',value:1},{label:'Nominal',value:1},{label:'Low',value:1}]);

const outages=countryGroupInsight([{country:'IR',count:3,ongoing:1,causes:['POWER_OUTAGE','CABLE_CUT']},{country:'PK',count:1,ongoing:0,causes:['CABLE_CUT']}],'outage');
assert.deepEqual(outages.figures.map(figure=>figure.value),['4','2','1']);
assert.deepEqual(outages.items!.map(item=>item.title),['cable cut','power outage']);

const air=aircraftInsight([{alt:0,country:'US'},{alt:11000,country:'US'},{alt:null,country:'DE'},{alt:5000,country:'US'}],false);
assert.deepEqual(air.figures.map(figure=>figure.value),['4','2','2']);
assert.deepEqual(air.bars!.rows.map(row=>row.value),[1,0,1,0,1,0],'unknown altitude is not placed in a band');

const cams=cameraInsight([{id:'a',name:'A',lat:1,lng:1,image:'https://cam.test/a.jpg',info:{name:'A'}},{id:'b',name:'B',lat:1,lng:1,image:null,info:{name:'B'}},{id:'c',name:'C',lat:1,lng:1,image:'javascript:alert(1)',info:{}}],'TfL JamCams');
assert.deepEqual(cams.figures.map(figure=>figure.value),['3','1']);assert.deepEqual(cams.media!.map(item=>item.id),['a'],'only http(s) stills are media');
assert.equal(cams.figures[1].label,'Still links','a link is not evidence of current imagery');
assert.deepEqual(cams.items!.map(item=>item.id),['b','c'],'no-link cameras remain accessible');
const failedCamera = {id:'d',name:'Offline camera',lat:1,lng:1,image:'https://cam.test/d.jpg',info:{publicTrafficCamera:{status:'Offline',providerLabel:'Fixture DOTr'}}};
const unavailable = cameraInsight([failedCamera],'Public camera network');
assert.deepEqual(unavailable.media,[]);
assert.equal(unavailable.items![0].detail,'Fixture DOTr · Offline');
assert.equal(unavailable.items![0].info,failedCamera.info);

const plants=datasetInsight('power-plants',[{id:'p1',label:'Big Hydro',lat:1,lng:1,kind:'hydro',size:2000,year:1990,country:'BR'},{id:'p2',label:'Solar',lat:1,lng:1,kind:'solar',size:50,year:null,country:'BR'},{id:'p3',label:'No size',lat:1,lng:1,kind:'gas',size:null,year:null,country:null}],120,'MW','WRI');
assert.deepEqual(plants.figures.map(figure=>figure.value),['120','3','3']);
assert.deepEqual(plants.facts,[{label:'Reported capacity of shown plants',value:'2,050 MW'}]);
assert.equal(plants.items![0].title,'Big Hydro');assert.equal(plants.items![0].detail,'2,000 MW · 1990 · BR');
assert.match(plants.note,/3 of 120/);

const news=newsInsight([{id:'n1',title:'A',source:'S',locationName:'Paris',lat:1,lng:1,timestamp:now-3600_000,priority:'breaking',image:'https://img.test/a.jpg'},{id:'n2',title:'B',source:'S',locationName:'Paris',lat:1,lng:1,timestamp:now-3*86_400_000,priority:'normal'}],image=>image||null,now);
assert.deepEqual(news.figures.map(figure=>figure.value),['2','1','1']);
assert.deepEqual(news.media!.map(item=>item.id),[]);assert.deepEqual(news.items!.map(item=>item.id),['n1','n2']);
assert.equal(news.items![0].image,'https://img.test/a.jpg','the photo belongs to its report');
assert.deepEqual(news.bars!.rows,[{label:'Paris',value:2}]);
assert.equal(news.items![0].info.newsPointId,'n1');
const uncertain=newsInsight([
  {id:'undated',title:'Undated',source:'S',locationName:'Paris',lat:1,lng:1,timestamp:now,recordDate:null,priority:'normal'},
  {id:'future',title:'Future date',source:'S',locationName:'Paris',lat:1,lng:1,timestamp:now+8*3600_000,priority:'normal'},
  {id:'dated',title:'Dated',source:'S',locationName:'Paris',lat:1,lng:1,timestamp:now-1000,priority:'normal'},
],image=>image||null,now);
assert.equal(uncertain.figures[1].value,'1');
assert.equal(uncertain.items![0].id,'dated');
assert.match(uncertain.items![1].detail!,/Date not recorded/);
const population=populationInsight([{id:'a',lat:0,lng:0,size:1_000_100},{id:'b',lat:1,lng:2,size:100}],200);
assert.deepEqual(population.figures.map(figure=>figure.value),['2','200']);
assert.equal(population.facts![0].value,'1,000,200');
console.log('layerInsights: ok');
