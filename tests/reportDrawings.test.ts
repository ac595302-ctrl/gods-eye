// The models draw freely in a report, and the drawings reach the page, AI Assist and the exported files (owner, 25 Dec 2026).
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import type { ResearchEngine, ResearchEngineRun } from '../src/shared/externalResearch';
import { applyReportOperations } from '../src/platform/studio-ai/shared/reportText';
import { drawingTexts, withoutScaleMarks } from '../src/platform/studio-ai/shared/drawingText';
import { proposeWithModel } from '../src/platform/studio-ai/server/studioAiModel';
import { reportAssistIdeas } from '../src/features/report-studio/runtime/reportAssist';
import { markdownDocxBytes } from '../src/platform/export/ooxml/docx';
import { markdownPptxBytes } from '../src/platform/export/ooxml/pptx';
import { sceneProgramSource, usesSceneWidth } from '../src/features/ask-ai/runtime/sceneProgram';
import { researchMediaInstruction } from '../src/features/ask-ai/server/research/researchService';

const DRAW = 'return {state:{},html:"<p>1,240 calls</p>"}';
const report = '# Ports\n\nCalls rose [C1].\n\n## Calls\n\nThe port had 1,240 calls in 2025 and 1,310 in 2026; 40, 52, 61 and 77 of them were at night. [C1]\n\n```godseye-ui\n{"type":"compare"}\n```\n\n## Risk\n\nThe wind was strong.';

// In place, at the start, at the end, and beside a change to the words.
const redrawn = applyReportOperations(report, [{ tool: 'insert_report_drawing', replaces: 0, title: 'Calls', code: DRAW }]);
assert.equal(redrawn, report.replace('```godseye-ui\n{"type":"compare"}\n```', '```godseye-scene\n' + DRAW + '\n```') + '\n');
const risk = applyReportOperations(report, [{ tool: 'insert_report_drawing', section: 3, at: 'end', title: 'Wind', code: DRAW }]);
assert.match(risk, /The wind was strong\.\n\n```godseye-scene\nreturn/);
assert.match(applyReportOperations(report, [{ tool: 'insert_report_drawing', section: 3, at: 'start', title: 'Wind', code: DRAW }]), /## Risk\n\nThe wind was strong\.\n\n```godseye-scene/, 'at the start: after the first paragraph, not before it');
assert.equal(applyReportOperations(report, []), report + '\n');

// The words of a drawing are read for figures that the report does not state; seasons, dates and an axis are not such figures.
assert.deepEqual(drawingTexts('<style>.a{width:62%}</style><p>Season 2025/26: <b>410 min</b></p><rect data-tip="ignored"/>').join(' ').includes('62'), false);
assert.equal(/2025|26\b/.test(drawingTexts('<p>2025/26</p><p>22/23</p><p>2026-11-30</p>').join(' ')), false);
assert.deepEqual(withoutScaleMarks(['0', '0.3', '0.6', '0.9', '0.41']).includes('0.41'), true);

// What the report itself could use, read without a model.
const ideas = reportAssistIdeas(report).map(idea => idea.text);
assert.ok(ideas.includes('Redraw the older visual in this report'), ideas.join(' | '));
assert.ok(!ideas.some(idea => /Draw the figures in “Risk”/.test(idea)));
assert.ok(reportAssistIdeas(report.replace(/```godseye-ui[\s\S]*?```\n\n/, '')).some(idea => idea.text === 'Draw the figures in “Calls”' && /figures, no drawing/.test(idea.why ?? '')));

// A model's drawing: a good one is a change to accept, one with an error is left out and named.
const sent: ResearchEngineRun[] = [];
const engine = { id: 'codex', run: async (input: ResearchEngineRun) => { sent.push(input); return JSON.stringify({ summary: 'Draws the calls again.', changes: [
  { kind: 'drawing', replaces: 'V1', title: 'Calls by year', code: DRAW }, { kind: 'drawing', section: 2, title: 'Broken', code: 'return {html:' }] }); } } as unknown as ResearchEngine;
const proposal = await proposeWithModel(engine, { target: 'report', instruction: 'Redraw it', document: { id: 'r-1', title: 'Ports', answer: report, citations: [{ id: 'C1', title: 'Port file', provider: 'memory', remoteId: 'memory:p' }] }, model: 'm1' } as Parameters<typeof proposeWithModel>[1], undefined, new AbortController().signal);
assert.equal(proposal.items.length, 1, JSON.stringify(proposal));
assert.deepEqual(proposal.items[0].operation, { tool: 'insert_report_drawing', replaces: 0, title: 'Calls by year', code: DRAW });
assert.match(JSON.stringify(proposal), /Broken/); assert.match(JSON.stringify(sent[0]), /YOU ARE THE DESIGNER/); assert.deepEqual(sent[0].tools, []);

// A drawing knows the width of its column, within bounds; one that does not use it is not run again.
const width = (value?: number) => JSON.parse(new Function(sceneProgramSource('return {state:{},html:String(data.width)}', [], 'research', {}, null, null, undefined, value))().content).html;
assert.deepEqual([width(), width(90), width(412.4), width(9000)], ['760', '280', '412', '1600']);
assert.equal(usesSceneWidth('const {width}=data;'), true); assert.equal(usesSceneWidth('const width=20;'), false);

// With free drawings the older fixed visuals are not asked for beside them.
assert.match(researchMediaInstruction('rich', false, true), /never an svg, html or godseye-ui block/); assert.doesNotMatch(researchMediaInstruction('rich', false, true), /```godseye-ui/);
assert.doesNotMatch(researchMediaInstruction('rich', false, false), /never an svg, html or godseye-ui/);

// The files hold the picture itself.
const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const pictures = new Map([['drawing-1', { bytes: png, width: 760, height: 380 }]]), text = '## Calls\n\nRose.\n\n![Drawing 1](picture:drawing-1)\n\n![Drawing 2](picture:drawing-2)';
const word = await JSZip.loadAsync(markdownDocxBytes('Ports', text, { pictures }));
assert.deepEqual(new Uint8Array(await word.file('word/media/picture1.png')!.async('uint8array')), png);
const page = await word.file('word/document.xml')!.async('string'), extent = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(page)!;
assert.ok(Math.abs(Number(extent[1]) / Number(extent[2]) - 2) < .01, 'the picture keeps its form'); assert.doesNotMatch(page, /picture:drawing/);
assert.match(await word.file('[Content_Types].xml')!.async('string'), /Extension="png"/);
const deck = await JSZip.loadAsync(markdownPptxBytes('Ports', text, { pictures }));
assert.deepEqual(new Uint8Array(await deck.file('ppt/media/picture1.png')!.async('uint8array')), png);
assert.ok((await Promise.all(Object.keys(deck.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).map(name => deck.file(name)!.async('string')))).some(slide => slide.includes('<p:pic>')));
console.log('Report drawings: in place, in AI Assist, by width, and as pictures in the files.');
