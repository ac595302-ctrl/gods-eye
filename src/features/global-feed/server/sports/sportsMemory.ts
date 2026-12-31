import {scheduleEvidence} from './scheduleEvidence';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { sectionUnavailable, type SportsProof } from '../../../../platform/memory/server/sources/sportsSections';
import { promoteSportsSection, sportsLink, type SportsStore } from './sportsPromotion';
import type { SportsAthleteProfile, SportsLeagueConfig, SportsMatch, SportsTeamDetail } from './service';

export const sportsKeys = {
  league: (league: Pick<SportsLeagueConfig, 'endpoint'>) => `sports-league:espn:${league.endpoint}`,
  team: (league: Pick<SportsLeagueConfig, 'endpoint'>, teamId: string) => `sports-team:espn:${league.endpoint}:${teamId}`,
  match: (league: Pick<SportsLeagueConfig, 'endpoint'>, matchId: string) => `sports-match:espn:${league.endpoint}:${matchId}`,
  athlete: (league: Pick<SportsLeagueConfig, 'endpoint'>, athleteId: string) => `sports-athlete:espn:${league.endpoint}:${athleteId}`,
};

/** Index lookup only. Responses must use the IDs on accepted receipts. */
export const sportsMemoryId = canonicalObjectId;
const idOK = (value:string) => /^[A-Za-z0-9._-]{1,64}$/.test(value);
const usable = (league:SportsLeagueConfig|null|undefined):league is SportsLeagueConfig =>
  !!league?.endpoint && league.id!=='HOME' && /^[a-z0-9._-]{1,28}\/[a-z0-9._-]{1,48}$/i.test(league.endpoint);
const base = (league:SportsLeagueConfig) => ({endpoint:league.endpoint,league:league.label});
type ReadClock = {checkedAt?:string; requestedAt?:string; resource?:string; scope?:string};
function leagueRecord(store:SportsStore, league:SportsLeagueConfig, clock:ReadClock) {
  return promoteSportsSection(store,{
    ...base(league),...clock,key:sportsKeys.league(league),slot:'league',kind:'entity',subtype:'organization',
    name:league.label,organizationKind:'sports_league',identifiers:{espnLeague:league.endpoint},fields:{},
    description:`${league.label}, a competition listed by ESPN.`,payload:base(league),
  }).proof;
}
function teamRecord(store:SportsStore, league:SportsLeagueConfig, leagueId:string, team:{id:string;name:string}, clock:ReadClock) {
  if (!idOK(team.id) || !team.name || team.name==='TBD') throw sectionUnavailable();
  const description=`${team.name}, a team listed by ESPN for ${league.label}.`;
  return promoteSportsSection(store,{
    ...base(league),...clock,key:sportsKeys.team(league,team.id),slot:'listing',kind:'entity',subtype:'organization',
    name:team.name,organizationKind:'sports_team',identifiers:{espnTeam:league.endpoint+':'+team.id},fields:{},
    description,payload:{id:team.id,name:team.name},
    relations:[sportsLink('subject','member_of',leagueId,description)],
  }).proof;
}
const eventState = (value:string) => /^(final|full time|ft|ended|post)$/i.test(value) ? 'post'
  : /^(scheduled|pre|tbd)$/i.test(value) ? 'pre' : /^(live|in progress|in)$/i.test(value) ? 'in' : 'other';
