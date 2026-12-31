import assert from 'node:assert/strict';

// Saving a document back into its own .odt file (21 Dec 2026). The file is written by hand from ODF 1.3 with a picture, a
// footnote, a field, a section, a nested list and heading rows of a table. Synthetic data.
const { patchOdt } = await import('../src/platform/documents/shared/files/odtPatch');
const { documentIds } = await import('../src/platform/documents/shared/files/docxPatch');
const { documentDifferences } = await import('../src/platform/documents/shared/files/fileForm');
const { withPartChanges } = await import('../src/platform/studio/originals/server/originalPackage');
const { docZipPackage, openDocFile } = await import('../src/platform/documents/server/docFiles');
const { storedZip } = await import('../src/shared/storedZip');
type Doc = ReturnType<typeof openDocFile>; type Block = Doc['blocks'][number];

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"';
const body = `<text:sequence-decls/><text:h text:style-name="Heading_20_1" text:outline-level="1">Harbour survey</text:h>
<text:p text:style-name="P1">The north quay is <text:span text:style-name="T1">twelve</text:span> metres<text:note text:id="n1" text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>At low water.</text:p></text:note-body></text:note><text:span text:style-name="T2"> deep,<text:s text:c="3"/>the south<text:tab/>quay nine</text:span>. See <text:a xlink:type="simple" xlink:href="https://example.com/chart">the chart</text:a>, page <text:page-number text:select-page="current">3</text:page-number>.</text:p>
<text:p text:style-name="Text_20_body"><draw:frame draw:name="Photo"><draw:image xlink:href="Pictures/a.png"/></draw:frame></text:p>
<text:section text:name="Part"><text:p text:style-name="Text_20_body">In a section</text:p></text:section>
<text:list text:style-name="L1"><text:list-item><text:p text:style-name="P2">First point</text:p><text:list><text:list-item><text:p text:style-name="P2">Deeper point</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p text:style-name="P2">Last point</text:p></text:list-item></text:list>
<table:table table:name="Depths" table:style-name="Ta"><table:table-column table:style-name="Co" table:number-columns-repeated="2"/><table:table-header-rows><table:table-row><table:table-cell table:style-name="Ce1" office:value-type="string"><text:p text:style-name="Table_20_Heading">Berth</text:p></table:table-cell><table:table-cell table:style-name="Ce1" office:value-type="string"><text:p text:style-name="Table_20_Heading">Depth</text:p></table:table-cell></table:table-row></table:table-header-rows><table:table-row><table:table-cell table:style-name="Ce2" office:value-type="string"><text:p>North</text:p><text:p>(old)</text:p></table:table-cell><table:table-cell table:style-name="Ce3" office:value-type="string"><text:p>12</text:p></table:table-cell></table:table-row></table:table>
<text:p text:style-name="Quotations"><office:annotation><dc:creator>Synthetic reader</dc:creator><dc:date>2026-01-02T00:00:00</dc:date><text:p>Please check</text:p></office:annotation>Closing words</text:p>`;
const files: Array<[string, string | Uint8Array]> = [
  ['mimetype', 'application/vnd.oasis.opendocument.text'],
  ['content.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${NS} office:version="1.3"><office:automatic-styles><style:style style:name="P1" style:family="paragraph" style:parent-style-name="Text_20_body"><style:paragraph-properties fo:margin-top="0.1in"/><style:text-properties fo:font-size="13pt"/></style:style><style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold" fo:font-size="14pt"/></style:style><style:style style:name="T2" style:family="text"><style:text-properties fo:letter-spacing="0.02in"/></style:style><text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="•"/></text:list-style></office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`],
  ['styles.xml', `<office:document-styles ${NS}><office:styles><style:style style:name="Standard" style:family="paragraph"/><style:style style:name="Text_20_body" style:family="paragraph"/><style:style style:name="Heading_20_1" style:family="paragraph"/><style:style style:name="Heading_20_2" style:family="paragraph"/><style:style style:name="Quotations" style:family="paragraph"/></office:styles></office:document-styles>`],
  ['meta.xml', `<office:document-meta ${NS}><office:meta><dc:title>Synthetic survey</dc:title><dc:date>2026-01-01T00:00:00</dc:date><meta:generator>Synthetic</meta:generator></office:meta></office:document-meta>`],
  ['Pictures/a.png', new Uint8Array([1, 2, 3])], ['settings.xml', `<office:document-settings ${NS}/>`],
];
const original = Buffer.from(storedZip(files));
const partsOf = (bytes: Buffer) => { const pkg = docZipPackage(bytes); return new Map(pkg.names.map(name => [name, Buffer.from(pkg.read(name)!).toString('utf8')])); };
const was = partsOf(original), source = was.get('content.xml')!, open = (bytes = original) => openDocFile(bytes, 'survey.odt', 'doc-1');
async function saveInto(bytes: Buffer, doc: Doc, ids: string[]) { const { changes, losses } = patchOdt(docZipPackage(bytes), doc, { ids, now: new Date('2026-12-21T10:00:00Z') }); const next = await withPartChanges(bytes, changes); return { bytes: next, losses, saved: open(next) }; }
async function save(edit: (doc: Doc) => void, changed = ['content.xml']) {
  const doc = open(), ids = documentIds(doc);
  edit(doc);
  const { bytes, losses, saved } = await saveInto(original, doc, ids), parts = partsOf(bytes);
  assert.deepEqual(documentDifferences(saved, doc), { serious: [], minor: [] });
  assert.deepEqual([...new Set([...was.keys(), ...parts.keys()])].filter(name => was.get(name) !== parts.get(name)).sort(), changed);
  return { text: parts.get('content.xml')!, losses, saved, bytes };
}
const runs = (block: Block) => (block as Extract<Block, { kind: 'paragraph' }>).runs, plain = (block: Block) => runs(block).map(run => run.text).join('');

{ const doc = open(); assert.deepEqual(doc.blocks.map(block => block.kind), ['heading', 'paragraph', 'paragraph', 'paragraph', 'list', 'table', 'quote']);
  assert.equal(plain(doc.blocks[1]), 'The north quay is twelve metres deep,   the south\tquay nine. See the chart, page 3.'); assert.equal((doc.blocks[4] as Extract<Block, { kind: 'list' }>).items.length, 3); assert.equal((doc.blocks[5] as Extract<Block, { kind: 'table' }>).headers[1][0].text, 'Depth'); }
{ const { bytes } = await save(() => undefined, []); assert.equal(bytes.readUInt16LE(8), 0, 'the kind of the file stays the first entry, not compressed'); }
{ // Words: the note, the field and the looks stay.
  const { text, losses } = await save(doc => { const run = runs(doc.blocks[1]).find(item => item.text.includes('nine'))!; run.text = run.text.replace('nine', 'ten'); });
  assert.match(text, /<text:s text:c="3"\/>the south<text:tab\/>quay ten<\/text:span>\. See <text:a/); assert.equal(text.replace('quay ten', 'quay nine'), source); assert.deepEqual(losses, []);
}
{ // Looks and links.
  const { text } = await save(doc => { const block = doc.blocks[1], list = runs(block); (block as { runs: unknown }).runs = [{ text: 'The ' }, { text: 'north quay', italic: true }, { text: ' is ' }, { ...list[1], bold: undefined, color: '#aa2200' }, ...list.slice(2).map(run => ({ ...run, href: undefined }))]; });
  assert.match(text, /The <text:span text:style-name="GT1">north quay<\/text:span> is <text:span text:style-name="GT2">twelve<\/text:span> metres<text:note /); assert.match(text, /style:name="GT2" style:family="text"><style:text-properties fo:font-size="14pt" fo:color="#aa2200"\/>/); assert.doesNotMatch(text, /<text:a /);
}
{ // Paragraphs, lists, a table, comments, sources, the title.
  const { text, losses, saved } = await save(doc => {
    const [title, first, , section, list, table, last] = doc.blocks;
    doc.blocks = [title, first, { id: 'n1', kind: 'paragraph', align: 'center', runs: [{ text: 'New  words' }] }, { ...section, kind: 'heading', level: 2 } as Block, { ...list, items: [...(list as Extract<Block, { kind: 'list' }>).items.slice(0, 2), { id: 'i', runs: [{ text: 'New point' }] }] } as Block, { id: 'n2', kind: 'divider' }, { id: 'n3', kind: 'list', ordered: true, items: [{ id: 'a', runs: [{ text: 'One' }] }] }, { id: 'n4', kind: 'callout', tone: 'info', runs: [{ text: 'Mind the tide' }] }, last, table];
    const cells = table as Extract<Block, { kind: 'table' }>; cells.rows[0][1] = [{ text: '12.5' }]; cells.rows.push([[{ text: 'South' }], [{ text: '9' }]]); cells.headers.push([{ text: 'Tide' }]); cells.rows.forEach(row => row.push([{ text: 'low' }]));
    doc.comments = [{ id: 'c', blockId: title.id, author: 'Me', text: 'Good title', createdAt: 1_760_000_000_000 }]; doc.citations = [{ id: 's', label: 'Port authority', url: 'https://example.com/port' }]; doc.title = 'Renamed';
  }, ['content.xml', 'meta.xml']);
  assert.deepEqual(losses.map(item => item.what), ['Pictures']); assert.match(text, /<text:section text:name="Part"><text:h text:style-name="Heading_20_2" text:outline-level="2">In a section<\/text:h><\/text:section>/);
  assert.match(text, /<text:p>\(old\)<\/text:p>/); assert.equal(text.match(/<table:table-column /g)!.length, 3); assert.match(text, /New<text:s text:c="2"\/>words/); assert.equal(saved.comments[0].text, 'Good title'); assert.equal(saved.title, 'Renamed'); assert.equal(saved.citations.length, 1);
}
{ // Many random edits, each saved into the file of the last save.
  let seed = 17, bytes = original, doc = open(), ids = documentIds(doc), made = 0;
  const pick = (count: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % count; };
  const words = () => Array.from({ length: 1 + pick(5) }, () => ['quay', '  ', '<b>', '&', '\t', '\n', 'é', '😀', 'tide '][pick(9)]).join('');
  for (let round = 0; round < 80; round++) {
    for (let n = 0; n <= pick(3); n++) {
      const at = pick(doc.blocks.length), block = doc.blocks[at], what = pick(8);
      if (what < 3 && 'runs' in block) { const list = block.runs.map(run => ({ ...run })), run = list[pick(list.length)], place = pick(3) ? run.text.length : 0; if (pick(3)) run.text = run.text.slice(0, place) + words() + run.text.slice(place); else { run.bold = !run.bold; run.underline = pick(2) === 0; } if (pick(4) === 0) list.push({ text: `link${round}`, href: `https://example.com/${round}` }); block.runs = list; }
      else if (what === 3) doc.blocks.splice(at, 0, { id: `m${made++}`, kind: 'paragraph', runs: [{ text: `new ${words()}` }] });
      else if (what === 4 && doc.blocks.length > 4) doc.blocks.splice(at, 1);
      else if (what === 5) doc.blocks.splice(pick(doc.blocks.length), 0, doc.blocks.splice(at, 1)[0]);
      else if (block.kind === 'list') { if (pick(3) || block.items.length < 2) block.items.splice(pick(block.items.length + 1), 0, { id: `m${made++}`, runs: [{ text: `point ${round}` }] }); else block.items.splice(pick(block.items.length), 1); if (pick(4) === 0) block.ordered = !block.ordered; }
      else if (block.kind === 'table') { const row = block.rows[pick(block.rows.length)]; if (row) row[pick(row.length)] = [{ text: `cell ${round}` }]; if (pick(2)) block.rows.push(block.headers.map(() => [{ text: `row ${round}` }])); }
      else if (block.kind === 'paragraph') doc.blocks[at] = pick(2) ? { ...block, kind: 'heading', level: 2 } : { ...block, align: pick(2) ? 'right' : undefined };
    }
    const result = await saveInto(bytes, doc, ids);
    assert.deepEqual(documentDifferences(result.saved, doc), { serious: [], minor: [] }, `round ${round}`);
    bytes = result.bytes; if (pick(2)) doc = result.saved; ids = documentIds(doc);
  }
  const parts = partsOf(bytes); for (const name of ['styles.xml', 'settings.xml', 'Pictures/a.png']) assert.equal(parts.get(name), was.get(name));
}
console.log('An OpenDocument text is saved into its own file: only the changed words are written, and the rest stays.');
