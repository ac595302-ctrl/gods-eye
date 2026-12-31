/** Which registry place each of the app's curated news place topics names (owner, 28 Nov 2026: "make sure sub entities
 * work well and can form their own connections"). A news place topic ("Japan", "London") is its own record, tagged on
 * articles; the registry place (the country by ISO 3166-1 alpha-3, the city by GeoNames ID) is another, with its parents
 * and figures. This table joins them by stable identifier, never by name: each entry is a reviewed identity decision,
 * kept in code so a change is a reviewed diff. A topic that names no single registry place (a region such as the Middle
 * East, a sea, or Gaza, which GeoNames holds only as Gaza City) is listed as unresolved, with the reason.
 *
 * City IDs were checked against the approved GeoNames cities500 file (revision 2026-11-27-134064adf3fb): name, feature
 * code (PPLC capital, PPLA first-level seat) and country. */

export type PlaceConceptTarget =
  | { registry: 'iso3166_1_alpha3'; code: string }
  | { registry: 'geonames'; id: string; name: string; country: string };
export const PLACE_CONCEPT_REGISTRY_VERSION = 1;

const country = (code: string): PlaceConceptTarget => ({ registry: 'iso3166_1_alpha3', code });
const city = (id: string, name: string, countryCode: string): PlaceConceptTarget => ({ registry: 'geonames', id, name, country: countryCode });

export const PLACE_CONCEPT_TARGETS: Readonly<Record<string, PlaceConceptTarget>> = {
  'united-states': country('USA'), 'south-africa': country('ZAF'), niger: country('NER'), nigeria: country('NGA'), kenya: country('KEN'), egypt: country('EGY'),
  sudan: country('SDN'), 'south-sudan': country('SSD'), ethiopia: country('ETH'), somalia: country('SOM'), china: country('CHN'), taiwan: country('TWN'),
  japan: country('JPN'), 'south-korea': country('KOR'), 'north-korea': country('PRK'), india: country('IND'), pakistan: country('PAK'), afghanistan: country('AFG'),
  australia: country('AUS'), canada: country('CAN'), greenland: country('GRL'), mexico: country('MEX'), brazil: country('BRA'), venezuela: country('VEN'),
  cuba: country('CUB'), colombia: country('COL'), russia: country('RUS'), ukraine: country('UKR'), 'united-kingdom': country('GBR'), france: country('FRA'),
  germany: country('DEU'), italy: country('ITA'), spain: country('ESP'), poland: country('POL'), iran: country('IRN'), israel: country('ISR'),
  palestine: country('PSE'), lebanon: country('LBN'), syria: country('SYR'), iraq: country('IRQ'), yemen: country('YEM'), 'saudi-arabia': country('SAU'), qatar: country('QAT'),
  beijing: city('1816670', 'Beijing', 'CN'), moscow: city('524901', 'Moscow', 'RU'), kyiv: city('703448', 'Kyiv', 'UA'), london: city('2643743', 'London', 'GB'),
  paris: city('2988507', 'Paris', 'FR'), tehran: city('112931', 'Tehran', 'IR'), 'tel-aviv': city('293397', 'Tel Aviv', 'IL'), beirut: city('276781', 'Beirut', 'LB'),
  damascus: city('170654', 'Damascus', 'SY'), baghdad: city('98182', 'Baghdad', 'IQ'), sanaa: city('71137', 'Sanaa', 'YE'), doha: city('290030', 'Doha', 'QA'),
};

/** Place topics with no single registry place, and why: they stay unlinked rather than guessed. */
export const PLACE_CONCEPTS_UNRESOLVED: Readonly<Record<string, string>> = {
  'middle-east': 'A region without an agreed boundary.', africa: 'A continent; no registry place record.', 'north-africa': 'A region without an agreed boundary.',
  europe: 'A continent; no registry place record.', 'asia-pacific': 'A region without an agreed boundary.', 'indo-pacific': 'A region without an agreed boundary.',
  'latin-america': 'A region without an agreed boundary.', 'red-sea': 'A sea; no registry place record.', 'bab-al-mandab': 'A strait; no registry place record.',
  gaza: 'News uses it for the Gaza Strip; GeoNames holds Gaza City (281133), a different place.', 'west-bank': 'A territory without a registry place record here.',
};
