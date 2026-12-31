/**
 * SYNTHETIC public sources for the Tactical Tools look-ups. The real look-up code runs over these answers, so a spec
 * sees the result a person would see; no outside request is made. Every name, address and amount here is made up
 * (example.com, documentation addresses, invented companies).
 */
import type { Page, Route } from '@playwright/test';
import { domainProfile } from '../../../src/features/tactical-tools/server/domainProfile';
import { hostExposure } from '../../../src/features/tactical-tools/server/hostExposure';
import { comparePages, pageHistory } from '../../../src/features/tactical-tools/server/pageHistory';
import { usernameTrace, type SiteRule } from '../../../src/features/tactical-tools/server/usernameTrace';
import { companyCheck } from '../../../src/features/tactical-tools/server/companyCheck';
import { walletTrace } from '../../../src/features/tactical-tools/server/walletTrace';
import { aircraftRecord } from '../../../src/features/tactical-tools/server/aircraftRecord';
import { governmentSpending } from '../../../src/features/tactical-tools/server/governmentSpending';
import { nonprofitRecord } from '../../../src/features/tactical-tools/server/nonprofitRecord';
import { securityFlaw } from '../../../src/features/tactical-tools/server/securityFlaw';
import { AIRCRAFT, FLAW, FLAWS_OF_PRODUCT, NONPROFIT, SPENDING } from './publicRecords';
import { buildSanctions } from '../../../src/features/tactical-tools/server/sanctionsList';

