import assert from 'node:assert/strict';
import {reportPdfBlocks,reportPdfLead,reportPdfText} from '../src/features/report-studio/runtime/reportPdfBlocks';
const blocks=reportPdfBlocks('Overview.\n\n| Topic | Finding | Evidence |\n|---|---|---|\n| Pilot | **Two passed** | [C2] |\n| Review | No retest result | [C3] |\n\nRemaining uncertainty.');
assert.deepEqual(blocks,[{kind:'paragraph',text:'Overview.'},{kind:'table',headings:['Topic','Finding','Evidence'],rows:[['Pilot','Two passed','[C2]'],['Review','No retest result','[C3]']]},{kind:'paragraph',text:'Remaining uncertainty.'}]);
assert.equal(reportPdfText('March–September; *candidate* — [source](https://example.com).'),'March-September; candidate - source (https://example.com).');
assert.equal(reportPdfBlocks('Plain | pipe without a table')[0].kind,'paragraph');
// A chapter title stays with the picture that its chapter starts with (26 Dec 2026: two titles stood alone at the foot of a page).
const code='const w=data.width;\nreturn {html:"",state:{}};',drawing='\n\n```godseye-scene\n'+code+'\n```\n\nWords after it.';
assert.equal(reportPdfLead(drawing,asked=>asked===code?200:undefined),228);
assert.equal(reportPdfLead(drawing,()=>undefined),0,'a drawing that could not be made is one line of words');
assert.equal(reportPdfLead('Words first.'+drawing,()=>200),0);
assert.ok(reportPdfLead('```godseye-ui\n{}\n```',()=>0)>32);assert.ok(reportPdfLead('![A photo](https://example.com/a.jpg)',()=>0)>32);
console.log('Report PDF text blocks retain complete tables, source IDs and paragraphs without Markdown pipes or smart-dash glyph failures.');
