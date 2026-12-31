import countries from '../../runtime/geographic-data/gazetteer/countries.json' with { type: 'json' };
import labels from '../../runtime/geographic-data/gazetteer/countryLabels.json' with { type: 'json' };
import extents from '../../runtime/geographic-data/gazetteer/situationPlaceExtents.json' with { type: 'json' };

const normalize = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const codes = new Map(Object.entries(countries).map(([code, name]) => [normalize(name), code]));
for (const [alias, code] of Object.entries({
  'russian federation': 'RU', 'syrian arab republic': 'SY', 'iran (islamic republic of)': 'IR',
  'united states of america': 'US', 'dprk': 'KP', 'burma': 'MM', 'myanmar (burma)': 'MM',
})) codes.set(alias, code);

// Camera only. Match the issuer's area, never keywords in the title, exceptions or scope.
// A country may frame an advisory but cannot stand in for an FIR or a source footprint.
export function noticeContext(area: string) {
  const code = codes.get(normalize(area.split(' · ')[0]));
  if (!code || !Object.hasOwn(extents.countries, code)) return;
  const [west, south, east, north] = extents.countries[code as keyof typeof extents.countries];
  const name = countries[code as keyof typeof countries];
  if (east < west || east - west > 180) {
    const [lat, lng] = labels[code as keyof typeof labels];
    return { name, west: lng - 8, east: lng + 8, south: lat - 5, north: lat + 5 };
  }
  return { name, west, south, east, north };
}

export type NoticeContextFrame = NonNullable<ReturnType<typeof noticeContext>>;
