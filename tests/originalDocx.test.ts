import assert from 'node:assert/strict';

// Saving a document back into its own .docx file (21 Dec 2026). The file is written by hand from ECMA-376 with parts this
// app does not show: a picture, a field, a footnote, a content control, tracked changes, two sections, fonts, and style
// ids of another language. A person's edits are made on the document; the rest must come back as it was. Synthetic data.
const { patchDocx, documentIds } = await import('../src/platform/documents/shared/files/docxPatch');
const { documentDifferences } = await import('../src/platform/documents/shared/files/fileForm');
const { withPartChanges } = await import('../src/platform/studio/originals/server/originalPackage');
const { docZipPackage, openDocFile } = await import('../src/platform/documents/server/docFiles');
const { storedZip } = await import('../src/shared/storedZip');
type Doc = ReturnType<typeof openDocFile>;
type Block = Doc['blocks'][number];

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const rels = (...items: Array<[string, string, string, boolean?]>) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target, external]) => `<Relationship Id="${id}" Type="${type.includes(':') ? type : `${REL}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
const font = '<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="25"/><w:lang w:val="en-GB"/>';
const body = `<w:p w:rsidR="00A1"><w:pPr><w:pStyle w:val="berschrift1"/></w:pPr><w:bookmarkStart w:id="0" w:name="_Toc1"/><w:r><w:t>Harbour survey</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>
<w:p w:rsidR="00A2"><w:pPr><w:pStyle w:val="Textkrper"/><w:spacing w:after="80"/></w:pPr><w:r><w:rPr>${font}</w:rPr><w:t xml:space="preserve">The north quay is </w:t></w:r><w:r><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:b/><w:sz w:val="25"/></w:rPr><w:t>twelve</w:t></w:r><w:r><w:rPr>${font}</w:rPr><w:t xml:space="preserve"> metres deep</w:t></w:r><w:r><w:rPr>${font}</w:rPr><w:footnoteReference w:id="2"/></w:r><w:r><w:rPr>${font}</w:rPr><w:t xml:space="preserve"> and the south quay is nine. See </w:t></w:r><w:hyperlink r:id="rId9" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t>the chart</w:t></w:r></w:hyperlink><w:r><w:t>.</w:t></w:r></w:p>
<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="100" cy="100"/></wp:inline></w:drawing></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>3</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:tab/><w:t>after the tab</w:t><w:br/><w:t>second line</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Listenabsatz"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="4"/></w:numPr></w:pPr><w:r><w:t>First point</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Listenabsatz"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="4"/></w:numPr></w:pPr><w:r><w:t>Deeper point</w:t></w:r></w:p>
<w:sdt><w:sdtPr><w:alias w:val="Owner"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>Controlled text</w:t></w:r></w:p></w:sdtContent></w:sdt>
<w:p><w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:cols w:num="2"/></w:sectPr></w:pPr><w:r><w:t xml:space="preserve">Before the section ends </w:t></w:r><w:ins w:id="5" w:author="Synthetic"><w:r><w:t>with an insertion</w:t></w:r></w:ins><w:del w:id="6" w:author="Synthetic"><w:r><w:delText>and a deletion</w:delText></w:r></w:del></w:p>
<w:tbl><w:tblPr><w:tblStyle w:val="Raster"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${font}</w:rPr><w:t>Berth</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Depth</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>North</w:t></w:r></w:p><w:p><w:r><w:t>(old)</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/><w:shd w:val="clear" w:fill="DDEEFF"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr>${font}</w:rPr><w:t>12</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:pPr><w:pStyle w:val="Textkrper"/></w:pPr><w:commentRangeStart w:id="3"/><w:r><w:t>Closing words</w:t></w:r><w:commentRangeEnd w:id="3"/><w:r><w:commentReference w:id="3"/></w:r></w:p>`;
const files: Array<[string, string | Uint8Array]> = [
  ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
  ['_rels/.rels', rels(['rId1', 'officeDocument', 'word/document.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'])],
  ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Synthetic survey</dc:title></cp:coreProperties>`],
  ['word/_rels/document.xml.rels', rels(['rId1', 'styles', 'styles.xml'], ['rId2', 'numbering', 'numbering.xml'], ['rId3', 'comments', 'comments.xml'], ['rId4', 'footnotes', 'footnotes.xml'], ['rId5', 'header', 'header1.xml'], ['rId9', 'hyperlink', 'https://example.com/chart', true])],
  ['word/document.xml', `${HEAD}<w:document xmlns:w="${W}" xmlns:r="${REL}"><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rId5"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1000" w:right="900" w:bottom="1000" w:left="900"/></w:sectPr></w:body></w:document>`],
  ['word/styles.xml', `${HEAD}<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Standard"/></w:style><w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:basedOn w:val="Standard"/></w:style><w:style w:type="paragraph" w:styleId="Textkrper"><w:name w:val="Body Text"/></w:style><w:style w:type="paragraph" w:styleId="Listenabsatz"><w:name w:val="List Paragraph"/></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/></w:style></w:styles>`],
  ['word/numbering.xml', `${HEAD}<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum><w:num w:numId="4"><w:abstractNumId w:val="7"/></w:num></w:numbering>`],
  ['word/comments.xml', `${HEAD}<w:comments xmlns:w="${W}"><w:comment w:id="3" w:author="Synthetic reader" w:date="2026-01-02T00:00:00Z"><w:p><w:r><w:t>Please check</w:t></w:r></w:p></w:comment></w:comments>`],
  ['word/footnotes.xml', `${HEAD}<w:footnotes xmlns:w="${W}"><w:footnote w:id="2"><w:p><w:r><w:t>At low water.</w:t></w:r></w:p></w:footnote></w:footnotes>`],
  ['word/header1.xml', `${HEAD}<w:hdr xmlns:w="${W}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t>Synthetic header</w:t></w:r></w:p></w:hdr>`],
  ['word/theme/theme1.xml', '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Synthetic"/>'],
];
const original = Buffer.from(storedZip(files));
const partsOf = (bytes: Buffer) => { const pkg = docZipPackage(bytes); return new Map(pkg.names.map(name => [name, Buffer.from(pkg.read(name)!).toString('utf8')])); };
const was = partsOf(original), source = was.get('word/document.xml')!;
const open = (bytes = original) => openDocFile(bytes, 'survey.docx', 'doc-1');

