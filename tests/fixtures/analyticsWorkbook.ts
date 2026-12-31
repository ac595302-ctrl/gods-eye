import {zip} from './researchFiles';
/** Synthetic workbook: title row, header row 2, declared € / percent / date formats, comma-decimal text and a cached SUM row. */
export function ledgerWorkbook(){
const shared=['Quarterly ledger','Region','Amount','Share','Booked','North','South','Total','Mixed'];
const s=(text:string)=>`<c r="%" t="s"><v>${shared.indexOf(text)}</v></c>`;
const row=(r:number,cells:string[])=>`<row r="${r}">${cells.map(cell=>cell.replace('%',(cell.match(/data-col="([A-Z]+)"/)?.[1]||'')+r).replace(/ data-col="[A-Z]+"/,'')).join('')}</row>`;
const at=(column:string,xml:string)=>xml.replace('<c ',`<c data-col="${column}" `);
const ledger=[
 row(1,[at('A',s('Quarterly ledger'))]),
 row(2,[at('A',s('Region')),at('B',s('Amount')),at('C',s('Share')),at('D',s('Booked')),at('E','<c r="%" t="inlineStr"><is><t>Text amount</t></is></c>')]),
 row(3,[at('A',s('North')),at('B','<c r="%" s="1"><v>1200.5</v></c>'),at('C','<c r="%" s="2"><v>0.25</v></c>'),at('D','<c r="%" s="3"><v>46300</v></c>'),at('E','<c r="%" t="inlineStr"><is><t>1.234,50 €</t></is></c>')]),
 row(4,[at('A',s('South')),at('B','<c r="%" s="1"><v>799.5</v></c>'),at('C','<c r="%" s="2"><v>0.5</v></c>'),at('D','<c r="%" s="3"><v>46301</v></c>'),at('E','<c r="%" t="inlineStr"><is><t>765,50 €</t></is></c>')]),
 row(5,[at('A',s('North')),at('B','<c r="%" s="1"><v>1000</v></c>'),at('C','<c r="%" s="2"><v>0.25</v></c>')]),
 row(7,[at('A',s('Total')),at('B','<c r="%" s="1"><f>SUM(B3:B5)</f><v>3000</v></c>')]),
].join('');
const mixed=[row(1,[at('A',s('Mixed'))]),row(2,[at('A','<c r="%" s="1"><v>5</v></c>')]),row(3,[at('A','<c r="%" s="4"><v>7</v></c>')]),row(4,[at('A','<c r="%"><v>9</v></c>')])].join('');
const styles='<styleSheet><numFmts><numFmt numFmtId="164" formatCode="#,##0.00 [$€-407]"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="10"/><xf numFmtId="14"/><xf numFmtId="165"/></cellXfs></styleSheet>';
return zip({
 'xl/workbook.xml':'<workbook xmlns:r="r"><sheets><sheet name="Ledger" r:id="s1"/><sheet name="Mixed" r:id="s2"/></sheets></workbook>',
 'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="s1" Target="worksheets/sheet1.xml"/><Relationship Id="s2" Target="worksheets/sheet2.xml"/></Relationships>',
 'xl/sharedStrings.xml':'<sst>'+shared.map(text=>`<si><t>${text}</t></si>`).join('')+'</sst>','xl/styles.xml':styles,
 'xl/worksheets/sheet1.xml':`<worksheet><sheetData>${ledger}</sheetData></worksheet>`,'xl/worksheets/sheet2.xml':`<worksheet><sheetData>${mixed}</sheetData></worksheet>`,
});
}
