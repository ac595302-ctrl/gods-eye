import assert from 'node:assert/strict';
import {validateNodeScene} from '../src/components/nodeEngine/nodeScene';
import {computedLayerScene} from '../src/features/world-map/runtime/computedLayerScene';
import {MAX_LAYER_ROWS,applyLayerRule,defaultLayerRule,detectLayerColumns,layerCsv,layerDate,keptLayerFromRecord,layerHistogram,layerRowRange,layerView,parseLayerTable,readLayerRequest,sampleLayerCsv,type LayerColumns} from '../src/features/world-map/runtime/computedLayer';

const NOW=Date.UTC(2026,0,1);
const byValueStart=()=>({measure:5,mode:'value',filters:[],order:'desc'}) as const as any;
const csv=`address,county,lat,lng,last_roof,value
"1 Oak St, Largo",Pinellas,27.9,-82.8,2008,100
2 Elm St,Pinellas,27.91,-82.81,2020,300
3 Ash St,Hillsborough,28.0,-82.4,1999,200
4 Fir St,Pinellas,bad,-82.8,2001,50
5 Yew St,Pinellas,27.92,-82.82,,75`;
const table=parseLayerTable(csv,'permits.csv');
assert.equal(table.rows.length,5);
assert.equal(table.rows[0][0],'1 Oak St, Largo','a quoted comma stays in its field');
const columns=detectLayerColumns(table) as LayerColumns;
assert.equal(columns.lat,2);assert.equal(columns.lng,3);assert.equal(columns.label,0);
assert.deepEqual(columns.dates,[4],'a named date column is a date');
assert.deepEqual(columns.numeric,[5],'a price is never a date');
assert.ok(columns.categories.includes(1));

// Delimiters in quoted headings do not select the format. The limit counts data rows, not line endings.
const quotedHeader=parseLayerTable('"Name; site; zone; phase; permit",latitude,longitude,year\nA,30,-97,2010\n','qualified.csv');
assert.deepEqual(quotedHeader.headers,['Name; site; zone; phase; permit','latitude','longitude','year']);
assert.equal((detectLayerColumns(quotedHeader) as LayerColumns).lat,1);
const exactLimit='name,lat,lng,value\n'+'Row,30,-97,3\n'.repeat(MAX_LAYER_ROWS);
assert.equal(parseLayerTable(exactLimit,'at-cap.csv').truncated,false);
const beyondLimit=parseLayerTable(exactLimit+'Another,31,-96,4','above-cap.csv');
assert.equal(beyondLimit.rows.length,MAX_LAYER_ROWS);
assert.equal(beyondLimit.truncated,true);

// Nothing is guessed: no coordinates, no layer.
assert.match((detectLayerColumns(parseLayerTable('address,value\n1 Oak,3','a.csv')) as any).problem,/latitude and longitude/);
assert.match((detectLayerColumns(parseLayerTable('lat,lng,name\n1,2,x','a.csv')) as any).problem,/numbers or dates/);
assert.match((detectLayerColumns(parseLayerTable('lat,lng','a.csv')) as any).problem,/no rows/);
assert.ok(Number.isNaN(layerDate('250000')));assert.equal(layerDate('2008'),Date.UTC(2008,0,1));

// Worked by hand against 1 Jan 2026: 2008 is 18 years, 2020 is 6, 1999 is 27.
const rule=defaultLayerRule(columns);
assert.equal(rule.mode,'age');
const all=applyLayerRule(table,columns,rule,NOW);
assert.equal(all.total,5);assert.equal(all.unplaced,1,'bad coordinates are counted');assert.equal(all.unmeasured,1,'a missing date is counted, not assumed');
assert.deepEqual(all.points.map(point=>Math.round(point.value)),[27,18,6],'oldest first');
assert.equal(all.measureName,'Age of last roof');
assert.ok(all.points[0].tone<0,'the oldest reads warm');assert.ok(all.points[2].tone>0);

// A narrow rule keeps each place's colour: the same place reads the same before and after.
const narrow=applyLayerRule(table,columns,{...rule,min:15},NOW);
assert.deepEqual(narrow.points.map(point=>point.tone),all.points.slice(0,2).map(point=>point.tone));

