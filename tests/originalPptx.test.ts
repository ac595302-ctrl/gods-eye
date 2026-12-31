import assert from 'node:assert/strict';

// Saving a slide deck back into its own .pptx file (21 Dec 2026). The deck is written by hand from ECMA-376 with a
// picture, a chart, a group, an animation, a hidden slide and sections, which this app does not edit. Synthetic data.
const { deckDifferences, deckIds, patchPptx } = await import('../src/platform/decks/shared/files/pptxPatch');
const { withPartChanges } = await import('../src/platform/studio/originals/server/originalPackage');
const { deckZipPackage, openDeckFile } = await import('../src/platform/decks/server/deckFiles');
const { storedZip } = await import('../src/shared/storedZip');
type Deck = ReturnType<typeof openDeckFile>;

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const rels = (...items: Array<[string, string, string]>) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const frame = (x: number, y: number, cx: number, cy: number) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const shape = (id: number, name: string, ph: string, spPr: string, body: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${spPr}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp>`;
const slide = (inner: string, more = '', attrs = '') => `${HEAD}<p:sld ${NS}${attrs}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${more}</p:sld>`;
const picture = '<p:pic><p:nvPicPr><p:cNvPr id="9" name="Photo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr/></p:pic>';
const one = slide(shape(2, 'Titel 1', '<p:ph type="title"/>', '', '<a:p><a:r><a:rPr lang="de-DE" dirty="0"/><a:t>Harbour </a:t></a:r><a:r><a:rPr lang="de-DE" i="1"/><a:t>review</a:t></a:r><a:endParaRPr lang="de-DE"/></a:p>')
  + shape(3, 'Inhalt', '<p:ph idx="1"/>', frame(914400, 1828800, 5486400, 2743200), '<a:p><a:pPr><a:buChar char="–"/></a:pPr><a:r><a:rPr lang="de-DE" sz="2000"/><a:t>North quay is deep</a:t></a:r></a:p><a:p><a:pPr><a:buChar char="–"/></a:pPr><a:r><a:rPr lang="de-DE" sz="2000"/><a:t>South quay is </a:t></a:r><a:r><a:rPr lang="de-DE" sz="2000" b="1"/><a:t>shallow</a:t></a:r></a:p>')
  + picture + `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="6096000" y="3429000"/><a:ext cx="4000000" cy="2000000"/><a:chOff x="0" y="0"/><a:chExt cx="2000000" cy="1000000"/></a:xfrm></p:grpSpPr>${shape(21, 'In group', '', frame(500000, 250000, 1000000, 400000), '<a:p><a:r><a:rPr lang="en-US" sz="1600"/><a:t>Grouped words</a:t></a:r></a:p>')}${picture.replace('id="9"', 'id="22"')}</p:grpSp>`,
  '<p:timing><p:tnLst/></p:timing>');
const cell = (text: string, more = '') => `<a:tc${more}><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1200"/><a:t>${text}</a:t></a:r></a:p></a:txBody><a:tcPr marL="1000"/></a:tc>`;
const two = slide(`${shape(2, 'Title', '<p:ph type="title"/>', '', '<a:p><a:r><a:t>Depths</a:t></a:r></a:p>')}<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="3" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="914400" y="1828800"/><a:ext cx="6096000" cy="1828800"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"><a:tableStyleId>{SYNTHETIC}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="3000000"/><a:gridCol w="3096000"/></a:tblGrid><a:tr h="400000">${cell('Berth')}${cell('Depth')}</a:tr><a:tr h="500000">${cell('North')}${cell('12')}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>
<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId3"/></a:graphicData></a:graphic></p:graphicFrame>`);
const files: Array<[string, string | Uint8Array]> = [
  ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`],
  ['_rels/.rels', rels(['rId1', 'officeDocument', 'ppt/presentation.xml'])],
  ['ppt/presentation.xml', `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/><p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="All" id="{S}"><p14:sldIdLst><p14:sldId id="256"/><p14:sldId id="257"/><p14:sldId id="258"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst></p:presentation>`],
  ['ppt/_rels/presentation.xml.rels', rels(['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'slide', 'slides/slide2.xml'], ['rId4', 'slide', 'slides/slide3.xml'])],
  ['ppt/slides/slide1.xml', one], ['ppt/slides/_rels/slide1.xml.rels', rels(['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'image', '../media/image1.png'], ['rId3', 'notesSlide', '../notesSlides/notesSlide1.xml'])],
  ['ppt/slides/slide2.xml', slide(shape(2, 'Title', '<p:ph type="title"/>', '', '<a:p><a:r><a:t>Hidden slide</a:t></a:r></a:p>'), '', ' show="0"')], ['ppt/slides/_rels/slide2.xml.rels', rels(['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'])],
  ['ppt/slides/slide3.xml', two], ['ppt/slides/_rels/slide3.xml.rels', rels(['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId3', 'chart', '../charts/chart1.xml'])],
  ['ppt/notesSlides/notesSlide1.xml', `${HEAD}<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shape(3, 'Notes', '<p:ph type="body" idx="1"/>', '', '<a:p><a:r><a:rPr lang="en-GB"/><a:t>Say hello</a:t></a:r></a:p><a:p><a:r><a:rPr lang="en-GB"/><a:t>Then the depths</a:t></a:r></a:p>')}</p:spTree></p:cSld></p:notes>`],
  ['ppt/slideMasters/slideMaster1.xml', `<p:sldMaster ${NS}/>`], ['ppt/slideLayouts/slideLayout1.xml', `<p:sldLayout ${NS} type="titleOnly"/>`], ['ppt/theme/theme1.xml', `<a:theme ${NS} name="Synthetic"/>`],
  ['ppt/charts/chart1.xml', '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>'], ['ppt/media/image1.png', new Uint8Array([1, 2, 3, 250])],
];
const original = Buffer.from(storedZip(files));
const partsOf = (bytes: Buffer) => { const pkg = deckZipPackage(bytes); return new Map(pkg.names.map(name => [name, Buffer.from(pkg.read(name)!).toString('latin1')])); };
const was = partsOf(original), open = (bytes = original) => openDeckFile(bytes, 'harbour.pptx', 'deck-1');
async function saveInto(bytes: Buffer, deck: Deck, ids: string[]) { const { changes, losses } = patchPptx(deckZipPackage(bytes), deck, { ids }); const next = await withPartChanges(bytes, changes); return { bytes: next, losses, saved: open(next) }; }
async function save(edit: (deck: Deck) => void, changed: string[]) {
  const deck = open(), ids = deckIds(deck);
  edit(deck);
  const { bytes, losses, saved } = await saveInto(original, deck, ids), parts = partsOf(bytes);
  assert.deepEqual(deckDifferences(saved, deck), { serious: [], minor: [] });
  assert.deepEqual([...new Set([...was.keys(), ...parts.keys()])].filter(name => was.get(name) !== parts.get(name)).sort(), changed.sort());
  return { parts, losses, saved };
}
const SLIDE = 'ppt/slides/slide1.xml';
type Element = Deck['slides'][number]['elements'][number];
const set = (deck: Deck, slideAt: number, at: number, fields: Record<string, unknown>) => { deck.slides[slideAt].elements[at] = { ...deck.slides[slideAt].elements[at], ...fields } as Element; };

{ const deck = open(); assert.deepEqual(deck.slides.map(item => [item.title, item.elements.map(element => element.kind)]), [['Harbour review', ['bullets', 'text']], ['Depths', ['table']]]); assert.equal(deck.slides[0].notes, 'Say hello\nThen the depths'); }
await save(() => undefined, []);
{ // Words of a title, one bullet and a new one; the picture, the group and the animation stay.
  const { parts, losses } = await save(deck => { deck.slides[0].title = 'Harbour yearly review'; set(deck, 0, 0, { items: ['North quay is very deep', 'A new line', 'South quay is shallow'] }); }, [SLIDE]);
  const text = parts.get(SLIDE)!;
  assert.match(text, /<a:t>Harbour yearly <\/a:t><\/a:r><a:r><a:rPr lang="de-DE" i="1"\/><a:t>review<\/a:t><\/a:r><a:endParaRPr lang="de-DE"\/>/);
  assert.match(text, /<a:buChar char="[^"]+"\/><\/a:pPr><a:r><a:rPr lang="de-DE" sz="2000"\/><a:t>A new line/); assert.ok(text.includes('<a:rPr lang="de-DE" sz="2000" b="1"/><a:t>shallow</a:t>'));
  assert.equal(text.slice(text.indexOf('<p:pic>')), Buffer.from(one.slice(one.indexOf('<p:pic>'))).toString('latin1')); assert.deepEqual(losses, []);
}
{ // A shape moved inside its group, another look, a card and a text added, notes.
  const { parts, saved } = await save(deck => { set(deck, 0, 1, { x: 60, fontSize: 22, bold: true, text: 'Grouped other words' }); deck.slides[0].elements.push({ id: 'n1', kind: 'metric', x: 70, y: 10, w: 20, h: 20, label: 'Ships', value: '12', delta: '+2' }, { id: 'n2', kind: 'text', x: 10, y: 80, w: 40, h: 12, text: 'Line one\nLine two', align: 'center' }); deck.slides[0].notes = 'Say hello\nNew note\nThen the depths'; }, [SLIDE, 'ppt/notesSlides/notesSlide1.xml']);
  const text = parts.get(SLIDE)!;
  assert.match(text, /name="In group"[^]*?<a:off x="609600" y="250000"\/><a:ext cx="1000000" cy="400000"\/>/, 'the place is written in the group’s own measure'); assert.match(text, /<a:rPr lang="en-US" sz="2200" b="1"\/><a:t>Grouped other words/);
  assert.equal(saved.slides[0].elements.find(element => element.kind === 'metric')?.kind, 'metric'); assert.equal(saved.slides[0].notes, 'Say hello\nNew note\nThen the depths');
}
{ // A table's cell, row and column.
  const { parts } = await save(deck => { set(deck, 1, 0, { headers: ['Berth', 'Depth', 'Tide'], rows: [['North', '12.5', 'low'], ['South', '9', 'high']] }); }, ['ppt/slides/slide3.xml']);
  const text = parts.get('ppt/slides/slide3.xml')!;
  assert.equal(text.match(/<a:gridCol /g)!.length, 3); assert.equal(text.match(/<a:tr h="500000">/g)!.length, 2); assert.equal(text.match(/<a:tcPr marL="1000"\/>/g)!.length, 9); assert.match(text, /\{SYNTHETIC\}/);
}
{ // Slides added, moved and taken out; the hidden one stays where it was, and sections follow.
  const { parts, saved } = await save(deck => { const [first, last] = deck.slides; deck.slides = [last, first, { id: 'new', layout: 'title-body', title: 'Added', elements: [{ id: 'b', kind: 'bullets', x: 6, y: 24, w: 88, h: 60, items: ['One', 'Two'], ordered: true }], notes: 'New notes' }]; },
    ['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', '[Content_Types].xml', 'ppt/slides/slide4.xml', 'ppt/slides/_rels/slide4.xml.rels', 'ppt/notesSlides/notesSlide2.xml', 'ppt/notesSlides/_rels/notesSlide2.xml.rels', 'ppt/notesMasters/notesMaster1.xml', 'ppt/notesMasters/_rels/notesMaster1.xml.rels', 'ppt/theme/theme2.xml']);
  const text = parts.get('ppt/presentation.xml')!;
  assert.deepEqual([...text.matchAll(/<p:sldId id="(\d+)"/g)].map(item => item[1]), ['258', '256', '257', '259']); assert.match(text, /<p14:sldId id="257"\/><p14:sldId id="259"\/>/);
  assert.match(text, /<\/p:sldMasterIdLst><p:notesMasterIdLst>/); assert.equal((saved.slides[2].elements[0] as { ordered?: boolean }).ordered, true); assert.equal(saved.slides[2].notes, 'New notes');
}
{ const { losses, parts } = await save(deck => { deck.slides.splice(1, 1); }, ['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', 'ppt/slides/slide3.xml', 'ppt/slides/_rels/slide3.xml.rels']); assert.deepEqual(losses.map(item => item.what), ['Pictures and charts']); assert.doesNotMatch(parts.get('ppt/presentation.xml')!, /258/); }
{ // A returned file with one new slide, accepted into my own deck of the same slides: my slides keep their pictures, timing
  // and hidden state in the file, although only the new slide could have a name that the file's list knows.
  const { applyDeckDiff, diffDeckDocuments } = await import('../src/platform/decks/shared/deckOps');
  const own = open(); let made = 0; for (const item of own.slides) { item.id = `own-${made++}`; for (const element of item.elements) element.id = `own-${made++}`; }
  const back = open(); back.slides.push({ id: 'back', layout: 'title-body', title: 'Added by a colleague', elements: [], notes: '' });
  const returned = await saveInto(original, back, deckIds(back).slice(0, -1)), incoming = open(returned.bytes), diff = diffDeckDocuments(own, incoming), took = applyDeckDiff(own, incoming, new Set(diff.items.map(item => item.id)))!.after;
  assert.equal(took.slides.length, 3); // the hidden slide of the file is not shown here
  for (const ids of [deckIds(incoming), deckIds(incoming).map((id, at, all) => (id === incoming.slides[2].id ? took.slides[2].id : id))]) {
    const { bytes, losses } = await saveInto(returned.bytes, took, ids), parts = partsOf(bytes), then = partsOf(returned.bytes);
    assert.deepEqual(losses, []); for (const name of ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/slide3.xml']) assert.equal(parts.get(name), then.get(name), `${name} stays as it is`);
  }
}
{ // Many random edits, each saved into the file of the last save.
  let seed = 5, bytes = original, deck = open(), ids = deckIds(deck), made = 0;
  const pick = (count: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % count; };
  const words = () => Array.from({ length: 1 + pick(4) }, () => ['quay', 'depth', '<b>', '&', '9.5', 'é', '😀'][pick(7)]).join(' ');
  for (let round = 0; round < 80; round++) {
    for (let n = 0; n <= pick(3); n++) {
      const item = deck.slides[pick(deck.slides.length)], what = pick(9), at = item.elements.length ? pick(item.elements.length) : -1, element = item.elements[at];
      if (what === 0) item.title = words(); else if (what === 1) item.notes = pick(3) ? `${words()}\n${words()}` : '';
      else if (what === 2 && deck.slides.length < 9) deck.slides.splice(pick(deck.slides.length + 1), 0, { id: `s${made++}`, layout: 'title-body', title: words(), elements: [], notes: '' });
      else if (what === 3 && deck.slides.length > 2) deck.slides.splice(pick(deck.slides.length), 1);
      else if (what === 4) deck.slides.push(deck.slides.splice(pick(deck.slides.length), 1)[0]);
      else if (what === 5 && item.elements.length < 6) item.elements.push([{ id: `e${made++}`, kind: 'text', x: 10, y: 30, w: 40, h: 20, text: words(), fontSize: 14 }, { id: `e${made++}`, kind: 'bullets', x: 10, y: 50, w: 40, h: 20, items: [words(), words()] }, { id: `e${made++}`, kind: 'table', x: 10, y: 50, w: 40, h: 20, headers: ['A', 'B'], rows: [['1', '2']] }][pick(3)] as Element);
      else if (what === 6 && element) item.elements.splice(at, 1);
      else if (element?.kind === 'text') { element.text = words(); element.x = pick(60); element.italic = !element.italic; } else if (element?.kind === 'bullets') { element.items.splice(pick(element.items.length + 1), pick(2), words()); if (!element.items.length) element.items.push(words()); } else if (element?.kind === 'table') { element.rows.push(element.headers.map(words)); element.rows[0][pick(element.headers.length)] = words(); }
    }
    const result = await saveInto(bytes, deck, ids);
    assert.deepEqual(deckDifferences(result.saved, deck).serious, [], `round ${round}`);
    bytes = result.bytes; if (pick(2)) deck = result.saved; ids = deckIds(deck);
  }
  const parts = partsOf(bytes);
  for (const name of ['ppt/media/image1.png', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slides/slide2.xml', 'ppt/charts/chart1.xml']) assert.equal(parts.get(name), was.get(name));
}
console.log('A slide deck is saved into its own file: only what changed is written, and pictures, charts and animations stay.');
