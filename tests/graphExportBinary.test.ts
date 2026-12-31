import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { graphExportPng,graphExportPdf } from '../src/platform/export/graph/graphExportBinary';
import { graphExportFigure, graphPdfDiagram } from '../src/platform/export/graph/graphExportFigure';
import { GRAPH_EXPORT_SCHEMA,type GraphExportPacket } from '../src/platform/export/graph/graphExportPacket';
import { pdfText } from '../src/platform/memory/server/embedding/pdfText';
const packet:GraphExportPacket={
 schema:GRAPH_EXPORT_SCHEMA,purpose:'local-export',title:'Synthetic graph export',
 scope:{origin:'neural-map',profile:'investigative',selection:'exact-selection',label:'Two chosen nodes',omissions:{nodes:0,relations:0,sources:0}},
 receipt:{proofDigest:'f'.repeat(64),graphRevision:5,policyFingerprint:'c'.repeat(64),authorizedAt:'2026-12-28T12:00:00.000Z',expiresAt:null,exportPolicy:'restricted',sensitivity:'internal'},
 nodes:['entity-A','entity-B'].map((objectId,index)=>({objectId,title:index===0?'First entity':'Second entity',revision:1,kind:'entity',subtype:null,reviewStatus:'verified',epistemicClass:'assertion',sourceIds:[],originals:[]})),
 relations:[{relationId:'relation-7',revision:1,relationKey:'key-7',sourceObjectId:'entity-A',targetObjectId:'entity-B',direction:'directed',relationType:'member_of',status:'draft',label:'Member of',epistemicStatus:'provisional',validationStatus:'unreviewed',basis:'operator',scheme:null,validFrom:null,validTo:null,sourceIds:[],originals:[]}],
 sources:[],
};
const figure=graphExportFigure(packet),png=await graphExportPng(packet),info=await sharp(png).metadata();
assert.equal(info.format,'png');assert.equal(info.width,figure.width);assert.equal(info.height,figure.height);
assert.ok(png.byteLength>100);
const font=new Uint8Array(await fs.readFile('public/fonts/source-serif/SourceSerif4-Regular.ttf'));
const pdf=await graphExportPdf(packet,{regular:font});
assert.equal(Buffer.from(pdf).subarray(0,5).toString(),'%PDF-');
assert.ok(graphPdfDiagram(packet));
assert.match(Buffer.from(pdf).toString('latin1'),/\/Subtype\s*\/Image/);
const text=await pdfText(new Uint8Array(pdf));
for(const value of ['Synthetic graph export','entity-A','entity-B','relation-7','directed','Member of','Draft'])assert.ok(text.toLowerCase().includes(value.toLowerCase()),value);
const aborted=new AbortController();aborted.abort();
await assert.rejects(graphExportPng(packet,aborted.signal));
await assert.rejects(graphExportPdf(packet,{regular:font},aborted.signal));
console.log('Graph binary fixtures: actual PNG dimensions, PDF text recovery and cancellation');
