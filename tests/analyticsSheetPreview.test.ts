import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';
import {displayStoredCell} from '../src/features/analytics/contracts/measureValue';
import {zip} from './fixtures/researchFiles';import {ledgerWorkbook} from './fixtures/analyticsWorkbook';
import {extractIntakeInWorker} from '../src/features/analytics/server/intakeWorker';
const preview=(name:string,data:Buffer)=>extractIntakeInWorker({operation:'office-preview',original:{name,mime:'application/octet-stream',dataBase64:data.toString('base64')}},new AbortController().signal);
const read=(html:string)=>{const dom=new JSDOM(html);return {dom,doc:dom.window.document};};

assert.equal(displayStoredCell('1','number',{kind:'date'}),'1900-01-01');
assert.equal(displayStoredCell('59.5','number',{kind:'date'}),'1900-02-28 12:00');
assert.equal(displayStoredCell('60','number',{kind:'date'}),'60 (Excel 1900-02-29; not a calendar date)');
assert.equal(displayStoredCell('60.5','number',{kind:'date'}),'60.5 (Excel 1900-02-29; not a calendar date)');
assert.equal(displayStoredCell('61','number',{kind:'date'}),'1900-03-01');
assert.equal(displayStoredCell('2957004','number',{kind:'date',date1904:true}),'2957004','out-of-calendar serials stay raw');

const sheet=await preview('ledger.xlsx',ledgerWorkbook());assert.equal(sheet.kind,'sheet-grid');
{const {dom,doc}=read(sheet.html);try{
 assert.deepEqual([...doc.querySelectorAll('h2')].map(node=>node.textContent),['Ledger','Mixed']);
 const cell=(address:string)=>[...doc.querySelectorAll('td')].find(node=>node.getAttribute('title')?.startsWith(address+' ')||node.getAttribute('title')===address)!;
 assert.equal(cell('B3').textContent,'€ 1200.5');assert.match(cell('B3').getAttribute('title')!,/currency € format · stored 1200\.5/);
 assert.equal(cell('C3').textContent,'25%');
 assert.equal(cell('D3').textContent,new Date(Date.UTC(1899,11,30)+46300*86400000).toISOString().slice(0,10),'date serials display as dates; the stored serial stays in the title');
 assert.equal(cell('E3').textContent,'1.234,50 €','text cells are shown exactly');
 assert.ok(cell('B7').classList.contains('f'));assert.match(cell('B7').getAttribute('title')!,/cached formula result, not recalculated/);
 assert.equal(doc.querySelectorAll('tbody tr').length,10,'only populated rows: 6 on Ledger (empty row 6 skipped) and 4 on Mixed');
 assert.equal(doc.querySelectorAll('meta[http-equiv="Content-Security-Policy"]').length,1);
}finally{dom.window.close();}}

const mac=await preview('mac.xlsx',zip({'xl/workbook.xml':'<workbook xmlns:r="r"><workbookPr date1904="1"/><sheets><sheet name="Dates" r:id="s1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="s1" Target="worksheets/sheet1.xml"/></Relationships>','xl/styles.xml':'<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>','xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>0</v></c><c r="B1" s="1"><v>1.5</v></c></row></sheetData></worksheet>'}));
{const {dom,doc}=read(mac.html);try{assert.deepEqual([...doc.querySelectorAll('td')].map(node=>node.textContent),['1904-01-01','1904-01-02 12:00'],'1904 date system serials count from 1904-01-01');}finally{dom.window.close();}}

const hostile=await preview('hostile.xlsx',zip({'xl/workbook.xml':'<workbook xmlns:r="r"><sheets><sheet name="&lt;script&gt;alert(1)&lt;/script&gt;" r:id="s1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="s1" Target="worksheets/sheet1.xml"/></Relationships>','xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&lt;img src=x onerror=alert(1)&gt;&lt;a href="https://exfil.example"&gt;x&lt;/a&gt;</t></is></c></row></sheetData></worksheet>'}));
{const {dom,doc}=read(hostile.html);try{assert.equal(doc.querySelectorAll('script,img,a,[href],[onerror]').length,0);assert.equal(doc.querySelector('h2')!.textContent,'<script>alert(1)</script>');assert.match(doc.querySelector('td')!.textContent!,/^<img src=x onerror/);}finally{dom.window.close();}}

const png=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000','hex');
const deck=await preview('brief.pptx',zip({'ppt/presentation.xml':'<p:presentation xmlns:p="p" xmlns:r="r"><p:sldId r:id="second"/><p:sldId r:id="first"/></p:presentation>','ppt/_rels/presentation.xml.rels':'<Relationships><Relationship Id="first" Target="slides/slide1.xml"/><Relationship Id="second" Target="slides/slide2.xml"/></Relationships>','ppt/slides/slide1.xml':'<p:sp xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>Second in order</a:t></a:r></a:p></p:sp>','ppt/slides/slide2.xml':'<p:sp xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>Harbor outlook</a:t></a:r></a:p><a:p><a:r><a:t>Volumes recovered in Q3.</a:t></a:r></a:p></p:sp>','ppt/slides/_rels/slide2.xml.rels':'<Relationships><Relationship Id="note" Target="../notesSlides/notesSlide2.xml"/></Relationships>','ppt/notesSlides/notesSlide2.xml':'<p:sp xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>Cite the port authority release.</a:t></a:r></a:p></p:sp>','docProps/thumbnail.png':png}));
assert.equal(deck.kind,'slide-outline');
{const {dom,doc}=read(deck.html);try{
 assert.deepEqual([...doc.querySelectorAll('section > span')].map(node=>node.textContent),['Embedded thumbnail saved by the authoring application','Slide 1','Slide 2']);
 assert.equal(doc.querySelectorAll('h2')[0].textContent,'Harbor outlook','manifest order, not file order');
 assert.match(doc.querySelector('aside')!.textContent!,/Speaker notes.*Cite the port authority release\./s);
 assert.match(doc.querySelector('img')!.getAttribute('src')!,/^data:image\/png;base64,/,'the saved thumbnail is kept, not replaced');
}finally{dom.window.close();}}
console.log('Workbook grid and slide outline previews: declared formats, cached formulas, manifest order, notes, thumbnail and inert markup pass.');
