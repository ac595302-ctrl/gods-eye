import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { jsPDF } from 'jspdf';
import { restrictionNotice } from '../src/features/world-map/contracts/restrictions';
import { faaNoticeLinks, parseFaaRestriction, readAirRestrictions, FAA_RESTRICTIONS_INDEX, FAA_RESTRICTIONS_POLICY,
  type FaaNoticeLink } from '../src/features/world-map/server/activity/airRestrictions';
import { ProxiedFeedCache } from '../src/features/world-map/server/proxiedFeedCache';

// Synthetic authorities, locations, coordinates and notices; never provider or operator data.
const now = Date.parse('2026-06-20T12:00:00Z');
const link: FaaNoticeLink = { id: 'A9999/26', title: 'Synthetic prohibition', kind: 'air-restriction', area: 'Test region',
  url: FAA_RESTRICTIONS_INDEX + '/synthetic.pdf' };
const applicability = 'A. APPLICABILITY. THIS NOTAM APPLIES TO: ALL U.S. AIR CARRIERS AND COMMERCIAL OPERATORS; ALL PERSONS EXERCISING THE PRIVILEGES OF AN AIRMAN CERTIFICATE ISSUED BY THE FAA, EXCEPT PERSONS OPERATING U.S.-REGISTERED AIRCRAFT FOR A FOREIGN AIR CARRIER; ALL OPERATORS OF CIVIL AIRCRAFT REGISTERED IN THE UNITED STATES, EXCEPT WHEN THE OPERATOR IS A FOREIGN AIR CARRIER.';
const exceptions = 'B. PERMITTED OPERATIONS. THIS NOTAM DOES NOT PROHIBIT PERSONS DESCRIBED IN PARAGRAPH A (APPLICABILITY) ABOVE FROM CONDUCTING FLIGHT OPERATIONS IN THE ABOVE-NAMED AREA WHEN SUCH OPERATIONS ARE AUTHORIZED EITHER BY ANOTHER AGENCY OF THE UNITED STATES GOVERNMENT WITH THE APPROVAL OF THE FAA OR BY A DEVIATION, EXEMPTION, OR OTHER AUTHORIZATION ISSUED BY THE FAA ADMINISTRATOR. C. EMERGENCY SITUATIONS. IMMEDIATE SAFETY ACTION IS PERMITTED.';
const period = 'SFC-UNL: 20 JUN 1000 UTC 2026 UNTIL 21 JUN 1400 UTC 2026. CREATED: 20 JUN 1000 UTC 2026.';
function prohibition(geography: string, validity = period) {
  return `KICZ A9999/26 NOTAM...SECURITY... UNITED STATES OF AMERICA PROHIBITION AGAINST CERTAIN FLIGHTS. THOSE PERSONS ARE PROHIBITED FROM ${geography} DUE TO SAFETY-OF-FLIGHT RISKS. ${applicability} ${exceptions} ${validity}`;
}
function advisory(geography: string, validity = period) {
  return `KICZ A9999/26 NOTAM...SECURITY... UNITED STATES OF AMERICA ADVISORY. U.S. OPERATORS ARE ADVISED TO EXERCISE CAUTION WHEN ${geography} DUE TO THREATS. ${applicability} ${validity}`;
}
function index(extra = '') {
  return `<h1>Prohibitions, Restrictions and Notices</h1><h2>International Security NOTAMs (KICZ)</h2><h2>Test Region</h2><ul>
    <li><a href="/air_traffic/publications/us_restrictions/synthetic.pdf">KICZ NOTAM A9999/26 — Prohibition against certain flights</a></li>
    <li><a href="https://example.invalid/special.pdf">Special Federal Aviation Regulation (SFAR) 98 — Prohibition</a></li>
    <li><a href="https://example.invalid/pointer.pdf">KICZ NOTAM A9997/26 – Security – Test Prohibition Pointer</a></li>
    ${extra}</ul>`;
}

