import assert from 'node:assert/strict';
import {predictionBasis,predictionBasisChanges,reportBasisSchema} from '../src/features/report-studio/runtime/reportBasis';
import {studioReportSchema} from '../src/features/report-studio/contracts/report';
import {predictionReportContext} from '../src/features/predictions/ui/predictionReport';

// A report written from a prediction keeps a snapshot of that prediction; opening the report later
// compares the snapshot with the prediction now and says what changed (settled, newer version,
// new evidence, withdrawn). Independent expectations: each case is built by hand.
const outcomes=[{id:'yes',label:'Announced by the date',criterion:'x',resolvingSourceKind:'official'},{id:'no',label:'Not announced',criterion:'y',resolvingSourceKind:'official'}];
const detail={status:'available' as const,predictionId:'pred-1',prediction:{outcome:'yes',probabilities:{yes:0.7,no:0.3},question:{text:'Will the decision be announced?',outcomes}},resolved:null,supersededBy:null,newEvidence:{count:2,items:[]},history:[],pack:null,recommendations:[]};
const basis=predictionBasis(detail as any,new Date('2026-11-09T12:00:00Z'));
assert.deepEqual(basis,{kind:'prediction',id:'pred-1',capturedAt:'2026-11-09T12:00:00.000Z',question:'Will the decision be announced?',outcome:'yes',outcomeLabel:'Announced by the date',probability:0.7,resolved:null,newEvidence:2});
assert.ok(reportBasisSchema.safeParse([basis]).success);

// Nothing changed: no notice.
assert.deepEqual(predictionBasisChanges(basis,{status:'available',prediction:detail.prediction,resolved:null,supersededBy:null,newEvidence:{count:2}}),[]);
// Settled since the report, against the forecast.
const settled=predictionBasisChanges(basis,{status:'available',prediction:detail.prediction,resolved:{outcome:'no'},supersededBy:null,newEvidence:{count:5}});
assert.equal(settled.length,1,'a settled prediction does not also nag about new evidence');
assert.equal(settled[0].kind,'resolved');assert.match(settled[0].text,/“Not announced”, so the forecast in this report was not correct/);
// A newer version: the button opens the newer one.
const newer=predictionBasisChanges(basis,{status:'available',prediction:detail.prediction,resolved:null,supersededBy:'pred-2',newEvidence:{count:2}});
assert.deepEqual(newer.map(item=>[item.kind,item.openPredictionId]),[['superseded','pred-2']]);
// New evidence only counts what arrived after the report (2 were already known).
const fresh=predictionBasisChanges(basis,{status:'available',prediction:detail.prediction,resolved:null,supersededBy:null,newEvidence:{count:3}});
assert.equal(fresh[0].kind,'new_evidence');assert.match(fresh[0].text,/^1 new evidence item about/);
// Withdrawn or unreadable.
assert.equal(predictionBasisChanges(basis,{status:'unavailable'})[0].kind,'unavailable');

// To report carries the snapshot, and a saved report with it parses; an older report without it still parses.
const context=predictionReportContext(detail as any) as any;
assert.equal(context.basedOn.length,1);assert.equal(context.basedOn[0].id,'pred-1');assert.equal(context.basedOn[0].resolved,null);
const report={version:1,id:crypto.randomUUID(),title:'T',question:'Q',answer:'A',citations:[],createdAt:1,updatedAt:1};
assert.ok(studioReportSchema.safeParse(report).success);
assert.ok(studioReportSchema.safeParse({...report,basedOn:context.basedOn}).success);
assert.equal(studioReportSchema.safeParse({...report,basedOn:[{...basis,extra:1}]}).success,false,'the snapshot is strict');
console.log('Report basis: snapshot at To report, settled/newer/new-evidence/withdrawn notices, old reports still parse');
