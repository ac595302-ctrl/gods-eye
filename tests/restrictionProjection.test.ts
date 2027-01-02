import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachFirBoundaries } from '../src/features/world-map/server/activity/firBoundaries';
import { type RestrictionNotice, NOTICE_FRESH_MS, restrictionNotice } from '../src/features/world-map/contracts/restrictions';
import type { MapActivityReceipt } from '../src/features/world-map/contracts/worldActivity';
import { noticeContext } from '../src/features/world-map/ui/activity/noticeContext';
import { dashedNotice, intersects, projectNotices, noticeFocus, noticeBounds } from '../src/features/world-map/ui/activity/noticeMap';
import { pickSituationLayers, automaticSituationLayers } from '../src/features/world-map/ui/situationLayerPicks';

const now=Date.parse('2026-12-28T15:00:00Z');
const time=(offset=0)=>new Date(now+offset).toISOString();
const source='https://example.org/test';
const row:RestrictionNotice = {id:'one',title:'Example',area:'Cuba · MUFH',wholeFir:'MUFH',issuer:'Example issuer',
  scope:'Test only',url:source,kind:'air-restriction',starts:time(-1000),ends:time(10000)};
const header={name:'Test',readAt:time(),terms:source,credit:'Test',method:'Example',coverage:'Example',source};
const attached=attachFirBoundaries({...header,originalBody:'example',stale:false,rows:[
  row,{...row,id:'unverified',wholeFir:'ZZZZ'},{...row,id:'partial',wholeFir:undefined,codes:['MUFH']}]});
const outlined=attached.rows[0];
const receipt=(entries:RestrictionNotice[],stale=false):MapActivityReceipt=>({
  ...header,history:[],state:'current',sourceId:'test',versionId:'v1',objectId:'obj',digest:'0'.repeat(64),version:1,
  snapshot:{kind:'airRestrictions',data:{rows:entries,stale}},
});
const cuba={west:-82.5,east:-82.1,north:23.2,south:23};
const outside={west:1,east:2,north:12,south:11};

