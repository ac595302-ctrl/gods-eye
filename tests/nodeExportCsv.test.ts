import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {dataNodeIndices,hasDataNodes,nodesToCsv} from '../src/components/nodeEngine/exportNodesCsv';
import {tableScene} from '../src/features/neural-map/ui/nodeTableScene';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// A minimal RFC 4180 reader, written for this test, so the expectations do not reuse the writer's own escaping.
function parseCsv(text:string){const rows:string[][]=[];let row:string[]=[],field='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];
  if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';i++;}else if(c==='"')quoted=false;else field+=c;continue;}
  if(c==='"')quoted=true;else if(c===','){row.push(field);field='';}else if(c==='\r'){}else if(c==='\n'){row.push(field);rows.push(row);row=[];field='';}else field+=c;}
 return rows;}

// A table: one row per data node, with its evidence id and every arrangement's position.
const table=tableScene(['name,region,revenue,margin','Acme,"North, East",120,0.2','=HYPERLINK("x"),South,80,0.1','Initech,North,45,0.3'].join('\n'),'sales.csv')!;
assert.ok(table&&hasDataNodes(table),'a table scene is data-backed');
const out=nodesToCsv(table),rows=parseCsv(out.csv);
assert.equal(out.rows,3);assert.equal(rows.length,4,'a header and one row per table row');
const header=rows[0];
assert.deepEqual(header.slice(0,6),['node_id','label','group','kind','evidence_id','tone']);
assert.equal(header.at(-1),'details');
assert.equal((header.length-7)%3,0,'x, y and z for each arrangement');
assert.equal((header.length-7)/3,table.formations.length,'every arrangement is exported');
const acme=rows.find(row=>row[1]==='Acme')!;
assert.equal(acme[3],'observation');assert.ok(acme[4].startsWith('sales.csv'),`evidence id names the source (${acme[4]})`);
assert.equal(out.withEvidence,3,'every table row carries an evidence id');
// A label that a spreadsheet would run as a formula is kept as text.
assert.ok(rows.some(row=>row[1]==='\'=HYPERLINK("x")'),'formula-like text is prefixed with an apostrophe');
// Positions round-trip from the arrangement the scene holds.
const index=table.nodes.findIndex(node=>node.label==='Acme'),first=table.formations[0];
assert.equal(Number(acme[6]),Number(first.positions[index*3].toPrecision(7)));
assert.ok(rows.some(row=>row.includes('North, East'))||rows.some(row=>row.join(',').includes('North, East')),'a comma inside a value survives quoting');

// A solid construct: millions of sampled surface nodes are never rows; its one evidence-backed point is.
const spec=nodeSceneSpecSchema.parse({version:1,title:'Mixed',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'Body'}],links:[],
 arrangements:[{id:'a',label:'As built',description:'x',axes:[{label:'u'}],layout:'as-built'}],
 parts:[{id:'shell',label:'Shell',group:'g',shape:'sphere',size:[2,2,2],at:[0,0,0],count:5000,details:[]}],
 points:[{id:'sensor',label:'Sensor',group:'g',at:[0,1.2,0],evidenceId:'doc-7',details:[['Reading','42 kPa']]},{id:'decor',label:'Decoration',group:'g',at:[0,-1.2,0],details:[]}]});
const solid=buildSceneFromSpec(spec,{sourceCoordinates:true,evidenceIds:new Set(['doc-7'])});
const dataRows=dataNodeIndices(solid);
const solidCsv=parseCsv(nodesToCsv(solid).csv);
assert.equal(dataRows.length,1,'of 5,000 surface samples and two points, only the evidence-backed point is a data node');assert.equal(solidCsv.length,2,'header and the one point');
{const sensor=solidCsv[1];assert.equal(sensor[0],'sensor#5000');assert.equal(sensor[3],'record');assert.equal(sensor[4],'doc-7');assert.match(sensor.at(-1)!,/Reading: 42 kPa/);}
// An illustration with no supplied data has nothing to export as data.
const illustration=buildSceneFromSpec({...spec,points:[]},{sourceCoordinates:true});
assert.equal(hasDataNodes(illustration),false);assert.equal(nodesToCsv(illustration).rows,0);
console.log('nodeExportCsv ok',dataRows.length);

// Leading whitespace/newlines must not hide spreadsheet formulas; literal quotes
// and multiline descriptions must still round-trip as a single cell.
for(const label of [' =1+1','\n=1+1','\u00a0@SUM(A1)','\tvalue','+1','-1']){
 const special={...table,nodes:table.nodes.map((n,i)=>i? n:{...n,label,details:[['Quoted','say "hello"\nnext line']] as Array<[string,string]>})};
 const parsed=parseCsv(nodesToCsv(special).csv);assert.equal(parsed[1][1],"'"+label);assert.equal(parsed[1].at(-1),'Quoted: say "hello"\nnext line');
}
