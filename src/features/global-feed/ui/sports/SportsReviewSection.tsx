import {useId,useMemo,useState} from 'react';
import {ChevronDown,ChevronRight,Clock3,Filter,Search} from 'lucide-react';
import {sportsResultCounts,sportsSectionTitle,type SportsReviewPanel,type SportsReviewRow} from '../../../../shared/sportsReview';
import './sportsReview.css';

const utc=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
export const sportsReviewTime=(value:string)=>utc.format(new Date(value))+' UTC';
const local=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const groupNames={fact:'Details',score:'Scores',metric:'Statistics',box:'Box score',play:'Scoring events',fixture:'Events',athlete:'Roster',leader:'Leaders',identity:'Identity'} as const;
type Group=keyof typeof groupNames;
const role=(row:SportsReviewRow,slot:string):Group=>row.role||(
  row.context==='Reported score'?'score':slot.startsWith('schedule')||slot==='scoreboard'?'fixture':'fact');
const pageSize=12;
const textTime=(value?:string)=>value&&Number.isFinite(Date.parse(value))?sportsReviewTime(value):undefined;

export type ScoreControl={name:string;side:'home'|'away';selected:boolean;inspect():void};
function Scoreboard({rows,controls}:{rows:SportsReviewRow[];controls?:ScoreControl[]}){
  if(!rows.length)return null;
  return <div><p className="sports-review-note">Provider-reported scores</p><div className="sports-review-scoreboard" aria-label="Provider-reported scores">
    {rows.map((item,index)=>{
      // A score remains a score when the two selected names are ambiguous.
      const matches=controls?.filter(team=>team.name===item.label);
      const target=matches?.length===1&&rows.filter(row=>row.label===item.label).length===1?matches[0]:undefined;
      if(!target)return <div key={index}><span>{item.label}</span><strong>{item.value}</strong></div>;
      return <button type="button" key={index} onClick={target.inspect} aria-pressed={target.selected}>
        <span>{target.side==='home'?'Home':'Away'}</span><b>{item.label}</b><strong>{item.value}</strong>
      </button>;
    })}
  </div></div>;
}
const outcomes={W:'Wins',L:'Losses',D:'Draws',unclassified:'Unclassified'};
type Outcome=keyof typeof outcomes;
const resultOf=(row:SportsReviewRow):Outcome=>{
  const code=row.result?.toUpperCase();
  return code==='W'||code==='L'||code==='D'?code:'unclassified';
};
function ScheduleSummary({rows,selection,onSelect}:{rows:SportsReviewRow[];selection?:Outcome;onSelect:(value?:Outcome)=>void}){
  const counts=sportsResultCounts(rows);
  if(!counts.W&&!counts.L&&!counts.D)return <p className="sports-review-note">No results reported for these {rows.length} events.</p>;
  const keys=Object.keys(outcomes) as Outcome[];
  return <div className="sports-review-results">
    <div className="sports-review-band" aria-hidden="true">
      {keys.map(code=>counts[code]>0&&<span key={code} data-result={code} style={{flex:counts[code]}}/>)}
    </div>
    <div className="sports-review-totals" role="group" aria-label="Filter saved events by outcome">
      {keys.map(code=><button key={code} type="button" disabled={!counts[code]} data-result={code}
        aria-pressed={selection===code} onClick={()=>onSelect(code===selection?undefined:code)}>
        <span>{outcomes[code]}</span><strong>{counts[code]}</strong>
      </button>)}
    </div>
  </div>;
}

/** Shared by the saved-source receipt and the existing Neural Map Source card.
 * Every action stays inside the selected evidence; no row is a canonical endpoint. */
