import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getQuoteDisplayStatus,ageRetainedQuote,QUOTE_RETRIEVAL_FRESHNESS_MS } from '../src/features/stock-desk/ui/lib/quoteStatus';
const now=Date.parse('2026-10-11T09:00:00Z');
// Owner, 24 Nov 2026: quotes are real-time or absent. A closed-session real-time quote is real-time, labelled closed.
const recent={sourceQuality:'live' as const,stale:false,receivedAt:now-60_000,marketTimestamp:now-2*86400000,marketState:'CLOSED'};
assert.equal(getQuoteDisplayStatus(recent,now).quality,'live','a recently retrieved closed-session quote is real-time, not stale');
assert.equal(getQuoteDisplayStatus(recent,now).label,'Real-time');
assert.equal(getQuoteDisplayStatus(recent,now).session,'Market closed');
assert.equal(ageRetainedQuote(recent,now),recent,'fresh retained snapshot does not allocate another object');
const old={...recent,receivedAt:now-QUOTE_RETRIEVAL_FRESHNESS_MS-1};
assert.equal(getQuoteDisplayStatus(old,now).quality,'stale');
assert.equal(ageRetainedQuote(old,now).stale,true);
assert.equal(old.stale,false,'aging a display snapshot does not mutate its source payload');
assert.match(getQuoteDisplayStatus(old,now).detail,/more than three minutes old/);
assert.equal(getQuoteDisplayStatus({sourceQuality:'live',stale:false,marketState:'CONTINUOUS'},now).session,'24-hour market');
// A session close stays the latest value while the market is shut (24 Nov 2026); it ages once trading could resume.
const closeAt=Date.parse('2026-11-24T01:30:00Z'); // Mon 20:30 New York, after the after-hours session
const close={sourceQuality:'final' as const,stale:false,receivedAt:closeAt,marketState:'CLOSED'};
assert.equal(ageRetainedQuote(close,Date.parse('2026-11-24T08:59:00Z')).stale,false,'Tue 03:59 New York: still shut, the close is current');
assert.equal(getQuoteDisplayStatus(close,Date.parse('2026-11-24T08:59:00Z')).label,'Close');
assert.equal(ageRetainedQuote(close,Date.parse('2026-11-24T09:01:00Z')).stale,true,'Tue 04:01 New York: pre-market could have traded');
const fridayClose={...close,receivedAt:Date.parse('2026-11-28T01:30:00Z')}; // Fri 20:30 New York
assert.equal(ageRetainedQuote(fridayClose,Date.parse('2026-11-30T03:00:00Z')).stale,false,'over the weekend the Friday close stays current');
assert.equal(ageRetainedQuote(fridayClose,Date.parse('2026-11-30T10:00:00Z')).stale,true,'Monday 05:00 New York: stale');

const live = getQuoteDisplayStatus({ provider: 'nasdaq-last-sale', sourceQuality: 'live', stale: false, attribution: 'Nasdaq', caveat: 'Real-time last sale.' });
assert.equal(live.quality, 'live');
assert.equal(live.label, 'Real-time');
assert.equal(live.provider, 'Nasdaq');

// A payload without a real-time designation is unavailable, never shown as a price of unknown age.
assert.equal(getQuoteDisplayStatus({ provider: 'unknown', stale: false } as never).quality, 'unavailable');

const stale = getQuoteDisplayStatus({ provider: 'nasdaq-last-sale', sourceQuality: 'live', stale: true });
assert.equal(stale.quality, 'stale', 'staleness must override a real-time designation');
assert.equal(stale.label, 'Stale');

const unavailable = getQuoteDisplayStatus(null);
assert.equal(unavailable.quality, 'unavailable');
assert.equal(unavailable.label, 'Unavailable');

const apiSource = readFileSync('src/features/stock-desk/ui/lib/api.ts', 'utf8');
const assetSource = readFileSync('src/features/stock-desk/ui/components/AssetView.tsx', 'utf8');
const widgetSource = readFileSync('src/features/stock-desk/ui/components/LiquidMarketWidgets.tsx', 'utf8');
const summarySource = readFileSync('src/features/stock-desk/ui/components/NewsBrief.tsx', 'utf8');
const serverQuoteSource = readFileSync('src/features/stock-desk/server/quotes/service.ts', 'utf8');
const marketRouteSource = readFileSync('src/features/stock-desk/server/market/routes.ts', 'utf8');

assert.match(apiSource, /\/alco\/market\/quote\?symbol=/, 'single quote reads must use the provenance-aware ALCO quote route');
assert.match(apiSource, /\/alco\/market\/quotes\?symbols=/, 'quote batches must use the provenance-aware ALCO quote route');
assert.doesNotMatch(apiSource, /provider:\s*['"]yahoo-finance-public-chart['"]/i, 'client canonicalization must not force every quote to Yahoo');
assert.doesNotMatch(apiSource, /sourceQuality:\s*['"]delayed['"],\s*\n\s*value:\s*\{\s*c:\s*quote\.c/i, 'client canonicalization must not force every quote delayed');

assert.doesNotMatch(assetSource, />\s*Delayed quote\s*</i, 'asset view must not hard-code a delayed quote badge');
assert.doesNotMatch(assetSource, /delayed\/public chart/i, 'asset view must not hard-code delayed/public chart text');
assert.match(assetSource, /getQuoteDisplayStatus\(quote\)/, 'asset view must derive quote status from provenance');

assert.doesNotMatch(widgetSource, />\s*Delayed\s*</i, 'market cards must not hard-code the delayed badge');
// The card may also pass its first-load state (Loading, not Unavailable); status still comes from the quote's provenance.
assert.match(widgetSource, /getQuoteDisplayStatus\(quote(?:, *undefined, *\{ *pending(?:, *symbol: *instrument\.symbol)? *\})?\)/, 'market cards must derive quote status from provenance');

assert.doesNotMatch(summarySource, /DEEPSEEK_V4_FLASH_ROUTE/, 'Neural Analysis must not force a model route unrelated to the active provider');
assert.doesNotMatch(summarySource, /Failed to generate summary\./, 'Neural Analysis must not dead-end on a generic terminal error');
assert.match(summarySource, /stories\.map/, 'Market research retains source headlines, not fabricated model analysis');
assert.match(summarySource, /buildNewsBrief\(news, symbol/, 'The stories are grouped from the publishers\u2019 own reports');
assert.match(summarySource, /onClick=\{ask\}/, 'Market research has an explicit handoff that only a press starts');
assert.match(summarySource, /onResearch\(marketResearchRequest\(/, 'The handoff goes through the shared research request');
assert.doesNotMatch(summarySource, /hasActiveAIProvider|generateContent|useEffect/, 'Stock panels do not automatically synthesize through the obsolete API-key router');

assert.doesNotMatch(serverQuoteSource, /sourceQuality:\s*['"]delayed|delayed:\s*true/i, 'the quote service has no delayed provider or delayed fallback');
assert.match(serverQuoteSource, /sourceQuality:\s*'live'\s*\|\s*'final'/, 'a quote is real-time, or a closed market\'s final session values');
assert.match(serverQuoteSource, /hasRealtimeSource/, 'symbols without a free real-time source are refused, not delayed');
assert.match(marketRouteSource, /\/api\/alco\/market\/quote/, 'server must expose the provenance-aware quote endpoint');
assert.match(marketRouteSource, /getAlcoQuote/, 'server route must delegate to the canonical quote service');
