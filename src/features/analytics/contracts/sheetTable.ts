import type {IntakeUnit} from './intake';
import type {CellNumberFormat,CellValueType} from './measureValue';

export const SHEET_TABLE_ROW_LIMIT=10000;
export type SheetTableSpec={sheet:string;headerRow:number;lastRow?:number};
export type SheetCell={address:string;text:string;valueType?:CellValueType;format?:CellNumberFormat;cachedFormula:boolean;ordinal:number;unitIds:string[]};
export type SheetTableRow={row:number;cells:Array<SheetCell|undefined>};
export type SheetTable={sheet:string;headerRow:number;lastRow:number;columns:string[];headers:string[];rows:SheetTableRow[];typedCells:boolean};
export type SheetSummary={name:string;firstRow:number;lastRow:number;cells:number};

export function columnName(index:number){let name='';for(let n=index+1;n>0;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;return name;}
export function parseCellAddress(address:string){const match=/^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(address);if(!match)return;let column=0;for(const char of match[1])column=column*26+char.charCodeAt(0)-64;return {column:column-1,row:Number(match[2])};}

type Located={sheet:string;row:number;column:number;cell:SheetCell};
/** Joins cells split across 4,000-character units back into one value per address. */
function sheetCells(units:readonly IntakeUnit[]){
 const cells=new Map<string,Located>();
 for(const unit of units){const loc=unit.locator;if(loc.kind!=='office-cell')continue;const at=parseCellAddress(loc.cell);if(!at)continue;const key=loc.sheet+'\u0000'+loc.cell,existing=cells.get(key);
  if(existing){existing.cell.text+=unit.text;existing.cell.unitIds.push(unit.id);continue;}
  cells.set(key,{sheet:loc.sheet,...at,cell:{address:loc.cell,text:unit.text,valueType:loc.valueType,format:loc.format,cachedFormula:loc.cachedFormula,ordinal:unit.ordinal,unitIds:[unit.id]}});
 }
 return [...cells.values()];
}

export function workbookSheets(units:readonly IntakeUnit[]):SheetSummary[]{
 const sheets=new Map<string,SheetSummary>();
 for(const item of sheetCells(units)){const current=sheets.get(item.sheet);if(current){current.cells++;current.firstRow=Math.min(current.firstRow,item.row);current.lastRow=Math.max(current.lastRow,item.row);}else sheets.set(item.sheet,{name:item.sheet,firstRow:item.row,lastRow:item.row,cells:1});}
 return [...sheets.values()];
}

/** Per-column counts of what the workbook declares: stored numbers by display format, text, dates and others. */
export function describeSheetColumns(table:SheetTable){
 return table.columns.map((_,column)=>{const counts=new Map<string,number>();
  for(const row of table.rows){const cell=row.cells[column];if(!cell||!cell.text.trim())continue;
   const label=cell.valueType===undefined?'not typed (earlier extraction)':cell.valueType!=='number'?cell.valueType:cell.format?.kind==='currency'?(cell.format.marker?'currency '+cell.format.marker:'locale currency'):cell.format?.kind||'number';
   counts.set(label,(counts.get(label)||0)+1);}
  return [...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([label,count])=>({label,count}));});
}

/** Rows below the header row become records; columns are the header row's span. Empty rows are not records. */
export function buildSheetTable(units:readonly IntakeUnit[],spec:SheetTableSpec):SheetTable{
 const cells=sheetCells(units).filter(item=>item.sheet===spec.sheet);if(!cells.length)throw Error(`Sheet “${spec.sheet}” has no retained cells.`);
 const header=cells.filter(item=>item.row===spec.headerRow);if(!header.length)throw Error(`Row ${spec.headerRow} of “${spec.sheet}” is empty. Choose the row that holds the field names.`);
 const first=Math.min(...header.map(item=>item.column)),last=Math.max(...header.map(item=>item.column));if(last-first>=256)throw Error('Header rows wider than 256 columns are not supported. Choose a narrower table.');
 const columns=Array.from({length:last-first+1},(_,index)=>columnName(first+index));
 const headers=columns.map((name,index)=>header.find(item=>item.column===first+index)?.cell.text.trim()||'Column '+name);
 const end=spec.lastRow??Math.max(...cells.map(item=>item.row));if(end<=spec.headerRow)throw Error('The last row must be below the header row.');
 const byRow=new Map<number,Array<SheetCell|undefined>>();
 for(const item of cells){if(item.row<=spec.headerRow||item.row>end||item.column<first||item.column>last)continue;let row=byRow.get(item.row);if(!row){row=Array(columns.length).fill(undefined);byRow.set(item.row,row);}row[item.column-first]=item.cell;}
 if(byRow.size>SHEET_TABLE_ROW_LIMIT)throw Error(`This table has ${byRow.size} records. Calculations support at most ${SHEET_TABLE_ROW_LIMIT}; set a last row or split the sheet. No sampled total is reported.`);
 const rows=[...byRow.entries()].sort((a,b)=>a[0]-b[0]).map(([row,values])=>({row,cells:values}));
 return {sheet:spec.sheet,headerRow:spec.headerRow,lastRow:end,columns,headers,rows,typedCells:cells.every(item=>item.cell.valueType!==undefined)};
}
