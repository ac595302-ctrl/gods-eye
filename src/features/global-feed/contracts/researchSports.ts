import {z} from 'zod';
import { calendarDay } from './sportsObservations';
const scoreDay = z.string().length(10).refine(calendarDay);
export const sportsLeagueId=z.enum(['NFL','NBA','MLB','NHL','PL','LL','UCL','F1','MLS','WNBA','CFB']);
export const sportsDeskContext=z.object({desk:z.literal('sports'),league:sportsLeagueId.optional(),date:scoreDay.optional(),matchId:z.string().regex(/^\d{1,18}$/).optional(),teamId:z.string().regex(/^\d{1,18}$/).optional()}).strict()
  .refine(value=>(!!value.league||!(value.date||value.matchId||value.teamId))&&!(value.matchId&&value.teamId));
export type SportsDeskContext=z.infer<typeof sportsDeskContext>;
/** User-visible context only; never expands a provider/tool permission. */
export function selectedSportsContext(league:unknown,match?:{id?:unknown;league?:unknown}|null,team?:{id?:unknown}|null,date?:string|null):SportsDeskContext{
  const choice=sportsLeagueId.safeParse(match?.league||league);
  const id=(value:unknown)=>typeof value==='string'&&/^\d{1,18}$/.test(value)?value:undefined;
  return {desk:'sports',...(choice.success?{league:choice.data}:{}),...(choice.success&&date&&calendarDay(date)?{date}:{}),...(choice.success&&id(match?.id)?{matchId:id(match?.id)}:{}),...(!match&&choice.success&&id(team?.id)?{teamId:id(team?.id)}:{})};
}
export const sportsReadRequest=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('scoreboard'),league:sportsLeagueId,date:scoreDay.optional()}).strict(),
  z.object({kind:z.literal('match'),league:sportsLeagueId,date:scoreDay.optional(),id:z.string().regex(/^\d{1,18}$/)}).strict(),
  z.object({kind:z.literal('team'),league:sportsLeagueId,id:z.string().regex(/^\d{1,18}$/)}).strict(),
]);
export type SportsReadRequest=z.infer<typeof sportsReadRequest>;

/** The chosen scoreboard day is navigation scope. It does not date a
 * current roster or prove an event took place on the same UTC day. */
export function scopedSportsRequest(request:SportsReadRequest,desk?:SportsDeskContext):SportsReadRequest{
  if(!desk?.date||desk.league!==request.league||request.kind==='team'||request.date)return request;
  if(request.kind==='match'&&desk.matchId!==request.id)return request;
  return {...request,date:desk.date};
}