test('FAA registry selects publisher KICZ notices and excludes pointers and SFARs with explicit count', () => {
  const discovered = faaNoticeLinks(index());
  assert.equal(discovered.links.length, 1);
  assert.equal(discovered.regulations, 1);
  assert.equal(discovered.links[0].url, link.url);
  assert.equal(discovered.links[0].area, 'Test Region');
  assert.throws(() => faaNoticeLinks(index('<li><a href="https://example.invalid/no.pdf">KICZ NOTAM A9996/26 — Advisory</a></li>')), /outside/);
  assert.throws(() => faaNoticeLinks('<h1>Sign in</h1>'), /format/);
});

test('FAA prohibition retains exact UTC span, specific operator scope and vertical limit; expiry is exclusive', () => {
  const body = prohibition('OPERATING AT ALL ALTITUDES IN THE SYNTHETIC FLIGHT INFORMATION REGION (FIR) (ZZZZ)');
  const [notice] = parseFaaRestriction(link, body, now);
  assert.equal(notice.wholeFir, 'ZZZZ');
  assert.deepEqual(notice.codes, ['ZZZZ']);
  assert.equal(notice.kind, 'air-restriction');
  assert.equal(notice.starts, '2026-06-20T10:00:00.000Z');
  assert.equal(notice.ends, '2026-06-21T14:00:00.000Z');
  assert.match(notice.scope, /SFC-UNL/);
  assert.match(notice.scope, /U\.S\. air carriers\/commercial operators/);
  assert.match(notice.scope, /foreign-carrier exceptions/);
  assert.match(notice.scope, /FAA-authorized and emergency exceptions/);
  assert.equal(restrictionNotice.safeParse(notice).success, true);
  assert.deepEqual(parseFaaRestriction(link, body, Date.parse(notice.ends!)), []);
  assert.deepEqual(parseFaaRestriction(link, body, Date.parse('2026-06-20T09:59:59Z')), []);
  assert.throws(() => parseFaaRestriction(link, body.replace('20 JUN 1000', '31 JUN 1000'), now), /invalid UTC/);
  assert.throws(() => parseFaaRestriction(link, body.replace('A9999/26', 'A9998/26'), now), /identity/);
  const [additional] = parseFaaRestriction(link, body.replace('B. PERMITTED OPERATIONS.', 'B. PERMITTED OPERATIONS. FLIGHTS ON ROUTE ABC ARE EXCEPTED.'), now);
  assert.equal(additional.wholeFir, undefined);
  assert.match(additional.scope, /Review permitted operations/);
});

test('permanent scope supports explicit whole FIR list; named upper region does not imply a lower FIR geometry', () => {
  const body = prohibition('OPERATING AT ALL ALTITUDES IN THE ALPHA FLIGHT INFORMATION REGION (FIR) (AAAA), BRAVO FIR (BBBB), AND CHARLIE FIR (CCCC), AS WELL AS THE DELTA UPPER INFORMATION REGION (UIR) (DDDD),',
    'SFC—FL999: 20 JUN 10:00 2026 UNTIL PERM. CREATED: 20 JUN 10:00 2026.');
  const rows = parseFaaRestriction(link, body, now);
  assert.deepEqual(rows.map(r => r.wholeFir), ['AAAA', 'BBBB', 'CCCC']);
  assert.ok(rows.every(r => r.permanent && r.ends === undefined && r.scope.includes('FL999') && r.codes?.includes('DDDD')));
  assert.ok(rows.every(r => restrictionNotice.safeParse(r).success));
});

test('a specified geographic portion, route buffer or overwater advisory never draws the containing FIR', () => {
  const [n] = parseFaaRestriction(link, prohibition('OPERATING AT ALL ALTITUDES IN THE ALPHA FIR (AAAA), THE BRAVO FIR (BBBB), AND THE CHARLIE FIR (CCCC) WITHIN 160NM OF THE BOUNDARIES WITH THE DELTA FIR (DDDD), THE ECHO FIR (EEEE), AND THE FOXTROT FIR (FFFF) (INCLUDES THAT PORTION OF THE GOLF UIR (GGGG) AIRSPACE WITHIN THE LATERAL LIMITS OF THE DDDD, EEEE, AND FFFF FIRS)'), now);
  assert.equal(n.wholeFir, undefined);
  assert.match(n.scope, /160NM/);
  assert.match(n.scope, /LATERAL LIMITS/);
  assert.equal(n.rings, undefined);
  const [advice] = parseFaaRestriction({ ...link, kind: 'air-advisory' }, advisory('OPERATING IN THE OVERWATER AREAS OF THE SYNTHETIC FIR (ZZZZ)'), now);
  assert.equal(advice.kind, 'air-advisory');
  assert.equal(advice.wholeFir, undefined);
  assert.match(advice.scope, /OVERWATER/);
});