async function saveInto(bytes: Buffer, doc: Doc, ids: string[]) {
  const { changes, losses } = patchDocx(docZipPackage(bytes), doc, { ids, now: new Date('2026-12-21T10:00:00Z') });
  const next = await withPartChanges(bytes, changes);
  return { bytes: next, losses, saved: open(next) };
}
async function save(edit: (doc: Doc) => void, changed: string[]) {
  const doc = open(), ids = documentIds(doc);
  edit(doc);
  const { bytes, losses, saved } = await saveInto(original, doc, ids), parts = partsOf(bytes);
  assert.deepEqual(documentDifferences(saved, doc), { serious: [], minor: [] });
  assert.deepEqual([...new Set([...was.keys(), ...parts.keys()])].filter(name => was.get(name) !== parts.get(name)).sort(), changed.sort());
  return { text: parts.get('word/document.xml')!, parts, losses, saved, doc };
}
const runs = (block: Block) => (block as Extract<Block, { kind: 'paragraph' }>).runs;
const BODY = 'word/document.xml';

{ const doc = open(); // What the reader shows: the order of tabs and breaks, headings by name, the field's result.
  assert.deepEqual(doc.blocks.map(block => block.kind), ['heading', 'paragraph', 'paragraph', 'paragraph', 'list', 'paragraph', 'paragraph', 'table', 'paragraph']);
  assert.equal(runs(doc.blocks[3]).map(run => run.text).join(''), 'Page 3\tafter the tab\nsecond line');
  assert.equal(doc.comments[0].text, 'Please check'); assert.equal(doc.page?.header, 'Synthetic header'); }
await save(() => undefined, []);

