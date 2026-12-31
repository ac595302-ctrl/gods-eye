import assert from 'node:assert/strict';
import {addSourceFollowUp,investigationTimeline,timelineCsv,timelineJson} from '../src/shared/investigationFollowUps';
import {emptyIntelInvestigation,intelInvestigationSchema} from '../src/shared/intelInvestigation';

let n=0;const id=()=>`00000000-0000-4000-8000-${String(++n).padStart(12,'0')}`;
const dated={kind:'article' as const,title:'Harbor report',url:'https://example.test/harbor',timeRange:{basis:'publication' as const,start:'2026-03-02T00:00:00.000Z',end:'2026-03-02T00:00:00.000Z'}};
const earlier={kind:'memory' as const,title:'Port notice',objectId:'wmobj_port',textRevision:'a'.repeat(64),timeRange:{basis:'event' as const,start:'2026-01-05T00:00:00.000Z',end:'2026-01-06T00:00:00.000Z'}};
const undated={kind:'article' as const,title:'Undated post',url:'https://example.test/post'};

// A pin stays single. Tasks and claims can repeat against the same source.
let first=addSourceFollowUp(emptyIntelInvestigation(),dated,{type:'pin'},id);
assert.equal(first.duplicate,false);
const again=addSourceFollowUp(first.investigation,dated,{type:'pin'},id);
assert.equal(again.duplicate,true);
assert.equal(again.investigation.annotations.length,1);
let value=addSourceFollowUp(first.investigation,dated,{type:'verify',task:'  Confirm the closure date with the port  '},id).investigation;
value=addSourceFollowUp(value,dated,{type:'verify',task:'Find a second source'},id).investigation;
assert.equal(value.annotations.length,3);
const task=value.annotations[1];
assert.equal(task.kind,'question');
assert.equal(task.questionState,'open','a task starts open, never verified');
assert.equal(task.text,'Confirm the closure date with the port');
assert.deepEqual(task.context,dated);

// A competing claim records a challenge and its reasoning, without claiming independence.
value=addSourceFollowUp(value,earlier,{type:'competing-claim',claim:'The port was not closed',rationale:'The notice lists normal hours',alternative:'  Only one terminal closed '},id).investigation;
const claim=value.annotations[3];
assert.equal(claim.kind,'claim');
assert.deepEqual(claim.assessment,{support:'challenges',independence:'unknown',rationale:'The notice lists normal hours',alternative:'Only one terminal closed'});
assert.equal(addSourceFollowUp(value,earlier,{type:'competing-claim',claim:'x',rationale:'y',alternative:'   '},id).investigation.annotations.at(-1)!.assessment!.alternative,undefined);
assert.throws(()=>addSourceFollowUp(value,dated,{type:'verify',task:'   '},id),'an empty task is refused');
assert.throws(()=>addSourceFollowUp(value,dated,{type:'competing-claim',claim:'A claim',rationale:' '},id),'a challenge needs a reason');
// Old readers can parse every result: no new annotation kinds or fields.
assert.doesNotThrow(()=>intelInvestigationSchema.parse(value));

// A selected passage is kept exactly, once, beside any other passage from that source.
{
 const once=addSourceFollowUp(emptyIntelInvestigation(),dated,{type:'passage',quote:'  The port closed at noon.  '},id);
 assert.equal(once.investigation.annotations[0].text,'The port closed at noon.');
 assert.deepEqual(once.investigation.annotations[0].context,dated);
 assert.equal(addSourceFollowUp(once.investigation,dated,{type:'passage',quote:'The port closed at noon.'},id).duplicate,true);
 assert.equal(addSourceFollowUp(once.investigation,dated,{type:'passage',quote:'It reopened on Tuesday.'},id).investigation.annotations.length,2);
 assert.equal(addSourceFollowUp(emptyIntelInvestigation(),dated,{type:'passage',quote:'x'.repeat(5000)},id).investigation.annotations[0].text.length,1500,'bounded');
}
// The timeline sorts by retained date. A missing date stays missing and goes last.
value=addSourceFollowUp(value,undated,{type:'pin'},id).investigation;
const rows=investigationTimeline(value);
assert.deepEqual(rows.map(row=>row.when),['2026-01-05T00:00:00.000Z','2026-03-02T00:00:00.000Z','2026-03-02T00:00:00.000Z','2026-03-02T00:00:00.000Z',null]);
assert.equal(rows[0].type,'Claim');
assert.equal(rows[0].status,'Challenges');
assert.equal(rows[0].basis,'event','the kind of date stays attached');
assert.equal(rows[0].location,'memory:wmobj_port');
assert.equal(rows[0].version,'a'.repeat(64));
assert.deepEqual(rows.slice(1,4).map(row=>row.type),['Source or note','Task or question','Task or question'],'same-day entries keep their order');
assert.equal(rows[2].status,'Open');
assert.equal(rows[4].basis,null);

// CSV quotes properly and can't run as a spreadsheet formula.
const csv=timelineCsv([{...rows[4],text:'=HYPERLINK("http://bad")',source:'Comma, "quoted"\nline',location:'-1+1'}]);
const body=csv.split('\r\n').slice(1).join('\r\n');
assert.ok(body.includes(`"'=HYPERLINK(""http://bad"")"`),'a formula is neutralized and quoted');
assert.ok(body.includes('"Comma, ""quoted""\nline"'));
assert.ok(body.includes("'-1+1"));
assert.ok(csv.startsWith('When,Date basis,Type,Status,Text,Source'));

const json=JSON.parse(timelineJson(rows,{conversationId:'c',title:'T',revision:4,exportedAt:'2026-10-31T00:00:00.000Z'}));
assert.equal(json.rows.length,5);
assert.match(json.note,/does not verify/);
console.log('Follow-ups keep the schema, and the timeline reports recorded dates and sources only.');