// One rule, in plain words, updates the count.
const old=readLayerRequest('only Pinellas, older than 15 years, oldest first',table,columns,rule);
assert.equal(old.understood,true);assert.equal(old.rule.min,15);assert.deepEqual(old.rule.filters,[{column:1,value:'Pinellas'}]);
const found=applyLayerRule(table,columns,old.rule,NOW);
assert.deepEqual(found.points.map(point=>point.label),['1 Oak St, Largo']);
const limited=readLayerRequest('top 2',table,columns,rule);assert.equal(applyLayerRule(table,columns,limited.rule,NOW).points.length,2);
const newest=readLayerRequest('newest first',table,columns,rule);assert.equal(applyLayerRule(table,columns,newest.rule,NOW).points[0].label,'2 Elm St');
assert.equal(readLayerRequest('use last roof',table,columns,byValueStart()).rule.mode,'age','spoken names match column names');
const byValue=readLayerRequest('use value at least 150',table,columns,rule);
assert.equal(byValue.rule.mode,'value');assert.equal(byValue.rule.min,150);
assert.deepEqual(applyLayerRule(table,columns,byValue.rule,NOW).points.map(point=>point.value),[300,200]);
const under=readLayerRequest('under 10',table,columns,rule);assert.equal(under.rule.max,10);
const unknown=readLayerRequest('is this a nice street?',table,columns,rule);assert.equal(unknown.understood,false);assert.deepEqual(unknown.rule,rule);
assert.deepEqual(readLayerRequest('clear',table,columns,old.rule).rule,rule,'clear returns to the start');

