import {sportsInstant,calendarDay} from '../../../../features/global-feed/contracts/sportsObservations';
import type {SportsReviewRow} from '../../../../shared/sportsReview';

const rec=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const list=(value:unknown):unknown[]=>Array.isArray(value)?value:[];
const text=(value:unknown,max=240)=>typeof value==='string'?value.trim().slice(0,max):
  typeof value==='number'&&Number.isFinite(value)?String(value):'';
const count=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:0;
const boundedCount=(value:number)=>Math.min(Number.MAX_SAFE_INTEGER,value);
type Projection={rows:SportsReviewRow[];omitted:number;coverage?:string};
type Mode='compact'|'body';
const row=(label:string,value:unknown,role:SportsReviewRow['role']='fact',context?:string):SportsReviewRow[]=>{
  const shown=text(value,400);return label&&shown?[{label,value:shown,role,...(context?{context:context.slice(0,300)}:{})}]:[];
};
const when=(value:unknown)=>{const date=text(value,48);return sportsInstant(date)!==undefined?date:undefined;};
const series=(input:unknown[],limit:number,project:(value:unknown)=>SportsReviewRow[]):Projection=>{
  const rows=input.slice(0,limit).flatMap(project);return {rows,omitted:input.length-rows.length};
};
const describe=(...values:unknown[])=>values.map(value=>text(value,100)).filter(Boolean).join(' · ').slice(0,300);
const combine=(...parts:Projection[]):Projection=>({rows:parts.flatMap(part=>part.rows),omitted:boundedCount(parts.reduce((sum,part)=>sum+part.omitted,0))});

/** Only whitelisted fields from the exact retained section enter the view.
 * No identifier becomes an endpoint, no document or provider packet is returned. */
export function sportsReviewRows(slot:string,value:unknown,mode:Mode):Projection{
  const data=rec(value);
  if(slot==='listing')return {rows:[],omitted:0,coverage:'The provider listing confirms this subject’s identity and competition. Related records require their own access checks.'};
  if(slot==='event'){
    const clock=when(data.startTime),race=rec(data.race);
    const timing=clock?data.timeSet===true?row('Scheduled start',clock):row('Listed start day',clock.slice(0,10),'fact','Time of day unconfirmed'):[];
    const rows=[...row('Status',data.status),...row('Status detail',data.statusDetail),...timing,
      ...row('Period',data.period),...row('Clock',data.clock),...row('Venue',data.venue),...row('Phase',data.phase)];
    if(data.race){
      const order=series(list(race.order),80,item=>{const value=rec(item);return row(text(value.name),value.position,'fixture',text(value.team));});
      return {rows:[...row('Circuit',race.circuit),...row('Session',race.session),...rows,...order.rows],omitted:order.omitted,
        coverage:'Provider-reported race order when supplied; ranking does not establish a final result.'};
    }
    const sides=[rec(data.away),rec(data.home)];
    // Preserve a missing score as missing. Zero remains a real reported value.
    for(const side of sides)rows.push(...row(text(side.name),side.score,'score','Reported score'));
    return {rows,omitted:0};
  }
  if(slot==='summary'){
    const box=series(list(data.statistics),160,item=>{const v=rec(item);return row(text(v.label),v.value,'box',text(v.context,300));});
    const plays=series(list(data.scoring),160,item=>{const v=rec(item);return row(text(v.label),v.value,'play',text(v.context,300));});
    const out=combine(box,plays);
    return {...out,omitted:boundedCount(out.omitted+count(data.omitted)),
      coverage:'Provider scoring list bounded to 160 entries; earlier coverage is unknown.'+
        (count(data.extraGroups)?' Additional box-score groups excluded: '+count(data.extraGroups)+'.':'')};
  }
  if(slot==='profile'){
    const team=rec(data.listedTeam||data.team);
    return {rows:[...row('Record',data.recordSummary??data.record),...row('Standing',data.standingSummary??data.standing),
      ...row('Venue',data.venue),...row('Position',data.position),...row('Jersey',data.jersey),...row('Status',data.status),
      ...row('Listed team',team.name)],omitted:0};
  }
  if(slot==='statistics'){
    const stats=series(list(data.stats),80,item=>{const v=rec(item);return row(text(v.label),v.value,'metric',describe(v.category,v.unit,v.rank));});
    const leaders=series(list(data.leaders),16,item=>{const v=rec(item);return row(text(v.label),v.value,'leader',text(v.athlete));});
    const scope=row('Statistics scope',data.statsScope);
    const out=combine(stats,leaders);
    return {rows:[...scope,...out.rows],omitted:out.omitted,...(mode==='compact'?{coverage:'Compact retained section is bounded to 80 statistics and 16 leaders. Any earlier omissions are unknown.'}:{})};
  }
  if(slot==='roster'){
    const out=series(list(data.roster),160,item=>{const v=rec(item);return row(text(v.name),'Listed','athlete',describe(v.group,v.position,text(v.jersey)?'Jersey '+text(v.jersey):''));});
    return {...out,omitted:boundedCount(out.omitted+count(data.rosterOmitted)),coverage:'Provider-listed roster at the time checked; starting lineup and availability are not established.'};
  }
  if(slot.startsWith('schedule')){
    const out=series(list(data.schedule),mode==='compact'?48:128,item=>{
      const v=rec(item),label=text(v.name)||text(v.opponent),status=text(v.status);
      const date=text(v.date,48);
      const day=calendarDay(date)?date:undefined;
      const instant=when(date);
      if(!label||!status)return [];
      return [{label,value:describe(status,v.score),role:'fixture',...(instant?{instant}:{}),
        ...(text(v.result,24)?{result:text(v.result,24)}:{}),context:describe(day&&day+' · Time not set',v.homeAway,v.statusDetail,v.venue)}];
    });
    return {...out,omitted:boundedCount(out.omitted+count(data.scheduleOmitted)),
      coverage:[
        list(data.scheduleIssues).includes('schedule:conflicting-duplicates') && 'ESPN returned conflicting entries for the same fixture. All versions of that fixture were excluded.',
        data.scheduleSourceOmitted && 'The full provider response could not be retained.',
        'Results cover only the saved schedule. Events without a recorded result are grouped separately.',
      ].filter(Boolean).join(' ')};
  }
  return {rows:[],omitted:0};
}