export type MatchReceipt = { event:SportsProof; home?:SportsProof; away?:SportsProof; listing:SportsProof };
function saveMatch(store:SportsStore,league:SportsLeagueConfig,match:SportsMatch):MatchReceipt {
  const { observation,home,away,race,id }=match;
  if (!idOK(id) || (observation && (observation.endpoint!==league.endpoint || !observation.checkedAt
    || !['partial','ok'].includes(observation.state))) || (!race && home.id===away.id)) throw sectionUnavailable();
  const clock={ checkedAt:observation?.checkedAt,requestedAt:observation?.requestedAt,scope:observation?.scope,resource:observation?.resource };
  const competition=leagueRecord(store,league,clock);
  const first=race?undefined:teamRecord(store,league,competition.objectId,home,clock);
  const second=race?undefined:teamRecord(store,league,competition.objectId,away,clock);
  const key=sportsKeys.match(league,id);
  const name=race?.name || `${away.name} at ${home.name}`;
  const state=eventState(match.status);
  const subject={...base(league),...clock,key,name,kind:'event' as const,subtype:'sports_match',identifiers:{espnEvent:league.endpoint+':'+id}};
  const sides = race ? undefined : {home:home.id,away:away.id};
  const fixtures=[sportsLink('subject','part_of',competition.objectId,`ESPN lists ${name} in ${league.label}.`)];
  if(first&&second) fixtures.push(sportsLink(first.objectId,'participates_in','subject',`ESPN lists ${home.name} as the home side.`,'home'),
    sportsLink(second.objectId,'participates_in','subject',`ESPN lists ${away.name} as the away side.`,'away'));
  const listing=promoteSportsSection(store,{...subject,slot:'listing',fields:{sides},description:`${league.label} · ${name} · ESPN listing.`,
    payload:{id,name,sides},relations:fixtures}).proof;
  const score=home.score!=='' && away.score!=='' && home.score!=null && away.score!=null
    ? `${away.name} ${away.score}, ${home.name} ${home.score}` : 'Score not supplied';
  const status=race?`${race.circuit} · ${race.session} · ${match.status}`
    : state==='post'?`Final: ${score}`:state==='in'?`In progress when read: ${score}`:match.statusDetail||match.status;
  const fields={state,sides,period:match.period,clock:match.clock,status:match.status,statusDetail:match.statusDetail||'Not supplied',startTime:match.startTime||'unknown',
    timeSet:match.timeSet??'unknown',venue:match.venue||null,phase:match.phase||null,
    ...(race?{race}:{home,away})};
  const description=[league.label+' · '+name+'.', status+'.',
    match.startTime && (match.timeSet===false ? 'Day listed, start time unconfirmed.' : 'Start: '+match.startTime+'.'),
    match.venue && 'Venue: '+match.venue+'.','Reported by ESPN.'].filter(Boolean).join(' ');
  const event=promoteSportsSection(store,{...subject,slot:'event',fields,description,payload:{id,name,...fields}}).proof;
  return { event,home:first,away:second,listing:{...listing,revision:event.revision} };
}

/** Each game is atomic. The route owner schedules slices between responses. */
export function retainSportsMatches(store:SportsStore,matches:readonly SportsMatch[],leagueOf:(match:SportsMatch)=>SportsLeagueConfig|null) {
  const accepted=new Map<string,MatchReceipt>();
  for(const match of matches) {
    const league=leagueOf(match);
    if(!usable(league)) continue;
    const receipt=store.inWorldMemoryTransaction(()=>saveMatch(store,league,match));
    accepted.set(sportsKeys.match(league,match.id),receipt);
  }
  return accepted;
}

function combined(proofs:SportsProof[]) {
  const last=proofs.at(-1);
  if (!last) throw sectionUnavailable();
  return { objectId:last.objectId, revision:last.revision, sections:proofs.map(proof=>({...proof,revision:last.revision})) };
}

