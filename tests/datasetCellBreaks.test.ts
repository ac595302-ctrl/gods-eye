import assert from 'node:assert/strict';
import { breakableCellText } from '../src/features/ask-ai/ui/research/ResearchDatasetBlock';

// F-483: long words in a dataset table cell get break points so a seven-column filings table fits its report column.
// The text is never shortened: joining the parts gives it back whole.
const marks = (text: string) => breakableCellText(text).map(part => typeof part === 'string' ? part : '|').join('');
assert.equal(marks('0000000001-26-000030'), '0000000001-|26-|000030', 'a filing number may wrap after its hyphens');
assert.equal(marks('EntityCommonStockSharesOutstanding'), 'Entity|Common|Stock|Shares|Outstanding', 'a joined-up concept name may wrap between its words');
assert.equal(marks('Revenues'), 'Revenues', 'a short word is left as it is');
assert.equal(marks('Net income rose 4.5% in Q3'), 'Net income rose 4.5% in Q3', 'ordinary text and numbers get no break points');
for (const text of ['0000000001-26-000030', 'A note on RevenueFromContractWithCustomer here.', 'us-gaap_NetIncomeLoss'])
  assert.equal(breakableCellText(text).filter((part): part is string => typeof part === 'string').join(''), text, 'nothing is cut');
console.log('ok datasetCellBreaks');