test('explicit closed coordinate sequence uses published DMS vertices and source; open or invalid ring stays unlocated', () => {
  const geo = 'OPERATING IN THE PORTION OF THE NO FIR AREA DEFINED BY 010000N0020000W, 030000N0020000W, 030000N0040000W, 010000N0020000W';
  const source = { ...link, kind: 'air-advisory' as const };
  const [n] = parseFaaRestriction(source, advisory(geo), now);
  assert.deepEqual(n.rings, [[-2, 1, -2, 3, -4, 3, -2, 1]]);
  assert.equal(n.geometrySource, link.url);
  assert.ok(restrictionNotice.safeParse(n).success);
  const [open] = parseFaaRestriction(source, advisory(geo.replace(/010000N0020000W$/, '020000N0020000W')), now);
  assert.equal(open.rings, undefined);
  const [invalid] = parseFaaRestriction(source, advisory(geo.replace('030000N0020000W', '036000N0020000W')), now);
  assert.equal(invalid.rings, undefined);
});

function syntheticPdf(text: string) {
  const pdf = new jsPDF({ unit: 'pt' });
  pdf.setFontSize(11);
  pdf.text(pdf.splitTextToSize(text, 480), 40, 50);
  return Buffer.from(pdf.output('arraybuffer'));
}

test('bounded PDF intake retains source receipt, exposes partial failures, and shares cached requests', async () => {
  const html = index('<li><a href="/air_traffic/publications/us_restrictions/missing.pdf">KICZ NOTAM A9998/26 — Advisory</a></li>');
  const pdf = syntheticPdf(prohibition('OPERATING AT ALL ALTITUDES IN THE SYNTHETIC FLIGHT INFORMATION REGION (FIR) (ZZZZ)'));
  let calls = 0;
  const cache = new ProxiedFeedCache({ policies: [FAA_RESTRICTIONS_POLICY], now: () => now, fetchAnswer: async (url, request) => {
    calls++;
    if (url === FAA_RESTRICTIONS_INDEX) return { status: 200, contentType: 'text/html', body: html };
    assert.equal(request.base64, true);
    if (url === link.url) return { status: 200, contentType: 'application/pdf', body: pdf.toString('base64') };
    return { status: 502, contentType: 'text/plain', body: 'unavailable' };
  } });
  const first = await readAirRestrictions(cache, new AbortController().signal, now);
  assert.equal(first.rows.length, 1);
  assert.equal(first.rows[0].wholeFir, 'ZZZZ');
  assert.equal(first.stale, true);
  assert.match(first.coverage, /1 unavailable of 2/);
  const original = JSON.parse(first.originalBody);
  assert.equal(original.registry.html, html);
  assert.equal(original.documents[0].sha256, createHash('sha256').update(pdf).digest('hex'));
  assert.equal(original.documents[0].byteLength, pdf.length);
  assert.match(original.documents[0].extractedText, /SYNTHETIC/);
  assert.equal(original.documents[1].status, 'unavailable');
  assert.equal(calls, 3);
  const second = await readAirRestrictions(cache, new AbortController().signal, now);
  assert.equal(second.rows.length, 1);
  assert.equal(calls, 3, 'even the failed address must honor the retry interval');
});

test('unavailable registry or all documents failing does not pretend empty airspace is clear', async () => {
  const cache = new ProxiedFeedCache({ policies: [FAA_RESTRICTIONS_POLICY], now: () => now, fetchAnswer: async url =>
    url === FAA_RESTRICTIONS_INDEX ? { status: 200, contentType: 'text/html', body: index() }
      : { status: 503, contentType: 'text/plain', body: 'unavailable' } });
  await assert.rejects(readAirRestrictions(cache, new AbortController().signal, now), /No current FAA/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(readAirRestrictions(cache, controller.signal, now), { name: 'AbortError' });
});
