import assert from 'node:assert/strict';
import {parseResearchMarketChart,MARKET_CHART_CONTRACT} from '../src/shared/researchMarketChart';
import {splitAnswerVisuals,workspaceAnswerText} from '../src/features/ask-ai/runtime/answerVisuals';
import {researchMediaInstruction} from '../src/features/ask-ai/server/research/researchService';

// Market chart block (news program pass 4): the model names a symbol and range only; the app draws real candles.
assert.deepEqual(parseResearchMarketChart('{"version":1,"symbol":"aapl","range":"1Y"}'),{version:1,symbol:'AAPL',range:'1Y'});
assert.equal(parseResearchMarketChart('{"version":1,"symbol":"BRK.B"}').range,'6M','the range defaults to six months');
assert.throws(()=>parseResearchMarketChart('{"version":1,"symbol":"AAPL","prices":[1,2,3]}'),'a block cannot carry prices');
assert.throws(()=>parseResearchMarketChart('{"version":1,"symbol":"<script>"}'),/listed ticker/);
assert.throws(()=>parseResearchMarketChart('{"version":1,"symbol":"AAPL","range":"10Y"}'));
assert.match(MARKET_CHART_CONTRACT,/Never write prices, dates or values/);
for(const mode of ['standard','rich'] as const)assert.ok(researchMediaInstruction(mode).includes(MARKET_CHART_CONTRACT),'Intel Search and Report Studio prompts carry the contract');
// It is drawn in the reading flow, not moved into the visual side list; an unfinished block is hidden while streaming.
const answer='Apple shares fell after the filing.\n\n```godseye-market\n{"version":1,"symbol":"AAPL","range":"6M"}\n```\n\nMore text.';
assert.equal(splitAnswerVisuals(answer).visuals.length,0);
assert.ok(splitAnswerVisuals(answer).text.includes('godseye-market'));
assert.equal(workspaceAnswerText('Lead.\n\n```godseye-market\n{"version":1,').text,'Lead.');
console.log('research market chart: block contract, prompts and reading flow pass');
