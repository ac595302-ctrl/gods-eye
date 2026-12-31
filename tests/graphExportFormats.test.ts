import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { GRAPH_EXPORT_SCHEMA, parseGraphExportPacket, type GraphExportPacket } from '../src/platform/export/graph/graphExportPacket';
import { graphExportCsvZip, graphExportJson, graphExportTables, graphExportXlsx, graphTableCsv } from '../src/platform/export/graph/graphExportTables';
import { graphExportGraphMl, graphExportHtml } from '../src/platform/export/graph/graphExportMarkup';
import { graphExportFigure } from '../src/platform/export/graph/graphExportFigure';
import { findZipEntry,listZipEntries,readZipEntry } from '../src/features/world-map/server/datasets/zipEntries';

const source={sourceId:'source-a',version:'a'.repeat(16)};
const malicious='  =HYPERLINK("https://example.invalid","text") <script>alert(1)</script> & "語"';
const packet:GraphExportPacket={
  schema:GRAPH_EXPORT_SCHEMA,purpose:'local-export',title:'Authorized graph',
  scope:{origin:'neural-map',profile:'investigative',selection:'exact-selection',label:'Reviewed scope only',omissions:{nodes:1,relations:2,sources:0}},
  receipt:{proofDigest:'b'.repeat(64),graphRevision:7,policyFingerprint:'c'.repeat(64),authorizedAt:'2026-12-28T12:00:00.000Z',expiresAt:null,exportPolicy:'allowed',sensitivity:'internal'},
  nodes:[
    {objectId:'child',revision:1,title:malicious,kind:'entity',subtype:'person',reviewStatus:'unreviewed',epistemicClass:'observation',
      location:{lat:0,lng:2,basis:'recorded'},sourceIds:[source],originals:[]},
    {objectId:'parent',revision:2,title:'Parent',kind:'entity',subtype:'organization',reviewStatus:'verified',epistemicClass:'assertion',
      location:null,sourceIds:[source],originals:[]},
    {objectId:'isolated',revision:3,title:'Standalone node',kind:'entity',subtype:null,reviewStatus:'draft',epistemicClass:'assertion',sourceIds:[],originals:[]},
  ],
  relations:[
    {relationId:'rel-A',relationKey:'key-A',revision:4,sourceObjectId:'child',targetObjectId:'parent',
      direction:'directed',relationType:'member_of',label:'Member of',status:'verified',epistemicStatus:'asserted',validationStatus:'supported',
      basis:'source',scheme:null,validFrom:'2026',validFromPrecision:'year',validTo:null,sourceIds:[source],originals:[]},
    {relationId:'rel-B',relationKey:'key-B',revision:5,sourceObjectId:'parent',targetObjectId:'child',
      direction:'symmetric',relationType:'associated_with',label:'Draft peer',status:'draft',epistemicStatus:'provisional',validationStatus:'unreviewed',
      basis:'operator',scheme:null,validFrom:null,validTo:null,sourceIds:[],originals:[]},
  ],
  sources:[{...source,title:'Approved source',sourceApp:'global-feed',publishedAt:{value:'2026-12',precision:'month'}}],
};
const selected=parseGraphExportPacket(packet);
assert.deepEqual(JSON.parse(graphExportJson(packet)),selected);
assert.throws(()=>parseGraphExportPacket({...packet,purpose:'display'}),'a display receipt cannot serialize as export');
assert.throws(()=>parseGraphExportPacket({...packet,receipt:{...packet.receipt,exportPolicy:'prohibited'}}));
assert.throws(()=>parseGraphExportPacket({...packet,nodes:[{...packet.nodes[0],metadata:{denied:'DO_NOT_EXPORT'}},...packet.nodes.slice(1)]}));
assert.throws(()=>parseGraphExportPacket({...packet,nodes:[packet.nodes[0],packet.nodes[0]]}));
assert.throws(()=>parseGraphExportPacket({...packet,relations:[{...packet.relations[0],sourceObjectId:'excluded'}]}));
assert.throws(()=>parseGraphExportPacket({...packet,sources:[]}));
assert.throws(()=>graphExportXlsx({...packet,nodes:[{...packet.nodes[0],title:'line 1\r\nline 2'},...packet.nodes.slice(1)]}),/carriage returns/);
assert.throws(()=>parseGraphExportPacket({...packet,sources:[...packet.sources,{sourceId:'unselected',version:'d'.repeat(16)}]}));
assert.throws(()=>parseGraphExportPacket({...packet,nodes:[{...packet.nodes[0],title:'bad\u0000text'},...packet.nodes.slice(1)]}));
assert.throws(()=>parseGraphExportPacket({...packet,nodes:[{...packet.nodes[0],title:'bad\ud800text'},...packet.nodes.slice(1)]}));
const tables=graphExportTables(selected);
const nodes=tables.find(table=>table.name==='Nodes')!;
const edges=tables.find(table=>table.name==='Edges')!;
assert.equal(nodes.rows[0][nodes.columns.findIndex(column=>column.name==='Latitude')],0);
assert.equal(nodes.rows[1][nodes.columns.findIndex(column=>column.name==='Latitude')],null);
assert.equal(edges.rows.length,2);
assert.match(graphTableCsv(nodes),/"'  =HYPERLINK/);
assert.match(graphTableCsv({...nodes,columns:[{name:'Text',kind:'text'}],rows:[['\r\n@formula'],['\u007f=1'],['+formula'],['-formula']]}),/"'\r\n@formula"/);

const unzip=(value:ArrayBuffer)=>{
 const bytes=Buffer.from(value),entries=listZipEntries(bytes);
 return {names:entries.map(entry=>entry.name),read:(name:string)=>readZipEntry(bytes,findZipEntry(entries,name)!).toString('utf8')};
};
const csv=unzip(graphExportCsvZip(packet));
assert.deepEqual(JSON.parse(csv.read('graph.json')),selected);
assert.match(csv.read('nodes.csv'),/"'  =HYPERLINK/);
assert.match(csv.read('edges.csv'),/"rel-A","4","key-A","child","parent","directed"/);
assert.match(csv.read('edges.csv'),/"rel-B","5","key-B","parent","child","symmetric"/);
assert.match(csv.read('source-memberships.csv'),/"relation","rel-A","source-a","a{16}"/);
const xlsx=unzip(graphExportXlsx(packet));
assert.equal(xlsx.names.some(name=>/externalLinks|vbaProject|macro/i.test(name)),false);
const workbook=xlsx.read('xl/workbook.xml'),nodesXml=xlsx.read('xl/worksheets/sheet2.xml'),edgesXml=xlsx.read('xl/worksheets/sheet3.xml');
assert.match(workbook,/name="Source memberships"/);
assert.match(nodesXml,/<c r="A2" t="inlineStr"/);
assert.match(nodesXml,/HYPERLINK/);
assert.doesNotMatch(nodesXml,/<f(?:\s|>)/);
assert.match(edgesXml,/rel-A/);
assert.match(edgesXml,/symmetric/);
const documentXml=(markup:string)=>new JSDOM(markup,{contentType:'application/xml'});
const graph=documentXml(graphExportGraphMl(packet));
try{
 const doc=graph.window.document;
 assert.equal(doc.getElementsByTagNameNS('http://graphml.graphdrawing.org/xmlns','node').length,3);
 const xmlEdges=Array.from(doc.getElementsByTagNameNS('http://graphml.graphdrawing.org/xmlns','edge'));
 assert.deepEqual(xmlEdges.map(edge=>[edge.getAttribute('source'),edge.getAttribute('target'),edge.getAttribute('directed')]),[['n0','n1','true'],['n1','n0','false']]);
 assert.equal(doc.getElementsByTagName('script').length,0);
 assert.ok(doc.documentElement.textContent?.includes(malicious));
}finally{graph.window.close();}
const html=new JSDOM(graphExportHtml(packet));
try{
 const doc=html.window.document;
 assert.equal(doc.querySelectorAll('script,iframe,foreignObject,img,link,object').length,0);
 assert.ok(doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')?.includes("default-src 'none'"));
 assert.ok(doc.querySelector('main')?.textContent?.includes(malicious));
 assert.match(doc.querySelector('svg')?.outerHTML||'',/marker-end="url\(#graph-arrow\)"/);
 assert.match(doc.querySelector('svg')?.outerHTML||'',/stroke-dasharray="7 5"/);
}finally{html.window.close();}
const figure=graphExportFigure(packet);
const svg=documentXml(figure.svg);
try{assert.equal(svg.window.document.querySelectorAll('script,foreignObject,image').length,0);assert.ok(figure.width*figure.height<=4_000_000);}
finally{svg.window.close();}
const large={...packet,nodes:Array.from({length:13},(_,index)=>({...packet.nodes[2],objectId:'record-'+index})),relations:[],sources:[]};
assert.throws(()=>graphExportFigure(large),/figure limit/);
assert.match(graphExportHtml(large),/exceeds the readable diagram limit/);
console.log('Graph format fixtures: strict selection, parallel directed/symmetric relations, source witnesses, typed tables, inert markup');