test('full Habana region follows all ten published corners, never a partial or unknown FIR',()=>{
  assert.ok(restrictionNotice.safeParse(outlined).success);
  assert.equal(outlined.rings?.[0].length,22);
  assert.deepEqual(outlined.rings?.[0].slice(0,6),[-86,24,-78,24,-75-10/60,22]);
  assert.deepEqual(outlined.rings?.[0].slice(-2),[-86,24]);
  assert.deepEqual(noticeBounds(outlined),{west:-86,east:-73-20/60,south:18.5,north:24});
  assert.match(outlined.geometrySource!,/^https:\/\/www\.icao\.int\//);
  assert.match(attached.originalBody,/204400N0852100W/);
  assert.ok(attached.rows.slice(1).every(r=>!r.rings&&!noticeFocus(r)));
  assert.equal(restrictionNotice.safeParse({...outlined,geometrySource:undefined}).success,false);
  assert.equal(restrictionNotice.safeParse({...outlined,rings:[[179,1,-179,1,-179,2,179,1]]}).success,false);
});
test('geographic scope uses segment intersection, containing rings and independent places',()=>{
  assert.equal(intersects(outlined.rings![0],cuba),true);
  assert.equal(intersects(outlined.rings![0],outside),false);
  assert.equal(intersects([0,10,3,13,4,15,0,10],outside),true);
  const crossing={west:179,east:-179,north:2,south:0};
  assert.equal(intersects([-179.9,1,-179.5,2,-179.3,1,-179.9,1],crossing),true);
  assert.equal(intersects([0,1,1,2,3,1,0,1],crossing),false);
  const local=projectNotices(receipt([outlined]),{area:outside,additionalPlaces:[{area:cuba,kind:'city',country:'Cuba',
    label:'Havana',countryCode:'CU',lat:23.1,lng:-82.3,range:15000,aliases:[]}]},now);
  assert.ok(local.mapped.has(row.id));
  assert.equal(projectNotices(receipt([outlined]),{area:outside},now).lines.length,0);
});
test('stale, upcoming, ended, withdrawn and expired receipts yield no outline or phantom active count',()=>{
  const r=receipt([outlined]);
  assert.equal(projectNotices(r,undefined,now).nextChange,now+10000);
  const saved = { ...r, state: 'saved' as const };
  assert.equal(projectNotices(saved,undefined,now).nextChange,now+10000);
  assert.equal(projectNotices(saved,undefined,now+10000).local.length,0);
  for(const t of [now-2000,now+10000]){
    const v=projectNotices(r,undefined,t);
    assert.equal(v.local.length,0);assert.equal(v.mapped.size,0);
  }
  for(const record of [null,{...r,state:'saved' as const},{...r,expiresAt:time()},receipt([outlined],true),
    {...r,readAt:time(-NOTICE_FRESH_MS)},{...r,readAt:time(61000)}]){
    assert.equal(projectNotices(record,undefined,now).lines.length,0);
  }
  assert.equal(projectNotices(receipt([{...outlined,starts:undefined}]),undefined,now).lines.length,0);
});
test('situation questions suggest notices, repeated distinct reporting can activate feeds but cannot supply geometry',()=>{
  for(const [question,topic] of [['oil blockade','seaRestrictions'],['no-fly zone','airRestrictions'],['cierre del espacio aéreo','airRestrictions']]){
    assert.equal(pickSituationLayers({words:[],question},[],now)[0].id,topic);
    const story={id:'1',title:question,summary:'',timestamp:now-5000,sourceType:'unified-news' as const};
    assert.deepEqual(automaticSituationLayers({words:[]},[story,story],now),[]);
    assert.ok(automaticSituationLayers({words:[]},[story,{...story,id:'2'}],now).includes(topic));
    assert.equal(projectNotices(undefined,undefined,now).mapped.size,0);
  }
});

import { detailedBulletin, easaBulletins } from '../src/features/world-map/server/activity/internationalAirspace';

test('active EASA entries stay separate from prohibitions and point coordinates never define boundaries',()=>{
  const item={Nid:'111',name:'Airspace of Cuba',country:'Cuba',issued_date:'2026-12-28T00:00:00+0200',
    valid_until_date:'04/01/2027',status:'Active',coordinates:'23.123, -82.11'};
  const body=JSON.stringify({conflict_zones:[item,{...item,status:'Withdrawn',Nid:'112'},
    {...item,valid_until_date:'27/12/2026',Nid:'113'}]});
  const entries=easaBulletins(body,now);
  assert.equal(entries.length,1);
  assert.equal(entries[0].kind,'air-advisory');
  assert.deepEqual(entries[0].bulletin,{issued:'2026-12-28',until:'2027-01-04'});
  assert.equal(entries[0].rings,undefined);
  assert.equal(entries[0].starts,undefined);
  const detail=Object.entries({'czib-number':'CZIB-2026-99','cz-status':'Active',
    'cz-aff-air':'All altitudes/flight levels in the airspace of FIR Habana (MUFH).',
    'applicability-descr':'Regulation (EU) 965/2012 and TCO authorisation',
    'cz-recommendations':'Air operators should:1) Not operate within FIR Habana (MUFH) at all altitudes and flight levels;'})
    .map(([key,value])=>'<div class="field-name-field-easa-'+key+'"><div class="field-item">'+value+'</div></div>').join('');
  assert.equal(detailedBulletin(entries[0],detail.replace('Active','Cancelled')).wholeFir,undefined);
  assert.equal(detailedBulletin(entries[0],detail.replace('All altitudes','Selected sectors')).wholeFir,undefined);
  const advisory=detailedBulletin(entries[0],detail);
  assert.equal(advisory.wholeFir,'MUFH');
  const r=attachFirBoundaries({...header,originalBody:'example',stale:false,rows:[advisory,row]});
  assert.ok(restrictionNotice.safeParse(r.rows[0]).success);
  const combined=projectNotices(receipt(r.rows),undefined,now);
  assert.equal(combined.mapped.size,2);
  assert.deepEqual(combined.lines.map(line=>line.key),['notice-air-restriction']);
  assert.equal(projectNotices(receipt(r.rows),undefined,now+11000).lines.length,1);
  const endDate=Date.parse('2027-01-04T13:28:00Z');
  const lastDay=projectNotices({...receipt(r.rows),readAt:new Date(endDate).toISOString()},undefined,endDate);
  assert.equal(lastDay.local.length,1);
  assert.equal(lastDay.mapped.size,0);
  assert.equal(easaBulletins(body,endDate+86400000).length,0);
});

test('camera follows the named country outside Cuba without inventing a restriction',()=>{
  const japan=noticeContext(' Japan · RJJJ ');
  assert.ok(japan && japan.west<139 && japan.east>139 && japan.south<36 && japan.north>36);
  assert.equal(noticeContext('SOUTH AFRICA')?.name,'South Africa');
  assert.equal(noticeContext('Ukraine')?.name,'Ukraine');
  assert.equal(noticeContext('FAA listed airspace'),undefined);
  assert.equal(noticeContext('waters off Japan'),undefined);
  const unlocated={...row,area:'Japan · RJJJ',wholeFir:'RJJJ'};
  const view=projectNotices(receipt([unlocated]),undefined,now);
  assert.equal(view.mapped.size,0);
  assert.equal(view.lines.length,0);
  assert.equal(noticeFocus(unlocated),undefined);
});

test('published offshore notices outside Cuba keep their exact source bounds until stale',()=>{
  const portugal={...row,area:'Portugal',wholeFir:undefined,geometrySource:source,
    rings:[[-11,39,-10,39,-10,38,-11,38,-11,39]]};
  assert.ok(restrictionNotice.safeParse(portugal).success);
  const fresh=projectNotices(receipt([portugal]),undefined,now);
  assert.deepEqual(fresh.lines[0].rings,portugal.rings);
  assert.deepEqual(noticeBounds(portugal),{west:-11,east:-10,south:38,north:39});
  assert.equal(projectNotices(receipt([portugal],true),undefined,now).lines.length,0);
});

test('a multi-country bulletin names an additional country without creating a new outline',()=>{
  const local={area:outside,additionalPlaces:[{kind:'country' as const,countryCode:'QA',country:'Qatar',label:'Qatar',
    lat:25.4,lng:51.2,area:{west:50,east:52,south:24,north:27},aliases:[],range:150000}]};
  const bulletin={...row,wholeFir:undefined,kind:'air-advisory' as const,area:'Bahrain, Kuwait, Qatar, Oman, United Arab Emirates',
    bulletin:{issued:'2026-12-27',until:'2027-01-15'}};
  const projection=projectNotices(receipt([bulletin,{...bulletin,id:'wrong',area:'Waters near Qatar'}]),local,now);
  assert.deepEqual(projection.local.map(entry=>entry.id),[bulletin.id]);
  assert.equal(projection.mapped.size,0);
});

test('notice batches share original rings without mutating or joining distinct areas',()=>{
  const rows=Array.from({length:20},(_,i)=>({...outlined,id:'notice-'+i,rings:outlined.rings!.map(ring=>ring.slice())}));
  const snapshot=receipt(rows);
  const projected=projectNotices(snapshot,undefined,now);
  assert.equal(projected.lines.length,1);
  assert.equal(projected.lines[0].rings.length,20);
  for(const [i,r] of rows.entries()){
    assert.equal(r.rings.length,1);
    assert.equal(projected.lines[0].rings[i],r.rings[0]);
  }
  assert.equal(projectNotices(snapshot,undefined,now+11000).lines.length,0);
});

test('the atlas distinguishes advisory and warning perimeters from mandatory restrictions',()=>{
  assert.ok(dashedNotice('air-advisory') && dashedNotice('sea-warning'));
  assert.ok(!dashedNotice('air-restriction') && !dashedNotice('sea-restriction') && !dashedNotice('blockade'));
});