type Answer = unknown | ((url: string) => Response);
const reply = (body: unknown, init: ResponseInit = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
/** The first matching fragment answers; anything else is a source that is down. */
export function syntheticNet(routes: Array<[string, Answer]>) {
  const urls: string[] = [];
  const fetchUrl = (async (url: string) => {
    urls.push(url);
    const found = routes.find(([part]) => url.includes(part));
    if (!found) throw Error('The source did not answer.');
    return { response: typeof found[1] === 'function' ? (found[1] as (url: string) => Response)(url) : reply(found[1]), finalUrl: url };
  }) as never;
  return { urls, fetchUrl };
}
const DAY = 86_400_000;
const stamp = (time: number) => new Date(time).toISOString().replace(/[-:T]/g, '').slice(0, 14);
const iso = (time: number) => new Date(time).toISOString();
const card = (name: string, email?: string) => ['vcard', [['fn', {}, 'text', name], ...(email ? [['email', {}, 'text', email]] : [])]];
const START = Date.UTC(2015, 2, 4), NOW = Date.UTC(2026, 11, 20);

const certificates = Array.from({ length: 64 }, (_, index) => ({ id: String(1000 + index), dns_names: [['www', 'mail', 'shop', 'api', 'status', 'docs', 'login', 'cdn'][index % 8] + (index < 8 ? '' : `-${index}`) + '.example.com', 'example.com'], not_before: iso(NOW - (60 + index * 4) * DAY).slice(0, 10), not_after: iso(NOW + (30 + index) * DAY).slice(0, 10) }));
const months = Array.from({ length: 118 }, (_, index) => [stamp(START + index * 31 * DAY)]);
const captures = [
  ...Array.from({ length: 60 }, (_, index) => [stamp(START + index * 62 * DAY), '200', `q${index}`, String(38_000 + (index % 5) * 900), 'text/html']),
  ...Array.from({ length: 40 }, (_, index) => [stamp(Date.UTC(2026, 10, 12) + index * 9 * 3_600_000), index === 22 ? '301' : '200', `b${index}`, String(index < 25 ? 41_000 + (index % 3) * 300 : 3_100 + (index % 4) * 40), 'text/html']),
];
const lei = (index: number) => `5493001KJTIIGC8Y1R${String(index).padStart(2, '0')}`;
const company = (index: number, name: string, country = 'US', city = 'Reno', status = 'ACTIVE') => ({ id: lei(index), attributes: { lei: lei(index), entity: { legalName: { name }, legalAddress: { addressLines: ['1 Example Street'], city, country }, headquartersAddress: { addressLines: ['1 Example Street'], city, country }, status, registeredAs: `REG-${index}`, jurisdiction: country, creationDate: '2004-05-06T00:00:00Z' } } });
const COMPANIES = [company(12, 'Example Shipping Corp'), company(13, 'Example Shipping Holdings Ltd', 'GB', 'London'), company(14, 'Example Shipping (Asia) Pte Ltd', 'SG', 'Singapore'), company(15, 'Example Ship Repair GmbH', 'DE', 'Hamburg', 'INACTIVE')];
export const SYNTHETIC_WALLET = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const other = (index: number) => `bc1q${'examplesyntheticaddress'.slice(0, 20)}${String(index).padStart(2, '0')}w9re59gtzzwf5mdq`.slice(0, 42);
const transactions = Array.from({ length: 22 }, (_, index) => {
  const out = index % 3 === 1, value = Math.round((0.05 + (index % 5) * 0.21) * 1e8), time = Date.UTC(2026, 9, 2) / 1000 + index * 3.4 * 86_400;
  return { txid: `t${index}`, status: { block_time: time }, vin: [{ prevout: { scriptpubkey_address: out ? SYNTHETIC_WALLET : other(index % 6), value } }], vout: [{ scriptpubkey_address: out ? other(10 + (index % 4)) : SYNTHETIC_WALLET, value }] };
});
const sanctionsReady = buildSanctions(`36,"EXAMPLE SHIPPING LINE","entity","SYNTHETIC",-0-,-0-,-0-,-0-,-0-,-0-,-0-,"Synthetic entry. Digital Currency Address - XBT ${other(2)};"\n`, '36,1,"aka","EXAMPLE SHIP LINE",-0-\n', '2026-12-20T00:00:00Z');
const SITES: SiteRule[] = ['Coding Forum', 'Code Host', 'Photo Wall', 'Chess Club', 'Short Video', 'Reading List', 'Market Stall', 'Music Shelf', 'Travel Notes', 'Recipe Box', 'Run Log', 'Star Map']
  .map((name, index) => ({ name, uri_check: `https://site-${index}.example.net/{account}`, e_code: 200, e_string: 'profile', m_code: 404, m_string: 'gone', cat: ['coding', 'coding', 'images', 'gaming', 'video', 'social', 'shopping', 'music', 'social', 'hobby', 'health', 'hobby'][index] }));

export const SYNTHETIC_HEADERS = ['Received: from mail.example.net (mail.example.net [203.0.113.9]) by mx.example.com with ESMTPS; Mon, 30 Nov 2026 18:00:05 +0000', 'Received: from [198.51.100.7] by mail.example.net with ESMTP; Mon, 30 Nov 2026 18:00:01 +0000', 'Authentication-Results: mx.example.com; spf=softfail; dkim=pass; dmarc=fail header.from=example.org', 'From: "Help desk" <help@example.org>', 'Reply-To: reply@example.net', 'To: person@example.com', 'Subject: Your account', 'Date: Mon, 30 Nov 2026 18:00:00 +0000', 'Message-ID: <1@example.net>'].join('\n');

const signal = () => AbortSignal.timeout(20_000), now = new Date(NOW);
/** The result of one look-up over the synthetic sources, made by the app's own code. */
export async function syntheticLookup(tool: string, body: any): Promise<unknown> {
  if (tool === 'domain') return domainProfile(body.subject, { visit: body.visit === true, signal: signal(), now, fetchUrl: syntheticNet([
    ['rdap.org', { entities: [{ roles: ['registrar'], vcardArray: card('Example Registrar, Inc.') }, { roles: ['registrant'], vcardArray: card('Example Holdings') }], events: [{ eventAction: 'registration', eventDate: '2015-02-14T00:00:00Z' }, { eventAction: 'last changed', eventDate: '2026-08-02T00:00:00Z' }, { eventAction: 'expiration', eventDate: '2027-02-14T00:00:00Z' }], status: ['client delete prohibited', 'client transfer prohibited'], nameservers: [{ ldhName: 'NS1.EXAMPLE.NET' }], secureDNS: { delegationSigned: true } }],
    ['certspotter', (url: string) => reply(url.includes('after=') ? [] : certificates)],
    ['web.archive.org', [['timestamp'], ...months]],
    ['urlscan.io', { results: [] }],
  ]).fetchUrl, dns: async () => ({ a: ['93.184.216.34', '93.184.216.35'], aaaa: ['2606:2800:220:1::1'], ns: ['ns1.example.net', 'ns2.example.net'], mx: ['mx.example.com (10)'], txt: ['v=spf1 include:example.net -all', 'google-site-verification=synthetic'], caa: ['issue example-ca.org'], soa: 'ns1.example.net hostmaster.example.com', dmarc: 'v=DMARC1; p=none' }) });
  if (tool === 'host') return hostExposure(body.subject, { signal: signal(), now, resolve: async () => ['93.184.216.34'], reverse: async () => ['host-34.example.net'], fetchUrl: syntheticNet([
    ['internetdb', { ports: [22, 80, 443, 3306, 3389, 8443], vulns: ['CVE-2019-1000', 'CVE-2021-2000', 'CVE-2021-2001', 'CVE-2023-3000', 'CVE-2024-4000'], hostnames: ['www.example.com', 'shop.example.com'], cpes: ['cpe:/a:nginx:nginx:1.18.0', 'cpe:/a:openbsd:openssh:8.2'], tags: ['cloud'] }],
    ['rdap.org/ip', { name: 'EXAMPLE-NET', handle: 'NET-93-184-216-0-1', startAddress: '93.184.216.0', endAddress: '93.184.216.255', country: 'US', entities: [{ roles: ['registrant'], vcardArray: card('Example Hosting LLC') }, { roles: ['abuse'], vcardArray: card('Abuse desk', 'abuse@example.net') }] }],
  ]).fetchUrl });
  if (tool === 'history') return pageHistory(body.subject, { signal: signal(), now, fetchUrl: syntheticNet([['cdx', [['timestamp', 'statuscode', 'digest', 'length', 'mimetype'], ...captures]]]).fetchUrl });
  if (tool === 'history/compare') return comparePages(body, { signal: signal(), fetchUrl: syntheticNet([['web/2015', '<p>Example Domain</p><p>Opening hours: 9 to 5</p><p>Contact us</p>'], ['web/20', '<p>Example Domain</p><p>This site is offline while we restore service.</p><p>Contact us</p>']].map(([part, html]) => [part, () => reply(html)] as [string, Answer])).fetchUrl });
  if (tool === 'company') {
    const chosen = COMPANIES.find(item => item.id === body.lei);
    return companyCheck(body.lei ? { lei: body.lei } : { name: body.subject }, { signal: signal(), now, sanctions: () => sanctionsReady, fetchUrl: syntheticNet([
      ['direct-parent', chosen?.id === lei(12) ? { data: COMPANIES[1] } : () => reply('', { status: 404 })],
      ['ultimate-parent', () => reply('', { status: 404 })],
      ['direct-children', { data: chosen?.id === lei(12) ? Array.from({ length: 7 }, (_, index) => company(20 + index, `Example Shipping ${['Tankers', 'Bulk', 'Ports', 'Crewing', 'Agency', 'Finance', 'Towage'][index]} Ltd`, ['NL', 'NO', 'GR', 'PH', 'US', 'IE', 'BE'][index])) : [], meta: { pagination: { total: chosen?.id === lei(12) ? 7 : 0 } } }],
      ['fulltext', { data: COMPANIES }],
      ['lei-records/', { data: chosen || COMPANIES[0] }],
    ]).fetchUrl });
  }
  if (tool === 'wallet') return walletTrace(body.subject, { signal: signal(), now, sanctions: () => sanctionsReady, fetchUrl: syntheticNet([['/txs', transactions], ['mempool.space', { chain_stats: { funded_txo_sum: 812_000_000, spent_txo_sum: 505_000_000, tx_count: 214 } }]]).fetchUrl });
  if (tool === 'spending') return governmentSpending(body.subject, { signal: signal(), now, fetchUrl: syntheticNet(SPENDING as never).fetchUrl });
  if (tool === 'nonprofit') return nonprofitRecord(body.subject, { signal: signal(), now, fetchUrl: syntheticNet(NONPROFIT as never).fetchUrl });
  if (tool === 'aircraft') return aircraftRecord(body.subject, { signal: signal(), now, fetchUrl: syntheticNet(AIRCRAFT as never).fetchUrl });
  if (tool === 'flaw') return securityFlaw(body.subject, { signal: signal(), now, fetchUrl: syntheticNet([...FLAW, ...FLAWS_OF_PRODUCT] as never).fetchUrl });
  throw Error('unexpected');
}

export interface ToolCall { path: string; body: any }
/** Serves every tool of the page from the synthetic sources; Save goes to the isolated fixture server. */
export async function stubTools(page: Page, options: { delayMs?: number; refuse?: Record<string, { status: number; error: string }> } = {}) {
  const calls: ToolCall[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  await page.route('**/api/tools/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/tools/', ''), body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    calls.push({ path, body });
    if (path === 'investigate/save') return route.continue();
    if (path === 'investigate/username/categories') return json(route, { total: 12, categories: [['coding', 2], ['hobby', 2], ['social', 2], ['images', 1], ['gaming', 1], ['video', 1], ['shopping', 1], ['music', 1], ['health', 1]] });
    if (path === 'directory') {
      const query = new URL(route.request().url()).searchParams.get('q') || '';
      const names = ['Archive search', 'Hash look-up', 'Map of ships', 'Reverse image search', 'Flight log', 'Court records', 'Photo metadata', 'Phone prefix list'];
      const tools = names.filter(name => !query || name.toLowerCase().includes(query.toLowerCase())).map((name, index) => ({ name, url: `https://tool-${index}.example.net/`, path: [['Archives', 'Files', 'Transport', 'Images'][index % 4], 'General'], description: '', bestFor: `${name} (synthetic entry) for a first check.`, input: '', output: '', pricing: 'free', status: 'live', opsec: index % 2 ? 'active' : 'passive', opsecNote: '', account: index % 3 === 0, local: false }));
      return json(route, { total: tools.length, all: 1210, categories: [['Archives', 40], ['Files', 85], ['Transport', 62], ['Images', 51]], tools });
    }
    if (options.delayMs) await new Promise(resolve => setTimeout(resolve, options.delayMs));
    const refused = options.refuse?.[path.replace('investigate/', '')];
    if (refused) return json(route, { error: refused.error }, refused.status);
    if (path === 'investigate/username') {
      const events: unknown[] = [];
      const result = await usernameTrace(body.subject, { categories: body.categories, signal: signal(), now, rules: SITES, onProgress: (checked, total, hit) => events.push({ type: 'progress', checked, total, ...(hit ? { hit } : {}) }),
        fetchUrl: syntheticNet(SITES.map((site, index) => [`site-${index}.`, () => index % 5 === 3 ? reply('', { status: 429 }) : index % 2 ? reply('gone', { status: 404 }) : reply('profile')])).fetchUrl });
      return route.fulfill({ contentType: 'application/x-ndjson', body: [...events, { type: 'result', result }].map(event => JSON.stringify(event)).join('\n') + '\n' }).catch(() => undefined);
    }
    try { return json(route, await syntheticLookup(path.replace('investigate/', ''), body)); }
    catch (error: any) { return json(route, { error: error.message }, error.statusCode || 502); }
  });
  return calls;
}
