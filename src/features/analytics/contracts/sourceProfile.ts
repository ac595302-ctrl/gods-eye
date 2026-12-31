import type {IntakeUnit} from './intake';
export type SourceFieldProfile={index:number;types:Record<'text'|'number'|'boolean'|'iso-date',number>;blank:number;distinct:number;duplicates:number;exactDistinct:boolean};
export type SourceProfile={version:1;rows:number;totalRows:number;fields:SourceFieldProfile[];totalFields:number};
/** Bounded local diagnostics. Values remain source text; no formulas, dates or identifiers are coerced. */
export function profileSourceFields(headers:readonly string[],units:readonly IntakeUnit[],totalRows=units.length):SourceProfile{
 const rows=units.slice(0,10000),fields=headers.slice(0,64).map((_,index)=>{
  const seen=new Set<string>(),types={text:0,number:0,boolean:0,'iso-date':0};let blank=0,duplicates=0,exactDistinct=true;
  for(const unit of rows){const value=unit.values?.[index];if(value===null||value===undefined||typeof value==='string'&&!value.trim()){blank++;continue;}
   const kind=typeof value==='number'?'number':typeof value==='boolean'?'boolean':typeof value==='string'&&/^\d{4}-\d{2}-\d{2}(?:T[^\s]+)?$/.test(value)&&Number.isFinite(Date.parse(value))?'iso-date':'text';types[kind]++;
   // Exact, type-sensitive values. This is not an identity match or namesake merge.
   const key=JSON.stringify([typeof value,value]);if(seen.has(key))duplicates++;else if(seen.size<2000)seen.add(key);else exactDistinct=false;
  }
  return {index,types,blank,distinct:seen.size,duplicates,exactDistinct};
 });
 return {version:1,rows:rows.length,totalRows,fields,totalFields:headers.length};
}
