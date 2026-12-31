import {useState} from 'react';
import {AlertTriangle,ArrowUpRight,ChevronDown} from 'lucide-react';
import type {ToolId,ToolResult,ToolSection} from '../../contracts/investigate';
import {momentText,readableDates,readableValue} from '../../runtime/readableDates';

const Link=({href,children}:{href:string;children:React.ReactNode})=><a href={href} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight size={12} aria-hidden="true"/></a>;
/** A column of times in UTC: they are shown on the person's own clock, with the zone in each. */
const UTC=/ \(UTC\)$/;
/** Rows shown before a long table is opened. */
const FOLD=8;
/** `onLook`: a press on the first cell of a row looks that thing up here. `children` takes the place of the note. `closed`: a drawing already shows these rows, so the table waits behind its button. */
export function SectionView({section,closed=false,onLook,children}:{section:ToolSection;closed?:boolean;onLook?(tool:ToolId,subject:string):void;children?:React.ReactNode}){
 const rows=section.table?.rows||[],[all,setAll]=useState(false),short=closed?0:rows.length>FOLD+2?FOLD:rows.length,shown=all?rows:rows.slice(0,short);
 // The reasons under "Worth checking" are the app's own sentences; every other cell is a value.
 const readable=(cell:string,at:number)=>section.id==='flags'?readableDates(cell):readableValue(cell,UTC.test(section.table!.columns[at]));
 return <section className="inv-section" aria-label={section.title} data-wide={section.table&&section.table.columns.length>4||undefined}>
  <h3>{section.title}</h3>
  {section.facts&&section.facts.length>0&&<dl>{section.facts.map((fact,index)=><div key={`${fact.label}:${index}`} data-warn={fact.warn||undefined} data-long={fact.value.length>240||undefined}><dt>{fact.label}</dt><dd>{fact.warn&&<AlertTriangle size={13} aria-label="Worth checking"/>}{fact.url?<Link href={fact.url}>{readableValue(fact.value)}</Link>:readableValue(fact.value)}{fact.note&&<small>{fact.note}</small>}</dd></div>)}</dl>}
  {section.table&&shown.length>0&&<div className="inv-table"><table><thead className={section.table.columns.length===1?'sr-only':undefined}><tr>{section.table.columns.map(column=><th key={column} scope="col">{column.replace(UTC,'')}</th>)}</tr></thead>
   <tbody>{shown.map((row,index)=><tr key={index} data-warn={row.warn||undefined}>{row.cells.map((cell,at)=><td key={at} data-whole={cell.length<14&&/\d/.test(cell)||undefined}>{at===0&&row.warn&&<AlertTriangle size={13} aria-label="Worth checking"/>}{at===0&&row.look&&onLook?<button type="button" className="inv-look" onClick={()=>onLook(row.look!.tool,row.look!.subject)}>{readable(cell,at)}</button>:at===0&&row.url?<Link href={row.url}>{readable(cell,at)}</Link>:readable(cell,at)}</td>)}</tr>)}</tbody></table>
  </div>}
  {rows.length>short&&<button type="button" className="inv-more" aria-expanded={all} onClick={()=>setAll(value=>!value)}>{all?closed?'Hide the table':`Show the first ${FOLD}`:closed?`Show all ${rows.length} as a table`:`Show all ${rows.length.toLocaleString('en-US')}`}<ChevronDown size={14} aria-hidden="true"/></button>}
  {section.table?.more&&(all||rows.length<=short)?<p className="inv-note">{section.table.more.toLocaleString('en-US')} more are kept when you save.</p>:null}
  {section.tags&&section.tags.length>0&&<p className="inv-tags">{section.tags.map((tag,index)=><span key={`${tag}:${index}`}>{tag}</span>)}</p>}
  {children||(section.note&&<p className="inv-note">{section.note}</p>)}
 </section>;
}
export function SourcesView({result}:{result:ToolResult}){
 return <footer className="inv-sources">
  {result.sources.length>0&&<p>Read {momentText(Date.parse(result.retrievedAt))} from {result.sources.map((source,index)=><span key={source.name}>{index>0?', ':''}<Link href={source.url}>{source.name}</Link></span>)}.</p>}
  {!result.sources.length&&<p>Worked out on this computer; nothing was sent.</p>}
  {result.failed.length>0&&<p role="status">Not available this time: {result.failed.map(item=>`${item.source} (${item.reason})`).join('; ')}</p>}
 </footer>;
}
