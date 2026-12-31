import {useMemo,useState,type KeyboardEvent} from 'react';
import {countryName} from '../../runtime/countryName';
import {AlertTriangle,ArrowUpRight} from 'lucide-react';
import {type CompanyExtra,type DomainExtra,type HistoryExtra,type ToolResult,type ToolSection,type UsernameHit,type WalletExtra} from '../../contracts/investigate';
import {useBoxWidth} from '../../../../platform/windows/useBoxWidth';
import {captureNames,dayText} from '../../runtime/readableDates';
import type {MailExtra} from '../../runtime/mailHeaders';
import {compareVersions,type ToolRun} from './session';
import {HistoryChart} from './HistoryChart';

/** A name or an address in lines of at most `size` characters: whole words where it has spaces, even pieces where it has
 * none. Every character is kept (owner, 4 Dec 2026: no cut text). */
export function textLines(value:string,size=28):string[]{
 const pieces=(word:string)=>{const count=Math.ceil(word.length/size),piece=Math.ceil(word.length/count);return Array.from({length:count},(_,index)=>word.slice(index*piece,(index+1)*piece));};
 const lines:string[]=[];let line='';
 for(const word of value.trim().split(/\s+/).flatMap(item=>item.length>size?pieces(item):[item])){if(line&&line.length+1+word.length>size){lines.push(line);line=word;}else line=line?`${line} ${word}`:word;}
 return line?[...lines,line]:lines;
}
export function DomainShots({extra}:{extra:DomainExtra}){
 const [broken,setBroken]=useState<ReadonlySet<string>>(new Set()),scans=extra.scans.filter(scan=>!broken.has(scan.screenshot));
 return scans.length>0?<section className="inv-section" aria-label="How it looked"><h3>How it looked</h3><ul className="inv-shots">{scans.slice(0,8).map(scan=><li key={scan.screenshot}><a href={scan.result} target="_blank" rel="noopener noreferrer"><img src={`/api/connectors/research/image?${new URLSearchParams({url:scan.screenshot})}`} alt={`Screenshot of ${scan.url}`} loading="lazy" onError={()=>setBroken(current=>new Set(current).add(scan.screenshot))}/><span><strong>{scan.title||scan.url.replace(/^https?:\/\//,'')}</strong><small>{dayText(Date.parse(scan.time.slice(0,10)))}{scan.country?` · served from ${countryName(scan.country)}`:''}{scan.malicious?' · flagged as harmful':''}</small></span></a></li>)}</ul><p className="inv-note">Screenshots from public scans on urlscan.io. Opening one shows its full record.</p></section>:null;
}
/** How much of each year the archive has: a stronger shade for more months. Every year is named. */
export function ArchiveYears({extra}:{extra:DomainExtra}){
 const years=extra.archive.years;
 if(years.length<2)return null;
 const counts=new Map(years),first=Number(years[0][0]),all=Array.from({length:Math.max(1,Number(years[years.length-1][0])-first+1)},(_,index)=>String(first+index));
 return <figure className="inv-years"><ol aria-label="Months with a copy, by year">{all.map(year=>{const months=counts.get(year)||0;return <li key={year} aria-label={`${year}: ${months} months`} title={`${year}: ${months} month${months===1?'':'s'} with a copy`}><i style={{opacity:months?Math.max(.16,months/12):0}}/><span>{year}</span></li>;})}</ol><figcaption className="inv-note">A stronger shade means that more months of the year have a copy.</figcaption></figure>;
}
export function HistoryVisual({run}:{run:ToolRun}){
 const extra=run.result!.extra as HistoryExtra,readable=useMemo(()=>extra.captures.filter(item=>item.status==='200'||item.status==='-'),[extra]);
 const [from,setFrom]=useState(readable[0]?.timestamp||''),[to,setTo]=useState(readable[readable.length-1]?.timestamp||'');
 const readableStamps=useMemo(()=>new Set(readable.map(item=>item.timestamp)),[readable]),names=useMemo(()=>captureNames(readable.map(item=>item.timestamp)),[readable]);
 if(!extra.captures.length)return null;
 const value=run.comparison?.value,lines=(items:string[],kind:'added'|'removed')=>items.length?<ul className="inv-diff" data-kind={kind}>{items.slice(0,120).map((line,index)=><li key={index}>{line}</li>)}{items.length>120&&<li className="inv-diff-more">{(items.length-120).toLocaleString('en-US')} more lines are not shown here. Open both versions to read them.</li>}</ul>:<p className="inv-note">None.</p>;
 return <>
  <HistoryChart captures={extra.captures} readable={readableStamps} pick={{earlier:from,later:to}} onPick={next=>{setFrom(next.earlier);setTo(next.later);}} onCompare={next=>void compareVersions(run,next.earlier,next.later)}/>
  {extra.truncated&&<p className="inv-note">These are the newest 3,000 versions. The archive also holds older ones.</p>}
  {readable.length>1&&<section className="inv-section"><h3>Compare two versions</h3>
   <form className="inv-compare" onSubmit={event=>{event.preventDefault();void compareVersions(run,from,to);}}>
    <label>Earlier<select value={from} onChange={event=>setFrom(event.target.value)}>{readable.map(item=><option key={item.timestamp} value={item.timestamp}>{names.get(item.timestamp)}</option>)}</select></label>
    <label>Later<select value={to} onChange={event=>setTo(event.target.value)}>{readable.map(item=><option key={item.timestamp} value={item.timestamp}>{names.get(item.timestamp)}</option>)}</select></label>
    <button type="submit" className="ge-btn" disabled={from===to||run.comparison?.state==='running'}>{run.comparison?.state==='running'?'Comparing…':'Compare'}</button>
    {[from,to].map((stamp,index)=><a key={index} className="ge-btn" href={`https://web.archive.org/web/${stamp}/${extra.url}`} target="_blank" rel="noopener noreferrer">Open {index?'later':'earlier'}</a>)}
   </form>
   {run.comparison?.error&&<p className="inv-error" role="alert">{run.comparison.error}</p>}
   {value&&<><p className="inv-note" role="status">{value.added.length} line{value.added.length===1?'':'s'} added, {value.removed.length} removed, {value.kept} unchanged, between {names.get(value.from)} and {names.get(value.to)}.{value.truncated?' The page is long; only the first part is compared.':''}</p>
    <div key={`${value.from}-${value.to}`} className="inv-change-bar" aria-hidden="true">{([['added',value.added.length],['removed',value.removed.length],['kept',value.kept]] as const).map(([kind,count])=>count>0&&<i key={kind} data-kind={kind} style={{flexGrow:count}}/>)}</div>
    <div className="inv-diffs"><div><h4>Added</h4>{lines(value.added,'added')}</div><div><h4>Removed</h4>{lines(value.removed,'removed')}</div></div></>}
  </section>}
 </>;
}
/** The pages found, in the order in which the sites answered, so nothing moves while more arrive. `hits` (every site
 * checked, once the check ends) says in one line what the other sites answered. */
export function UsernameVisual({found,progress,running,hits}:{found:UsernameHit[];progress?:{checked:number;total:number};running:boolean;hits?:UsernameHit[]}){
 const none=hits?.filter(hit=>hit.state==='not found').length||0,unclear=hits?hits.filter(hit=>hit.state!=='found').length-none:0,sites=(count:number)=>`${count.toLocaleString('en-US')} site${count===1?'':'s'}`;
 return <section className="inv-section" aria-label="Public pages found">
  {running&&progress&&<div className="inv-progress" role="status"><i style={{width:`${progress.checked/Math.max(1,progress.total)*100}%`}}/><span>{progress.checked} of {progress.total} sites checked · {found.length} found</span></div>}
  {found.length>0&&<ul className="inv-accounts">{found.map(hit=><li key={hit.site}><a href={hit.url} target="_blank" rel="noopener noreferrer">{hit.site}<ArrowUpRight size={12} aria-hidden="true"/></a><span>{hit.category}</span></li>)}</ul>}
  {(hits||found.length>0)&&<p className="inv-note">{none>0?`${sites(none)} had no page for the name. `:''}{unclear>0?`${sites(unclear)} refused or gave no clear answer, so there may be a page. `:''}The same name can belong to different people.</p>}
 </section>;
}
export function CompanyVisual({extra,onPick}:{extra:CompanyExtra;onPick(lei:string,name:string):void}){
 const parents=extra.tree.filter(item=>item.level==='ultimate parent'||item.level==='direct parent'),self=extra.tree.find(item=>item.level==='company'),children=extra.tree.filter(item=>item.level==='child');
 const box=(item:CompanyExtra['tree'][number])=><button key={item.lei} type="button" className="inv-company" data-level={item.level} disabled={item.level==='company'} onClick={()=>onPick(item.lei,item.name)}><strong>{item.name}</strong><small>{[item.level==='child'||item.level==='company'?'':item.level.replace(/^./,letter=>letter.toUpperCase()),countryName(item.country),item.status&&item.status!=='ACTIVE'?item.status.toLowerCase():''].filter(Boolean).join(' · ')}</small></button>;
 return <>
  {extra.candidates.length>0&&<section className="inv-section" aria-label="Registered companies"><h3>Registered companies with a name like this</h3><p className="inv-note">Choose one to see who owns it.</p><ul className="inv-candidates">{extra.candidates.map(item=><li key={item.lei}><button type="button" onClick={()=>onPick(item.lei,item.name)}><strong>{item.name}</strong><small>{[item.city,countryName(item.country)].filter(Boolean).join(', ')}{item.status!=='ACTIVE'?` · ${item.status.toLowerCase()}`:''}</small></button></li>)}</ul></section>}
  {self&&<section className="inv-section"><h3>Who owns whom</h3><div className="inv-tree" data-children={children.length>0||undefined}>{parents.map(box)}{box(self)}{children.length>0&&<div className="inv-children" role="group" aria-label="Subsidiaries">{children.slice(0,24).map(box)}</div>}</div><p className="inv-note">{parents.length?'':'This company has not reported a parent. '}{extra.childrenTotal>24?`${extra.childrenTotal} direct subsidiaries in all; 24 are shown. `:''}As reported by the companies to the public company register.</p></section>}
 </>;
}
/** Money in on the left, the address in the middle, money out on the right. The bands lie side by side at the address, so
 * their widths can be compared, and the words keep their size at every width. Each name and address is shown in full. */
export function WalletVisual({extra,title}:{extra:WalletExtra;title:string}){
 const [over,setOver]=useState(''),[box,room]=useBoxWidth(900);
 const incoming=extra.flows.filter(flow=>flow.inAmount>0).sort((a,b)=>b.inAmount-a.inAmount).slice(0,7),outgoing=extra.flows.filter(flow=>flow.outAmount>0).sort((a,b)=>b.outAmount-a.outAmount).slice(0,7);
 if(!incoming.length&&!outgoing.length)return null;
 const text=(value:number)=>`${value.toLocaleString('en-US',{maximumSignificantDigits:4})} ${extra.unit}`,valueOf=(flow:typeof incoming[number],left:boolean)=>left?flow.inAmount:flow.outAmount,high=Math.max(...incoming.map(flow=>flow.inAmount),...outgoing.map(flow=>flow.outAmount));
 // Too narrow for a drawing that can be read: the same payments as two lists, largest first.
 const list=(flows:typeof incoming,left:boolean)=>flows.length>0&&<div className="inv-paid"><h4>{left?'Paid in by':'Paid out to'}</h4><ol>{flows.map(flow=><li key={flow.address} data-warn={flow.listed?true:undefined}><span>{flow.listed&&<AlertTriangle size={13} aria-label="On the US sanctions list"/>}{flow.label||flow.address}</span><b>{text(valueOf(flow,left))}</b><span className="inv-meter" aria-hidden="true"><i style={{width:`${Math.max(1,valueOf(flow,left)/high*100)}%`}}/></span></li>)}</ol></div>;
 if(room<620)return <section className="inv-section" aria-label="Recent money in and out"><h3>Recent money in and out</h3><div ref={box}>{list(incoming,true)}{list(outgoing,false)}</div><p className="inv-note">The seven largest of each, from the transactions read.</p></section>;
 const width=Math.round(room),name=92,band=Math.max(70,Math.min(190,width*.15)),column=(width-name)/2-band,size=Math.floor(column/7.1),line=16;
 const labelOf=(flow:typeof incoming[number])=>textLines(flow.label||flow.address,size),LISTED='on the US sanctions list',amountOf=(flow:typeof incoming[number],left:boolean)=>{const amount=text(valueOf(flow,left));return !flow.listed?[amount]:amount.length+LISTED.length+3<=size?[`${amount} · ${LISTED}`]:[amount,LISTED];},tallest=Math.max(...incoming.map(flow=>labelOf(flow).length+amountOf(flow,true).length),...outgoing.map(flow=>labelOf(flow).length+amountOf(flow,false).length)),row=tallest*line+14;
 const height=Math.max(incoming.length,outgoing.length,2)*row,middle=height/2,sum=(flows:typeof incoming,left:boolean)=>flows.reduce((total,flow)=>total+valueOf(flow,left),0);
 // One scale for every band: the larger side fills at most the height, and no band is taller than its row.
 const scale=Math.min((height-12)/Math.max(sum(incoming,true),sum(outgoing,false)),(row-12)/high,130/Math.max(sum(incoming,true),sum(outgoing,false)));
 const side=(flows:typeof incoming,left:boolean)=>{
  const sizes=flows.map(flow=>Math.max(1.5,valueOf(flow,left)*scale));let slot=middle-sizes.reduce((total,item)=>total+item,0)/2;
  return flows.map((flow,index)=>{
   const at=middle+(index-(flows.length-1)/2)*row,thick=sizes[index],top=slot,from=left?column+10:width-column-10,to=left?width/2-name/2:width/2+name/2,turn=(from+to)/2,label=labelOf(flow),amount=amountOf(flow,left),x=left?column:width-column,first=at-(label.length+amount.length)*line/2+12;slot+=thick;
   return <g key={flow.address} data-active={over===flow.address||undefined} data-listed={flow.listed?true:undefined} onPointerEnter={()=>setOver(flow.address)} onPointerLeave={()=>setOver('')}>
    <title>{`${flow.address}\n${left?'Paid in':'Received'} ${text(valueOf(flow,left))} in ${flow.transactions} transactions${flow.listed?`\nOn the US sanctions list: ${flow.listed.name}`:''}`}</title>
    <path d={`M${from} ${at-thick/2}C${turn} ${at-thick/2} ${turn} ${top} ${to} ${top}V${top+thick}C${turn} ${top+thick} ${turn} ${at+thick/2} ${from} ${at+thick/2}Z`}/>
    <text textAnchor={left?'end':'start'}>{label.map((part,lineIndex)=><tspan key={lineIndex} x={x} y={first+lineIndex*line}>{part}</tspan>)}{amount.map((part,lineIndex)=><tspan key={`amount-${lineIndex}`} className="inv-flow-value" x={x} y={first+(label.length+lineIndex)*line}>{part}</tspan>)}</text>
   </g>;
  });
 };
 return <section className="inv-section"><h3>Recent money in and out</h3><div ref={box}><svg className="inv-flow" viewBox={`0 0 ${width} ${height}`} height={height} role="img" aria-label={`Payments into and out of ${title}`}>
  {side(incoming,true)}{side(outgoing,false)}
  <text className="inv-flow-name" x={width/2} y={middle+4} textAnchor="middle">This address</text>
 </svg></div><p className="inv-note">Paid in on the left, paid out on the right. A wider band is more money. The seven largest of each, from the transactions read.</p></section>;
}

const OUT='#c9844a';
const BUCKETS=[{days:45,name:'day'},{days:400,name:'week'},{days:1830,name:'month'},{days:Infinity,name:'year'}] as const;
type Bucket=typeof BUCKETS[number]['name'];
const bucketStart=(time:number,unit:Bucket)=>{const date=new Date(time);date.setUTCHours(0,0,0,0);
 if(unit==='week')date.setUTCDate(date.getUTCDate()-((date.getUTCDay()+6)%7));
 if(unit==='month'||unit==='year')date.setUTCDate(1);
 if(unit==='year')date.setUTCMonth(0);
 return date.getTime();};
const nextBucket=(time:number,unit:Bucket)=>{const date=new Date(time);if(unit==='day')date.setUTCDate(date.getUTCDate()+1);else if(unit==='week')date.setUTCDate(date.getUTCDate()+7);else if(unit==='month')date.setUTCMonth(date.getUTCMonth()+1);else date.setUTCFullYear(date.getUTCFullYear()+1);return date.getTime();};
const bucketName=(time:number,unit:Bucket)=>{const date=new Date(time),day={day:'numeric',month:'short',timeZone:'UTC'} as const;
 return unit==='day'?date.toLocaleDateString('en-GB',{...day,year:'numeric'}):unit==='week'?`Week of ${date.toLocaleDateString('en-GB',{...day,year:'numeric'})}`:unit==='month'?date.toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}):String(date.getUTCFullYear());};
/** Even ticks across a range that includes zero. */
function zeroTicks(low:number,high:number){
 const raw=(high-low)/4||1,power=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].map(factor=>factor*power).find(value=>value>=raw)??raw,ticks:number[]=[];
 for(let value=Math.floor(low/step)*step;value<high+step*.999;value+=step)ticks.push(Number(value.toPrecision(10)));
 return ticks;
}
/** Money in above the line and out below it, by day, week, month or year, from the dated transactions read. One axis in
 * the coin's own unit; the amounts are never converted. */
export function WalletTimeline({extra}:{extra:WalletExtra}){
 const [box,width]=useBoxWidth(720),[over,setOver]=useState<number|null>(null);
 const view=useMemo(()=>{
  const moves=extra.series.map(item=>({...item,at:Date.parse(item.time)})).filter(item=>Number.isFinite(item.at)&&item.amount>0).sort((a,b)=>a.at-b.at);
  if(moves.length<2)return null;
  const unit=BUCKETS.find(item=>moves[moves.length-1].at-moves[0].at<=item.days*86_400_000)!.name,buckets:Array<{start:number;in:number;out:number;count:number}>=[];
  for(let start=bucketStart(moves[0].at,unit);start<=moves[moves.length-1].at;start=nextBucket(start,unit))buckets.push({start,in:0,out:0,count:0});
  for(const move of moves){const bucket=buckets.find(item=>item.start===bucketStart(move.at,unit));if(bucket){bucket[move.direction]+=move.amount;bucket.count++;}}
  return {unit,buckets,moves:moves.length};
 },[extra.series]);
 if(!view)return null;
 const amount=(value:number)=>`${value.toLocaleString('en-US',{maximumSignificantDigits:4})} ${extra.unit}`;
 const highest=Math.max(...view.buckets.map(item=>item.in)),lowest=-Math.max(...view.buckets.map(item=>item.out)),ticks=zeroTicks(Math.min(0,lowest),Math.max(0,highest));
 const label=(value:number)=>value===0?'0':`${value<0?'−':''}${Math.abs(value).toLocaleString('en-US',{maximumSignificantDigits:3})}`;
 const height=200,left=12+Math.max(...ticks.map(tick=>label(tick).length))*6.6,right=6,top=8,bottom=24,plotWidth=width-left-right,plotHeight=height-top-bottom,band=plotWidth/view.buckets.length,bar=Math.max(2,Math.min(20,band-2));
 const low=ticks[0],high=ticks[ticks.length-1],y=(value:number)=>top+(high-value)/(high-low)*plotHeight,zero=y(0);
 const every=Math.max(1,Math.ceil(view.buckets.length/Math.max(2,Math.floor(plotWidth/96))));
 const shortName=(time:number)=>{const date=new Date(time);return view.unit==='year'?String(date.getUTCFullYear()):view.unit==='month'?date.toLocaleDateString('en-GB',{month:'short',year:'2-digit',timeZone:'UTC'}):date.toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});};
 const keys=(event:KeyboardEvent<HTMLDivElement>)=>{if(event.key==='Escape'){setOver(null);return;}if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;event.preventDefault();
  setOver(current=>current===null?view.buckets.length-1:Math.max(0,Math.min(view.buckets.length-1,current+(event.key==='ArrowLeft'?-1:1))));};
 const shown=over===null?null:view.buckets[over];
 const rounded=(x:number,from:number,to:number)=>{const up=to<from,radius=Math.min(4,bar/2,Math.abs(from-to));
  return up?`M${x},${from}V${to+radius}Q${x},${to} ${x+radius},${to}H${x+bar-radius}Q${x+bar},${to} ${x+bar},${to+radius}V${from}Z`:`M${x},${from}V${to-radius}Q${x},${to} ${x+radius},${to}H${x+bar-radius}Q${x+bar},${to} ${x+bar},${to-radius}V${from}Z`;};
 return <section className="inv-section" aria-label="Money in and out over time">
  <div className="inv-chart-head"><h3>Money in and out over time</h3>
   <ul className="inv-legend" aria-label="Columns"><li><i style={{background:'var(--ge-check)'}} aria-hidden="true"/>In, above the line</li><li><i style={{background:OUT}} aria-hidden="true"/>Out, below it</li></ul></div>
  <div ref={box} className="inv-plot" tabIndex={0} role="group" aria-label={`Money in and out by ${view.unit} in ${extra.unit}, from ${view.moves} dated transactions. Use the arrow keys to read each ${view.unit}.`} onKeyDown={keys} onBlur={()=>setOver(null)}>
   <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
    {ticks.map(tick=><g key={tick}><line className={tick?'inv-grid':'inv-zero'} x1={left} x2={left+plotWidth} y1={y(tick)} y2={y(tick)}/><text x={left-6} y={y(tick)+4} textAnchor="end">{label(tick)}</text></g>)}
    {view.buckets.map((item,index)=>(view.buckets.length-1-index)%every===0&&<text key={item.start} x={left+band*index+band/2} y={height-6} textAnchor={index===view.buckets.length-1?'end':index===0?'start':'middle'}>{shortName(item.start)}</text>)}
    {view.buckets.map((item,index)=>{const x=left+band*index+(band-bar)/2,dim=over!==null&&over!==index?.45:1;return <g key={item.start} opacity={dim}>
     {item.in>0&&<path d={rounded(x,zero-1,Math.min(zero-2.5,y(item.in)))} fill="var(--ge-check)"/>}
     {item.out>0&&<path d={rounded(x,zero+1,Math.max(zero+2.5,y(-item.out)))} fill={OUT}/>}
     <rect x={left+band*index} y={top} width={band} height={plotHeight} fill="transparent" onPointerEnter={()=>setOver(index)} onPointerLeave={()=>setOver(null)}/></g>;})}
   </svg>
   {shown&&<div className="inv-tip" style={{left:Math.min(Math.max(left+band*(over!+1)+6,4),width-200)}} role="status"><strong>{bucketName(shown.start,view.unit)}</strong>
    <span><i style={{background:'var(--ge-check)'}} aria-hidden="true"/>In {amount(shown.in)}</span><span><i style={{background:OUT}} aria-hidden="true"/>Out {amount(shown.out)}</span><span>{shown.count} transaction{shown.count===1?'':'s'}</span></div>}
  </div>
  <p className="inv-note">By {view.unit}, in {extra.unit}, {view.moves>=extra.sampled?`from the ${extra.sampled} most recent transactions read`:`from ${view.moves} dated transactions among the ${extra.sampled} most recent read`}; earlier transactions are not counted.</p>
 </section>;
}

