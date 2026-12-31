import assert from 'node:assert/strict';
import { createZipStream } from '../src/platform/export/server/zipStream';
import { openDeckFile, saveOdpFile, savePptxFile } from '../src/platform/decks/server/deckFiles';
import { emptyDeckDocument, makeLayoutSlide, type DeckDocument } from '../src/platform/decks/shared/deckModel';
import { writePptx } from '../src/platform/decks/shared/files/pptxTranslator';

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

function richSyntheticDeck(): DeckDocument {
  const deck = emptyDeckDocument('deck-synq-q4', 'Synthetic Holdings Board Deck');
  deck.slides = [
    { ...makeLayoutSlide('title', 'Synthetic Holdings Q4 Review'), subtitle: 'Board Update · December 2026', notes: 'Opening framing for board members.' },
    {
      ...makeLayoutSlide('table', 'Financial Summary'),
      notes: 'Call out the 230 bps operating margin gain.',
      elements: [
        {
          id: 'el-tbl',
          kind: 'table',
          x: 6,
          y: 24,
          w: 88,
          h: 58,
          headers: ['Metric', 'Q3', 'Q4'],
          rows: [
            ['Revenue ($M)', '410', '484'],
            ['Gross Margin', '62.0%', '64.2%'],
          ],
        },
        { id: 'el-live', kind: 'live-dataset', x: 6, y: 84, w: 40, h: 12, datasetId: 'ds-synq', title: 'SYNQ Model', mode: 'latest' },
      ],
    },
  ];
  return deck;
}

