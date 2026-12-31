import {useEffect,useState} from 'react';
import {GitCompareArrows} from 'lucide-react';
import type {IntakeSource} from '../contracts/intake';
import {sharedColumns,type TableComparison} from '../contracts/tableCompare';
import {intakeClient} from './intakeClient';
import {comparableTable} from './sourceTables';

const KEY_NAME=/(^|[^a-z])(id|key|code|symbol|ticker|isin|sku|name)([^a-z]|$)/i;
const plural=(count:number,word:string)=>`${count.toLocaleString()} ${word}${count===1?'':'s'}`;
const cell=(value:string)=>value===''?'blank':value;

/** The earlier table most like this one: the most shared column names, then the most recent. */
function likelyEarlier(source:IntakeSource,tables:IntakeSource[]){
 return [...tables].sort((left,right)=>sharedColumns(right.headers,source.headers).length-sharedColumns(left.headers,source.headers).length||right.createdAt.localeCompare(left.createdAt))[0];
}

/** Compare this table with an earlier retained version by a key column (F-330): rows added, removed and changed, and
 * which columns changed. Read from the two retained versions; nothing is saved and no model runs. */
export default function SourceCompare({source}:{source:IntakeSource}){
 const [opened,setOpened]=useState(false),[tables,setTables]=useState<IntakeSource[]|null>(null),[otherId,setOtherId]=useState(''),[key,setKey]=useState('');
 const [busy,setBusy]=useState(false),[problem,setProblem]=useState(''),[result,setResult]=useState<TableComparison|null>(null);
 useEffect(()=>{
  if(!opened||tables)return;
  const owner=new AbortController();
  intakeClient.list(owner.signal).then(value=>{
   if(owner.signal.aborted)return;
   const others=value.sources.filter(item=>item.id!==source.id&&comparableTable(item)&&sharedColumns(item.headers,source.headers).length>0);
   setTables(others);const first=likelyEarlier(source,others);if(first)setOtherId(first.id);
  }).catch(reason=>{if(!owner.signal.aborted){setTables([]);setProblem(reason instanceof Error?reason.message:'Tables could not be listed.');}});
  return()=>owner.abort();
 },[opened,tables,source]);
 const other=tables?.find(item=>item.id===otherId),keys=other?sharedColumns(other.headers,source.headers):[];
 useEffect(()=>{if(keys.length&&!keys.includes(key))setKey(keys.find(name=>KEY_NAME.test(name))||keys[0]);},[otherId,keys.join('\u0000')]);
 const compare=async()=>{
  if(!other||!key||busy)return;
  setBusy(true);setProblem('');setResult(null);
  try{const value=await intakeClient.action(source.id,'compare',{sourceRevision:source.sourceRevision,otherId:other.id,otherRevision:other.sourceRevision,key});setResult(value.comparison);}
  catch(reason){setProblem(reason instanceof Error?reason.message:'The tables were not compared.');}
  finally{setBusy(false);}
 };
 return <details className="analytics-source-profile analytics-source-calculations analytics-table-compare" onToggle={event=>setOpened(event.currentTarget.open)}>
  <summary>Compare with an earlier version</summary>
  <p>Match rows by a key column and see which rows were added, removed or changed. It reads the two saved tables only. Nothing is saved and no AI runs.</p>
  <label>Earlier version<select aria-label="Earlier version" value={otherId} disabled={!tables?.length} onChange={event=>{setOtherId(event.target.value);setResult(null);}}>
   {tables===null?<option value="">Reading tables…</option>:tables.length?tables.map(item=><option key={item.id} value={item.id}>{item.name} · {plural(item.unitCount,'row')}</option>):<option value="">No other table shares a column with this one</option>}
  </select></label>
  {other&&<label>Match rows by<select aria-label="Match rows by" value={key} onChange={event=>{setKey(event.target.value);setResult(null);}}>{keys.map(name=><option key={name} value={name}>{name}</option>)}</select></label>}
  <button className="analytics-primary" disabled={!other||!key||busy} onClick={()=>void compare()}><GitCompareArrows size={15} aria-hidden="true"/>{busy?'Comparing…':'Compare'}</button>
  {problem&&<p role="alert">{problem}</p>}
  {result&&<ComparisonResult result={result}/>}
 </details>;
}

function ComparisonResult({result}:{result:TableComparison}){
 const notes=[
  result.repeatedKeys.later?`${plural(result.repeatedKeys.later,'key')} repeat in this table`:'',
  result.repeatedKeys.earlier?`${plural(result.repeatedKeys.earlier,'key')} repeat in the earlier table`:'',
 ].filter(Boolean);
 const blank=result.blankKeys.later+result.blankKeys.earlier;
 return <article className="analytics-calculation-receipt analytics-compare-result" aria-label="Comparison result">
  <strong role="status">{plural(result.added,'row')} added · {result.removed.toLocaleString()} removed · {result.changed.toLocaleString()} changed · {result.unchanged.toLocaleString()} unchanged</strong>
  <p>“{result.earlier.name}”, {plural(result.earlierRows,'row')}, to “{result.later.name}”, {plural(result.laterRows,'row')}, matched by “{result.key}”.</p>
  {notes.length>0&&<p>{notes.join('; ')}; rows with a repeated key are not matched.</p>}
  {blank>0&&<p>{plural(blank,'row')} with a blank “{result.key}” {blank===1?'is':'are'} not matched.</p>}
  {result.columnsAdded.length>0&&<p>Columns only in this version: {result.columnsAdded.join(', ')}.</p>}
  {result.columnsRemoved.length>0&&<p>Columns only in the earlier version: {result.columnsRemoved.join(', ')}.</p>}
  {result.changedByColumn.length>0&&<p>Changed values by column: {result.changedByColumn.map(item=>`${item.column} (${plural(item.rows,'row')})`).join(', ')}.</p>}
  {result.examples.length>0&&<ul className="analytics-compare-rows" aria-label="Rows that differ">{result.examples.map(example=><li key={example.kind+example.key}>
   <span className={'analytics-compare-kind analytics-compare-'+example.kind}>{example.kind==='added'?'Added':example.kind==='removed'?'Removed':'Changed'}</span>
   <span className="analytics-compare-key">{example.key}</span>
   {example.changes.length>0&&<span className="analytics-compare-changes">{example.changes.map(change=><span key={change.column}>{change.column}: {cell(change.before)} → {cell(change.after)}</span>)}</span>}
  </li>)}</ul>}
  {result.added+result.removed+result.changed>result.examples.length&&<small>The list shows up to 15 rows of each kind. The counts above cover every row.</small>}
 </article>;
}