export function retainSportsTeam(store:SportsStore,league:SportsLeagueConfig,detail:SportsTeamDetail) {
  const {team,checkedAt,stats,leaders,schedule,requestedSeason,seasonYear,scheduleOmitted}=detail;
  if (!usable(league)||!idOK(team.id)||!team.name) throw sectionUnavailable();
  return store.inWorldMemoryTransaction(()=>{
    const key=sportsKeys.team(league,team.id);
    const first=checkedAt && Object.values(checkedAt).filter(Boolean).sort().at(0);
    const clock={checkedAt:first,resource:'team'};
    const competition=leagueRecord(store,league,clock);
    const proofs=[teamRecord(store,league,competition.objectId,team,clock)];
    const subject={...base(league),key,name:team.name,kind:'entity' as const,subtype:'organization',
      organizationKind:'sports_team',identifiers:{espnTeam:league.endpoint+':'+team.id}};
    // Older readers supply no section receipts. Never turn an explicit
    // failure into an empty roster or a new set of zero statistics.
    const present=(slot:keyof NonNullable<typeof checkedAt>) => checkedAt ? !!checkedAt[slot] :
      !detail.diagnostics.errors.some(error=>error.startsWith(slot+':unavailable'));
    if (present('profile')) {
      const description=[`${team.name}, a ${league.label} team.`,team.recordSummary && 'Record '+team.recordSummary+' when read.',
        team.standingSummary && team.standingSummary+'.',team.venue && 'Home venue: '+team.venue+'.','Listed by ESPN.'].filter(Boolean).join(' ');
      proofs.push(promoteSportsSection(store,{...subject,slot:'profile',checkedAt:checkedAt?.profile,description,payload:team,
        fields:{record:team.recordSummary,standing:team.standingSummary,abbreviation:team.abbreviation,logo:team.logo,venue:team.venue}}).proof);
    }
    if (present('roster')) {
      const active=detail.roster.flatMap(group=>group.athletes.map(({id,name,position,jersey})=>({id,name,position,jersey,group:group.group})));
      proofs.push(promoteSportsSection(store,{...subject,slot:'roster',checkedAt:checkedAt?.roster,
        description:`${team.name} · ESPN lists ${active.length} roster entries.`,payload:detail.roster,
        fields:{roster:active.slice(0,160),rosterOmitted:Math.max(0,active.length-160)}}).proof);
    }
    if (present('statistics')) {
      proofs.push(promoteSportsSection(store,{...subject,slot:'statistics',checkedAt:checkedAt?.statistics,
        description:`${team.name} · ${stats.length} team statistics supplied by ESPN.`,payload:{stats,leaders},
        fields:{stats:stats.slice(0,80),leaders:leaders.slice(0,16)}}).proof);
    }
    if(present('schedule')&&(requestedSeason==null||requestedSeason===seasonYear)&&
      !(detail.diagnostics.errors.includes('schedule:mixed-seasons')&&!seasonYear)){
      const slot = requestedSeason==null?'schedule':`schedule-${requestedSeason}` as const;
      let acquisition=detail[scheduleEvidence];
      // A large normalized season must still be usable when adding its raw
      // response would exceed the existing 1 MiB envelope limit.
      if (acquisition?.gzipBase64 &&
          acquisition.gzipBase64.length + Buffer.byteLength(JSON.stringify(schedule)) > 1_048_576 - 8192) {
        const {url,sha256,bytes}=acquisition;
        acquisition={url,sha256,bytes,omitted:'size'};
      }
      const issues=detail.diagnostics.errors.filter(code=>code.startsWith('schedule:'));
      const conflicting=issues.includes('schedule:conflicting-duplicates');
      // Withheld versions may change while all displayed fixtures stay the same.
      // A normal refresh of an unchanged, complete schedule reuses its receipt.
      const coverage={
        ...(issues.length ? {scheduleIssues:issues} : {}),
        ...(acquisition?.omitted ? {scheduleSourceOmitted:acquisition.omitted} : {}),
      };
      const state=conflicting?' Conflicting fixtures excluded.':scheduleOmitted?' Partial schedule.':'';
      proofs.push(promoteSportsSection(store,{...subject,slot,checkedAt:checkedAt?.schedule,acquisition,
        description:`${team.name} · ${seasonYear||requestedSeason||'Current'} schedule · ${schedule.length} events from ESPN.${state}`,
        payload:{schedule,seasonYear,requestedSeason,scheduleOmitted,...coverage,
          ...(acquisition?.gzipBase64 ? {hasScheduleResponse:true} : {}),
          ...(conflicting&&acquisition ? {conflictSource:acquisition.sha256} : {})},
        fields:{seasonYear,schedule:schedule.slice(0,48),scheduleOmitted:(scheduleOmitted||0)+Math.max(0,schedule.length-48),...coverage}}).proof);
    }
    return combined(proofs);
  });
}

export function retainSportsAthlete(store:SportsStore,league:SportsLeagueConfig,athlete:SportsAthleteProfile,
  hint?:{id:string;name:string}|null) {
  if(!usable(league)||!idOK(athlete.id)||!athlete.name||athlete.availability?.profile===false) throw sectionUnavailable();
  const {availability,checkedAt,listedTeam:team,stats,statsScope,quickStats,...profile}=athlete;
  // Navigation alone is never a membership receipt.
  if (hint && team && hint.id!==team.id) throw sectionUnavailable();
  return store.inWorldMemoryTransaction(()=>{
    const clock={checkedAt:checkedAt?.profile,resource:'athlete'};
    const key=sportsKeys.athlete(league,athlete.id);
    const subject={...base(league),key,name:profile.name,kind:'entity' as const,subtype:'person',
      identifiers:{espnAthlete:league.endpoint+':'+profile.id}};
    const membership=team && teamRecord(store,league,leagueRecord(store,league,clock).objectId,team,clock);
    const facts=[profile.position,profile.jersey && 'Jersey '+profile.jersey,profile.status].filter(Boolean).join(' · ');
    const description=[`${profile.name}, ${league.label} athlete${team?' ('+team.name+')':''}.`,facts,
      'Listed by ESPN; not linked to same-named people from news without review.'].filter(Boolean).join(' ');
    const {position,jersey,headshot,status}=profile;
    const proofs=[promoteSportsSection(store,{...subject,...clock,slot:'profile',description,payload:{profile,team},
      fields:{position,jersey,headshot,status,listedTeam:team},
      relations:membership?[sportsLink('subject','member_of',membership.objectId,`ESPN lists ${profile.name} with ${team!.name}.`)]:[]}).proof];
    if (stats && (checkedAt ? !!checkedAt.statistics : availability?.statistics!==false)) {
      proofs.push(promoteSportsSection(store,{...subject,slot:'statistics',checkedAt:checkedAt?.statistics,
        description:`${athlete.name} · ${statsScope||'ESPN statistics'} · ${stats.length} figures.`,payload:{statsScope,stats,quickStats},
        fields:{statsScope,stats:stats.slice(0,80),quickStats:quickStats?.slice(0,12)}}).proof);
    }
    return combined(proofs);
  });
}
