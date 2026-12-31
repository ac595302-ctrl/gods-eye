import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const feedUi = readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
const askFeedPane = readFileSync('src/features/global-feed/ui/AskFeedPane.tsx', 'utf8');
const neuralCss = readFileSync('src/features/neural-map/ui/neuralResearch.css', 'utf8');
const researchPanel = readFileSync('src/features/ask-ai/ui/research/ResearchPanel.tsx', 'utf8');

assert.match(feedUi, /askFeedDesk = viewMode === 'stock-desk' \? 'stock' : viewMode === 'sports-desk' \? 'sports'/);
assert.match(feedUi, /aria-label=\{`\$\{askFeedButtonLabel\}/);
assert.match(feedUi, /aria-expanded=\{askFeedOpen\}[\s\S]*?aria-controls="ask-feed-pane"/);
// The pane starts from the stories in view: a desk's own on a desk, the open list of any other view (22 Dec 2026).
assert.match(feedUi, /id="ask-feed-pane"[\s\S]*?screenStories=\{askFeedOpen \? askFeedDesk \? currentArticles : viewMode === 'for-you'[\s\S]*?: EMPTY_ARTICLES\}/);
assert.match(askFeedPane, /key="persistent-research"/);
assert.match(feedUi, /askFeedOpen \|\| askFeedVisited/);

const tokens=(value:string)=>value.replace(/[\s]/g,'').replace(/"/g,"'");
assert.ok(tokens(askFeedPane).includes(tokens("workspaceLabel={desk === 'stock' ? 'Stock Desk Research' : desk === 'sports' ? 'Sports Desk Research'")));
assert.match(askFeedPane, /<AskFeedStart[\s\S]*?stories=\{screenStories\}[\s\S]*?onAsk=\{askAboutStory\}/);
assert.match(askFeedPane, /desk === "stock" && stockContext\?\.request \? \([\s\S]*?<StockContextBrief/, 'the Stock Desk still starts from its own view');
assert.ok(tokens(askFeedPane).includes(tokens("deskContext={desk==='stock'")));
assert.match(askFeedPane,/onMarketSymbol=/);
assert.match(feedUi,/sportsContext=\{sportsResearchContext\}/);
assert.ok(tokens(askFeedPane).includes(tokens("sportsContext||{desk:'sports'}")));

assert.match(researchPanel, /: neuralMode \? `neural-map-last-research-chat:[^`]+` : mapMode \? 'world-map-last-research-chat' : 'global-feed-last-research-chat'/);
assert.match(neuralCss, /\.neural-research-workbench > \.research-panel\s*\{\s*display:\s*flex;/);
assert.doesNotMatch(neuralCss, /\.neural-research-pane\s*>\s*\.research-panel/);

console.log('Desk Ask Feed remains one accessible persistent session; Neural Map research flexes in its actual workbench wrapper.');