/** Marks that the public index gives an address, in plain words. */
const MARKS:Record<string,string>={cloud:'it runs in a cloud service',cdn:'it belongs to a network that delivers other sites',vpn:'it is a VPN exit',tor:'it is a Tor exit',proxy:'it passes on traffic of others',honeypot:'it may be a trap for attackers',database:'it runs a database',iot:'it is a small connected device',ics:'it controls machines','eol-product':'it runs software that gets no more repairs','eol-os':'its system gets no more repairs','self-signed':'its certificate is signed by itself',starttls:'its mail can be encrypted',scanner:'it scans other addresses',compromised:'it may be under the control of others',malware:'it was seen with harmful software'};
/** What the public index lists on an address: each open service in a row (marked ones are rarely meant to be reachable). */
export function HostVisual({ports}:{ports?:ToolSection}){
 const rows=ports?.table?.rows||[],marks=(ports?.tags||[]).map(tag=>MARKS[tag]||`it is marked “${tag}”`);
 return rows.length>0?<section className="inv-section" aria-label="Open services"><h3>Open services</h3>
   <ul className="inv-ports">{rows.map(row=><li key={row.cells[0]} data-warn={row.warn||undefined}>
    <strong>{row.cells[0]}</strong><span>{row.cells[1]}</span>{row.warn&&<small><AlertTriangle size={12} aria-hidden="true"/>Rarely meant to be reachable</small>}</li>)}</ul>
   {marks.length>0&&<p className="inv-note">The index also says that {marks.length>1?`${marks.slice(0,-1).join(', ')} and ${marks.at(-1)}`:marks[0]}.</p>}
  </section>:null;
}
export function MailVisual({extra}:{extra:MailExtra}){
 if(!extra.hops.length)return null;
 return <section className="inv-section"><h3>Server to server</h3><ol className="inv-hops">{extra.hops.map((hop,index)=><li key={index}><div><strong>{hop.by||'Server not named'}</strong><small>{[hop.from&&`from ${hop.from}`,hop.ip,hop.protocol].filter(Boolean).join(' · ')}</small></div><span>{hop.delaySeconds===null?index?'Time not given':'Start':hop.delaySeconds<0?'The clock goes back':hop.delaySeconds<60?`after ${hop.delaySeconds} s`:`after ${Math.round(hop.delaySeconds/60)} min`}</span></li>)}</ol></section>;
}
export {default as ShadowVisual} from './ShadowVisual';
export type {ToolResult};
