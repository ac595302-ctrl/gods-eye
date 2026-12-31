import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {mock} from 'node:test';
import {ledgerWorkbook} from './fixtures/analyticsWorkbook';
import {classifySpreadsheetFormat,parseFormattedNumber} from '../src/features/analytics/contracts/measureValue';
import {sourceCalculationSchema,calculateSourceUnits,calculateSheetTable} from '../src/features/analytics/contracts/sourceCalculation';
import {buildSheetTable,columnName,parseCellAddress} from '../src/features/analytics/contracts/sheetTable';
import {extractIntakeBinary} from '../src/features/analytics/server/intakeBinary';
import {extractIntake} from '../src/features/analytics/server/intakeExtraction';

// Declared formats: literal markers only, never an inferred ISO code.
assert.deepEqual(classifySpreadsheetFormat(0),undefined);
assert.deepEqual(classifySpreadsheetFormat(10),{kind:'percent'});
assert.deepEqual(classifySpreadsheetFormat(14),{kind:'date'});
assert.deepEqual(classifySpreadsheetFormat(7),{kind:'currency'},'built-in currency symbols come from the reader locale');
assert.deepEqual(classifySpreadsheetFormat(164,'#,##0.00 [$€-407]'),{kind:'currency',marker:'€'});
assert.deepEqual(classifySpreadsheetFormat(165,'"$"#,##0.00'),{kind:'currency',marker:'$'});
assert.deepEqual(classifySpreadsheetFormat(166,'_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)'),{kind:'currency',marker:'$'});
assert.deepEqual(classifySpreadsheetFormat(167,'[$USD] #,##0'),{kind:'currency',marker:'USD'});
assert.deepEqual(classifySpreadsheetFormat(168,'yyyy-mm-dd'),{kind:'date'});
assert.deepEqual(classifySpreadsheetFormat(169,'[h]:mm'),{kind:'date'},'elapsed time is not a number to total');
assert.deepEqual(classifySpreadsheetFormat(170,'0.0%'),{kind:'percent'});
assert.deepEqual(classifySpreadsheetFormat(171,'0.00E+00'),{kind:'number'});
assert.deepEqual(classifySpreadsheetFormat(172,'#,##0;[Red]-#,##0'),{kind:'number'});
assert.equal(classifySpreadsheetFormat(173,'@'),undefined);

// Formatted text needs an explicit decimal convention; irregular grouping is refused, not guessed.
assert.deepEqual(parseFormattedNumber('$1,234.50','.'),{value:1234.5,marker:'$',percent:false});
assert.deepEqual(parseFormattedNumber('1.234,50 €',','),{value:1234.5,marker:'€',percent:false});
assert.deepEqual(parseFormattedNumber('(1,000)','.'),{value:-1000,percent:false});
assert.deepEqual(parseFormattedNumber('-US$ 12','.'),{value:-12,marker:'US$',percent:false});
assert.deepEqual(parseFormattedNumber('EUR 1 200,5',','),{value:1200.5,marker:'EUR',percent:false});
assert.deepEqual(parseFormattedNumber('12.5%','.'),{value:0.125,percent:true});
assert.equal(parseFormattedNumber('1,5','.'),undefined,'a comma decimal under a dot convention is not silently 15');
assert.equal(parseFormattedNumber('12,34,567','.'),undefined);
assert.equal(parseFormattedNumber('$5%','.'),undefined);
assert.equal(parseFormattedNumber('€1 $2','.'),undefined);
assert.equal(parseFormattedNumber('approximately 4','.'),undefined);
assert.equal(columnName(0),'A');assert.equal(columnName(27),'AB');assert.deepEqual(parseCellAddress('AB12'),{column:27,row:12});

// Existing recipes parse to the same object, so their hash and retained receipt are unchanged.
const legacy={sourceRevision:'a'.repeat(64),column:1,operation:'sum' as const,scope:'all' as const,excludeInvalid:true};
assert.deepEqual(sourceCalculationSchema.parse(legacy),legacy);
assert.throws(()=>sourceCalculationSchema.parse({...legacy,groupBy:1}),/different field/);

const original={name:'ledger.xlsx',mime:'application/octet-stream' as const,dataBase64:ledgerWorkbook().toString('base64')};
const extracted=await extractIntakeBinary(original);
const b3=extracted.units.find(unit=>unit.locator.kind==='office-cell'&&unit.locator.cell==='B3')!;
assert.deepEqual(b3.locator,{kind:'office-cell',part:'xl/worksheets/sheet1.xml',sheet:'Ledger',cell:'B3',cachedFormula:false,valueType:'number',format:{kind:'currency',marker:'€'},start:0,end:6});
assert.equal((extracted.units.find(unit=>(unit.locator as any).cell==='A3')!.locator as any).valueType,'text');

