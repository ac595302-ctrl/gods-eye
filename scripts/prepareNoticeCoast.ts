// node --import tsx scripts/prepareNoticeCoast.ts /path/to/ne_10m_admin_0_countries.zip
// Natural Earth 5.1.2, public domain, WGS84. Reference cartography only.
// https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries.zip
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { readNaturalEarthOutlines, simplifyRing } from '../src/features/world-map/server/datasets/naturalEarth';

const input = readFileSync(process.argv[2]);
if (createHash('sha256').update(input).digest('hex') !== 'ce1ac7036499a0edd641fbc093cd209a98f96a49d2eca8480aaacad35138a7f6')
  throw Error('Expected Natural Earth 5.1.2 10m admin-0 countries.');
const parts = readNaturalEarthOutlines(input,'country').flatMap(country => country.rings.flatMap(points => {
  const ring = simplifyRing(points,.022);
  if (ring.length < 8) return [];
  let x=0,y=0,w=180000,e=-180000,s=90000,n=-90000;
  const deltas = [];
  for(let i=0;i<ring.length;i+=2) {
    const lon=Math.round(ring[i]*1000), lat=Math.round(ring[i+1]*1000);
    w=Math.min(w,lon); e=Math.max(e,lon); s=Math.min(s,lat); n=Math.max(n,lat);
    deltas.push(lon-x,lat-y);
    x=lon; y=lat;
  }
  return [[w,s,e,n,...deltas]];
}));
writeFileSync('public/assets/world-map/notice-coast.json',JSON.stringify(parts)+'\n');
