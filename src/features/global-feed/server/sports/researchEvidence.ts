import {withSportsRead} from './resources';
import {resolveSportsLeague,getSportsScoreboard,getSportsMatchDetails,getSportsTeamDetails,type SportsMatch} from './service';
import {sportsReadRequest,type SportsReadRequest} from '../../contracts/researchSports';
type Player={id?:string;name?:string;jersey?:string;position?:string;starter?:boolean};
const text=(value:unknown,max=120)=>typeof value==='string'?value.slice(0,max):'';
export function sportsGameProjection(game:SportsMatch){
  const side=(team:SportsMatch['home'])=>({id:text(team.id,30),name:text(team.name,100),score:text(team.score,16),...(team.badge&&/^https:\/\/a\.espncdn\.com\//.test(team.badge)?{badge:team.badge.slice(0,1000)}:{})});
  return {id:text(game.id,30),name:text(game.name,220),status:text(game.status,40),statusDetail:text(game.statusDetail,100),venue:text(game.venue,100),...(game.race?{race:{
    name:text(game.race.name,200),circuit:text(game.race.circuit),place:text(game.race.place),session:text(game.race.session),
    sessions:game.race.sessions.slice(0,8).map(row=>({name:text(row.name),time:text(row.time,40),status:text(row.status)})),
    order:game.race.order.slice(0,24).map(row=>({position:row.position,name:text(row.name),team:text(row.team)}))}}
    :{home:side(game.home),away:side(game.away)}),...(game.startTime?{startTime:game.startTime}:{}),...(game.timeSet!==undefined?{timeSet:game.timeSet}:{}),...(game.clock?{clock:text(game.clock,30)}:{}),...(game.period===undefined?{}:{period:game.period})};
}
export function sportsRosterProjection(players:readonly Player[],side:string){
  return players.filter(player=>player.id&&player.name).slice(0,18).map(player=>({id:side+':'+text(player.id),name:text(player.name),side,jersey:text(player.jersey,12),position:text(player.position,40),...(typeof player.starter==='boolean'?{starter:player.starter}:{}),note:typeof player.starter==='boolean'?'Provider-reported starter flag; no formation was supplied.':'Listed roster member only; starting status and tactical formation were not supplied.'}));
}
/** Public, fixed-provider structured evidence. No inferred win probability,
 * headline fallback, arbitrary URL, bet/trade or private account capability. */
export async function readSportsEvidence(raw:SportsReadRequest,signal:AbortSignal){
  return withSportsRead(signal, () => readProviderEvidence(raw, signal));
}
async function readProviderEvidence(raw:SportsReadRequest,signal:AbortSignal){
  const request=sportsReadRequest.parse(raw),league=resolveSportsLeague(request.league);signal.throwIfAborted();
  if(!league||league.id==='HOME'||league.id==='CUSTOM')throw Error('Choose a supported built-in league.');
  const root='https://site.api.espn.com/apis/site/v2/sports/'+league.endpoint;
  let data:Record<string,unknown>,title:string,url:string,checkedAt:string|undefined;
  if(request.kind==='scoreboard'){
    const games=await getSportsScoreboard(league,request.date);signal.throwIfAborted();
    if(!games.length)throw Error('No provider scoreboard was available for this league.');
    const scope=request.date??'current';
    const observation=games[0].observation;
    if(!observation||observation.provider!=='ESPN'||observation.resource!=='scoreboard'||observation.scope!==scope||
      observation.endpoint!==league.endpoint||observation.league!==league.id||!['ok','partial'].includes(observation.state)||
      observation.count!==games.length||games.some(game=>game.league!==league.id||!game.observation||
        game.observation.scope!==scope||game.observation.endpoint!==league.endpoint||game.observation.league!==league.id||
        game.observation.provider!==observation.provider||game.observation.state!==observation.state||game.observation.count!==games.length||
        game.observation.checkedAt!==observation.checkedAt||game.observation.resource!=='scoreboard'))
      throw Error('The scoreboard did not match this league and day.');
    checkedAt=observation.checkedAt;
    data={scope:request.date??'current',check:games[0].observation,games:games.slice(0,12).map(sportsGameProjection),truncated:games.length>12||observation.state==='partial'};title=league.label+' provider scoreboard'+(request.date?' · '+request.date:'');url=root+'/scoreboard'+(request.date?'?dates='+request.date.replace(/-/g,''):'');
  }else if(request.kind==='match'){
    const match=await getSportsMatchDetails(league,request.id,request.date);signal.throwIfAborted();
    if(!match||('fallback'in match&&match.fallback))throw Error('Only a scoreboard was available. No match roster/formation was qualified.');
    if(!match.match||match.match.id!==request.id||match.match.league!==league.id||
      match.observation?.provider!=='ESPN'||match.observation.endpoint!==league.endpoint||match.observation?.league!==league.id||
      match.observation.resource!=='summary'||match.observation.scope!==request.id||match.observation.state!=='ok')
      throw Error('The summary did not match the selected league and event.');
    checkedAt=match.observation.checkedAt;
    const home=sportsRosterProjection(match.rosters?.home||[],'home'),away=sportsRosterProjection(match.rosters?.away||[],'away');
    const game='match'in match&&match.match? sportsGameProjection(match.match):null;
    const events=(match.scoringEvents||[]).slice(0,12).map(event=>({id:text(event.id,80),type:text(event.type,60),label:text(event.label,100),text:text(event.text,240),teamName:text(event.teamName,100),clock:text(event.clock,30),period:text(event.period,30),score:text(event.score,30)}));
    if(!game&&!home.length&&!away.length&&!events.length)throw Error('The provider returned no qualified match, roster or event data.');
    data={id:request.id,selectedScoreDay:request.date,check:match.observation,games:game?[game]:[],events,roster:[...home,...away],truncated:(match.rosters?.home?.length||0)>18||(match.rosters?.away?.length||0)>18||(match.scoringEvents?.length||0)>12};title=league.label+' match '+request.id+' snapshot';url=root+'/summary?event='+request.id;
  }else{
    const team=await getSportsTeamDetails(league,request.id);signal.throwIfAborted();
    if(!team?.team?.name||team.team.id!==request.id)throw Error('No qualified team record was returned.');
    checkedAt=team.checkedAt?.roster;
    if(!checkedAt)throw Error('The team roster was unavailable.');
    const athletes=team.roster.flatMap(group=>group.athletes),players=sportsRosterProjection(athletes,'team');
    data={id:request.id,name:team.team.name,scope:'current roster',roster:players,truncated:athletes.length>18,providerErrors:team.diagnostics.errors.slice(0,4)};title=team.team.name+' roster snapshot';url=root+'/teams/'+request.id+'/roster';
  }
  const capturedAt=Date.parse(checkedAt||'');
  if(!Number.isFinite(capturedAt))throw Error('No sports acquisition time was available.');
  const partial=data.truncated?'Partial snapshot. Some rows were unavailable or exceeded the display limit. ':'';
  return{kind:request.kind,league:league.id,title,url,source:'ESPN public structured sports data',capturedAt,data,note:partial+'Provider snapshot, possibly cached; not a guaranteed live feed. Roster membership does not establish a starting lineup, tactical formation or current availability. Scores retain provider game status. No inferred probability/odds or unsupported positional claims were included.'};
}