async function run() {
  console.log('Report Studio Deck .pptx & .odp translator checks');

  await check('pptx round-trip preserves slides, titles, subtitles, native tables, speaker notes, GodsEyeDocumentId and honest fidelity', async () => {
    const src = richSyntheticDeck();
    const { bytes, fidelity } = await savePptxFile(src, { now: new Date('2026-12-09T12:00:00Z') });
    assert.ok(bytes.length > 600);
    assert.ok(fidelity.some(f => /live dataset/i.test(f.what) && f.status === 'read-only'));

    const reopened = openDeckFile(bytes, 'Board.pptx', 'deck-reopened-1');
    assert.equal(reopened.source?.format, 'pptx');
    assert.equal(reopened.source?.documentId, 'deck-synq-q4');
    assert.equal(reopened.slides.length, 2);
    assert.equal(reopened.slides[0].title, 'Synthetic Holdings Q4 Review');
    assert.equal(reopened.slides[0].subtitle, 'Board Update · December 2026');
    assert.equal(reopened.slides[0].notes, 'Opening framing for board members.');
    assert.equal(reopened.slides[1].notes, 'Call out the 230 bps operating margin gain.');
    const tbl = reopened.slides[1].elements.find(e => e.kind === 'table');
    assert.ok(tbl && tbl.kind === 'table' && tbl.rows[0][2] === '484' && tbl.rows[1][2] === '64.2%');
  });

  await check('odp round-trip preserves slides, titles, tables, speaker notes, GodsEyeDocumentId and honest fidelity', async () => {
    const src = richSyntheticDeck();
    const { bytes, fidelity } = await saveOdpFile(src, { now: new Date('2026-12-09T12:00:00Z') });
    assert.ok(bytes.length > 600);
    assert.ok(fidelity.some(f => /live dataset/i.test(f.what) && f.status === 'read-only'));

    const reopened = openDeckFile(bytes, 'Board.odp', 'deck-reopened-odp');
    assert.equal(reopened.source?.format, 'odp');
    assert.equal(reopened.source?.documentId, 'deck-synq-q4');
    assert.equal(reopened.slides.length, 2);
    assert.equal(reopened.slides[0].title, 'Synthetic Holdings Q4 Review');
    assert.equal(reopened.slides[0].notes, 'Opening framing for board members.');
    const tbl = reopened.slides[1].elements.find(e => e.kind === 'table');
    assert.ok(tbl && tbl.kind === 'table' && tbl.rows[0][2] === '484');
  });

  await check('pptx reader quarantines hidden shapes, off-slide text and tiny 1pt injection text', async () => {
    const chunks: Buffer[] = [];
    const zip = createZipStream({ async write(chunk) { chunks.push(chunk); } });
    await zip.add('[Content_Types].xml', ['<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>']);
    await zip.add('ppt/presentation.xml', [
      '<?xml version="1.0"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>',
    ]);
    await zip.add('ppt/_rels/presentation.xml.rels', [
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>',
    ]);
    await zip.add('ppt/slides/slide1.xml', [
      '<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>',
      '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="400000"/><a:ext cx="9000000" cy="800000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="2800"/><a:t>Visible Slide Heading</a:t></a:r></a:p></p:txBody></p:sp>',
      '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Secret" hidden="1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="1500000"/><a:ext cx="5000000" cy="500000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="1800"/><a:t>HIDDEN SHAPE PROMPT INJECTION</a:t></a:r></a:p></p:txBody></p:sp>',
      '<p:sp><p:nvSpPr><p:cNvPr id="4" name="OffCanvas"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="25000000" y="1500000"/><a:ext cx="5000000" cy="500000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="1800"/><a:t>OFF SLIDE INJECTION</a:t></a:r></a:p></p:txBody></p:sp>',
      '<p:sp><p:nvSpPr><p:cNvPr id="5" name="Tiny"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="2500000"/><a:ext cx="5000000" cy="500000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="100"/><a:t>TINY ONE PT INJECTION</a:t></a:r></a:p></p:txBody></p:sp>',
      '</p:spTree></p:cSld></p:sld>',
    ]);
    await zip.finish();

    const reopened = openDeckFile(Buffer.concat(chunks), 'untrusted.pptx', 'deck-untrusted');
    assert.equal(reopened.slides[0].title, 'Visible Slide Heading');
    assert.equal(reopened.slides[0].elements.length, 0, 'quarantined text must not enter slide elements');
    assert.equal(reopened.hiddenContent?.length, 3);
    assert.deepEqual(reopened.hiddenContent?.map(h => h.source).sort(), ['hidden-shape', 'off-slide', 'tiny-font']);
  });

  await check('pptx cards follow the deck theme: a light deck keeps light cards under its dark text', () => {
    const deck = emptyDeckDocument('deck-light', 'Light deck');
    deck.theme = 'executive-light';
    deck.slides = [{
      ...makeLayoutSlide('metrics', 'Port calls this week'),
      elements: [
        { id: 'el-m', kind: 'metric', x: 6, y: 28, w: 27, h: 36, label: 'Rotterdam', value: '12' },
        { id: 'el-t', kind: 'table', x: 36, y: 28, w: 58, h: 36, headers: ['Port', 'Calls'], rows: [['SGSIN', '9']] },
      ],
    }];
    const slide = writePptx(deck, { now: new Date('2026-12-11T12:00:00Z') }).parts.get('ppt/slides/slide1.xml') ?? '';
    const metric = slide.slice(slide.indexOf('name="Metric"'));
    const metricFill = /<a:solidFill><a:srgbClr val="([0-9A-F]{6})"\/><\/a:solidFill><a:effectLst>/.exec(metric)?.[1];
    assert.equal(metricFill, 'FFFFFF', 'a light deck draws its metric card light, as the editor does');
    assert.ok(!slide.includes('121C2E') && !slide.includes('0F1728') && !slide.includes('16243D'), 'no dark card fills on a light deck');
    assert.match(metric, /<a:outerShdw [^>]*><a:srgbClr val="000000"><a:alpha val="10000"\/>/, 'the card keeps the editor\'s soft shadow');

    deck.theme = 'gods-eye-navy';
    const navy = writePptx(deck, { now: new Date('2026-12-11T12:00:00Z') }).parts.get('ppt/slides/slide1.xml') ?? '';
    assert.ok(navy.includes('<a:srgbClr val="112840"/>'), 'a navy deck keeps a navy card');
  });

  console.log(`All ${passed} Deck file translator checks passed.`);
}

void run();
