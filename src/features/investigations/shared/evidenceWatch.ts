import {z} from 'zod';
/** Watches are local source checks (no model, no network). A thesis left for weeks still needs one (benchmark gap 7, 7 Dec
 * 2026), so consent can run 30 or 90 days; a long watch checks at most every 6 hours, which bounds its run receipts. */
export const LONG_WATCH_DAYS=30,LONG_WATCH_MIN_INTERVAL=360;
export const evidenceWatchRequest=z.object({annotationIds:z.array(z.string().uuid()).min(1).max(20),intervalMinutes:z.union([z.literal(15),z.literal(60),z.literal(360),z.literal(1440)]),durationDays:z.union([z.literal(1),z.literal(7),z.literal(30),z.literal(90)])}).strict()
 .refine(value=>value.durationDays<LONG_WATCH_DAYS||value.intervalMinutes>=LONG_WATCH_MIN_INTERVAL,{message:'A watch of 30 days or more checks every 6 hours or every day.',path:['intervalMinutes']});
export const watchIntervalLabel=(minutes:number)=>minutes<60?`${minutes} minutes`:minutes===60?'hour':minutes<1440?`${minutes/60} hours`:'day';
export interface EvidenceWatch {id:string;conversationId:string;title?:string;error?:string;status:'active'|'paused'|'expired';intervalMinutes:number;expiresAt:string;nextRunAt:string;annotationCount:number;lastRun?:{id:string;at:string;status:'succeeded'|'failed'|'cancelled';message:string;changed:number}}
