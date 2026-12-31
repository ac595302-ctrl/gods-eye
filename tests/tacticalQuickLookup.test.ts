import assert from 'node:assert/strict';
import { detectLookup, fitLookup } from '../src/features/tactical-tools/ui/investigate/detectLookup';

assert.equal(detectLookup('   '), null);
assert.deepEqual(detectLookup('Example.ORG'), { tool: 'domain', subject: 'example.org' });
assert.deepEqual(detectLookup('https://example.org'), { tool: 'domain', subject: 'example.org' });
assert.deepEqual(detectLookup('https://example.org/news/a?b=1'), { tool: 'history', subject: 'https://example.org/news/a?b=1' });
assert.deepEqual(detectLookup('example.org/about'), { tool: 'history', subject: 'example.org/about' });
assert.deepEqual(detectLookup('93.184.216.34'), { tool: 'host', subject: '93.184.216.34' });
assert.deepEqual(detectLookup('2001:db8::1'), { tool: 'host', subject: '2001:db8::1' });
assert.deepEqual(detectLookup('0x52908400098527886E0F7030069857D2E4169EE7'), { tool: 'wallet', subject: '0x52908400098527886E0F7030069857D2E4169EE7' });
assert.deepEqual(detectLookup('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'), { tool: 'wallet', subject: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' });
assert.deepEqual(detectLookup('@port_watch'), { tool: 'username', subject: 'port_watch' });
assert.deepEqual(detectLookup('Rotterdam Port Authority'), { tool: 'company', subject: 'Rotterdam Port Authority' });
// A name with a full stop is still a company, not a domain.
assert.deepEqual(detectLookup('Acme Inc.'), { tool: 'company', subject: 'Acme Inc.' });
console.log('Tactical quick look-up tests passed.');

// 21 Dec 2026: values as people really paste them. Every line: what was pasted, the tool, the value it gets.
const ETH = '0x52908400098527886E0F7030069857D2E4169EE7', BTC = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
const REAL: Array<[string, string, string]> = [
  // Web addresses and domains
  ['  example.org  ', 'domain', 'example.org'], ['www.example.org', 'domain', 'example.org'], ['HTTPS://WWW.EXAMPLE.ORG/', 'domain', 'example.org'],
  ['"example.org"', 'domain', 'example.org'], ['<https://example.org>', 'domain', 'example.org'], ['example.org.', 'domain', 'example.org'], ['(example.org)', 'domain', 'example.org'],
  ['hxxps://example[.]org', 'domain', 'example.org'], ['example[.]org', 'domain', 'example.org'], ['login.example.co.uk', 'domain', 'login.example.co.uk'], ['https://example.org:8443', 'domain', 'example.org'],
  ['Website: example.org', 'domain', 'example.org'], ['münchen-beispiel.de', 'domain', 'xn--mnchen-beispiel-zvb.de'], ['ftp://files.example.org/pub', 'domain', 'files.example.org'], ['example.org:443', 'domain', 'example.org'],
  // Pages
  ['https://example.org/news/a?utm_source=mail&b=1#top', 'history', 'https://example.org/news/a?b=1'], ['example.org/about,', 'history', 'example.org/about'], ['www.example.org/a/b.html', 'history', 'www.example.org/a/b.html'],
  ['https://web.archive.org/web/20200102030405/https://example.org/about', 'history', 'https://example.org/about'], ['hxxp://example[.]org/login.php', 'history', 'http://example.org/login.php'], ['https://example.org/?p=12', 'history', 'https://example.org/?p=12'],
  // Server addresses
  ['8.8.8.8', 'host', '8.8.8.8'], ['8.8.8.8:53', 'host', '8.8.8.8'], ['93.184.216.0/24', 'host', '93.184.216.0'], ['93[.]184[.]216[.]34', 'host', '93.184.216.34'], ['http://93.184.216.34/admin', 'host', '93.184.216.34'],
  ['IP: 93.184.216.34', 'host', '93.184.216.34'], ['[2606:2800:220:1::1]:443', 'host', '2606:2800:220:1::1'], ['2606:2800:220:1::1', 'host', '2606:2800:220:1::1'], ['93.184.216.34.', 'host', '93.184.216.34'], ['https://[2606:2800:220:1::1]/', 'host', '2606:2800:220:1::1'],
  // E-mail
  ['press@example.org', 'domain', 'example.org'], ['mailto:press@example.org?subject=Hi', 'domain', 'example.org'], ['"Press Office" <press@example.org>', 'domain', 'example.org'], ['jane.roe+news@gmail.com', 'username', 'jane.roe'], ['press [at] example [dot] org', 'domain', 'example.org'], ['E-mail: jane_roe@outlook.com', 'username', 'jane_roe'],
  // User names
  ['@port_watch', 'username', 'port_watch'], ['@jane@mastodon.social', 'username', 'jane'], ['https://github.com/octo-example', 'username', 'octo-example'], ['https://x.com/port_watch?s=20', 'username', 'port_watch'], ['https://www.tiktok.com/@example.name', 'username', 'example.name'], ['https://www.reddit.com/user/example_user/', 'username', 'example_user'], ['port_watch92', 'username', 'port_watch92'], ['User name: jane_roe', 'username', 'jane_roe'],
  // Wallets
  [ETH, 'wallet', ETH], [`ethereum:${ETH}@1?value=1`, 'wallet', ETH], [BTC, 'wallet', BTC], [`bitcoin:${BTC}?amount=0.1`, 'wallet', BTC], ['BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ', 'wallet', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'], [`https://etherscan.io/address/${ETH}`, 'wallet', ETH], [`BTC: ${BTC}.`, 'wallet', BTC],
  // Places
  ['48.8583, 2.2945', 'shadow', '48.8583, 2.2945'], ['48.8583 N, 2.2945 W', 'shadow', '48.8583, -2.2945'], ['48°51\'29.6"N 2°17\'40.2"E', 'shadow', '48.85822, 2.29450'.replace(/0$/, '')], ['geo:-33.8568,151.2153', 'shadow', '-33.8568, 151.2153'], ['https://www.google.com/maps/@48.8583,2.2945,15z', 'shadow', '48.8583, 2.2945'], ['https://www.openstreetmap.org/#map=17/48.85830/2.29450', 'shadow', '48.8583, 2.2945'], ['(−33.8568, 151.2153)', 'shadow', '-33.8568, 151.2153'], ['lat: 48.8583, lng: 2.2945', 'shadow', '48.8583, 2.2945'], ['N 48.8583 E 2.2945', 'shadow', '48.8583, 2.2945'],
  // Fingerprints and other coins: no look-up of its own, so the list of outside tools
  ['d41d8cd98f00b204e9800998ecf8427e', 'directory', 'hash'], ['DA39A3EE5E6B4B0D3255BFEF95601890AFD80709', 'directory', 'hash'], ['SHA256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'directory', 'hash'], [`0x${'ab'.repeat(32)}`, 'directory', 'ethereum'], ['ltc1qar0srrr7xfkvy5l643lydnw9re59gtzz9xk3vz', 'directory', 'crypto'],
  // Companies and people
  ['“Rotterdam Port Authority”', 'company', 'Rotterdam Port Authority'], ['Amazon.com, Inc.', 'company', 'Amazon.com, Inc.'], ['Müller & Söhne GmbH', 'company', 'Müller & Söhne GmbH'], ['5493001KJTIIGC8Y1R12', 'company', '5493001KJTIIGC8Y1R12'], ['Company: Example Shipping (Asia) Pte Ltd', 'company', 'Example Shipping (Asia) Pte Ltd'], ['boeing', 'company', 'boeing'], ['3M', 'company', '3M'], ['O’Reilly Media', 'company', 'O’Reilly Media'], ['report 12, 13', 'company', 'report 12, 13'], ['annual-report.pdf', 'company', 'annual-report.pdf'],
  // More than one line: the first is used
  ['example.org\nexample.net\n', 'domain', 'example.org'],
];
assert.ok(REAL.length >= 60, `${REAL.length} realistic values`);
const wrong = REAL.flatMap(([raw, tool, subject]) => { const guess = detectLookup(raw); return guess?.tool === tool && guess.subject === subject ? [] : [`${JSON.stringify(raw)} gave ${guess?.tool} ${JSON.stringify(guess?.subject)}, not ${tool} ${JSON.stringify(subject)}`]; });
assert.deepEqual(wrong, []);
assert.match(detectLookup('example.org\nexample.net')!.note!, /first of 2 lines/);
assert.deepEqual(detectLookup('5493001KJTIIGC8Y1R12')!.options, { lei: '5493001KJTIIGC8Y1R12' });
const headers = 'Received: from a.test by b.test; Mon, 30 Nov 2026 18:00:05 +0000\nFrom: a@example.org\nSubject: Hello';
assert.deepEqual(detectLookup(headers), { tool: 'mail', subject: headers });
for (const value of ['jane.roe@gmail.com', 'press@example.org', 'd41d8cd98f00b204e9800998ecf8427e', 'https://github.com/octo-example', '48.8583, 2.2945']) assert.ok(detectLookup(value)!.note, `${value} says how it was read`);

// A tool's own field keeps every value it can read, and hands the rest to the tool that can.
const fit = (pane: Parameters<typeof fitLookup>[0], raw: string) => { const value = fitLookup(pane, raw)!; return [value.tool, value.subject, value.moved]; };
assert.deepEqual(fit('domain', 'https://example.org/about'), ['domain', 'example.org', false]); assert.deepEqual(fit('domain', '8.8.8.8'), ['host', '8.8.8.8', true]); assert.deepEqual(fit('domain', 'Example Shipping Corp'), ['company', 'Example Shipping Corp', true]);
assert.deepEqual(fit('host', 'example.org'), ['host', 'example.org', false]); assert.deepEqual(fit('host', 'https://example.org/x'), ['host', 'example.org', false]);
assert.deepEqual(fit('history', 'example.org'), ['history', 'example.org', false]); assert.deepEqual(fit('history', 'https://github.com/octo-example'), ['history', 'https://github.com/octo-example', false]); assert.deepEqual(fit('history', BTC), ['wallet', BTC, true]);
assert.deepEqual(fit('username', 'boeing'), ['username', 'boeing', false]); assert.deepEqual(fit('username', 'jane.roe'), ['username', 'jane.roe', false]); assert.deepEqual(fit('username', 'jane@example.org'), ['username', 'jane', false]); assert.deepEqual(fit('username', '8.8.8.8'), ['host', '8.8.8.8', true]);
assert.deepEqual(fit('company', 'Booking.com'), ['company', 'Booking.com', false]); assert.deepEqual(fit('company', 'https://example.org'), ['domain', 'example.org', true]); assert.deepEqual(fit('company', 'agency_9'), ['company', 'agency_9', false]);
assert.deepEqual(fit('wallet', 'example.org'), ['domain', 'example.org', true]); assert.deepEqual(fit('wallet', ` ${ETH} `), ['wallet', ETH, false]); assert.deepEqual(fit('company', headers), ['mail', headers, true]);
console.log(`Detected ${REAL.length} realistic values.`);
