import {z} from 'zod';import type {IntakeUnit} from './intake';
import {parseFormattedNumber} from './measureValue';
import type {SheetCell,SheetTable} from './sheetTable';
// New options are optional without defaults: a recipe's hash, and therefore its retained receipt, must not change.
export const sourceCalculationSchema=z.object({sourceRevision:z.string().regex(/^[a-f0-9]{64}$/),column:z.number().int().min(0).max(255),operation:z.enum(['count','sum','mean','min','max']),scope:z.enum(['all','selected']),unitIds:z.array(z.string().uuid()).max(30).optional(),excludeInvalid:z.boolean().default(false),
 table:z.object({sheet:z.string().min(1).max(180),headerRow:z.number().int().min(1).max(1048575),lastRow:z.number().int().min(2).max(1048576).optional()}).strict().optional(),
 numbers:z.object({decimal:z.enum(['.',','])}).strict().optional(),
 groupBy:z.number().int().min(0).max(255).optional(),
}).strict().refine(v=>v.groupBy===undefined||v.groupBy!==v.column,'Group by a different field than the measure.').refine(v=>!v.table?.lastRow||v.table.lastRow>v.table.headerRow,'The last row must be below the header row.');
export type CalculationRecipe=z.infer<typeof sourceCalculationSchema>;
export type CalculationMeasure={kind:'number'|'currency'|'percent';marker?:string};
export type CalculationGroup={key:string;value:number|null;included:number;blank:number;invalid:number};
export type CalculationResult={value:number|null;rows:number;included:number;blank:number;invalid:number;cachedFormulaCells:number;algorithm:'compensated-sum/v1';numericBasis:string;
 measure?:CalculationMeasure;dateCells?:number;invalidCells?:string[];groups?:CalculationGroup[];cells?:{sheet:string;headerRow:number;measureColumn:string;firstRow:number;lastRow:number}};
export const CALCULATION_GROUP_LIMIT=200;
/** Deterministic reductions, never eval or spreadsheet formula execution. */
export function calculateSourceUnits(recipe:CalculationRecipe,units:readonly IntakeUnit[]):CalculationResult{
 if(recipe.table||recipe.numbers||recipe.groupBy!==undefined)return calculateMeasuredRecords(recipe,units.map(unit=>({label:'record '+(unit.ordinal+1),values:unit.values||[],cachedFormula:unit.locator.kind==='office-cell'&&unit.locator.cachedFormula})));
 if(!units.length||units.length>10000)throw Error('Choose 1–10,000 complete source records. No sampled total is reported.');
 let sum=0,compensation=0,included=0,blank=0,invalid=0,min=Infinity,max=-Infinity,cachedFormulaCells=0;
 for(const unit of units){if(unit.locator.kind==='office-cell'&&unit.locator.cachedFormula)cachedFormulaCells++;const raw=unit.values?.[recipe.column];if(raw===null||raw===undefined||typeof raw==='string'&&!raw.trim()){blank++;continue;}if(recipe.operation==='count'){included++;continue;}
  const numeric=typeof raw==='number'?raw:typeof raw==='string'&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw.trim())?Number(raw):NaN;
  if(!Number.isFinite(numeric)){invalid++;continue;}const y=numeric-compensation,next=sum+y;compensation=(next-sum)-y;sum=next;included++;min=Math.min(min,numeric);max=Math.max(max,numeric);
 }
 if(invalid&&!recipe.excludeInvalid)throw Error(`${invalid} nonnumeric values. Correct the source or explicitly exclude them; no result was saved.`);
 const value=recipe.operation==='count'?included:!included?null:recipe.operation==='sum'?sum:recipe.operation==='mean'?sum/included:recipe.operation==='min'?min:max;
 if(value!==null&&!Number.isFinite(value))throw Error('Calculation exceeds finite numeric range.');
 return{value,rows:units.length,included,blank,invalid,cachedFormulaCells,algorithm:'compensated-sum/v1',numericBasis:'IEEE-754 numbers; decimal numeric strings accepted, blank cells excluded. No currency/date coercion or formula evaluation. Use a decimal accounting tool when exact monetary rounding is required.'};
}

