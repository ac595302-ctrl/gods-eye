import assert from 'node:assert/strict';
import { markdownBlocks, parseInline } from '../src/platform/export/ooxml/markdownBlocks';
import { markdownDocxBytes } from '../src/platform/export/ooxml/docx';
import { markdownPptxBytes, splitInlines } from '../src/platform/export/ooxml/pptx';

// Word and PowerPoint exports (7 Dec 2026). SYNTHETIC text only. The ZIP is stored (not compressed), so each part's XML
// can be read straight from the bytes.
function parts(bytes: ArrayBuffer): Map<string, string> {
  const view = new DataView(bytes), data = new Uint8Array(bytes), out = new Map<string, string>(), text = new TextDecoder();
  let at = 0;
  while (at + 30 <= data.length && view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true), nameLength = view.getUint16(at + 26, true), extra = view.getUint16(at + 28, true);
    const name = text.decode(data.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength + extra;
    out.set(name, text.decode(data.subarray(start, start + size)));
    at = start + size;
  }
  return out;
}
const visibleText = (xml: string) => [...xml.matchAll(/<(?:a|w):t(?: [^>]*)?>([^<]*)<\/(?:a|w):t>/g)].map(match => match[1]).join(' ');

// Markdown: headings, list starts, tables and safe links only.
const blocks = markdownBlocks('# Title\n\nText with **bold** and [a link](https://example.com/a) and [bad](javascript:alert(1)).\n\n3. three\n4. four\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n> quoted');
assert.deepEqual(blocks.map(block => block.kind), ['heading', 'paragraph', 'list', 'table', 'quote']);
const list = blocks[2] as Extract<(typeof blocks)[number], { kind: 'list' }>;
assert.equal(list.ordered, true); assert.equal(list.start, 3); assert.equal(list.items.length, 2);
const inline = parseInline('see [x](javascript:alert(1)) and [y](https://example.com)');
assert.equal(inline.find(part => part.text === 'x')?.href, undefined, 'an unsafe link keeps its words, not its address');
assert.equal(inline.find(part => part.text === 'y')?.href, 'https://example.com');

// Word: the title, the text, restarted numbering, the table, the links and the Sources list.
const docx = parts(markdownDocxBytes('Synthetic brief', '## Section\n\nA paragraph & <markup>.\n\n3. three\n4. four\n\n| A | B |\n|---|---|\n| 1 | 2 |', { subtitle: 'SYNTHETIC', references: [{ label: 'Source one', url: 'https://example.com/one', note: 'The link opens.' }] }));
for (const name of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml']) assert.ok(docx.has(name), name);
const document = docx.get('word/document.xml')!;
assert.match(visibleText(document), /Synthetic brief/); assert.match(document, /A paragraph &amp; &lt;markup&gt;\./);
assert.match(document, /<w:tbl>/); assert.match(visibleText(document), /Sources/);
assert.match(docx.get('word/numbering.xml')!, /<w:startOverride w:val="3"\/>/, 'a list that starts at 3 starts at 3');
assert.match(docx.get('word/_rels/document.xml.rels')!, /Target="https:\/\/example\.com\/one" TargetMode="External"/);

// PowerPoint: a title slide, one slide per section, a long section continued without losing a word, and Sources.
const sentences = Array.from({ length: 30 }, (_, index) => `Sentence ${index + 1} about the synthetic port, long enough to fill a slide quickly.`);
const deckBytes = markdownPptxBytes('Synthetic deck', `## First\n\nShort text with [a link](https://example.com/x).\n\n## Long\n\n${sentences.join(' ')}\n\n## Table\n\n| A | B |\n|---|---|\n${Array.from({ length: 40 }, (_, index) => `| row ${index + 1} | value ${index + 1} |`).join('\n')}`, { references: [{ label: 'Source one', url: 'https://example.com/one' }] });
const deck = parts(deckBytes);
const slides = [...deck.keys()].filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
assert.ok(slides.length >= 6, `title, first, long and continued, table and continued, sources: ${slides.length}`);
const deckText = slides.map(name => visibleText(deck.get(name)!)).join(' ');
for (const sentence of sentences) assert.ok(deckText.includes(sentence), `no sentence is cut: ${sentence}`);
for (let row = 1; row <= 40; row += 1) assert.ok(deckText.includes(`row ${row} `) || deckText.includes(`row ${row}`), `no table row is lost: ${row}`);
assert.match(deckText, /Long \(continued\)/); assert.match(deckText, /Table \(continued\)/);
assert.ok(slides.filter(name => /(^| )A B row \d+ /.test(visibleText(deck.get(name)!))).length >= 2, 'a continued table repeats its header');
assert.ok(!deckText.includes('…'), 'nothing is cut with an ellipsis');
assert.match(deckText, /Sources/);
const presentation = deck.get('ppt/presentation.xml')!;
assert.equal((presentation.match(/<p:sldId /g) || []).length, slides.length, 'every slide is listed once');
const firstRels = deck.get('ppt/slides/_rels/slide2.xml.rels')!;
assert.match(firstRels, /Target="https:\/\/example\.com\/x" TargetMode="External"/, 'a link in the text keeps its address');
for (const name of ['[Content_Types].xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml']) assert.ok(deck.has(name), name);
for (const name of slides) assert.match(deck.get('[Content_Types].xml')!, new RegExp(`PartName="/${name.replace(/\./g, '\\.')}"`));

// A long run splits at a sentence and loses nothing.
const pieces = splitInlines([{ text: sentences.join(' ') }, { text: ' bold tail.', bold: true }], 300);
assert.ok(pieces.length > 1 && pieces.every(piece => piece.reduce((sum, part) => sum + part.text.length, 0) <= 300));
assert.equal(pieces.map(piece => piece.map(part => part.text).join('')).join(' ').replace(/\s+/g, ' '), `${sentences.join(' ')} bold tail.`.replace(/\s+/g, ' '));
assert.ok(pieces.slice(0, -1).every(piece => /[.?!]$/.test(piece.map(part => part.text).join(''))), 'each piece but the last ends at a sentence');

console.log('office export: Markdown reading, Word, PowerPoint slides, continued sections and tables, links and sources pass');
