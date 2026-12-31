import {z} from 'zod';
import {MapLayerRequestError} from './layerAdapters';
import type {WeatherSeries,TrafficSnapshot} from '../../../shared/worldView';
const number=z.number().finite(),coordinate=z.object({lat:number.min(-90).max(90),lng:number.min(-180).max(180)}),date=z.string().max(100).refine(value=>Number.isFinite(Date.parse(value)));
const weather=z.object({location:coordinate,fetchedAt:date,model:z.string().max(1000),mode:z.enum(['forecast','reanalysis']),runAt:date.nullable(),attribution:z.string().max(1000),frames:z.array(z.object({validAt:date,temperatureC:number.nullable(),precipitationMm:number.nullable(),windKmh:number.nullable(),windDirection:number.nullable(),pressureHpa:number.nullable(),code:number.nullable()})).max(9000)});
const traffic=z.object({location:coordinate,fetchedAt:date,attribution:z.string().max(1000),coverage:z.string().max(2000),remaining:number.nonnegative(),features:z.array(z.object({id:z.string().max(500),title:z.string().max(1500),kind:z.enum(['flow','incident']),path:z.array(coordinate).min(1).max(10000),currentSpeedKmh:number.optional(),freeFlowSpeedKmh:number.optional(),confidence:number.optional(),closed:z.boolean().optional(),startAt:date.optional(),endAt:date.optional(),delaySeconds:number.optional()})).max(5000)});
export function parseConditionPayload(kind:'weather',value:unknown):WeatherSeries;
export function parseConditionPayload(kind:'traffic',value:unknown):TrafficSnapshot;
export function parseConditionPayload(kind:'weather'|'traffic',value:unknown){const parsed=(kind==='weather'?weather:traffic).safeParse(value);if(!parsed.success)throw new MapLayerRequestError('Provider returned an invalid '+kind+' payload. See layer status; no values were inferred.');return parsed.data;}