/** A qualified research citation is a different retained source. Do not resolve
 * through the Sports Desk listing or carry its original provider packet. */
export function sportsReviewCitation(kind:string,value:unknown,league?:string):Array<{slot:string}&Projection>{
  const data=rec(value);
  if(kind==='identity'){
    return [{slot:'identity',rows:[...row('Team',data.name??data.teamName??data.team,'identity'),...row('Side',data.side,'identity'),
      ...row('Assignment',data.note,'identity')],omitted:0,
      coverage:'Provider identity and emblem assignment. No image URL or participant expansion is supplied.'}];
  }
  const panels:Array<{slot:string}&Projection>=[];
  const games=list(data.games);
  if(games.length||kind==='scoreboard'){
    if(kind==='match'&&games.length===1){
      // Older research projections may omit the confirmed kickoff-time flag.
      // Racing snapshots lacking a race shape cannot establish two sides.
      const game=rec(games[0]);
      panels.push({slot:'event',...sportsReviewRows('event',{...game,...(league==='F1'&&!game.race?{race:{}}:{})},'compact')});
    }else{
      const out=series(games,12,item=>{
        const v=rec(item),away=rec(v.away),home=rec(v.home);
        const label=text(v.name)||(league!=='F1'?describe(away.name,home.name):'');
        const scores=(league==='F1'?[]:[away,home]).flatMap(side=>text(side.name)&&text(side.score)?[text(side.name)+' '+text(side.score)]:[]);
        const rows=row(label,describe(v.status,...scores),'fixture',describe(v.statusDetail,v.venue,v.timeSet!==true&&when(v.startTime)?'Listed date '+String(v.startTime).slice(0,10):''));
        return rows.map(item=>({...item,...(v.timeSet===true&&when(v.startTime)?{instant:when(v.startTime)}:{})}));
      });
      panels.push({slot:'scoreboard',...out});
    }
  }
  if(Array.isArray(data.events)){
    const out=series(list(data.events),12,item=>{const v=rec(item);return row(text(v.label)||text(v.type),v.text,'play',describe(v.teamName,v.period,v.clock,v.score));});
    panels.push({slot:'summary',...out});
  }
  if(Array.isArray(data.roster)){
    const out=series(list(data.roster),36,item=>{const v=rec(item);return row(text(v.name),v.starter===true?'Provider lists starter':v.starter===false?'Provider lists non-starter':'Listed','athlete',
      describe(v.side,v.position,text(v.jersey)?'Jersey '+text(v.jersey):''));});
    panels.push({slot:'roster',...out,coverage:'Provider-listed roster and explicit starter flags only. No formation or current availability is established.'});
  }
  // Existing qualified snapshots may have only limited scalar evidence.
  if(!panels.length)panels.push({slot:'event',rows:row('Reported score',data.score,'metric'),omitted:0});
  if(data.truncated===true)for(const panel of panels)panel.coverage=[panel.coverage,'The retained snapshot reports truncation; the total omitted count is unknown.'].filter(Boolean).join(' ');
  return panels;
}
