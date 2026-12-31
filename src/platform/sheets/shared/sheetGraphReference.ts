import {graphReferenceSchema,type GraphReference} from '../../../shared/graphReference';
import type {SheetData,SheetDocument} from './sheetDocument';
import type {SheetPatch} from './sheetOps';

export const hasGraphWorksheet=(doc:Pick<SheetDocument,'sheets'>)=>doc.sheets.some(sheet=>sheet.graphReference!==undefined);
export function requireIndependentWorkbook(doc:Pick<SheetDocument,'sheets'>) {
  if(hasGraphWorksheet(doc))throw Error('This workbook contains a display-only reference. Remove that worksheet before exporting, sharing or using the workbook with AI.');
}
export function checkGraphWorksheet(doc:Pick<SheetDocument,'id'>,sheet:SheetData){
  if(!sheet.graphReference)return;
  const ref=graphReferenceSchema.parse(sheet.graphReference);
  if(ref.kind!=='sheet'||ref.documentId!==doc.id||ref.elementId!==sheet.id||Object.keys(sheet.cells).length||
    sheet.tables?.length||sheet.charts?.length||sheet.validations?.length||sheet.formatRules?.length)throw Error('The protected graph worksheet has an invalid reference or editable content.');
}
export function graphWorksheetPatch(doc:SheetDocument,reference:GraphReference):SheetPatch{
  const ref=graphReferenceSchema.parse(reference);
  if(ref.kind!=='sheet'||ref.documentId!==doc.id||doc.sheets.some(sheet=>sheet.id===ref.elementId)||
    doc.sheets.filter(sheet=>sheet.graphReference).length>=8)throw Error('Choose another workbook or graph worksheet.');
  const label=ref.version===2?'Desk evidence':'Graph evidence';
  let name=label,n=2;while(doc.sheets.some(sheet=>sheet.name.toLowerCase()===name.toLowerCase()))name=label+' '+n++;
  const sheet:SheetData={id:ref.elementId,name,cells:{},graphReference:ref};
  return {label:ref.version===2?'Accept desk worksheet':'Accept graph worksheet',cells:[],doc:{before:{sheets:doc.sheets,active:doc.active},after:{sheets:[...doc.sheets,sheet],active:doc.sheets.length}},reload:true};
}
