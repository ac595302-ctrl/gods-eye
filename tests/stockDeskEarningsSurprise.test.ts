import assert from 'node:assert/strict';
import { buildEarningsSurprises, buildMarketAnalysisSnapshot } from '../src/features/stock-desk/ui/lib/marketAnalysis';

// Earnings surprises (adaptation plan §4 #7), SYNTHETIC rows in the provider library's two shapes: parsed values (Date,
// number) and raw objects ({ raw, fmt }). The surprise is calculated here by hand: (reported − consensus) ÷ |consensus|.
const rows = buildEarningsSurprises({ history: [
  { quarter: new Date('2026-07-31T00:00:00Z'), epsActual: 1.05, epsEstimate: 1.01, surprisePercent: 0.0396 },
  { quarter: { raw: 1_769_817_600, fmt: '2026-01-31' }, epsActual: { raw: 0.89 }, epsEstimate: { raw: 0.85 } },
  { quarter: '2026-04-30', epsActual: -0.1, epsEstimate: -0.2 },
  { quarter: '2026-10-31', epsActual: 0.5, epsEstimate: 0 },
  { quarter: '2025-10-31', epsActual: null, epsEstimate: 0.7 },
] });
assert.deepEqual(rows.map((row) => row.quarterEnd), ['2026-01-31', '2026-04-30', '2026-07-31', '2026-10-31'], 'oldest first; a missing figure leaves the quarter out');
assert.equal(rows[0].surprisePct, 4.71, '(0.89 - 0.85) / 0.85 = 4.71%');
assert.equal(rows[1].surprisePct, 50, 'a smaller loss than expected is a positive surprise: (-0.1 - -0.2) / 0.2');
assert.equal(rows[2].surprisePct, 3.96, '(1.05 - 1.01) / 1.01; the provider fraction is not used');
assert.equal(rows[3].surprisePct, null, 'no percentage against a zero estimate');
assert.deepEqual(buildEarningsSurprises(undefined), []);
const snapshot = buildMarketAnalysisSnapshot({ symbol: 'nwnd', quoteSummary: { earningsHistory: { history: [{ quarter: '2026-07-31', epsActual: 2, epsEstimate: 1.6 }] } } });
assert.deepEqual([snapshot.earningsSurprises?.[0].surprisePct, snapshot.diagnostics.modulesLoaded], [25, ['earningsHistory']]);
console.log('Earnings surprises: both provider shapes, oldest first, surprise calculated from reported and consensus EPS, zero estimate left without a percentage.');