{ // One word typed over: the footnote mark, the fonts and the bold word stay; every other paragraph is as it was.
  const { text, losses } = await save(doc => { const run = runs(doc.blocks[1]).find(item => item.text.includes('south'))!; run.text = run.text.replace('is nine', 'is now ten'); }, [BODY]);
  assert.ok(text.includes(`<w:r><w:rPr>${font}</w:rPr><w:footnoteReference w:id="2"/></w:r><w:r><w:rPr>${font}</w:rPr><w:t xml:space="preserve"> and the south quay is now ten. See </w:t></w:r><w:hyperlink`), text.slice(400, 2200));
  assert.ok(text.includes('<w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:b/><w:sz w:val="25"/></w:rPr><w:t>twelve</w:t>'));
  const other = (value: string) => value.replace(/<w:p w:rsidR="00A2">[^]*?<\/w:p>/, '');
  assert.equal(other(text), other(source)); assert.deepEqual(losses, []);
}
{ // A look, a link and a link taken away.
  const { text, parts } = await save(doc => {
    const [first, second] = runs(doc.blocks[1]); first.text = 'The '; doc.blocks[1] = { ...doc.blocks[1], runs: [first, { ...first, text: 'north quay', italic: true }, { ...first, text: ' is ' }, { ...second, bold: undefined }, ...runs(doc.blocks[1]).slice(2).map(run => ({ ...run, href: undefined }))] } as Block;
    doc.blocks[8] = { ...doc.blocks[8], runs: [{ text: 'Closing ' }, { text: 'words', href: 'https://example.com/new' }] } as Block;
  }, [BODY, 'word/_rels/document.xml.rels']);
  assert.ok(text.includes('<w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:i/><w:iCs/><w:sz w:val="25"/><w:lang w:val="en-GB"/></w:rPr><w:t xml:space="preserve">north quay</w:t>'));
  assert.ok(text.includes('<w:r><w:t xml:space="preserve">the chart</w:t></w:r><w:r><w:t>.</w:t></w:r>'), 'a removed link leaves its words');
  assert.match(parts.get('word/_rels/document.xml.rels')!, /Target="https:\/\/example.com\/new" TargetMode="External"/);
  assert.match(text, /<w:commentRangeStart w:id="3"\/><w:r><w:t xml:space="preserve">Closing <\/w:t><\/w:r><w:hyperlink [^>]*>.*words.*<\/w:hyperlink><w:commentRangeEnd w:id="3"\/>/);
}
{ // Paragraphs put in, moved and taken out, another kind of paragraph, list items, a note box.
  const { text, losses } = await save(doc => {
    const [title, first, picture, field, list, controlled, section, table, last] = doc.blocks;
    void picture;
    doc.blocks = [title, field, first, { id: 'n1', kind: 'paragraph', runs: [{ text: 'A new paragraph with ' }, { text: 'bold', bold: true }] },
      { ...list, items: [...(list as Extract<Block, { kind: 'list' }>).items, { id: 'i9', runs: [{ text: 'Third point' }] }] } as Block, { id: 'n2', kind: 'heading', level: 3, runs: [{ text: 'New heading' }] },
      { id: 'n3', kind: 'callout', tone: 'warning', title: 'Note', runs: [{ text: 'Shallow at low water' }] }, { ...controlled, kind: 'heading', level: 2 } as Block, section,
      { id: 'n4', kind: 'list', ordered: true, start: 3, items: [{ id: 'i1', runs: [{ text: 'Step three' }] }, { id: 'i2', runs: [{ text: 'Step four' }] }] }, table, { id: 'n5', kind: 'divider' }, last];
  }, [BODY, 'word/styles.xml', 'word/numbering.xml']);
  assert.deepEqual(losses, [{ what: 'Pictures', detail: 'A paragraph that you removed also held a picture. The picture goes with it.' }]);
  assert.match(text, /<w:p><w:pPr><w:pStyle w:val="Textkrper"\/><w:spacing w:after="80"\/><\/w:pPr><w:r><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"\/><w:sz w:val="25"\/><w:lang w:val="en-GB"\/><\/w:rPr><w:t xml:space="preserve">A new paragraph with /, 'a new paragraph looks like the one beside it');
  assert.match(text, /<w:sdtContent><w:p><w:pPr><w:pStyle w:val="berschrift2"\/><\/w:pPr><w:r><w:t>Controlled text/); assert.match(text, /<w:ilvl w:val="1"\/><w:numId w:val="4"\/>/, 'the deeper level stays');
  assert.match(text, /<w:sectPr><w:pgSz w:w="11906" w:h="16838"\/><w:cols w:num="2"\/><\/w:sectPr>/); assert.match(text, /<w:del w:id="6"/);
}
{ // A table: a cell, a row, a column; its look stays.
  const { text } = await save(doc => { const table = doc.blocks[7] as Extract<Block, { kind: 'table' }>; table.rows[0][1] = [{ text: '12.5' }]; table.rows.push([[{ text: 'South' }], [{ text: '9' }]]); table.headers.push([{ text: 'Tide' }]); table.rows.forEach(row => row.push([{ text: 'low' }])); }, [BODY]);
  assert.match(text, /<w:lang w:val="en-GB"\/><\/w:rPr><w:t xml:space="preserve">12\.5<\/w:t>/); assert.equal(text.match(/<w:gridCol /g)!.length, 3); assert.equal(text.match(/<w:tblHeader\/>/g)!.length, 1);
  assert.equal(text.match(/w:fill="DDEEFF"/g)!.length, 4); assert.match(text, /<w:t>\(old\)<\/w:t>/, 'the second paragraph of a cell stays one');
}
{ // Comments, the page, its header and footer, the title, the sources.
  const { text, parts, saved } = await save(doc => {
    doc.comments = [{ id: 'c1', blockId: doc.blocks[7].id, author: 'Me', text: 'Is this right?', createdAt: 1_760_000_000_000 }];
    doc.page = { ...doc.page!, orientation: 'landscape', header: 'New header', footer: 'New footer' }; doc.title = 'Renamed';
    doc.citations = [{ id: 's1', label: 'Port authority', url: 'https://example.com/port', note: 'synthetic' }];
  }, [BODY, 'word/_rels/document.xml.rels', 'word/comments.xml', 'word/header1.xml', 'word/footer1.xml', '[Content_Types].xml', 'docProps/core.xml']);
  assert.match(text, /<w:sectPr><w:footerReference w:type="default" r:id="rId\d+"\/><w:headerReference w:type="default" r:id="rId5"\/><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"\/><w:pgMar w:top="1000"/); assert.doesNotMatch(text, /w:id="3"/);
  assert.match(parts.get('word/header1.xml')!, /<w:jc w:val="center"\/><\/w:pPr><w:r><w:rPr><w:i\/><\/w:rPr><w:t xml:space="preserve">New header/); assert.equal(saved.comments[0].text, 'Is this right?'); assert.equal(saved.citations[0].url, 'https://example.com/port'); assert.equal(saved.title, 'Renamed');
}
{ // Many random edits, each saved into the file of the last save.
  let seed = 99, bytes = original, doc = open(), ids = documentIds(doc), made = 0;
  const pick = (count: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % count; };
  const words = ['quay', 'depth', 'tide', '9.5', 'and', 'the', '\t', '\n', 'é', '😀'];
  const text = () => Array.from({ length: 1 + pick(6) }, () => words[pick(words.length)]).join(' ');
  const change = (list: ReturnType<typeof runs>) => { const next = list.map(run => ({ ...run })), run = next[pick(next.length)]; const at = pick(run.text.length + 1); const what = pick(4);
    if (what === 0) run.text = run.text.slice(0, at) + text() + run.text.slice(at); else if (what === 1) run.text = run.text.slice(0, at); else if (what === 2) { run.bold = !run.bold; run.color = pick(2) ? '#aa2200' : undefined; } else next.push({ text: text(), italic: true, href: pick(2) ? `https://example.com/${pick(4)}` : undefined });
    return next.filter(item => item.text && !/[\ud800-\udbff]$|^[\udc00-\udfff]/.test(item.text)); };
  for (let round = 0; round < 80; round++) {
    for (let n = 0; n <= pick(3); n++) {
      const at = pick(doc.blocks.length), block = doc.blocks[at], what = pick(7);
      if (what < 3 && 'runs' in block) { const next = change(block.runs); block.runs = next.length ? next : [{ text: 'x' }]; }
      else if (what === 3) doc.blocks.splice(at, 0, { id: `m${made++}`, kind: 'paragraph', runs: [{ text: text().trim() || 'y' }] });
      else if (what === 4 && doc.blocks.length > 4) doc.blocks.splice(at, 1);
      else if (what === 5) doc.blocks.splice(pick(doc.blocks.length), 0, doc.blocks.splice(at, 1)[0]);
      else if (block.kind === 'list') block.items.splice(pick(block.items.length + 1), 0, { id: `m${made++}`, runs: [{ text: `point ${round}` }] });
      else if (block.kind === 'table') { const row = block.rows[pick(block.rows.length)]; if (row) row[pick(row.length)] = [{ text: `cell ${round}` }]; if (pick(2)) block.rows.push(block.headers.map(() => [{ text: `row ${round}` }])); }
      else if (block.kind === 'paragraph') doc.blocks[at] = { ...block, kind: 'heading', level: 2 };
    }
    // Two lists beside each other with one number are one list in a file; the app's own join does the same.
    const result = await saveInto(bytes, doc, ids), differences = documentDifferences(result.saved, doc);
    assert.deepEqual(differences, { serious: [], minor: [] }, `round ${round}`);
    bytes = result.bytes;
    if (pick(2)) doc = result.saved;
    ids = documentIds(doc);
  }
  const parts = partsOf(bytes);
  for (const name of ['word/footnotes.xml', 'word/theme/theme1.xml', 'word/header1.xml']) assert.equal(parts.get(name), was.get(name));
}
console.log('A document is saved into its own file: only the changed words are written, and what this app does not show stays.');