// The export keeps the row and neutralises spreadsheet formulas.
const out=layerCsv(parseLayerTable('name,lat,lng,value\n=SUM(1),1,2,3','x.csv'),[{id:'a',label:'x',lat:1,lng:2,value:3,tone:0,row:0}],'value');
assert.match(out,/'=SUM\(1\)/);
assert.match(layerCsv(table,found.points,'Age').split('\n')[1],/^\d+\.\d+,"1 Oak St, Largo",Pinellas/);

// The sample is repeatable and works end to end.
const sample=parseLayerTable(sampleLayerCsv(),'sample',{sample:true});
assert.equal(sample.rows.length,900);assert.equal(sampleLayerCsv(),sampleLayerCsv());assert.equal(sample.sample,true);
const sampleColumns=detectLayerColumns(sample) as LayerColumns;
assert.deepEqual(sampleColumns.dates.length,1);
assert.ok(applyLayerRule(sample,sampleColumns,{...defaultLayerRule(sampleColumns),min:15},NOW).matched<900);
// The spread counts every value once, at any size, and a single value has no spread.
const bins=layerHistogram([0,1,2,3,4,5,6,7,8,9,10,11,12],4);assert.equal(bins.reduce((sum,bin)=>sum+bin.count,0),13);assert.equal(bins[3].count,4);
assert.deepEqual(layerHistogram([41,41,41,42,42]),[],'two filled bars are not a chart');
assert.deepEqual(layerHistogram([5]),[]);assert.deepEqual(layerHistogram([5,5]),[]);
assert.equal(layerHistogram(Array.from({length:200000},(_,index)=>index)).reduce((sum,bin)=>sum+bin.count,0),200000);
// The first view holds every point: 1 degree of latitude is about 111 km, doubled for margin.
const view=layerView([{lat:27,lng:-82},{lat:28,lng:-82}])!;assert.equal(view.lat,27.5);assert.equal(view.lng,-82);assert.equal(view.range,222000);
assert.equal(layerView([{lat:1,lng:1}])!.range,3000);
assert.equal(layerRowRange(3000),1500,'a local table goes in close');assert.equal(layerRowRange(18_000_000),400_000,'a world table keeps its context');assert.equal(layerView([]),null);
// The Node Engine draws the table without adding to it.
const scene=computedLayerScene(table,columns,all);
assert.deepEqual(validateNodeScene(scene),[]);
assert.equal(scene.nodes.length,3,'one node per placed, measured row');
assert.equal(scene.nodes[0].label,'3 Ash St');assert.equal(scene.nodes[0].ref.id,'permits.csv:row:2');
assert.ok(scene.nodes[0].details.some(([name,value])=>name==='County'&&value==='Hillsborough'),'a node opens to its own row');
assert.deepEqual(scene.formations.map(formation=>formation.id),['place','measure','group']);
assert.equal(scene.formations[2].label,'By county');
// Ash St is north-east of Oak St and that stays true on screen, with real proportions.
const place=scene.formations[0].positions;
assert.ok(place[0]>place[3]&&place[1]>place[4],'north and east are kept');
const eastWest=(-82.4+82.81)*Math.cos(27.95*Math.PI/180),northSouth=28-27.9;
assert.ok(Math.abs((place[0]-place[3])-(-82.4+82.8)*Math.cos(27.95*Math.PI/180)/Math.max(eastWest,northSouth)*2.4)<1e-3,'a longitude degree shrinks by latitude');
assert.ok(place[2]>place[5],'older stands taller');
const oneGroup=computedLayerScene(table,columns,applyLayerRule(table,columns,{...rule,filters:[{column:1,value:'Pinellas'}]},NOW));
assert.deepEqual(oneGroup.formations.map(formation=>formation.id),['place','measure'],'one group has nothing to compare');
assert.equal(computedLayerScene(sample,sampleColumns,applyLayerRule(sample,sampleColumns,defaultLayerRule(sampleColumns),NOW)).source,'Made-up sample data');
// A real feed's shape (USGS): a month of events reads in days, and its generic time column just says Age.
const feed=parseLayerTable('time,latitude,longitude,mag,place,net\n2025-12-02T00:00:00.000Z,61.2,-148.1,1.2,"45 km ESE of Knik River, Alaska",ak\n2025-12-31T00:00:00.000Z,8.1,-80.2,7.7,Panama,us\n','all_month.csv');
const feedColumns=detectLayerColumns(feed) as LayerColumns;
assert.deepEqual(feedColumns.dates,[0]);assert.equal(feed.headers[feedColumns.label],'place');
const feedRule=defaultLayerRule(feedColumns),feedAll=applyLayerRule(feed,feedColumns,feedRule,NOW);
assert.equal(feedAll.unit,'days');assert.equal(feedAll.measureName,'Age');
assert.deepEqual(feedAll.points.map(point=>Math.round(point.value)),[30,1]);
const lastWeek=readLayerRequest('newer than 1 week',feed,feedColumns,feedRule,NOW);assert.equal(lastWeek.rule.max,7,'a week is seven days, not one');
const tenDays=readLayerRequest('older than 10 days',feed,feedColumns,feedRule,NOW);
assert.equal(tenDays.rule.min,10);assert.deepEqual(tenDays.changes,['At least 10 days']);
assert.equal(applyLayerRule(feed,feedColumns,tenDays.rule,NOW).matched,1);
const twoYears=readLayerRequest('older than 2 years',table,columns,rule,NOW);assert.equal(twoYears.rule.min,2);
const inDays=readLayerRequest('older than 1 year',feed,feedColumns,feedRule,NOW);assert.equal(inDays.rule.min,365.25,'a spoken unit converts to the table\'s');
const mag=readLayerRequest('mag over 6',feed,feedColumns,feedRule,NOW);
assert.equal(applyLayerRule(feed,feedColumns,mag.rule,NOW).points[0].label,'Panama');
// A kept layer comes back from its record, and a damaged record doesn't become made-up dots.
const kept=keptLayerFromRecord({content:{title:'2 places from a.csv',summary:'2 of 3 match',measure:'Age of roof',unit:'yrs',matched:2,rule:{mode:'age'},points:[{label:'Old',lat:27,lng:-82,value:30},{label:'New',lat:28,lng:-81,value:10},{label:'Broken',lat:999,lng:-81,value:5},{label:'No value',lat:1,lng:1}]}})!;
assert.deepEqual(kept.points.map(point=>point.label),['Old','New']);assert.equal(kept.unit,'yrs');assert.equal(kept.title,'2 places from a.csv');
assert.ok(kept.points[0].tone<0&&kept.points[1].tone>0,'older reads warm, as it did when kept');
assert.equal(keptLayerFromRecord({content:{points:[]}}),null);assert.equal(keptLayerFromRecord('nope'),null);assert.equal(keptLayerFromRecord({content:{points:[{lat:'x'}]}}),null);
console.log('A computed layer places only what the table states and changes by plain rules.');