const table=buildSheetTable(extracted.units,{sheet:'Ledger',headerRow:2});
assert.deepEqual(table.headers,['Region','Amount','Share','Booked','Text amount']);assert.deepEqual(table.rows.map(item=>item.row),[3,4,5,7],'empty rows are not records; the title row is above the header');
const recipe={sourceRevision:extracted.sourceRevision,column:1,operation:'sum' as const,scope:'all' as const,excludeInvalid:false,table:{sheet:'Ledger',headerRow:2}};
const withTotal=calculateSheetTable(sourceCalculationSchema.parse(recipe),table);
assert.equal(withTotal.value,6000);assert.equal(withTotal.cachedFormulaCells,1,'a cached SUM row is disclosed, not silently excluded');
const bounded=calculateSheetTable(sourceCalculationSchema.parse({...recipe,table:{sheet:'Ledger',headerRow:2,lastRow:6}}),buildSheetTable(extracted.units,{sheet:'Ledger',headerRow:2,lastRow:6}));
assert.equal(bounded.value,3000);assert.equal(bounded.cachedFormulaCells,0);assert.deepEqual(bounded.measure,{kind:'currency',marker:'€'});assert.deepEqual(bounded.cells,{sheet:'Ledger',headerRow:2,measureColumn:'B',firstRow:3,lastRow:6});
const grouped=calculateSheetTable(sourceCalculationSchema.parse({...recipe,table:{sheet:'Ledger',headerRow:2,lastRow:6},groupBy:0}),buildSheetTable(extracted.units,{sheet:'Ledger',headerRow:2,lastRow:6}));
assert.deepEqual(grouped.groups,[{key:'North',value:2200.5,included:2,blank:0,invalid:0},{key:'South',value:799.5,included:1,blank:0,invalid:0}]);
const share=calculateSheetTable(sourceCalculationSchema.parse({...recipe,column:2,operation:'mean',table:{sheet:'Ledger',headerRow:2,lastRow:6}}),buildSheetTable(extracted.units,{sheet:'Ledger',headerRow:2,lastRow:6}));
assert.ok(Math.abs(share.value!-1/3)<1e-15);assert.deepEqual(share.measure,{kind:'percent'});
assert.throws(()=>calculateSheetTable(sourceCalculationSchema.parse({...recipe,column:3}),table),/2 values are not numbers \(2 date cells\), e\.g\. D3, D4\./);
const dates=calculateSheetTable(sourceCalculationSchema.parse({...recipe,column:3,excludeInvalid:true}),table);assert.equal(dates.value,null);assert.equal(dates.dateCells,2);
assert.throws(()=>calculateSheetTable(sourceCalculationSchema.parse({...recipe,column:4}),table),/not numbers/,'formatted text needs an explicit convention');
const text=calculateSheetTable(sourceCalculationSchema.parse({...recipe,column:4,numbers:{decimal:','}}),table);assert.equal(text.value,2000);assert.deepEqual(text.measure,{kind:'currency',marker:'€'});
const mixedTable=buildSheetTable(extracted.units,{sheet:'Mixed',headerRow:1});
assert.throws(()=>calculateSheetTable(sourceCalculationSchema.parse({...recipe,column:0,table:{sheet:'Mixed',headerRow:1}}),mixedTable),/mix units: currency € \(e\.g\. A2\); currency \$ \(e\.g\. A3\); plain number \(e\.g\. A4\)/);
const legacyCells=extracted.units.map(unit=>{if(unit.locator.kind!=='office-cell')return unit;const {valueType:_type,format:_format,...locator}=unit.locator;return {...unit,locator};});
assert.throws(()=>calculateSheetTable(sourceCalculationSchema.parse({...recipe,column:4,numbers:{decimal:','}}),buildSheetTable(legacyCells,{sheet:'Ledger',headerRow:2})),/before cell types were retained/);
assert.equal(calculateSheetTable(sourceCalculationSchema.parse({...recipe,table:{sheet:'Ledger',headerRow:2,lastRow:6}}),buildSheetTable(legacyCells,{sheet:'Ledger',headerRow:2,lastRow:6})).value,3000,'earlier workbook extractions still total their stored numbers');
assert.throws(()=>buildSheetTable(extracted.units,{sheet:'Ledger',headerRow:6}),/Row 6 of “Ledger” is empty/);

