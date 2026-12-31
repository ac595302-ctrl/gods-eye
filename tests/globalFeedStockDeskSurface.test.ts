import assert from 'node:assert/strict';
import fs from 'node:fs';

const globalFeed = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
const stockDesk = fs.readFileSync('src/features/stock-desk/ui/index.tsx', 'utf8');
const dashboard = fs.readFileSync('src/features/stock-desk/ui/components/Dashboard.tsx', 'utf8');
const marketWidgets = fs.readFileSync('src/features/stock-desk/ui/components/LiquidMarketWidgets.tsx', 'utf8');
const compatibilityHost = fs.readFileSync('src/features/stock-desk/ui/compat.tsx', 'utf8');
const runtimeRegistry = fs.readFileSync('src/platform/featureRuntimeRegistry.ts', 'utf8');
const presentationRegistry = fs.readFileSync('src/platform/featurePresentationRegistry.tsx', 'utf8');
const assetView = fs.readFileSync('src/features/stock-desk/ui/components/AssetView.tsx', 'utf8');

// Pass 1 (4 Dec 2026): topics are one versioned set in shared/feedTopics.ts; Finance stays a built-in topic.
assert.match(fs.readFileSync('src/features/global-feed/shared/feedTopics.ts', 'utf8'), /\{ id: 'FINANCE', label: 'Finance', base: 'FINANCE'/);
// 23 Dec 2026 (owner): both desks stay in the header in every view and for every topic.
assert.match(globalFeed, /\['stock-desk', 'Stock Desk'\]/);
assert.match(globalFeed, /\['sports-desk', 'Sports Desk'\]/);
assert.match(globalFeed, /sections=\{SECTIONS\.map\(/);
assert.match(globalFeed, /const StockDesk = lazy\(\(\) => import\('\.\.\/\.\.\/stock-desk\/ui'\)\)/);
assert.match(globalFeed, /<StockDesk embedded onResearch=\{reviewStockContext\} onResearchContext=\{setStockResearchContext\} researchSymbol=\{stockResearchSymbol\|\|initialMarketContext\?\.symbol\} initialMarketContext=\{initialMarketContext\}/);
assert.match(globalFeed, /initialTopic\?: string/);
assert.match(globalFeed, /initialView\?: GlobalFeedViewMode/);
assert.match(compatibilityHost, /<GlobalFeed initialTopic="FINANCE" initialView="stock-desk" initialMarketContext=\{marketContext\} \/>/);
assert.match(runtimeRegistry, /alco:\s*\(\) => import\('\.\.\/features\/stock-desk\/ui\/compat'\)/);
assert.doesNotMatch(runtimeRegistry, /alco:\s*\(\) => import\('\.\.\/features\/stock-desk\/ui'\)/);
assert.doesNotMatch(presentationRegistry, /item\('market-terminal',\s*'Market Terminal'/);
assert.match(presentationRegistry, /featureId:\s*'market-terminal'[\s\S]*Global Feed · Stock Desk/);

assert.match(stockDesk, /embedded\?: boolean/);
assert.match(fs.readFileSync('src/features/stock-desk/ui/lib/deskViews.ts', 'utf8'), /type StockDeskView = 'dashboard' \| 'asset' \| 'screener' \| 'strategies' \| 'watchlist' \| 'terminal'/);
assert.doesNotMatch(stockDesk, /LiveTVView|FlashWireView|NewsTicker/);
assert.doesNotMatch(stockDesk, /['"]livetv['"]|['"]flashwire['"]/);
assert.doesNotMatch(stockDesk, /LineChart|>Stock Desk<|\{embedded \? 'Stock Desk'/);
assert.match(stockDesk, /stockDeskNavClass/);
assert.match(stockDesk, /stock-desk-nav-button/);
assert.match(stockDesk, /active&&'is-active'/);
assert.doesNotMatch(stockDesk, /stockDeskNavClass[\s\S]{0,320}liquid-active/);
assert.match(stockDesk, /<AssetView/);
assert.match(assetView, /news/i, 'per-stock AssetView must retain its news surface');

assert.doesNotMatch(dashboard, /NativeNewsPanel|LiveGlobalNewsPanel|MarketSentimentPanel/);
assert.doesNotMatch(dashboard, /Live market data, key indices, and app-native intelligence widgets/);
assert.doesNotMatch(dashboard, /<h1[^>]*>[\s\S]{0,120}Market <span/);
assert.match(dashboard, /marketCategoryLabels/);
// The calendar still opens assets; since 24 Nov 2026 a scheduled call also opens its call room, and since 7 Dec it reads
// the watched companies' own dates.
assert.match(dashboard, /<CalendarsPanel onSelectAsset=\{onSelectAsset\}( onOpenCall=\{onOpenCall\})?( watchlist=\{watchlist\})? \/>/);
assert.match(dashboard, /<AlternativeDataHighlightsPanel onSelectAsset=\{onSelectAsset\} \/>/);
assert.match(dashboard, /stock-overview-grid/);
assert.match(dashboard, />Market movers</);
assert.match(dashboard, />Research this view</);
assert.match(dashboard, /detailView === ['"]calendar['"]/);
assert.match(dashboard, /detailView === ['"]alternative['"]/);
assert.match(dashboard, /detailView !== ['"]analysis['"]/);
assert.doesNotMatch(dashboard, /Loading sentiment|Sentiment queued|<MarketSentiment/);

assert.doesNotMatch(marketWidgets, /NativeNewsPanel|LiveGlobalNewsPanel|LIVE_GLOBAL_STREAMS/);
assert.doesNotMatch(marketWidgets, /youtube\.com\/embed|finance\.yahoo\.com\/live|Sky News|Yahoo Finance/);
assert.doesNotMatch(marketWidgets, /getMarketNews|openAlcoArticleInReader|dedupeNewsArticles/);
assert.match(marketWidgets, /export const LiquidQuoteCard/);
assert.match(marketWidgets, /export const Sparkline/);

console.log('Global Feed Stock Desk surface tests passed.');
