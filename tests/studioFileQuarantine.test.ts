import assert from 'node:assert/strict';
import { readDocx } from '../src/platform/documents/shared/files/docxTranslator';
import { readPptx } from '../src/platform/decks/shared/files/pptxTranslator';
import { readOdp, writeOdp } from '../src/platform/decks/shared/files/odpTranslator';
import { blockPlainText } from '../src/platform/documents/shared/docModel';
import { emptyDeckDocument, makeLayoutSlide } from '../src/platform/decks/shared/deckModel';
import type { PackageSource } from '../src/platform/sheets/shared/files/xlsxRead';

/**
 * Opening office files (F-407 C2/C3): text a reader of the file cannot see is kept apart from the document (it never
 * reaches the editor or a model), and text the file does show is not lost. Small hand-written synthetic packages.
 */

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

const enc = new TextEncoder();
function pkg(parts: Record<string, string>): PackageSource {
  return { names: Object.keys(parts), read: name => (parts[name] === undefined ? undefined : enc.encode(parts[name])) };
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const run = (text: string, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;

await check('Word: text hidden by a character style, near-white text and white-on-white text are kept apart; content controls are read', () => {
  const styles = `<w:styles ${W}>
    <w:style w:type="character" w:styleId="Secret"><w:rPr><w:vanish/></w:rPr></w:style>
    <w:style w:type="character" w:styleId="SecretChild"><w:basedOn w:val="Secret"/></w:style>
  </w:styles>`;
  const body = `<w:document ${W}><w:body>
    <w:p>${run('Visible start. ')}${run('styled-hidden-1', '<w:rStyle w:val="Secret"/>')}${run('styled-hidden-2', '<w:rStyle w:val="SecretChild"/>')}</w:p>
    <w:p>${run('near-white-3', '<w:color w:val="FEFEFE"/>')}${run('white-on-white-4', '<w:color w:val="FFFFFF"/><w:shd w:val="clear" w:fill="FFFFFF"/>')}${run('white on navy is seen', '<w:color w:val="FFFFFF"/><w:shd w:val="clear" w:fill="0A1F3D"/>')}</w:p>
    <w:p><w:sdt><w:sdtContent>${run('Text in a content control.')}</w:sdtContent></w:sdt></w:p>
    <w:sdt><w:sdtContent><w:p>${run('A whole paragraph in a block control.')}</w:p></w:sdtContent></w:sdt>
  </w:body></w:document>`;
  const doc = readDocx(pkg({ 'word/document.xml': body, 'word/styles.xml': styles }), { id: 'q-docx' });
  const shown = doc.blocks.map(blockPlainText).join(' | ');
  for (const secret of ['styled-hidden-1', 'styled-hidden-2', 'near-white-3', 'white-on-white-4']) {
    assert.ok(!shown.includes(secret), `${secret} reached the document`);
    assert.ok(doc.hiddenContent?.some(item => item.text === secret), `${secret} is listed as hidden`);
  }
  assert.ok(shown.includes('white on navy is seen'));
  assert.ok(shown.includes('Text in a content control.'));
  assert.ok(shown.includes('A whole paragraph in a block control.'));
});

const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const shape = (name: string, text: string, x: number, y: number, extra = '') =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="${name}"${extra}/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="2000000" cy="800000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1800"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const title = (text: string) => `<p:sp><p:nvSpPr><p:cNvPr id="1" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;

function pptx(slides: string[], listed = slides.map((_, i) => i)) {
  const parts: Record<string, string> = {
    'ppt/presentation.xml': `<p:presentation ${P}><p:sldSz cx="12192000" cy="6858000"/><p:sldIdLst>${listed.map((n, i) => `<p:sldId id="${256 + i}" r:id="rId${n + 1}"/>`).join('')}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slides.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`,
  };
  slides.forEach((xml, i) => { parts[`ppt/slides/slide${i + 1}.xml`] = xml; });
  return pkg(parts);
}

await check('PowerPoint: a hidden slide and a hidden group are kept apart; text in a group comes in at the group\'s place', () => {
  const visible = `<p:sld ${P}><p:cSld><p:spTree>${title('Visible slide')}
    <p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="6096000" y="3429000"/><a:ext cx="2000000" cy="800000"/><a:chOff x="0" y="0"/><a:chExt cx="2000000" cy="800000"/></a:xfrm></p:grpSpPr>${shape('In group', 'Grouped words', 0, 0)}</p:grpSp>
    <p:grpSp><p:nvGrpSpPr><p:cNvPr id="6" name="Hidden group" hidden="1"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shape('Inside hidden', 'hidden-group-text', 0, 0)}</p:grpSp>
  </p:spTree></p:cSld></p:sld>`;
  const hidden = `<p:sld ${P} show="0"><p:cSld><p:spTree>${title('Hidden slide title')}${shape('Body', 'hidden-slide-text', 914400, 1828800)}</p:spTree></p:cSld></p:sld>`;
  const deck = readPptx(pptx([visible, hidden]), { id: 'q-pptx' });
  assert.equal(deck.slides.length, 1, 'the hidden slide is not a slide of the deck');
  const grouped = deck.slides[0].elements.find(el => el.kind === 'text' && el.text === 'Grouped words');
  assert.ok(grouped, 'text in a group is read');
  assert.deepEqual([grouped!.x, grouped!.y], [50, 50], 'at the group\'s place on the slide');
  const words = JSON.stringify(deck.slides);
  assert.ok(!words.includes('hidden-group-text') && !words.includes('hidden-slide-text'));
  assert.deepEqual(deck.hiddenContent?.map(item => [item.source, item.text]).sort(), [
    ['hidden-shape', 'hidden-group-text'], ['hidden-slide', 'Hidden slide title'], ['hidden-slide', 'hidden-slide-text'],
  ]);
});

await check('PowerPoint: a slide part listed many times is read once', () => {
  const slide = `<p:sld ${P}><p:cSld><p:spTree>${title('Only slide')}</p:spTree></p:cSld></p:sld>`;
  const deck = readPptx(pptx([slide], Array.from({ length: 5000 }, () => 0)), { id: 'q-pptx-2' });
  assert.equal(deck.slides.length, 1);
});

await check('OpenDocument slides: metric cards and positions come back; text outside the slide is kept apart', () => {
  const deck = emptyDeckDocument('q-odp', 'Ports');
  const figures = makeLayoutSlide('metrics', 'Port calls');
  if (figures.elements[0].kind === 'metric') Object.assign(figures.elements[0], { label: 'Rotterdam', value: '12', delta: 'calls' });
  deck.slides = [figures];
  const { parts } = writeOdp(deck);
  const content = parts.get('content.xml')!.replace('</draw:page>', '<draw:frame svg:x="80cm" svg:y="2cm" svg:width="5cm" svg:height="2cm"><draw:text-box><text:p>off-slide-text</text:p></draw:text-box></draw:frame></draw:page>');
  const back = readOdp(pkg({ ...Object.fromEntries(parts), 'content.xml': content }), { id: 'q-odp-back' });
  const card = back.slides[0].elements.find(el => el.kind === 'metric');
  assert.deepEqual(card && card.kind === 'metric' ? [card.label, card.value, card.delta, card.x] : null, ['Rotterdam', '12', 'calls', 6]);
  assert.equal(back.slides[0].title, 'Port calls');
  assert.ok(!JSON.stringify(back.slides).includes('off-slide-text'));
  assert.deepEqual(back.hiddenContent?.map(item => [item.source, item.text]), [['off-slide', 'off-slide-text']]);
});

await check('Word: white text on a shaded paragraph or a shaded table cell is shown; on an unshaded cell it is kept apart', () => {
  const body = `<w:document ${W}><w:body>
    <w:p><w:pPr><w:shd w:val="clear" w:fill="12263A"/></w:pPr>${run('white on a navy paragraph', '<w:color w:val="FFFFFF"/>')}</w:p>
    <w:tbl><w:tr>
      <w:tc><w:tcPr><w:shd w:val="clear" w:fill="1F3864"/></w:tcPr><w:p>${run('Header on dark fill', '<w:color w:val="FFFFFF"/>')}</w:p></w:tc>
      <w:tc><w:p>${run('cell-white-9', '<w:color w:val="FFFFFF"/>')}</w:p></w:tc>
    </w:tr><w:tr><w:tc><w:p>${run('a')}</w:p></w:tc><w:tc><w:p>${run('b')}</w:p></w:tc></w:tr></w:tbl>
  </w:body></w:document>`;
  const doc = readDocx(pkg({ 'word/document.xml': body }), { id: 'q-docx-shade' });
  const shown = doc.blocks.map(blockPlainText).join(' | ');
  assert.ok(shown.includes('white on a navy paragraph'));
  assert.ok(shown.includes('Header on dark fill'));
  assert.ok(!shown.includes('cell-white-9'));
  assert.ok(doc.hiddenContent?.some(item => item.text === 'cell-white-9'));
});

await check('OpenDocument slides: the slide size comes from the master page layout, not a portrait handout layout listed first', () => {
  const styles = `<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"><office:automatic-styles>
    <style:page-layout style:name="PM0"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm"/></style:page-layout>
    <style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout>
  </office:automatic-styles><office:master-styles><style:handout-master style:page-layout-name="PM0"/><style:master-page style:name="Default" style:page-layout-name="PM1"/></office:master-styles></office:document-styles>`;
  const content = `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"><office:body><office:presentation>
    <draw:page draw:name="p1"><draw:frame presentation:class="title" svg:x="1cm" svg:y="1cm" svg:width="26cm" svg:height="2cm"><draw:text-box><text:p>Size check</text:p></draw:text-box></draw:frame>
    <draw:frame svg:x="14cm" svg:y="7.875cm" svg:width="7cm" svg:height="3.15cm"><draw:text-box><text:p>Half way across</text:p></draw:text-box></draw:frame></draw:page>
  </office:presentation></office:body></office:document-content>`;
  const deck = readOdp(pkg({ 'content.xml': content, 'styles.xml': styles }), { id: 'q-odp-size' });
  const box = deck.slides[0].elements.find(el => el.kind === 'text');
  assert.ok(box, 'the text frame was read');
  assert.deepEqual([box!.x, box!.y, box!.w, box!.h], [50, 50, 25, 20]);
});

console.log(`\nstudioFileQuarantine.test.ts: ${passed} passed`);
process.exit(0);
