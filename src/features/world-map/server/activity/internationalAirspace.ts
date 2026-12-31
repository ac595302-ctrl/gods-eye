import { load } from 'cheerio';
import { z } from 'zod';
import type { RestrictionNotice, RestrictionRead } from '../../contracts/restrictions';
import type { ProxiedFeedCache, ProxiedFeedPolicy } from '../proxiedFeedCache';
import { hasFirReference } from './firBoundaries';
import { readAirRestrictions } from './airRestrictions';

export const EASA_POLICY:ProxiedFeedPolicy = {
  host:'www.easa.europa.eu',label:'EASA conflict zone bulletins',minIntervalMs:30*60_000,maxPer24h:144,
  maxStaleMs:3*3600_000,basis:'Shared on-demand registry and matching FIR references, no background polling.',
};
const index='https://www.easa.europa.eu/en/domains/air-operations/czibs/export-json?page&_format=json';
const terms='https://www.easa.europa.eu/en/copyright-disclaimer';
const issuer='European Union Aviation Safety Agency (EASA)';
const registry=z.object({ conflict_zones:z.array(z.object({status:z.string()}).passthrough()).min(1).max(500) });
const bulletin=z.object({
  Nid:z.string().regex(/^\d{1,10}$/),name:z.string().trim().min(1).max(165),country:z.string().trim().min(1).max(150),
  issued_date:z.string().min(10),valid_until_date:z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/),
});

// The JSON coordinates, where present, are representative points. They do
// not define an affected zone. Only a separate publication can supply it.
export function easaBulletins(body:string,now:number):RestrictionNotice[] {
  const items=registry.parse(JSON.parse(body)).conflict_zones;
  const today=new Date(now).toISOString().slice(0,10);
  const rows:RestrictionNotice[]=[];
  for(const item of items) {
    if(item.status!=='Active') continue;
    const b=bulletin.parse(item);
    const issued=z.string().date().parse(b.issued_date.slice(0,10));
    const until=z.string().date().parse(b.valid_until_date.split('/').reverse().join('-'));
    if(issued>today || until<today || until<issued) continue;
    rows.push({id:'easa-czib-'+b.Nid,kind:'air-advisory',title:'EASA · '+b.name,area:b.country,issuer,
      url:'https://www.easa.europa.eu/en/node/'+b.Nid,bulletin:{issued,until},terms,
      scope:'EASA conflict zone bulletin. Check the original for the affected airspace, operators, recommended flight levels and exceptions.'});
  }
  if(rows.length>80 || new Set(rows.map(row=>row.id)).size!==rows.length) throw Error('Unexpected EASA register.');
  return rows;
}

export function detailedBulletin(row:RestrictionNotice,html:string):RestrictionNotice {
  if(!row.bulletin || row.kind!=='air-advisory') return row;
  const $=load(html);
  const field=(name:string)=>$('.field-name-field-easa-'+name+' .field-item').text().replace(/\s+/g,' ').trim();
  const code=field('czib-number');
  const extent=/^All altitudes\/flight levels in the airspace of FIR ([\p{L} .-]+) \(([A-Z]{4})\)\.?$/iu.exec(field('cz-aff-air'));
  if(!/^CZIB-[\d-]+(?:\s*R\d+)?$/i.test(code) || field('cz-status')!=='Active' || !extent) return row;
  const [,name,fir]=extent;
  const advice=field('cz-recommendations').toLowerCase();
  const applies=field('applicability-descr');
  if(!/965\/2012/.test(applies) || !/TCO authorisation/.test(applies) ||
    !advice.startsWith(('Air operators should:1) Not operate within FIR '+name+' ('+fir+') at all altitudes and flight levels;').toLowerCase())) return row;
  return {...row,wholeFir:fir,codes:[fir],title:'EASA · '+code+' · '+row.area,area:row.area+' · '+fir,
    scope:'EASA advises covered operators to avoid the entire '+name+' flight information region at all levels. Applies to operators under EU Regulation 965/2012 and EASA-authorised third-country operators flying to, from or within the EU under that authorisation. Check the bulletin for updates.'};
}

type Cache=Pick<ProxiedFeedCache,'read'>;
async function readEasa(cache:Cache,signal:AbortSignal,now:number):Promise<RestrictionRead> {
  const headers={'User-Agent':'GodsEyeLocal/1.0 public research'};
  const result=await cache.read(index,{json:true,maxBytes:300_000,timeoutMs:5000,headers},signal);
  if(result.state==='refused'||result.state==='upstream_error'||result.state==='stale') throw Error('EASA registry unavailable.');
  const readAt=new Date(result.answer.fetchedAt).toISOString();
  const rows=easaBulletins(result.answer.body,now);
  const references:{url:string;html:string;readAt:string}[]=[];
  for(const row of rows.filter(r=>hasFirReference(r.area)).slice(0,2)){
    const detail=await cache.read(row.url,{maxBytes:850_000,timeoutMs:4000,headers},signal).catch(()=>undefined);
    signal.throwIfAborted();
    if(!detail || detail.state==='refused'||detail.state==='upstream_error'||detail.state==='stale') continue;
    const resolved=detailedBulletin(row,detail.answer.body);
    if(resolved===row) continue;
    references.push({url:row.url,html:detail.answer.body,readAt:new Date(detail.answer.fetchedAt).toISOString()});
    rows[rows.indexOf(row)]=resolved;
  }
  const originalBody=JSON.stringify({index,readAt,body:result.answer.body,references,terms});
  return {name:'EASA conflict zone bulletins',originalBody,source:index,terms,credit:issuer,readAt,rows,stale:false,
    coverage:rows.length+' active EASA conflict zone bulletins. Recommendations apply to specified operators.',
    method:'Official status and calendar dates. Only explicit all-level, whole-region recommendations with independently published lateral limits receive outlines.'};
}

/** One Memory observation for the air layer. Do not turn a stale or unavailable
 * authority into a current zero count, or merge a recommendation with a prohibition. */
export async function readInternationalAirspace(cache:Cache,signal:AbortSignal,now:number):Promise<RestrictionRead> {
  const [us,eu]=await Promise.allSettled([readAirRestrictions(cache,signal,now),readEasa(cache,signal,now)]);
  signal.throwIfAborted();
  const faa=us.status==='fulfilled'?us.value:undefined;
  const easa=eu.status==='fulfilled'?eu.value:undefined;
  if(!faa&&!easa) throw Error('No current international airspace reading available.');
  if(!easa) return {...faa!,coverage:faa!.coverage+' EASA unavailable.'};
  if(!faa || faa.stale) return {...easa,coverage:easa.coverage+' Current FAA coverage unavailable.'};
  if(faa.rows.length+easa.rows.length>200) throw Error('Airspace registry exceeds the supported limit.');
  return { ...faa,readAt:faa.readAt<easa.readAt?faa.readAt:easa.readAt,
    originalBody:JSON.stringify({faa:faa.originalBody,easa:easa.originalBody}),
    name:'International airspace notices',credit:faa.credit+' · '+easa.credit,
    coverage:faa.coverage.replace(' and foreign authorities','')+' '+easa.rows.length+' EASA conflict advisories.',
    method:'FAA registry and NOTAM text, EASA active bulletin index and applicable whole-FIR references. Restrictions and recommendations retain separate authority, dates, scope and source. Only verified boundaries are shown.',
    rows:[...faa.rows,...easa.rows]};
}