/** Workbook rows: stored cell values with their declared formats, located by cell address. */
export function calculateSheetTable(recipe:CalculationRecipe,table:SheetTable):CalculationResult{
 if(!recipe.table)throw Error('Choose a sheet and header row.');if(!table.headers[recipe.column])throw Error('Choose a measure field from the header row.');if(recipe.groupBy!==undefined&&!table.headers[recipe.groupBy])throw Error('Choose a grouping field from the header row.');
 if(recipe.numbers?.decimal===','&&!table.typedCells)throw Error('This workbook was extracted before cell types were retained, so stored numbers cannot be told apart from comma-decimal text. Add the workbook again to use comma decimals.');
 const result=calculateMeasuredRecords(recipe,table.rows.map(row=>({label:'',values:row.cells.map(cell=>cell?.text),cells:row.cells,cachedFormula:Boolean(row.cells[recipe.column]?.cachedFormula)})));
 const rows=table.rows.map(row=>row.row);
 return {...result,cells:{sheet:table.sheet,headerRow:table.headerRow,measureColumn:table.columns[recipe.column],firstRow:rows[0]??table.headerRow+1,lastRow:table.lastRow}};
}

type MeasuredRecord={label:string;values:ReadonlyArray<string|number|boolean|null|undefined>;cells?:ReadonlyArray<SheetCell|undefined>;cachedFormula:boolean};
type Reading={kind:'blank'}|{kind:'invalid';date?:boolean}|{kind:'value';value:number;unit:string};
const PLAIN=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
function readMeasure(raw:string|number|boolean|null|undefined,cell:SheetCell|undefined,recipe:CalculationRecipe):Reading{
 if(raw===null||raw===undefined||typeof raw==='string'&&!raw.trim())return {kind:'blank'};
 if(typeof raw==='number')return Number.isFinite(raw)?{kind:'value',value:raw,unit:'number'}:{kind:'invalid'};
 if(typeof raw==='boolean')return {kind:'invalid'};
 if(cell?.valueType&&cell.valueType!=='number'&&cell.valueType!=='text')return cell.valueType==='date'?{kind:'invalid',date:true}:{kind:'invalid'};
 // Workbook numeric cells store a canonical decimal regardless of the author's locale.
 if(cell?.valueType==='number'||cell&&!cell.valueType&&PLAIN.test(raw.trim())){
  if(!PLAIN.test(raw.trim()))return {kind:'invalid'};const value=Number(raw);const format=cell.format;
  if(format?.kind==='date')return {kind:'invalid',date:true};
  return {kind:'value',value,unit:format?.kind==='percent'?'percent':format?.kind==='currency'?'currency:'+(format.marker||''):'number'};
 }
 if(recipe.numbers){const parsed=parseFormattedNumber(raw,recipe.numbers.decimal);if(!parsed)return {kind:'invalid'};return {kind:'value',value:parsed.value,unit:parsed.percent?'percent':parsed.marker?'currency:'+parsed.marker:'number'};}
 return PLAIN.test(raw.trim())?{kind:'value',value:Number(raw),unit:'number'}:{kind:'invalid'};
}
const unitLabel=(unit:string)=>unit==='number'?'plain number':unit==='percent'?'percent':unit==='currency:'?'locale currency (symbol not stored)':'currency '+unit.slice(9);
class Reduction{sum=0;compensation=0;included=0;blank=0;invalid=0;min=Infinity;max=-Infinity;
 add(value:number){const y=value-this.compensation,next=this.sum+y;this.compensation=(next-this.sum)-y;this.sum=next;this.included++;this.min=Math.min(this.min,value);this.max=Math.max(this.max,value);}
 value(operation:CalculationRecipe['operation']){const value=operation==='count'?this.included:!this.included?null:operation==='sum'?this.sum:operation==='mean'?this.sum/this.included:operation==='min'?this.min:this.max;if(value!==null&&!Number.isFinite(value))throw Error('Calculation exceeds finite numeric range.');return value;}
}
function calculateMeasuredRecords(recipe:CalculationRecipe,records:readonly MeasuredRecord[]):CalculationResult{
 if(!records.length||records.length>10000)throw Error('Choose 1–10,000 complete source records. No sampled total is reported.');
 const total=new Reduction(),groups=new Map<string,Reduction>(),units=new Map<string,string[]>(),invalidCells:string[]=[];let cachedFormulaCells=0,dateCells=0;
 records.forEach((record,index)=>{
  if(record.cachedFormula)cachedFormulaCells++;
  const cell=record.cells?.[recipe.column],where=cell?.address||record.label||'record '+(index+1);
  let group:Reduction|undefined;
  if(recipe.groupBy!==undefined){const key=String(record.values[recipe.groupBy]??'').trim()||'(blank)';group=groups.get(key);if(!group){if(groups.size>=CALCULATION_GROUP_LIMIT)throw Error(`More than ${CALCULATION_GROUP_LIMIT} distinct groups. Choose a grouping field with fewer values; no result was saved.`);group=new Reduction();groups.set(key,group);}}
  const raw=record.values[recipe.column];
  if(raw===null||raw===undefined||typeof raw==='string'&&!raw.trim()){total.blank++;if(group)group.blank++;return;}
  if(recipe.operation==='count'){total.included++;if(group)group.included++;return;}
  const reading=readMeasure(raw,cell,recipe);
  if(reading.kind==='blank'){total.blank++;if(group)group.blank++;return;}
  if(reading.kind==='invalid'){total.invalid++;if(group)group.invalid++;if(reading.date)dateCells++;if(invalidCells.length<12)invalidCells.push(where);return;}
  const seen=units.get(reading.unit)||[];if(seen.length<3)seen.push(where);units.set(reading.unit,seen);
  total.add(reading.value);group?.add(reading.value);
 });
 if(units.size>1)throw Error('Values mix units: '+[...units.entries()].map(([unit,where])=>unitLabel(unit)+' (e.g. '+where.join(', ')+')').join('; ')+'. No result was saved; choose rows with one unit or split the source.');
 if(total.invalid&&!recipe.excludeInvalid)throw Error(`${total.invalid} values are not numbers${dateCells?` (${dateCells} date cells)`:''}${invalidCells.length?', e.g. '+invalidCells.slice(0,5).join(', '):''}. Correct the source or explicitly exclude them; no result was saved.`);
 const unit=[...units.keys()][0],measure:CalculationMeasure|undefined=recipe.operation==='count'||!unit?undefined:unit==='number'?{kind:'number'}:unit==='percent'?{kind:'percent'}:{kind:'currency',...(unit.slice(9)?{marker:unit.slice(9)}:{})};
 const basis=[recipe.table?'Workbook cells: stored values with their declared number formats; percent cells are fractions (5% = 0.05); date cells are never summed.':'Source fields: numeric values only.',
  recipe.numbers?`Text numbers parsed with “${recipe.numbers.decimal}” as the decimal mark, regular digit grouping, currency markers kept literally (“$” is not assumed to be USD) and accounting parentheses as negatives.`:'Text cells must be plain decimal numbers.',
  'One unit per result: mixed currencies, percents and plain numbers are refused. No exchange rates, formula evaluation or rounding; use a decimal accounting tool for exact monetary rounding.'].join(' ');
 return {value:total.value(recipe.operation),rows:records.length,included:total.included,blank:total.blank,invalid:total.invalid,cachedFormulaCells,algorithm:'compensated-sum/v1',numericBasis:basis,
  ...(measure?{measure}:{}),...(dateCells?{dateCells}:{}),...(invalidCells.length?{invalidCells}:{}),
  ...(recipe.groupBy!==undefined?{groups:[...groups.entries()].map(([key,item])=>({key,value:item.value(recipe.operation),included:item.included,blank:item.blank,invalid:item.invalid}))}:{})};
}
export interface CalculationReceipt {extractionRevision?:string;id:string;createdAt:string;lastVerifiedAt?:string;verificationCount?:number;sourceId:string;sourceTitle:string;recipe:CalculationRecipe;result:CalculationResult;unitOrdinals:number[];headers:string[]}
