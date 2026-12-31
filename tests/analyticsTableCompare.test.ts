import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {compareTables,sharedColumns,COMPARE_EXAMPLES_PER_KIND} from '../src/features/analytics/contracts/tableCompare';
import {pastedSourceName,pastedTableFormat} from '../src/features/analytics/contracts/pastedTable';
import {extractIntake} from '../src/features/analytics/server/intakeExtraction';

// Pasted text: spreadsheet cells (tabs) and a pasted export (commas) start as tables; prose and ragged text stay text.
assert.equal(pastedTableFormat('Week\tWorking gas\n2022-06-03\t1812\n2022-06-10\t1904'),'tsv');
assert.equal(pastedTableFormat('symbol,close,note\nXOM,101.5,"up, again"\nCVX,150,flat\n'),'csv');
assert.equal(pastedTableFormat('﻿a,b\r\n1,2\r\n'),'csv','a byte-order mark and Windows line ends are read');
assert.equal(pastedTableFormat('One line only, with a comma'),null);
assert.equal(pastedTableFormat('We met on Monday, as planned.\nThe report, which was late, arrived.'),null,'ragged commas are prose');
assert.equal(pastedTableFormat('name,,value\n1,2,3'),null,'a blank column name is not a table header');
assert.equal(pastedTableFormat('a,b\n"open, quote\nstill open",2'),null,'a cell with a line break is left to the operator');
assert.equal(pastedTableFormat('Plain notes.\nMore notes.'),null);
const long='id,value\n'+Array.from({length:20000},(_,index)=>`${index},${index*2}`).join('\n');
assert.ok(long.length>65536);assert.equal(pastedTableFormat(long),'csv','a long paste is read from its first whole lines');
assert.equal(pastedSourceName('','text'),'Research notes.txt');
assert.equal(pastedSourceName('Storage report.csv','csv'),'Storage report.csv');
assert.equal(pastedSourceName('Storage report.txt','tsv'),'Storage report.tsv');
assert.equal(pastedSourceName('  ','csv'),'Pasted table.csv');
assert.equal(pastedSourceName('notes.md','text'),'notes.md.txt');

// A pasted spreadsheet block is kept as a table: headers and one record per row.
const pasted=extractIntake({name:pastedSourceName('Storage','tsv'),text:'Week\tWorking gas\n2022-06-03\t1812\n2022-06-10\t1904'});
assert.equal(pasted.format,'tsv');assert.deepEqual(pasted.headers,['Week','Working gas']);assert.equal(pasted.units.length,2);

// Compare: exact keys, changed cells as source text, added/removed rows, columns that came and went.
const earlier={headers:['id','name','price','region'],rows:[['1','Alpha','10','N'],['2','Beta','20','S'],['3','Gamma','30','E'],['4','Delta','40',null],['5','Echo','50','W'],['5','Echo copy','51','W'],['','No key','0','N']]};
const later={headers:['id','name','price','stock'],rows:[['1','Alpha','10','4'],['2','Beta','25','2'],['4','Delta','40',''],['6','Foxtrot','60','1'],['5','Echo','50','0'],['7','Golf','70','0'],['','Blank','1','1'],['2b','Beta 2','20','1']]};
const result=compareTables(earlier,later,'id');
assert.deepEqual({added:result.added,removed:result.removed,changed:result.changed,unchanged:result.unchanged},{added:3,removed:1,changed:1,unchanged:2});
assert.deepEqual(result.columnsCompared,['name','price']);assert.deepEqual(result.columnsAdded,['stock']);assert.deepEqual(result.columnsRemoved,['region']);
assert.deepEqual(result.repeatedKeys,{earlier:1,later:0},'a key repeated in either version is not matched');
assert.deepEqual(result.blankKeys,{earlier:1,later:1});
assert.deepEqual(result.changedByColumn,[{column:'price',rows:1}]);
assert.deepEqual(result.examples[0],{key:'2',kind:'changed',changes:[{column:'price',before:'20',after:'25'}]});
assert.deepEqual(result.examples.filter(item=>item.kind==='added').map(item=>item.key),['6','7','2b']);
assert.deepEqual(result.examples.filter(item=>item.kind==='removed').map(item=>item.key),['3']);
assert.equal(result.earlierRows,7);assert.equal(result.laterRows,8);
// Delta: null before and '' after are both blank, so the row is unchanged; a number and its text are the same text.
assert.equal(compareTables({headers:['k','v'],rows:[['a',1]]},{headers:['k','v'],rows:[['a','1']]},'k').unchanged,1);
assert.equal(compareTables({headers:['k','v'],rows:[['a','1 ']]},{headers:['k','v'],rows:[['a','1']]},'k').changed,1,'spaces are source text and are not trimmed');
assert.throws(()=>compareTables(earlier,later,'stock'),/earlier table has no column named “stock”/);
assert.throws(()=>compareTables({headers:['id','id'],rows:[]},later,'id'),/two columns named “id”/);
const many=compareTables({headers:['k','v'],rows:Array.from({length:40},(_,index)=>[String(index),'0'])},{headers:['k','v'],rows:Array.from({length:40},(_,index)=>[String(index),'1'])},'k');
assert.equal(many.changed,40);assert.equal(many.examples.length,COMPARE_EXAMPLES_PER_KIND,'the list is bounded; the count is not');
assert.deepEqual(sharedColumns(['a','b','c'],['c','x','a','a']),['c','a']);