// Delimited sources opt into formatted parsing and grouping explicitly.
const csv=extractIntake({name:'spend.csv',text:'Team,Spend\nOps,"$1,200.50"\nOps,$300\nLab,"$1,000"'});
assert.throws(()=>calculateSourceUnits(sourceCalculationSchema.parse({sourceRevision:csv.sourceRevision,column:1,operation:'sum',scope:'all',excludeInvalid:false}),csv.units),/nonnumeric/);
const csvGrouped=calculateSourceUnits(sourceCalculationSchema.parse({sourceRevision:csv.sourceRevision,column:1,operation:'sum',scope:'all',excludeInvalid:false,numbers:{decimal:'.'},groupBy:0}),csv.units);
assert.equal(csvGrouped.value,2500.5);assert.deepEqual(csvGrouped.measure,{kind:'currency',marker:'$'});assert.deepEqual(csvGrouped.groups!.map(group=>[group.key,group.value]),[['Ops',1500.5],['Lab',1000]]);

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-sheet-calc-'));process.env.GODS_EYE_DATA_DIR=dir;process.env.GODS_EYE_WORKSPACE_DB=path.join(dir,'workspace.sqlite');process.env.GODS_EYE_VAULT_KEY='isolated-sheet-calculation-fixture-key';
const {AnalyticsIntakeService}=await import('../src/features/analytics/server/intakeService');const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');const {getWorkspaceDb}=await import('../src/platform/workspace/server/workspaceStore');
const memory=new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB);const service=new AnalyticsIntakeService({} as any,memory);
try{
 const made=service.sources.create(original);await service.sources.installExtraction(made.source.id,1,extracted);const id=made.source.id,signal=new AbortController().signal;
 mock.timers.enable({apis:['setTimeout']});
 let reads=0;const readUnits=service.sources.units.bind(service.sources);service.sources.units=(...args:Parameters<typeof readUnits>)=>{reads++;return readUnits(...args);};
 const view=await service.sheetTable(id,{},signal);assert.deepEqual(view.sheets.map(sheet=>sheet.name),['Ledger','Mixed']);assert.equal(view.table.headerRow,1,'defaults to the first populated row; the operator chooses the header row');
 const firstReads=reads;await service.sheetTable(id,{},signal);assert.equal(reads,firstReads,'repeated sheet choices reuse the bounded workbook cache');
 mock.timers.tick(60000);await service.sheetTable(id,{},signal);assert.ok(reads>firstReads,'idle expiry releases the cache without requiring another request or wall-clock change');
 const ledgerView=await service.sheetTable(id,{sheet:'Ledger',headerRow:2},signal);assert.deepEqual(ledgerView.table.headers.slice(0,2),['Region','Amount']);assert.equal(ledgerView.table.records,4);assert.equal(ledgerView.table.cachedFormulaCells,1);assert.deepEqual(ledgerView.table.columnUnits[1],[{label:'currency €',count:4}]);assert.deepEqual(ledgerView.table.columnUnits[3],[{label:'date',count:2}]);assert.deepEqual(ledgerView.table.preview[0],{row:3,values:['North','€ 1200.5','25%',new Date(Date.UTC(1899,11,30)+46300*86400000).toISOString().slice(0,10),'1.234,50 €']},'preview shows declared formats; calculations use stored values');
 await assert.rejects(service.sheetTable(id,{sheet:'Missing'},signal),/Choose a sheet/);
 const tableRecipe={...recipe,table:{sheet:'Ledger',headerRow:2,lastRow:6}};
 const receipt=await service.calculate(id,tableRecipe,signal);assert.equal(receipt.result.value,3000);assert.deepEqual(receipt.headers.slice(0,2),['Region','Amount']);assert.equal(receipt.unitOrdinals.length,3);assert.equal(receipt.result.cells!.measureColumn,'B');
 const replay=await service.calculate(id,tableRecipe,signal);assert.equal(replay.id,receipt.id);assert.equal(replay.verificationCount,1);
 const south=extracted.units.find(unit=>(unit.locator as any).cell==='A4')!;
 const selected=await service.calculate(id,{...tableRecipe,scope:'selected',unitIds:[south.id]},signal);assert.equal(selected.result.value,799.5);assert.equal(selected.result.rows,1);
 const title=extracted.units.find(unit=>(unit.locator as any).cell==='A1')!;
 await assert.rejects(service.calculate(id,{...tableRecipe,scope:'selected',unitIds:[title.id]},signal),/outside this table/);
 const csvSource=service.sources.create({name:'spend.csv',text:'Team,Spend\nOps,1'});await assert.rejects(service.sheetTable(csvSource.source.id,{},signal),/workbook/);
 console.log('Workbook calculations: declared formats, header/last rows, grouped totals, unit refusal, cell receipts and legacy recipe stability pass.');
}finally{service.dispose();mock.timers.reset();memory.close();getWorkspaceDb().close();fs.rmSync(dir,{recursive:true,force:true});}
