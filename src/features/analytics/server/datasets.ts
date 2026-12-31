import {createHash,randomUUID} from 'node:crypto';
import {datasetInputSchema,datasetQuerySchema,type TypedDataset,type DatasetCell,type DatasetProfile,type CalculationReceipt} from '../contracts/dataset';
const MAX_CELLS=500000,MAX_RETAINED_BYTES=32*1024*1024;
/** CSV record parser; quoted delimiters/newlines/escapes are data, never formula execution. */
function delimited(text:string,delimiter:string){
 const rows:string[][]=[],records:number[]=[];let row:string[]=[],cell='',quoted=false,closed=false,line=1,start=1,cells=0,bytes=0;
 const field=()=>{cells++;bytes+=32+cell.length*2;if(cells>MAX_CELLS||bytes>MAX_RETAINED_BYTES)throw Error('Dataset exceeds the local working-set budget. The source was not partially imported.');row.push(cell);cell='';closed=false;};
 const record=()=>{const meaningful=row.length>0||cell.length>0||closed;field();if(meaningful){if(row.length>256)throw Error('Dataset has more than 256 columns.');rows.push(row);records.push(start);}row=[];start=line+1;};
 for(let i=0;i<text.length;i++){
  const ch=text[i];if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else{cell+=ch;if(ch==='\n')line++;}continue;}
  if(ch==='"'&&!cell&&!closed){quoted=true;continue;}
  if(ch===delimiter){field();continue;}
  if(ch==='\n'||ch==='\r'){record();if(ch==='\r'&&text[i+1]==='\n')i++;line++;start=line;continue;}
  if(closed&&ch.trim())throw Error(`Unexpected data after a quoted field near source line ${line}.`);
  if(!closed)cell+=ch;
 }
 if(quoted)throw Error('CSV has an unterminated quoted field. No partial dataset was admitted.');if(cell.length||row.length||closed)record();
 return{rows,records,bytes};
}
function retainCell(value:unknown):DatasetCell{
 if(value===null||value===undefined)return null;
 if(typeof value==='number'){if(!Number.isFinite(value))throw Error('Non-finite numeric source value.');return value;}
 if(typeof value==='boolean'||typeof value==='string')return value;
 throw Error('Nested JSON values need an explicit flattening plan; they were not silently converted.');
}
export function parseTypedDataset(raw:unknown):TypedDataset{
 const input=datasetInputSchema.parse(raw);if(Buffer.byteLength(input.text)>15*1024*1024)throw Error('Dataset exceeds the 15 MiB input limit.');
 let headers:string[],rows:DatasetCell[][],records:number[],bytes=0;
 if(input.format==='json'){
  const values:unknown=JSON.parse(input.text);if(!Array.isArray(values)||!values.length)throw Error('Choose a JSON array of flat records.');
  if(values.some(value=>!value||typeof value!=='object'||Array.isArray(value)))throw Error('JSON dataset must contain flat objects.');
  headers=[...new Set(values.flatMap(value=>Object.keys(value as object)))];if(headers.length>256||headers.length*values.length>MAX_CELLS)throw Error('Dataset exceeds the local row/column working-set budget.');
  rows=values.map(value=>headers.map(header=>retainCell(Object.hasOwn(value as object,header)?(value as Record<string,unknown>)[header]:null)));records=rows.map((_value,index)=>index+1);
 }else{
  const parsed=delimited(input.text.replace(/^\uFEFF/,''),input.format==='tsv'?'\t':',');if(parsed.rows.length<2)throw Error('Dataset needs a header and at least one data record.');
  headers=parsed.rows.shift()!;rows=parsed.rows;records=parsed.records.slice(1);bytes=parsed.bytes;
  if(rows.some(row=>row.length!==headers.length))throw Error('CSV records have inconsistent column counts; no rows were silently dropped or padded.');
 }
 if(!headers.length)throw Error('Dataset has no columns.');
 if(!bytes)bytes=rows.reduce((sum,row)=>sum+32+row.reduce<number>((n,value)=>n+32+(typeof value==='string'?value.length*2:8),0),0);
 if(bytes>MAX_RETAINED_BYTES)throw Error('Dataset exceeds the local working-set budget. No partial import occurred.');
 return{id:randomUUID(),version:createHash('sha256').update(input.text).digest('hex'),name:input.name,headers,rows,sourceRecords:records,estimatedBytes:bytes};
}
function numeric(value:DatasetCell):number|null{
 if(typeof value==='number')return Number.isInteger(value)&&!Number.isSafeInteger(value)?null:value;
 if(typeof value!=='string'||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value.trim()))return null;
 const number=Number(value);return Number.isFinite(number)&&(!Number.isInteger(number)||Number.isSafeInteger(number))?number:null;
}
export function profileDataset(dataset:TypedDataset):DatasetProfile{
 return{id:dataset.id,version:dataset.version,name:dataset.name,rows:dataset.rows.length,coverage:'complete-parsed-input',formulaEvaluation:false,columns:dataset.headers.map((name,index)=>{
  let empty=0,numbers=0,text=0,boolean=0;for(const row of dataset.rows){const value=row[index];if(value===null||typeof value==='string'&&!value.trim())empty++;else if(numeric(value)!==null)numbers++;else if(typeof value==='boolean')boolean++;else text++;}
  return{index,name,empty,numeric:numbers,text,boolean};
 })};
}
export function computeDataset(dataset:TypedDataset,raw:unknown):CalculationReceipt{
 const query=datasetQuerySchema.parse(raw);if(query.datasetId!==dataset.id||query.version!==dataset.version)throw Error('Dataset identity/version changed. Preview again before computing.');
 if(query.operation!=='count'&&(query.column===undefined||query.column>=dataset.headers.length))throw Error('Choose an existing numeric column.');
 if(query.filters.some(filter=>filter.column>=dataset.headers.length))throw Error('Filter column is not in this source.');
 let matchedRows=0,usedRows=0,sum=0,correction=0,minimum=Infinity,maximum=-Infinity;
 const matchedRecordSample:number[]=[],sourceRecordSample:number[]=[];
 for(let index=0;index<dataset.rows.length;index++){
  const row=dataset.rows[index];const include=query.filters.every(filter=>{
   const value=row[filter.column];if(filter.operator==='eq')return String(value??'')===String(filter.value);if(filter.operator==='contains')return String(value??'').includes(String(filter.value));
   const left=numeric(value),right=numeric(filter.value);return left!==null&&right!==null&&(filter.operator==='gt'?left>right:left<right);
  });if(!include)continue;matchedRows++;if(matchedRecordSample.length<20)matchedRecordSample.push(dataset.sourceRecords[index]);
  if(query.operation==='count'){usedRows++;if(sourceRecordSample.length<20)sourceRecordSample.push(dataset.sourceRecords[index]);continue;}
  const value=numeric(row[query.column!]);if(value===null)continue;
  usedRows++;if(sourceRecordSample.length<20)sourceRecordSample.push(dataset.sourceRecords[index]);
  minimum=Math.min(minimum,value);maximum=Math.max(maximum,value);
  if(query.operation==='sum'||query.operation==='mean'){const next=value-correction,total=sum+next;correction=(total-sum)-next;sum=total;}
 }
 let result:number|null=query.operation==='count'?matchedRows:null;
 if(usedRows){
  if(query.operation==='sum')result=sum;if(query.operation==='mean')result=sum/usedRows;
  if(query.operation==='min')result=minimum;if(query.operation==='max')result=maximum;
 }
 if(result!==null&&!Number.isFinite(result))throw Error('Calculation exceeds finite numeric precision.');
 return{id:randomUUID(),datasetId:dataset.id,version:dataset.version,operation:query.operation,column:query.column,result,sourceRowCount:dataset.rows.length,matchedRows,usedRows,excludedRows:matchedRows-usedRows,sourceRecordSample,matchedRecordSample,query,method:'Validated filter + aggregate over complete parsed input. IEEE-754 numbers; compensated sum. Missing/non-numeric/unsafe integer values excluded explicitly. Source sample identifies used records; matched sample also includes excluded values. Blank physical CSV lines are ignored; delimiter-only and quoted-empty records are preserved. No formulas, macros, model-generated numbers, shell or network execution.',createdAt:new Date().toISOString()};
}