// Service and route: reads both retained versions whole, checks revisions, refuses text and the same table.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-table-compare-'));
process.env.GODS_EYE_DATA_DIR=dir;process.env.GODS_EYE_WORKSPACE_DB=path.join(dir,'workspace.sqlite');process.env.GODS_EYE_VAULT_KEY='isolated-table-compare-fixture-key-material';
const {AnalyticsIntakeService}=await import('../src/features/analytics/server/intakeService');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {getWorkspaceDb}=await import('../src/platform/workspace/server/workspaceStore');
const memory=new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB);const service=new AnalyticsIntakeService({} as any,memory);
const install=async(input:{name:string;text:string})=>{const made=service.sources.create(input),local=extractIntake(input);await service.sources.installExtraction(made.source.id,1,local);return service.sources.get(made.source.id);};
try{
 const week1=await install({name:'storage-week-1.csv',text:'region,working gas,change\nEast,812,10\nMidwest,904,12\nPacific,250,-3\n'});
 const week2=await install({name:'storage-week-2.tsv',text:'region\tworking gas\tchange\tnote\nEast\t830\t18\t\nMidwest\t904\t12\t\nMountain\t190\t4\tnew\n'});
 const notes=await install({name:'notes.txt',text:'Storage rose in the East.'});
 const signal=new AbortController().signal;
 const comparison=await service.compare(week2.id,{sourceRevision:week2.sourceRevision,otherId:week1.id,otherRevision:week1.sourceRevision,key:'region'},signal);
 assert.equal(comparison.version,1);assert.deepEqual(comparison.earlier,{id:week1.id,name:'storage-week-1.csv',revision:week1.sourceRevision});
 assert.deepEqual(comparison.later,{id:week2.id,name:'storage-week-2.tsv',revision:week2.sourceRevision});
 assert.deepEqual({added:comparison.added,removed:comparison.removed,changed:comparison.changed,unchanged:comparison.unchanged},{added:1,removed:1,changed:1,unchanged:1});
 assert.deepEqual(comparison.examples[0].changes,[{column:'working gas',before:'812',after:'830'},{column:'change',before:'10',after:'18'}]);
 assert.deepEqual(comparison.columnsAdded,['note']);
 await assert.rejects(service.compare(week2.id,{sourceRevision:week2.sourceRevision,otherId:week1.id,otherRevision:'0'.repeat(64),key:'region'},signal),(error:any)=>error.statusCode===409);
 await assert.rejects(service.compare(week2.id,{sourceRevision:week2.sourceRevision,otherId:notes.id,otherRevision:notes.sourceRevision,key:'region'},signal),/not a CSV, TSV or JSON table/);
 await assert.rejects(service.compare(week2.id,{sourceRevision:week2.sourceRevision,otherId:week2.id,otherRevision:week2.sourceRevision,key:'region'},signal),/different table/);
 await assert.rejects(service.compare(week2.id,{sourceRevision:week2.sourceRevision,otherId:randomUUID(),otherRevision:week1.sourceRevision,key:'region'},signal));
 await assert.rejects(service.compare(week2.id,{sourceRevision:week2.sourceRevision,otherId:week1.id,otherRevision:week1.sourceRevision,key:'note'},signal),/earlier table has no column named “note”/);
 assert.equal(service.sources.calculations(week2.id).length,0,'a compare saves nothing');
 console.log('Pasted tables keep their columns; table compare matches exact keys, keeps source text and refuses unmatched versions.');
}finally{service.dispose();memory.close();getWorkspaceDb().close();fs.rmSync(dir,{recursive:true,force:true});}
