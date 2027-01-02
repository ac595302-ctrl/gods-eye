import type {LayerInsight} from './layerInsights';

/** Mission labels are a small, sourced public catalogue join. CelesTrak's
 * Military GP table identifies objects and publishes elements, not payload
 * capabilities. Programme descriptions below only establish the published
 * programme purpose, not whether a spacecraft is still operational.
 * IDs and international designators checked against its public OMM catalogue
 * on 2027-01-02. No classification is derived from a name substring or orbit.
 */
export const MILITARY_GP_SOURCE = 'https://celestrak.org/NORAD/elements/';

export const SATELLITE_MISSION_STYLES = {
  reconnaissance: { label: 'Reconnaissance', color: '#c4a7ff' },
  'signals-intelligence': { label: 'Signals intelligence', color: '#76d8fc' },
  'early-warning': { label: 'Early warning / demonstration', color: '#f2b27d' },
  other: { label: 'Other documented mission', color: '#91d6bd' },
  unknown: { label: 'No verified mission match', color: '#a3a9b5' },
} as const;

export type SatelliteMissionKind = keyof typeof SATELLITE_MISSION_STYLES;
export type SatelliteMission = {
  kind: SatelliteMissionKind;
  description: string;
  sourceName?: string;
  sourceUrl?: string;
};

type CatalogueIdentity = readonly [noradId: number, objectId: string];
type DocumentedMission = Omit<SatelliteMission, 'kind'> & { kind: Exclude<SatelliteMissionKind, 'unknown'>; sourceName: string; sourceUrl: string };
const missions = new Map<number, { objectId: string; mission: DocumentedMission }>();
const register = (identities: readonly CatalogueIdentity[], mission: DocumentedMission) => {
  for (const [id, objectId] of identities) missions.set(id, { objectId, mission });
};

register([[31797, '2007-030A']], {
  kind: 'reconnaissance', description: 'SAR-Lupe radar reconnaissance programme',
  sourceName: 'German Aerospace Center (DLR) · SAR-Lupe', sourceUrl: 'https://www.dlr.de/en/rb/research-operation/missions/earth-observation-science/sar-lupe',
});
register([[37481, '2011-019A'], [39120, '2013-011A'], [41937, '2017-004A'], [43162, '2018-009A'], [48618, '2021-042A'], [53355, '2022-092A']], {
  kind: 'early-warning', description: 'SBIRS GEO missile warning programme',
  sourceName: 'United States Space Force · SBIRS fact sheet', sourceUrl: 'https://www.spaceforce.mil/About-Us/Fact-Sheets/Fact-Sheet-Display/Article/2197746/space-based-infrared-system/',
});
register([[52940, '2022-073A']], {
  kind: 'early-warning', description: 'Wide Field of View missile-warning technology demonstrator',
  sourceName: 'US Space Systems Command · Space Sensing fact sheets', sourceUrl: 'https://www.ssc.spaceforce.mil/Portals/3/SSC%20Space%20Sensing%20Fact%20Sheets_v5.pdf',
});
register([[32258, '2007-046A'], [34713, '2009-017A'], [36108, '2009-068A'], [38070, '2012-003A'], [39168, '2013-024A'], [39222, '2013-041A'], [40746, '2015-036A'], [41879, '2016-075A'], [42075, '2017-016A'], [44071, '2019-014A']], {
  kind: 'other', description: 'Wideband Global SATCOM communications programme',
  sourceName: 'US Space Force · WGS fact sheet', sourceUrl: 'https://www.ussf-cfc.spaceforce.mil/About-Us/Fact-Sheets/Display/Article/2381695/wideband-global-satcom-satellite',
});
register([[23712, '1995-060A'], [26715, '2001-009A'], [27168, '2002-001A'], [27711, '2003-012A'], [36868, '2010-039A'], [38254, '2012-019A'], [39256, '2013-050A'], [43651, '2018-079A'], [44481, '2019-051A'], [45465, '2020-022B']], {
  kind: 'other', description: 'Milstar / AEHF communications programme',
  sourceName: 'US Space Force · AEHF fact sheet', sourceUrl: 'https://www.spaceforce.mil/about-us/fact-sheets/fact-sheet-display/article/2197713/advanced-extremely-high-frequency-system/',
});
register([[28054, '2003-048A'], [29522, '2006-050A'], [35951, '2009-057A']], {
  kind: 'other', description: 'DMSP meteorological programme',
  sourceName: 'US Space Force · DMSP fact sheet', sourceUrl: 'https://www.spaceforce.mil/About-Us/Fact-Sheets/Fact-Sheet-Display/Article/2197779/defense-meteorological-satellite-program/',
});
register([[37168, '2010-048A']], {
  kind: 'other', description: 'Space Based Space Surveillance programme',
  sourceName: 'US Space Force · SBSS fact sheet', sourceUrl: 'https://www.spaceforce.mil/About-Us/Fact-Sheets/Article/2197743/space-based-space-surveillance/',
});

