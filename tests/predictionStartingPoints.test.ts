import assert from 'node:assert/strict';
import { comingResults, resultsDraft, shortName, startingStories } from '../src/features/predictions/ui/startingPoints';

// What Predictions offers to start from: the most reported stories, and company results that have a forecast.
const report = (id: string, source: string, image = '/a.jpg') => ({ id, title: id, source, image, link: `https://example.test/${id}` }) as any;
const reports = [report('one', 'Wire A'), report('two', 'Wire B', ''), report('three', 'Wire B'), report('four', 'Wire A'), report('five', 'Wire C')];
const stories = startingStories(reports, [{ articleIds: ['one'], sourceCount: 1 }, { articleIds: ['two', 'three', 'four'], sourceCount: 2 }], 3);
assert.deepEqual(stories.map((story) => story.lead.id), ['three', 'one', 'five'], 'the most reported story is first, and its picture is from a report that has one');
assert.deepEqual(stories[0].articles.map((item) => item.id), ['three', 'two', 'four']);

const now = new Date('2026-12-20T18:00:00Z'), call = (symbol: string, isoDate: string, epsEst: string, marketCap?: string) => ({ symbol, name: `${symbol}, Inc.`, isoDate, epsEst, source:'Nasdaq earnings calendar', epsCurrency:'USD', retrievedAt:now.toISOString(), ...(marketCap ? { marketCap } : {}) });
const coming = comingResults([call('LATE', '2027-03-11', '1.00'), call('NFLX', '2027-01-21', '0.67653'), call('NONE', '2027-01-05', 'TBD'), call('LOSS', '2027-01-06', '($0.38)', '$10'), call('PAST', '2026-12-18', '1.00'), call('NFLX', '2027-01-21', '0.67653')], now);
assert.deepEqual(coming.map((entry) => [entry.symbol, entry.forecast]), [['LOSS', -0.38], ['NFLX', 0.67653]], 'the next six weeks, each company once, and only with a forecast');
const draft = resultsDraft(coming[1]);
assert.match(draft.draftQuestion!, /^Will NFLX \(NFLX\) report more than \$0\.67653 a share on Jan 21, 2027\?$/);
assert.equal(draft.draftHorizon, '2027-01-22', 'the answer may come out after the close, so the next day settles it');
const sample=call('ABC','2027-01-03','($0.000012)');
for(const conflict of [{epsBasis:'Adjusted'},{fiscalQuarterEnding:'Sep/2026'},{epsCurrency:'CAD'}]){
  const full={...sample,epsBasis:'GAAP',fiscalQuarterEnding:'Dec/2026'};
  assert.equal(comingResults([full,{...full,...conflict}],now).length,0);
}
assert.equal(comingResults([{...sample,forecastConflict:true}],now).length,0);
assert.equal(comingResults([{...sample,epsEst:'$1.2',estimated:true},sample],now).length,1);
const fallback={...sample,isFallback:true};
assert.equal(comingResults([fallback],now).length,0,'a fallback row cannot start a measured forecast');
assert.equal(comingResults([sample,{...sample,epsEst:'$0.012'}],now).length,0,
 'conflicting forecasts for the same provider, date and listing cannot select an arbitrary threshold');
assert.equal(comingResults([{...sample,epsEst:'$0.012'},sample],now).length,0,
 'qualification of conflicting forecasts is independent of arrival order');
assert.match(resultsDraft(comingResults([sample],now)[0]).draftQuestion!,/-\$0\.000012/);
assert.equal(comingResults([{...sample,epsEst:'$0.00'}],now)[0].forecast,0);
for(const extra of [{epsEst:'$'},{epsEst:'($)'},{epsCurrency:'CAD'},{epsCurrency:undefined,epsEst:'0.20'},
 {estimated:true},{endIsoDate:'2027-01-05'},{source:'Yahoo Finance'},{retrievedAt:'2026-12-20T16:59:00Z'},{retrievedAt:'2026-12-20T18:01:00Z'},
 {retrievedAt:undefined},{isoDate:'2026-12-32'}])assert.equal(comingResults([{...sample,...extra}],now).length,0);
const exact=comingResults([{...sample,epsEst:'0.68',source:'Yahoo Finance',epsForecast:0.67653}],now);
assert.match(resultsDraft(exact[0]).draftQuestion!,/\$0\.67653/);
assert.equal(comingResults([sample],new Date(now.getTime()+3_600_000)).length,0);
assert.equal(comingResults([{...sample,source:'Nasdaq earnings calendar',retrievedAt:'2026-12-20T17:59:59'}],now).length,0);
assert.equal(shortName('JP Morgan Chase & Co.'), 'JP Morgan Chase');
assert.equal(shortName('Goldman Sachs Group, Inc. (The)'), 'Goldman Sachs Group');
console.log('Predictions starting points: stories by the number of reports, results with a forecast.');
