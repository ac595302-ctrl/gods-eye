import assert from 'node:assert/strict';
import { studioReportSchema, type StudioReport } from '../src/features/report-studio/contracts/report';
import { insertGraphReference, removeGraphReference } from '../src/features/report-studio/runtime/reportGraphBlock';
import { requireIndependentContext } from '../src/features/report-studio/contracts/reportScope';
import { emptySheetDocument, checkSheetDocument } from '../src/platform/sheets/shared/sheetDocument';
import { applyPatch, duplicateSheet } from '../src/platform/sheets/shared/sheetOps';
import { graphWorksheetPatch, requireIndependentWorkbook } from '../src/platform/sheets/shared/sheetGraphReference';
import type { GraphReference } from '../src/shared/graphReference';

const reportId='35eac88c-b4b5-4f06-9e3e-190324adccfe';
const reference=(kind:GraphReference['kind'],documentId=reportId,elementId='element-1'):GraphReference=>({
  version:1,kind,documentId,elementId,sealed:'opaque'.repeat(10),
});
const base:StudioReport={version:1,id:reportId,title:'Test report',question:'',answer:'## First\nOwn text\n\n## Second\nMore text',citations:[],createdAt:1,updatedAt:1};

{
  const saved=insertGraphReference(base,reference('report'),0);
  assert.ok(saved.answer.indexOf('element-1')<saved.answer.indexOf('## Second'));
  assert.ok(!saved.answer.includes('opaque'));
  assert.deepEqual(saved.graphReferences,[reference('report')]);
  assert.equal(studioReportSchema.safeParse(saved).success,true);
  assert.throws(()=>requireIndependentContext(saved,'other'));
  assert.equal(studioReportSchema.safeParse({...saved,id:'35eac88c-b4b5-4f06-9e3e-190324adccff'}).success,false);
  assert.equal(studioReportSchema.safeParse({...saved,graphReferences:undefined}).success,false);
  assert.throws(()=>insertGraphReference(saved,reference('report')));
  const removed=removeGraphReference(saved,'element-1');
  assert.equal(removed.graphReferences,undefined);
  assert.ok(!removed.answer.includes('godseye-graph-ref'));
  assert.equal(studioReportSchema.safeParse(removed).success,true);
}
{
  const doc=emptySheetDocument('test-book','Workbook'),before=structuredClone(doc);
  const ref=reference('sheet',doc.id);
  const change=graphWorksheetPatch(doc,ref);
  applyPatch(doc,change);
  assert.equal(checkSheetDocument(doc),doc);
  assert.deepEqual(doc.sheets[1].cells,{});
  assert.deepEqual(doc.sheets[1].graphReference,ref);
  assert.throws(()=>requireIndependentWorkbook(doc));
  assert.throws(()=>duplicateSheet(doc,ref.elementId,'second-copy'));
  assert.throws(()=>checkSheetDocument({...doc,id:'different-book'}));
  applyPatch(doc,change,true);
  assert.deepEqual(doc,before);
}
{
  const documentPermit={...reference('report'),version:2 as const,
    permit:'35eac88c-b4b5-4f06-9e3e-190324adccfd',until:Date.now()+120000};
  const saved=insertGraphReference(base,documentPermit,0);
  assert.equal(studioReportSchema.safeParse(saved).success,true);
  assert.deepEqual(saved.citations,base.citations);
  assert.ok(!saved.answer.includes(documentPermit.permit)&&!saved.answer.includes(documentPermit.sealed));
  assert.throws(()=>requireIndependentContext(saved,'chat'));
  assert.throws(()=>requireIndependentContext(saved,'other'));
  assert.throws(()=>requireIndependentContext(saved,'agent'));
  const doc=emptySheetDocument('test-book','Workbook');
  const sheet={...documentPermit,kind:'sheet' as const,documentId:doc.id};
  applyPatch(doc,graphWorksheetPatch(doc,sheet));
  assert.equal(checkSheetDocument(doc),doc);
  assert.deepEqual(doc.sheets[1].cells,{});
  assert.throws(()=>requireIndependentWorkbook(doc));
  assert.throws(()=>duplicateSheet(doc,sheet.elementId,'alternate'));
  assert.throws(()=>checkSheetDocument({...doc,id:'other-book'}));
}
console.log('Graph consumer owner binding passed');
