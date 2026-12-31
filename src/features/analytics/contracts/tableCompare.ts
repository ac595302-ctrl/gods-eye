import {z} from 'zod';
import type {DatasetCell} from './dataset';

/** Compare two retained versions of one table by a key column (F-330). The later table is the source in view; the
 * earlier one is another retained CSV, TSV or JSON source. Rows match only on an exact key value. A key that is blank
 * or that occurs more than once in either version is counted and not matched, so no row is paired by guess. Cells
 * compare as source text: a blank cell and a missing value are the same; nothing else is trimmed or converted. */
export const tableCompareRequestSchema=z.object({
 sourceRevision:z.string().regex(/^[a-f0-9]{64}$/),
 otherId:z.string().uuid(),
 otherRevision:z.string().regex(/^[a-f0-9]{64}$/),
 key:z.string().min(1).max(200),
}).strict();
export type TableCompareRequest=z.infer<typeof tableCompareRequestSchema>;

export type CompareSide={headers:readonly string[];rows:readonly(readonly DatasetCell[])[]};
export type CellChange={column:string;before:string;after:string};
export type CompareExample={key:string;kind:'added'|'removed'|'changed';changes:CellChange[]};
export type TableDifference={
 key:string;earlierRows:number;laterRows:number;
 added:number;removed:number;changed:number;unchanged:number;
 blankKeys:{earlier:number;later:number};repeatedKeys:{earlier:number;later:number};
 columnsCompared:string[];columnsAdded:string[];columnsRemoved:string[];
 changedByColumn:Array<{column:string;rows:number}>;
 examples:CompareExample[];
};
export type TableComparison=TableDifference&{version:1;earlier:{id:string;name:string;revision:string};later:{id:string;name:string;revision:string};comparedAt:string};

/** Rows of each kind listed in a result; the counts always cover every row. */
export const COMPARE_EXAMPLES_PER_KIND=15;
/** Changed cells listed for one row; changedByColumn counts every column. */
export const COMPARE_CHANGES_PER_ROW=12;

const text=(value:DatasetCell|undefined)=>value===null||value===undefined?'':String(value);

function keyIndex(headers:readonly string[],key:string,side:string){
 const first=headers.indexOf(key);
 if(first<0)throw Error(`The ${side} table has no column named “${key}”.`);
 if(headers.indexOf(key,first+1)>=0)throw Error(`The ${side} table has two columns named “${key}”. Choose a key column with one name.`);
 return first;
}

function rowsByKey(side:CompareSide,index:number){
 const rows=new Map<string,Array<readonly DatasetCell[]>>();let blank=0;
 for(const row of side.rows){const key=text(row[index]);if(!key.trim()){blank++;continue;}const list=rows.get(key);if(list)list.push(row);else rows.set(key,[row]);}
 return{rows,blank,repeated:[...rows.values()].filter(list=>list.length>1).length};
}

export function compareTables(earlier:CompareSide,later:CompareSide,key:string):TableDifference{
 const earlierKey=keyIndex(earlier.headers,key,'earlier'),laterKey=keyIndex(later.headers,key,'later');
 const earlierNames=new Set(earlier.headers),laterNames=new Set(later.headers);
 const columnsCompared=[...laterNames].filter(name=>name!==key&&earlierNames.has(name));
 const columnsAdded=[...laterNames].filter(name=>!earlierNames.has(name)),columnsRemoved=[...earlierNames].filter(name=>!laterNames.has(name));
 const pairs=columnsCompared.map(column=>({column,before:earlier.headers.indexOf(column),after:later.headers.indexOf(column)}));
 const before=rowsByKey(earlier,earlierKey),after=rowsByKey(later,laterKey);
 const byColumn=new Map<string,number>(),examples:Record<CompareExample['kind'],CompareExample[]>={changed:[],added:[],removed:[]};
 let added=0,removed=0,changed=0,unchanged=0;
 const note=(example:CompareExample)=>{const list=examples[example.kind];if(list.length<COMPARE_EXAMPLES_PER_KIND)list.push(example);};
 for(const [value,laterRows] of after.rows){
  const earlierRows=before.rows.get(value);
  if(!earlierRows){added+=laterRows.length;if(laterRows.length===1)note({key:value,kind:'added',changes:[]});continue;}
  if(earlierRows.length>1||laterRows.length>1)continue;
  const changes=pairs.flatMap(pair=>{const was=text(earlierRows[0][pair.before]),now=text(laterRows[0][pair.after]);return was===now?[]:[{column:pair.column,before:was,after:now}];});
  if(!changes.length){unchanged++;continue;}
  changed++;for(const change of changes)byColumn.set(change.column,(byColumn.get(change.column)||0)+1);
  note({key:value,kind:'changed',changes:changes.slice(0,COMPARE_CHANGES_PER_ROW)});
 }
 for(const [value,earlierRows] of before.rows)if(!after.rows.has(value)){removed+=earlierRows.length;if(earlierRows.length===1)note({key:value,kind:'removed',changes:[]});}
 return{key,earlierRows:earlier.rows.length,laterRows:later.rows.length,added,removed,changed,unchanged,
  blankKeys:{earlier:before.blank,later:after.blank},repeatedKeys:{earlier:before.repeated,later:after.repeated},
  columnsCompared,columnsAdded,columnsRemoved,
  changedByColumn:[...byColumn].map(([column,rows])=>({column,rows})).sort((left,right)=>right.rows-left.rows||columnsCompared.indexOf(left.column)-columnsCompared.indexOf(right.column)),
  examples:[...examples.changed,...examples.added,...examples.removed]};
}

/** Columns two tables share, in the later table's order: the choices for a key. */
export const sharedColumns=(earlier:readonly string[],later:readonly string[])=>[...new Set(later)].filter(name=>earlier.includes(name));