// The exact 21 public payloads on each documented T1 Transport Layer launch.
// Other objects from those launches and future (unverified) IDs are not joined.
const transportLaunch = (firstId: number, launch: string): CatalogueIdentity[] =>
  [...'ABCDEFGHJKLMNPQRSTUVW'].map((piece, index) => [firstId + index, launch + piece]);
register(transportLaunch(65565, '2025-203'), {
  kind: 'other', description: 'SDA Tranche 1 York data transport programme',
  sourceName: 'Space Development Agency · 10 September 2025 launch', sourceUrl: 'https://www.sda.mil/space-development-agency-completes-successful-launch-of-first-tranche-1-satellites/',
});
register(transportLaunch(100983, '2026-231'), {
  kind: 'other', description: 'SDA Tranche 1 Northrop Grumman data transport programme',
  sourceName: 'Space Development Agency · 10 October 2026 launch', sourceUrl: 'https://www.sda.mil/pae-for-missile-warning-and-tracking-and-space-development-agency-successfully-deliver-fourth-orbital-plane-of-tranche-1-satellites-to-orbit/',
});

// The UCS public research catalogue (May 2023) supplies historical purpose
// for these exact NORAD/COSPAR pairs. It has paused updates; do not use it to
// claim current operation. These are commonly catalogued communications
// spacecraft, rather than a guessed SIGINT class from an opaque USA name.
register([[20253, '1989-077A'], [22787, '1993-056A'], [23467, '1995-003A'], [23893, '1996-029A'], [25019, '1997-065A'], [25967, '1999-063A'], [26575, '2000-065A'], [27691, '2003-008A'], [27875, '2003-040A'], [28117, '2003-057A'], [43339, '2018-036A'], [55263, '2023-008A']], {
  kind: 'other', description: 'Communications (public purpose reported in 2023)',
  sourceName: 'Union of Concerned Scientists · Satellite Database (May 2023)', sourceUrl: 'https://www.ucs.org/resources/satellite-database',
});
register([[39088, '2013-009C'], [41744, '2016-052A'], [41745, '2016-052B'], [51280, '2022-006A'], [51281, '2022-006B']], {
  kind: 'other', description: 'Space observation (public purpose reported in 2023)',
  sourceName: 'Union of Concerned Scientists · Satellite Database (May 2023)', sourceUrl: 'https://www.ucs.org/resources/satellite-database',
});
register([[37224, '2010-062C']], {
  kind: 'other', description: 'Space science (public purpose reported in 2023)',
  sourceName: 'Union of Concerned Scientists · Satellite Database (May 2023)', sourceUrl: 'https://www.ucs.org/resources/satellite-database',
});
register([[43446, '2018-036F']], {
  kind: 'other', description: 'Technology development (public purpose reported in 2023)',
  sourceName: 'Union of Concerned Scientists · Satellite Database (May 2023)', sourceUrl: 'https://www.ucs.org/resources/satellite-database',
});

// No confirmed SIGINT identity in the checked Military group. Keep the
// category and its zero count explicit instead of assigning an opaque name.
const unknown: SatelliteMission = { kind: 'unknown', description: 'No verified public mission match in this catalogue.' };

export function publicSatelliteMission(noradId: number, objectId: string): SatelliteMission {
  const known = missions.get(noradId);
  return known && known.objectId === objectId ? known.mission : unknown;
}

/** A source-level summary, built once per new sample, not on orbit ticks. */
export function militarySatelliteInsight(rows: readonly { mission?: SatelliteMission }[], shown: readonly { mission?: SatelliteMission }[]): LayerInsight {
  const kinds = Object.entries(SATELLITE_MISSION_STYLES) as [SatelliteMissionKind, { label: string; color: string }][];
  const documented = rows.filter(row => row.mission && row.mission.kind !== 'unknown');
  const sources = new Map<string, { name: string; purposes: Set<string>; url: string }>();
  for (const row of documented) {
    const mission = row.mission!;
    if (!mission.sourceName || !mission.sourceUrl) continue;
    const source = sources.get(mission.sourceUrl) || { name: mission.sourceName, purposes: new Set<string>(), url: mission.sourceUrl };
    source.purposes.add(mission.description);
    sources.set(mission.sourceUrl, source);
  }
  return {
    figures: [{ label: 'Parsed public elements', value: rows.length.toLocaleString() }, { label: 'Map sample', value: shown.length.toLocaleString() }, { label: 'Documented purpose', value: documented.length.toLocaleString() }],
    legend: kinds.map(([kind, style]) => ({ label: `${style.label} · ${shown.filter(row => (row.mission?.kind || 'unknown') === kind).length.toLocaleString()}`, color: style.color, shape: 'point' })),
    agencies: [{ name: 'CelesTrak Military GP', detail: 'Public orbital element catalogue. A calculated position has the accuracy of its underlying elements.', url: MILITARY_GP_SOURCE }, ...[...sources.values()].map(source => ({ name: source.name, url: source.url, detail: [...source.purposes].join(' · ') }))],
    note: 'Mission labels identify documented programme purposes. Current operation, tasking and surveillance are unverified. The public GP catalogue may omit classified or withheld objects.',
  };
}
