import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {z} from 'zod';
import {godsEyeDataPath} from '../../../server/dataDirectory';

/** Predictions settings. Owner: the predictions feature. Purpose: the owner's recorded
 * permission for cloud models, the daily run limit and the account-allowance floor.
 * Not research data: no evidence, prediction or answer is stored here (those are canonical
 * Memory records). Identity: one file, schema-versioned; bounded (a few hundred bytes);
 * invalid or missing state falls back to the defaults below; no migration is needed. */
export const PREDICTION_SETTINGS_SCHEMA='gods-eye.prediction-settings.v1';
/** Recorded with a prediction when nobody has changed the switch: cloud models are on by default (owner, 9 Nov 2026). */
export const DEFAULT_CLOUD_BASIS='On by default in Predictions settings.';
const settingsSchema=z.object({
 schema:z.literal(PREDICTION_SETTINGS_SCHEMA),
 cloud:z.object({allowed:z.boolean(),basis:z.string().max(600),changedAt:z.string()}).strict(),
 limits:z.object({runsPerDay:z.number().int().min(1).max(200),minimumRemainingPercent:z.number().int().min(5).max(90)}).strict(),
 usage:z.object({day:z.string(),runs:z.number().int().min(0)}).strict(),
 /** Optional so files written before this field existed still parse; absent means one forecast per run. */
 forecast:z.object({samples:z.union([z.literal(1),z.literal(3)])}).strict().optional(),
}).strict();
export type PredictionSettings=z.infer<typeof settingsSchema>;
export const settingsUpdateSchema=z.object({
 cloudAllowed:z.boolean().optional(),
 runsPerDay:z.number().int().min(1).max(200).optional(),
 minimumRemainingPercent:z.number().int().min(5).max(90).optional(),
 samples:z.union([z.literal(1),z.literal(3)]).optional(),
}).strict();
const today=(now=new Date())=>now.toISOString().slice(0,10);
export const defaultPredictionSettings=(now=new Date()):PredictionSettings=>({schema:PREDICTION_SETTINGS_SCHEMA,
 cloud:{allowed:true,basis:DEFAULT_CLOUD_BASIS,changedAt:''},
 limits:{runsPerDay:20,minimumRemainingPercent:15},usage:{day:today(now),runs:0},forecast:{samples:3}});

export class PredictionSettingsStore{
 constructor(private readonly file=godsEyeDataPath('predictions-settings.json')){}
 read(now=new Date()):PredictionSettings{
  let value=defaultPredictionSettings(now);
  try{if(fs.existsSync(this.file)){const parsed=settingsSchema.safeParse(JSON.parse(fs.readFileSync(this.file,'utf8')));if(parsed.success)value=parsed.data;}}catch{}
  if(value.usage.day!==today(now))value={...value,usage:{day:today(now),runs:0}};
  return value;
 }
 private write(value:PredictionSettings){
  fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});
  const temp=`${this.file}.${crypto.randomUUID()}.tmp`;
  try{fs.writeFileSync(temp,JSON.stringify(value,null,1),{mode:0o600,flag:'wx'});fs.renameSync(temp,this.file);}
  finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
  return value;
 }
 update(raw:unknown,now=new Date()){
  const input=settingsUpdateSchema.parse(raw),current=this.read(now);
  const cloud=input.cloudAllowed===undefined||input.cloudAllowed===current.cloud.allowed?current.cloud
   :{allowed:input.cloudAllowed,basis:input.cloudAllowed?'Turned on by the operator in Predictions settings.':'Turned off by the operator in Predictions settings.',changedAt:now.toISOString()};
  return this.write({...current,cloud,forecast:{samples:input.samples??current.forecast?.samples??3},limits:{runsPerDay:input.runsPerDay??current.limits.runsPerDay,minimumRemainingPercent:input.minimumRemainingPercent??current.limits.minimumRemainingPercent}});
 }
 /** Counts one model run against today's limit, or refuses it. Dry runs are not counted. */
 reserveRun(now=new Date()){
  const current=this.read(now);
  if(current.usage.runs>=current.limits.runsPerDay)throw Object.assign(Error(`Today's Predictions limit of ${current.limits.runsPerDay} model runs is reached. Raise it in Predictions settings or wait until tomorrow (UTC).`),{statusCode:429});
  return this.write({...current,usage:{day:current.usage.day,runs:current.usage.runs+1}});
 }
}
