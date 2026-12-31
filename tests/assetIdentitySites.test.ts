import assert from 'node:assert/strict';
import { ASSET_SITES_KEY, ASSET_SITES_MAX, assetIdentityUrl, assetSiteHost, rememberAssetSite } from '../src/features/stock-desk/ui/components/assetIdentitySites';
import { publisherMarkHost } from '../src/features/global-feed/server/publisherMarks';

// Company marks in Stock Desk (owner, 18 Dec 2026): the asset header showed the ticker on a grey tile, not the logo.
const memory = () => { const kept = new Map<string, string>(); return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } }; };

// An icon kept in the app wins, with or without a site.
assert.equal(assetIdentityUrl('aapl', 'https://www.apple.com', null), '/asset-identities/aapl.ico');

// The header's site, as the profile provider wrote it, goes through the app's own icon cache: no request leaves the page.
assert.equal(assetSiteHost('https://www.example-games.com'), 'www.example-games.com');
assert.equal(assetSiteHost('http://Example.COM/investors?x=1'), 'example.com');
assert.equal(assetSiteHost('www.example.com'), 'www.example.com', 'a site written without a scheme');
for (const refused of ['', 'javascript:alert(1)', 'file:///etc/hosts', 'https://127.0.0.1/', 'https://localhost/', 'https://bad_host.com/', 'not a site'])
  assert.equal(assetSiteHost(refused), '', `refused: ${refused}`);
const header = assetIdentityUrl('XMPL', 'https://www.example-games.com', null);
assert.equal(header, '/api/news/publisher-mark/www.example-games.com');
assert.equal(publisherMarkHost(decodeURIComponent(header.split('/').pop()!)), 'www.example-games.com', 'the icon route accepts the host this builds');

// No site known: the tile keeps the ticker as text. No logo service is guessed from the symbol.
const store = memory();
assert.equal(assetIdentityUrl('XMPL', undefined, store), '');
assert.equal(assetIdentityUrl('ZZZZ', '', store), '');

// A header that knows the site keeps it, so list rows of the same instrument show the same mark, also after a restart.
assert.equal(rememberAssetSite('xmpl', 'https://www.example-games.com', store), true);
assert.equal(rememberAssetSite('XMPL', 'https://www.example-games.com', store), false, 'the same site is not written twice');
assert.equal(assetIdentityUrl('XMPL', undefined, store), '/api/news/publisher-mark/www.example-games.com');
const restarted = { getItem: store.getItem, setItem: store.setItem };
assert.equal(assetIdentityUrl('XMPL', undefined, restarted), '/api/news/publisher-mark/www.example-games.com', 'read back from storage');
assert.equal(rememberAssetSite('XMPL', 'javascript:alert(1)', store), false, 'a bad site does not replace a good one');
assert.equal(rememberAssetSite('bad symbol!', 'https://example.com', store), false);

// The list is bounded: the oldest symbol leaves first, and a damaged or hostile stored list is read safely.
const bounded = memory();
for (let index = 0; index < ASSET_SITES_MAX + 5; index += 1) rememberAssetSite(`S${index}`, `https://site${index}.example.com`, bounded);
assert.equal(JSON.parse(bounded.kept.get(ASSET_SITES_KEY)!).length, ASSET_SITES_MAX);
assert.equal(assetIdentityUrl('S0', undefined, bounded), '', 'the oldest entry left');
assert.equal(assetIdentityUrl(`S${ASSET_SITES_MAX + 4}`, undefined, bounded), `/api/news/publisher-mark/site${ASSET_SITES_MAX + 4}.example.com`);
const damaged = memory(); damaged.kept.set(ASSET_SITES_KEY, '[["OK","ok.example.com"],["EVIL","javascript:alert(1)"],["X"],7,["LOCAL","127.0.0.1"]]');
assert.equal(assetIdentityUrl('OK', undefined, damaged), '/api/news/publisher-mark/ok.example.com');
assert.equal(assetIdentityUrl('EVIL', undefined, damaged), '');
assert.equal(assetIdentityUrl('LOCAL', undefined, damaged), '');
const broken = memory(); broken.kept.set(ASSET_SITES_KEY, '{not json');
assert.equal(assetIdentityUrl('OK', undefined, broken), '');
console.log('asset identity: kept icon first, then the company site through the app icon cache; remembered sites are bounded and validated');