export default function SportsReviewSection({panel,compact=false,showSource=true,scoreControls}:{panel:SportsReviewPanel;compact?:boolean;showSource?:boolean;scoreControls?:ScoreControl[]}){
  const id=useId(),[query,setQuery]=useState(''),[group,setGroup]=useState<Group|'all'>('all');
  const [page,setPage]=useState(0),[selected,setSelected]=useState<number|undefined>(undefined);
  const [outcome,setOutcome]=useState<Outcome>();
  const label=sportsSectionTitle(panel.slot);
  const rows=useMemo(()=>panel.rows.map((row,index)=>({row,index,group:role(row,panel.slot)})),[panel.rows,panel.slot]);
  const scores=rows.filter(item=>item.group==='score').map(item=>item.row);
  const regular=rows.filter(item=>item.group!=='score');
  const groups=useMemo(()=>Array.from(new Set(regular.map(item=>item.group))),[regular]);
  const filtered=regular.filter(item=>(group==='all'||item.group===group)&&(!outcome||resultOf(item.row)===outcome)&&
    (!query.trim()||[item.row.label,item.row.value,item.row.context,item.row.result].some(value=>value?.toLowerCase().includes(query.trim().toLowerCase()))));
  const pages=Math.max(1,Math.ceil(filtered.length/pageSize)),shown=Math.min(page,pages-1),start=shown*pageSize;
  const onFilter=(next:Group|'all')=>{setGroup(next);setPage(0);setSelected(undefined);};
  return <section className="sports-review-section" data-compact={compact||undefined} aria-labelledby={id}>
    <header className="sports-review-heading">
      <div><h3 id={id}>{label}</h3><p><Clock3 size={13} aria-hidden="true"/> ESPN · Checked <time dateTime={panel.checkedAt}>{sportsReviewTime(panel.checkedAt)}</time></p></div>
      <span className="sports-review-count">{panel.rows.length.toLocaleString()} {panel.rows.length===1?'row':'rows'}</span>
    </header>
    {panel.slot==='event'&&<Scoreboard rows={scores} controls={scoreControls}/>}
    {panel.slot.startsWith('schedule')&&<ScheduleSummary selection={outcome} onSelect={value=>{setOutcome(value);onFilter('all');}} rows={regular.filter(item=>item.group==='fixture').map(item=>item.row)}/>}
    {groups.length>1&&<div className="sports-review-filters" role="group" aria-label={'Filter '+label}>
      <button type="button" aria-pressed={group==='all'} onClick={()=>onFilter('all')}>All <span>{regular.length}</span></button>
      {groups.map(item=><button key={item} type="button" aria-pressed={group===item} onClick={()=>onFilter(item)}>{groupNames[item]} <span>{regular.filter(row=>row.group===item).length}</span></button>)}
    </div>}
    {outcome&&<div className="sports-review-pager"><span>{outcomes[outcome]} · {filtered.length} matches</span>
      <button type="button" className="ge-btn ge-btn-small" onClick={()=>{setOutcome(undefined);onFilter('all');}}>All results</button></div>}
    {regular.length>pageSize&&<label className="sports-review-search"><Search size={15} aria-hidden="true"/><input aria-label={'Search '+label} value={query} placeholder={'Find in '+label.toLowerCase()} onChange={event=>{setQuery(event.target.value);setPage(0);setSelected(undefined);}}/></label>}
    {regular.length>0&&<ul className="sports-review-rows">
      {filtered.slice(start,start+pageSize).map(({row,index})=>{
        const opened=selected===index,detailId=id+'-row-'+index,date=textTime(row.instant);
        return <li key={index} className="sports-review-row">
          <button type="button" className="sports-review-row-button" aria-expanded={opened} aria-controls={detailId}
            onClick={()=>setSelected(opened?undefined:index)}>
            <span className="sports-review-row-label">{date&&<time dateTime={row.instant}>{date}</time>}{row.label}
              {row.context&&<small>{row.context}</small>}</span>
            <span className="sports-review-row-value">{row.result&&<span data-result={/^[WLD]$/i.test(row.result)?row.result.toUpperCase():undefined} className="sports-review-result">{row.result}</span>}
              <strong>{row.value}</strong></span>
            {opened?<ChevronDown size={15} aria-hidden="true"/>:<ChevronRight size={15} aria-hidden="true"/>}
          </button>
          <div id={detailId} className="sports-review-row-detail" hidden={!opened}>
            <dl>
              {date&&row.instant&&<div><dt>Your time</dt><dd><time dateTime={row.instant}>{local.format(new Date(row.instant))}</time></dd></div>}
              {row.result&&<div><dt>Result</dt><dd>{{W:'Win',L:'Loss',D:'Draw',unclassified:row.result}[resultOf(row)]}</dd></div>}
              <div><dt>Source</dt><dd>ESPN · {label} · Row {index+1}</dd></div>
              <div><dt>Observation</dt><dd><time dateTime={panel.checkedAt}>{sportsReviewTime(panel.checkedAt)}</time></dd></div>
            </dl>
          </div>
        </li>;
      })}
      {!filtered.length&&<li className="sports-review-note">No matching retained rows.</li>}
    </ul>}
    {pages>1&&<nav className="sports-review-pager" aria-label={'Pages of '+label}>
      <button type="button" className="ge-btn ge-btn-small" disabled={shown===0} onClick={()=>{setPage(shown-1);setSelected(undefined);}}>Previous</button>
      <span aria-live="polite">{start+1}–{Math.min(start+pageSize,filtered.length)} of {filtered.length}</span>
      <button type="button" className="ge-btn ge-btn-small" disabled={shown===pages-1} onClick={()=>{setPage(shown+1);setSelected(undefined);}}>Next</button>
    </nav>}
    {!panel.rows.length&&!panel.coverage&&<p className="sports-review-note">No qualifying figures in this retained observation.</p>}
    {panel.omitted>0&&<p className="sports-review-note"><Filter size={13} aria-hidden="true"/> {panel.omitted.toLocaleString()} known omitted {panel.omitted===1?'row':'rows'}.</p>}
    {panel.coverage&&<p className="sports-review-note">{panel.coverage}</p>}
    {showSource&&<details className="sports-review-source"><summary>Exact source reference</summary><p>{panel.sourceId}</p></details>}
  </section>;
}
