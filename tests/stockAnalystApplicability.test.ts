import assert from 'node:assert/strict';
import {consensusLabel,ratingsApply} from '../src/features/stock-desk/ui/lib/marketAnalysis';
import {isPlaceholderSizedImage} from '../src/features/global-feed/ui/newsMediaSize';

// Funds and indexes have no analyst ratings to wait for. A company or an unknown type might.
for(const type of ['ETF','etf','MUTUALFUND','INDEX','CRYPTOCURRENCY','CURRENCY','FUTURE'])assert.equal(ratingsApply(type),false,type);
for(const type of ['EQUITY','UNKNOWN','',undefined])assert.equal(ratingsApply(type),true,String(type));

const snapshot=(consensusKey?:string)=>({analystRatings:{consensusKey}}) as any;
assert.equal(consensusLabel(null),'Pending','nothing has loaded yet');
assert.equal(consensusLabel(snapshot(),'EQUITY'),'No ratings','loaded with none is not still pending');
assert.equal(consensusLabel(snapshot(),'ETF'),'Not rated');
assert.equal(consensusLabel(null,'ETF'),'Not rated','an ETF never waits');
assert.equal(consensusLabel(snapshot('strong_buy')),'Strong Buy');
assert.equal(consensusLabel(snapshot('hold'),'ETF'),'Hold','a provider rating still shows if one exists');

// Only an image small on both sides is treated as a placeholder.
assert.equal(isPlaceholderSizedImage(200,200),true);
assert.equal(isPlaceholderSizedImage(239,239),true);
assert.equal(isPlaceholderSizedImage(240,200),false);
assert.equal(isPlaceholderSizedImage(800,100),false,'a banner can still be shown whole');
assert.equal(isPlaceholderSizedImage(1400,800),false);
console.log('ETFs do not wait for analyst ratings, and placeholder-sized images are not photos.');
