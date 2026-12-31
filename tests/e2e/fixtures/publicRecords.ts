/** SYNTHETIC answers of the public sources behind Government money, Nonprofit, Security flaw and Aircraft (23 Dec 2026),
 * in the form that each source has. Every name, number and amount is invented. */
type Routes = Array<[part: string, body: unknown]>;
const year = (fiscal_year: string, contracts: number, grants: number) => ({ time_period: { fiscal_year }, aggregated_amount: contracts + grants, Contract_Obligations: contracts, Grant_Obligations: grants, Direct_Obligations: 0, Other_Obligations: 0, Idv_Obligations: 0 });
export const SPENDING: Routes = [
  ['spending_over_time', { results: [year('2024', 900_000_000, 100_000_000), year('2025', 1_100_000_000, 150_000_000), year('2026', 1_200_000_000, 50_000_000)] }],
  ['awarding_agency', { results: [{ code: 'DOD', name: 'Department of Defense', amount: 3_000_000_000 }, { code: 'NASA', name: 'National Aeronautics and Space Administration', amount: 500_000_000 }] }],
  ['spending_by_award', { results: [
    { 'Award ID': 'EX0001', 'Recipient Name': 'EXAMPLE AEROSPACE CORP', 'Award Amount': 800_000_000, 'Awarding Agency': 'Department of Defense', Description: 'EXAMPLE TRAINING AIRCRAFT', 'Start Date': '2024-02-01', generated_internal_id: 'CONT_AWD_EX0001' },
    { 'Award ID': 'EX0002', 'Recipient Name': 'EXAMPLE AEROSPACE CORP', 'Award Amount': 300_000_000, 'Awarding Agency': 'NASA', Description: '200204!008532!1700!AF600 !EXAMPLE', 'Start Date': '2025-03-01', generated_internal_id: 'CONT_AWD_EX0002' },
    { 'Award ID': 'EX0003', 'Recipient Name': 'UNRELATED HEALTH INC', 'Award Amount': 900_000_000, 'Awarding Agency': 'Department of Defense', Description: 'HEALTH PLAN', 'Start Date': '2024-05-01', generated_internal_id: 'CONT_AWD_EX0003' }] }],
  ['/recipient/ex-1', { name: 'EXAMPLE AEROSPACE CORP', alternate_names: ['EXAMPLE AVIONICS LLC'], uei: 'UEIEXAMPLE01', location: { city_name: 'SPRINGFIELD', state_code: 'IL', country_code: 'USA', country_name: 'UNITED STATES' } }],
  ['/recipient/', { results: [{ id: 'ex-1', uei: 'UEIEXAMPLE01', name: 'EXAMPLE AEROSPACE CORP', recipient_level: 'P', amount: 1_250_000_000 }, { id: 'ex-2', uei: 'UEIEXAMPLE02', name: 'EXAMPLE AEROSPACE SERVICES LLC', recipient_level: 'C', amount: 4_000_000 }] }],
];
const filing = (tax_prd_yr: number, totrevenue: number, totfuncexpns: number) => ({ tax_prd_yr, totrevenue, totfuncexpns, totassetsend: 40_000_000, totliabend: 6_000_000, compnsatncurrofcr: 450_000, pdf_url: `https://records.example.net/${tax_prd_yr}.pdf` });
export const NONPROFIT: Routes = [
  ['/organizations/', { organization: { ein: 12345678, name: 'Example Relief Fund', address: '1 EXAMPLE ST', city: 'Springfield', state: 'IL', zipcode: '62701', ntee_code: 'P210', subsection_code: 3, ruling_date: '1998-04-01' }, filings_with_data: [filing(2025, 12_000_000, 15_000_000), filing(2024, 10_000_000, 9_000_000), filing(2024, 8_000_000, 7_000_000)], filings_without_data: [] }],
  ['search.json', { organizations: [{ ein: 12345678, name: 'Example Relief Fund', city: 'Springfield', state: 'IL' }, { ein: 98765432, name: 'Example Relief Fund Friends', city: 'Dayton', state: 'OH' }] }],
];
export const FLAW: Routes = [
  ['cveawg.mitre.org', { cveMetadata: { state: 'PUBLISHED', cveId: 'CVE-2026-10001', datePublished: '2026-11-20T00:00:00Z', dateUpdated: '2026-12-02T00:00:00Z' }, containers: {
    cna: { title: 'exampled runs commands from a request', descriptions: [{ lang: 'en', value: 'A request to exampled can hold a command. The service runs it with its own rights.' }], problemTypes: [{ descriptions: [{ description: 'CWE-78 Command injection' }] }],
      affected: [{ vendor: 'Example Project', product: 'exampled', versions: [{ version: '2.0', lessThan: '2.4', status: 'affected' }, { version: '0', lessThan: '1.9', status: 'affected' }, { version: '2.4', status: 'unaffected' }] }], references: [{ url: 'https://exampled.example.net/security' }, { url: 'http://plain.example.net/' }] },
    adp: [{ metrics: [{ cvssV3_1: { baseScore: 9.8, baseSeverity: 'CRITICAL' } }, { other: { type: 'kev', content: { dateAdded: '2026-12-01', reference: 'https://records.example.net/kev' } } }] }] } }],
  ['api.first.org', { data: [{ cve: 'CVE-2026-10001', epss: '0.87', percentile: '0.99' }] }],
];
const listed = (id: string, published: string, baseScore: number, baseSeverity: string) => ({ cve: { id, published, descriptions: [{ lang: 'en', value: `A flaw in exampled, number ${id}. It needs a new version.` }], metrics: { cvssMetricV31: [{ cvssData: { baseScore, baseSeverity } }] } } });
export const FLAWS_OF_PRODUCT: Routes = [['services.nvd.nist.gov', { totalResults: 45, vulnerabilities: [listed('CVE-2025-20002', '2025-05-01T00:00:00Z', 6.1, 'MEDIUM'), listed('CVE-2026-10001', '2026-11-20T00:00:00Z', 9.8, 'CRITICAL')] }]];
export const AIRCRAFT: Routes = [
  ['adsbdb.com', { response: { aircraft: { registration: 'N100EX', mode_s: 'A00001', manufacturer: 'Example', type: 'Jet 7', registered_owner: 'Example Air', registered_owner_country_name: 'United States' } } }],
  ['adsb.lol', { ac: [{ hex: 'a00001', r: 'N100EX', flight: 'EXA100 ', lat: 41.5, lon: -87.25, alt_baro: 34000, gs: 451.2, seen: 3 }] }],
  ['planespotters.net', { photos: [] }],
];
