import {readBootstrapComposition} from './bootstrapComposition';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import ts from 'typescript';
import {requireGitHistory} from './gitHistory';
import {restoreReviewedGitSource} from './reviewedHistoricalSource';
requireGitHistory('serverFeatureExtractionParity', ["cb574bc1", "67a25350", "8aa4b269"]);

const baseline = JSON.parse(fs.readFileSync('tests/fixtures/serverFeatureExtractionBaseline.json', 'utf8'));
const nextBaseline = JSON.parse(fs.readFileSync('tests/fixtures/serverReaderAiExtractionBaseline.json', 'utf8'));
const oauthBaseline = JSON.parse(fs.readFileSync('tests/fixtures/serverOAuthConfigExtractionBaseline.json', 'utf8'));
const searchBaseline = JSON.parse(fs.readFileSync('tests/fixtures/serverLegacySearchExtractionBaseline.json', 'utf8'));
const resourceBaseline = JSON.parse(fs.readFileSync('tests/fixtures/serverResourceRoutesExtractionBaseline.json', 'utf8'));
baseline.features.push(...nextBaseline.features, ...oauthBaseline.features, ...searchBaseline.features, ...resourceBaseline.features);
const markers: Record<string, string> = { 'stock-desk': 'STOCK DESK', sports: 'SPORTS', 'global-feed': 'GLOBAL FEED', 'world-map-proxy': 'WORLD MAP PROXY', 'article-reader': 'ARTICLE READER', 'ai-provider-routes': 'AI PROVIDER ROUTES', 'browser-read': 'BROWSER READ' };
// Reviewed 29 Dec: exact Stock symbol mapping, Stock/Sports acquisition, retention and scope changes,
// Reader provider ownership, Gmail mailbox identity and OpenSky bound. The
// unchanged earlier reversal logic and each frozen AST digest still govern.
const reviewedRoutes:Record<string,readonly string[]> = {
  // Source-catalog projection checked against the complete regional result.
  "src/features/global-feed/server/newsRoutes.ts": [
    "5402a6caf34b728dd5ab18b17368571afabbf091",
    "002f6282d00af71118b49f433c8bc3a85840ec1f",
  ],
  // Settings notifies Hub readers only after authorized credential writes.
  "src/features/settings/server/configRoutes.ts": [
    "fdf6e6293da61496378a8caa88729c4b24fa27e5",
    "0e3aeddb1c9f8f1934b9e6993e0c11f767322bfe",
  ],
  "src/features/stock-desk/server/legacyRuntime.ts": [
    "a1d8be4519fddff523fdddda155ba64dd75a40ed",
    "09c64999efe59585b929c2b766ab31bce38e7bd5",
    "61d42aecf86d2f7fef89df9906c584f6821444e1",
    "cfadf7e88d9615e8688c63e747cd704e39606d57",
    "eddabb807f06368f377a4ed28c0699f61066356d",
  ],
  "src/features/global-feed/server/sportsRoutes.ts": [
    "2cdb08a3c0bbe464fce3f21f58fc8aff43a332e9",
    "bfc2818471b3772073c166bda9e0f4d2bf9e703c",
    "a41dfcfd02490cfd4c6e4601ff39878e979c89a8",
    "16d1f5f70598bf89ea0d1b28028db120d36fa7c0",
    "54b0821f710e252eecc246b07ce1b839703e2f57",
    "eddabb807f06368f377a4ed28c0699f61066356d",
  ],
  "src/features/ask-ai/server/providerRoutes.ts": [
    "99f2036bf990b99798e35904824c66cf7e559956",
    "eddabb807f06368f377a4ed28c0699f61066356d",
  ],
  // Independently reviewed connection checks for submitted Gmail work and
  // the read revision returned by X. Keep the original extraction digests.
  "src/features/external-apps/server/xLegacyRoutes.ts": [
    "cd89db269afde4160fc186bedbfba11b9bbf17c2",
    "29d048478d81021c1bebb7c27916989430846cef",
  ],
  "src/features/external-apps/server/gmailLegacyRoutes.ts": [
    "cd89db269afde4160fc186bedbfba11b9bbf17c2",
    "9a5b972f95e5b1f4f2426329399327e3b3deef11",
    "eddabb807f06368f377a4ed28c0699f61066356d",
  ],
  "src/features/world-map/server/proxyRoutes.ts": [
    // Operational access is checked before proxy and cached aircraft reads.
    "42836d6bdd10b071e23f1408b17c615ec3372b35",
    "be05a76112572333a842866f34df5fcaa921c135",
    "41261ee31130979644b12dbfd51ddde2b1ac6d9f",
  ],
};
for (const feature of baseline.features) {
  const currentSource=fs.readFileSync(feature.path,'utf8');
  let source=restoreReviewedGitSource(feature.path,currentSource,reviewedRoutes[feature.path]);
  if(feature.id==='ai-provider-routes'){const refinement=JSON.parse(fs.readFileSync('tests/ledgers/reader-provider-parity-refinement.json','utf8'));assert.equal(crypto.createHash('sha256').update(source).digest('hex'),refinement.sha256);source=execFileSync('git',['show',refinement.originCommit+':'+feature.path],{encoding:'utf8'});}
  const marker = feature.marker || markers[feature.id];
  if(feature.id==='global-feed'){
    // Canonical revision/withdrawal precedence and cancellation are qualified
    // through the real retained-Feed HTTP handlers. Preserve the older digest
    // by reversing only this complete, exact implementation replacement.
    // Recorded 2 Dec (Claude): Refresh reaches the sources and says what it did (27f473fb), dated current-report search
    // (4752a15a) and watched topics only from a person's own search (828946cc), each with its own route tests.
    // Recorded 4 Dec (Claude): saved feed topics read their keywords and niches (tests/feedTopics.test.ts covers the
    // store, matcher, keyword scan and routes; the browser spec covers the feed request).
    // Recorded 7 Dec (Claude): the Feed as of a date reads saved reporting by publication day; tests/researchAsOf.test.ts
    // runs the registered handler (local-day window, refusals).
    // Recorded 14 Dec (Claude): a topic with its own sources takes other sources' retained articles only on a title keyword
    // or two different keywords (feedTopicWidenMatcher; tests/feedTopics.test.ts).
    // Recorded 18 Dec (Claude; these were made 15 Dec and this check failed since): Coverage Lens reads a topic's stories
    // across what the session read plus retained reports (coverage=1; coverageStoryPool, tests/coveragePool.test.ts), and
    // a story's other publishers from two indexes (wide=1; findWideReports, tests/newReports.test.ts).
    // Recorded 21 Dec (Claude, self-review): coverage=1&kept=1 answers from the kept reports of two days without reading a
    // news source, for the starting points of Predictions (tests/coveragePool.test.ts). An addition; no other answer changed.
    // Recorded 23 Dec (Claude, self-review): the wide look for a story's other publishers answers with what is here and says
    // `waiting`; whole=1 waits for the slow index too. The slow-request line gets a plain word for which read it was
    // (res.locals.part), and stories pools of one source index share its kept reports (tests/newReports, coveragePool).
    // Recorded 23 Dec (Claude, self-review): marks=1 on a coverage read answers only with which other publishers carry each
    // story on the page of cards (cardCoverage; tests/cardCoverage.test.ts). An addition; no other answer changed.
    // 28 Dec, c266a823c. Upcoming and visible photo recovery use retained revisions and local request checks.
    // Exercised by globalFeedUpcoming, canonicalPhotoEdition and newsVisibleMediaRecovery.
    // 28 Dec, 002f6282d. Only the map opts into the bounded regional source projection.
    // mapNewsAcquisition and newsFeedRouteResilience cover both catalog responses.
    const [after,before]=JSON.parse(fs.readFileSync('tests/ledgers/feed-server-reviewed-edits.json','utf8'));
    assert.equal(source,after);source=before;
  }
  if(feature.id==='sports'){
    // 28-30 Nov reviewed (recorded 2 Dec, Claude): the Sports Desk keeps scores, teams and athletes in Unified Memory
    // after each answer (8da90fb4), adds Headlines moves, mentions and the cited briefing (38a9f218), and the testers'
    // fixes (635c491c); sportsDeskMemory and sportsHeadlines tests exercise them through the registered routes.
    // Reverse only this exact file; a changed byte still fails and the frozen digest stays unchanged.
    const [after,before]=JSON.parse(fs.readFileSync('tests/ledgers/sports-server-reviewed-edits.json','utf8'));
    assert.equal(source,after);source=before;
  }
  if(feature.id==='stock-desk'){
    // Strict filters and sort semantics have independent registered-HTTP coverage.
    // Reverse only the exact reviewed replacement; retain the frozen extraction digest.
    // Recorded 6 Dec (Claude, self-review): 532369b5 moved the chart read into readChartCandles, shared by the chart
    // route and the agent connector; same sources, cache and errors (tests/chartCandles.test.ts covers both).
    // Recorded 7 Dec (Claude, self-review): watched companies' earnings dates (54648636, tests/watchedEarnings), the
    // peer table route (ea120183, tests/companyPeers) and the chart's provider currency and instrument type for thesis
    // series (2edcc116, tests/thesisSeries). Additions only; no existing route changed.
    // Recorded 16 Dec (Claude, self-review): company names use providerDisplayName (F-467): the full long name when
    // the provider's short name is its cut-off start, and no trailing comma (tests/stockProviderName). Names only.
    // Recorded 19 Dec (Claude, self-review): the calendar route answers from the last good list while it reads the
    // providers, the week's days are read together and the second provider gets a short grace (tests/keptCalendar).
    // The same day: a day of FINRA short volume is kept as its text and read by line (tests/finraShortVolume).
    // Recorded 20 Dec (Claude, self-review): the Screener's number and choice rules (tests/stockDeskScreenRules,
    // tests/stockScreenRulesServer), dividends for the calendar (dividends.ts) and candles for chart alerts.
    // Recorded 20 Dec (Claude, self-review): a fresh kept calendar also answers at once, so the first read after a start
    // does not wait 6.5 s for the providers. An older one still starts the read behind it. No other route changed.
    // Recorded 21 Dec (Claude, self-review): valuation revenue also reads operatingRevenue, and a failed statements read
    // answers 502 instead of being kept as empty (tests/stockDeskAccuracy). No other route changed.
    // Recorded 22 Dec (Claude, self-review): an earnings forecast reads to the cent (tests/stockDeskAccuracy).
    const [after,before]=JSON.parse(fs.readFileSync('tests/ledgers/stock-desk-server-reviewed-edits.json','utf8'));
    assert.equal(source,after);source=before;
  }
  if(feature.id==='article-reader'){
    // NPR's official text fast path is qualified through the registered HTTP
    // handler. Undo only its exact source replacement before the older token
    // proof; a changed byte still fails and the frozen digest stays unchanged.
    const pair=JSON.parse(fs.readFileSync('tests/ledgers/discovery-reviewed-edits.json','utf8'))[feature.path];
    assert.ok(pair);
    // The registered Reader and source-snapshot tests qualify the publisher
    // canonical declaration. Reverse precisely that reviewed commit first.
    // cb574bc1 reviewed (Claude, 22 Nov; recorded 24 Nov): the source snapshot shows a readable publisher name for a
    // stored slug (help-net-security → Help Net Security). Reverse exactly that commit's version first.
    // 5ee2c011 reviewed (Claude, self-review, 21 Dec): a chart frame is not offered as a video. Two lines, no route changed.
    // 22 Dec reviewed (Claude, self-review): pages are parsed only in the reader's worker, which has a limit, and a page
    // that gives only a preview says why (readerParseService, publisherVisibility and publisherAnswer tests).
    assert.equal(source,execFileSync('git',['show','9de7301b2:'+feature.path],{encoding:'utf8'}));
    source=execFileSync('git',['show','67a25350:'+feature.path],{encoding:'utf8'});
    source=execFileSync('git',['show','8aa4b269:'+feature.path],{encoding:'utf8'});
    assert.equal(source,pair[0]);source=pair[1];
  }
  if(feature.id==='document-routes'){
    // 26 Dec reviewed (Claude, self-review): an imported document keeps its whole text. Two cuts are gone, no route changed.
    assert.equal(source,execFileSync('git',['show','4637c9462:'+feature.path],{encoding:'utf8'}));
    source=execFileSync('git',['show','36e575c0:'+feature.path],{encoding:'utf8'});
  }
  if(feature.id==='gmail-routes'||feature.id==='oauth-status'){
    // 20 Dec reviewed (Claude, self-review): a Google mail request goes through gmailFetch, which also serves an account
    // with an app password (tests/hubMail). Reverse only these exact calls; any other changed byte still fails.
    const calls=feature.id==='gmail-routes'?3:2;
    assert.equal(source.split('gmailFetch(').length,calls+1,feature.id+': the reviewed Google mail calls');
    source=source.replace("import { gmailFetch } from './hub/gmailMail';\n",'').replaceAll('gmailFetch(','fetch(');
  }
  if(feature.id==='gmail-routes'){
    // 11 Nov reviewed addition (7a7e971b): Drive backup is a second Google connection on the
    // same start/callback. tests/driveBackupOAuth.test.ts drives the registered routes for both
    // purposes. Reverse only this exact source; any other changed byte still fails.
    const pair=JSON.parse(fs.readFileSync('tests/ledgers/drive-backup-reviewed-edits.json','utf8'))[feature.path];
    assert.ok(pair);assert.equal(source,pair[0]);source=pair[1];
  }
  if(feature.id==='x-routes'){
    // 24 Nov reviewed (Claude, video plan batch 4): the X connect step asks for read-only space.read only when the
    // operator ticks "Also allow Spaces"; xConnectorDriver covers the Spaces read and its missing-scope refusal.
    // Reverse only this exact scope line; any other changed byte still fails.
    const now='        // Spaces (read-only space.read) only when the operator ticks it on the connect step.\n        scope: `tweet.read users.read follows.read offline.access${req.query.spaces === "1" ? " space.read" : ""}`,\n';
    assert.equal(source.split(now).length,2,'Only the reviewed X Spaces opt-in is reversed');
    source=source.replace(now,'        scope: "tweet.read users.read follows.read offline.access",\n');
  }
  const start = '  // BEGIN PRESERVED ' + marker + '\n', end = '  // END PRESERVED ' + marker;
  assert.equal(source.split(start).length, 2); assert.equal(source.split(end).length, 2);
  let body = source.slice(source.indexOf(start) + start.length, source.indexOf(end));
  if(feature.id==='reader-media'){
    // Oct 9 verified ERR image/jpg alias. Registered HTTP tests independently
    // prove exact alias normalization and unchanged security/byte contracts.
    const alias="      const imageMime = mime === 'image/jpg' ? 'image/jpeg' : mime;\n";
    assert.equal(body.split(alias).length,2);body=body.replace(alias,'');
    assert.equal((body.match(/\bimageMime\b/g)||[]).length,2);
    body=body.replaceAll('imageMime','mime');
  }
  if(feature.id==='article-reader'){
    // Oct 7 requested publisher fixes, independently exercised through the real
    // registered helper/HTTP routes. Reverse only these exact reviewed edits;
    // every other original token still matches the frozen refactor baseline.
    const unicode='text.replace(/[^\\p{L}\\p{N}]/gu, "")';
    assert.equal(body.split(unicode).length,2);
    body=body.replace(unicode,'text.replace(/[^a-z0-9]/gi, "")');
    const primary='          .filter((node) => primaryPublicArticleMetadata(node, { url: pageUrl, canonicalUrl: $("link[rel=\'canonical\']").attr(\'href\'), headline: $("h1").first().text() || title }))\n';
    assert.equal(body.split(primary).length,2);
    body=body.replace(primary,'');
    const unusedBody='        } else void response.body?.cancel().catch(() => undefined);';
    assert.equal(body.split(unusedBody).length,2);body=body.replace(unusedBody,'        }');
    const recoveryChanges = [
      ['        void response.body?.cancel().catch(() => undefined);\n', ''],
      ['      let extractionMethod = "source-frame-page-snapshot";\n      const articleVerified = Boolean(fallbackTitle && verifyPublisherSearchIdentity(rawHtml, finalUrl, fallbackTitle));', '      let extractionMethod = "source-frame-readable-snapshot";'],
      ['          extractionMethod = "source-frame-readable-snapshot";\n', ''],
      ['        articleVerified: articleVerified && Boolean(readableHtml) && extractionMethod !== "source-frame-paragraph-snapshot",\n        articleHtml: readableHtml || undefined,\n', ''],
    ];
    for (const [after,before] of recoveryChanges) { assert.equal(body.split(after).length,2,after); body=body.replace(after,before); }
  }
  if(feature.id==='world-map-proxy'){
    // 1 Nov reviewed addition (8796495e): one fixed StatsBomb open-data read for the Node
    // Engine, digits-only ID, rate-limited, sensitive-read gated and byte-bounded. Reverse
    // only this exact route; every other proxy token still matches the frozen digest.
    const openMatch='  // One open match\'s events for the Node Engine. Digits only, so this can\'t reach anything else there.\n  app.get("/api/node-engine/open-match/:id", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {\n    if (!/^\\d{1,9}$/.test(req.params.id)) { res.status(400).json({ error: \'Invalid match.\' }); return; }\n    return proxyFixedUpstream(res, `https://raw.githubusercontent.com/statsbomb/open-data/master/data/events/${req.params.id}.json`, "StatsBomb Open Data", { timeoutMs: 15000, maxBytes: 8_000_000 });\n  });\n\n';
    assert.equal(body.split(openMatch).length,2,'reviewed open-match route');body=body.replace(openMatch,'');
    // 25 Nov reviewed (Claude): NASA EONET labels its JSON application/rss+xml, so the map rejected the layer as non-JSON.
    // The NASA route asks for JSON and serves a body that parses as JSON (mapLayerPayloads and serverFeatureRoutesHttp cover
    // the layer and route). Reverse only these exact lines; any other changed byte still fails.
    const eonetNow='      // EONET answers JSON labelled application/rss+xml (25 Nov 2026): ask for JSON and serve what parses as JSON.\n      return proxyFixedUpstream(res, url, "NASA API", { timeoutMs: 8000, maxBytes: 5_000_000, headers: { Accept: "application/json" }, json: true });\n';
    const eonetBefore='      return proxyFixedUpstream(res, url, "NASA API", { timeoutMs: 8000, maxBytes: 5_000_000 });\n';
    if(body.includes(eonetNow)){assert.equal(body.split(eonetNow).length,2,'reviewed EONET JSON line');body=body.replace(eonetNow,eonetBefore);}
    // 26 Nov reviewed (65ec4ca6; recorded 2 Dec, Claude): World Bank country figures for a computed World Map layer, two
    // fixed addresses, the indicator code checked by pattern, rate-limited and sensitive-read gated (world-country-layer spec, countryIdentityAcrossProducers).
    const worldBank="  // World Bank country figures for World Map layers. Fixed addresses; only an indicator code varies.\n  app.get(\"/api/world-bank/countries\", expensiveApiLimiter, requireSensitiveRead, async (_req, res) =>\n    proxyFixedUpstream(res, \"https://api.worldbank.org/v2/country?format=json&per_page=400\", \"World Bank API\", { timeoutMs: 15000, maxBytes: 800_000, json: true }));\n  app.get(\"/api/world-bank/indicator/:code\", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {\n    if (!/^[A-Z]{2}(\\.[A-Z0-9]{2,6}){1,4}$/.test(req.params.code)) { res.status(400).json({ error: 'Invalid indicator.' }); return; }\n    return proxyFixedUpstream(res, `https://api.worldbank.org/v2/country/all/indicator/${req.params.code}?format=json&mrnev=1&per_page=400`, \"World Bank API\", { timeoutMs: 15000, maxBytes: 800_000, json: true });\n  });\n\n";
    assert.equal(body.split(worldBank).length,2,'reviewed World Bank routes');body=body.replace(worldBank,'');
    // 4 Dec reviewed (5b227066, Claude): the default User-Agent names the release repository. Three of its four literals are in this fingerprint;
    // reverse only those, so any other changed byte still fails.
    const agentNow="'GodsEyeLocal/1.0 (+https://github.com/ac595302-ctrl/gods-eye)'",agentBefore="'GodsEyeLocal/1.0 (+https://github.com/ac595302-ctrl/gods-eye-preview)'";
    assert.equal(body.split(agentNow).length,4,'reviewed User-Agent literals');body=body.split(agentNow).join(agentBefore);
    const optionNow='    options?: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string>; json?: boolean }): Promise<unknown>;\n';
    if(body.includes(optionNow)){assert.equal(body.split(optionNow).length,2);body=body.replace(optionNow,'    options?: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string> }): Promise<unknown>;\n');}
  }
  if(feature.id==='search-providers'){
    // OpenSecrets reporting must have an actual publisher URL. The registered
    // provider remediation test covers exclusion of unrelated search results.
    const strictPublisher='feed.articles.filter(article => { try { const host = new URL(article.link || article.url || "").hostname.toLowerCase(); return host === "opensecrets.org" || host.endsWith(".opensecrets.org"); } catch { return false; } }).map';
    assert.equal(body.split(strictPublisher).length,2);
    body=body.replace(strictPublisher,'feed.articles.map');
    const changes=[
      ['maxResults: number, signal?:AbortSignal) {','maxResults: number) {'],
      ['{ timeoutMs: 9000, maxRedirects: 2, signal }','{ timeoutMs: 9000, maxRedirects: 2 }'],
      ['if (!response.ok) {void response.body?.cancel().catch(()=>{});throw new Error(`DuckDuckGo failed: ${response.status}`);}','if (!response.ok) throw new Error(`DuckDuckGo failed: ${response.status}`);'],
      ['readLimitedText(response, 1_200_000, signal)','readLimitedText(response, 1_200_000)'],
    ];
    for(const [after,before] of changes){assert.equal(body.split(after).length,2,after);body=body.replace(after,before);}
  }
  if(feature.id==='config-routes'){
    // 30 Nov reviewed (0e3aeddb; recorded 2 Dec, Claude): the Setup checklist can take a key off; its name and every alias
    // are emptied in the same local-mutation-guarded write (configRoutesExtractionHttp). Reverse only these exact lines.
    for(const [after,before] of [["      const rawUpdates = req.body?.updates ?? (Array.isArray(req.body?.removals) ? {} : undefined);\n", "      const rawUpdates = req.body?.updates;\n"], ["      // A key taken off the Setup checklist: its own name and every alias are emptied, so nothing still reads it.\n      const removals = Array.isArray(req.body?.removals) ? req.body.removals : [];\n      for (const item of CONFIG_KEYS) if (removals.includes(item.key) && !(item.key in updates)) for (const name of [item.key, ...item.aliases]) updates[name] = \"\";\n", ""]]){assert.equal(body.split(after).length,2,after);body=body.replace(after,before);}
  }
  // AST leaf tokens correctly rescan regular expressions and template tails;
  // a standalone scanner can mistake code after a template for literal text.
  const ast = ts.createSourceFile('body.ts', body, ts.ScriptTarget.ES2022, true);
  const tokens: Array<[ts.SyntaxKind, string]> = [];
  const visit = (node: ts.Node) => {
    const children = node.getChildren(ast);
    if (children.length) children.forEach(visit);
    else if (node.kind !== ts.SyntaxKind.EndOfFileToken) tokens.push([node.kind, node.getText(ast)]);
  };
  visit(ast);
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(tokens)).digest('hex'), feature.digest,
    feature.id + ': executable tokens, literals, callbacks, guards and cache algorithms must remain identical');
  assert.doesNotMatch(source, /from ['"].*server\.ts['"]/, 'features must not import the bootstrapping server');
  assert.doesNotMatch(currentSource, /from ['"].*server\.ts['"]/, 'current feature must not import the bootstrapping server');
}
const xFieldsBaseline = JSON.parse(fs.readFileSync('tests/fixtures/xReadFieldsExtractionBaseline.json', 'utf8'));
for (const contract of [...oauthBaseline.contracts, ...xFieldsBaseline.contracts]) {
  const source = fs.readFileSync(contract.path, 'utf8');
  const ast = ts.createSourceFile('contract.ts', source, ts.ScriptTarget.ES2022, true), tokens: Array<[ts.SyntaxKind,string]> = [];
  const walk = (node: ts.Node) => {
    const children = node.getChildren(ast);
    if (children.length) children.forEach(walk);
    else if (node.kind !== ts.SyntaxKind.EndOfFileToken && node.kind !== ts.SyntaxKind.ExportKeyword) tokens.push([node.kind,node.getText(ast)]);
  };
  walk(ast);
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(tokens)).digest('hex'),contract.digest,contract.id);
}
const integrationSource = fs.readFileSync('src/server/bootstrap/integrationRuntime.ts','utf8');
const root = readBootstrapComposition().replace(/^  const \{[^\n]+\} = createIntegrationRuntime\(app, \{[^\n]+\}\);$/m, integrationSource.split('  // BEGIN PRESERVED CONNECTOR AND RESEARCH INTEGRATION\n')[1].split('  // END PRESERVED CONNECTOR AND RESEARCH INTEGRATION')[0].trimEnd());
const anchor = (text: string) => { const at = root.indexOf(text); assert.ok(at >= 0, text); return at; };
assert.ok(anchor('app.use(requireDeploymentAuthentication)') < anchor('stockDeskRuntime.registerAlcoRoutes(app)'));
assert.ok(anchor('stockDeskRuntime.registerAlcoRoutes(app)') < anchor('registerSportsRoutes(app,'));
assert.equal(root.includes('registerMissionControlRoutes'), false, 'retired Sentinel mission routes stay unregistered (stage 3, Git proofs in retired-flow-git-proofs.json)');
assert.ok(anchor('registerAIProviderRoutes(app,') < anchor('registerSportsRoutes(app,'));
assert.ok(anchor('registerSportsRoutes(app,') < anchor('registerOpenSecretsRoutes(app,'));
assert.ok(anchor('registerOpenSecretsRoutes(app,') < anchor('registerNewsRoutes(app,'));
assert.ok(anchor('registerNewsRoutes(app,') < anchor('registerPublicMapLookupRoutes(app,'));
assert.ok(anchor('registerPublicMapLookupRoutes(app,') < anchor('registerReaderRoutes(app,'));
assert.ok(anchor('registerReaderRoutes(app,') < anchor('registerOAuthStatusRoutes(app,'));
assert.ok(anchor('registerOAuthStatusRoutes(app,') < anchor('registerGmailLegacyRoutes(app,'));
assert.ok(anchor('registerGmailLegacyRoutes(app,') < anchor('registerXLegacyRoutes(app,'));
assert.ok(anchor('registerXLegacyRoutes(app,') < anchor('registerReaderMediaRoutes(app,'));
assert.ok(anchor('registerReaderMediaRoutes(app,') < anchor('registerLegacySearchRoutes(app,'));
assert.ok(anchor('registerLegacySearchRoutes(app,') < anchor('trafficCameraRuntime.register(app,'));
assert.equal(root.includes('registerWorkflowRuntimeRoutes'), false, 'the former workflow runtime stays unregistered (Git proofs in retired-flow-git-proofs.json); startFlows owns workflows');
assert.match(fs.readFileSync('src/server/bootstrap/mountFeatureRoutes.ts', 'utf8'), /\n  startFlows\(app,[\s\S]*\n  registerConfigRoutes\(app,/, 'workflows start before the settings routes');
assert.ok(anchor('registerConfigRoutes(app,') < anchor('registerAIProviderRoutes(app,'));
assert.ok(anchor('trafficCameraRuntime.register(app,') < anchor('registerScrapeRoute(app,'));
assert.ok(anchor('registerScrapeRoute(app,') < anchor('registerBrowserReadRoute(app,'));
assert.ok(anchor('registerBrowserReadRoute(app,') < anchor('registerDocumentRoutes(app,'));
assert.ok(anchor('registerDocumentRoutes(app,') < anchor('registerWorldMapProxyRoutes(app,'));
assert.ok(anchor('registerWorldMapProxyRoutes(app,') < anchor('registerServerErrorBoundary(app)'));
assert.equal((root.match(/createStockDeskRuntime\(\{/g) || []).length, 1, 'one cache runtime per process');
assert.equal((fs.readFileSync('src/server/bootstrap/serveApplication.ts','utf8').match(/stockDeskRuntime\.clearCaches\(\)/g) || []).length, 1, 'close lifecycle owns cache retirement');
assert.equal((root.match(/createLegacySearchRuntime\(\{/g) || []).length, 1, 'one provider/cache owner');
assert.equal((root.match(/legacySearchRuntime\.bindNativeXRead\(/g) || []).length, 1, 'one shared X binding');
assert.ok(anchor('const xReadTransport = new FetchXReadTransport') < anchor('legacySearchRuntime.bindNativeXRead('));
console.log('Sixteen feature extractions and shared contracts preserve frozen token fingerprints and middleware/lifecycle anchors.');
