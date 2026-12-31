import type { RestrictionRead } from '../../contracts/restrictions';

type Definition = { country: string; source: string; name: string; points: string[] };

// Lateral limits published by the responsible air navigation service. A flight
// region can extend over the sea. Never substitute the country's land border.
// Keep the original DMS points and citation with the Memory revision for audit.
const definitions: Readonly<Record<string, Definition>> = {
  MUFH: {
    country: 'Cuba',
    source: 'https://www.icao.int/NACC/Documents/eDOCS/ATM/CPlans/ContPlan-CUB-October2022.pdf#page=15',
    name: 'ECNA · Habana FIR/UIR/CTA · contingency plan, October 2022, lateral limits',
    points: ['240000N0860000W','240000N0780000W','220000N0751000W','200000N0732000W',
      '183000N0750000W','193000N0773000W','200000N0782000W','200000N0820000W',
      '204400N0852100W','220000N0860000W'],
  },
};

// A country is only a hint to fetch an authoritative bulletin, never proof of FIR scope.
export function hasFirReference(country:string) {
  return Object.values(definitions).some(d=>d.country===country);
}

function dms(deg: string, min: string, sec: string, side: string) {
  if (+min >= 60 || +sec >= 60) throw Error('Invalid FIR position');
  return (+deg + +min/60 + +sec/3600) * (side === 'W' || side === 'S' ? -1 : 1);
}
function point(value: string) {
  const m = /^(\d{2})(\d\d)(\d\d)([NS])(\d{3})(\d\d)(\d\d)([EW])$/.exec(value);
  if (!m) throw Error('Invalid FIR vertex');
  return [dms(m[5],m[6],m[7],m[8]), dms(m[1],m[2],m[3],m[4])];
}

export function attachFirBoundaries(reading: RestrictionRead): RestrictionRead {
  const references: Record<string, Definition> = {};
  const rows = reading.rows.map(row => {
    const code = row.wholeFir;
    if (!code || row.rings || !Object.hasOwn(definitions, code) || !row.kind.startsWith('air-')) return row;
    const def = definitions[code];
    references[code] = def;
    return { ...row, rings: [[...def.points, def.points[0]].flatMap(point)], geometrySource: def.source };
  });
  if (!Object.keys(references).length) return reading;
  return { ...reading, rows, originalBody: JSON.stringify({ provider: reading.originalBody, references }) };
}
