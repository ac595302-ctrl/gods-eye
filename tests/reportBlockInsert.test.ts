import assert from 'node:assert/strict';
import { carryAddedBlocks, datasetBlockFence, insertDatasetBlock, reportSections, REPORT_ANSWER_CHARS } from '../src/features/report-studio/runtime/reportBlockInsert';
import { datasetBlocksIn, type DatasetBlock } from '../src/platform/datasets/shared/datasetBlock';

// F-407 C1d-2d: where a Sheet table's live block goes in a report, and that a research run that rewrites the report keeps
// the blocks the person added. Expected texts are written out by hand.

const block: DatasetBlock = { version: 1, dataset: 'ds_1', view: 'number', number: { value: 'Calls', aggregate: 'sum', over: 'all' } };
const fence = '```godseye-dataset\n{"version":1,"dataset":"ds_1","view":"number","number":{"value":"Calls","aggregate":"sum","over":"all"}}\n```';
assert.equal(datasetBlockFence(block), fence);

const report = [
  'Intro line.',
  '',
  '## What changed',
  'Ports fell.',
  '',
  '### Detail',
  'More detail.',
  '',
  '```markdown',
  '## Not a heading inside a fence',
  '```',
  '',
  '## Sources and limits',
  '- A source',
  '',
].join('\n');

// Sections: headings outside code fences, levels 1 to 3, in order.
assert.deepEqual(reportSections(report), [
  { index: 0, level: 2, title: 'What changed' },
  { index: 1, level: 3, title: 'Detail' },
  { index: 2, level: 2, title: 'Sources and limits' },
]);
assert.deepEqual(reportSections('# **Bold** title #\n#### Too deep\n~~~\n# fenced\n~~~'), [{ index: 0, level: 1, title: 'Bold title' }]);

// At the end.
assert.equal(insertDatasetBlock(report, block), `${report.trimEnd()}\n\n${fence}\n`);
// At the end of "What changed": after its subsection, before the next heading of its level.
assert.equal(insertDatasetBlock(report, block, 0), [
  'Intro line.', '', '## What changed', 'Ports fell.', '', '### Detail', 'More detail.', '', '```markdown', '## Not a heading inside a fence', '```',
  '', fence, '', '## Sources and limits', '- A source', '',
].join('\n'));
// At the end of "Detail": the next heading of its level or higher is "Sources and limits".
assert.equal(insertDatasetBlock(report, block, 1), insertDatasetBlock(report, block, 0));
// At the end of the last section is the end.
assert.equal(insertDatasetBlock(report, block, 2), `${report.trimEnd()}\n\n${fence}\n`);
// An empty report holds the block alone.
assert.equal(insertDatasetBlock('', block), `${fence}\n`);
// A section that is gone, and a report that would be too long, are refused with a reason.
assert.throws(() => insertDatasetBlock(report, block, 7), /not in the report any more/);
assert.throws(() => insertDatasetBlock('x'.repeat(REPORT_ANSWER_CHARS - 10), block), /too long to add more/);
// The block reads back as the same block.
assert.deepEqual(datasetBlocksIn(insertDatasetBlock(report, block, 0)).map(entry => entry.block), [block]);

// A research run rewrites the report: a block the person added (in no chat answer) is kept at the end; a block the model
// wrote and then left out is not brought back; a block the new text has already is not doubled.
const modelBlock = '```godseye-dataset\n{"version":1,"dataset":"C3","view":"table"}\n```';
const earlierAnswer = `## Findings\nText.\n\n${modelBlock}\n`;
const prior = insertDatasetBlock(earlierAnswer, block, 0);
const rewritten = '## Findings\nNew text, no blocks.\n';
assert.equal(carryAddedBlocks(prior, rewritten, [earlierAnswer]), `${rewritten.trimEnd()}\n\n${fence}\n`);
assert.equal(carryAddedBlocks(prior, `${rewritten}\n${fence}\n`, [earlierAnswer]), `${rewritten}\n${fence}\n`, 'already there: unchanged');
assert.equal(carryAddedBlocks(earlierAnswer, rewritten, [earlierAnswer]), rewritten, 'nothing added: unchanged');
assert.equal(carryAddedBlocks(prior, 'y'.repeat(REPORT_ANSWER_CHARS - 20), [earlierAnswer]).length, REPORT_ANSWER_CHARS - 20, 'a block that does not fit is not cut in');

console.log('report blocks: sections outside fences, insert at the end or at a section’s end, refusals, and added blocks kept when research rewrites the report');
