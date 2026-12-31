import type {InvestigationContext} from './investigationContext';

/** Only a supplied day or zoned timestamp becomes publication context. */
export function publicationContextRange(raw:unknown):InvestigationContext['timeRange']|undefined{if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d{2}:\d{2}))?$/.test(raw)||!Number.isFinite(Date.parse(raw)))return;const start=new Date(raw).toISOString();if(raw.length===10&&start.slice(0,10)!==raw)return;return {basis:'publication',start,end:raw.length===10?new Date(Date.parse(start)+86400000-1).toISOString():start};}
